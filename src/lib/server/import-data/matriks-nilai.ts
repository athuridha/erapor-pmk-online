import type { Worksheet } from 'exceljs';
import { MATRIX_FIRST_ROW, MATRIX_KEYS_ROW, MATRIX_VERSION } from '$lib/excel/kolom-nilai';
import { excelCellText } from '$lib/server/excel-helpers';

type SubjectColumns = {
	formatif: { id: number }[];
	sumatif: { id: number }[];
	as: { id: number }[];
};
type GradeColumns = {
	uts?: number;
	formatif: number[];
	sumatif: number[];
	as: number[];
	revisi?: number;
};
type Layout = {
	startRow: number;
	nameIndex: number;
	columnsFor: (mapelId: number, tujuan: SubjectColumns) => GradeColumns | null;
};

export function readGradeLayout(sheet: Worksheet): Layout | null {
	const keys = sheet.getRow(MATRIX_KEYS_ROW);
	if (excelCellText(keys.getCell(1).value) !== MATRIX_VERSION) return readLegacyLayout(sheet);
	const positions = new Map<string, number>();
	for (let col = 2; col <= keys.cellCount; col++) {
		const key = excelCellText(keys.getCell(col).value);
		if (!key || positions.has(key)) return null;
		positions.set(key, col);
	}
	if (
		positions.get('nama') !== 2 ||
		!['na-F', 'na-S', 'na-AS', 'akhir', 'revisi'].every((k) => positions.has(k))
	)
		return null;
	return {
		startRow: MATRIX_FIRST_ROW,
		nameIndex: 2,
		columnsFor(mapelId, tujuan) {
			// Always map to the authorized subject's live TP ids, never to worksheet positions alone.
			const indices = (kind: string, cols: { id: number }[]) =>
				cols.map(({ id }) => positions.get([kind, mapelId, id].join(':')) ?? 0);
			const formatif = indices('F', tujuan.formatif);
			const sumatif = indices('S', tujuan.sumatif);
			if (!tujuan.sumatif.length) {
				const legacy = positions.get('S:' + mapelId + ':0');
				if (legacy) sumatif.push(legacy);
			}
			const as = indices('AS', tujuan.as.length ? tujuan.as : [{ id: 0 }]);
			const inputs = [...formatif, ...sumatif, ...as];
			const subjectCount = [...positions.keys()].filter(
				(k) => k.split(':')[1] === String(mapelId)
			).length;
			if (inputs.includes(0) || subjectCount !== inputs.length) return null;
			return {
				formatif,
				sumatif,
				as,
				...(positions.has('uts') ? { uts: positions.get('uts') } : {}),
				revisi: positions.get('revisi')
			};
		}
	};
}

// Files issued before the matrix layout have two heading rows and names in A.
function readLegacyLayout(sheet: Worksheet): Layout | null {
	const headers = sheet.getRow(3);
	const labels = sheet.getRow(4);
	let last = labels.cellCount;
	while (last > 1 && !excelCellText(labels.getCell(last).value)) last--;
	const groups: { name: string; indices: number[] }[] = [];
	for (let col = 2; col <= last; col++) {
		const name = excelCellText(headers.getCell(col).value);
		const current = groups.at(-1);
		if (current && (!name || current.name === name)) current.indices.push(col);
		else groups.push({ name, indices: [col] });
	}
	const sts = groups.findLast((g) => /^Sumatif Tengah Semester$/i.test(g.name));
	const sas = groups.findLast((g) => /^Sumatif Akhir Semester$/i.test(g.name));
	if (!sts || !sas) return null;
	const formatif = groups.filter((g) => g !== sts && g !== sas).flatMap((g) => g.indices);
	return {
		startRow: 5,
		nameIndex: 1,
		columnsFor: () => ({ formatif, sumatif: sts.indices, as: sas.indices })
	};
}
