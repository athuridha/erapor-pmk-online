export const LINGKUP_BOBOT_TOTAL = 100;
export const TANPA_LINGKUP_LABEL = 'Tanpa Lingkup Materi';
const TANPA_LINGKUP_KEY = '__tanpa_lingkup__';

export type FormatifLingkupItem = {
	id: number;
	mataPelajaranId?: number;
	deskripsi?: string | null;
	lingkupMateri: string | null | undefined;
	bobot?: number | null;
	bobotTp?: number | null;
};

type TpWeight = { id: number; bobotTp?: number | null };

/** An empty field means automatic. Only manual percentages are persisted. */
export function parseTpWeights(inputs: { id: number; value: string }[]) {
	const weights = new Map<number, number>();
	let total = 0;
	let automatic = 0;
	for (const { id, value } of inputs) {
		if (!Number.isSafeInteger(id) || id <= 0 || weights.has(id)) {
			return { error: 'Daftar TP tidak valid.' } as const;
		}
		const raw = value.trim().replace(',', '.');
		if (!raw) {
			automatic++;
			weights.set(id, 0);
			continue;
		}
		const weight = Number(raw);
		if (!/^\d+(?:\.\d{1,2})?$/.test(raw) || weight <= 0 || weight > 100) {
			return {
				error:
					'Isi bobot 0,01 sampai 100% dengan maksimal dua angka desimal, atau kosongkan untuk otomatis.'
			} as const;
		}
		total += Math.round(weight * 100);
		weights.set(id, weight);
	}
	if (automatic && total >= 10000) {
		return { error: 'Sisakan sebagian dari 100% untuk TP otomatis.' } as const;
	}
	if (!automatic && total !== 10000) {
		return {
			error: 'Jumlah bobot harus 100%. Kosongkan salah satu TP untuk mengisi sisanya otomatis.'
		} as const;
	}
	return { weights, error: null, automatic, remaining: (10000 - total) / 100 } as const;
}

/** Calculate full-precision percentages before filtering missing scores. */
export function tpShares(cols: TpWeight[]): Map<number, number> {
	const shares = new Map<number, number>();
	if (!cols.length) return shares;
	let manualTotal = 0;
	let automatic = 0;
	for (const col of cols) {
		const weight = sanitizeRawBobot(col.bobotTp);
		if (weight) manualTotal += Math.round(weight * 100);
		else automatic++;
		shares.set(col.id, weight);
	}
	// Adding, moving or deleting a TP can invalidate a previously complete distribution.
	// Give new automatic items an equal share when no remainder is available,
	// preserving the relative proportions of the remaining manual items.
	const autoShare =
		automatic && manualTotal < 10000
			? (10000 - manualTotal) / (100 * automatic)
			: 100 / cols.length;
	const manualShare = 100 - autoShare * automatic;
	for (const [id, weight] of shares) {
		shares.set(id, weight ? (weight * 100 * manualShare) / manualTotal : autoShare);
	}
	return shares;
}

export type FormatifLingkupGroup<T extends FormatifLingkupItem> = {
	key: string;
	mataPelajaranId: number | null;
	lingkupMateri: string;
	/** Effective percentage weight out of 100% per mapel, matching /intrakurikuler/[id]/tp-rl. */
	bobot: number;
	/** Raw saved bobot in DB (0 means auto-distributed). */
	rawBobot: number;
	/** True when explicitly set (> 0 in DB); false when auto-distributed. */
	isManual: boolean;
	tpIds: number[];
	cols: T[];
};

function round2(value: number): number {
	return Math.round(value * 100) / 100;
}

export function normalizeLingkupLabel(lingkupMateri: string | null | undefined): string {
	const trimmed = lingkupMateri?.trim() ?? '';
	if (!trimmed || trimmed.toLowerCase() === 'tanpa lingkup materi') {
		return TANPA_LINGKUP_LABEL;
	}
	return trimmed;
}

export function normalizeLingkupKey(lingkupMateri: string | null | undefined): string {
	const trimmed = lingkupMateri?.trim() ?? '';
	if (!trimmed || trimmed.toLowerCase() === 'tanpa lingkup materi') {
		return TANPA_LINGKUP_KEY;
	}
	return trimmed.toLowerCase();
}

