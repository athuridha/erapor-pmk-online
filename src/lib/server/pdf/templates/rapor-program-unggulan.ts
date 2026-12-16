import { customDoc, escHtml, formatUpper, formatValue, sharedStyles } from './shared';
import { formatNiy } from '$lib/niy';
import { parseSubMateriLines } from '$lib/program-unggulan';

export interface RaporProgramUnggulanPrintData {
	sekolah: {
		nama: string;
		namaYayasan?: string | null;
		alamat: string;
		telepon?: string | null;
		website?: string | null;
		email?: string | null;
		kopSrc?: string | null;
		logoSrc?: string | null;
		bgLogoSrc?: string | null;
	};
	showBgLogo?: boolean;
	custom?: Record<string, unknown>;
	program: {
		nama: string;
		judul: string;
		standarKompetensi: string;
		labelKolomMateri: string;
		labelJabatanGuru?: string | null;
	};
	periode: {
		tahunPelajaran: string;
		semester: string;
	};
	murid: {
		nama: string;
		nis: string;
		nisn: string;
		kelas: string;
	};
	materi: Array<{
		judul: string;
		subMateri: string;
		nilai: number | null;
		predikat: string;
	}>;
	nilaiKompetensi: {
		nilai: number | null;
		predikat: string;
		deskripsi: string;
	};
	ttd: {
		tempat: string;
		tanggal: string;
	};
	kepalaSekolah: {
		nama: string;
		nip?: string | null;
		statusKepalaSekolah?: string | null;
		tandaTangan?: string | null;
	};
	guru: {
		nama: string;
		nip?: string | null;
		tandaTangan?: string | null;
	};
}

function formatNisNisn(nis: string, nisn: string): string {
	const a = nis.trim();
	const b = nisn.trim();
	if (a && b && a !== b) return `${a} / ${b}`;
	return a || b || '-';
}

function resolveKepalaJabatan(sekolahNama: string, status?: string | null): string {
	const s = (status ?? '').trim().toLowerCase();
	const prefix = s === 'plt' ? 'Plt. Kepala' : s && s !== 'definitif' ? status!.trim() : 'Kepala';
	return `${prefix} ${sekolahNama}`;
}

type ImageSource = (src: string) => string;

function renderKopHTML(
	sekolah: RaporProgramUnggulanPrintData['sekolah'],
	custom: ReturnType<typeof customDoc>,
	imageSource: ImageSource
): string {
	if (sekolah.kopSrc) {
		return `<img class="pu-kop-image" ${imageSource(sekolah.kopSrc)} alt="Kop sekolah" />`;
	}
	const yayasan = (sekolah.namaYayasan ?? '').trim();
	const lines = custom.kopBaris.length ? custom.kopBaris : yayasan ? [yayasan] : [];
	const logo = custom.tampilkanLogo ? sekolah.logoSrc : null;
	const alamatParts = [
		custom.kopAlamat || sekolah.alamat.trim(),
		sekolah.telepon?.trim() ? `Telp. ${sekolah.telepon.trim()}` : ''
	]
		.filter(Boolean)
		.join(' ');
	const kontakParts = [
		sekolah.website?.trim() ? sekolah.website.trim().replace(/^https?:\/\//i, '') : '',
		sekolah.email?.trim() ? `E-mail : ${sekolah.email.trim()}` : ''
	]
		.filter(Boolean)
		.join('  ');

	return `
	<div class="kop-wrap">
		<div class="kop-accent-top-right"></div>
		<div class="kop-accent-left-top"></div>
		<div class="kop-accent-left-bottom"></div>
		<div class="kop-inner">
			${logo ? `<div class="kop-logo-col"><img class="pu-kop-logo" ${imageSource(logo)} alt="Logo" /></div>` : ''}
			<div class="kop-text-col">
				${lines.map((line) => `<div class="kop-yayasan">${formatUpper(line)}</div>`).join('')}
				<div class="kop-sekolah">${formatUpper(custom.kopNama || sekolah.nama)}</div>
				${alamatParts ? `<div class="kop-meta">${escHtml(alamatParts)}</div>` : ''}
				${kontakParts ? `<div class="kop-meta">${escHtml(kontakParts)}</div>` : ''}
			</div>
			${logo ? '<div class="kop-logo-spacer" aria-hidden="true"></div>' : ''}
		</div>
	</div>`;
}

const angka = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 2 });

