import db from '$lib/server/db';
import { queryInChunks } from '$lib/server/db/chunk';
import { tableKelas, tableMurid, tableSemester, tableTahunAjaran } from '$lib/server/db/schema';
import { and, eq, inArray } from 'drizzle-orm';

export interface MuridProgresItem {
	tahunAjaran: string;
	kelasNama: string;
	tingkat: string;
	status: string;
}

export interface MuridProgresSummary {
	awalTingkat: string;
	awalTahunAjaran: string;
	mulaiDariX: boolean;
	awalLabel: string;
	posisiSekarangLabel: string;
	posisiSekarangTipe: 'aktif' | 'lulus' | 'keluar' | 'pindah' | 'nonaktif';
	isPosisiBerbeda: boolean;
	riwayatPerTahun: MuridProgresItem[];
	jejakRingkas: string;
}

type HistoryRow = {
	id: number;
	nis: string;
	nisn: string;
	semesterId: number;
	status: string;
	kelasNama: string;
	semTipe: string;
	semIsAktif: boolean;
	tahunAjaran: string;
};

function parseTingkat(kelasNama: string | null | undefined): string {
	return (kelasNama ?? '').trim().split(/\s+/)[0]?.toUpperCase() || '-';
}

function semSortKey(tahunAjaran: string, semTipe: string): number {
	const start = Number(tahunAjaran.split('/')[0]) || 0;
	return start * 10 + (semTipe === 'genap' ? 2 : 1);
}

/**
 * Muat ringkasan angkatan awal (mulai kelas X) & posisi kelas sekarang untuk daftar murid
 * dalam satu batch query lewat NISN/NIS.
 */