export function sanitizeRawBobot(bobot: number | null | undefined): number {
	const num = Number(bobot ?? 0);
	if (!Number.isFinite(num) || num <= 0) return 0;
	return round2(num);
}

/** Use the same version for review and save, regardless of the order of the columns. */
export function lingkupWeightSnapshot(items: FormatifLingkupItem[]) {
	return JSON.stringify(
		[...items]
			.sort((a, b) => a.id - b.id)
			.map((item) => [
				item.id,
				normalizeLingkupKey(item.lingkupMateri),
				item.deskripsi ?? '',
				sanitizeRawBobot(item.bobot),
				sanitizeRawBobot(item.bobotTp)
			])
	);
}

export function parseLingkupWeights(values: string[]) {
	const weights: number[] = [];
	let hundredths = 0;
	for (const input of values) {
		const raw = input.trim().replace(',', '.');
		if (!/^\d+(?:\.\d{1,2})?$/.test(raw) || Number(raw) > 100) {
			return {
				error: 'Isi setiap bobot dari 0 sampai 100% dengan maksimal dua angka desimal.'
			} as const;
		}
		weights.push(Number(raw));
		hundredths += Math.round(Number(raw) * 100);
	}
	// Preserve the existing tolerance for display rounding, e.g. six times 16.67%.
	const total = hundredths / 100;
	if (Math.abs(hundredths - 10000) > 5 || (weights.includes(0) && hundredths !== 10000)) {
		return {
			error: 'Total bobot harus 100%. Saat ini ' + total.toLocaleString('id-ID') + '%.'
		} as const;
	}
	return { error: null, weights, total } as const;
}

/**
 * Group Formatif TP items by (mataPelajaranId, normalized lingkupMateri) in order of first
 * appearance and compute each Lingkup Materi's effective percentage out of 100% per mapel,
 * matching /intrakurikuler/[id]/tp-rl and /asesmen-sumatif/formulir-asesmen.
 */
export function groupFormatifByLingkup<T extends FormatifLingkupItem>(
	items: T[]
): Array<FormatifLingkupGroup<T>> {
	type MutableBucket = {
		key: string;
		mapelKey: string;
		mataPelajaranId: number | null;
		lingkupMateri: string;
		rawBobot: number;
		isManual: boolean;
		bobot: number;
		tpIds: number[];
		cols: T[];
	};

	const buckets = new Map<string, MutableBucket>();

	for (const item of items) {
		const mapelKey = item.mataPelajaranId != null ? String(item.mataPelajaranId) : '';
		const lingkupKey = normalizeLingkupKey(item.lingkupMateri);
		const compositeKey = `${mapelKey}::${lingkupKey}`;
		const rawBobot = sanitizeRawBobot(item.bobot);

		const existing = buckets.get(compositeKey);
		if (existing) {
			existing.tpIds.push(item.id);
			existing.cols.push(item);
			if (!existing.isManual && rawBobot > 0) {
				existing.rawBobot = rawBobot;
				existing.isManual = true;
			}
		} else {
			buckets.set(compositeKey, {
				key: compositeKey,
				mapelKey,
				mataPelajaranId: item.mataPelajaranId ?? null,
				lingkupMateri: normalizeLingkupLabel(item.lingkupMateri),
				rawBobot,
				isManual: rawBobot > 0,
				bobot: rawBobot,
				tpIds: [item.id],
				cols: [item]
			});
		}
	}

	const allBuckets = Array.from(buckets.values());
	const byMapel = new Map<string, MutableBucket[]>();
	for (const bucket of allBuckets) {
		let list = byMapel.get(bucket.mapelKey);
		if (!list) {
			list = [];
			byMapel.set(bucket.mapelKey, list);
		}
		list.push(bucket);
	}

	for (const mapelBuckets of byMapel.values()) {
		let manualSum = 0;
		const autoBuckets: MutableBucket[] = [];

		for (const bucket of mapelBuckets) {
			if (bucket.isManual && bucket.rawBobot > 0) {
				manualSum += bucket.rawBobot;
			} else {
				autoBuckets.push(bucket);
			}
		}

		if (autoBuckets.length > 0) {
			const remaining = Math.max(0, LINGKUP_BOBOT_TOTAL - manualSum);
			const autoValue = round2(remaining / autoBuckets.length);
			for (const bucket of mapelBuckets) {
				bucket.bobot = bucket.isManual && bucket.rawBobot > 0 ? bucket.rawBobot : autoValue;
			}
		} else if (manualSum > 0 && Math.abs(manualSum - LINGKUP_BOBOT_TOTAL) > 0.05) {
			// Normalize legacy non-100 weights (e.g. [1, 1] -> [50, 50]) so percentages sum to 100%.
			for (const bucket of mapelBuckets) {
				bucket.bobot = round2((bucket.rawBobot / manualSum) * LINGKUP_BOBOT_TOTAL);
			}
		} else {
			for (const bucket of mapelBuckets) {
				bucket.bobot = bucket.rawBobot;
			}
		}
	}

	return allBuckets.map((bucket) => ({
		key: bucket.key,
		mataPelajaranId: bucket.mataPelajaranId,
		lingkupMateri: bucket.lingkupMateri,
		bobot: bucket.bobot,
		rawBobot: bucket.rawBobot,
		isManual: bucket.isManual,
		tpIds: bucket.tpIds,
		cols: bucket.cols
	}));
}

