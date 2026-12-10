import db from '$lib/server/db';
import { resolveSekolahAcademicContext } from '$lib/server/db/academic';
import {
	tableKelas,
	tableMurid,
	tablePegawai,
	tablePoinPelanggaran,
	tablePoinSiswa
} from '$lib/server/db/schema';
import { insertInChunks, queryInChunks } from '$lib/server/db/chunk';
import { fail, redirect } from '@sveltejs/kit';
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import { isAuthorizedUser } from '../../pengguna/permissions';

const REQUIRED_PERMISSION = 'administrasi_poin_siswa';

type PelanggaranRow = {
	id: number;
	nama: string;
	poin: number;
	kategori: string | null;
	dipakai: number;
};

type MuridRekap = {
	id: number;
	nama: string;
	nisn: string | null;
	kelasNama: string | null;
	totalPoin: number;
	jumlahRiwayat: number;
};

type RiwayatRow = {
	id: number;
	tanggal: string;
	catatan: string | null;
	muridNama: string;
	pelanggaranNama: string;
	poin: number;
	pelaporNama: string | null;
};

function isDuplicateNamaError(error: unknown) {
	return (
		error instanceof Error &&
		error.message.includes('UNIQUE constraint failed') &&
		error.message.includes('poin_pelanggaran')
	);
}

/** Murid scope: kelas aktif bila ada, semua kelas semester aktif bila mode admin (kelasAktif null). */
function muridScope(
	sekolahId: number,
	kelasAktifId: number | null,
	activeSemesterId: number | null
) {
	if (kelasAktifId) {
		return activeSemesterId
			? and(
					eq(tableMurid.sekolahId, sekolahId),
					eq(tableMurid.semesterId, activeSemesterId),
					eq(tableMurid.kelasId, kelasAktifId)
				)
			: and(eq(tableMurid.sekolahId, sekolahId), eq(tableMurid.kelasId, kelasAktifId));
	}
	return activeSemesterId
		? and(eq(tableMurid.sekolahId, sekolahId), eq(tableMurid.semesterId, activeSemesterId))
		: eq(tableMurid.sekolahId, sekolahId);
}

async function ambilPelanggaran(sekolahId: number): Promise<PelanggaranRow[]> {
	const pelanggaranList = await db.query.tablePoinPelanggaran.findMany({
		columns: { id: true, nama: true, poin: true, kategori: true },
		where: eq(tablePoinPelanggaran.sekolahId, sekolahId),
		orderBy: [asc(tablePoinPelanggaran.kategori), asc(tablePoinPelanggaran.nama)]
	});

	const pemakaian = await db
		.select({
			pelanggaranId: tablePoinSiswa.pelanggaranId,
			jumlah: sql<number>`count(*)`
		})
		.from(tablePoinSiswa)
		.where(eq(tablePoinSiswa.sekolahId, sekolahId))
		.groupBy(tablePoinSiswa.pelanggaranId);
	const pemakaianMap = new Map(pemakaian.map((row) => [row.pelanggaranId, row.jumlah ?? 0]));

	return pelanggaranList.map((row) => ({
		...row,
		dipakai: pemakaianMap.get(row.id) ?? 0
	}));
}

async function ambilRekap(
	sekolahId: number,
	kelasAktifId: number | null,
	activeSemesterId: number | null
): Promise<MuridRekap[]> {
	const rows = await db
		.select({
			id: tableMurid.id,
			nama: tableMurid.nama,
			nisn: tableMurid.nisn,
			kelasNama: tableKelas.nama,
			totalPoin: sql<number>`coalesce(sum(${tablePoinPelanggaran.poin}), 0)`,
			jumlahRiwayat: sql<number>`count(${tablePoinSiswa.id})`
		})
		.from(tableMurid)
		.leftJoin(tableKelas, eq(tableMurid.kelasId, tableKelas.id))
		.leftJoin(
			tablePoinSiswa,
			and(eq(tablePoinSiswa.muridId, tableMurid.id), eq(tablePoinSiswa.sekolahId, sekolahId))
		)
		.leftJoin(tablePoinPelanggaran, eq(tablePoinSiswa.pelanggaranId, tablePoinPelanggaran.id))
		.where(muridScope(sekolahId, kelasAktifId, activeSemesterId))
		.groupBy(tableMurid.id, tableMurid.nama, tableMurid.nisn, tableKelas.nama)
		.orderBy(asc(tableMurid.nama));

	return rows.map((row) => ({
		id: row.id,
		nama: row.nama,
		nisn: row.nisn,
		kelasNama: row.kelasNama,
		totalPoin: row.totalPoin ?? 0,
		jumlahRiwayat: row.jumlahRiwayat ?? 0
	}));
}

