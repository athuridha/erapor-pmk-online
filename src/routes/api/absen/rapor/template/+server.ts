import { urutanNama } from '$lib/server/urutan-nama';
import { formatNamaPeserta } from '$lib/nama-peserta';
import db from '$lib/server/db';
import { resolveSekolahAcademicContext } from '$lib/server/db/academic';
import { canAccessKelas } from '$lib/server/kelas-akses';
import {
	tableKehadiranMurid,
	tableKetidakhadiranRapor,
	tableMurid,
	tablePresensiSettings,
	tableSemester,
	tableTahunAjaran
} from '$lib/server/db/schema';
import { ensureKetidakhadiranHarianSchema } from '$lib/server/db/ensure-ketidakhadiran-harian';
import { ensureKetidakhadiranRaporSchema } from '$lib/server/db/ensure-ketidakhadiran-rapor';
import { ensurePresensiSettingsSchema } from '$lib/server/db/ensure-presensi-settings';
import { queryInChunks } from '$lib/server/db/chunk';
import {
	calculateDailyRaporTotals,
	canUserManageManualAbsen,
	resolveKelasAttendanceContext
} from '$lib/server/absen/rapor-ketidakhadiran';
import { isValidDate } from '$lib/server/absen/utils';
import { cookieNames } from '$lib/utils';
import { error } from '@sveltejs/kit';
import { and, eq, inArray } from 'drizzle-orm';
import ExcelJS from 'exceljs';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async ({ request, cookies, locals, url }) => {
	try {
		const user = locals.user;
		if (!user) throw error(401, 'Silakan login terlebih dahulu.');

		const sekolahId = locals.sekolah?.id ?? null;
		if (!sekolahId) throw error(401, 'Sekolah tidak ditemukan.');

		const formData = await request.formData().catch(() => null);
		const queryKelasId = Number(url.searchParams.get('kelas_id') || '');
		const requestedKelasId = Number(formData?.get('kelasId')?.toString() || '');
		const cookieKelasId = Number(cookies.get(cookieNames.ACTIVE_KELAS_ID) || '');
		const kelasId =
			Number.isInteger(queryKelasId) && queryKelasId > 0
				? queryKelasId
				: Number.isInteger(requestedKelasId) && requestedKelasId > 0
					? requestedKelasId
					: cookieKelasId;

		if (!Number.isInteger(kelasId) || kelasId <= 0) {
			throw error(400, 'Pilih kelas aktif terlebih dahulu.');
		}

		if (
			!(await canAccessKelas(user, sekolahId, kelasId)) ||
			!(await canUserManageManualAbsen(user, sekolahId, kelasId))
		) {
			throw error(403, 'Anda tidak memiliki izin mengunduh template ketidakhadiran kelas ini.');
		}

		await ensurePresensiSettingsSchema();
		await ensureKetidakhadiranHarianSchema();
		await ensureKetidakhadiranRaporSchema();

		const academicContext = await resolveSekolahAcademicContext(sekolahId);
		const kelasCtx = await resolveKelasAttendanceContext(sekolahId, kelasId);
		if (!kelasCtx) throw error(404, 'Kelas tidak ditemukan.');
		if (
			academicContext.activeSemesterId &&
			kelasCtx.kelas.semesterId !== academicContext.activeSemesterId
		) {
			throw error(403, 'Kelas tidak berada pada semester aktif.');
		}

		const { kelas, tahunAjaranId, semesterId } = kelasCtx;
		const [semesterRow, tahunAjaranRow, presensiSettings, muridRows] = await Promise.all([
			semesterId
				? db.query.tableSemester.findFirst({
						columns: {
							nama: true,
							tanggalMasuk: true,
							tanggalBagiRaport: true,
							tanggalMulai: true,
							tanggalSelesai: true
						},
						where: eq(tableSemester.id, semesterId)
					})
				: Promise.resolve(null),
			tahunAjaranId
				? db.query.tableTahunAjaran.findFirst({
						columns: { nama: true },
						where: eq(tableTahunAjaran.id, tahunAjaranId)
					})
				: Promise.resolve(null),
			tahunAjaranId
				? db.query.tablePresensiSettings.findFirst({
						where: and(
							eq(tablePresensiSettings.sekolahId, sekolahId),
							eq(tablePresensiSettings.tahunAjaranId, tahunAjaranId)
						)
					})
				: Promise.resolve(null),
			db.query.tableMurid.findMany({
				columns: { id: true, nis: true, nisn: true, nama: true },
				where: and(eq(tableMurid.sekolahId, sekolahId), eq(tableMurid.kelasId, kelasId)),
				orderBy: urutanNama(tableMurid)
			})
		]);

		const muridIds = muridRows.map((m) => m.id);
		const tglMulai = semesterRow?.tanggalMasuk ?? semesterRow?.tanggalMulai ?? null;
		const tglAkhir = semesterRow?.tanggalBagiRaport ?? semesterRow?.tanggalSelesai ?? null;
		const hasDateRange = !!tglMulai && !!tglAkhir && isValidDate(tglMulai) && isValidDate(tglAkhir);

		const [dailyResult, overrideRows, legacyRows] = await Promise.all([
			hasDateRange && muridIds.length > 0 && tglMulai && tglAkhir
				? calculateDailyRaporTotals({
						sekolahId,
						kelasId,
						muridIds,
						presensiSettings: presensiSettings ?? null,
						tanggalMulaiRapor: tglMulai,
						tanggalAkhirRapor: tglAkhir
					})
				: Promise.resolve({
						totalHariBelajar: 0,
						totalsByMurid: new Map<
							number,
							{ hadir: number; sakit: number; izin: number; alfa: number }
						>()
					}),
			semesterId && muridIds.length > 0
				? queryInChunks(muridIds, (ids) =>
						db.query.tableKetidakhadiranRapor.findMany({
							columns: { muridId: true, sakit: true, izin: true, alfa: true },
							where: and(
								inArray(tableKetidakhadiranRapor.muridId, ids),
								eq(tableKetidakhadiranRapor.semesterId, semesterId)
							)
						})
					)
				: Promise.resolve([]),
			muridIds.length > 0
				? queryInChunks(muridIds, (ids) =>
						db.query.tableKehadiranMurid.findMany({
							columns: { muridId: true, sakit: true, izin: true, alfa: true },
							where: inArray(tableKehadiranMurid.muridId, ids)
						})
					)
				: Promise.resolve([])
		]);

		const overrideMap = new Map(overrideRows.map((r) => [r.muridId, r]));
		const legacyMap = new Map(legacyRows.map((r) => [r.muridId, r]));

		const workbook = new ExcelJS.Workbook();
		// eslint-disable-next-line @typescript-eslint/no-explicit-any
		const sheet: any = workbook.addWorksheet('Ketidakhadiran Rapor');

		const thinBorder = {
			top: { style: 'thin' as const },
			left: { style: 'thin' as const },
			bottom: { style: 'thin' as const },
			right: { style: 'thin' as const }
		};

		const kelasLabel = kelas.fase ? `${kelas.nama} (${kelas.fase})` : kelas.nama;
		const periodeParts = [semesterRow?.nama, tahunAjaranRow?.nama].filter(Boolean);
		const subtitle = periodeParts.length
			? `Kelas: ${kelasLabel} · ${periodeParts.join(' · ')}`
			: `Kelas: ${kelasLabel}`;

		sheet.addRow(['KETIDAKHADIRAN RAPOR (ISIAN MANUAL)']);
		sheet.mergeCells('A1:G1');
		sheet.addRow([subtitle]);
		sheet.mergeCells('A2:G2');
		sheet.addRow(['No', 'NIS', 'NISN', 'Nama Murid', 'Sakit', 'Izin', 'Alfa']);

		for (let r = 1; r <= 2; r++) {
			const row = sheet.getRow(r);
			row.font = { bold: r === 1, size: r === 1 ? 12 : 10 };
			row.alignment = { horizontal: 'center', vertical: 'center' };
			row.height = r === 1 ? 24 : 20;
		}

		const headerRow = sheet.getRow(3);
		headerRow.height = 22;
		for (let c = 1; c <= 7; c++) {
			const cell = headerRow.getCell(c);
			cell.font = { bold: true, size: 10 };
			cell.alignment = { horizontal: c === 4 ? 'left' : 'center', vertical: 'center' };
			cell.border = thinBorder;
			cell.fill = {
				type: 'pattern',
				pattern: 'solid',
				fgColor: { argb: 'FFF1F5F9' }
			};
		}

		muridRows.forEach((m, index) => {
			const daily = dailyResult.totalsByMurid.get(m.id);
			const hasDaily =
				!!daily && (daily.hadir > 0 || daily.sakit > 0 || daily.izin > 0 || daily.alfa > 0);
			const ov = overrideMap.get(m.id);
			const legacy = legacyMap.get(m.id);

			const sakit = ov?.sakit ?? (hasDaily ? daily.sakit : (legacy?.sakit ?? 0));
			const izin = ov?.izin ?? (hasDaily ? daily.izin : (legacy?.izin ?? 0));
			const alfa = ov?.alfa ?? (hasDaily ? daily.alfa : (legacy?.alfa ?? 0));

			const row = sheet.addRow([
				index + 1,
				m.nis ?? '',
				m.nisn ?? '',
				formatNamaPeserta(m.nama),
				sakit,
				izin,
				alfa
			]);
			row.height = 19;

			for (let c = 1; c <= 7; c++) {
				const cell = row.getCell(c);
				cell.border = thinBorder;
				cell.font = { size: 10 };
				cell.alignment = {
					horizontal: c === 4 ? 'left' : 'center',
					vertical: 'center'
				};
				if (c >= 5) {
					cell.numFmt = '0';
					cell.dataValidation = {
						type: 'whole',
						operator: 'greaterThanOrEqual',
						allowBlank: true,
						formulae: [0],
						errorTitle: 'Nilai Tidak Valid',
						error: 'Masukkan angka bulat 0 atau lebih.'
					};
				}
			}
		});

		sheet.columns = [
			{ width: 6 },
			{ width: 14 },
			{ width: 15 },
			{ width: 34 },
			{ width: 12 },
			{ width: 12 },
			{ width: 12 }
		];

		const buffer = await workbook.xlsx.writeBuffer();
		const sanitizedKelas = kelas.nama.replace(/[\\/:*?"<>|]/g, '-').trim() || 'Kelas';

		return new Response(new Uint8Array(buffer as ArrayBuffer), {
			headers: {
				'Content-Disposition': `attachment; filename="Template-Ketidakhadiran-${sanitizedKelas}.xlsx"`,
				'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
			}
		});
	} catch (err) {
		if (err && typeof err === 'object' && 'status' in err) throw err;
		console.error('Download ketidakhadiran template error:', err);
		return new Response(JSON.stringify({ message: 'Gagal membuat template Excel' }), {
			status: 500,
			headers: { 'Content-Type': 'application/json' }
		});
	}
};
