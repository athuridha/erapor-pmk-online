export type ScoreColumn = number | 'nilaiUts' | 'legacySts' | 'legacySas' | 'revisi';

export type DraftScore = {
	muridId: number;
	mapelId: number;
	column: ScoreColumn;
	before: string;
	value: string;
};

export function readScoreDraft(key: string): DraftScore[] {
	const raw = localStorage.getItem(key);
	if (!raw) return [];
	let parsed: unknown;
	try {
		parsed = JSON.parse(raw);
	} catch {
		return [];
	}
	if (!Array.isArray(parsed)) return [];
	return parsed.filter(
		(cell): cell is DraftScore =>
			cell != null &&
			Number.isInteger(cell.muridId) &&
			Number.isInteger(cell.mapelId) &&
			(Number.isInteger(cell.column) ||
				['nilaiUts', 'legacySts', 'legacySas', 'revisi'].includes(cell.column)) &&
			typeof cell.before === 'string' &&
			typeof cell.value === 'string'
	);
}

export function writeScoreDraft(key: string, cells: DraftScore[]): void {
	if (cells.length) localStorage.setItem(key, JSON.stringify(cells));
	else localStorage.removeItem(key);
}