async function ambilRiwayat(
	sekolahId: number,
	kelasAktifId: number | null,
	activeSemesterId: number | null
): Promise<RiwayatRow[]> {
	const filter = and(
		eq(tablePoinSiswa.sekolahId, sekolahId),
		activeSemesterId ? eq(tableMurid.semesterId, activeSemesterId) : undefined,
		kelasAktifId ? eq(tableMurid.kelasId, kelasAktifId) : undefined
	);

	const rows = await db
		.select({
			id: tablePoinSiswa.id,
			tanggal: tablePoinSiswa.tanggal,
			catatan: tablePoinSiswa.catatan,
			muridNama: tableMurid.nama,
			pelanggaranNama: tablePoinPelanggaran.nama,
			poin: tablePoinPelanggaran.poin,
			pelaporNama: tablePegawai.nama
		})
		.from(tablePoinSiswa)
		.innerJoin(tableMurid, eq(tablePoinSiswa.muridId, tableMurid.id))
		.innerJoin(tablePoinPelanggaran, eq(tablePoinSiswa.pelanggaranId, tablePoinPelanggaran.id))
		.leftJoin(tablePegawai, eq(tablePoinSiswa.pelaporPegawaiId, tablePegawai.id))
		.where(filter)
		.orderBy(desc(tablePoinSiswa.id))
		.limit(10);

	return rows;
}

export async function load({ locals, depends, parent }) {
	depends('app:poin-siswa');

	if (!isAuthorizedUser([REQUIRED_PERMISSION], locals.user)) {
		redirect(303, `/forbidden?required=${REQUIRED_PERMISSION}`);
	}

	const parentData = await parent();
	const kelasAktif = parentData.kelasAktif as { id: number; nama: string } | null;
	const sekolahId = locals.sekolah?.id ?? null;

	if (!sekolahId) {
		return {
			meta: { title: 'Poin Siswa' } satisfies PageMeta,
			kelasAktif: null,
			daftarPelanggaran: [] as PelanggaranRow[],
			rekap: [] as MuridRekap[],
			riwayat: [] as RiwayatRow[]
		};
	}

	const kelasAktifId = kelasAktif?.id ?? null;
	const academicContext = await resolveSekolahAcademicContext(sekolahId);
	const activeSemesterId = academicContext.activeSemesterId;
	const [daftarPelanggaran, rekap, riwayat] = await Promise.all([
		ambilPelanggaran(sekolahId),
		ambilRekap(sekolahId, kelasAktifId, activeSemesterId),
		ambilRiwayat(sekolahId, kelasAktifId, activeSemesterId)
	]);

	return {
		meta: { title: 'Poin Siswa' } satisfies PageMeta,
		kelasAktif: kelasAktif ?? null,
		daftarPelanggaran,
		rekap,
		riwayat
	};
}

