import { formatNiy } from '$lib/niy';
import { sharedStyles, escHtml, formatUpper, customDoc } from './shared';

export interface DaftarHadirMuridRow {
	no: number;
	nisn: string;
	nis: string;
	nama: string;
	namaOrangTua: string;
}

export interface DaftarHadirKelasSheet {
	kelasId: number;
	kelasNama: string;
	jurusanNama: string | null;
	semesterNama: string;
	tahunAjaranNama: string;
	waliKelas: {
		nama: string | null;
		nip: string | null;
		tandaTangan: string | null;
	};
	murid: DaftarHadirMuridRow[];
}

export interface DaftarHadirRaporPrintData {
	sekolah: {
		nama: string;
		npsn?: string | null;
		alamatRingkas: string;
		website?: string | null;
		email?: string | null;
		tempat: string;
		logoSrc?: string | null;
		logoDinasUrl?: string | null;
		bgLogoSrc?: string | null;
		kopLines: string[];
		statusKepalaSekolah?: string | null;
		kepalaSekolah: {
			nama: string | null;
			nip: string | null;
			tandaTangan: string | null;
		};
	};
	periode: 'ras' | 'rts';
	hariTanggal: string;
	tanggalTtd: string;
	isiNamaOrangTua: boolean;
	showBgLogo?: boolean;
	sheets: DaftarHadirKelasSheet[];
	custom?: Record<string, unknown>;
}

function renderKopSurat(
	data: DaftarHadirRaporPrintData,
	custom: ReturnType<typeof customDoc>
): string {
	const { sekolah } = data;
	const lines =
		custom.kopBaris.length > 0
			? custom.kopBaris
			: custom.tampilkanNamaPemda
				? sekolah.kopLines
				: [];
	const showLogoPemda = custom.tampilkanLogoPemda && Boolean(sekolah.logoDinasUrl);
	const leftLogo = showLogoPemda
		? sekolah.logoDinasUrl
		: custom.tampilkanLogo
			? sekolah.logoSrc
			: null;
	const rightLogo = showLogoPemda && custom.tampilkanLogo ? sekolah.logoSrc : null;
	const alamat = custom.kopAlamat || sekolah.alamatRingkas;
	const kontakParts = [
		sekolah.npsn ? `NPSN: ${sekolah.npsn}` : '',
		sekolah.website || '',
		sekolah.email ? `Email: ${sekolah.email}` : ''
	].filter(Boolean);

	return `<div class="kop-wrap">
		<div class="kop-logo left">
			${leftLogo ? `<img src="${leftLogo}" alt="" />` : ''}
		</div>
		<div class="kop-center">
			${lines.map((line) => `<div class="kop-instansi">${escHtml(line)}</div>`).join('')}
			<div class="kop-sekolah">${formatUpper(custom.kopNama || sekolah.nama)}</div>
			${alamat ? `<div class="kop-meta">${escHtml(alamat)}</div>` : ''}
			${kontakParts.length > 0 ? `<div class="kop-meta">${escHtml(kontakParts.join(' | '))}</div>` : ''}
		</div>
		<div class="kop-logo right">
			${rightLogo ? `<img src="${rightLogo}" alt="" />` : ''}
		</div>
	</div>`;
}

function resolveKepalaTitle(status: string | null | undefined): string {
	const norm = (status ?? '').trim().toLowerCase();
	if (norm === 'plt') return 'Plt. Kepala Sekolah,';
	if (norm === 'plh') return 'Plh. Kepala Sekolah,';
	return 'Kepala Sekolah,';
}

