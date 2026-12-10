export const LINGKUP_BOBOT_TOTAL = 100;
export const TANPA_LINGKUP_LABEL = 'Tanpa Lingkup Materi';
const TANPA_LINGKUP_KEY = '__tanpa_lingkup__';

export type FormatifLingkupItem = {
	id: number;
	mataPelajaranId?: number;
	lingkupMateri: string | null | undefined;
	bobot?: number | null;
};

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

/**
 * Compute Formatif (F) average using per-Lingkup-Materi weighting:
 * average filled TP scores (0..100) per Lingkup Materi first, then compute the
 * weighted average across Lingkup Materi groups using each group's 100%-distributed bobot.
 */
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
		let sum = 0;
		let count = 0;
		for (const col of group.cols) {
			const val = getScore(col.id);
			if (val == null || !Number.isFinite(val) || val < 0 || val > 100) continue;
			sum += val;
			count += 1;
		}
		if (count === 0) continue;
		const groupAvg = sum / count;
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