export const actions = {
	tambahPelanggaran: async ({ request, locals }) => {
		const sekolahId = locals.sekolah?.id;
		if (!sekolahId) {
			return fail(401, { fail: 'Sekolah tidak ditemukan' });
		}
		if (!isAuthorizedUser([REQUIRED_PERMISSION], locals.user)) {
			return fail(403, { fail: 'Anda tidak memiliki izin mengelola poin siswa.' });
		}

		const formData = await request.formData();
		const nama = formData.get('nama')?.toString().trim() ?? '';
		const kategori = formData.get('kategori')?.toString().trim() ?? '';
		const poinRaw = formData.get('poin');

		if (!nama) {
			return fail(400, { fail: 'Nama pelanggaran wajib diisi' });
		}

		const poin = Number(poinRaw);
		if (!poinRaw || poinRaw === '' || !Number.isInteger(poin) || poin < 0) {
			return fail(400, { fail: 'Poin wajib berupa bilangan bulat >= 0' });
		}

		// The (sekolah_id, nama) unique index rejects duplicates; surface a
		// friendly message instead of a raw DB error.
		try {
			await db.insert(tablePoinPelanggaran).values({
				sekolahId,
				nama,
				poin,
				kategori: kategori || null
			});
			return { message: 'Pelanggaran berhasil ditambahkan' };
		} catch (error) {
			if (isDuplicateNamaError(error)) {
				return fail(400, { fail: 'Pelanggaran dengan nama itu sudah ada.' });
			}
			throw error;
		}
	},

	hapusPelanggaran: async ({ request, locals }) => {
		const sekolahId = locals.sekolah?.id;
		if (!sekolahId) {
			return fail(401, { fail: 'Sekolah tidak ditemukan' });
		}
		if (!isAuthorizedUser([REQUIRED_PERMISSION], locals.user)) {
			return fail(403, { fail: 'Anda tidak memiliki izin mengelola poin siswa.' });
		}

		const formData = await request.formData();
		const id = Number(formData.get('id'));
		if (!Number.isInteger(id) || id <= 0) {
			return fail(400, { fail: 'Pelanggaran tidak valid' });
		}

		const pelanggaran = await db.query.tablePoinPelanggaran.findFirst({
			columns: { id: true },
			where: and(eq(tablePoinPelanggaran.id, id), eq(tablePoinPelanggaran.sekolahId, sekolahId))
		});
		if (!pelanggaran) {
			return fail(404, { fail: 'Pelanggaran tidak ditemukan' });
		}

		// Deleting cascades into poin_siswa (FK onDelete cascade); report impact.
		const [{ jumlah }] = await db
			.select({ jumlah: sql<number>`count(*)` })
			.from(tablePoinSiswa)
			.where(eq(tablePoinSiswa.pelanggaranId, id));

		await db.delete(tablePoinPelanggaran).where(eq(tablePoinPelanggaran.id, id));

		const riwayat = jumlah ?? 0;
		return {
			message: riwayat > 0 ? `${riwayat} riwayat ikut terhapus.` : 'Pelanggaran berhasil dihapus'
		};
	},

	beriPoin: async ({ request, locals }) => {
		const sekolahId = locals.sekolah?.id;
		if (!sekolahId) {
			return fail(401, { fail: 'Sekolah tidak ditemukan' });
		}
		if (!isAuthorizedUser([REQUIRED_PERMISSION], locals.user)) {
			return fail(403, { fail: 'Anda tidak memiliki izin mengelola poin siswa.' });
		}

		const formData = await request.formData();
		const muridId = Number(formData.get('muridId'));
		const pelanggaranId = Number(formData.get('pelanggaranId'));
		const tanggalRaw = formData.get('tanggal')?.toString().trim() ?? '';
		const catatan = formData.get('catatan')?.toString().trim() ?? '';

		if (!Number.isInteger(muridId) || muridId <= 0) {
			return fail(400, { fail: 'Murid tidak valid' });
		}
		if (!Number.isInteger(pelanggaranId) || pelanggaranId <= 0) {
			return fail(400, { fail: 'Pilih pelanggaran terlebih dahulu' });
		}

		const academicContext = await resolveSekolahAcademicContext(sekolahId);
		const activeSemesterId = academicContext.activeSemesterId;

		const murid = await db.query.tableMurid.findFirst({
			columns: { id: true },
			where: activeSemesterId
				? and(
						eq(tableMurid.id, muridId),
						eq(tableMurid.sekolahId, sekolahId),
						eq(tableMurid.semesterId, activeSemesterId)
					)
				: and(eq(tableMurid.id, muridId), eq(tableMurid.sekolahId, sekolahId))
		});
		if (!murid) {
			return fail(404, { fail: 'Murid tidak ditemukan' });
		}

		const pelanggaran = await db.query.tablePoinPelanggaran.findFirst({
			columns: { id: true },
			where: and(
				eq(tablePoinPelanggaran.id, pelanggaranId),
				eq(tablePoinPelanggaran.sekolahId, sekolahId)
			)
		});
		if (!pelanggaran) {
			return fail(404, { fail: 'Pelanggaran tidak ditemukan' });
		}

		const tanggal = tanggalRaw || new Date().toISOString().slice(0, 10);

		// Reporter = pegawai linked to the logged-in account; admins without a
		// pegawai record are saved as null (column is nullable).
		const pelaporPegawaiId =
			(locals.user as { pegawaiId?: number | null } | null)?.pegawaiId ?? null;

		await db.insert(tablePoinSiswa).values({
			sekolahId,
			muridId,
			pelanggaranId,
			tanggal,
			pelaporPegawaiId: pelaporPegawaiId ? Number(pelaporPegawaiId) : null,
			catatan: catatan || null
		});

		return { message: 'Poin berhasil diberikan' };
	},

	/** Beri satu pelanggaran yang sama untuk banyak murid sekaligus (multi-pilih). */
	beriPoinMassal: async ({ request, locals }) => {
		const sekolahId = locals.sekolah?.id;
		if (!sekolahId) {
			return fail(401, { fail: 'Sekolah tidak ditemukan' });
		}
		if (!isAuthorizedUser([REQUIRED_PERMISSION], locals.user)) {
			return fail(403, { fail: 'Anda tidak memiliki izin mengelola poin siswa.' });
		}

		const formData = await request.formData();
		const pelanggaranId = Number(formData.get('pelanggaranId'));
		const tanggalRaw = formData.get('tanggal')?.toString().trim() ?? '';
		const catatan = formData.get('catatan')?.toString().trim() ?? '';

		let muridIds: number[] = [];
		try {
			const parsed = JSON.parse(String(formData.get('muridIds') ?? '[]'));
			if (Array.isArray(parsed)) {
				muridIds = [
					...new Set(
						parsed
							.map((value) => Number(value))
							.filter((value) => Number.isInteger(value) && value > 0)
					)
				];
			}
		} catch {
			return fail(400, { fail: 'Daftar murid tidak valid.' });
		}
		if (!muridIds.length) {
			return fail(400, { fail: 'Pilih minimal satu murid.' });
		}
		if (muridIds.length > 300) {
			return fail(400, { fail: 'Maksimal 300 murid per sekali simpan.' });
		}

		if (!Number.isInteger(pelanggaranId) || pelanggaranId <= 0) {
			return fail(400, { fail: 'Pilih pelanggaran terlebih dahulu' });
		}

		const pelanggaran = await db.query.tablePoinPelanggaran.findFirst({
			columns: { id: true, poin: true, nama: true },
			where: and(
				eq(tablePoinPelanggaran.id, pelanggaranId),
				eq(tablePoinPelanggaran.sekolahId, sekolahId)
			)
		});
		if (!pelanggaran) {
			return fail(404, { fail: 'Pelanggaran tidak ditemukan' });
		}

		const academicContext = await resolveSekolahAcademicContext(sekolahId);
		const activeSemesterId = academicContext.activeSemesterId;

		// D1 menolak inArray >100 parameter — validasi murid per potongan.
		const validMuridIds = await queryInChunks(muridIds, async (ids) => {
			const rows = await db
				.select({ id: tableMurid.id })
				.from(tableMurid)
				.where(
					activeSemesterId
						? and(
								eq(tableMurid.sekolahId, sekolahId),
								eq(tableMurid.semesterId, activeSemesterId),
								inArray(tableMurid.id, ids)
							)
						: and(eq(tableMurid.sekolahId, sekolahId), inArray(tableMurid.id, ids))
				);
			return rows;
		});
		const validSet = new Set(validMuridIds.map((row) => row.id));
		const targetIds = muridIds.filter((id) => validSet.has(id));
		if (!targetIds.length) {
			return fail(404, { fail: 'Tidak ada murid valid pada pilihan ini.' });
		}

		const tanggal = tanggalRaw || new Date().toISOString().slice(0, 10);
		const pelaporPegawaiId =
			(locals.user as { pegawaiId?: number | null } | null)?.pegawaiId ?? null;

		await insertInChunks(
			targetIds.map((muridId) => ({
				sekolahId,
				muridId,
				pelanggaranId,
				tanggal,
				pelaporPegawaiId: pelaporPegawaiId ? Number(pelaporPegawaiId) : null,
				catatan: catatan || null
			})),
			6,
			(part) => db.insert(tablePoinSiswa).values(part)
		);

		const dilewati = muridIds.length - targetIds.length;
		return {
			message: `${targetIds.length} murid mendapat "${pelanggaran.nama}" (${pelanggaran.poin} poin)${
				dilewati ? `, ${dilewati} dilewati` : ''
			}.`
		};
	},

	hapusPoin: async ({ request, locals }) => {
		const sekolahId = locals.sekolah?.id;
		if (!sekolahId) {
			return fail(401, { fail: 'Sekolah tidak ditemukan' });
		}
		if (!isAuthorizedUser([REQUIRED_PERMISSION], locals.user)) {
			return fail(403, { fail: 'Anda tidak memiliki izin mengelola poin siswa.' });
		}

		const formData = await request.formData();
		const id = Number(formData.get('id'));
		if (!Number.isInteger(id) || id <= 0) {
			return fail(400, { fail: 'Riwayat tidak valid' });
		}

		const deleted = await db
			.delete(tablePoinSiswa)
			.where(and(eq(tablePoinSiswa.id, id), eq(tablePoinSiswa.sekolahId, sekolahId)))
			.returning({ id: tablePoinSiswa.id });

		if (!deleted.length) {
			return fail(404, { fail: 'Riwayat tidak ditemukan' });
		}

		return { message: 'Riwayat poin berhasil dihapus' };
	}
};
