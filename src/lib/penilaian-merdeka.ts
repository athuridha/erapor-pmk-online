export type BobotRapor = { lingkup: number; sts: number; sas: number };
export const BOBOT_MAPEL_AWAL: BobotRapor = { lingkup: 50, sts: 20, sas: 30 };

export function bobotRaporValid(value: unknown): value is BobotRapor {
	if (!value || typeof value !== 'object') return false;
	const { lingkup, sts, sas } = value as BobotRapor;
	return (
		[lingkup, sts, sas].every((n) => Number.isInteger(n) && n >= 0 && n <= 100) &&
		lingkup + sts + sas === 100
	);
}

export function bacaBobotRapor(form: FormData) {
	const read = (key: string) => {
		const value = form.get(key);
		return typeof value === 'string' && /^\d{1,3}$/.test(value.trim()) ? Number(value) : NaN;
	};
	const bobot = { lingkup: read('bobotF'), sts: read('bobotS'), sas: read('bobotAS') };
	return bobotRaporValid(bobot) ? bobot : null;
}

export function kolomBobotMapel(bobot: BobotRapor) {
	return {
		bobotFormatif: bobot.lingkup,
		bobotSumatif: bobot.sts,
		bobotAs: bobot.sas,
		// Keep the existing S-only midterm and missing-score rules when F is excluded.
		bobotSumatifMerdeka: bobot.lingkup === 0 && bobot.sts > 0 ? bobot.sts : null
	};
}

export function bobotSValid(value: unknown): value is number {
	return typeof value === 'number' && Number.isInteger(value) && value > 0 && value <= 100;
}

export function nilaiMerdeka(s: number | null, as: number | null, bobotS: number) {
	// An assessment still awaiting a score must not be confused with a real zero.
	if (!bobotSValid(bobotS) || s == null || !Number.isFinite(s) || s < 0 || s > 100) return null;
	if (bobotS === 100) return Math.round(s * 100) / 100;
	if (as == null || !Number.isFinite(as) || as < 0 || as > 100) return null;
	// Convert scores to hundredths before weighting and round only the final result.
	return (
		Math.round((Math.round(s * 100) * bobotS + Math.round(as * 100) * (100 - bobotS)) / 100) / 100
	);
}

type NilaiTersimpan = {
	id: number;
	naLingkup: number | null;
	sts: number | null;
	sas: number | null;
	nilaiRevisi?: number | null;
	nilaiUts?: number | null;
};
export function snapshotBobot(
	rows: NilaiTersimpan[],
	weights: {
		pengaturanSts?: import('./penilaian-sts').StsPlan | null;
		merdeka?: boolean;
		lingkup: number;
		sts: number;
		sas: number;
	}
) {
	const scores = rows
		.filter(
			(r) =>
				r.nilaiUts != null ||
				r.naLingkup != null ||
				r.sts != null ||
				r.sas != null ||
				r.nilaiRevisi != null
		)
		.sort((a, b) => a.id - b.id)
		.map((r) => [r.id, r.naLingkup, r.sts, r.sas, r.nilaiRevisi ?? null, r.nilaiUts ?? null]);
	return JSON.stringify([
		!!weights.merdeka,
		weights.lingkup,
		weights.sts,
		weights.sas,
		scores,
		weights.pengaturanSts ?? null
	]);
}

// A repeated score can be legitimate. Only flag complete rows for the teacher to review.
export function nilaiFormatifSeragam(tpIds: number[], scores?: Record<number, number | null>) {
	if (!scores || tpIds.length < 2) return false;
	const first = scores[tpIds[0]];
	return first != null && tpIds.every((id) => scores[id] === first);
}

// A combined class grid can contain subjects with named S columns and subjects with aggregate scores only.
export function mapelSumatifLama(
	rows: readonly { mapelId: number | null; sts: number | null }[],
	named: ReadonlySet<number>,
	drafts: readonly number[] = []
) {
	const ids = new Set(drafts);
	for (const row of rows) {
		if (row.mapelId != null && row.sts != null) ids.add(row.mapelId);
	}
	for (const id of named) ids.delete(id);
	return ids;
}
