// Varian / jenjang sederajat — daftar institusi yang setara untuk setiap jenjang
export const jenjangPendidikanSederajat: Record<
	'sd' | 'smp' | 'sma' | 'slb' | 'pkbm' | 'srt',
	{ key: string; label: string }[]
> = {
	sd: [
		{ key: 'sd', label: 'Sekolah Dasar (SD)' },
		{ key: 'mi', label: 'Madrasah Ibtidaiyah (MI)' },
		{ key: 'srd', label: 'Sekolah Rakyat Dasar (SRD)' }
	],
	smp: [
		{ key: 'smp', label: 'Sekolah Menengah Pertama (SMP)' },
		{ key: 'mts', label: 'Madrasah Tsanawiyah (MTs)' },
		{ key: 'srmp', label: 'Sekolah Rakyat Menengah Pertama (SRMP)' }
	],
	sma: [
		{ key: 'sma', label: 'Sekolah Menengah Atas (SMA)' },
		{ key: 'smk', label: 'Sekolah Menengah Kejuruan (SMK)' },
		{ key: 'ma', label: 'Madrasah Aliyah (MA)' },
		{ key: 'mak', label: 'Madrasah Aliyah Kejuruan (MAK)' },
		{ key: 'srma', label: 'Sekolah Rakyat Menengah Atas (SRMA)' }
	],
	slb: [{ key: 'slb', label: 'Sekolah Luar Biasa (SLB)' }],
	pkbm: [
		{ key: 'pkbm', label: 'Pusat Kegiatan Belajar Masyarakat (PKBM)' },
		{ key: 'skb', label: 'Sanggar Kegiatan Belajar (SKB)' }
	],
	srt: [{ key: 'srt', label: 'Sekolah Rakyat Terintegrasi (SRT)' }]
};

export const nauganOptions = [
	{ key: 'kemendikbud', label: 'Kementerian Pendidikan Dasar dan Menengah' },
	{ key: 'kemsos', label: 'Kementerian Sosial Republik Indonesia' },
	{ key: 'kemenag', label: 'Kementerian Agama Republik Indonesia' }
] as const;

export type NauganKey = (typeof nauganOptions)[number]['key'];

export const nauganLabelByKey = nauganOptions.reduce<Record<NauganKey, string>>(
	(acc, option) => {
		acc[option.key] = option.label;
		return acc;
	},
	{} as Record<NauganKey, string>
);

export const nauganHeaderByKey: Record<NauganKey, [string, string]> = {
	kemendikbud: ['KEMENTERIAN PENDIDIKAN DASAR DAN MENENGAH', 'REPUBLIK INDONESIA'],
	kemsos: ['KEMENTERIAN SOSIAL', 'REPUBLIK INDONESIA'],
	kemenag: ['KEMENTERIAN AGAMA', 'REPUBLIK INDONESIA']
};

export function resolveNaunganLabel(naungan?: string | null): string {
	const raw = (naungan ?? '').trim();
	if (!raw) return '-';
	const lower = raw.toLowerCase() as NauganKey;
	if (lower in nauganLabelByKey) return nauganLabelByKey[lower];
	return raw;
}

export function resolveNaunganHeaderLines(naungan?: string | null): string[] {
	const raw = (naungan ?? '').trim();
	if (!raw) return [...nauganHeaderByKey.kemendikbud];
	const lower = raw.toLowerCase();
	if (lower in nauganHeaderByKey) return [...nauganHeaderByKey[lower as NauganKey]];
	const matchedOpt = nauganOptions.find((o) => o.label.toLowerCase() === lower);
	if (matchedOpt) return [...nauganHeaderByKey[matchedOpt.key]];
	return [raw.toUpperCase()];
}

export type BaseJenjang = 'sd' | 'smp' | 'sma' | 'slb' | 'pkbm' | 'srt';

export function resolveJenjangLabel(
	jenjangPendidikan?: string | null,
	jenjangVariant?: string | null
): string {
	const variant = (jenjangVariant ?? '').trim();
	if (variant) {
		for (const group of Object.values(jenjangPendidikanSederajat)) {
			const found = group.find((v) => v.key.toLowerCase() === variant.toLowerCase());
			if (found) return found.label;
		}
		return variant;
	}
	const base = (jenjangPendidikan ?? '').trim().toLowerCase() as BaseJenjang;
	if (base && base in jenjangPendidikanSederajat) {
		return jenjangPendidikanSederajat[base][0]?.label ?? base.toUpperCase();
	}
	return '';
}

