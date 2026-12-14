const ROMAN_MAP: Record<string, number> = {
	I: 1,
	II: 2,
	III: 3,
	IV: 4,
	V: 5,
	VI: 6,
	VII: 7,
	VIII: 8,
	IX: 9,
	X: 10,
	XI: 11,
	XII: 12
};

export const lastGradeOfFase: Record<string, number> = {
	'Fase A': 2,
	'Fase B': 4,
	'Fase C': 6,
	'Fase D': 9,
	'Fase E': 10,
	'Fase F': 12
};

const GRADUATING_FASES = ['Fase C', 'Fase D', 'Fase F'];
const GRADUATING_GRADES = [6, 9, 12];

function parseToken(token: string): number | null {
	const arab = parseInt(token, 10);
	if (Number.isFinite(arab)) return arab;
	const roman = ROMAN_MAP[token?.toUpperCase()];
	return roman ?? null;
}

export function parseTingkat(namaKelas: string): number | null {
	const tokens = namaKelas.split(' ').filter(Boolean);
	if (!tokens.length) return null;

	const first = parseToken(tokens[0]);
	if (first !== null) return first;

	// Handle "Kelas X IPA 1" → skip "Kelas"
	if (tokens.length > 1 && /^kelas$/i.test(tokens[0])) {
		return parseToken(tokens[1]);
	}

	return null;
}

export function compareNamaKelas(a: string, b: string): number {
	const ta = parseTingkat(a) ?? 999;
	const tb = parseTingkat(b) ?? 999;
	if (ta !== tb) return ta - tb;
	return a.trim().localeCompare(b.trim(), 'id', { numeric: true, sensitivity: 'base' });
}

export function menurutNamaKelas(a: { nama: string }, b: { nama: string }) {
	return compareNamaKelas(a.nama, b.nama);
}

export function isGraduatingFase(fase: string): boolean {
	return GRADUATING_FASES.includes(fase);
}

export function isGraduatingGrade(tingkat: number | null): boolean {
	return tingkat !== null && GRADUATING_GRADES.includes(tingkat);
}

const ARABIC_TO_ROMAN: Record<number, string> = {
	1: 'I',
	2: 'II',
	3: 'III',
	4: 'IV',
	5: 'V',
	6: 'VI',
	7: 'VII',
	8: 'VIII',
	9: 'IX',
	10: 'X',
	11: 'XI',
	12: 'XII'
};

export type KelasKelompokInfo = {
	key: string;
	tingkatOrder: number;
	tingkatLabel: string;
	jurusan: string | null;
	jurusanNama: string | null;
	label: string;
};

/**
 * Group parallel classes into grade + major clusters (e.g. `X RPL 1` &
 * `X RPL 2` -> tingkat `X`, jurusan `RPL`).
 */
export function parseKelasKelompok(namaKelas: string): KelasKelompokInfo {
	const cleaned = namaKelas
		.replace(/^kelas\s+/i, '')
		.replace(/\s+/g, ' ')
		.trim();
	const tokens = cleaned.split(/[\s-]+/).filter(Boolean);
	const tingkatNum = parseTingkat(namaKelas);
	const firstUpper = tokens[0]?.toUpperCase() ?? '';
	const tingkatLabel =
		tingkatNum != null
			? (ARABIC_TO_ROMAN[tingkatNum] ?? String(tingkatNum))
			: firstUpper || 'Lainnya';

	const restTokens = tingkatNum != null ? tokens.slice(1) : tokens;
	// Drop trailing class index (e.g. "1", "2") or trailing single-letter section ("A", "B")
	while (restTokens.length > 0 && /^\d+$/.test(restTokens[restTokens.length - 1])) {
		restTokens.pop();
	}
	if (
		restTokens.length > 0 &&
		restTokens[restTokens.length - 1].length === 1 &&
		/^[A-Z]$/i.test(restTokens[restTokens.length - 1])
	) {
		restTokens.pop();
	}

	const jurusanRaw = restTokens.join(' ').trim();
	const jurusan = jurusanRaw || null;
	const key = `${tingkatLabel}::${jurusan ? jurusan.toUpperCase() : '_'}`;
	const label = jurusan ? `Kelas ${tingkatLabel} · Jurusan ${jurusan}` : `Kelas ${tingkatLabel}`;

	return {
		key,
		tingkatOrder: tingkatNum ?? 999,
		tingkatLabel,
		jurusan,
		jurusanNama: null,
		label
	};
}

export type KelompokKelas = KelasKelompokInfo & {
	kelasIds: number[];
	kelasNames: string[];
};

/** Build sorted grade + major clusters from a list of class rows. */
export function buildKelompokKelasList<
	T extends {
		id: number;
		nama: string;
		jurusan?: { id?: number | null; kode?: string | null; nama?: string | null } | null;
		jurusanKode?: string | null;
		jurusanNama?: string | null;
	}
