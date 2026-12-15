import { menurutNama } from '$lib/urutan-nama';
import { and, asc, eq, inArray } from 'drizzle-orm';
import db from '$lib/server/db';
import { loadCustomCetakForPrint } from '$lib/server/cetak/personal-customization';
import { queryInChunks } from '$lib/server/db/chunk';
import { getAksesMapelUser } from '$lib/server/mapel-access';
import { resolveFallbackTeachersByMapel } from '$lib/server/mapel-teacher';
import { computeNilaiAkhirRekap } from '$lib/server/nilai-akhir';
import {
	tableKelas,
	tableMataPelajaran,
	tableP5Projek,
	tablePegawai,
	tablePklKelompok
} from '$lib/server/db/schema';
import { buildKelasContext, fetchMuridList } from '$lib/server/route-utils';
import { loadAccessibleProgramUnggulan } from '$lib/server/program-unggulan';
import { getPortalTargetMode } from '$lib/server/portal-publish';
import { isAdminUser } from '../pengguna/permissions';

export type MapelJurnalCetakOption = {
	id: number;
	nama: string;
	kelasId: number;
	kelasNama: string | null;
	pengampuNama: string | null;
};

export type PklKelompokCetakItem = {
	id: number;
	nama: string;
	perusahaan: string | null;
	kelasNama: string | null;
	anggota: Array<{
		muridId: number;
		nama: string;
		nis: string | null;
		nisn: string | null;
	}>;
};

export type P5ProjekCetakItem = {
	id: number;
	tema: string;
	judul: string;
	kelasNama: string | null;
	anggota: Array<{
		muridId: number;
		nama: string;
		nis: string | null;
		nisn: string | null;
	}>;
};

export type ProgramUnggulanCetakItem = {
	id: number;
	nama: string;
	judul: string;
	guruNama: string | null;
	anggota: Array<{
		muridId: number;
		nama: string;
		nis: string | null;
		nisn: string | null;
		kelasNama: string | null;
	}>;
};

