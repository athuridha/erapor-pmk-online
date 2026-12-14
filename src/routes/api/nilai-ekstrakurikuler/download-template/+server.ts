import { formatNamaPeserta } from '$lib/nama-peserta';
import ExcelJS from 'exceljs';
import {
	ekstrakurikulerNilaiLabelByValue,
	ekstrakurikulerNilaiOptions
} from '$lib/ekstrakurikuler';
import { excelResponse } from '$lib/server/excel-helpers';
import { getEkstraUntukPenilaian, loadNilaiEkstra } from '$lib/server/penilaian-ekstrakurikuler';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async ({ request, locals }) => {
	const form = await request.formData();
	const ekstra = await getEkstraUntukPenilaian(locals, Number(form.get('ekstrakurikulerId')));
	const peserta = await loadNilaiEkstra(locals.sekolah!.id, ekstra);
	const workbook = new ExcelJS.Workbook();
	const sheet = workbook.addWorksheet('Nilai');
	sheet.addRow([ekstra.nama]);
	sheet.addRow(['Kode kegiatan', ekstra.id]);
	const header = sheet.addRow(['NIS', 'Nama', 'Kelas', 'Nilai', 'Deskripsi']);
	header.font = { bold: true };
	const pilihan = ekstrakurikulerNilaiOptions.map((option) => option.label).join(',');
	for (const murid of peserta) {
		const row = sheet.addRow([
			murid.nis,
			formatNamaPeserta(murid.nama),
			murid.kelas,
			murid.kategori ? ekstrakurikulerNilaiLabelByValue[murid.kategori] : '',
			murid.deskripsi ?? ''
		]);
		row.getCell(4).dataValidation = {
			type: 'list',
			allowBlank: true,
			formulae: ['"' + pilihan + '"'],
			showErrorMessage: true
		};
	}
	sheet.views = [{ state: 'frozen', ySplit: 3 }];
	[16, 31, 20, 18, 53].forEach((width, index) => {
		sheet.getColumn(index + 1).width = width;
	});
	return excelResponse(workbook, 'Nilai Ekskul - ' + ekstra.nama);
};
