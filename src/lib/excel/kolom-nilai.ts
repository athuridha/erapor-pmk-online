import { groupFormatifByLingkup } from '$lib/nilai-sumatif-lingkup';

type Tujuan = {
	id: number;
	lingkupMateri: string;
	deskripsi: string;
	jenisAsesmen: string | null;
};

type TemplateGroup = {
	label: string;
	cols: Array<{ tpId: number | null; subLabel: string; deskripsi: string }>;
};

export function kelompokTemplate(tujuan: Tujuan[]): TemplateGroup[] {
	const formatif = tujuan.filter((t) => t.jenisAsesmen !== 'sumatif' && t.jenisAsesmen !== 'as');
	const groups: TemplateGroup[] = groupFormatifByLingkup(formatif).map((g) => ({
		label: g.lingkupMateri,
		cols: g.cols.map((t, i) => ({
			tpId: t.id,
			subLabel: `TP ${i + 1}`,
			deskripsi: t.deskripsi
		}))
	}));

	for (const jenis of ['sumatif', 'as']) {
		const kolom = tujuan.filter((t) => t.jenisAsesmen === jenis);
		const kode = jenis === 'sumatif' ? 'S' : 'AS';
		groups.push({
			label: jenis === 'sumatif' ? 'Sumatif Tengah Semester' : 'Sumatif Akhir Semester',
			cols: kolom.length
				? kolom.map((t, i) => ({
						tpId: t.id,
						subLabel: `${kode} ${i + 1}`,
						deskripsi: t.deskripsi
					}))
				: ['Tes', 'Non-Tes'].map((subLabel) => ({ tpId: null, subLabel, deskripsi: '' }))
		});
	}
	return groups;
}

// PKS can combine variants with different numbers of F, S and AS columns.
export function kelompokTemplateKelas(
	tujuan: (Tujuan & { mataPelajaranId: number })[],
	mapelIds: number[]
) {
	const pilihan = [...new Set(mapelIds)].map((id) =>
		kelompokTemplate(tujuan.filter((t) => t.mataPelajaranId === id))
	);
	if (pilihan.length <= 1) return pilihan[0] ?? [];
	const terpanjang = (grup: TemplateGroup[][]) => {
		const lebar = (item: TemplateGroup[]) => item.reduce((n, g) => n + g.cols.length, 0);
		return grup.reduce((a, b) => (lebar(a) >= lebar(b) ? a : b));
	};
	return [
		...terpanjang(pilihan.map((g) => g.slice(0, -2))),
		...terpanjang(pilihan.map((g) => g.slice(-2, -1))),
		...terpanjang(pilihan.map((g) => g.slice(-1)))
	];
}