export async function load({ locals, url, depends, parent }) {
	depends('app:cetak');

	const parentData = await parent();
	const [{ sekolahId, kelasId, kelasIds, academicContext }, customCetak] = await Promise.all([
		buildKelasContext(locals, parentData, url),
		loadCustomCetakForPrint(locals, 'rapor')
	]);
	const defaultShowPkl = customCetak.teks.tampilkanPkl;

	const activeSemesterIdEarly =
		locals.activeSemesterId ?? academicContext?.activeSemesterId ?? null;
	const programUnggulanList: ProgramUnggulanCetakItem[] =
		sekolahId && activeSemesterIdEarly && locals.user
			? await loadAccessibleProgramUnggulan({
					sekolahId,
					semesterId: activeSemesterIdEarly,
					user: locals.user,
					kelasFilterId: kelasId ? Number(kelasId) : null
				})
					.then((list) =>
						list.map((item) => ({
							id: item.id,
							nama: item.nama,
							judul: item.judul,
							guruNama: item.guruNama,
							anggota: item.anggota.map((a) => ({
								muridId: a.muridId,
								nama: a.nama,
								nis: a.nis,
								nisn: a.nisn,
								kelasNama: a.kelasNama
							}))
						}))
					)
					.catch(() => [])
			: [];

	if (!sekolahId || !kelasIds.length) {
		return {
			academicContext,
			canPublishReports: false,
			canArchiveReports: isAdminUser(locals.user),
			kelasId,
			daftarMurid: [],
			muridCount: 0,
			piagamRankingOptions: [],
			pklKelompokList: [] as PklKelompokCetakItem[],
			p5ProjekList: [] as P5ProjekCetakItem[],
			programUnggulanList,
			daftarMapelJurnal: [] as MapelJurnalCetakOption[],
			tanggalMasuk: '',
			tanggalBagiRaport: '',
			defaultShowPkl
		};
	}

	const daftarMurid = await fetchMuridList(sekolahId, kelasId, kelasIds);
	const muridById = new Map(daftarMurid.map((m) => [m.id, m]));
	const targetKelasSet = new Set(kelasId ? [Number(kelasId)] : kelasIds);

	let piagamRankingOptions: Array<{
		muridId: number;
		peringkat: number;
		nama: string;
		nilaiRataRata: number | null;
	}> = [];

	if (kelasId) {
		const rekap = await computeNilaiAkhirRekap({ sekolahId, kelasId: Number(kelasId) });
		piagamRankingOptions = rekap.rows
			.filter(
				(row) => row.jumlahMapelDinilai > 0 && Number.isFinite(row.peringkat) && row.peringkat >= 1
			)
			.sort((a, b) => a.peringkat - b.peringkat)
			.slice(0, 4)
			.map((row) => ({
				muridId: row.id,
				peringkat: row.peringkat,
				nama: row.nama,
				nilaiRataRata: row.nilaiRataRata
			}));
	}

	const activeSemesterId = academicContext?.activeSemesterId ?? null;

	let pklKelompokList: PklKelompokCetakItem[];
	try {
		const pklRows = await db.query.tablePklKelompok.findMany({
			columns: { id: true, kelasId: true, nama: true },
			with: {
				kelas: { columns: { id: true, nama: true, semesterId: true } },
				perusahaan: { columns: { nama: true } },
				anggota: {
					columns: { muridId: true },
					with: { murid: { columns: { nama: true, nis: true, nisn: true } } }
				}
			},
			where: eq(tablePklKelompok.sekolahId, sekolahId),
			orderBy: [asc(tablePklKelompok.kelasId), asc(tablePklKelompok.nama)]
		});
		pklKelompokList = pklRows
			.filter((row) => {
				if (activeSemesterId && row.kelas?.semesterId !== activeSemesterId) return false;
				return targetKelasSet.has(row.kelasId);
			})
			.map((row) => ({
				id: row.id,
				nama: row.nama || `Kelompok ${row.id}`,
				perusahaan: row.perusahaan?.nama ?? null,
				kelasNama: row.kelas?.nama ?? null,
				anggota: row.anggota
					.map((a) => ({
						muridId: a.muridId,
						nama: a.murid?.nama ?? `Murid ${a.muridId}`,
						nis: a.murid?.nis ?? null,
						nisn: a.murid?.nisn ?? null
					}))
					.sort(menurutNama)
			}));
	} catch {
		pklKelompokList = [];
	}

	let p5ProjekList: P5ProjekCetakItem[];
	try {
		const p5Rows = await db.query.tableP5Projek.findMany({
			columns: { id: true, kelasId: true, tema: true, judul: true },
			with: {
				kelas: { columns: { nama: true, semesterId: true } },
				anggota: { columns: { muridId: true } }
			},
			where: and(eq(tableP5Projek.sekolahId, sekolahId)),
			orderBy: [asc(tableP5Projek.kelasId), asc(tableP5Projek.id)]
		});
		p5ProjekList = p5Rows
			.filter((row) => {
				if (activeSemesterId && row.kelas?.semesterId !== activeSemesterId) return false;
				return targetKelasSet.has(row.kelasId);
			})
			.map((row) => ({
				id: row.id,
				tema: row.tema || '',
				judul: row.judul || `Projek ${row.id}`,
				kelasNama: row.kelas?.nama ?? null,
				anggota: row.anggota
					.map((a) => {
						const m = muridById.get(a.muridId);
						return {
							muridId: a.muridId,
							nama: m?.nama ?? `Murid ${a.muridId}`,
							nis: m?.nis ?? null,
							nisn: m?.nisn ?? null
						};
					})
					.sort(menurutNama)
			}));
	} catch {
		p5ProjekList = [];
	}

	// Load subjects available for Jurnal Mengajar preview dropdown.
	const targetKelasIds = Array.from(targetKelasSet);
	let daftarMapelJurnal: MapelJurnalCetakOption[] = [];
	if (targetKelasIds.length > 0) {
		const rawMapel = await queryInChunks(targetKelasIds, (ids) =>
			db
				.select({
					id: tableMataPelajaran.id,
					nama: tableMataPelajaran.nama,
					namaLokal: tableMataPelajaran.namaLokal,
					urutan: tableMataPelajaran.urutan,
					kelasId: tableMataPelajaran.kelasId,
					kelasNama: tableKelas.nama,
					pengampuNama: tablePegawai.nama
				})
				.from(tableMataPelajaran)
				.innerJoin(tableKelas, eq(tableMataPelajaran.kelasId, tableKelas.id))
				.leftJoin(tablePegawai, eq(tableMataPelajaran.pengampuId, tablePegawai.id))
				.where(inArray(tableMataPelajaran.kelasId, ids))
		);

		let scopedMapel = rawMapel;
		const currentUser = locals.user as {
			id?: number;
			type?: string;
			pegawaiId?: number | null;
			mataPelajaranId?: number | null;
		} | null;
		if (
			currentUser?.type === 'user' &&
			!isAdminUser(locals.user) &&
			typeof currentUser.id === 'number'
		) {
			const akses = await getAksesMapelUser(
				{
					id: currentUser.id,
					pegawaiId: currentUser.pegawaiId,
					mataPelajaranId: currentUser.mataPelajaranId
				},
				kelasId ? Number(kelasId) : null,
				{ sekolahId, semesterId: activeSemesterId }
			);
			scopedMapel = rawMapel.filter(
				(m) => akses.ids.has(m.id) || akses.names.has(m.nama.trim().toLowerCase())
			);
		}

		// Fill fallback teacher names from auth_user_mata_pelajaran (exact ID or cross-semester name match).
		const missingPengampu = scopedMapel
			.filter((m) => !m.pengampuNama?.trim())
			.map((m) => ({ id: m.id, nama: m.nama }));
		const fallbackGuruByMapel = await resolveFallbackTeachersByMapel(sekolahId, missingPengampu);

		daftarMapelJurnal = scopedMapel
			.sort((a, b) => {
				const ua = a.urutan ?? 9999;
				const ub = b.urutan ?? 9999;
				if (ua !== ub) return ua - ub;
				const nameCmp = (a.namaLokal?.trim() || a.nama).localeCompare(
					b.namaLokal?.trim() || b.nama,
					'id'
				);
				if (nameCmp !== 0) return nameCmp;
				return (a.kelasNama ?? '').localeCompare(b.kelasNama ?? '', 'id');
			})
			.map((m) => ({
				id: m.id,
				nama: m.namaLokal?.trim() || m.nama,
				kelasId: m.kelasId,
				kelasNama: m.kelasNama ?? null,
				pengampuNama: m.pengampuNama?.trim() || fallbackGuruByMapel.get(m.id)?.nama || null
			}));
	}

	// Default date range for jurnal mengajar from active academic context
	let tanggalMasuk = '';
	let tanggalBagiRaport = '';
	if (academicContext?.activeTahunAjaranId && academicContext?.activeSemesterId) {
		const activeTa = academicContext.tahunAjaranList.find(
			(ta) => ta.id === academicContext.activeTahunAjaranId
		);
		const activeSemester = activeTa?.semester.find(
			(sem) => sem.id === academicContext.activeSemesterId
		);
		if (activeSemester) {
			tanggalMasuk = activeSemester.tanggalMasuk ?? '';
			tanggalBagiRaport = activeSemester.tanggalBagiRaport ?? '';
		}
	}

	return {
		academicContext,
		canPublishReports: getPortalTargetMode() === 'libsql',
		canArchiveReports:
			isAdminUser(locals.user) ||
			Boolean(
				locals.user?.pegawaiId &&
				parentData.daftarKelas?.some(
					(item) => item.id === Number(kelasId) && item.waliKelas?.id === locals.user?.pegawaiId
				)
			),
		kelasId,
		daftarMurid,
		muridCount: daftarMurid.length,
		piagamRankingOptions,
		pklKelompokList,
		p5ProjekList,
		programUnggulanList,
		daftarMapelJurnal,
		tanggalMasuk,
		tanggalBagiRaport,
		defaultShowPkl
	};
}
