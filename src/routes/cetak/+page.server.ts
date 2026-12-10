import { loadCustomCetak } from '$lib/server/cetak/customization';
import { computeNilaiAkhirRekap } from '$lib/server/nilai-akhir';
import { buildKelasContext, fetchMuridList } from '$lib/server/route-utils';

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
			tanggalMasuk: '',
			tanggalBagiRaport: '',
			defaultShowPkl
		};
	}

	const daftarMurid = await fetchMuridList(sekolahId, kelasId, kelasIds);

	let piagamRankingOptions: Array<{
		muridId: number;
		peringkat: number;
		nama: string;
		nilaiRataRata: number | null;
	}> = [];

	if (kelasId) {
		const rekap = await computeNilaiAkhirRekap({ sekolahId, kelasId: Number(kelasId) });
		piagamRankingOptions = rekap.rows
			.filter((row) => Number.isFinite(row.peringkat) && row.peringkat >= 1)
			.sort((a, b) => a.peringkat - b.peringkat)
			.slice(0, 4)
			.map((row) => ({
				muridId: row.id,
				peringkat: row.peringkat,
				nama: row.nama,
				nilaiRataRata: row.nilaiRataRata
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
		kelasId,
		daftarMurid,
		muridCount: daftarMurid.length,
		piagamRankingOptions,
		tanggalMasuk,
		tanggalBagiRaport,
		defaultShowPkl
	};
}