export function resolveJenjangInfo(
	input?: string | null,
	fallbackBase: BaseJenjang = 'sma'
): { jenjangPendidikan: BaseJenjang; jenjangVariant: string | null; label: string } {
	const raw = (input ?? '').trim();
	if (!raw) {
		return {
			jenjangPendidikan: fallbackBase,
			jenjangVariant: fallbackBase,
			label: resolveJenjangLabel(fallbackBase, fallbackBase)
		};
	}
	const lower = raw.toLowerCase();
	for (const [groupKey, list] of Object.entries(jenjangPendidikanSederajat)) {
		const found = list.find(
			(item) => item.key.toLowerCase() === lower || item.label.toLowerCase() === lower
		);
		if (found) {
			return {
				jenjangPendidikan: groupKey as BaseJenjang,
				jenjangVariant: found.key,
				label: found.label
			};
		}
	}
	let inferredBase: BaseJenjang = fallbackBase;
	if (/\b(sd|mi|srd|sekolah dasar|ibtidaiyah)\b/i.test(raw)) inferredBase = 'sd';
	else if (/\b(smp|mts|srmp|pertama|tsanawiyah)\b/i.test(raw)) inferredBase = 'smp';
	else if (/\b(slb|luar biasa)\b/i.test(raw)) inferredBase = 'slb';
	else if (/\b(pkbm|skb|kesetaraan)\b/i.test(raw)) inferredBase = 'pkbm';
	else if (/\b(srt|terintegrasi)\b/i.test(raw)) inferredBase = 'srt';
	else if (/\b(sma|smk|ma|mak|srma|kejuruan|atas|aliyah)\b/i.test(raw)) inferredBase = 'sma';
	return {
		jenjangPendidikan: inferredBase,
		jenjangVariant: raw,
		label: raw
	};
}

export function normalizeStatusKepalaValue(input?: string | null): string {
	const raw = (input ?? '').trim();
	if (!raw) return 'definitif';
	const lower = raw.toLowerCase();
	if (lower === 'definitif') return 'definitif';
	if (lower === 'plt' || lower.startsWith('plt ') || lower.includes('pelaksana tugas')) {
		return 'plt';
	}
	return raw;
}

const KOP_FALLBACK = '\u2014';

/**
 * Baris kop surat dinas berdasarkan jenjang/varian sekolah.
 * - Sekolah Rakyat (srd/srmp/srma/srt): hanya naungan, tanpa baris dinas.
 * - SLB/SMA/SMK: Pemerintah {provinsi} + Dinas Pendidikan dan Kebudayaan.
 * - Madrasah (mi/mts/ma/mak): naungan + Kantor Kemenag {kabupaten}.
 * - Selain itu: Pemerintah {kabupaten} + Dinas Pendidikan dan Kebudayaan.
 */
export function getKopSuratLines(input: {
	jenjangVariant?: string | null;
	naungan?: string | null;
	kabupaten: string;
	provinsi?: string | null;
}): string[] {
	const variant = (input.jenjangVariant ?? '').toLowerCase();
	const upper = (v: string | null | undefined) => (v ? v.toUpperCase() : KOP_FALLBACK);
	const kabupaten = upper(input.kabupaten);
	const provinsi = upper(input.provinsi);
	const naunganResolved = resolveNaunganLabel(input.naungan ?? 'kemendikbud');
	const naunganLabel = naunganResolved === '-' ? KOP_FALLBACK : naunganResolved.toUpperCase();

	if (['srd', 'srmp', 'srma', 'srt'].includes(variant)) {
		return [naunganLabel];
	}
	if (['slb', 'sma', 'smk'].includes(variant) || /\b(smk|sma|slb|kejuruan)\b/i.test(variant)) {
		const daerah = provinsi === KOP_FALLBACK ? kabupaten : provinsi;
		return [`PEMERINTAH ${daerah}`, 'DINAS PENDIDIKAN DAN KEBUDAYAAN'];
	}
	if (['mi', 'mts', 'ma', 'mak'].includes(variant)) {
		return [naunganLabel, `KANTOR KEMENAG ${kabupaten}`];
	}
	return [`PEMERINTAH ${kabupaten}`, 'DINAS PENDIDIKAN DAN KEBUDAYAAN'];
}

export const jenisKelamin: Record<Murid['jenisKelamin'], string> = {
	L: 'Laki-laki',
	P: 'Perempuan'
};

export const jenisMapel: Record<MataPelajaran['jenis'], string> = {
	belum_dipetakan: 'Belum Dipetakan',
	wajib: 'Mata Pelajaran Wajib',
	pilihan: 'Mata Pelajaran Pilihan',
	mulok: 'Muatan Lokal',
	kejuruan: 'Kejuruan',
	pemberdayaan: 'Muatan Pemberdayaan dan Keterampilan'
};

