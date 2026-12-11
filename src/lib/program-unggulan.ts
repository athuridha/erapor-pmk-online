export type PredikatUnggulan = 'A' | 'B' | 'C';

export const PREDIKAT_UNGGULAN_OPTIONS: readonly PredikatUnggulan[] = ['A', 'B', 'C'] as const;

export const PREDIKAT_UNGGULAN_LABEL: Record<PredikatUnggulan, string> = {
	A: 'Sangat Baik',
	B: 'Baik',
	C: 'Cukup'
};

export const PREDIKAT_TO_SCORE: Record<PredikatUnggulan, number> = {
	A: 90,
	B: 80,
	C: 70
};

export const DEFAULT_YAYASAN_PROGRAM_UNGGULAN = 'YAYASAN NUURUL IFAADAH';
export const DEFAULT_TELEPON_PROGRAM_UNGGULAN = '081276112012 - 085780822444';
export const DEFAULT_BATAS_A = 85;
export const DEFAULT_BATAS_B = 75;

/**
 * Convert A/B/C predikat into its canonical numeric score (90/80/70) for DB storage & averaging.
 */
export function predikatKeNilai(pred: PredikatUnggulan): number {
	return PREDIKAT_TO_SCORE[pred];
}

export function parseNilaiProgramUnggulan(raw: unknown): number | null {
	if (typeof raw !== 'number' && typeof raw !== 'string') return null;
	const text = String(raw).trim();
	if (!text) return null;
	const value = Number(text.replace(',', '.'));
	if (!Number.isNaN(value)) {
		return value >= 0 && value <= 100 ? value : null;
	}
	const predikat = parsePredikatInput(text);
	return predikat ? predikatKeNilai(predikat) : null;
}

/**
 * Parse a predikat input from UI or Excel: accepts 'A'/'B'/'C', 'Sangat Baik'/'Baik'/'Cukup',
 * or legacy 0-100 numeric values.
 */
export function parsePredikatInput(
	raw: unknown,
	batasA = DEFAULT_BATAS_A,
	batasB = DEFAULT_BATAS_B
): PredikatUnggulan | null {
	if (raw == null) return null;
	if (typeof raw === 'number') {
		return Number.isFinite(raw) && raw >= 0 && raw <= 100
			? nilaiKePredikat(raw, batasA, batasB)
			: null;
	}
	const text = String(raw).trim();
	if (!text) return null;
	const upper = text.toUpperCase();
	if (upper === 'A' || upper === 'SANGAT BAIK' || upper === 'SB') return 'A';
	if (upper === 'B' || upper === 'BAIK') return 'B';
	if (upper === 'C' || upper === 'CUKUP') return 'C';
	const num = Number(text.replace(',', '.'));
	if (Number.isFinite(num) && num >= 0 && num <= 100) {
		return nilaiKePredikat(num, batasA, batasB);
	}
	return null;
}

/**
 * Convert numeric score (0-100) into A/B/C predikat using program thresholds.
 */
export function nilaiKePredikat(
	nilai: number | null | undefined,
	batasA = DEFAULT_BATAS_A,
	batasB = DEFAULT_BATAS_B
): PredikatUnggulan | null {
	if (nilai == null || !Number.isFinite(nilai)) return null;
	if (nilai >= batasA) return 'A';
	if (nilai >= batasB) return 'B';
	return 'C';
}

/**
 * Parse newline-separated sub-materi lines into clean bullet items (without a./1./- prefixes).
 */
export function parseSubMateriLines(raw: string | null | undefined): string[] {
	if (!raw) return [];
	return raw
		.split(/\r?\n/)
		.map((line) =>
			line
				.trim()
				.replace(/^(?:[a-zA-Z][.)]\s+|\d+[.)]\s+|[-*•]\s+)/, '')
				.trim()
		)
		.filter((line) => line.length > 0);
}

function gabungDaftarIndonesia(items: string[]): string {
	if (items.length === 0) return '';
	if (items.length === 1) return items[0];
	if (items.length === 2) return `${items[0]} dan ${items[1]}`;
	return `${items.slice(0, -1).join(', ')}, serta ${items[items.length - 1]}`;
}

