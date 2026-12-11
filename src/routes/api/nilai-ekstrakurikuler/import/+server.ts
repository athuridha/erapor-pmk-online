import { isHttpError, json } from '@sveltejs/kit';
import { parseKategoriEkstrakurikuler } from '$lib/ekstrakurikuler';
import { excelCellText, loadExcelWorkbook } from '$lib/server/excel-helpers';
import {
	getEkstraUntukPenilaian,
	loadNilaiEkstra,
	parseNilaiEkstra,
	simpanNilaiEkstra
} from '$lib/server/penilaian-ekstrakurikuler';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async ({ request, locals }) => {
	try {
		const form = await request.formData();
		const ekstra = await getEkstraUntukPenilaian(locals, Number(form.get('ekstrakurikulerId')));
		const loaded = await loadExcelWorkbook(form.get('file') as File | null);
		if (!loaded.ok)
			return json({ success: false, message: loaded.error }, { status: loaded.status });
		const { sheet } = loaded;
		if (
			Number(excelCellText(sheet.getCell('B2').value)) !== ekstra.id ||
			excelCellText(sheet.getCell('D3').value).toLowerCase() !== 'nilai' ||
			excelCellText(sheet.getCell('E3').value).toLowerCase() !== 'deskripsi'
		) {
			return json(
				{ success: false, message: 'Gunakan template terbaru untuk ekstrakurikuler yang dipilih.' },
				{ status: 400 }
			);
		}
		const peserta = await loadNilaiEkstra(locals.sekolah!.id, ekstra);
		const idByNis = new Map(peserta.map((murid) => [murid.nis.trim(), murid.id]));
		const rows = [];
		for (let index = 4; index <= sheet.rowCount; index += 1) {
			const row = sheet.getRow(index);
			const text = excelCellText(row.getCell(4).value);
			const deskripsi = excelCellText(row.getCell(5).value);
			if (!text && !deskripsi) continue;
			const kategori = parseKategoriEkstrakurikuler(text);
			const muridId = idByNis.get(excelCellText(row.getCell(1).value));
			if (!kategori || !muridId) {
				return json(
					{
						success: false,
						message: 'Periksa NIS anggota dan kategori nilai pada baris ' + index + '.'
					},
					{ status: 400 }
				);
			}
			rows.push({ muridId, kategori, deskripsi });
		}
		const nilai = parseNilaiEkstra(rows);
		if (!nilai?.length) {
			return json(
				{
					success: false,
					message: 'Isi kategori nilai dan batasi deskripsi hingga 1.000 karakter.'
				},
				{ status: 400 }
			);
		}
		const count = await simpanNilaiEkstra(locals.sekolah!.id, ekstra, nilai);
		return json({ success: true, message: 'Nilai ' + count + ' anggota berhasil diimpor.' });
	} catch (cause) {
		if (isHttpError(cause))
			return json({ success: false, message: cause.body.message }, { status: cause.status });
		console.error('[nilai-ekskul] Excel import failed', cause);
		return json(
			{ success: false, message: 'Impor nilai gagal. Coba unggah ulang berkas.' },
			{ status: 500 }
		);
	}
};
