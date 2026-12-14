import { urutanNama } from '$lib/server/urutan-nama';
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
import { canAccessKelas } from '$lib/server/kelas-akses';
import { fail, redirect } from '@sveltejs/kit';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { isAdminUser, isAuthorizedUser } from '../../pengguna/permissions';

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

function validTanggalPoin(
	raw: string,
	context: Awaited<ReturnType<typeof resolveSekolahAcademicContext>>
): string | null {
	const value = raw || new Date().toISOString().slice(0, 10);
	const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
	if (!match) return null;
	const [, year, month, day] = match;
	const monthNumber = Number(month);
	const dayNumber = Number(day);
	if (
		monthNumber < 1 ||
		monthNumber > 12 ||
		dayNumber < 1 ||
		dayNumber > new Date(Date.UTC(Number(year), monthNumber, 0)).getUTCDate()
	) {
		return null;
	}
	if (value > new Date().toISOString().slice(0, 10)) return null;

	const semester = context.tahunAjaranList
		.flatMap((tahunAjaran) => tahunAjaran.semester)
		.find((item) => item.id === context.activeSemesterId);
	if (semester?.tanggalMulai && value < semester.tanggalMulai) return null;
	if (semester?.tanggalSelesai && value > semester.tanggalSelesai) return null;
	return value;
}

function isDuplicateNamaError(error: unknown) {
	return (
		error instanceof Error &&
		error.message.includes('UNIQUE constraint failed') &&
		error.message.includes('poin_pelanggaran')
	);
}

function parseKelasAktifId(formData: FormData): number | null | undefined {
	const raw = String(formData.get('kelasAktifId') ?? '').trim();
	if (!raw) return null;
	const id = Number(raw);
	return Number.isInteger(id) && id > 0 ? id : undefined;
}

async function loadMuridTargets(
	sekolahId: number,
	activeSemesterId: number | null,
	muridIds: number[]
) {
	return queryInChunks(muridIds, async (ids) =>
		db
			.select({ id: tableMurid.id, kelasId: tableMurid.kelasId })
			.from(tableMurid)
			.where(
				activeSemesterId
					? and(
							eq(tableMurid.sekolahId, sekolahId),
							eq(tableMurid.semesterId, activeSemesterId),
							inArray(tableMurid.id, ids)
						)
					: and(eq(tableMurid.sekolahId, sekolahId), inArray(tableMurid.id, ids))
			)
	);
}

async function validasiScopeMuridPoin(
	user: App.Locals['user'],
	sekolahId: number,
	activeSemesterId: number | null,
	activeKelasId: number | null | undefined,
	murid: Array<{ id: number; kelasId: number | null }>
): Promise<{ status: number; fail: string } | null> {
	if (activeKelasId === undefined) return { status: 400, fail: 'Kelas aktif tidak valid.' };
	if (!murid.length) return { status: 404, fail: 'Murid tidak ditemukan.' };

	if (activeKelasId != null && murid.some((row) => row.kelasId !== activeKelasId)) {
		return { status: 403, fail: 'Murid tidak berada di kelas aktif.' };
	}

	if (isAdminUser(user)) return null;
	if (activeKelasId == null) {
		return { status: 403, fail: 'Pilih kelas yang menjadi tanggung jawab Anda.' };
	}
	if (!(await canAccessKelas(user, sekolahId, activeKelasId, { semesterId: activeSemesterId }))) {
		return { status: 403, fail: 'Anda tidak berwenang mengelola poin di kelas ini.' };
	}
	return null;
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
		orderBy: urutanNama(tablePoinPelanggaran)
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
		.orderBy(...urutanNama(tableMurid));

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
		const activeKelasId = parseKelasAktifId(formData);

		if (!Number.isInteger(muridId) || muridId <= 0) {
			return fail(400, { fail: 'Murid tidak valid' });
		}
		if (!Number.isInteger(pelanggaranId) || pelanggaranId <= 0) {
			return fail(400, { fail: 'Pilih pelanggaran terlebih dahulu' });
		}

		const academicContext = await resolveSekolahAcademicContext(sekolahId);
		const activeSemesterId = academicContext.activeSemesterId;

		const murid = await loadMuridTargets(sekolahId, activeSemesterId, [muridId]);
		if (murid.length !== 1) return fail(404, { fail: 'Murid tidak ditemukan' });
		const scopeError = await validasiScopeMuridPoin(
			locals.user,
			sekolahId,
			activeSemesterId,
			activeKelasId,
			murid
		);
		if (scopeError) return fail(scopeError.status, { fail: scopeError.fail });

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

		const tanggal = validTanggalPoin(tanggalRaw, academicContext);
		if (!tanggal) {
			return fail(400, {
				fail: 'Tanggal harus valid, tidak di masa depan, dan berada dalam semester aktif.'
			});
		}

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
		const activeKelasId = parseKelasAktifId(formData);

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
		const validMurid = await loadMuridTargets(sekolahId, activeSemesterId, muridIds);
		if (validMurid.length !== muridIds.length) {
			return fail(404, { fail: 'Sebagian murid tidak ditemukan pada semester aktif.' });
		}
		const scopeError = await validasiScopeMuridPoin(
			locals.user,
			sekolahId,
			activeSemesterId,
			activeKelasId,
			validMurid
		);
		if (scopeError) return fail(scopeError.status, { fail: scopeError.fail });
		const targetIds = validMurid.map((row) => row.id);

		const tanggal = validTanggalPoin(tanggalRaw, academicContext);
		if (!tanggal) {
			return fail(400, {
				fail: 'Tanggal harus valid, tidak di masa depan, dan berada dalam semester aktif.'
			});
		}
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
