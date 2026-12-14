import { urutanNama } from '$lib/server/urutan-nama';
import { formatNamaPeserta } from '$lib/nama-peserta';
import db from '$lib/server/db';
import { resolveSekolahAcademicContext } from '$lib/server/db/academic';
import { tableKelas, tableKeputusanMurid, tableMurid } from '$lib/server/db/schema';
import { excelResponse } from '$lib/server/excel-helpers';
import { muatWorkbook } from '$lib/server/import-data/excel';
import { muridAktifDiKelas } from '$lib/server/route-utils';
import { isGraduatingFase, isGraduatingGrade, lastGradeOfFase, parseTingkat } from '$lib/tingkat';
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

	const academicContext = await resolveSekolahAcademicContext(sekolahId);
	if (academicContext.activeSemesterTipe !== 'genap') {
		throw error(400, 'Keputusan kenaikan atau kelulusan hanya tersedia pada semester genap.');
	}

	const rawKelasId =
		url.searchParams.get('kelas_id') ??
		url.searchParams.get('kelasId') ??
		cookies.get(cookieNames.ACTIVE_KELAS_ID) ??
		'';
	const kelasId = Number(rawKelasId);
	if (!Number.isInteger(kelasId) || kelasId <= 0) {
		throw error(400, 'Pilih kelas terlebih dahulu.');
	}

	const activeSemesterId = locals.activeSemesterId ?? academicContext.activeSemesterId;

	const kelas = await db.query.tableKelas.findFirst({
		columns: { id: true, nama: true, fase: true, waliKelasId: true, semesterId: true },
		where: and(
			eq(tableKelas.id, kelasId),
			eq(tableKelas.sekolahId, sekolahId),
			activeSemesterId ? eq(tableKelas.semesterId, activeSemesterId) : undefined
		)
	});
	if (!kelas) throw error(404, 'Kelas tidak ditemukan pada semester aktif.');

	if (!isAdminUser(user) && (!user.pegawaiId || kelas.waliKelasId !== user.pegawaiId)) {
		throw error(403, 'Anda bukan wali kelas dari kelas ini.');
	}

	const tingkat = parseTingkat(kelas.nama);
	const isGraduating =
		isGraduatingGrade(tingkat) ||
		(isGraduatingFase(kelas.fase ?? '') &&
			(tingkat === null ? true : lastGradeOfFase[kelas.fase ?? ''] === tingkat));

	const positifLabel = isGraduating ? 'Lulus' : 'Naik Kelas';
	const negatifLabel = isGraduating ? 'Tidak Lulus' : 'Tinggal Kelas';

	const rows = await db
		.select({
			id: tableMurid.id,
			nis: tableMurid.nis,
			nisn: tableMurid.nisn,
			nama: tableMurid.nama,
			naik: tableKeputusanMurid.naik
		})
		.from(tableMurid)
		.leftJoin(tableKeputusanMurid, eq(tableMurid.id, tableKeputusanMurid.muridId))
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

	const ws = wb.addWorksheet('Keputusan');
	ws.mergeCells('A1:E1');
	const titleCell = ws.getCell('A1');
	titleCell.value = `Keputusan ${isGraduating ? 'Kelulusan' : 'Kenaikan Kelas'} - ${kelas.nama}`;
	titleCell.font = { bold: true, size: 13 };
	titleCell.alignment = { horizontal: 'center', vertical: 'center' };
	ws.getRow(1).height = 24;

	const headers = [
		{ label: 'No', width: 6 },
		{ label: 'NIS', width: 16 },
		{ label: 'NISN', width: 16 },
		{ label: 'Nama Peserta Didik', width: 34 },
		{ label: 'Keputusan', width: 22 }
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
		const statusText = m.naik === false ? negatifLabel : positifLabel;
		const row = ws.addRow([
			idx + 1,
			m.nis ?? '',
			m.nisn ?? '',
			formatNamaPeserta(m.nama),
			statusText
		]);
		row.getCell(1).alignment = { horizontal: 'center', vertical: 'center' };
		row.getCell(2).numFmt = '@';
		row.getCell(3).numFmt = '@';
		row.getCell(5).alignment = { horizontal: 'center', vertical: 'center' };
		row.getCell(5).dataValidation = {
			type: 'list',
			allowBlank: true,
			formulae: [`"${positifLabel},${negatifLabel}"`]
		};
	});

	const guide = wb.addWorksheet('Petunjuk');
	guide.getColumn(1).width = 72;
	const gTitle = guide.addRow(['Petunjuk Impor Keputusan Kenaikan / Kelulusan']);
	gTitle.getCell(1).font = { bold: true, size: 13 };
	guide.addRow([`1. Pilih nilai pada kolom Keputusan: "${positifLabel}" atau "${negatifLabel}".`]);
	guide.addRow([
		'2. Sel Keputusan yang dibiarkan kosong akan dilewati (tidak mengubah data lama).'
	]);
	guide.addRow(['3. Fitur ini hanya aktif pada semester genap.']);

	return excelResponse(wb, `Template Keputusan - ${kelas.nama}.xlsx`);
};
