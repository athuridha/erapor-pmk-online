export const komponenNilai = {
	naLingkup: 'Formatif',
	stsTes: 'S tes',
	stsNonTes: 'S non-tes',
	sts: 'Sumatif',
	sasTes: 'AS tes',
	sasNonTes: 'AS non-tes',
	sas: 'Sumatif AS',
	nilaiAkhirAsli: 'Akhir asli',
	nilaiRevisi: 'Revisi',
	nilaiAkhir: 'Akhir',
	nilaiAkhirRts: 'Tengah semester',
	nilaiUts: 'Sumatif Tengah Semester (STS)'
};
export type Angka = number | null;
export type Nilai = Record<keyof typeof komponenNilai, Angka>;
export type Snapshot = {
	nilai: Nilai | null;
	tp: Record<number, number>;
	tuntas?: Record<number, boolean>;
	struktur: string;
};
export type PerubahanNilai = {
	nama: string;
	mapel: string;
	lama: Angka;
	baru: Angka;
	rincian: { label: string; lama: Angka | string; baru: Angka | string }[];
};
export type PratinjauNilai = {
	token: string;
	rows: PerubahanNilai[];
	skipped: number;
	errors: string[];
};

export function bandingkanNilai(before: Snapshot, after: Snapshot, labels: Record<number, string>) {
	const changes: PerubahanNilai['rincian'] = [];
	for (const id of new Set([...Object.keys(before.tp), ...Object.keys(after.tp)].map(Number))) {
		const lama = before.tp[id] ?? null,
			baru = after.tp[id] ?? null;
		if (lama !== baru) changes.push({ label: labels[id] ?? 'TP #' + id, lama, baru });
	}
	const status = (v?: boolean) => (v == null ? null : v ? 'Tuntas' : 'Belum tuntas');
	for (const id of new Set(
		[...Object.keys(before.tuntas ?? {}), ...Object.keys(after.tuntas ?? {})].map(Number)
	)) {
		const lama = status(before.tuntas?.[id]),
			baru = status(after.tuntas?.[id]);
		if (lama !== baru)
			changes.push({ label: 'Ketuntasan · ' + (labels[id] ?? 'TP #' + id), lama, baru });
	}
	for (const key of Object.keys(komponenNilai) as (keyof Nilai)[]) {
		const lama = before.nilai?.[key] ?? null,
			baru = after.nilai?.[key] ?? null;
		if (lama !== baru) changes.push({ label: komponenNilai[key], lama, baru });
	}
	return {
		lama: before.nilai?.nilaiAkhir ?? null,
		baru: after.nilai?.nilaiAkhir ?? null,
		rincian: changes
	};
}