export const agamaMapelOptions = [
	{ key: 'umum', label: 'Umum', name: 'Pendidikan Agama dan Budi Pekerti' },
	{ key: 'islam', label: 'Islam', name: 'Pendidikan Agama Islam dan Budi Pekerti' },
	{ key: 'kristen', label: 'Kristen', name: 'Pendidikan Agama Kristen dan Budi Pekerti' },
	{ key: 'katolik', label: 'Katolik', name: 'Pendidikan Agama Katolik dan Budi Pekerti' },
	{ key: 'buddha', label: 'Buddha', name: 'Pendidikan Agama Buddha dan Budi Pekerti' },
	{ key: 'hindu', label: 'Hindu', name: 'Pendidikan Agama Hindu dan Budi Pekerti' },
	{ key: 'konghuchu', label: 'Konghuchu', name: 'Pendidikan Agama Konghuchu dan Budi Pekerti' },
	{
		key: 'kepercayaan',
		label: 'Kepercayaan',
		name: 'Pendidikan Kepercayaan terhadap Tuhan YME dan Budi Pekerti'
	}
] as const;

export type AgamaMapelKey = (typeof agamaMapelOptions)[number]['key'];

export const agamaParentOption = agamaMapelOptions[0];
export const agamaVariantOptions = agamaMapelOptions.filter((option) => option.key !== 'umum');
export const agamaParentName = agamaParentOption.name;
// Widened to string[] so list membership checks (includes/inArray) accept plain strings.
export const agamaVariantNames: string[] = agamaVariantOptions.map((option) => option.name);

export const agamaMapelNames: string[] = agamaMapelOptions.map((option) => option.name);

export const agamaMapelLabelByName = agamaMapelOptions.reduce<Record<string, string>>(
	(acc, option) => {
		acc[option.name] = option.label;
		return acc;
	},
	{}
);

export const agamaMapelKeyByName = agamaMapelOptions.reduce<Record<string, AgamaMapelKey>>(
	(acc, option) => {
		acc[option.name] = option.key;
		return acc;
	},
	{}
);

// PKS (Pendalaman Kitab Suci) options - follows same pattern as agama mapel
export const pksMapelOptions = [
	{ key: 'umum', label: 'Umum', name: 'Pendalaman Kitab Suci' },
	{ key: 'islam', label: 'Islam', name: 'Pendalaman Kitab Suci Islam' },
	{ key: 'kristen', label: 'Kristen', name: 'Pendalaman Kitab Suci Kristen' },
	{ key: 'katolik', label: 'Katolik', name: 'Pendalaman Kitab Suci Katolik' },
	{ key: 'buddha', label: 'Buddha', name: 'Pendalaman Kitab Suci Buddha' },
	{ key: 'hindu', label: 'Hindu', name: 'Pendalaman Kitab Suci Hindu' },
	{ key: 'konghuchu', label: 'Konghuchu', name: 'Pendalaman Kitab Suci Konghuchu' }
] as const;

export type PksMapelKey = (typeof pksMapelOptions)[number]['key'];

export const pksParentOption = pksMapelOptions[0];
export const pksVariantOptions = pksMapelOptions.filter((option) => option.key !== 'umum');
export const pksParentName = pksParentOption.name;
export const pksVariantNames = pksVariantOptions.map((option) => option.name);

export const pksMapelNames = pksMapelOptions.map((option) => option.name);

export const pksMapelLabelByName = pksMapelOptions.reduce<Record<string, string>>((acc, option) => {
	acc[option.name] = option.label;
	return acc;
}, {});

export const pksMapelKeyByName = pksMapelOptions.reduce<Record<string, PksMapelKey>>(
	(acc, option) => {
		acc[option.name] = option.key;
		return acc;
	},
	{}
);

export const profilPelajarPancasilaDimensions = [
	{
		key: 'ketakwaan',
		label: 'Keimanan dan Ketakwaan kepada Tuhan Yang Maha Esa'
	},
	{ key: 'kewargaan', label: 'Kewargaan' },
	{ key: 'penalaran-kritis', label: 'Penalaran kritis' },
	{ key: 'kreativitas', label: 'Kreativitas' },
	{ key: 'kolaborasi', label: 'Kolaborasi' },
	{ key: 'kemandirian', label: 'Kemandirian' },
	{ key: 'kesehatan', label: 'Kesehatan' },
	{ key: 'komunikasi', label: 'Komunikasi' }
] as const;

export type DimensiProfilLulusanKey = (typeof profilPelajarPancasilaDimensions)[number]['key'];

export const profilPelajarPancasilaDimensionLabelByKey = profilPelajarPancasilaDimensions.reduce<
	Record<DimensiProfilLulusanKey, string>
>(
	(acc, dim) => {
		acc[dim.key] = dim.label;
		return acc;
	},
	{} as Record<DimensiProfilLulusanKey, string>
);