function renderSheet(
	data: DaftarHadirRaporPrintData,
	sheet: DaftarHadirKelasSheet,
	custom: ReturnType<typeof customDoc>,
	isFirst: boolean
): string {
	const { sekolah } = data;
	const judul = custom.judul.trim() || 'DAFTAR HADIR PENGAMBILAN RAPOR';
	const periodeText = data.periode === 'rts' ? 'RAPOR TENGAH SEMESTER' : 'RAPOR AKHIR SEMESTER';
	const namaSemester = sheet.semesterNama.replace(/^semester\s+/i, '').toUpperCase();
	const subjudul =
		custom.subjudul.trim() ||
		`${periodeText}${namaSemester ? ' ' + namaSemester : ''} TAHUN PELAJARAN ${sheet.tahunAjaranNama}`;

	const tableRows =
		sheet.murid.length === 0
			? `<tr><td colspan="7" class="text-center empty-cell">Belum ada peserta didik aktif pada kelas ini.</td></tr>`
			: sheet.murid
					.map((row) => {
						const ortuText =
							data.isiNamaOrangTua && row.namaOrangTua ? escHtml(row.namaOrangTua) : '';
						return `<tr>
							<td class="text-center">${row.no}</td>
							<td class="text-center">${escHtml(row.nisn || '')}</td>
							<td class="text-center">${escHtml(row.nis || '')}</td>
							<td class="nama-col">${formatUpper(row.nama)}</td>
							<td class="text-center">${escHtml(sheet.kelasNama)}</td>
							<td>${ortuText}</td>
							<td class="ttd-col">
								<div class="ttd-guide"><span>${row.no}.</span><span class="ttd-line"></span></div>
							</td>
						</tr>`;
					})
					.join('');

	const tempatTanggal = sekolah.tempat
		? `${sekolah.tempat}, ${data.tanggalTtd || '........................'}`
		: data.tanggalTtd || '........................';
	const kepalaTitle = resolveKepalaTitle(sekolah.statusKepalaSekolah);
	const nomorKepala = formatNiy(sekolah.kepalaSekolah.nip);
	const nomorWali = formatNiy(sheet.waliKelas.nip);

	return `<section class="sheet-section${isFirst ? '' : ' page-break'}">
		${renderKopSurat(data, custom)}

		<div class="doc-title-wrap">
			<h1 class="doc-title">${escHtml(judul)}</h1>
			${subjudul ? `<p class="doc-subtitle">${escHtml(subjudul)}</p>` : ''}
		</div>

		<div class="meta-grid">
			<table class="meta-table">
				<tr>
					<td class="meta-label">Kelas</td>
					<td class="meta-sep">:</td>
					<td class="meta-val font-bold">${escHtml(sheet.kelasNama)}</td>
				</tr>
				${
					sheet.jurusanNama
						? `<tr>
							<td class="meta-label">Kompetensi Keahlian</td>
							<td class="meta-sep">:</td>
							<td class="meta-val">${escHtml(sheet.jurusanNama)}</td>
						</tr>`
						: ''
				}
				<tr>
					<td class="meta-label">Wali Kelas</td>
					<td class="meta-sep">:</td>
					<td class="meta-val">${escHtml(sheet.waliKelas.nama || '-')}</td>
				</tr>
			</table>
			<table class="meta-table">
				<tr>
					<td class="meta-label">Hari / Tanggal</td>
					<td class="meta-sep">:</td>
					<td class="meta-val">${escHtml(data.hariTanggal || '........................................')}</td>
				</tr>
				<tr>
					<td class="meta-label">Tahun Pelajaran</td>
					<td class="meta-sep">:</td>
					<td class="meta-val">${escHtml(sheet.tahunAjaranNama)}</td>
				</tr>
				<tr>
					<td class="meta-label">Jumlah Peserta Didik</td>
					<td class="meta-sep">:</td>
					<td class="meta-val">${sheet.murid.length} siswa</td>
				</tr>
			</table>
		</div>

		<table class="data-table">
			<thead>
				<tr>
					<th style="width: 28px;">No</th>
					<th style="width: 74px;">NISN</th>
					<th style="width: 64px;">NIS</th>
					<th>Nama</th>
					<th style="width: 64px;">Kelas</th>
					<th style="width: 125px;">Nama Orang Tua / Wali</th>
					<th style="width: 132px;">Tanda Tangan</th>
				</tr>
			</thead>
			<tbody>
				${tableRows}
			</tbody>
		</table>

		<div class="footer-wrap">
				<div class="ttd-box">
					<p>${escHtml(custom.labelMengetahui)},</p>
					<p>${escHtml(kepalaTitle)}</p>
					<div class="ttd-sign">
						${sekolah.kepalaSekolah.tandaTangan ? `<img src="${escHtml(sekolah.kepalaSekolah.tandaTangan)}" alt="" />` : ''}
					</div>
					<p class="ttd-name">${escHtml(sekolah.kepalaSekolah.nama || '.................................')}</p>
					${nomorKepala ? `<p class="ttd-nip">${escHtml(nomorKepala)}</p>` : ''}
				</div>
				<div class="ttd-box">
					<p>${escHtml(tempatTanggal)}</p>
					<p>Wali Kelas ${escHtml(sheet.kelasNama)},</p>
					<div class="ttd-sign">
						${sheet.waliKelas.tandaTangan ? `<img src="${escHtml(sheet.waliKelas.tandaTangan)}" alt="" />` : ''}
					</div>
					<p class="ttd-name">${escHtml(sheet.waliKelas.nama || '.................................')}</p>
					${nomorWali ? `<p class="ttd-nip">${escHtml(nomorWali)}</p>` : ''}
				</div>
		</div>
		${custom.catatan ? `<p class="custom-note">${escHtml(custom.catatan)}</p>` : ''}
	</section>`;
}