function renderMateriRowsHTML(materi: RaporProgramUnggulanPrintData['materi']): string {
	if (!materi.length) {
		return `<tr><td colspan="5" class="text-center" style="padding:12px;">Belum ada materi pokok</td></tr>`;
	}
	return materi
		.map((item, idx) => {
			const lines = parseSubMateriLines(item.subMateri);
			const subHtml = lines.length
				? `<ol class="sub-list" type="a">${lines.map((line) => `<li>${escHtml(line)}</li>`).join('')}</ol>`
				: '<span class="muted">-</span>';
			return `
			<tr>
				<td class="text-center col-no">${idx + 1}</td>
				<td class="col-materi">${escHtml(item.judul)}</td>
				<td class="col-sub">${subHtml}</td>
				<td class="text-center">${item.nilai == null ? '-' : angka.format(item.nilai)}</td>
				<td class="text-center col-predikat">${escHtml(item.predikat || '-')}</td>
			</tr>`;
		})
		.join('');
}

function renderSinglePageHTML(
	item: RaporProgramUnggulanPrintData,
	pageBreak: boolean,
	imageSource: ImageSource
): string {
	const custom = customDoc(item);
	const kepalaJabatan = resolveKepalaJabatan(
		item.sekolah.nama,
		item.kepalaSekolah.statusKepalaSekolah
	);
	const guruJabatan =
		(item.program.labelJabatanGuru ?? '').trim() || `Guru Mata Pelajaran ${item.program.nama}`;
	const kepalaNiy = formatNiy(item.kepalaSekolah.nip);
	const guruNiy = formatNiy(item.guru.nip);
	const watermark =
		!pageBreak && (item.showBgLogo ?? true) && custom.tampilkanWatermark && item.sekolah.bgLogoSrc
			? `<img class="watermark" ${imageSource(item.sekolah.bgLogoSrc)} alt="" />`
			: '';

	return `
	${watermark}
	<div class="pu-page${pageBreak ? ' page-break' : ''}">
		<div class="pu-main">
			${renderKopHTML(item.sekolah, custom, imageSource)}

			<div class="doc-title">
				<div>${formatUpper(custom.judul || 'PROGRAM UNGGULAN')}</div>
				<div>${formatUpper(custom.subjudul || item.program.judul)}</div>
				<div>TAHUN PELAJARAN ${escHtml(item.periode.tahunPelajaran || '-')}</div>
			</div>

			<table class="identitas-table">
				<tr>
					<td class="id-label">Nama Peserta Didik</td>
					<td class="id-sep">:</td>
					<td class="id-val">${formatUpper(item.murid.nama)}</td>
				</tr>
				<tr>
					<td class="id-label">Nis/Nisn</td>
					<td class="id-sep">:</td>
					<td class="id-val">${escHtml(formatNisNisn(item.murid.nis, item.murid.nisn))}</td>
				</tr>
				<tr>
					<td class="id-label">Kelas</td>
					<td class="id-sep">:</td>
					<td class="id-val">${formatValue(item.murid.kelas)}</td>
				</tr>
				<tr>
					<td class="id-label">Semester</td>
					<td class="id-sep">:</td>
					<td class="id-val">${formatValue(item.periode.semester)}</td>
				</tr>
			</table>

			<div class="section-heading">A. Standar Kompetensi</div>
			<div class="standar-box">
				Standar Kompetensi: ${escHtml(item.program.standarKompetensi || '-')}
			</div>

			<div class="section-heading">B. Materi Pokok</div>
			<table class="data-table">
				<thead>
					<tr>
						<th style="width: 7%;">No</th>
						<th style="width: 24%;">${escHtml(item.program.labelKolomMateri || 'Materi Pokok')}</th>
						<th style="width: 47%;">Sub Materi</th>
						<th style="width: 10%;">Nilai</th>
						<th style="width: 12%;">Predikat</th>
					</tr>
				</thead>
				<tbody>
					${renderMateriRowsHTML(item.materi)}
				</tbody>
			</table>

			<div class="section-heading">C. Nilai Kompetensi</div>
			<table class="data-table nilai-table">
				<thead>
					<tr>
						<th style="width: 16%;">Rata-rata</th>
						<th style="width: 16%;">Predikat</th>
						<th>Deskripsi</th>
					</tr>
				</thead>
				<tbody>
					<tr>
						<td class="text-center font-bold">${item.nilaiKompetensi.nilai == null ? '-' : angka.format(item.nilaiKompetensi.nilai)}</td>
						<td class="text-center font-bold" style="font-size: 11pt;">${escHtml(item.nilaiKompetensi.predikat || '-')}</td>
						<td class="desc-cell">${escHtml(item.nilaiKompetensi.deskripsi || '-')}</td>
					</tr>
				</tbody>
			</table>

			<div class="legend-block">
				<div class="legend-title">Deskripsi Penilaian :</div>
				<div class="legend-row">
					<span>A= Sangat Baik</span>
					<span>B= Baik</span>
					<span>C= Cukup</span>
				</div>
			</div>

			<table class="ttd-table">
				<tr>
					<td class="ttd-col-left">
						<div class="ttd-date-spacer">&nbsp;</div>
						<div>${escHtml(custom.labelMengetahui)},</div>
						<div>${escHtml(kepalaJabatan)}</div>
						<div class="ttd-space">
							${item.kepalaSekolah.tandaTangan ? `<img class="ttd-img" ${imageSource(item.kepalaSekolah.tandaTangan)} alt="" />` : ''}
						</div>
						<div class="ttd-name">${escHtml(item.kepalaSekolah.nama || '____________________')}</div>
						${kepalaNiy ? `<div class="ttd-niy">${escHtml(kepalaNiy)}</div>` : ''}
					</td>
					<td class="ttd-col-right">
						<div>${escHtml(item.ttd.tempat)}, ${escHtml(item.ttd.tanggal)}</div>
						<div class="ttd-date-spacer">&nbsp;</div>
						<div>${escHtml(guruJabatan)}</div>
						<div class="ttd-space">
							${item.guru.tandaTangan ? `<img class="ttd-img" ${imageSource(item.guru.tandaTangan)} alt="" />` : ''}
						</div>
						<div class="ttd-name">${escHtml(item.guru.nama || '____________________')}</div>
						${guruNiy ? `<div class="ttd-niy">${escHtml(guruNiy)}</div>` : ''}
					</td>
				</tr>
			</table>
			${custom.catatan ? `<p class="custom-note">${escHtml(custom.catatan)}</p>` : ''}
		</div>

		<div class="pu-footer">
			${formatUpper(item.murid.nama)} - ${escHtml(item.murid.kelas)} | LEMBAR PENILAIAN ${formatUpper(item.program.nama)} ${formatUpper(item.sekolah.nama)}
		</div>
	</div>`;
}

