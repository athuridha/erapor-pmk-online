import { menurutNamaAnggota } from '$lib/urutan-nama';
import db from '$lib/server/db';
import { resolveSekolahAcademicContext } from '$lib/server/db/academic';
import {
	tableMurid,
	tablePklKelompok,
	tablePklMurid,
	tablePklNilai,
	tablePklTujuan
} from '$lib/server/db/schema';
import { fail, redirect } from '@sveltejs/kit';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { insertInChunks, queryInChunks, runInChunks } from '$lib/server/db/chunk';
import { isAdminUser, isAuthorizedUser } from '../../../pengguna/permissions';
import { canAccessKelas } from '$lib/server/kelas-akses';

const MAX_PKL_DESCRIPTION_LENGTH = 2000;
const MAX_PKL_NOTE_LENGTH = 4000;

// The PKL tables ship via ensure-ekspansi-modul; pnpm db:push may be pending.
function isTableMissingError(error: unknown) {
	return error instanceof Error && error.message.includes('no such table');
}

function intParam(value: FormDataEntryValue | null) {
	if (typeof value !== 'string' || !value.trim()) return null;
	const n = Number(value);
	return Number.isInteger(n) && n > 0 ? n : null;
}

function predikatOf(nilai: number) {
	if (nilai >= 90) return 'Sangat Baik';
	if (nilai >= 80) return 'Baik';
	if (nilai >= 70) return 'Cukup';
	return 'Perlu Bimbingan';
}

export async function load({ locals, depends, url }) {
	depends('app:prakerin');

	if (!locals.user) redirect(303, '/login');

	const kelompokId = intParam(url.searchParams.get('kelompok'));
	if (!kelompokId) redirect(303, '/prakerin');

	const sekolahId = locals.sekolah?.id ?? null;
	const authorized = isAuthorizedUser(['input_nilai_pkl'], locals.user);

	const meta = { title: 'Nilai PKL' } satisfies PageMeta;

	if (!sekolahId || !authorized) {
		return {
			meta,
			authorized,
			kelompok: null,
			anggota: [],
			tujuan: [],
			nilaiMap: {} as Record<
				number,
				Record<number, { nilais: string; predikat: string | null; catatan: string | null }>
			>
		};
	}

	const activeSemesterId =
		locals.activeSemesterId ?? (await resolveSekolahAcademicContext(sekolahId)).activeSemesterId;

	const kelompok = await db.query.tablePklKelompok.findFirst({
		columns: {
			id: true,
			kelasId: true,
			nama: true,
			skPenugasan: true,
			tanggalMulai: true,
			tanggalSelesai: true,
			lokasi: true,
			catatan: true
		},
		with: {
			kelas: { columns: { nama: true, fase: true, semesterId: true } },
			perusahaan: { columns: { nama: true } },
			pembimbing: { columns: { nama: true } },
			anggota: {
				columns: { id: true, muridId: true, catatan: true },
				with: { murid: { columns: { nama: true, nisn: true } } }
			}
		},
		where: and(eq(tablePklKelompok.id, kelompokId), eq(tablePklKelompok.sekolahId, sekolahId))
	});
	if (!kelompok || (activeSemesterId && kelompok.kelas?.semesterId !== activeSemesterId)) {
		redirect(303, '/prakerin');
	}
	if (
		!isAdminUser(locals.user) &&
		!(await canAccessKelas(locals.user, sekolahId, kelompok.kelasId))
	) {
		redirect(303, '/forbidden?required=input_nilai_pkl');
	}

	const memberIds = kelompok.anggota.map((a) => a.muridId);

	const [tujuan, nilaiRows] = await Promise.all([
		db.query.tablePklTujuan.findMany({
			columns: { id: true, urutan: true, deskripsi: true },
			where: eq(tablePklTujuan.sekolahId, sekolahId),
			orderBy: [asc(tablePklTujuan.urutan), asc(tablePklTujuan.id)]
		}),
		memberIds.length
			? queryInChunks(memberIds, (ids) =>
					db
						.select({
							muridId: tablePklNilai.muridId,
							tujuanId: tablePklNilai.tujuanId,
							nilais: tablePklNilai.nilais,
							predikat: tablePklNilai.predikat,
							catatan: tablePklNilai.catatan
						})
						.from(tablePklNilai)
						.where(and(eq(tablePklNilai.sekolahId, sekolahId), inArray(tablePklNilai.muridId, ids)))
				)
			: Promise.resolve([])
	]);

	const nilaiMap: Record<
		number,
		Record<number, { nilais: string; predikat: string | null; catatan: string | null }>
	> = {};
	for (const row of nilaiRows) {
		(nilaiMap[row.muridId] ??= {})[row.tujuanId] = {
			nilais: row.nilais,
			predikat: row.predikat,
			catatan: row.catatan
		};
	}

	return {
		meta,
		authorized,
		kelompok,
		anggota: kelompok.anggota.sort(menurutNamaAnggota),
		tujuan,
		nilaiMap
	};
}

