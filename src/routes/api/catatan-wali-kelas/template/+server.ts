import { urutanNama } from '$lib/server/urutan-nama';
import { formatNamaPeserta } from '$lib/nama-peserta';
import db from '$lib/server/db';
import { resolveSekolahAcademicContext } from '$lib/server/db/academic';
import { ensureCatatanWaliSchema } from '$lib/server/db/ensure-catatan-wali';
import { tableCatatanWaliKelas, tableKelas, tableMurid } from '$lib/server/db/schema';
import { excelResponse } from '$lib/server/excel-helpers';
import { muatWorkbook } from '$lib/server/import-data/excel';
import { muridAktifDiKelas } from '$lib/server/route-utils';
import { cookieNames } from '$lib/utils';
import { error } from '@sveltejs/kit';
import { and, eq } from 'drizzle-orm';
import { isAdminUser } from '../../../pengguna/permissions';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ locals, url, cookies }) => {
	const user = locals.user;
	if (!user) throw error(401, 'Silakan login terlebih dahulu.');
	const sekolahId = locals.sekolah?.id ?? null;
	if (!sekolahId) throw error(401, 'Sekolah aktif tidak ditemukan.');

	const rawKelasId =
		url.searchParams.get('kelas_id') ??
		url.searchParams.get('kelasId') ??
		cookies.get(cookieNames.ACTIVE_KELAS_ID) ??
		'';
	const kelasId = Number(rawKelasId);
	if (!Number.isInteger(kelasId) || kelasId <= 0) {
		throw error(400, 'Pilih kelas terlebih dahulu.');
	}

	const academicContext = await resolveSekolahAcademicContext(sekolahId);
	const activeSemesterId = locals.activeSemesterId ?? academicContext.activeSemesterId;

	const kelas = await db.query.tableKelas.findFirst({
		columns: { id: true, nama: true, waliKelasId: true, semesterId: true },
		where: and(
			eq(tableKelas.id, kelasId),
			eq(tableKelas.sekolahId, sekolahId),
			activeSemesterId ? eq(tableKelas.semesterId, activeSemesterId) : undefined
		)
	});
	if (!kelas) throw error(404, 'Kelas tidak ditemukan pada semester aktif.');

	const isStaff = isAdminUser(user);
	if (!isStaff && (!user.pegawaiId || kelas.waliKelasId !== user.pegawaiId)) {
		throw error(403, 'Anda bukan wali kelas dari kelas ini.');
	}

	await ensureCatatanWaliSchema();

	const rows = await db
		.select({
			id: tableMurid.id,
			nis: tableMurid.nis,
			nisn: tableMurid.nisn,
			nama: tableMurid.nama,
			catatan: tableCatatanWaliKelas.catatan
		})
		.from(tableMurid)
		.leftJoin(tableCatatanWaliKelas, eq(tableMurid.id, tableCatatanWaliKelas.muridId))
		.where(
			and(
				eq(tableMurid.sekolahId, sekolahId),
				eq(tableMurid.kelasId, kelasId),
				kelas.semesterId ? eq(tableMurid.semesterId, kelas.semesterId) : undefined,
				muridAktifDiKelas()
			)
		)
		.orderBy(...urutanNama(tableMurid));

	const Workbook = await muatWorkbook();
	const wb = new Workbook();
	wb.creator = 'e-Rapor SMK Pratama Mulya';

	const ws = wb.addWorksheet('Catatan Wali Kelas');
	ws.mergeCells('A1:E1');
	const titleCell = ws.getCell('A1');
	titleCell.value = `Catatan Wali Kelas - ${kelas.nama}`;
	titleCell.font = { bold: true, size: 13 };
	titleCell.alignment = { horizontal: 'center', vertical: 'center' };
	ws.getRow(1).height = 24;

	const headers = [
		{ label: 'No', width: 6 },
		{ label: 'NIS', width: 16 },
		{ label: 'NISN', width: 16 },
		{ label: 'Nama Peserta Didik', width: 32 },
		{ label: 'Catatan Wali Kelas', width: 64 }
	];
	headers.forEach((h, i) => {
		const cell = ws.getRow(2).getCell(i + 1);
		cell.value = h.label;
		cell.font = { bold: true, color: { argb: 'FF0F172A' } };
		cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFDBEAFE' } };
		cell.alignment = { horizontal: 'center', vertical: 'center' };
		ws.getColumn(i + 1).width = h.width;
	});
	ws.getColumn(2).numFmt = '@';
	ws.getColumn(3).numFmt = '@';
	ws.views = [{ state: 'frozen', ySplit: 2 }];

	rows.forEach((m, idx) => {
		const row = ws.addRow([
			idx + 1,
			m.nis ?? '',
			m.nisn ?? '',
			formatNamaPeserta(m.nama),
			m.catatan ?? ''
		]);
		row.getCell(1).alignment = { horizontal: 'center', vertical: 'top' };
		row.getCell(2).numFmt = '@';
		row.getCell(3).numFmt = '@';
		row.getCell(4).alignment = { vertical: 'top', wrapText: true };
		row.getCell(5).alignment = { vertical: 'top', wrapText: true };
	});

	const guide = wb.addWorksheet('Petunjuk');
	guide.getColumn(1).width = 72;
	const gTitle = guide.addRow(['Petunjuk Impor Catatan Wali Kelas']);
	gTitle.getCell(1).font = { bold: true, size: 13 };
	guide.addRow(['1. Isi atau ubah kolom Catatan Wali Kelas pada sheet Catatan Wali Kelas.']);
	guide.addRow([
		'2. Jangan mengubah kolom NIS, NISN, atau Nama Peserta Didik agar pencocokan akurat.'
	]);
	guide.addRow([
		'3. Baris dengan kolom Catatan Wali Kelas kosong akan dilewati (tidak menghapus catatan lama).'
	]);

	return excelResponse(wb, `Template Catatan Wali Kelas - ${kelas.nama}.xlsx`);
};
