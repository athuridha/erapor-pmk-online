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
	return a.localeCompare(b, 'id', { numeric: true, sensitivity: 'base' });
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
		label
	};
}

export type KelompokKelas = KelasKelompokInfo & {
	kelasIds: number[];
	kelasNames: string[];
};

/** Build sorted grade + major clusters from a list of class rows. */
export function buildKelompokKelasList<T extends { id: number; nama: string }>(
	kelasRows: T[]
): KelompokKelas[] {
	const sortedRows = [...kelasRows].sort((a, b) => compareNamaKelas(a.nama, b.nama));
	const map = new Map<string, KelompokKelas>();
	for (const k of sortedRows) {
		const info = parseKelasKelompok(k.nama);
		let group = map.get(info.key);
		if (!group) {
			group = {
				...info,
				kelasIds: [],
				kelasNames: []
			};
			map.set(info.key, group);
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
