import { deriveColumnShareMap, groupFormatifByLingkup, tpShares } from '$lib/nilai-sumatif-lingkup';

export type TujuanNilai = {
	id: number;
	mataPelajaranId: number;
	lingkupMateri: string;
	deskripsi: string;
	jenisAsesmen: string | null;
	bobot: number;
	bobotTp: number;
	teknikSingkatan?: string | null;
};

export type BobotNilai = {
	uts?: number;
	pengaturanSts?: import('$lib/penilaian-sts').StsPlan | null;
	merdeka?: boolean;
	lingkup: number;
	sts: number;
	sas: number;
};
export type JenisKolom = 'F' | 'S' | 'AS';
export type KolomNilai = {
	bobot?: number;
	bobotTp?: number;
	id: number;
	mapelId: number;
	label: string;
	deskripsi: string;
	share: number;
	weight: number;
};

export type KelompokNilai = {
	jenis: JenisKolom;
	label: string;
	bobot: number;
	cols: KolomNilai[];
};

export const MATRIX_VERSION = 'erapor-matriks-v1';
export const MATRIX_KEYS_ROW = 5;
export const MATRIX_FIRST_ROW = MATRIX_KEYS_ROW + 1;

export function kelompokTemplateKelas(
	tujuan: TujuanNilai[],
	mapelIds: number[],
	fase?: string | null,
	legacySumatifIds: ReadonlySet<number> = new Set()
) {
	const ids = [...new Set(mapelIds)];
	const active = tujuan.filter((t) => ids.includes(t.mataPelajaranId));
	const formatif = active.filter((t) => t.jenisAsesmen !== 'sumatif' && t.jenisAsesmen !== 'as');
	const groups: KelompokNilai[] = groupFormatifByLingkup(formatif).map((group) => {
		const shares = tpShares(group.cols);
		return {
			jenis: 'F',
			label: group.lingkupMateri,
			bobot: group.bobot,
			cols: group.cols.map((t, i) => ({
				id: t.id,
				bobot: t.bobot,
				bobotTp: t.bobotTp,
				mapelId: t.mataPelajaranId,
				label: `TP ${i + 1}` + (t.teknikSingkatan ? ' · ' + t.teknikSingkatan : ''),
				deskripsi: t.deskripsi,
				share: shares.get(t.id) ?? 100,
				weight: group.cols.some((c) => c.bobotTp) ? (shares.get(t.id) ?? 100) : 1
			}))
		};
	});

	const faseLabel = fase?.trim().replace(/^fase\s*/i, '');
	for (const jenis of ['S', 'AS'] as const) {
		const prefix = '(' + jenis + ')';
		const fallback = jenis === 'S' ? 'Sumatif sebelumnya' : 'Akhir Semester';
		for (const mapelId of ids) {
			const items = active.filter(
				(t) =>
					t.mataPelajaranId === mapelId && t.jenisAsesmen === (jenis === 'S' ? 'sumatif' : 'as')
			);
			const shares = deriveColumnShareMap(items);
			const cols = items.map((item, index) => {
				const raw = item.lingkupMateri.trim();
				const label =
					!raw || raw.toLowerCase() === 'tanpa lingkup materi'
						? jenis === 'AS'
							? prefix
							: prefix + ' ' + (faseLabel ? 'Fase ' + faseLabel : '#' + (index + 1))
						: raw.startsWith(prefix)
							? raw
							: prefix + ' ' + raw;
				return {
					id: item.id,
					mapelId,
					label,
					deskripsi: item.deskripsi,
					share: shares.get(item.id) ?? 100,
					weight: item.bobot > 0 ? item.bobot : 1
				};
			});
			// Keep the aggregate S input only for subjects with historical scores.
			if (!cols.length) {
				if (jenis === 'S' && !legacySumatifIds.has(mapelId)) continue;
				cols.push({ id: 0, mapelId, label: fallback, deskripsi: '', share: 100, weight: 1 });
			}
			groups.push({
				jenis,
				label: jenis === 'S' ? 'Sumatif' : 'Sumatif Akhir Semester',
				bobot: 100,
				cols
			});
		}
	}
	return groups;
}
