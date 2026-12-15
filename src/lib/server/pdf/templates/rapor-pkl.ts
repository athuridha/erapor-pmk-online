import { formatNiy } from '$lib/niy';
import { formatNamaPeserta } from '$lib/nama-peserta';
import { sharedStyles, escHtml, getTutwuriBwDataUri } from './shared';

export interface RaporPklSekolahInfo {
	nama: string;
	alamat: string;
	bgLogoSrc?: string | null;
}

export interface RaporPklHalaman {
	murid: {
		nama: string;
		nis?: string | null;
		nisn?: string | null;
		kelas?: string | null;
		fase?: string | null;
		jurusan?: string | null;
	};
	nilai: Array<{
		urutan: number | null;
		tujuan: string;
		nilai: string | null;
		predikat: string | null;
		deskripsi: string | null;
	}>;
	catatan?: string | null;
	kehadiran: {
		sakit: number;
		izin: number;
		alfa: number;
	};
	ttdNama: {
		pembimbingPerusahaan?: string | null;
		guruPembimbing?: string | null;
		guruPembimbingNip?: string | null;
		kepalaSekolah?: string | null;
		kepalaSekolahNip?: string | null;
		statusKepalaSekolah?: string | null;
	};
	/** Signature images are data URLs from the people-signature storage. */
	ttdImg: {
		guruPembimbing?: string | null;
		kepalaSekolah?: string | null;
	};
}

export interface RaporPklPrintData {
	sekolah: RaporPklSekolahInfo;
	periode: {
		tahunPelajaran: string;
		semester: string;
		tanggalMulai: string;
		tanggalSelesai: string;
	};
	kelompokNama?: string | null;
	skPenugasan?: string | null;
	guruPembimbing?: string | null;
	tempatPkl: {
		nama: string;
		alamat?: string | null;
		lokasi?: string | null;
		pembimbing?: string | null;
	};
	tempat: string;
	tanggal: string;
	showBgLogo?: boolean;
	catatanKaki?: string | null;
	halaman: RaporPklHalaman[];
}

function val(value: string | number | null | undefined, fallback = '-'): string {
	if (value === null || value === undefined) return fallback;
	const str = String(value).trim();
	return str ? escHtml(str) : fallback;
}

function upperVal(value: string | null | undefined, fallback = '-'): string {
	if (value === null || value === undefined) return fallback;
	const str = String(value).trim();
	return str ? escHtml(str.toUpperCase()) : fallback;
}

