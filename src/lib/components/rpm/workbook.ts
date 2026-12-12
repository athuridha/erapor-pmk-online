import type { Worksheet } from 'exceljs';
import { assertXlsxExpandedSize } from '$lib/utils/xlsx-archive';

const fields = {
	mapelNama: 'Mata pelajaran',
	kelas: 'Kelas',
	lingkupMateri: 'Lingkup materi',
	capaianPembelajaran: 'Capaian pembelajaran',
	karakteristik: 'Karakteristik murid',
	model: 'Model dan strategi',
	lintasDisiplinIlmu: 'Lintas disiplin ilmu',
	kemitraanPembelajaran: 'Kemitraan pembelajaran',
	lingkunganPembelajaran: 'Lingkungan pembelajaran',
	pemanfaatanDigital: 'Pemanfaatan digital',
	kegiatanAwal: 'Kegiatan awal',
	memahami: 'Memahami',
	mengaplikasi: 'Mengaplikasi',
	merefleksi: 'Merefleksi',
	penutup: 'Penutup'
};

export type RubrikRow = { aspek: string; indikator: string; skor: string; kriteria: string };
export type AsesmenLampiran = { uraian: string; instrumen: string; rubrik: RubrikRow[] };
export type Lampiran = { formatif: AsesmenLampiran; sumatif: AsesmenLampiran; lkpd: string };

type RpmWorkbook = Record<keyof typeof fields, string> & {
	tujuanPembelajaran: string[];
	asesmen: string[];
	dimensiProfilLulusan: string[];
	lampiran: Lampiran | null;
};

function writeRows(sheet: Worksheet, headers: string[], widths: number[], rows: string[][]) {
	sheet.columns = widths.map((width) => ({
		width,
		style: { font: { name: 'Calibri', size: 11 } }
	}));
	sheet.views = [{ state: 'frozen', ySplit: 1 }];
	const heading = sheet.addRow(headers);
	heading.height = 25;
	heading.eachCell((cell) => {
		cell.font = { name: 'Calibri', bold: true, color: { argb: 'FFFFFFFF' } };
		cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E3A8A' } };
		cell.alignment = { vertical: 'middle' };
	});
	for (const values of rows) {
		if (values.some((value) => value.length > 32767)) {
			throw new Error(
				'Ada isian yang melebihi 32.767 karakter. Pendekkan isian sebelum mengunduh Excel.'
			);
		}
		const safeValues = values.map((value) => (/^\s*[=+\-@]/u.test(value) ? `'${value}` : value));
		sheet.addRow(safeValues).eachCell((cell) => {
			cell.alignment = { vertical: 'top', wrapText: true };
		});
	}
}

export async function writeRpmWorkbook(data: RpmWorkbook) {
	const { Workbook } = await import('exceljs');
	const workbook = new Workbook();
	writeRows(
		workbook.addWorksheet('RPM'),
		['Bagian', 'Isi'],
		[34, 100],
		[
			...Object.entries(fields).map(([key, label]) => [label, data[key as keyof typeof fields]]),
			['Dimensi profil lulusan', data.dimensiProfilLulusan.join('\n')]
		]
	);
	const count = Math.max(data.tujuanPembelajaran.length, data.asesmen.length);
	writeRows(
		workbook.addWorksheet('Tujuan dan Asesmen'),
		['Tujuan pembelajaran', 'Asesmen'],
		[68, 68],
		Array.from({ length: count }, (_, i) => [
			data.tujuanPembelajaran[i] ?? '',
			data.asesmen[i] ?? ''
		])
	);
	if (data.lampiran) {
		const { formatif, sumatif, lkpd } = data.lampiran;
		writeRows(
			workbook.addWorksheet('Lampiran'),
			['Jenis', 'Uraian', 'Instrumen'],
			[20, 60, 68],
			[
				['Formatif', formatif.uraian, formatif.instrumen],
				['Sumatif', sumatif.uraian, sumatif.instrumen],
				['LKPD', lkpd]
			]
		);
		const rubric = (kind: string, entry: AsesmenLampiran) =>
			entry.rubrik.map((row) => [kind, row.aspek, row.indikator, row.skor, row.kriteria]);
		writeRows(
			workbook.addWorksheet('Rubrik'),
			['Jenis', 'Aspek', 'Indikator', 'Skor', 'Kriteria'],
			[20, 27, 42, 12, 48],
			[...rubric('Formatif', formatif), ...rubric('Sumatif', sumatif)]
		);
	}
	return new Blob([(await workbook.xlsx.writeBuffer()) as ArrayBuffer], {
		type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
	});
}

