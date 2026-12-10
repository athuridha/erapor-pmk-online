import db from '$lib/server/db';
import {
	tableAuthUser,
	tableAuthUserMataPelajaran,
	tableKelas,
	tableMataPelajaran,
	tablePegawai
} from '$lib/server/db/schema';
import { and, eq, isNotNull } from 'drizzle-orm';

export type FallbackMapelTeacher = {
	pegawaiId: number | null;
	nama: string;
	nip: string | null;
};

function normName(value: string | null | undefined): string {
	return (value ?? '').trim().toLowerCase();
}

function pickName(row: {
	pegawaiNama: string | null;
	namaLengkap: string | null;
	username: string;
}): string {
	return row.pegawaiNama?.trim() || row.namaLengkap?.trim() || row.username.trim();
}

/**
 * Cari guru pengampu cadangan dari penugasan `auth_user_mata_pelajaran` (dan kolom
 * legacy `auth_user.mata_pelajaran_id`) untuk mapel yang belum punya `pengampuId`.
 * Mencocokkan berdasarkan ID mapel terlebih dahulu, lalu nama mapel dalam sekolah
 * yang sama agar tetap akurat lintas semester/kelas.
 */
export async function resolveFallbackTeachersByMapel(
	sekolahId: number,
	mapels: Array<{ id: number; nama: string }>
): Promise<Map<number, FallbackMapelTeacher>> {
	const result = new Map<number, FallbackMapelTeacher>();
	if (!mapels.length) return result;

	const [pivotRows, legacyRows] = await Promise.all([
		db
			.select({
				mataPelajaranId: tableAuthUserMataPelajaran.mataPelajaranId,
				mapelNama: tableMataPelajaran.nama,
				pegawaiId: tableAuthUser.pegawaiId,
				pegawaiNama: tablePegawai.nama,
				pegawaiNip: tablePegawai.nip,
				namaLengkap: tableAuthUser.namaLengkap,
				username: tableAuthUser.username
			})
			.from(tableAuthUserMataPelajaran)
			.innerJoin(tableAuthUser, eq(tableAuthUserMataPelajaran.authUserId, tableAuthUser.id))
			.innerJoin(
				tableMataPelajaran,
				eq(tableAuthUserMataPelajaran.mataPelajaranId, tableMataPelajaran.id)
			)
			.innerJoin(tableKelas, eq(tableMataPelajaran.kelasId, tableKelas.id))
			.leftJoin(tablePegawai, eq(tableAuthUser.pegawaiId, tablePegawai.id))
			.where(eq(tableKelas.sekolahId, sekolahId)),
		db
			.select({
				mataPelajaranId: tableAuthUser.mataPelajaranId,
				mapelNama: tableMataPelajaran.nama,
				pegawaiId: tableAuthUser.pegawaiId,
				pegawaiNama: tablePegawai.nama,
				pegawaiNip: tablePegawai.nip,
				namaLengkap: tableAuthUser.namaLengkap,
				username: tableAuthUser.username
			})
			.from(tableAuthUser)
			.innerJoin(tableMataPelajaran, eq(tableAuthUser.mataPelajaranId, tableMataPelajaran.id))
			.innerJoin(tableKelas, eq(tableMataPelajaran.kelasId, tableKelas.id))
			.leftJoin(tablePegawai, eq(tableAuthUser.pegawaiId, tablePegawai.id))
			.where(and(eq(tableKelas.sekolahId, sekolahId), isNotNull(tableAuthUser.mataPelajaranId)))
	]);

	const byId = new Map<number, FallbackMapelTeacher>();
	const byName = new Map<string, FallbackMapelTeacher>();

	for (const row of [...pivotRows, ...legacyRows]) {
		const nama = pickName(row);
		if (!nama) continue;
		const teacher: FallbackMapelTeacher = {
			pegawaiId: row.pegawaiId ?? null,
			nama,
			nip: row.pegawaiNip ?? null
		};
		if (row.mataPelajaranId && !byId.has(row.mataPelajaranId)) {
			byId.set(row.mataPelajaranId, teacher);
		}
		const key = normName(row.mapelNama);
		if (key && !byName.has(key)) {
			byName.set(key, teacher);
		}
	}

	for (const m of mapels) {
		const hit = byId.get(m.id) ?? byName.get(normName(m.nama));
		if (hit) result.set(m.id, hit);
	}

	return result;
}
