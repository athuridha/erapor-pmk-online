import db from '$lib/server/db';
import { chunk, insertInChunks } from '$lib/server/db/chunk';
import { tableMataPelajaran } from '$lib/server/db/schema';
import { pksParentName, pksMapelNames } from '$lib/statics';
import { and, eq, inArray } from 'drizzle-orm';

const MATA_PELAJARAN_COLUMNS = 20;
const KELAS_SELECT_CHUNK = 50;

// Only add parent PKS mapel, variants will be auto-generated when editing TP
// Returns true if new PKS parent was added, false if it already existed
export async function addPksParentToClasses(kelasIds: number[]): Promise<boolean> {
	const uniqueKelasIds = [...new Set(kelasIds.filter((id) => Number.isInteger(id) && id > 0))];
	if (!uniqueKelasIds.length) return false;

	const existing: Array<{ kelasId: number; nama: string }> = [];
	for (const part of chunk(uniqueKelasIds, KELAS_SELECT_CHUNK)) {
		const rows = await db.query.tableMataPelajaran.findMany({
			columns: { kelasId: true, nama: true },
			where: and(
				inArray(tableMataPelajaran.kelasId, part),
				eq(tableMataPelajaran.nama, pksParentName)
			)
		});
		existing.push(...rows);
	}

	const existingSet = new Set(existing.map((item) => item.kelasId));
	const payload: Array<typeof tableMataPelajaran.$inferInsert> = [];

	for (const kelasId of uniqueKelasIds) {
		if (!existingSet.has(kelasId)) {
			payload.push({ kelasId, nama: pksParentName, jenis: 'wajib', kkm: 0, kode: 'PKS' });
		}
	}

	if (payload.length) {
		await insertInChunks(payload, MATA_PELAJARAN_COLUMNS, (batch) =>
			db.insert(tableMataPelajaran).values(batch).onConflictDoNothing()
		);
		return true;
	}

	return false;
}

// Ensure all PKS variants exist for given classes (used in TP-RL page)
// Only creates variants if the parent PKS mapel already exists
export async function ensurePksMapelForClasses(kelasIds: number[]) {
	const uniqueKelasIds = [...new Set(kelasIds.filter((id) => Number.isInteger(id) && id > 0))];
	if (!uniqueKelasIds.length) return;

	const existing: Array<{ kelasId: number; nama: string }> = [];
	for (const part of chunk(uniqueKelasIds, KELAS_SELECT_CHUNK)) {
		const rows = await db.query.tableMataPelajaran.findMany({
			columns: { kelasId: true, nama: true },
			where: and(
				inArray(tableMataPelajaran.kelasId, part),
				inArray(tableMataPelajaran.nama, pksMapelNames)
			)
		});
		existing.push(...rows);
	}

	const existingSet = new Set(existing.map((item) => `${item.kelasId}:${item.nama}`));

	// Check which classes have the parent PKS mapel
	const kelasIdsWithParent = new Set<number>();
	for (const item of existing) {
		if (item.nama === pksParentName) {
			kelasIdsWithParent.add(item.kelasId);
		}
	}

	const payload: Array<typeof tableMataPelajaran.$inferInsert> = [];

	for (const kelasId of uniqueKelasIds) {
		// Only create variants if parent PKS already exists for this kelas
		if (!kelasIdsWithParent.has(kelasId)) continue;

		for (const nama of pksMapelNames) {
			const key = `${kelasId}:${nama}`;
			if (!existingSet.has(key)) {
				payload.push({ kelasId, nama, jenis: 'wajib', kkm: 0, kode: 'PKS' });
			}
		}
	}

	if (payload.length) {
		await insertInChunks(payload, MATA_PELAJARAN_COLUMNS, (batch) =>
			db.insert(tableMataPelajaran).values(batch).onConflictDoNothing()
		);
	}
}
