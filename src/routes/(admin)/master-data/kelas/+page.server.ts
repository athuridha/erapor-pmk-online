import db from '$lib/server/db';
import { invalidateAcademicCache, resolveSekolahAcademicContext } from '$lib/server/db/academic';
import { ensureJurusanSchema } from '$lib/server/db/ensure-jurusan';
import {
	tableAuthUser,
	tableJurusan,
	tableKelas,
	tableMurid,
	tableMataPelajaran
} from '$lib/server/db/schema';
import { hapusMasterData } from '$lib/admin/master-data.server';
import { deletePegawaiIfOrphaned } from '$lib/server/pengguna-merge';
import { getRingkasanKelas } from '$lib/server/statistik-kelas';
import { fail, redirect } from '@sveltejs/kit';
import { and, asc, count, eq } from 'drizzle-orm';
import { isAdminUser, isAuthorizedUser } from '../../../pengguna/permissions';
import type { Actions, PageServerLoad } from './$types';

function perkayaRingkasanKelas<
	T extends {
		ringkasan: {
			totalKelas: number;
			totalMurid: number;
			totalLakiLaki: number;
			totalPerempuan: number;
			persenNilai: number;
			kelasPerluPerhatian: number;
		} | null;
		daftarKelas: Array<{
			waliKelas: string | null;
			jumlahMapel: number;
			sakit: number;
			izin: number;
			alfa: number;
		}>;
	}
>(hasil: T) {
	if (!hasil.ringkasan) return null;
	const totalKelas = hasil.daftarKelas.length;
	const waliTerisi = hasil.daftarKelas.filter((kelas) => Boolean(kelas.waliKelas)).length;
	const tanpaWali = Math.max(0, totalKelas - waliTerisi);
	const totalBarisMapel = hasil.daftarKelas.reduce((total, kelas) => total + kelas.jumlahMapel, 0);
	const rataMapel = totalKelas > 0 ? Math.round(totalBarisMapel / totalKelas) : 0;
	const sakit = hasil.daftarKelas.reduce((total, kelas) => total + kelas.sakit, 0);
	const izin = hasil.daftarKelas.reduce((total, kelas) => total + kelas.izin, 0);
	const alfa = hasil.daftarKelas.reduce((total, kelas) => total + kelas.alfa, 0);

	return {
		totalKelas,
		waliTerisi,
		tanpaWali,
		totalMurid: hasil.ringkasan.totalMurid,
		totalLakiLaki: hasil.ringkasan.totalLakiLaki,
		totalPerempuan: hasil.ringkasan.totalPerempuan,
		rataMapel,
		persenNilai: hasil.ringkasan.persenNilai,
		kelasPerluPerhatian: hasil.ringkasan.kelasPerluPerhatian,
		sakit,
		izin,
		alfa
	};
}

const REQUIRED_PERMISSION: UserPermission = 'overview_semua_kelas';

