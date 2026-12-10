import db from '$lib/server/db';
import { resolveSekolahAcademicContext } from '$lib/server/db/academic';
import { tableKelas, tableKeputusanMurid, tableMurid } from '$lib/server/db/schema';
import { buildStudentMatcher, excelCellText, loadExcelWorkbook } from '$lib/server/excel-helpers';
import { muridAktifDiKelas } from '$lib/server/route-utils';
import { cookieNames } from '$lib/utils';
import { json, type RequestHandler } from '@sveltejs/kit';
import { and, eq } from 'drizzle-orm';
import { isAdminUser } from '../../../pengguna/permissions';

function normalizeHeader(raw: string): string {
	return raw
		.toLowerCase()
		.replace(/[^\p{L}\p{N}]+/gu, ' ')
		.trim();
}

function parseKeputusanValue(raw: string): boolean | null {
	const cleaned = raw.toLowerCase().replace(/\s+/g, ' ').trim();
	if (
		cleaned === 'naik' ||
		cleaned === 'naik kelas' ||
		cleaned === 'lulus' ||
		cleaned === 'ya' ||
		cleaned === 'true' ||
		cleaned === '1'
	) {
		return true;
	}
	if (
		cleaned === 'tinggal' ||
		cleaned === 'tinggal kelas' ||
		cleaned === 'tidak naik' ||
		cleaned === 'tidak naik kelas' ||
		cleaned === 'tidak lulus' ||
		cleaned === 'tidak' ||
		cleaned === 'false' ||
		cleaned === '0'
	) {
		return false;
	}
	return null;
}