export async function loadMuridProgressionSummaries(
	sekolahId: number,
	muridList: Array<{
		id: number;
		nis: string;
		nisn: string;
		kelasNama?: string | null;
		status?: string | null;
	}>,
	viewedSemesterId: number | null,
	activeSemesterId: number | null
): Promise<Map<number, MuridProgresSummary>> {
	const result = new Map<number, MuridProgresSummary>();
	if (!sekolahId || !muridList.length) return result;

	const nisSet = new Set<string>();
	const nisnSet = new Set<string>();
	for (const m of muridList) {
		const nis = (m.nis ?? '').trim();
		const nisn = (m.nisn ?? '').trim();
		if (nis) nisSet.add(nis);
		if (nisn) nisnSet.add(nisn);
	}

	const selectCols = {
		id: tableMurid.id,
		nis: tableMurid.nis,
		nisn: tableMurid.nisn,
		semesterId: tableMurid.semesterId,
		status: tableMurid.status,
		kelasNama: tableKelas.nama,
		semTipe: tableSemester.tipe,
		semIsAktif: tableSemester.isAktif,
		tahunAjaran: tableTahunAjaran.nama
	};

	const [byNisRows, byNisnRows] = await Promise.all([
		nisSet.size > 0
			? queryInChunks([...nisSet], (part) =>
					db
						.select(selectCols)
						.from(tableMurid)
						.innerJoin(tableKelas, eq(tableKelas.id, tableMurid.kelasId))
						.innerJoin(tableSemester, eq(tableSemester.id, tableMurid.semesterId))
						.innerJoin(tableTahunAjaran, eq(tableTahunAjaran.id, tableSemester.tahunAjaranId))
						.where(and(eq(tableMurid.sekolahId, sekolahId), inArray(tableMurid.nis, part)))
				)
			: Promise.resolve([]),
		nisnSet.size > 0
			? queryInChunks([...nisnSet], (part) =>
					db
						.select(selectCols)
						.from(tableMurid)
						.innerJoin(tableKelas, eq(tableKelas.id, tableMurid.kelasId))
						.innerJoin(tableSemester, eq(tableSemester.id, tableMurid.semesterId))
						.innerJoin(tableTahunAjaran, eq(tableTahunAjaran.id, tableSemester.tahunAjaranId))
						.where(and(eq(tableMurid.sekolahId, sekolahId), inArray(tableMurid.nisn, part)))
				)
			: Promise.resolve([])
	]);

	const rowById = new Map<number, HistoryRow>();
	for (const r of [...byNisRows, ...byNisnRows]) {
		rowById.set(r.id, {
			id: r.id,
			nis: (r.nis ?? '').trim(),
			nisn: (r.nisn ?? '').trim(),
			semesterId: r.semesterId,
			status: r.status ?? 'aktif',
			kelasNama: (r.kelasNama ?? '-').trim(),
			semTipe: r.semTipe ?? 'ganjil',
			semIsAktif: Boolean(r.semIsAktif),
			tahunAjaran: (r.tahunAjaran ?? '').trim()
		});
	}

	const rowsByNis = new Map<string, HistoryRow[]>();
	const rowsByNisn = new Map<string, HistoryRow[]>();
	for (const r of rowById.values()) {
		if (r.nis) {
			const arr = rowsByNis.get(r.nis) ?? [];
			arr.push(r);
			rowsByNis.set(r.nis, arr);
		}
		if (r.nisn) {
			const arr = rowsByNisn.get(r.nisn) ?? [];
			arr.push(r);
			rowsByNisn.set(r.nisn, arr);
		}
	}

	for (const m of muridList) {
		const matchedMap = new Map<number, HistoryRow>();
		const nis = (m.nis ?? '').trim();
		const nisn = (m.nisn ?? '').trim();
		for (const r of rowsByNis.get(nis) ?? []) matchedMap.set(r.id, r);
		for (const r of rowsByNisn.get(nisn) ?? []) matchedMap.set(r.id, r);

		const history = [...matchedMap.values()].sort(
			(a, b) => semSortKey(a.tahunAjaran, a.semTipe) - semSortKey(b.tahunAjaran, b.semTipe)
		);

		if (!history.length) continue;

		const perTahun = new Map<string, MuridProgresItem>();
		for (const r of history) {
			const existing = perTahun.get(r.tahunAjaran);
			const nextStatus = existing?.status === 'lulus' || r.status === 'lulus' ? 'lulus' : r.status;
			perTahun.set(r.tahunAjaran, {
				tahunAjaran: r.tahunAjaran,
				kelasNama: r.kelasNama,
				tingkat: parseTingkat(r.kelasNama),
				status: nextStatus
			});
		}

		const riwayatPerTahun = [...perTahun.values()];
		const first = riwayatPerTahun[0];
		const latest = riwayatPerTahun[riwayatPerTahun.length - 1];

		const awalTingkat = first.tingkat;
		const awalTahunAjaran = first.tahunAjaran;
		let mulaiDariX = awalTingkat === 'X';
		let awalLabel = `Masuk ${awalTingkat} · ${awalTahunAjaran}`;
		if (awalTingkat === 'X') {
			awalLabel = `Mulai X · ${awalTahunAjaran}`;
		} else if (awalTahunAjaran === '2022/2023' && awalTingkat === 'XI') {
			mulaiDariX = true;
			awalLabel = 'Mulai X · 2021/2022';
		} else if (awalTahunAjaran === '2022/2023' && awalTingkat === 'XII') {
			mulaiDariX = true;
			awalLabel = 'Mulai X · 2020/2021';
		}

		const activeRow =
			activeSemesterId != null
				? history.find((r) => r.semesterId === activeSemesterId)
				: history.find((r) => r.semIsAktif);

		let posisiSekarangLabel: string;
		let posisiSekarangTipe: MuridProgresSummary['posisiSekarangTipe'];

		if (activeRow) {
			if (activeRow.status === 'keluar') {
				posisiSekarangLabel = 'Keluar';
				posisiSekarangTipe = 'keluar';
			} else if (activeRow.status === 'pindah') {
				posisiSekarangLabel = 'Pindah';
				posisiSekarangTipe = 'pindah';
			} else {
				posisiSekarangLabel = `${activeRow.kelasNama} (${activeRow.tahunAjaran})`;
				posisiSekarangTipe = 'aktif';
			}
		} else if (latest.status === 'lulus' || history.some((r) => r.status === 'lulus')) {
			posisiSekarangLabel = `Lulus (${latest.tahunAjaran})`;
			posisiSekarangTipe = 'lulus';
		} else {
			posisiSekarangLabel = `Terakhir ${latest.kelasNama} (${latest.tahunAjaran})`;
			posisiSekarangTipe = 'nonaktif';
		}

		const isPosisiBerbeda = Boolean(
			(viewedSemesterId && activeSemesterId && viewedSemesterId !== activeSemesterId) ||
			(activeRow && m.kelasNama && activeRow.kelasNama !== m.kelasNama)
		);

		result.set(m.id, {
			awalTingkat,
			awalTahunAjaran,
			mulaiDariX,
			awalLabel,
			posisiSekarangLabel,
			posisiSekarangTipe,
			isPosisiBerbeda,
			riwayatPerTahun,
			jejakRingkas: riwayatPerTahun.map((r) => `${r.kelasNama} (${r.tahunAjaran})`).join(' -> ')
		});
	}

	return result;
}