function sanitizeBottomLabel(raw: string): string {
	return raw.replace(/["\\\n\r<>{}]/g, '');
}

function pklStyles(bottomLeftLabel: string): string {
	return `
@page {
	size: A4 portrait;
	margin-left: 20mm;
	margin-right: 15mm;
	margin-top: 15mm;
	margin-bottom: 15mm;
	@bottom-left {
		content: "${sanitizeBottomLabel(bottomLeftLabel)}";
		font-size: 10pt;
		font-family: Helvetica, Arial, sans-serif;
		color: #555;
		vertical-align: center;
	}
	@bottom-right {
		content: "Halaman: " counter(page) " / " counter(pages);
		font-size: 10pt;
		font-family: Helvetica, Arial, sans-serif;
		color: #555;
		vertical-align: center;
	}
}

body {
	font-family: Helvetica, Arial, sans-serif;
	font-size: 10pt;
	color: #000;
	line-height: 1.3;
	margin: 0;
	padding: 0;
}

.pkl-page + .pkl-page {
	page-break-before: always;
}

/* Title matching rapor.ts */
.header-title {
	font-size: 12pt;
	font-weight: bold;
	text-align: center;
	margin-bottom: 1pt;
}
.header-subtitle {
	font-size: 10pt;
	font-weight: normal;
	text-align: center;
	margin-bottom: 6pt;
}

/* Identity grid matching rapor.ts */
.identity-grid {
	display: grid;
	grid-template-columns: 8.5rem auto 1fr 8.5rem auto auto;
	column-gap: 0.75rem;
	row-gap: 0.5rem;
	font-size: 10pt;
}

/* PDF table matching rapor.ts */
.pdf-table {
	border-collapse: collapse;
	width: 100%;
	font-size: 10pt;
}
.pdf-table th,
.pdf-table td {
	border: 1px solid #000;
	padding: 4pt 8pt;
}
.pdf-table th {
	font-weight: bold;
	text-align: center;
	background: #f0f0f0;
}
.pdf-table.breakable tbody,
.pdf-table.breakable tr,
.pdf-table.breakable td {
	page-break-inside: auto;
	break-inside: auto;
}

.no-break {
	page-break-inside: avoid;
}

.grid-2col {
	display: grid;
	gap: 1rem;
}
.grid-2col.ratio-45-55 {
	grid-template-columns: 45fr 55fr;
}

.full-height {
	height: 100%;
}

.ttd-table {
	width: 100%;
	border-collapse: collapse;
}
.ttd-img {
	height: 55pt;
	max-width: 150pt;
	object-fit: contain;
	vertical-align: middle;
}
.spacer-5 {
	height: 5rem;
}
.spacer-6-25 {
	height: 6.25rem;
}

.text-center { text-align: center; }
.text-left { text-align: left; }
.text-justify { text-align: justify; }
.align-top { vertical-align: top; }
.font-bold { font-weight: bold; }
.underline { text-decoration: underline; }
`;
}

function identitasHTML(data: RaporPklPrintData, halaman: RaporPklHalaman): string {
	const { murid } = halaman;
	const mulai = data.periode.tanggalMulai?.trim() || '-';
	const selesai = data.periode.tanggalSelesai?.trim() || '-';
	const tanggalPkl =
		mulai !== '-' && selesai !== '-' ? `${mulai} s.d. ${selesai}` : mulai !== '-' ? mulai : selesai;

	return `
<div class="identity-grid">
	<div class="font-bold">Nama Murid</div>
	<div>:</div>
	<div>${upperVal(murid.nama)}</div>
	<div class="font-bold">Kelas</div>
	<div>:</div>
	<div>${val(murid.kelas)}</div>

	<div class="font-bold">NIS / NISN</div>
	<div>:</div>
	<div>${val(murid.nis)} / ${val(murid.nisn)}</div>
	<div class="font-bold">Fase</div>
	<div>:</div>
	<div>${val(murid.fase)}</div>

	<div class="font-bold">Sekolah</div>
	<div>:</div>
	<div>${upperVal(data.sekolah.nama)}</div>
	<div class="font-bold">Semester</div>
	<div>:</div>
	<div>${val(data.periode.semester)}</div>

	<div class="font-bold">Alamat</div>
	<div>:</div>
	<div>${val(data.sekolah.alamat)}</div>
	<div class="font-bold">Tahun Ajaran</div>
	<div>:</div>
	<div>${val(data.periode.tahunPelajaran)}</div>
${
	murid.jurusan?.trim()
		? `	<div class="font-bold">Jurusan</div>
	<div>:</div>
	<div style="grid-column: span 4;">${val(murid.jurusan)}</div>`
		: ''
}
	<div class="font-bold">Tempat PKL</div>
	<div>:</div>
	<div>${val(data.tempatPkl.nama)}</div>
	<div class="font-bold">Tanggal PKL</div>
	<div>:</div>
	<div>${escHtml(tanggalPkl)}</div>

	<div class="font-bold">Instruktur</div>
	<div>:</div>
	<div>${val(data.tempatPkl.pembimbing)}</div>
	<div class="font-bold">Guru Pembimbing</div>
	<div>:</div>
	<div>${val(data.guruPembimbing)}</div>
</div>`;
}

function tabelPklHTML(halaman: RaporPklHalaman): string {
	const rows = halaman.nilai.length
		? halaman.nilai
				.map((row, idx) => {
					const skor = val(row.nilai);
					const deskripsi = row.deskripsi?.trim()
						? escHtml(row.deskripsi.trim())
						: row.predikat?.trim()
							? escHtml(row.predikat.trim())
							: '-';
					return `		<tr>
			<td class="text-center align-top">${idx + 1}</td>
			<td class="align-top">${val(row.tujuan)}</td>
			<td class="text-center align-top">${skor}</td>
			<td class="align-top text-justify">${deskripsi}</td>
		</tr>`;
				})
				.join('\n')
		: `		<tr>
			<td colspan="4" class="text-center">Belum ada tujuan pembelajaran PKL.</td>
		</tr>`;

	return `
<table class="pdf-table breakable" style="margin-top:12pt;">
	<thead>
		<tr>
			<th style="width:6%;">No</th>
			<th style="width:32%;">Tujuan Pembelajaran</th>
			<th style="width:10%;">Skor</th>
			<th style="width:52%;">Deskripsi</th>
		</tr>
	</thead>
	<tbody>
${rows}
	</tbody>
</table>`;
}

function kehadiranDanCatatanHTML(halaman: RaporPklHalaman): string {
	const { sakit, izin, alfa } = halaman.kehadiran;
	return `
<div class="no-break" style="margin-top:12pt;">
	<div class="grid-2col ratio-45-55">
		<table class="pdf-table">
			<thead>
				<tr>
					<th colspan="2">Ketidakhadiran</th>
				</tr>
			</thead>
			<tbody>
				<tr>
					<td style="width:50%;">Sakit</td>
					<td style="width:50%;text-align:center;">${sakit} Hari</td>
				</tr>
				<tr>
					<td>Izin</td>
					<td style="text-align:center;">${izin} Hari</td>
				</tr>
				<tr>
					<td>Tanpa Keterangan</td>
					<td style="text-align:center;">${alfa} Hari</td>
				</tr>
			</tbody>
		</table>
		<table class="pdf-table full-height">
			<thead>
				<tr>
					<th>Catatan Pembimbing PKL</th>
				</tr>
			</thead>
			<tbody>
				<tr>
					<td class="align-top spacer-6-25 text-justify">${val(halaman.catatan)}</td>
				</tr>
			</tbody>
		</table>
	</div>
</div>`;
}

function ttdHTML(data: RaporPklPrintData, halaman: RaporPklHalaman): string {
	const { ttdNama, ttdImg } = halaman;
	const nomorGuru = formatNiy(ttdNama.guruPembimbingNip);
	const nomorKepala = formatNiy(ttdNama.kepalaSekolahNip);
	const kepalaStatus =
		ttdNama.statusKepalaSekolah === 'plt' ? 'Plt. Kepala Sekolah' : 'Kepala Sekolah';
	const tanggalBaris =
		data.tempat?.trim() && data.tanggal?.trim()
			? `${escHtml(data.tempat.trim())}, ${escHtml(data.tanggal.trim())}`
			: escHtml(data.tanggal?.trim() || data.tempat?.trim() || '');

	return `
<div class="no-break" style="margin-top:12pt;">
	<table class="ttd-table">
		<colgroup>
			<col style="width:50%;">
			<col style="width:50%;">
		</colgroup>
		<tbody>
			<tr>
				<td></td>
				<td class="text-center" style="padding-bottom:6pt;">${tanggalBaris}</td>
			</tr>
			<tr>
				<td class="text-center font-bold">Pembimbing Dunia Kerja</td>
				<td class="text-center font-bold">Guru Pembimbing</td>
			</tr>
			<tr>
				<td class="spacer-5"></td>
				<td class="${ttdImg.guruPembimbing ? 'text-center' : 'spacer-5'}">
					${ttdImg.guruPembimbing ? `<img class="ttd-img" src="${escHtml(ttdImg.guruPembimbing)}" alt="" />` : ''}
				</td>
			</tr>
			<tr>
				<td class="text-center font-bold underline">${val(ttdNama.pembimbingPerusahaan, '____________________')}</td>
				<td class="text-center font-bold underline">${val(ttdNama.guruPembimbing, '____________________')}</td>
			</tr>
			${
				nomorGuru
					? `<tr>
				<td></td>
				<td class="text-center">${escHtml(nomorGuru)}</td>
			</tr>`
					: ''
			}
		</tbody>
		<tbody>
			<tr>
				<td colspan="2" class="text-center font-bold" style="padding-top:8pt;">${kepalaStatus}</td>
			</tr>
			<tr>
				<td colspan="2" class="${ttdImg.kepalaSekolah ? 'text-center' : 'spacer-5'}">
					${ttdImg.kepalaSekolah ? `<img class="ttd-img" src="${escHtml(ttdImg.kepalaSekolah)}" alt="" />` : ''}
				</td>
			</tr>
			<tr>
				<td colspan="2" class="text-center font-bold underline">${val(ttdNama.kepalaSekolah, '____________________')}</td>
			</tr>
			${
				nomorKepala
					? `<tr>
				<td colspan="2" class="text-center">${escHtml(nomorKepala)}</td>
			</tr>`
					: ''
			}
		</tbody>
	</table>
</div>`;
}

/**
 * Render PKL report HTML (A4 portrait), using the exact `rapor.ts` layout with PKL tables.
 */
export function buildRaporPklHtml(data: RaporPklPrintData): string {
	const halaman = data.halaman ?? [];
	const bgLogoSrc =
		data.showBgLogo !== false ? data.sekolah.bgLogoSrc || getTutwuriBwDataUri() : null;

	const bottomLeftLabel =
		halaman.length === 1
			? `${halaman[0].murid.kelas || '-'} | ${formatNamaPeserta(halaman[0].murid.nama) || '-'} | ${halaman[0].murid.nis || '-'}`
			: `Rapor PKL | ${data.kelompokNama || data.sekolah.nama}`;

	const halamanHTML = halaman
		.map(
			(item) => `
<section class="pkl-page">
	<div class="header-title">LAPORAN HASIL BELAJAR</div>
	<div class="header-subtitle">(RAPOR PKL)</div>
	${identitasHTML(data, item)}
	${tabelPklHTML(item)}
	${kehadiranDanCatatanHTML(item)}
	${ttdHTML(data, item)}
	${data.catatanKaki?.trim() ? `<div class="custom-note">${escHtml(data.catatanKaki.trim())}</div>` : ''}
</section>`
		)
		.join('\n');

	return `<!DOCTYPE html>
<html lang="id">
<head>
<meta charset="UTF-8">
<style>
${sharedStyles()}
${pklStyles(bottomLeftLabel)}
</style>
</head>
<body>
${bgLogoSrc ? `<img src="${escHtml(bgLogoSrc)}" alt="" class="watermark">` : ''}
${halamanHTML}
</body>
</html>`;
}