>(kelasRows: T[]): KelompokKelas[] {
	const sortedRows = [...kelasRows].sort((a, b) => compareNamaKelas(a.nama, b.nama));
	const map = new Map<string, KelompokKelas>();
	for (const k of sortedRows) {
		const parsed = parseKelasKelompok(k.nama);
		const dbKodeRaw = k.jurusan?.kode ?? k.jurusanKode ?? '';
		const dbKode = dbKodeRaw ? normalizeKodeJurusan(dbKodeRaw) : '';
		const dbNama = (k.jurusan?.nama ?? k.jurusanNama ?? '').trim() || null;

		const info: KelasKelompokInfo = dbKode
			? {
					...parsed,
					jurusan: dbKode,
					jurusanNama: dbNama,
					key: `${parsed.tingkatLabel}::${dbKode}`,
					label: `Kelas ${parsed.tingkatLabel} · Jurusan ${dbKode}`
				}
			: parsed;

		let group = map.get(info.key);
		if (!group) {
			group = {
				...info,
				kelasIds: [],
				kelasNames: []
			};
			map.set(info.key, group);
		} else if (!group.jurusanNama && info.jurusanNama) {
			group.jurusanNama = info.jurusanNama;
		}
		group.kelasIds.push(k.id);
		group.kelasNames.push(k.nama);
	}
	return [...map.values()].sort((a, b) => {
		if (a.tingkatOrder !== b.tingkatOrder) return a.tingkatOrder - b.tingkatOrder;
		if (a.tingkatLabel !== b.tingkatLabel)
			return a.tingkatLabel.localeCompare(b.tingkatLabel, 'id');
		return (a.jurusan ?? '').localeCompare(b.jurusan ?? '', 'id');
	});
}

export const SMK_TINGKAT_OPTIONS = ['X', 'XI', 'XII'] as const;

export function tingkatOptionsForJenjang(jenjang?: string | null): string[] {
	switch ((jenjang ?? '').toLowerCase()) {
		case 'sd':
			return ['I', 'II', 'III', 'IV', 'V', 'VI'];
		case 'smp':
			return ['VII', 'VIII', 'IX'];
		case 'slb':
		case 'pkbm':
		case 'srt':
			return ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII'];
		case 'sma':
		case 'smk':
		default:
			return [...SMK_TINGKAT_OPTIONS];
	}
}

export function defaultFaseUntukTingkat(tingkat: string | null | undefined): string {
	const key = (tingkat ?? '').trim().toUpperCase();
	switch (key) {
		case 'I':
		case 'II':
		case '1':
		case '2':
			return 'Fase A';
		case 'III':
		case 'IV':
		case '3':
		case '4':
			return 'Fase B';
		case 'V':
		case 'VI':
		case '5':
		case '6':
			return 'Fase C';
		case 'VII':
		case 'VIII':
		case 'IX':
		case '7':
		case '8':
		case '9':
			return 'Fase D';
		case 'X':
		case '10':
			return 'Fase E';
		case 'XI':
		case 'XII':
		case '11':
		case '12':
			return 'Fase F';
		default:
			return '';
	}
}

export function normalizeKodeJurusan(raw: string): string {
	return raw.trim().replace(/\s+/g, ' ').toUpperCase();
}

export function composeNamaKelas(parts: {
	tingkat?: string | null;
	kodeJurusan?: string | null;
	namaTambahan?: string | null;
}): string {
	const tingkat = (parts.tingkat ?? '').trim().replace(/\s+/g, ' ').toUpperCase();
	const kodeJurusan = parts.kodeJurusan ? normalizeKodeJurusan(parts.kodeJurusan) : '';
	const namaTambahan = (parts.namaTambahan ?? '').trim().replace(/\s+/g, ' ');
	return [tingkat, kodeJurusan, namaTambahan].filter(Boolean).join(' ');
}

