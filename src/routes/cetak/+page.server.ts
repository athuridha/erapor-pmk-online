import { and, asc, eq } from 'drizzle-orm';
import db from '$lib/server/db';
import { loadCustomCetak } from '$lib/server/cetak/customization';
import { computeNilaiAkhirRekap } from '$lib/server/nilai-akhir';
import { tableP5Projek, tablePklKelompok } from '$lib/server/db/schema';
import { buildKelasContext, fetchMuridList } from '$lib/server/route-utils';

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

export async function load({ locals, url, depends, parent }) {
	depends('app:cetak');

	const parentData = await parent();
	const [{ sekolahId, kelasId, kelasIds, academicContext }, customCetak] = await Promise.all([
		buildKelasContext(locals, parentData, url),
		loadCustomCetak()
	]);
	const defaultShowPkl = customCetak.teks.tampilkanPkl;

	if (!sekolahId || !kelasIds.length) {
		return {
			academicContext,
			kelasId,
			daftarMurid: [],
			muridCount: 0,
			piagamRankingOptions: [],
			pklKelompokList: [] as PklKelompokCetakItem[],
			p5ProjekList: [] as P5ProjekCetakItem[],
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
					.sort((a, b) => a.nama.localeCompare(b.nama, 'id'))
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
					.sort((a, b) => a.nama.localeCompare(b.nama, 'id'))
			}));
	} catch {
		p5ProjekList = [];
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
		kelasId,
		daftarMurid,
		muridCount: daftarMurid.length,
		piagamRankingOptions,
		pklKelompokList,
		p5ProjekList,
		tanggalMasuk,
		tanggalBagiRaport,
		defaultShowPkl
	};
}