export function renderDaftarHadirRaporHTML(data: DaftarHadirRaporPrintData): string {
	const custom = customDoc(data);
	const showBgLogo = (data.showBgLogo ?? true) && custom.tampilkanWatermark;
	const bgLogoSrc = showBgLogo ? data.sekolah.bgLogoSrc : null;

	const sheetsHtml = data.sheets
		.map((sheet, index) => renderSheet(data, sheet, custom, index === 0))
		.join('');

	return `<!DOCTYPE html>
<html lang="id">
<head>
<meta charset="utf-8">
<style>
${sharedStyles()}

@page {
	size: A4 portrait;
	margin: 12mm 14mm;
}

body {
	font-size: 9pt;
	line-height: 1.3;
}

.kop-wrap {
	display: flex;
	align-items: center;
	justify-content: space-between;
	gap: 10px;
	padding-bottom: 6px;
	border-bottom: 2.5px solid #000;
	position: relative;
	margin-bottom: 10px;
}

.kop-wrap::after {
	content: '';
	position: absolute;
	left: 0;
	right: 0;
	bottom: -4px;
	border-bottom: 0.75px solid #000;
}

.kop-logo {
	width: 17mm;
	height: 17mm;
	display: flex;
	align-items: center;
	justify-content: center;
	flex-shrink: 0;
}

.kop-logo img {
	max-width: 100%;
	max-height: 100%;
	object-fit: contain;
}

.kop-center {
	flex: 1;
	text-align: center;
}

.kop-instansi {
	font-size: 9.5pt;
	font-weight: bold;
	line-height: 1.25;
}

.kop-sekolah {
	font-size: 12pt;
	font-weight: bold;
	letter-spacing: 0.3px;
	margin-top: 1px;
}

.kop-meta {
	font-size: 8pt;
	color: #111;
	margin-top: 1px;
}

.doc-title-wrap {
	text-align: center;
	margin: 8px 0 10px;
}

.doc-title {
	font-size: 11.5pt;
	font-weight: bold;
	letter-spacing: 0.4px;
}

.doc-subtitle {
	font-size: 9pt;
	font-weight: bold;
	margin-top: 2px;
}

.meta-grid {
	display: flex;
	justify-content: space-between;
	gap: 16px;
	margin-bottom: 8px;
}

.meta-table {
	width: 49%;
	border-collapse: collapse;
}

.meta-table td {
	padding: 1.5px 2px;
	vertical-align: top;
	font-size: 8.5pt;
}

.meta-label {
	width: 112px;
	white-space: nowrap;
}

.meta-sep {
	width: 10px;
	text-align: center;
}

.meta-val {
	word-break: break-word;
}

.data-table {
	width: 100%;
	border-collapse: collapse;
	font-size: 8.5pt;
}

.data-table thead {
	display: table-header-group;
}

.data-table th,
.data-table td {
	border: 1px solid #000;
	padding: 5px 5px;
	vertical-align: middle;
}

.data-table th {
	background-color: #f1f5f9;
	font-weight: bold;
	text-align: center;
	font-size: 8.5pt;
}

.data-table tbody tr {
	break-inside: avoid;
}

.nama-col {
	word-break: break-word;
}

.data-table td.ttd-col {
	height: 12mm;
	vertical-align: bottom;
	font-size: 8pt;
	white-space: nowrap;
}

.ttd-guide {
	display: flex;
	align-items: end;
	gap: 1.25mm;
	margin: 0 1mm 2mm;
}

.ttd-line {
	flex: 1;
	border-bottom: 0.6pt dotted #222;
	margin-bottom: 0.2em;
}

.empty-cell {
	padding: 16px;
	color: #555;
	font-style: italic;
}

.footer-wrap {
	display: flex;
	justify-content: space-between;
	gap: 16px;
	margin-top: 14px;
	break-inside: avoid;
	font-size: 9pt;
}

.ttd-box {
	width: 38%;
	text-align: left;
}

.ttd-sign {
	height: 48px;
	display: flex;
	align-items: center;
	justify-content: flex-start;
	margin: 2px 0;
}


.ttd-sign img {
	max-height: 46px;
	max-width: 160px;
	object-fit: contain;
}

.ttd-name {
	font-weight: bold;
	text-decoration: underline;
}

.ttd-nip {
	font-size: 8.5pt;
	margin-top: 1px;
}
</style>
</head>
<body>
	${bgLogoSrc ? `<img class="watermark" src="${bgLogoSrc}" alt="" />` : ''}
	${sheetsHtml}
</body>
</html>`;
}