export function renderRaporProgramUnggulanHTML(items: RaporProgramUnggulanPrintData[]): string {
	// A single print request has one school, watermark and print configuration.
	// Keep repeated base64 logos and signatures out of the HTML sent over CDP.
	const images = new Map<string, number>();
	const imageSource: ImageSource = (src) => {
		const existing = images.get(src);
		if (existing != null) return `data-print-copy="${existing}"`;
		const index = images.size;
		images.set(src, index);
		return `data-print-image="${index}" src="${escHtml(src)}"`;
	};
	const pages = items
		.map((item, idx) => renderSinglePageHTML(item, idx > 0, imageSource))
		.join('\n');

	return `<!doctype html>
<html lang="id">
<head>
<meta charset="utf-8" />
<title>Rapor Program Unggulan</title>
<style>
${sharedStyles()}

@page {
	size: A4 portrait;
	margin: 12mm 16mm 12mm 16mm;
}

body {
	font-family: Calibri, 'Segoe UI', Arial, Helvetica, sans-serif;
	font-size: 10pt;
	color: #111;
	line-height: 1.35;
}

html, body { height: auto; }
.pu-page tr { break-inside: avoid; }

.pu-page {
	position: relative;
	display: flex;
	flex-direction: column;
	justify-content: space-between;
	min-height: 268mm;
}

.pu-main {
	flex: 1 0 auto;
}

.pu-kop-image {
	display: block;
	width: 100%;
	height: auto;
	max-height: 50mm;
	object-fit: contain;
	margin: 0 auto 14px;
}

/* Kop surat bingkai hijau-oranye khas SMK Pratama Mulya */
.kop-wrap {
	position: relative;
	border-top: 3px solid #008a3b;
	border-bottom: 2px solid #008a3b;
	border-left: 5px solid #008a3b;
	border-right: 5px solid #008a3b;
	padding: 8px 14px;
	background: #fff;
	margin-bottom: 14px;
}

.kop-accent-top-right {
	position: absolute;
	top: -7px;
	right: -5px;
	width: 58px;
	height: 5px;
	background: #f27420;
}

.kop-accent-left-top {
	position: absolute;
	top: -3px;
	left: -10px;
	width: 5px;
	height: 46px;
	background: #f27420;
}

.kop-accent-left-bottom {
	position: absolute;
	bottom: -7px;
	left: -5px;
	width: 58px;
	height: 5px;
	background: #f27420;
}

.kop-inner {
	display: flex;
	align-items: center;
	gap: 10px;
}

.kop-logo-col,
.kop-logo-spacer {
	flex: 0 0 68px;
	width: 68px;
}

.kop-logo-col {
	display: flex;
	align-items: center;
	justify-content: center;
}

.pu-kop-logo {
	width: 68px;
	height: 68px;
	max-width: 68px;
	max-height: 68px;
	object-fit: contain;
	display: block;
}

.kop-text-col {
	flex: 1 1 auto;
	text-align: center;
}

.kop-yayasan {
	font-size: 12.5pt;
	font-weight: 800;
	letter-spacing: 0.4px;
	color: #111;
	line-height: 1.2;
}

.kop-sekolah {
	font-size: 15.5pt;
	font-weight: 900;
	letter-spacing: 0.4px;
	color: #008a3b;
	line-height: 1.18;
	margin-top: 1px;
}

.kop-meta {
	font-size: 8.5pt;
	color: #222;
	line-height: 1.3;
	margin-top: 2px;
}

.doc-title {
	text-align: center;
	font-size: 11pt;
	font-weight: 700;
	line-height: 1.4;
	margin: 12px 0 14px;
}

.identitas-table {
	width: auto;
	margin-bottom: 14px;
	font-size: 10pt;
}

.identitas-table td {
	padding: 1.5px 4px 1.5px 0;
	vertical-align: top;
}

.id-label {
	width: 145px;
}

.id-sep {
	width: 12px;
	text-align: center;
}

.id-val {
	font-weight: 400;
}

.section-heading {
	font-size: 10pt;
	font-weight: 700;
	margin: 10px 0 6px;
}

.standar-box {
	border: 1px solid #000;
	padding: 8px 10px;
	font-size: 10pt;
	margin-bottom: 12px;
}

.data-table {
	width: 100%;
	border-collapse: collapse;
	font-size: 9.5pt;
	margin-bottom: 12px;
}

.data-table th,
.data-table td {
	border: 1px solid #000;
	padding: 5px 7px;
	vertical-align: top;
}

.data-table th {
	text-align: center;
	font-weight: 700;
	background: #fff;
}

.col-no {
	vertical-align: top;
}

.col-materi {
	font-weight: 400;
}

.col-predikat {
	font-weight: 700;
	vertical-align: middle;
}

.sub-list {
	margin: 0;
	padding-left: 16px;
	line-height: 1.38;
}

.sub-list li {
	margin-bottom: 1px;
}

.nilai-table td {
	min-height: 44px;
	padding: 8px;
}

.desc-cell {
	line-height: 1.45;
	text-align: left;
}

.legend-block {
	font-size: 9.5pt;
	margin-top: 4px;
	margin-bottom: 14px;
}

.legend-title {
	font-weight: 700;
	margin-bottom: 2px;
}

.legend-row {
	display: flex;
	gap: 44px;
	font-weight: 700;
	font-style: italic;
}

.ttd-table {
	width: 100%;
	margin-top: 8px;
	font-size: 9.5pt;
	break-inside: avoid;
}

.ttd-table td {
	vertical-align: top;
	padding: 0;
}

.ttd-col-left {
	width: 58%;
	padding-right: 16px;
}

.ttd-col-right {
	width: 42%;
}

.ttd-date-spacer {
	line-height: 1.35;
}

.ttd-space {
	height: 64px;
	display: flex;
	align-items: center;
	justify-content: flex-start;
	margin: 4px 0;
}

.ttd-img {
	max-height: 62px;
	max-width: 170px;
	object-fit: contain;
	display: block;
}

.ttd-name {
	font-weight: 700;
	text-decoration: underline;
}

.ttd-niy {
	font-size: 9pt;
	margin-top: 1px;
}

.pu-footer {
	flex: 0 0 auto;
	border-top: 2px solid #000;
	padding-top: 5px;
	margin-top: 14px;
	text-align: center;
	font-size: 8.5pt;
	font-weight: 700;
	letter-spacing: 0.2px;
}

.muted {
	color: #666;
}
</style>
</head>
<body>
${pages}
</body>
</html>`;
}