export interface MateriNilaiRingkas {
	materiId: number;
	judul: string;
	nilai: number | null;
	predikat: PredikatUnggulan | null;
}

export interface RingkasanNilaiProgramUnggulan {
	rataRata: number | null;
	predikat: PredikatUnggulan | null;
	deskripsiOtomatis: string;
	perMateri: MateriNilaiRingkas[];
}

/**
 * Compute per-materi predikat, arithmetic average, overall predikat, and automatic description.
 */
export function hitungRingkasanProgramUnggulan(
	materiList: Array<{ id: number; judul: string }>,
	nilaiByMateriId: Map<number, number> | Record<number, number | null | undefined>,
	batasA = DEFAULT_BATAS_A,
	batasB = DEFAULT_BATAS_B
): RingkasanNilaiProgramUnggulan {
	const getNilai = (materiId: number): number | null => {
		const raw =
			nilaiByMateriId instanceof Map ? nilaiByMateriId.get(materiId) : nilaiByMateriId[materiId];
		return raw != null && Number.isFinite(raw) ? raw : null;
	};

	const perMateri: MateriNilaiRingkas[] = materiList.map((m) => {
		const nilai = getNilai(m.id);
		return {
			materiId: m.id,
			judul: m.judul,
			nilai,
			predikat: nilaiKePredikat(nilai, batasA, batasB)
		};
	});

	const terisi = perMateri.filter((m) => m.nilai != null);
	if (terisi.length === 0) {
		return {
			rataRata: null,
			predikat: null,
			deskripsiOtomatis: '',
			perMateri
		};
	}

	const total = terisi.reduce((acc, item) => acc + (item.nilai ?? 0), 0);
	const rataRata = Math.round((total / terisi.length) * 10) / 10;
	const predikat = nilaiKePredikat(rataRata, batasA, batasB);

	const grupA = terisi.filter((m) => m.predikat === 'A').map((m) => m.judul);
	const grupB = terisi.filter((m) => m.predikat === 'B').map((m) => m.judul);
	const grupC = terisi.filter((m) => m.predikat === 'C').map((m) => m.judul);

	const bagian: string[] = [];
	if (grupA.length > 0) {
		bagian.push(`Menunjukkan penguasaan sangat baik pada materi ${gabungDaftarIndonesia(grupA)}`);
	}
	if (grupB.length > 0) {
		const awal = bagian.length === 0 ? 'Menunjukkan penguasaan baik' : 'serta baik';
		bagian.push(`${awal} pada materi ${gabungDaftarIndonesia(grupB)}`);
	}
	if (grupC.length > 0) {
		const awal =
			bagian.length === 0
				? 'Menunjukkan penguasaan cukup dan perlu pendampingan lebih lanjut'
				: 'namun masih perlu pendampingan pada materi';
		bagian.push(
			bagian.length === 0
				? `${awal} pada materi ${gabungDaftarIndonesia(grupC)}`
				: `${awal} ${gabungDaftarIndonesia(grupC)}`
		);
	}

	let deskripsiOtomatis = '';
	if (bagian.length === 1) {
		deskripsiOtomatis = `${bagian[0]}.`;
	} else if (bagian.length === 2) {
		deskripsiOtomatis = `${bagian[0]}, ${bagian[1]}.`;
	} else if (bagian.length >= 3) {
		deskripsiOtomatis = `${bagian[0]}, ${bagian[1]}, ${bagian[2]}.`;
	}

	return {
		rataRata,
		predikat,
		deskripsiOtomatis,
		perMateri
	};
}

/**
 * Format NIY/NIP cleanly for Program Unggulan report signatures.
 */
export function formatNiyNip(raw: string | null | undefined): string {
	const cleaned = (raw ?? '').trim();
	if (!cleaned || cleaned === '-' || /^0+$/.test(cleaned)) return '';
	if (/^(?:niy|nip)\b/i.test(cleaned)) return cleaned;
	const digitsOnly = cleaned.replace(/\D/g, '');
	if (digitsOnly.length === 18) return `NIP. ${cleaned}`;
	return `NIY. ${cleaned}`;
}
