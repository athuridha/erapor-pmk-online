import { urutanNama } from '$lib/server/urutan-nama';
import { formatNamaPeserta } from '$lib/nama-peserta';
import { safeExcelFilename } from '$lib/server/excel-helpers';
import { isHttpError } from '@sveltejs/kit';
import db from '$lib/server/db';
import { resolveSekolahAcademicContext } from '$lib/server/db/academic';
import { ensureKokurikulerSchema } from '$lib/server/db/ensure-kokurikuler';
import { tableKokurikuler, tableMurid, tableKelas } from '$lib/server/db/schema';
import { and, eq } from 'drizzle-orm';
import { sanitizeDimensionList } from '$lib/kokurikuler';
import { profilPelajarPancasilaDimensionLabelByKey } from '$lib/statics';
import ExcelJS from 'exceljs';

function jsonError(message: string, status: number) {
	return new Response(JSON.stringify({ message }), {
		status,
		headers: { 'Content-Type': 'application/json' }
	});
}

export async function POST({ request, locals }) {
	try {
		await ensureKokurikulerSchema();
		if (!locals.user) {
			return jsonError('Silakan login terlebih dahulu', 401);
		}

		const formData = await request.formData();
		const kokurikulerIdRaw = formData.get('kokurikulerId')?.toString();
		const kelasIdRaw = formData.get('kelasId')?.toString();

		if (!kokurikulerIdRaw || !kelasIdRaw || !locals.sekolah?.id) {
			return jsonError('Data tidak lengkap', 400);
		}

		const kokurikulerId = Number(kokurikulerIdRaw);
		const kelasId = Number(kelasIdRaw);
		if (!Number.isInteger(kokurikulerId) || !Number.isInteger(kelasId)) {
			return jsonError('ID tidak valid', 400);
		}

		const activeSemesterId =
			locals.activeSemesterId ??
			(await resolveSekolahAcademicContext(locals.sekolah.id)).activeSemesterId;

		const kelas = await db.query.tableKelas.findFirst({
			where: and(
				eq(tableKelas.id, kelasId),
				eq(tableKelas.sekolahId, locals.sekolah.id),
				activeSemesterId ? eq(tableKelas.semesterId, activeSemesterId) : undefined
			),
			columns: { id: true, nama: true, semesterId: true }
		});
		if (!kelas) {
			return jsonError('Kelas tidak ditemukan', 404);
		}

		const kokurikuler = await db.query.tableKokurikuler.findFirst({
			where: eq(tableKokurikuler.id, kokurikulerId)
		});

		if (!kokurikuler || kokurikuler.kelasId !== kelasId) {
			return jsonError('Kokurikuler tidak ditemukan', 404);
		}

		if (!kokurikuler.pembinaUserId) {
			return jsonError('Pembina kokurikuler belum ditentukan di menu Kokurikuler.', 403);
		}
		if (kokurikuler.pembinaUserId !== locals.user.id) {
			return jsonError(
				'Hanya pembina kokurikuler yang dipilih yang dapat mengunduh template kegiatan ini.',
				403
			);
		}

		const dimensiList = sanitizeDimensionList(kokurikuler.dimensi);
		const dimensiLabels = dimensiList.map(
			(key) => profilPelajarPancasilaDimensionLabelByKey[key] ?? key
		);

		const muridList = await db.query.tableMurid.findMany({
			columns: { id: true, nama: true },
			where: and(eq(tableMurid.kelasId, kelasId), eq(tableMurid.semesterId, kelas.semesterId)),
			orderBy: urutanNama(tableMurid)
		});

		const workbook = new ExcelJS.Workbook();
		// eslint-disable-next-line @typescript-eslint/no-explicit-any
		const worksheet: any = workbook.addWorksheet('Nilai Kokurikuler');

		const totalDimensi = dimensiLabels.length;
		const lastCol = 2 + totalDimensi;

		const lastColLetter = (colNum: number) => {
			let n = colNum;
			let s = '';
			while (n > 0) {
				const m = (n - 1) % 26;
				s = String.fromCharCode(65 + m) + s;
				n = Math.floor((n - 1) / 26);
			}
			return s;
		};

		const borderStyle = {
			top: { style: 'thin' },
			left: { style: 'thin' },
			bottom: { style: 'thin' },
			right: { style: 'thin' }
		};

		const titleRow = Array(lastCol).fill(null);
		titleRow[0] = kokurikuler.tujuan;
		worksheet.addRow(titleRow);
		worksheet.mergeCells(`A1:${lastColLetter(lastCol)}1`);

		const classRow = Array(lastCol).fill(null);
		classRow[0] = kelas?.nama ?? 'Kelas';
		worksheet.addRow(classRow);
		worksheet.mergeCells(`A2:${lastColLetter(lastCol)}2`);

		const headerRow = ['No', 'Nama', ...dimensiLabels];
		worksheet.addRow(headerRow);

		for (let rowNum = 1; rowNum <= 2; rowNum++) {
			const row = worksheet.getRow(rowNum);
			row.font = { bold: true, size: 12 };
			row.alignment = { horizontal: 'center', vertical: 'center', wrapText: true };
			row.height = 24;
		}

		for (let colNum = 1; colNum <= lastCol; colNum++) {
			const cell = worksheet.getCell(3, colNum);
			cell.border = borderStyle;
			cell.font = { bold: true };
			cell.alignment = { horizontal: 'center', vertical: 'center', wrapText: true };
		}

		for (let i = 0; i < muridList.length; i++) {
			const murid = muridList[i];
			const row = [i + 1, formatNamaPeserta(murid.nama)];
			for (let j = 0; j < totalDimensi; j++) {
				row.push('');
			}
			worksheet.addRow(row);
		}

		const kategoriList = ['Sangat Baik', 'Baik', 'Cukup', 'Perlu Bimbingan'];
		for (let rowNum = 4; rowNum <= muridList.length + 3; rowNum++) {
			for (let colNum = 1; colNum <= lastCol; colNum++) {
				const cell = worksheet.getCell(rowNum, colNum);
				cell.border = borderStyle;
				cell.alignment = { vertical: 'center', wrapText: true };
			}
			for (let colNum = 3; colNum <= lastCol; colNum++) {
				const cell = worksheet.getCell(rowNum, colNum);
				cell.dataValidation = {
					type: 'list',
					allowBlank: true,
					formulae: [`"${kategoriList.join(',')}"`]
				};
			}
		}

		worksheet.columns = [
			{ width: 5 },
			{ width: 20 },
			...Array.from({ length: totalDimensi }, () => ({ width: 22 }))
		];

		const buffer = await workbook.xlsx.writeBuffer();
		const filename = safeExcelFilename(`${kokurikuler.tujuan}-${kelas?.nama ?? 'Kelas'}.xlsx`);

		return new Response(new Uint8Array(buffer as ArrayBuffer), {
			headers: {
				'Content-Disposition': `attachment; filename="${filename}"`,
				'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
				'Cache-Control': 'no-store'
			}
		});
	} catch (err) {
		if (isHttpError(err)) throw err;
		console.error('Download template error:', err);
		return jsonError('Gagal membuat template', 500);
	}
}
