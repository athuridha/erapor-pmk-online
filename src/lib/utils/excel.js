import ExcelJS from 'exceljs';
import { assertXlsxExpandedSize } from './xlsx-archive.ts';

/**
 * Read an XLSX buffer and return array-of-arrays (rows) similar to xlsx.utils.sheet_to_json(..., {header:1})
 * - empty cells become empty string
 * - blank rows are removed (mimic blankrows: false)
 * Returns only strings and numbers (dates are converted to ISO strings).
 */
async function readBufferToAoA(buffer, limits) {
	const wb = new ExcelJS.Workbook();
	// Accept Buffer or ArrayBuffer-like
	const nodeBuf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
	if (limits?.maxUncompressedBytes != null) {
		assertXlsxExpandedSize(nodeBuf, limits.maxUncompressedBytes);
	}
	await wb.xlsx.load(nodeBuf);
	const ws =
		wb.worksheets.find((sheet) => sheet.name.trim().toLowerCase() !== 'petunjuk') ??
		wb.worksheets[0];
	if (!ws) return [];
	if (limits) {
		const rowCount = ws.rowCount || 0;
		const columnCount = ws.columnCount || 0;
		if (
			(limits.maxRows != null && rowCount > limits.maxRows) ||
			(limits.maxColumns != null && columnCount > limits.maxColumns) ||
			(limits.maxCells != null && rowCount * columnCount > limits.maxCells)
		) {
			const limitError = new Error('Workbook dimensions exceed the configured import limits.');
			limitError.name = 'WorkbookLimitError';
			throw limitError;
		}
	}

	const rows = [];
	ws.eachRow({ includeEmpty: true }, (row) => {
		const valuesHolder = row.values || [];
		const rowValuesLen = Math.max(0, valuesHolder.length - 1);
		const lastCol = Math.max(ws.columnCount || 0, row.cellCount || 0, rowValuesLen || 0);
		const vals = [];
		for (let c = 1; c <= lastCol; c += 1) {
			const cell = row.getCell(c);
			let val = cell.value;
			if (val == null) {
				val = '';
			} else if (typeof val === 'object' && val !== null) {
				if (Object.prototype.hasOwnProperty.call(val, 'error') && !('result' in val)) {
					val = '';
				} else if (Object.prototype.hasOwnProperty.call(val, 'result')) {
					const res = val.result;
					val =
						res == null || (typeof res === 'object' && res !== null && 'error' in res) ? '' : res;
				} else if (Array.isArray(val.richText)) {
					val = val.richText
						.map((part) => (part && part.text != null ? String(part.text) : ''))
						.join('');
				} else if (typeof val.text === 'string') {
					val = val.text;
				} else if (typeof val.hyperlink === 'string') {
					val = val.hyperlink;
				} else if (val instanceof Date) {
					// keep Date for ISO conversion below
				} else if (cell.text != null) {
					val = cell.text;
				} else {
					val = '';
				}
			}

			if (val instanceof Date) vals.push(val.toISOString());
			else if (typeof val === 'number') vals.push(val);
			else vals.push(String(val));
		}
		rows.push(vals);
	});

	// filter out blank rows (all cells empty string)
	const filtered = rows.filter((r) => Array.isArray(r) && r.some((v) => v !== ''));
	return filtered.length ? filtered : [];
}

async function writeAoaToBuffer(rows) {
	const wb = new ExcelJS.Workbook();
	const ws = wb.addWorksheet('Sheet1');
	ws.addRows(
		rows.map((row) =>
			Array.isArray(row)
				? row.map((value) =>
						typeof value === 'string' && /^\s*[=+\-@]/u.test(value) ? `'${value}` : value
					)
				: row
		)
	);
	const buf = await wb.xlsx.writeBuffer();
	return Buffer.from(buf);
}

export { readBufferToAoA, writeAoaToBuffer };
