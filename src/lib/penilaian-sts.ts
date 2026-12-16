import { computeLingkupWeightedAverage, type FormatifLingkupItem } from './nilai-sumatif-lingkup';

// "sts" is the historical database key for regular Sumatif (S).
export type MidWeights = { lingkup: number; sts: number; uts: number };
export type StsPlan = {
	tengah: MidWeights;
	akhir: MidWeights & { sas: number };
	tpIds: number[] | null;
};

export const defaultStsPlan: StsPlan = {
	tengah: { lingkup: 50, sts: 20, uts: 30 },
	akhir: { lingkup: 40, sts: 20, uts: 10, sas: 30 },
	tpIds: null
};

// A starting point, not a prescribed national percentage.
export const sumatifStsPlan: StsPlan = {
	tengah: { lingkup: 0, sts: 70, uts: 30 },
	akhir: { lingkup: 0, sts: 60, uts: 10, sas: 30 },
	tpIds: null
};

function validWeights(items: number[]) {
	return (
		items.every((n) => Number.isInteger(n) && n >= 0 && n <= 100) &&
		items.reduce((a, b) => a + b, 0) === 100
	);
}

export function validStsPlan(input: unknown): input is StsPlan {
	if (!input || typeof input !== 'object') return false;
	const { tengah: m, akhir: f, tpIds } = input as StsPlan;
	return (
		!!m &&
		!!f &&
		validWeights([m.lingkup, m.sts, m.uts]) &&
		validWeights([f.lingkup, f.sts, f.uts, f.sas]) &&
		(m.uts > 0 || f.uts > 0) &&
		(tpIds === null ||
			(Array.isArray(tpIds) &&
				(tpIds.length > 0 || (m.lingkup === 0 && m.sts === 0)) &&
				new Set(tpIds).size === tpIds.length &&
				tpIds.every((n) => Number.isSafeInteger(n) && n > 0)))
	);
}

export function readStsPlan(raw: FormDataEntryValue | null): StsPlan | null | undefined {
	if (raw === null || raw === '') return null;
	try {
		const value = JSON.parse(String(raw));
		if (!validStsPlan(value)) return undefined;
		const { tengah: m, akhir: f, tpIds } = value;
		return {
			tengah: { lingkup: m.lingkup, sts: m.sts, uts: m.uts },
			akhir: { lingkup: f.lingkup, sts: f.sts, uts: f.uts, sas: f.sas },
			tpIds
		};
	} catch {
		return undefined;
	}
}

export type StsScores = {
	naLingkup?: number | null;
	sts?: number | null;
	nilaiUts?: number | null;
	sas?: number | null;
};
export type MidColumns = {
	formatif: FormatifLingkupItem[];
	sumatif: { id: number; bobot: number }[];
};

export function midScores(
	plan: StsPlan,
	raw: StsScores,
	columns: MidColumns,
	score: (id: number) => number | null | undefined
) {
	if (plan.tpIds === null) return raw;
	const selected = new Set(plan.tpIds);
	const f = columns.formatif.filter((c) => selected.has(c.id));
	const s = columns.sumatif.filter((c) => selected.has(c.id));
	let sum = 0,
		total = 0;
	for (const col of s) {
		const value = score(col.id);
		if (value == null) continue;
		const weight = col.bobot > 0 ? col.bobot : 1;
		sum += value * weight;
		total += weight;
	}
	return {
		naLingkup: columns.formatif.length ? computeLingkupWeightedAverage(f, score) : raw.naLingkup,
		sts: columns.sumatif.length ? (total ? Math.round((sum * 100) / total) / 100 : null) : raw.sts,
		nilaiUts: raw.nilaiUts
	};
}

// Require all weighted components. An actual zero is distinct from an unentered exam.
export function weightedSts(raw: StsScores, weights: MidWeights & { sas?: number }) {
	const entries = [
		[raw.naLingkup, weights.lingkup],
		[raw.sts, weights.sts],
		[raw.nilaiUts, weights.uts],
		[raw.sas, weights.sas ?? 0]
	] as const;
	let sum = 0;
	for (const [value, weight] of entries) {
		if (!weight) continue;
		if (value == null || !Number.isFinite(value) || value < 0 || value > 100) return null;
		sum += Math.round(value * 100) * weight;
	}
	return Math.round(sum / 100) / 100;
}
