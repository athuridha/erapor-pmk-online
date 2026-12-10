import { buatTemplateImporGuruBuffer } from '$lib/server/guru-import';
import { muatWorkbook } from '$lib/server/import-data/excel';
import { profilPelajarPancasilaDimensions } from '$lib/statics';
import { error } from '@sveltejs/kit';
import { isAdminUser, isAuthorizedUser } from '../../../../pengguna/permissions';
import { safeExcelFilename } from '$lib/server/excel-helpers';
import type { RequestHandler } from './$types';

type JenisTemplate = 'kokurikuler' | 'mapel' | 'ekstrakurikuler' | 'guru' | 'tp-rl';

const PERMISSION_MAP: Record<JenisTemplate, UserPermission | null> = {
	kokurikuler: 'mata_pelajaran_kokurikuler',
	mapel: 'mata_pelajaran_intrakurikuler',
	'tp-rl': 'mata_pelajaran_intrakurikuler',
	ekstrakurikuler: 'mata_pelajaran_ekstrakurikuler',
	guru: 'overview_semua_kelas'
};

export const GET: RequestHandler = async ({ locals, params }) => {
	if (!locals.user) {
		throw error(401, 'Silakan login terlebih dahulu.');
	}

	const jenis = params.jenis as JenisTemplate;
	if (!(jenis in PERMISSION_MAP)) {
		throw error(404, 'Template impor tidak ditemukan.');
	}

	const required = PERMISSION_MAP[jenis];
	if (jenis === 'guru') {
		if (!isAdminUser(locals.user) && (!required || !isAuthorizedUser([required], locals.user))) {
			throw error(403, 'Anda tidak memiliki izin mengunduh template ini.');
		}
	} else if (required && !isAuthorizedUser([required], locals.user)) {
		throw error(403, 'Anda tidak memiliki izin mengunduh template ini.');
	}

	if (jenis === 'guru') {
		const guruBuf = await buatTemplateImporGuruBuffer();
		return new Response(new Uint8Array(guruBuf), {
			headers: {
				'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
				'Content-Disposition': 'attachment; filename="Template Impor Daftar Guru.xlsx"',
				'Cache-Control': 'no-store'
			}
		});
	}

	const Workbook = await muatWorkbook();
	const wb = new Workbook();
	wb.creator = 'e-Rapor SMK Pratama Mulya';

	let filename: string;

	if (jenis === 'kokurikuler') {
		filename = 'Template Impor Kokurikuler.xlsx';
		const ws = wb.addWorksheet('Kokurikuler');
		const headers = [
			{ label: 'Kode', width: 14 },
			{ label: 'Dimensi', width: 42 },
			{ label: 'Kegiatan', width: 52 }
		];
		headers.forEach((h, i) => {
			const cell = ws.getRow(1).getCell(i + 1);
			cell.value = h.label;
			cell.font = { bold: true, color: { argb: 'FF0F172A' } };
			cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFDBEAFE' } };
			ws.getColumn(i + 1).width = h.width;
		});
		ws.views = [{ state: 'frozen', ySplit: 1 }];

		const contohDimensi = profilPelajarPancasilaDimensions
			.slice(0, 2)
			.map((d) => d.key)
			.join(', ');

		const guide = wb.addWorksheet('Petunjuk');
		guide.getColumn(1).width = 28;
		guide.getColumn(2).width = 52;
		const title = guide.addRow(['Petunjuk Impor Kokurikuler']);
		title.getCell(1).font = { bold: true, size: 13 };
		guide.addRow(['Isi data pada sheet Kokurikuler mulai baris ke-2. Baris kosong diabaikan.']);
		guide.addRow(['Kolom Dimensi boleh diisi lebih dari satu, dipisahkan dengan koma (,).']);
		guide.addRow([
			'Contoh isi 1 baris:',
			`Kode: KOK1 | Dimensi: ${contohDimensi} | Kegiatan: Diskusi kelompok`
		]);
		guide.addRow([
			'Anda boleh memakai kode dimensi atau nama lengkap dimensi dari daftar di bawah.'
		]);
		guide.addRow([]);
		const head = guide.addRow(['Kode Dimensi', 'Nama Lengkap Dimensi']);
		head.getCell(1).font = { bold: true };
		head.getCell(2).font = { bold: true };
		for (const dim of profilPelajarPancasilaDimensions) {
			guide.addRow([dim.key, dim.label]);
		}
	} else if (jenis === 'mapel') {
		filename = 'Template Impor Mapel Intrakurikuler.xlsx';
		const ws = wb.addWorksheet('Mapel');
		const headers = [
			{ label: 'Mata Pelajaran', width: 28 },
			{ label: 'Kode', width: 12 },
			{ label: 'Jenis', width: 14 },
			{ label: 'KKM', width: 10 },
			{ label: 'Lingkup Materi', width: 28 },
			{ label: 'Tujuan Pembelajaran', width: 44 }
		];
		headers.forEach((h, i) => {
			const cell = ws.getRow(1).getCell(i + 1);
			cell.value = h.label;
			cell.font = { bold: true, color: { argb: 'FF0F172A' } };
			cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFDBEAFE' } };
			ws.getColumn(i + 1).width = h.width;
		});
		ws.views = [{ state: 'frozen', ySplit: 1 }];
		for (let r = 2; r <= 200; r += 1) {
			ws.getRow(r).getCell(3).dataValidation = {
				type: 'list',
				allowBlank: true,
				formulae: ['"wajib,pilihan,mulok,kejuruan"']
			};
		}

		const guide = wb.addWorksheet('Petunjuk');
		guide.getColumn(1).width = 64;
		const title = guide.addRow(['Petunjuk Impor Mapel Intrakurikuler']);
		title.getCell(1).font = { bold: true, size: 13 };
		guide.addRow(['Isi sheet Mapel mulai baris ke-2.']);
		guide.addRow(['Pilihan Jenis yang dikenali: wajib, pilihan, mulok, kejuruan.']);
		guide.addRow([
			'Untuk menambahkan beberapa Tujuan Pembelajaran pada mapel yang sama, kosongkan kolom Mata Pelajaran sampai Lingkup Materi pada baris berikutnya.'
		]);
	} else if (jenis === 'tp-rl') {
		filename = 'Template Impor TP dan Lingkup Materi.xlsx';
		const ws = wb.addWorksheet('TP dan Lingkup Materi');
		const headers = [
			{ label: 'Lingkup Materi', width: 32 },
			{ label: 'Tujuan Pembelajaran', width: 56 }
		];
		headers.forEach((h, i) => {
			const cell = ws.getRow(1).getCell(i + 1);
			cell.value = h.label;
			cell.font = { bold: true, color: { argb: 'FF0F172A' } };
			cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFDBEAFE' } };
			ws.getColumn(i + 1).width = h.width;
		});
		ws.views = [{ state: 'frozen', ySplit: 1 }];

		const guide = wb.addWorksheet('Petunjuk');
		guide.getColumn(1).width = 30;
		guide.getColumn(2).width = 56;
		const title = guide.addRow(['Petunjuk Impor TP & Lingkup Materi']);
		title.getCell(1).font = { bold: true, size: 13 };
		guide.addRow(['Isi data pada sheet TP dan Lingkup Materi mulai baris ke-2.']);
		guide.addRow([
			'Untuk menambahkan beberapa Tujuan Pembelajaran pada Lingkup Materi yang sama, kosongkan kolom Lingkup Materi pada baris berikutnya.'
		]);
		guide.addRow([]);
		const exampleHead = guide.addRow(['Contoh Lingkup Materi', 'Contoh Tujuan Pembelajaran']);
		exampleHead.getCell(1).font = { bold: true };
		exampleHead.getCell(2).font = { bold: true };
		guide.addRow(['Aljabar', 'Memahami sistem persamaan linear dua variabel']);
		guide.addRow(['', 'Menyelesaikan masalah kontekstual SPLDV']);
		guide.addRow(['Geometri', 'Menghitung luas permukaan bangun ruang']);
	} else {
		filename = 'Template Impor Ekstrakurikuler.xlsx';
		const ws = wb.addWorksheet('Ekstrakurikuler');
		const headers = [
			{ label: 'Ekstrakurikuler', width: 28 },
			{ label: 'Tujuan', width: 52 }
		];
		headers.forEach((h, i) => {
			const cell = ws.getRow(1).getCell(i + 1);
			cell.value = h.label;
			cell.font = { bold: true, color: { argb: 'FF0F172A' } };
			cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFDBEAFE' } };
			ws.getColumn(i + 1).width = h.width;
		});
		ws.views = [{ state: 'frozen', ySplit: 1 }];

		const guide = wb.addWorksheet('Petunjuk');
		guide.getColumn(1).width = 64;
		const title = guide.addRow(['Petunjuk Impor Ekstrakurikuler']);
		title.getCell(1).font = { bold: true, size: 13 };
		guide.addRow(['Isi nama ekstrakurikuler di kolom A dan tujuan pembinaannya di kolom B.']);
		guide.addRow([
			'Jika satu ekstrakurikuler memiliki beberapa tujuan, kosongkan kolom Ekstrakurikuler pada baris tujuan berikutnya.'
		]);
	}

	const buf = await wb.xlsx.writeBuffer();
	return new Response(new Uint8Array(buf as ArrayBuffer), {
		headers: {
			'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
			'Content-Disposition': `attachment; filename="${safeExcelFilename(filename)}"`,
			'Cache-Control': 'no-store'
		}
	});
};
