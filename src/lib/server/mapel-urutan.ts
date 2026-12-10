import type db from '$lib/server/db';
import { tableMataPelajaran } from '$lib/server/db/schema';
import { resolveRaporGroupMeta } from '$lib/rapor-kelompok';
import { and, asc, eq } from 'drizzle-orm';

export function parseOptionalUrutan(raw: unknown): number | null {
	if (raw === null || raw === undefined) return null;
	const str = String(raw).trim();
	if (!str) return null;
	const num = Number(str);
	if (!Number.isInteger(num) || num < 1) return null;
	return num;
}

type DbLike = Pick<typeof db, 'select' | 'update'>;

/**
 * Reposition a subject to a 1-based position within its class (or within a specific
 * rapor group section if `scopeGroupKey` is supplied) by shifting other subjects
 * cleanly and renumbering sequentially — never deletes or overwrites other subjects.
 */
export async function repositionMapelUrutanInKelas(
	executor: DbLike,
	kelasId: number,
	mapelId: number,
	requestedPos: number,
	opts?: { scopeGroupKey?: string | null; isSmk?: boolean }
): Promise<void> {
	const allRows = await executor
		.select({
			id: tableMataPelajaran.id,
			nama: tableMataPelajaran.nama,
			jenis: tableMataPelajaran.jenis,
			kelompokRapor: tableMataPelajaran.kelompokRapor,
			urutan: tableMataPelajaran.urutan
		})
		.from(tableMataPelajaran)
		.where(
			and(
				eq(tableMataPelajaran.kelasId, kelasId),
				eq(tableMataPelajaran.kategori, 'intrakurikuler')
			)
		)
		.orderBy(asc(tableMataPelajaran.urutan), asc(tableMataPelajaran.id));

	if (allRows.length <= 1) return;

	const sorted = [...allRows].sort((a, b) => {
		const ua = a.urutan ?? Number.POSITIVE_INFINITY;
		const ub = b.urutan ?? Number.POSITIVE_INFINITY;
		if (ua !== ub) return ua - ub;
		return a.id - b.id;
	});

	let reordered = sorted;
	const scopeGroupKey = opts?.scopeGroupKey?.trim() || null;

	if (scopeGroupKey) {
		const isSmk = opts?.isSmk ?? false;
		const inSectionIndices: number[] = [];
		const inSectionRows: typeof sorted = [];
		sorted.forEach((row, idx) => {
			if (resolveRaporGroupMeta(row, isSmk).key === scopeGroupKey) {
				inSectionIndices.push(idx);
				inSectionRows.push(row);
			}
		});
		const currentIdx = inSectionRows.findIndex((r) => r.id === mapelId);
		if (currentIdx === -1) return;
		const clampedIdx = Math.max(
			0,
			Math.min(inSectionRows.length - 1, Math.round(requestedPos) - 1)
		);
		if (currentIdx === clampedIdx) return;

		const [moved] = inSectionRows.splice(currentIdx, 1);
		inSectionRows.splice(clampedIdx, 0, moved);
		reordered = [...sorted];
		inSectionIndices.forEach((flatIdx, secIdx) => {
			reordered[flatIdx] = inSectionRows[secIdx];
		});
	} else {
		const currentIdx = sorted.findIndex((r) => r.id === mapelId);
		if (currentIdx === -1) return;
		const clampedIdx = Math.max(0, Math.min(sorted.length - 1, Math.round(requestedPos) - 1));
		if (currentIdx === clampedIdx) return;

		reordered = [...sorted];
		const [moved] = reordered.splice(currentIdx, 1);
		reordered.splice(clampedIdx, 0, moved);
	}

	const nowIso = new Date().toISOString();
	for (let i = 0; i < reordered.length; i++) {
		const row = reordered[i];
		const nextUrutan = i + 1;
		if (row.urutan !== nextUrutan) {
			await executor
				.update(tableMataPelajaran)
				.set({ urutan: nextUrutan, updatedAt: nowIso })
				.where(eq(tableMataPelajaran.id, row.id));
		}
	}
}
