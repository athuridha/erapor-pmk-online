import db from '$lib/server/db';
import { resolveSekolahAcademicContext } from '$lib/server/db/academic';
import { canAccessKelas } from '$lib/server/kelas-akses';
import { tableMurid } from '$lib/server/db/schema';
import { ensureKetidakhadiranRaporSchema } from '$lib/server/db/ensure-ketidakhadiran-rapor';
import {
	canUserManageManualAbsen,
	resolveKelasAttendanceContext,
	upsertManualKetidakhadiranBatch,
	type ManualAttendanceInput
} from '$lib/server/absen/rapor-ketidakhadiran';
import { cookieNames } from '$lib/utils';
import { json, type RequestHandler } from '@sveltejs/kit';
import { and, eq } from 'drizzle-orm';
import { loadExcelWorkbook } from '$lib/server/excel-helpers';
import { markRekapKelasStale } from '$lib/server/rekap-nilai';

const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;

function extractCellText(value: unknown): string {
	if (value == null) return '';
	if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
		return String(value).trim();
	}
	if (value instanceof Date) return '';
	if (typeof value === 'object') {
		const obj = value as Record<string, unknown>;
		if ('result' in obj && obj.result !== undefined) {
			return extractCellText(obj.result);
		}
		if (Array.isArray(obj.richText)) {
			return obj.richText
				.map((part) =>
					part && typeof part === 'object' ? String((part as { text?: unknown }).text ?? '') : ''
				)
				.join('')
				.trim();
		}
		if ('text' in obj && obj.text !== undefined) {
			return String(obj.text).trim();
		}
	}
	return String(value).trim();
}

function normalizeHeader(raw: string): string {
	return raw
		.toLowerCase()
		.replace(/[^\p{L}\p{N}]+/gu, ' ')
		.trim();
}

function normalizeName(raw: string): string {
	return raw.toLowerCase().replace(/\s+/g, ' ').trim();
}

function parseCountCell(
	rawValue: unknown,
	label: string,
	rowNumber: number,
	studentLabel: string
): { value?: number; error?: string } {
	const text = extractCellText(rawValue);
	if (!text) return { value: 0 };
	const normalized = text.replace(',', '.');
	const num = Number(normalized);
	if (!Number.isFinite(num) || !Number.isInteger(num) || num < 0) {
		return {
			error: `Baris ${rowNumber} (${studentLabel}): nilai ${label} ("${text}") harus berupa bilangan bulat minimal 0.`
		};
	}
	return { value: num };
}