export async function readRpmWorkbook(file: File): Promise<RpmWorkbook> {
	if (!/\.xlsx$/i.test(file.name) || file.size > 4 * 1024 * 1024) {
		throw new Error('Pilih berkas RPM Excel (.xlsx) dengan ukuran maksimal 4 MB.');
	}
	const { Workbook } = await import('exceljs');
	const workbook = new Workbook();
	const buffer = await file.arrayBuffer();
	assertXlsxExpandedSize(buffer, 16 * 1024 * 1024);
	await workbook.xlsx.load(buffer);
	const maxRows = 10_000;
	const maxColumns = 64;
	const maxCells = 250_000;
	let totalCells = 0;
	for (const sheet of workbook.worksheets) {
		const rows = sheet.rowCount || 0;
		const columns = sheet.columnCount || 0;
		const cells = rows * columns;
		if (rows > maxRows || columns > maxColumns || cells > maxCells) {
			throw new Error('Isi workbook RPM melewati batas 10.000 baris, 64 kolom, atau 250.000 sel.');
		}
		totalCells += cells;
		if (totalCells > maxCells) {
			throw new Error('Jumlah sel seluruh workbook RPM maksimal 250.000.');
		}
	}
	const rpm = workbook.getWorksheet('RPM');
	if (!rpm || rpm.getCell('A1').text !== 'Bagian' || rpm.getCell('B1').text !== 'Isi') {
		throw new Error(
			'Format Excel tidak sesuai. Gunakan berkas dari tombol Unduh Excel di halaman RPM.'
		);
	}
	const values = new Map<string, string>();
	rpm.eachRow((row, index) => {
		if (index > 1) values.set(row.getCell(1).text.trim(), row.getCell(2).text);
	});
	if (!values.has(fields.mapelNama) || !values.has(fields.lingkupMateri)) {
		throw new Error('Kolom mata pelajaran dan lingkup materi tidak ditemukan di lembar RPM.');
	}
	const textFields = Object.fromEntries(
		Object.entries(fields).map(([key, label]) => [key, values.get(label) ?? ''])
	) as Record<keyof typeof fields, string>;
	const tujuanPembelajaran: string[] = [];
	const asesmen: string[] = [];
	workbook.getWorksheet('Tujuan dan Asesmen')?.eachRow((row, index) => {
		if (index === 1) return;
		const tujuan = row.getCell(1).text.trim();
		const asesmenItem = row.getCell(2).text.trim();
		if (tujuan) tujuanPembelajaran.push(tujuan);
		if (asesmenItem) asesmen.push(asesmenItem);
	});
	const attachment = workbook.getWorksheet('Lampiran');
	const lampiran: Lampiran | null = attachment
		? {
				formatif: { uraian: '', instrumen: '', rubrik: [] },
				sumatif: { uraian: '', instrumen: '', rubrik: [] },
				lkpd: ''
			}
		: null;
	if (lampiran) {
		attachment?.eachRow((row, index) => {
			if (index === 1) return;
			const kind = row.getCell(1).text.trim().toLowerCase();
			if (kind === 'lkpd') lampiran.lkpd = row.getCell(2).text;
			if (kind === 'formatif' || kind === 'sumatif') {
				lampiran[kind].uraian = row.getCell(2).text;
				lampiran[kind].instrumen = row.getCell(3).text;
			}
		});
		workbook.getWorksheet('Rubrik')?.eachRow((row, index) => {
			if (index === 1) return;
			const kind = row.getCell(1).text.trim().toLowerCase();
			if (kind !== 'formatif' && kind !== 'sumatif') return;
			const [aspek, indikator, skor, kriteria] = [2, 3, 4, 5].map(
				(column) => row.getCell(column).text
			);
			if (aspek || indikator || skor || kriteria)
				lampiran[kind].rubrik.push({ aspek, indikator, skor, kriteria });
		});
	}
	return {
		...textFields,
		tujuanPembelajaran,
		asesmen,
		lampiran,
		dimensiProfilLulusan: (values.get('Dimensi profil lulusan') ?? '')
			.split(/\r?\n/)
			.map((line) => line.trim())
			.filter(Boolean)
	};
}