function requireAccess(locals: App.Locals) {
	const sekolahId = locals.sekolah?.id ?? null;
	if (!sekolahId) {
		return { sekolahId: null } as const;
	}
	if (!isAuthorizedUser(['input_nilai_pkl'], locals.user)) {
		return { sekolahId: null } as const;
	}
	return { sekolahId } as const;
}

export const actions = {
	simpanNilai: async ({ request, locals }) => {
		const { sekolahId } = requireAccess(locals);
		if (!sekolahId) return fail(403, { fail: 'Anda tidak memiliki izin.' });

		const formData = await request.formData();
		const kelompokId = intParam(formData.get('kelompokId'));
		if (!kelompokId) return fail(400, { fail: 'ID kelompok tidak valid.' });

		const activeSemesterId =
			locals.activeSemesterId ?? (await resolveSekolahAcademicContext(sekolahId)).activeSemesterId;

		const kelompok = await db.query.tablePklKelompok.findFirst({
			columns: { id: true, kelasId: true },
			with: { kelas: { columns: { semesterId: true } } },
			where: and(eq(tablePklKelompok.id, kelompokId), eq(tablePklKelompok.sekolahId, sekolahId))
		});
		if (!kelompok || (activeSemesterId && kelompok.kelas?.semesterId !== activeSemesterId)) {
			return fail(404, { fail: 'Kelompok tidak ditemukan pada semester aktif.' });
		}
		if (
			!isAdminUser(locals.user) &&
			!(await canAccessKelas(locals.user, sekolahId, kelompok.kelasId))
		) {
			return fail(403, { fail: 'Anda tidak berwenang mengelola nilai kelompok kelas ini.' });
		}

		const targetSemesterId = kelompok.kelas?.semesterId ?? activeSemesterId;
		const anggota = await db
			.select({ muridId: tablePklMurid.muridId })
			.from(tablePklMurid)
			.innerJoin(tableMurid, eq(tablePklMurid.muridId, tableMurid.id))
			.where(
				and(
					eq(tablePklMurid.sekolahId, sekolahId),
					eq(tablePklMurid.kelompokId, kelompokId),
					targetSemesterId ? eq(tableMurid.semesterId, targetSemesterId) : undefined
				)
			);
		if (!anggota.length) return fail(400, { fail: 'Kelompok belum memiliki anggota.' });
		const memberIds = new Set(anggota.map((a) => a.muridId));

		const tujuanRows = await db
			.select({ id: tablePklTujuan.id })
			.from(tablePklTujuan)
			.where(eq(tablePklTujuan.sekolahId, sekolahId));
		const tujuanIds = new Set(tujuanRows.map((t) => t.id));

		// Collect filled `nilai_<muridId>_<tujuanId>` (0-100) and optional
		// `deskripsi_<muridId>_<tujuanId>` per-TP description inputs.
		const renderedPairs = new Set<string>();
		const deskripsiMap = new Map<string, string | null>();
		for (const [key, value] of formData.entries()) {
			const match = /^deskripsi_(\d+)_(\d+)$/.exec(key);
			if (!match) continue;
			const muridId = Number(match[1]);
			const tujuanId = Number(match[2]);
			if (!memberIds.has(muridId) || !tujuanIds.has(tujuanId)) continue;
			if (typeof value !== 'string') continue;
			const pairKey = `${muridId}_${tujuanId}`;
			renderedPairs.add(pairKey);
			const trimmed = value.trim();
			if (Array.from(trimmed).length > MAX_PKL_DESCRIPTION_LENGTH) {
				return fail(400, {
					fail: `Deskripsi kompetensi maksimal ${MAX_PKL_DESCRIPTION_LENGTH} karakter.`
				});
			}
			deskripsiMap.set(pairKey, trimmed ? trimmed : null);
		}

		type NilaiUpsert = {
			muridId: number;
			tujuanId: number;
			nilais: string;
			predikat: string;
			catatan: string | null;
		};
		const nilaiRows: NilaiUpsert[] = [];
		const submittedNilaiKeys = new Set<string>();
		for (const [key, value] of formData.entries()) {
			const match = /^nilai_(\d+)_(\d+)$/.exec(key);
			if (!match) continue;
			const muridId = Number(match[1]);
			const tujuanId = Number(match[2]);
			if (!memberIds.has(muridId) || !tujuanIds.has(tujuanId)) continue;
			if (typeof value !== 'string') continue;
			const pairKey = `${muridId}_${tujuanId}`;
			renderedPairs.add(pairKey);
			const trimmed = value.trim();
			if (!trimmed) continue;
			const n = Number(trimmed.replace(',', '.'));
			if (!Number.isFinite(n) || n < 0 || n > 100) {
				return fail(400, { fail: 'Nilai PKL harus berupa angka 0 sampai 100.' });
			}
			submittedNilaiKeys.add(pairKey);
			nilaiRows.push({
				muridId,
				tujuanId,
				nilais: String(n),
				predikat: predikatOf(n),
				catatan: deskripsiMap.get(pairKey) ?? null
			});
		}

		// Optional `catatan_<muridId>` inputs update the member rows.
		const catatanRows: { muridId: number; catatan: string | null }[] = [];
		for (const [key, value] of formData.entries()) {
			const match = /^catatan_(\d+)$/.exec(key);
			if (!match) continue;
			const muridId = Number(match[1]);
			if (!memberIds.has(muridId)) continue;
			if (typeof value !== 'string') continue;
			const trimmed = value.trim();
			if (Array.from(trimmed).length > MAX_PKL_NOTE_LENGTH) {
				return fail(400, { fail: `Catatan PKL maksimal ${MAX_PKL_NOTE_LENGTH} karakter.` });
			}
			catatanRows.push({ muridId, catatan: trimmed ? trimmed : null });
		}

		try {
			const existingRows = await queryInChunks(Array.from(memberIds), (ids) =>
				db
					.select({
						id: tablePklNilai.id,
						muridId: tablePklNilai.muridId,
						tujuanId: tablePklNilai.tujuanId
					})
					.from(tablePklNilai)
					.where(and(eq(tablePklNilai.sekolahId, sekolahId), inArray(tablePklNilai.muridId, ids)))
			);
			const existingPairKeys = new Set(existingRows.map((r) => `${r.muridId}_${r.tujuanId}`));

			const deskripsiOnlyRows: { muridId: number; tujuanId: number; catatan: string | null }[] = [];
			for (const [pairKey, catatan] of deskripsiMap.entries()) {
				if (submittedNilaiKeys.has(pairKey)) continue;
				if (!catatan || !existingPairKeys.has(pairKey)) continue;
				const [mStr, tStr] = pairKey.split('_');
				deskripsiOnlyRows.push({ muridId: Number(mStr), tujuanId: Number(tStr), catatan });
			}

			const deleteIds = existingRows
				.filter((r) => {
					const pairKey = `${r.muridId}_${r.tujuanId}`;
					return (
						renderedPairs.has(pairKey) &&
						!submittedNilaiKeys.has(pairKey) &&
						!deskripsiMap.get(pairKey)
					);
				})
				.map((r) => r.id);

			if (
				!nilaiRows.length &&
				!catatanRows.length &&
				!deskripsiOnlyRows.length &&
				!deleteIds.length
			) {
				return fail(400, { fail: 'Belum ada nilai atau catatan yang diubah.' });
			}

			await db.transaction(async (tx) => {
				if (nilaiRows.length) {
					await insertInChunks(nilaiRows, 6, (part) =>
						tx
							.insert(tablePklNilai)
							.values(
								part.map((row) => ({
									sekolahId,
									muridId: row.muridId,
									tujuanId: row.tujuanId,
									nilais: row.nilais,
									predikat: row.predikat,
									catatan: row.catatan
								}))
							)
							.onConflictDoUpdate({
								target: [tablePklNilai.muridId, tablePklNilai.tujuanId],
								set: {
									nilais: sql`excluded.nilais`,
									predikat: sql`excluded.predikat`,
									catatan: sql`excluded.catatan`
								}
							})
					);
				}

				if (deleteIds.length) {
					await runInChunks(deleteIds, (ids) =>
						tx
							.delete(tablePklNilai)
							.where(and(eq(tablePklNilai.sekolahId, sekolahId), inArray(tablePklNilai.id, ids)))
					);
				}

				for (const row of deskripsiOnlyRows) {
					await tx
						.update(tablePklNilai)
						.set({ catatan: row.catatan })
						.where(
							and(
								eq(tablePklNilai.sekolahId, sekolahId),
								eq(tablePklNilai.muridId, row.muridId),
								eq(tablePklNilai.tujuanId, row.tujuanId)
							)
						);
				}

				for (const row of catatanRows) {
					await tx
						.update(tablePklMurid)
						.set({ catatan: row.catatan })
						.where(
							and(
								eq(tablePklMurid.sekolahId, sekolahId),
								eq(tablePklMurid.kelompokId, kelompokId),
								eq(tablePklMurid.muridId, row.muridId)
							)
						);
				}
			});
		} catch (error) {
			if (isTableMissingError(error)) {
				return fail(500, { fail: 'Tabel PKL belum tersedia. Jalankan pnpm db:push.' });
			}
			throw error;
		}
		return { message: `Nilai PKL tersimpan (${nilaiRows.length} aspek dinilai).` };
	}
};
