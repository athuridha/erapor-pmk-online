import db from '$lib/server/db';
import { resolveSekolahAcademicContext } from '$lib/server/db/academic';
import {
	tableEkstrakurikuler,
	tableKelas,
	tableEkstrakurikulerTujuan
} from '$lib/server/db/schema';
import { resolveEkstrakurikulerPeserta } from '$lib/server/ekstrakurikuler-anggota';
import { error, isHttpError } from '@sveltejs/kit';
import { and, asc, eq } from 'drizzle-orm';
import ExcelJS from 'exceljs';
import { canAccessKelas } from '$lib/server/kelas-akses';
import { isAdminUser, isAuthorizedUser } from '../../../pengguna/permissions';
import { safeExcelFilename } from '$lib/server/excel-helpers';

export async function POST({ request, locals }) {
	try {
		const user = locals.user;
		if (!user) throw error(401, 'Silakan login terlebih dahulu');
		if (
			!isAdminUser(user) &&
			user.type !== 'wali_kelas' &&
			!isAuthorizedUser(['input_nilai_nilai_ekstrakurikuler'], user)
		) {
			throw error(403, 'Anda tidak memiliki izin');
		}

		const formData = await request.formData();
		const ekstrakurikulerIdRaw = formData.get('ekstrakurikulerId')?.toString();
		const kelasIdRaw = formData.get('kelasId')?.toString();

		if (!ekstrakurikulerIdRaw || !locals.sekolah?.id) {
			throw error(400, 'Data tidak lengkap');
		}

		const ekstrakurikulerId = Number(ekstrakurikulerIdRaw);
		const kelasId = Number(kelasIdRaw ?? 0) || 0;
		const isPembinaUser = user.type === 'pembina_eskul';
		if (!Number.isInteger(ekstrakurikulerId) || (!isPembinaUser && kelasId <= 0)) {
			throw error(400, 'ID tidak valid');
		}

		const activeSemesterId =
			locals.activeSemesterId ??
			(await resolveSekolahAcademicContext(locals.sekolah.id)).activeSemesterId;

		const ekstrakurikuler = await db.query.tableEkstrakurikuler.findFirst({
			where: eq(tableEkstrakurikuler.id, ekstrakurikulerId)
		});

		if (!ekstrakurikuler) {
			throw error(404, 'Ekstrakurikuler tidak ditemukan');
		}
		const ekstraKelas = await db.query.tableKelas.findFirst({
			columns: { id: true, sekolahId: true, semesterId: true },
			where: and(
				eq(tableKelas.id, ekstrakurikuler.kelasId),
				eq(tableKelas.sekolahId, locals.sekolah.id),
				activeSemesterId ? eq(tableKelas.semesterId, activeSemesterId) : undefined
			)
		});
		if (!ekstraKelas) {
			throw error(404, 'Ekstrakurikuler tidak ditemukan pada semester aktif');
		}

		if (isPembinaUser) {
			if (ekstrakurikuler.pembinaUserId !== user.id) {
				throw error(403, 'Ekstrakurikuler ini bukan binaan Anda');
			}
		} else {
			const kelasRow = await db.query.tableKelas.findFirst({
				columns: { id: true, semesterId: true },
				where: and(
					eq(tableKelas.id, kelasId),
					eq(tableKelas.sekolahId, locals.sekolah.id),
					activeSemesterId ? eq(tableKelas.semesterId, activeSemesterId) : undefined
				)
			});
			if (!kelasRow) {
				throw error(404, 'Kelas tidak ditemukan');
			}
			if (!(await canAccessKelas(user, locals.sekolah.id, kelasId))) {
				throw error(403, 'Anda tidak memiliki akses ke kelas ini');
			}
			if (
				(ekstrakurikuler.kelasId !== kelasId && ekstrakurikuler.semuaKelas !== 1) ||
				ekstraKelas.semesterId !== kelasRow.semesterId
			) {
				throw error(404, 'Ekstrakurikuler tidak ditemukan');
			}
		}

		const tujuanList = await db.query.tableEkstrakurikulerTujuan.findMany({
			where: eq(tableEkstrakurikulerTujuan.ekstrakurikulerId, ekstrakurikulerId),
			orderBy: [asc(tableEkstrakurikulerTujuan.createdAt), asc(tableEkstrakurikulerTujuan.id)]
		});

		const isPembinaAllClasses = isPembinaUser && kelasId === 0;
		const peserta = await resolveEkstrakurikulerPeserta({
			ekstrakurikuler,
			kelasId,
			isPembinaAllClasses
		});
		const muridList = peserta.map(({ id, nama }) => ({ id, nama }));
		let subtitleKelas = 'Anggota Lintas Kelas';
		if (!isPembinaAllClasses) {
			const kelasRow = await db.query.tableKelas.findFirst({
				where: eq(tableKelas.id, kelasId),
				columns: { nama: true }
			});
			subtitleKelas = kelasRow?.nama ?? 'Kelas';
		}

		const kelas = { nama: subtitleKelas };

		const workbook = new ExcelJS.Workbook();
		// eslint-disable-next-line @typescript-eslint/no-explicit-any
		const worksheet: any = workbook.addWorksheet('Nilai Ekstrakurikuler');

		const totalTujuan = tujuanList.length;
		const lastCol = 2 + totalTujuan;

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

		// Row 1: Title (ekstrakurikuler name) — merged across all columns
		const titleRow = Array(lastCol).fill(null);
		titleRow[0] = ekstrakurikuler.nama;
		worksheet.addRow(titleRow);
		worksheet.mergeCells(`A1:${lastColLetter(lastCol)}1`);

		// Row 2: Class name — merged across all columns
		const classRow = Array(lastCol).fill(null);
		classRow[0] = kelas?.nama ?? 'Kelas';
		worksheet.addRow(classRow);
		worksheet.mergeCells(`A2:${lastColLetter(lastCol)}2`);

		// Row 3: Headers — No, Nama, TP 1, TP 2, ...
		const headerRow = ['No', 'Nama'];
		for (let i = 0; i < totalTujuan; i++) {
			headerRow.push(`TP ${i + 1}`);
		}
		worksheet.addRow(headerRow);

		// Format title rows
		for (let rowNum = 1; rowNum <= 2; rowNum++) {
			const row = worksheet.getRow(rowNum);
			row.font = { bold: true, size: 12 };
			row.alignment = { horizontal: 'center', vertical: 'center', wrapText: true };
			row.height = 24;
		}

		// Format header row (row 3)
		for (let colNum = 1; colNum <= lastCol; colNum++) {
			const cell = worksheet.getCell(3, colNum);
			cell.border = borderStyle;
			cell.font = { bold: true };
			cell.alignment = { horizontal: 'center', vertical: 'center', wrapText: true };
		}

		// Add murid rows
		for (let i = 0; i < muridList.length; i++) {
			const murid = muridList[i];
			const row = [i + 1, murid.nama];
			for (let j = 0; j < totalTujuan; j++) {
				row.push('');
			}
			worksheet.addRow(row);
		}

		// Apply borders and dropdown to data rows (start from row 4)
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
			...Array.from({ length: totalTujuan }, () => ({ width: 18 }))
		];

		const buffer = await workbook.xlsx.writeBuffer();

		const fileName = safeExcelFilename(`${ekstrakurikuler.nama}-${kelas?.nama ?? 'Kelas'}.xlsx`);

		return new Response(new Uint8Array(buffer as ArrayBuffer), {
			headers: {
				'Content-Disposition': `attachment; filename="${fileName}"`,
				'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
				'Cache-Control': 'no-store'
			}
		});
	} catch (err) {
		if (isHttpError(err)) throw err;
		console.error('Download template error:', err);
		return new Response(JSON.stringify({ message: 'Gagal membuat template' }), {
			status: 500,
			headers: { 'Content-Type': 'application/json' }
		});
	}
}
