import db from '$lib/server/db';
import { tableKelas, tableMataPelajaran, tableMurid } from '$lib/server/db/schema';
import { loadRekapKelas } from '$lib/server/rekap-nilai';
import { muridAktifDiKelas } from '$lib/server/route-utils';
import { and, asc, eq } from 'drizzle-orm';

function formatScore(value: number | null | undefined) {
	if (value == null || Number.isNaN(value)) return null;
	return Number.parseFloat(value.toFixed(2));
}

export type NilaiAkhirStudentRow = {
	id: number;
	nama: string;
	nilaiRataRata: number | null;
	jumlahMapelDinilai: number;
	totalMapelRelevan: number;
	peringkat: number;
};

export type NilaiAkhirRekap = {
	rows: NilaiAkhirStudentRow[];
	summary: {
		totalMurid: number;
		totalMuridDinilai: number;
		totalMapel: number;
	};
};

export async function computeNilaiAkhirRekap({
	sekolahId,
	kelasId
}: {
	sekolahId: number;
	kelasId: number;
}): Promise<NilaiAkhirRekap> {
	// Baca rekap tersimpan (satu baris per murid). Sebelumnya fungsi ini menyapu
	// seluruh `asesmen_sumatif` kelas setiap kali /cetak dibuka — pemakan jatah
	// D1 terbesar pada halaman cetak rapor dan piagam.
	const kelasRow = await db.query.tableKelas.findFirst({
		columns: { semesterId: true },
		where: and(eq(tableKelas.id, kelasId), eq(tableKelas.sekolahId, sekolahId))
	});
	if (!kelasRow) {
		return { rows: [], summary: { totalMurid: 0, totalMuridDinilai: 0, totalMapel: 0 } };
	}

	const [muridRecords, rekapRows, mapelRows] = await Promise.all([
		db.query.tableMurid.findMany({
			columns: { id: true, nama: true },
			where: and(
				eq(tableMurid.sekolahId, sekolahId),
				eq(tableMurid.kelasId, kelasId),
				muridAktifDiKelas()
			),
			orderBy: asc(tableMurid.nama)
		}),
		loadRekapKelas({ sekolahId, kelasId, semesterId: kelasRow.semesterId }),
		db.query.tableMataPelajaran.findMany({
			columns: { nama: true },
			where: and(
				eq(tableMataPelajaran.kelasId, kelasId),
				eq(tableMataPelajaran.kategori, 'intrakurikuler')
			)
		})
	]);

	const namaMurid = new Map(muridRecords.map((row) => [row.id, row.nama]));

	const rows: NilaiAkhirStudentRow[] = rekapRows
		.map((row) => ({
			id: row.muridId,
			nama: namaMurid.get(row.muridId) ?? '',
			nilaiRataRata: formatScore(row.nilaiRataRata),
			jumlahMapelDinilai: row.mapelDinilai,
			totalMapelRelevan: row.mapelRelevan,
			peringkat: row.peringkat
		}))
		.sort((a, b) => {
			if (a.nilaiRataRata == null && b.nilaiRataRata == null) {
				return a.nama.localeCompare(b.nama, 'id');
			}
			if (a.nilaiRataRata == null) return 1;
			if (b.nilaiRataRata == null) return -1;
			const diff = b.nilaiRataRata - a.nilaiRataRata;
			if (Math.abs(diff) > 0.0001) return diff;
			return a.nama.localeCompare(b.nama, 'id');
		});

	return {
		rows,
		summary: {
			totalMurid: rows.length,
			totalMuridDinilai: rows.filter((row) => row.jumlahMapelDinilai > 0).length,
			totalMapel: new Set(mapelRows.map((row) => row.nama)).size
		}
	};
}