export function parseKomponenKelas(
	namaKelas: string,
	knownKodes?: Iterable<string>
): { tingkat: string; kodeJurusan: string; namaTambahan: string } {
	const cleaned = namaKelas
		.replace(/^kelas\s+/i, '')
		.replace(/\s+/g, ' ')
		.trim();
	if (!cleaned) {
		return { tingkat: '', kodeJurusan: '', namaTambahan: '' };
	}

	const tokens = cleaned.split(' ').filter(Boolean);
	const firstNum = parseToken(tokens[0] ?? '');
	const tingkat = firstNum !== null ? (ARABIC_TO_ROMAN[firstNum] ?? String(firstNum)) : '';
	const restTokens = firstNum !== null ? tokens.slice(1) : tokens;
	const restStr = restTokens.join(' ').trim();

	if (restStr && knownKodes) {
		const sortedKodes = [
			...new Set([...knownKodes].map(normalizeKodeJurusan).filter(Boolean))
		].sort((a, b) => b.length - a.length || a.localeCompare(b, 'id'));
		const restUpper = restStr.toUpperCase();
		for (const kode of sortedKodes) {
			if (restUpper === kode || restUpper.startsWith(`${kode} `)) {
				return {
					tingkat,
					kodeJurusan: kode,
					namaTambahan: restStr.slice(kode.length).trim()
				};
			}
		}
	}

	const remaining = [...restTokens];
	const trailing: string[] = [];
	while (remaining.length > 0 && /^\d+$/.test(remaining[remaining.length - 1])) {
		trailing.unshift(remaining.pop()!);
	}
	if (
		trailing.length === 0 &&
		remaining.length > 0 &&
		/^[A-Za-z]$/.test(remaining[remaining.length - 1])
	) {
		trailing.unshift(remaining.pop()!);
	}

	return {
		tingkat,
		kodeJurusan: remaining.length ? normalizeKodeJurusan(remaining.join(' ')) : '',
		namaTambahan: trailing.join(' ')
	};
}

/**
 * Format major display as `"Nama (KODE)"` when both differ, or fallback to whichever exists.
 */
export function formatJurusanDisplay(
	jurusan?: { kode?: string | null; nama?: string | null } | null
): string | null {
	const kode = (jurusan?.kode ?? '').trim();
	const nama = (jurusan?.nama ?? '').trim();
	if (nama && kode && nama.toUpperCase() !== kode.toUpperCase()) {
		return `${nama} (${kode.toUpperCase()})`;
	}
	return nama || (kode ? kode.toUpperCase() : null) || null;
}

export type KelasJurusanGroup<T> = {
	key: string;
	kode: string | null;
	nama: string | null;
	label: string;
	items: T[];
};

/**
 * Group class rows by major (DB relation first, class name heuristic fallback),
 * sorted alphabetically by code with non-major ("Umum") last.
 */
export function groupKelasByJurusan<
	T extends {
		id: number;
		nama: string;
		fase?: string | null;
		jurusan?: { id?: number | null; kode?: string | null; nama?: string | null } | null;
	}
>(list: T[]): KelasJurusanGroup<T>[] {
	const sorted = [...list].sort((a, b) => compareNamaKelas(a.nama, b.nama));
	const buckets = new Map<string, KelasJurusanGroup<T>>();

	for (const item of sorted) {
		const dbKodeRaw = (item.jurusan?.kode ?? '').trim();
		const fallbackKode = parseKelasKelompok(item.nama).jurusan;
		const kode = dbKodeRaw
			? normalizeKodeJurusan(dbKodeRaw)
			: fallbackKode
				? normalizeKodeJurusan(fallbackKode)
				: null;
		const nama = (item.jurusan?.nama ?? '').trim() || null;
		const key = kode ?? '__umum__';
		const label = kode
			? nama && nama.toUpperCase() !== kode.toUpperCase()
				? `${kode} - ${nama}`
				: kode
			: 'Umum';

		let group = buckets.get(key);
		if (!group) {
			group = { key, kode, nama, label, items: [] };
			buckets.set(key, group);
		} else if (!group.nama && nama) {
			group.nama = nama;
			group.label =
				group.kode && nama.toUpperCase() !== group.kode.toUpperCase()
					? `${group.kode} - ${nama}`
					: (group.kode ?? 'Umum');
		}
		group.items.push(item);
	}

	return [...buckets.values()].sort((a, b) => {
		if (a.kode == null && b.kode != null) return 1;
		if (a.kode != null && b.kode == null) return -1;
		return (a.kode ?? 'ZZZ').localeCompare(b.kode ?? 'ZZZ', 'id');
	});
}

/** Pick active group from explicit query key, fallback kelas id, active class, or first group. */
export function resolveSelectedKelompok(
	kelompokList: KelompokKelas[],
	opts: {
		requestedKey?: string | null;
		requestedKelasId?: number | null;
		activeKelasId?: number | null;
	} = {}
): KelompokKelas | null {
	if (!kelompokList.length) return null;
	if (opts.requestedKey) {
		const byKey = kelompokList.find((g) => g.key === opts.requestedKey);
		if (byKey) return byKey;
	}
	const targetKelasId = opts.requestedKelasId ?? opts.activeKelasId ?? null;
	if (targetKelasId) {
		const byKelas = kelompokList.find((g) => g.kelasIds.includes(targetKelasId));
		if (byKelas) return byKelas;
	}
	return kelompokList[0] ?? null;
}