export const POST: RequestHandler = async ({ request, cookies, locals, url }) => {
	try {
		const user = locals.user;
		if (!user) {
			return json({ success: false, message: 'Silakan login terlebih dahulu.' }, { status: 401 });
		}
		const sekolahId = locals.sekolah?.id ?? null;
		if (!sekolahId) {
			return json({ success: false, message: 'Sekolah tidak ditemukan.' }, { status: 401 });
		}

		const formData = await request.formData();
		const queryKelasId = Number(url.searchParams.get('kelas_id') || '');
		const requestedKelasId = Number(formData.get('kelasId')?.toString() || '');
		const cookieKelasId = Number(cookies.get(cookieNames.ACTIVE_KELAS_ID) || '');
		const kelasId =
			Number.isInteger(queryKelasId) && queryKelasId > 0
				? queryKelasId
				: Number.isInteger(requestedKelasId) && requestedKelasId > 0
					? requestedKelasId
					: cookieKelasId;

		if (!Number.isInteger(kelasId) || kelasId <= 0) {
			return json(
				{ success: false, message: 'Pilih kelas aktif terlebih dahulu.' },
				{ status: 400 }
			);
		}

		if (
			!(await canAccessKelas(user, sekolahId, kelasId)) ||
			!(await canUserManageManualAbsen(user, sekolahId, kelasId))
		) {
			return json(
				{ success: false, message: 'Anda tidak memiliki izin mengimpor ketidakhadiran kelas ini.' },
				{ status: 403 }
			);
		}

		const file = formData.get('file') as File | null;
		if (!file || typeof file.arrayBuffer !== 'function') {
			return json(
				{ success: false, message: 'File Excel (.xlsx) wajib dipilih.' },
				{ status: 400 }
			);
		}
		if (!file.name.toLowerCase().endsWith('.xlsx')) {
			return json(
				{ success: false, message: 'Hanya file berformat .xlsx yang didukung.' },
				{ status: 400 }
			);
		}
		if (file.size <= 0 || file.size > MAX_UPLOAD_BYTES) {
			return json(
				{ success: false, message: 'Ukuran file harus antara 1 byte sampai 5 MB.' },
				{ status: 400 }
			);
		}

		await ensureKetidakhadiranRaporSchema();

		const academicContext = await resolveSekolahAcademicContext(sekolahId);
		const kelasCtx = await resolveKelasAttendanceContext(sekolahId, kelasId);
		if (!kelasCtx) {
			return json({ success: false, message: 'Kelas tidak ditemukan.' }, { status: 404 });
		}
		if (
			academicContext.activeSemesterId &&
			kelasCtx.kelas.semesterId !== academicContext.activeSemesterId
		) {
			return json(
				{ success: false, message: 'Kelas tidak berada pada semester aktif.' },
				{ status: 403 }
			);
		}
		if (!kelasCtx.semesterId) {
			return json(
				{ success: false, message: 'Semester untuk kelas ini belum diatur di halaman /akademik.' },
				{ status: 400 }
			);
		}

		const semesterId = kelasCtx.semesterId;

		const loaded = await loadExcelWorkbook(file);
		if (!loaded.ok) {
			return json({ success: false, message: loaded.error }, { status: loaded.status });
		}
		// eslint-disable-next-line @typescript-eslint/no-explicit-any
		const worksheet: any = loaded.sheet;
		if (!worksheet) {
			return json(
				{ success: false, message: 'File Excel tidak berisi lembar kerja.' },
				{ status: 400 }
			);
		}

		// Locate header row automatically within the top 10 rows so both exported
		// templates and user-made spreadsheets with Sakit / Izin / Alfa columns work.
		let headerRowNumber = -1;
		let colNis = -1;
		let colNisn = -1;
		let colNama = -1;
		let colSakit = -1;
		let colIzin = -1;
		let colAlfa = -1;

		const maxScanRow = Math.min(10, Number(worksheet.rowCount || 10));
		for (let r = 1; r <= maxScanRow; r++) {
			const row = worksheet.getRow(r);
			let foundNis = -1;
			let foundNisn = -1;
			let foundNama = -1;
			let foundSakit = -1;
			let foundIzin = -1;
			let foundAlfa = -1;

			// eslint-disable-next-line @typescript-eslint/no-explicit-any
			row?.eachCell({ includeEmpty: false }, (cell: any, colNumber: number) => {
				const header = normalizeHeader(extractCellText(cell?.value));
				if (!header) return;
				if (header === 'nis') foundNis = colNumber;
				else if (header === 'nisn') foundNisn = colNumber;
				else if (
					header === 'nama' ||
					header === 'nama murid' ||
					header === 'nama siswa' ||
					header === 'peserta didik' ||
					header === 'murid' ||
					header === 'siswa'
				) {
					foundNama = colNumber;
				} else if (header === 'sakit' || header === 's' || header === 'jml sakit') {
					foundSakit = colNumber;
				} else if (
					header === 'izin' ||
					header === 'ijin' ||
					header === 'i' ||
					header === 'jml izin'
				) {
					foundIzin = colNumber;
				} else if (
					header === 'alfa' ||
					header === 'alpha' ||
					header === 'alpa' ||
					header === 'tk' ||
					header === 'tanpa keterangan' ||
					header === 'a' ||
					header === 'jml alfa'
				) {
					foundAlfa = colNumber;
				}
			});

			if (
				foundSakit !== -1 &&
				foundIzin !== -1 &&
				foundAlfa !== -1 &&
				(foundNama !== -1 || foundNis !== -1 || foundNisn !== -1)
			) {
				headerRowNumber = r;
				colNis = foundNis;
				colNisn = foundNisn;
				colNama = foundNama;
				colSakit = foundSakit;
				colIzin = foundIzin;
				colAlfa = foundAlfa;
				break;
			}
		}

		if (headerRowNumber === -1) {
			return json(
				{
					success: false,
					message:
						'Format kolom tidak dikenali. Pastikan tabel memiliki kolom Nama Murid (atau NIS/NISN), Sakit, Izin, dan Alfa.'
				},
				{ status: 400 }
			);
		}

		const muridRows = await db.query.tableMurid.findMany({
			columns: { id: true, nis: true, nisn: true, nama: true },
			where: and(
				eq(tableMurid.sekolahId, sekolahId),
				eq(tableMurid.kelasId, kelasId),
				eq(tableMurid.semesterId, semesterId)
			)
		});

		const muridByNisn = new Map<string, number>();
		const muridByNis = new Map<string, number>();
		const muridByNama = new Map<string, number>();
		for (const m of muridRows) {
			if (m.nisn?.trim()) muridByNisn.set(m.nisn.trim(), m.id);
			if (m.nis?.trim()) muridByNis.set(m.nis.trim(), m.id);
			const key = normalizeName(m.nama);
			if (key && !muridByNama.has(key)) {
				muridByNama.set(key, m.id);
			}
		}

		const entriesByMurid = new Map<number, ManualAttendanceInput>();
		const validationErrors: string[] = [];
		let skippedCount = 0;

		const totalRows = Number(worksheet.rowCount || 0);
		for (let r = headerRowNumber + 1; r <= totalRows; r++) {
			const row = worksheet.getRow(r);
			const nisnVal = colNisn !== -1 ? extractCellText(row.getCell(colNisn).value) : '';
			const nisVal = colNis !== -1 ? extractCellText(row.getCell(colNis).value) : '';
			const namaVal = colNama !== -1 ? extractCellText(row.getCell(colNama).value) : '';
			const rawSakit = row.getCell(colSakit).value;
			const rawIzin = row.getCell(colIzin).value;
			const rawAlfa = row.getCell(colAlfa).value;

			if (
				!nisnVal &&
				!nisVal &&
				!namaVal &&
				!extractCellText(rawSakit) &&
				!extractCellText(rawIzin) &&
				!extractCellText(rawAlfa)
			) {
				continue;
			}

			const muridId =
				(nisnVal ? muridByNisn.get(nisnVal) : undefined) ??
				(nisVal ? muridByNis.get(nisVal) : undefined) ??
				(namaVal ? muridByNama.get(normalizeName(namaVal)) : undefined);

			if (!muridId) {
				skippedCount++;
				continue;
			}

			const studentLabel = namaVal || nisVal || nisnVal || `ID ${muridId}`;
			const pSakit = parseCountCell(rawSakit, 'Sakit', r, studentLabel);
			const pIzin = parseCountCell(rawIzin, 'Izin', r, studentLabel);
			const pAlfa = parseCountCell(rawAlfa, 'Alfa', r, studentLabel);

			if (pSakit.error) validationErrors.push(pSakit.error);
			if (pIzin.error) validationErrors.push(pIzin.error);
			if (pAlfa.error) validationErrors.push(pAlfa.error);
			if (pSakit.error || pIzin.error || pAlfa.error) continue;

			entriesByMurid.set(muridId, {
				muridId,
				semesterId,
				sakit: pSakit.value ?? 0,
				izin: pIzin.value ?? 0,
				alfa: pAlfa.value ?? 0
			});
		}

		if (validationErrors.length > 0) {
			const preview = validationErrors.slice(0, 3).join(' ');
			return json({ success: false, message: preview }, { status: 400 });
		}

		const entries = [...entriesByMurid.values()];
		if (entries.length === 0) {
			return json(
				{
					success: false,
					message: `Tidak ada data murid kelas ${kelasCtx.kelas.nama} yang cocok dari file tersebut.`
				},
				{ status: 400 }
			);
		}

		await upsertManualKetidakhadiranBatch(entries);
		await markRekapKelasStale(kelasId, semesterId);

		return json({
			success: true,
			importedCount: entries.length,
			skippedCount,
			message: `Berhasil mengimpor ${entries.length} data ketidakhadiran murid${skippedCount > 0 ? ` (${skippedCount} baris dilewati)` : ''}.`
		});
	} catch (err) {
		console.error('Import ketidakhadiran error:', err);
		return json(
			{ success: false, message: 'Terjadi kesalahan saat memproses file Excel.' },
			{ status: 500 }
		);
	}
};