export const load: PageServerLoad = async ({ url, locals, depends }) => {
	depends('app:kelas');
	if (!isAuthorizedUser([REQUIRED_PERMISSION], locals.user)) {
		redirect(303, `/forbidden?required=${REQUIRED_PERMISSION}`);
	}

	const meta: PageMeta = {
		title: 'Data Kelas',
		description:
			'Kelola rombongan belajar, fase, wali kelas, jumlah siswa, mata pelajaran, dan progres nilai'
	};

	const sekolahId = locals.sekolah?.id ?? null;
	if (!sekolahId) {
		return {
			meta,
			semesterOptions: [],
			semesterTerpilih: null,
			semesterAktifId: null,
			jurusanOptions: [],
			ringkasan: null,
			daftarKelas: []
		};
	}

	await ensureJurusanSchema();

	const [academic, jurusanOptions] = await Promise.all([
		resolveSekolahAcademicContext(sekolahId),
		db.query.tableJurusan.findMany({
			where: eq(tableJurusan.sekolahId, sekolahId),
			columns: { id: true, kode: true, nama: true },
			orderBy: asc(tableJurusan.kode)
		})
	]);
	const semesterOptions = academic.tahunAjaranList
		.flatMap((tahunAjaran) =>
			tahunAjaran.semester.map((semester) => ({
				id: semester.id,
				nama: semester.nama,
				tipe: semester.tipe,
				tahunAjaran: tahunAjaran.nama
			}))
		)
		.sort((a, b) => {
			const cmpTahun = b.tahunAjaran.localeCompare(a.tahunAjaran);
			if (cmpTahun !== 0) return cmpTahun;
			const urutanTipe = (t: string | null) => (t === 'ganjil' ? 0 : t === 'genap' ? 1 : 2);
			return urutanTipe(a.tipe) - urutanTipe(b.tipe);
		});

	const requested = Number(url.searchParams.get('semester'));
	const semesterTerpilih =
		semesterOptions.find((item) => item.id === requested) ??
		semesterOptions.find((item) => item.id === academic.activeSemesterId) ??
		semesterOptions[0] ??
		null;

	if (!semesterTerpilih) {
		return {
			meta,
			semesterOptions,
			semesterTerpilih: null,
			semesterAktifId: academic.activeSemesterId,
			jurusanOptions,
			ringkasan: null,
			daftarKelas: []
		};
	}

	const { daftarKelas, ringkasan } = await getRingkasanKelas(sekolahId, semesterTerpilih.id);

	return {
		meta,
		semesterOptions,
		semesterTerpilih,
		semesterAktifId: academic.activeSemesterId,
		jurusanOptions,
		ringkasan: perkayaRingkasanKelas({ daftarKelas, ringkasan }),
		daftarKelas
	};
};

export const actions: Actions = {
	hapus: async ({ request, locals }) => {
		if (!locals.user || !isAdminUser(locals.user)) {
			return fail(403, { fail: 'Hanya admin dan kepala sekolah yang dapat menghapus kelas.' });
		}
		const sekolahId = locals.sekolah?.id ?? null;
		if (!sekolahId) {
			return fail(401, { fail: 'Sekolah aktif tidak ditemukan.' });
		}

		const formData = await request.formData();
		const id = Number(formData.get('id'));
		if (!Number.isInteger(id) || id <= 0) {
			return fail(400, { fail: 'ID kelas tidak valid.' });
		}

		const kelas = await db.query.tableKelas.findFirst({
			columns: { id: true, nama: true, waliKelasId: true },
			where: and(eq(tableKelas.id, id), eq(tableKelas.sekolahId, sekolahId))
		});
		if (!kelas) {
			return fail(404, { fail: 'Kelas tidak ditemukan.' });
		}

		// Pastikan kelas sudah kosong dari murid & mapel sebelum memutus referensi auth_user.kelasId
		const [{ n: nMurid } = { n: 0 }] = await db
			.select({ n: count() })
			.from(tableMurid)
			.where(and(eq(tableMurid.kelasId, id), eq(tableMurid.belumAdaKelas, false)));
		if (nMurid > 0) {
			return fail(400, {
				fail: `Kelas ${kelas.nama} masih memiliki ${nMurid} siswa. Pindahkan atau hapus siswanya terlebih dahulu.`
			});
		}

		const [{ n: nMapel } = { n: 0 }] = await db
			.select({ n: count() })
			.from(tableMataPelajaran)
			.where(eq(tableMataPelajaran.kelasId, id));
		if (nMapel > 0) {
			return fail(400, {
				fail: `Kelas ${kelas.nama} masih memiliki ${nMapel} mata pelajaran. Hapus mata pelajarannya terlebih dahulu.`
			});
		}

		await db
			.update(tableAuthUser)
			.set({ kelasId: null, updatedAt: new Date().toISOString() })
			.where(eq(tableAuthUser.kelasId, id));

		const hasil = await hapusMasterData(sekolahId, 'kelas', id);
		if (hasil.fail) {
			return fail(400, { fail: hasil.fail });
		}

		if (kelas.waliKelasId) {
			await deletePegawaiIfOrphaned(kelas.waliKelasId);
		}
		invalidateAcademicCache(sekolahId);

		return { message: `Kelas ${kelas.nama} berhasil dihapus.` };
	}
};