/**
 * Derive percentage share (out of 100%) per column within a group (e.g. Sumatif S or AS).
 */
export function deriveColumnShareMap<T extends { id: number; bobot?: number | null }>(
	cols: T[]
): Map<number, number> {
	const result = new Map<number, number>();
	if (cols.length === 0) return result;

	const weights = cols.map((col) => {
		const raw = sanitizeRawBobot(col.bobot);
		return { id: col.id, raw, effective: raw > 0 ? raw : 1 };
	});

	const hasManual = weights.some((w) => w.raw > 0);
	const allManual = weights.every((w) => w.raw > 0);
	const manualSum = weights.reduce((sum, w) => sum + w.raw, 0);

	if (!hasManual) {
		const eqVal = round2(LINGKUP_BOBOT_TOTAL / cols.length);
		for (const w of weights) result.set(w.id, eqVal);
		return result;
	}

	if (allManual && Math.abs(manualSum - LINGKUP_BOBOT_TOTAL) <= 0.05) {
		for (const w of weights) result.set(w.id, w.raw);
		return result;
	}

	const totalEffective = weights.reduce((sum, w) => sum + w.effective, 0);
	for (const w of weights) {
		result.set(w.id, totalEffective > 0 ? round2((w.effective / totalEffective) * 100) : 0);
	}
	return result;
}

/** Keep full precision until the final average across groups. */
export function computeTpAverage(
	cols: FormatifLingkupItem[],
	getScore: (tpId: number) => number | null | undefined
): number | null {
	const shares = cols.some((col) => col.bobotTp) ? tpShares(cols) : null;
	let sum = 0;
	let totalWeight = 0;
	for (const col of cols) {
		const score = getScore(col.id);
		if (score == null || !Number.isFinite(score) || score < 0 || score > 100) continue;
		const weight = shares?.get(col.id) ?? 1;
		sum += score * weight;
		totalWeight += weight;
	}
	return totalWeight > 0 ? sum / totalWeight : null;
}

export function computeLingkupWeightedAverage<T extends FormatifLingkupItem>(
	items: T[],
	getScore: (tpId: number) => number | null | undefined
): number | null {
	if (items.length === 0) return null;
	const groups = groupFormatifByLingkup(items);

	let weightedSum = 0;
	let totalWeight = 0;
	let unweightedSum = 0;
	let unweightedCount = 0;

	for (const group of groups) {
		const groupAvg = computeTpAverage(group.cols, getScore);
		if (groupAvg == null) continue;
		unweightedSum += groupAvg;
		unweightedCount += 1;
		if (group.bobot > 0) {
			weightedSum += groupAvg * group.bobot;
			totalWeight += group.bobot;
		}
	}

	if (totalWeight > 0) return round2(weightedSum / totalWeight);
	if (unweightedCount > 0) return round2(unweightedSum / unweightedCount);
	return null;
}
