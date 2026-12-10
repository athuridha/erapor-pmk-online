import { muatWorkbook } from '$lib/server/import-data/excel';

export const DEFAULT_MAX_EXCEL_BYTES = 5 * 1024 * 1024; // 5 MB

/**
 * Unwrap ExcelJS cell values (formula, sharedFormula, richText, hyperlink, error)
 * into a clean primitive without ever producing "[object Object]".
 */
export function unwrapExcelCell(raw: unknown): string | number | boolean | Date | null {
	if (raw == null) return null;
	if (typeof raw === 'string' || typeof raw === 'number' || typeof raw === 'boolean') {
		return raw;
	}
	if (raw instanceof Date) return raw;
	if (typeof raw === 'object') {
		const obj = raw as Record<string, unknown>;
		if ('error' in obj && !('result' in obj)) return null;
		if ('result' in obj) {
			return unwrapExcelCell(obj.result);
		}
		if (Array.isArray(obj.richText)) {
			const joined = obj.richText
				.map((part) =>
					part && typeof part === 'object' && 'text' in part
						? String((part as { text?: unknown }).text ?? '')
						: ''
				)
				.join('');
			return joined;
		}
		if ('text' in obj && typeof obj.text === 'string') {
			return obj.text;
		}
		if ('hyperlink' in obj && typeof obj.hyperlink === 'string') {
			return obj.hyperlink;
		}
	}
	return null;
}

export function excelCellText(raw: unknown): string {
	const unwrapped = unwrapExcelCell(raw);
	if (unwrapped == null) return '';
	if (unwrapped instanceof Date) return unwrapped.toISOString();
	return String(unwrapped).trim();
}

export function excelCellNumber(raw: unknown): number | null {
	const unwrapped = unwrapExcelCell(raw);
	if (unwrapped == null) return null;
	if (typeof unwrapped === 'number') {
		return Number.isFinite(unwrapped) ? Math.round(unwrapped * 100) / 100 : null;
	}
	if (typeof unwrapped === 'boolean' || unwrapped instanceof Date) return null;
	const text = String(unwrapped).trim();
	if (!text) return null;
	const normalized = text.replace(',', '.');
	const num = Number(normalized);
	if (!Number.isFinite(num)) return null;
	return Math.round(num * 100) / 100;
}

/**
 * Parse a 0..100 score cell. Returns:
 * - `{ empty: true, value: null }` for blank cells
 * - `{ empty: false, value: number }` for valid 0..100 numbers
 * - `{ empty: false, value: null, invalid: true }` for non-numeric or out-of-range values
 */
export function parseScoreCell(raw: unknown): {
	empty: boolean;
	value: number | null;
	invalid?: boolean;
} {
	const text = excelCellText(raw);
	if (!text) return { empty: true, value: null };
	const num = excelCellNumber(raw);
	if (num == null || num < 0 || num > 100) {
		return { empty: false, value: null, invalid: true };
	}
	return { empty: false, value: num };
}

/**
 * Sanitize an HTTP Content-Disposition filename to safe ASCII without control chars or quotes.
 */
export function safeExcelFilename(raw: string): string {
	const cleaned = raw
		.replace(/[\r\n\t]+/g, ' ')
		.replace(/[\\/:*?"<>|]+/g, ' ')
		.replace(/[^\x20-\x7E]/g, '')
		.replace(/\s+/g, ' ')
		.trim();
	const base = cleaned || 'template';
	return base.toLowerCase().endsWith('.xlsx') ? base : `${base}.xlsx`;
}

export async function excelResponse(
	wb: { xlsx: { writeBuffer(): Promise<ArrayBuffer | ArrayBufferView> } },
	filename: string
): Promise<Response> {
	const safeName = safeExcelFilename(filename);
	const buf = await wb.xlsx.writeBuffer();
	const view = ArrayBuffer.isView(buf)
		? new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength)
		: new Uint8Array(buf);
	const body = new Uint8Array(view.byteLength);
	body.set(view);
	return new Response(body, {
		headers: {
			'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
			'Content-Disposition': `attachment; filename="${safeName}"`,
			'Cache-Control': 'no-store'
		}
	});
}

export async function loadExcelWorkbook(file: File | null, maxBytes = DEFAULT_MAX_EXCEL_BYTES) {
	if (!(file instanceof File) || file.size === 0) {
		return {
			ok: false as const,
			status: 400,
			error: 'Pilih berkas Excel (.xlsx) terlebih dahulu.'
		};
	}
	if (!file.name.toLowerCase().endsWith('.xlsx')) {
		return {
			ok: false as const,
			status: 400,
			error: 'Format berkas harus Excel (.xlsx). Format .xls lama tidak didukung.'
		};
	}
	if (file.size > maxBytes) {
		const mb = Math.round((maxBytes / (1024 * 1024)) * 10) / 10;
		return { ok: false as const, status: 400, error: `Ukuran berkas maksimal ${mb} MB.` };
	}
	try {
		const Workbook = await muatWorkbook();
		const wb = new Workbook();
		const arrayBuffer = await file.arrayBuffer();
		await wb.xlsx.load(Buffer.from(arrayBuffer));
		const sheet =
			wb.worksheets.find((ws) => ws.name.trim().toLowerCase() !== 'petunjuk') ?? wb.worksheets[0];
		if (!sheet) {
			return { ok: false as const, status: 400, error: 'Sheet Excel tidak ditemukan.' };
		}
		return { ok: true as const, wb, sheet };
	} catch {
		return {
			ok: false as const,
			status: 400,
			error: 'Berkas Excel tidak bisa dibaca. Pastikan formatnya .xlsx yang sah.'
		};
	}
}

export function normalizeNameKey(value: string | null | undefined): string {
	return (value ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
}

export function normalizeIdKey(value: string | null | undefined): string {
	return (value ?? '').trim().replace(/\s+/g, '').toLowerCase();
}

export function buildStudentMatcher<
	T extends { id: number; nama: string; nis?: string | null; nisn?: string | null }
>(murids: T[]) {
	const byNisn = new Map<string, T>();
	const byNis = new Map<string, T>();
	const byNama = new Map<string, T[]>();

	for (const m of murids) {
		const nisnKey = normalizeIdKey(m.nisn);
		if (nisnKey) byNisn.set(nisnKey, m);
		const nisKey = normalizeIdKey(m.nis);
		if (nisKey) byNis.set(nisKey, m);
		const namaKey = normalizeNameKey(m.nama);
		if (namaKey) {
			const list = byNama.get(namaKey);
			if (list) list.push(m);
			else byNama.set(namaKey, [m]);
		}
	}

	return {
		match(input: { nisn?: string | null; nis?: string | null; nama?: string | null }): {
			murid: T | null;
			ambiguous?: boolean;
		} {
			const nisnKey = normalizeIdKey(input.nisn);
			if (nisnKey && byNisn.has(nisnKey)) {
				return { murid: byNisn.get(nisnKey)! };
			}
			const nisKey = normalizeIdKey(input.nis);
			if (nisKey && byNis.has(nisKey)) {
				return { murid: byNis.get(nisKey)! };
			}
			const namaKey = normalizeNameKey(input.nama);
			if (namaKey) {
				const matches = byNama.get(namaKey);
				if (matches && matches.length === 1) return { murid: matches[0] };
				if (matches && matches.length > 1) return { murid: null, ambiguous: true };
			}
			return { murid: null };
		}
	};
}