export const POST: RequestHandler = async ({ request, locals, cookies, url }) => {
	try {
		const user = locals.user;
		if (!user) {
			return json({ success: false, message: 'Silakan login terlebih dahulu.' }, { status: 401 });
		}
		const sekolahId = locals.sekolah?.id ?? null;
		if (!sekolahId) {
			return json({ success: false, message: 'Sekolah aktif tidak ditemukan.' }, { status: 401 });
		}

		const academicContext = await resolveSekolahAcademicContext(sekolahId);
		if (academicContext.activeSemesterTipe !== 'genap') {
			return json(
				{
					success: false,
					message: 'Keputusan kenaikan atau kelulusan hanya tersedia pada semester genap.'
				},
				{ status: 400 }
			);
		}

		const formData = await request.formData();
		const kelasIdRaw =
			url.searchParams.get('kelas_id') ??
			formData.get('kelas_id')?.toString() ??
			formData.get('kelasId')?.toString() ??
			cookies.get(cookieNames.ACTIVE_KELAS_ID) ??
			'';
		const kelasId = Number(kelasIdRaw);
		if (!Number.isInteger(kelasId) || kelasId <= 0) {
			return json({ success: false, message: 'Pilih kelas terlebih dahulu.' }, { status: 400 });
		}

		const activeSemesterId = locals.activeSemesterId ?? academicContext.activeSemesterId;

		const kelas = await db.query.tableKelas.findFirst({
			columns: { id: true, nama: true, waliKelasId: true, semesterId: true },
			where: and(
				eq(tableKelas.id, kelasId),
				eq(tableKelas.sekolahId, sekolahId),
				activeSemesterId ? eq(tableKelas.semesterId, activeSemesterId) : undefined
			)
		});
		if (!kelas) {
			return json(
				{ success: false, message: 'Kelas tidak ditemukan pada semester aktif.' },
				{ status: 404 }
			);
		}

		if (!isAdminUser(user) && (!user.pegawaiId || kelas.waliKelasId !== user.pegawaiId)) {
			return json(
				{ success: false, message: 'Anda bukan wali kelas dari kelas ini.' },
				{ status: 403 }
			);
		}

		const file = formData.get('file') as File | null;
		const loaded = await loadExcelWorkbook(file);
		if (!loaded.ok) {
			return json({ success: false, message: loaded.error }, { status: loaded.status });
		}
		const ws = loaded.sheet;

		let headerRowNumber = -1;
		let colNis = -1;
		let colNisn = -1;
		let colNama = -1;
		let colKeputusan = -1;

		const maxScan = Math.min(10, ws.rowCount || 10);
		for (let r = 1; r <= maxScan; r++) {
			const row = ws.getRow(r);
			let fNis = -1;
			let fNisn = -1;
			let fNama = -1;
			let fKeputusan = -1;
			row.eachCell({ includeEmpty: false }, (cell, colNumber) => {
				const h = normalizeHeader(excelCellText(cell.value));
				if (!h) return;
				if (h === 'nis' || h === 'nipd') fNis = colNumber;
				else if (h === 'nisn') fNisn = colNumber;
				else if (
					h === 'nama' ||
					h === 'nama peserta didik' ||
					h === 'nama murid' ||
					h === 'nama siswa' ||
					h === 'peserta didik'
				) {
					fNama = colNumber;
				} else if (h.includes('keputusan') || h === 'status' || h === 'naik' || h === 'lulus') {
					fKeputusan = colNumber;
				}
			});
			if (fKeputusan !== -1 && (fNama !== -1 || fNis !== -1 || fNisn !== -1)) {
				headerRowNumber = r;
				colNis = fNis;
				colNisn = fNisn;
				colNama = fNama;
				colKeputusan = fKeputusan;
				break;
			}
		}

		if (headerRowNumber === -1) {
			return json(
				{
					success: false,
					message:
						'Format kolom tidak dikenali. Pastikan tersedia kolom Nama Peserta Didik (atau NIS/NISN) dan Keputusan.'
				},
				{ status: 400 }
			);
		}

		const muridRows = await db.query.tableMurid.findMany({
			columns: { id: true, nis: true, nisn: true, nama: true },
			where: and(
				eq(tableMurid.sekolahId, sekolahId),
				eq(tableMurid.kelasId, kelasId),
				kelas.semesterId ? eq(tableMurid.semesterId, kelas.semesterId) : undefined,
				muridAktifDiKelas()
			)
		});
		const matcher = buildStudentMatcher(muridRows);

		const updates = new Map<number, boolean>();
		const validationErrors: string[] = [];
		let skippedCount = 0;

		for (let r = headerRowNumber + 1; r <= ws.rowCount; r++) {
			const row = ws.getRow(r);
			const nisn = colNisn !== -1 ? excelCellText(row.getCell(colNisn).value) : '';
			const nis = colNis !== -1 ? excelCellText(row.getCell(colNis).value) : '';
			const nama = colNama !== -1 ? excelCellText(row.getCell(colNama).value) : '';
			const rawKeputusan = excelCellText(row.getCell(colKeputusan).value);

			if (!nisn && !nis && !nama && !rawKeputusan) continue;
			if (!rawKeputusan) {
				skippedCount += 1;
				continue;
			}

			const matched = matcher.match({ nisn, nis, nama });
			if (!matched.murid) {
				skippedCount += 1;
				continue;
			}

			const parsed = parseKeputusanValue(rawKeputusan);
			if (parsed === null) {
				validationErrors.push(
					`Baris ${r} (${nama || matched.murid.nama}): nilai keputusan "${rawKeputusan}" tidak dikenali.`
				);
				continue;
			}
			updates.set(matched.murid.id, parsed);
		}

		if (validationErrors.length > 0) {
			return json(
				{ success: false, message: validationErrors.slice(0, 3).join(' ') },
				{ status: 400 }
			);
		}

		if (updates.size === 0) {
			return json(
				{
					success: false,
					message: `Tidak ada data keputusan yang cocok untuk kelas ${kelas.nama}.`
				},
				{ status: 400 }
			);
		}

		const now = new Date().toISOString();
		await db.transaction(async (tx) => {
			for (const [muridId, naik] of updates.entries()) {
				await tx
					.insert(tableKeputusanMurid)
					.values({ muridId, naik })
					.onConflictDoUpdate({
						target: tableKeputusanMurid.muridId,
						set: { naik, updatedAt: now }
					});
			}
		});

		return json({
			success: true,
			importedCount: updates.size,
			skippedCount,
			message: `Berhasil mengimpor ${updates.size} keputusan murid${skippedCount > 0 ? ` (${skippedCount} baris dilewati)` : ''}.`
		});
	} catch (err) {
		console.error('[api/keputusan/import] error:', err);
		return json(
			{ success: false, message: 'Terjadi kesalahan saat memproses file Excel.' },
			{ status: 500 }
		);
	}
};
