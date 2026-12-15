import { formatNiy } from '$lib/niy';
import { sharedStyles, escHtml, formatValue, formatUpper, customDoc, FALLBACK } from './shared';
import type {
	RiwayatMuridCetakData,
	MapelLintasSemesterRow
} from '$lib/server/cetak/riwayat-murid';
import { groupMapelForRapor, isSmkJenjang, terapkanKelompokConfig } from '$lib/rapor-kelompok';

export interface BukuIndukPrintData extends RiwayatMuridCetakData {
	custom?: Record<string, unknown>;
}

const formatScore = new Intl.NumberFormat('id-ID', {
	minimumFractionDigits: 0,
	maximumFractionDigits: 2
});

function formatNilai(val: number | null | undefined): string {
	if (val === null || val === undefined || !Number.isFinite(val)) return FALLBACK;
	return formatScore.format(val);
}

function statusMuridLabel(status: string | null | undefined): string {
	switch ((status ?? '').toLowerCase()) {
		case 'aktif':
			return 'Aktif';
		case 'lulus':
			return 'Lulus';
		case 'pindah':
			return 'Pindah';
		case 'keluar':
			return 'Keluar / Berhenti';
		default:
			return status ? status : 'Aktif';
	}
}

function formatAlamatFull(alamat: {
	jalan?: string | null;
	kelurahan?: string | null;
	desa?: string | null;
	kecamatan?: string | null;
	kabupaten?: string | null;
	provinsi?: string | null;
	kodePos?: string | null;
}): string {
	const parts = [
		alamat.jalan?.trim(),
		alamat.kelurahan?.trim() || alamat.desa?.trim(),
		alamat.kecamatan?.trim() ? `Kec. ${alamat.kecamatan.trim()}` : '',
		alamat.kabupaten?.trim(),
		alamat.provinsi?.trim(),
		alamat.kodePos?.trim()
	].filter(Boolean);
	return parts.length > 0 ? parts.join(', ') : '';
}

function rowPair(no: string, label: string, value: string, uppercase = false): string {
	const display = uppercase ? formatUpper(value) : formatValue(value);
	return `<tr>
		<td class="id-no">${no}</td>
		<td class="id-label">${escHtml(label)}</td>
		<td class="id-colon">:</td>
		<td class="id-val">${display}</td>
	</tr>`;
}

function rowSub(letter: string, label: string, value: string, uppercase = false): string {
	const display = uppercase ? formatUpper(value) : formatValue(value);
	return `<tr>
		<td class="id-no"></td>
		<td class="id-label sub">${escHtml(letter)}. ${escHtml(label)}</td>
		<td class="id-colon">:</td>
		<td class="id-val">${display}</td>
	</tr>`;
}

function rowHeading(no: string, label: string): string {
	return `<tr>
		<td class="id-no">${no}</td>
		<td class="id-label font-bold" colspan="3">${escHtml(label)}</td>
	</tr>`;
}

function renderKopSurat(data: BukuIndukPrintData, custom: ReturnType<typeof customDoc>): string {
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
	const alamatSekolah = custom.kopAlamat || formatAlamatFull(sekolah.alamat);
	const kontakParts = [
		sekolah.npsn ? `NPSN: ${sekolah.npsn}` : '',
		sekolah.website ? sekolah.website : '',
		sekolah.email ? `Email: ${sekolah.email}` : ''
	].filter(Boolean);

	return `<div class="kop-wrap">
		<div class="kop-logo left">
			${leftLogo ? `<img src="${leftLogo}" alt="" />` : ''}
		</div>
		<div class="kop-center">
			${lines.map((line) => `<div class="kop-instansi">${escHtml(line)}</div>`).join('')}
			<div class="kop-sekolah">${formatUpper(custom.kopNama || sekolah.nama)}</div>
			${alamatSekolah ? `<div class="kop-meta">${escHtml(alamatSekolah)}</div>` : ''}
			${kontakParts.length > 0 ? `<div class="kop-meta">${escHtml(kontakParts.join(' | '))}</div>` : ''}
		</div>
		<div class="kop-logo right">
			${rightLogo ? `<img src="${rightLogo}" alt="" />` : ''}
		</div>
	</div>`;
}

export function renderBukuIndukHTML(data: BukuIndukPrintData): string {
	const custom = customDoc(data);
	const {
		sekolah,
		murid,
		orangTua,
		wali,
		arsipLampiran,
		semesters,
		nilaiMapel,
		riwayatSemester,
		ttd
	} = data;
	const showBgLogo = (data.showBgLogo ?? true) && custom.tampilkanWatermark;
	const bgLogoSrc = showBgLogo ? sekolah.bgLogoSrc : null;
	const judul = custom.judul.trim() || 'BUKU INDUK PESERTA DIDIK';
	const subjudul = custom.subjudul.trim();
	const isSmk = isSmkJenjang(sekolah.jenjangVariant, sekolah.jenjangPendidikan);

	const groupedSections = terapkanKelompokConfig(
		groupMapelForRapor<MapelLintasSemesterRow>(nilaiMapel, {
			isSmk,
			includeBelumDipetakan: true
		}),
		data.kelompokRaporConfig
	);

	const semesterColsHtml = semesters
		.map(
			(s) =>
				`<th class="sem-col"><div>Sem ${s.nomor}</div><div class="sem-sub">${escHtml(s.shortLabel)}</div><div class="sem-sub">${escHtml(s.kelasNama)}</div></th>`
		)
		.join('');

	let nilaiTableBody = '';
	if (groupedSections.length === 0 || semesters.length === 0) {
		nilaiTableBody = `<tr><td colspan="${Math.max(4, semesters.length + 3)}" class="text-center empty-cell">Belum ada data nilai lintas semester.</td></tr>`;
	} else {
		for (const section of groupedSections) {
			nilaiTableBody += `<tr class="group-row"><td colspan="${semesters.length + 3}">${escHtml(section.letter)}. ${escHtml(section.label)}</td></tr>`;
			for (const entry of section.items) {
				const row = entry.item;
				const semCells = semesters
					.map(
						(s) => `<td class="text-center">${formatNilai(row.nilaiPerSemester[s.semesterId])}</td>`
					)
					.join('');
				nilaiTableBody += `<tr${entry.isSubItem ? ' class="sub-item-row"' : ''}>
					<td class="text-center">${escHtml(entry.nomor)}</td>
					<td class="${entry.isSubItem ? 'sub-mapel' : ''}">${escHtml(row.mataPelajaran)}</td>
					${semCells}
					<td class="text-center font-bold">${formatNilai(row.rataRata)}</td>
				</tr>`;
			}
		}

		const avgCells = semesters
			.map(
				(s) =>
					`<td class="text-center font-bold">${formatNilai(data.rataRataSemester[s.semesterId])}</td>`
			)
			.join('');
		nilaiTableBody += `<tr class="summary-row">
			<td colspan="2" class="text-right font-bold">Rata-rata Nilai per Semester</td>
			${avgCells}
			<td class="text-center font-bold">${formatNilai(data.rataRataKeseluruhan)}</td>
		</tr>`;
	}

	const riwayatRowsHtml =
		riwayatSemester.length === 0
			? `<tr><td colspan="6" class="text-center empty-cell">Belum ada riwayat semester tercatat.</td></tr>`
			: riwayatSemester
					.map((r) => {
						const ekskulText =
							r.ekstrakurikuler.length > 0 ? r.ekstrakurikuler.join('; ') : FALLBACK;
						const pklText = r.pkl
							? `${r.pkl.tempat}${r.pkl.rataNilai ? ` (${r.pkl.rataNilai})` : ''}`
							: FALLBACK;
						const ketParts = [r.keputusanLabel, r.catatanWali].filter(Boolean);
						const ketText = ketParts.length > 0 ? ketParts.join(' - ') : FALLBACK;
						return `<tr>
							<td>${escHtml(r.semesterLabel)}</td>
							<td class="text-center">${escHtml(r.kelasNama)}</td>
							<td class="text-center">${r.sakit}/${r.izin}/${r.alfa}</td>
							<td>${escHtml(ekskulText)}</td>
							<td>${escHtml(pklText)}</td>
							<td>${escHtml(ketText)}</td>
						</tr>`;
					})
					.join('');

	const badgeArsip = (ok: boolean) =>
		ok ? '<span class="arsip-ok">Tersedia</span>' : '<span class="arsip-none">Belum Ada</span>';

	const kepalaTitle =
		sekolah.statusKepalaSekolah === 'plt'
			? 'Plt. Kepala Sekolah,'
			: sekolah.statusKepalaSekolah === 'plh'
				? 'Plh. Kepala Sekolah,'
				: 'Kepala Sekolah,';

	return `<!DOCTYPE html>
<html lang="id">
<head>
<meta charset="utf-8">
<style>
${sharedStyles()}

@page {
	size: A4 portrait;
	margin: 14mm 15mm;
}

body {
	font-size: 9.5pt;
	line-height: 1.35;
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
	width: 18mm;
	height: 18mm;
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
	font-size: 10pt;
	font-weight: bold;
	line-height: 1.25;
}

.kop-sekolah {
	font-size: 13pt;
	font-weight: bold;
	line-height: 1.25;
	margin: 1px 0;
}

.kop-meta {
	font-size: 8pt;
	line-height: 1.25;
}

.doc-title {
	text-align: center;
	font-size: 12.5pt;
	font-weight: bold;
	letter-spacing: 0.4px;
	margin-top: 6px;
}

.doc-subtitle {
	text-align: center;
	font-size: 9.5pt;
	margin-top: 2px;
}

.top-identity {
	display: flex;
	justify-content: space-between;
	align-items: flex-start;
	gap: 14px;
	margin-top: 8px;
}

.top-identity-main {
	flex: 1;
}

.photo-box {
	width: 28mm;
	height: 38mm;
	border: 1.2px solid #000;
	display: flex;
	align-items: center;
	justify-content: center;
	text-align: center;
	font-size: 7.5pt;
	flex-shrink: 0;
	margin-top: 4px;
}

.photo-box img {
	width: 100%;
	height: 100%;
	object-fit: cover;
	display: block;
}

.section-head {
	font-size: 10pt;
	font-weight: bold;
	margin-top: 9px;
	margin-bottom: 3px;
	padding-bottom: 2px;
	border-bottom: 1px solid #333;
}

.id-table {
	width: 100%;
}

.id-table td {
	padding: 1.5px 3px;
	vertical-align: top;
	font-size: 9pt;
}

.id-no {
	width: 20px;
}

.id-label {
	width: 175px;
}

.id-label.sub {
	padding-left: 14px;
}

.id-colon {
	width: 12px;
	text-align: center;
}

.id-val {
	word-break: break-word;
}

.arsip-grid {
	width: 100%;
	border-collapse: collapse;
	margin-top: 4px;
	font-size: 8.5pt;
}

.arsip-grid th, .arsip-grid td {
	border: 1px solid #000;
	padding: 3px 6px;
}

.arsip-grid th {
	background: #f3f4f6;
	font-weight: bold;
	text-align: left;
}

.arsip-ok {
	font-weight: bold;
}

.arsip-none {
	color: #555;
}

.mini-header {
	display: flex;
	justify-content: space-between;
	border-bottom: 1.5px solid #000;
	padding-bottom: 4px;
	margin-bottom: 6px;
	font-size: 9pt;
}

.nilai-table, .riwayat-table {
	width: 100%;
	border-collapse: collapse;
	margin-top: 4px;
	font-size: 8.2pt;
}

.nilai-table th, .nilai-table td,
.riwayat-table th, .riwayat-table td {
	border: 1px solid #000;
	padding: 3px 5px;
	vertical-align: middle;
}

.nilai-table th, .riwayat-table th {
	background: #f1f5f9;
	font-weight: bold;
	text-align: center;
}

.sem-col {
	min-width: 46px;
}

.sem-sub {
	font-size: 7pt;
	font-weight: normal;
}

.group-row td {
	background: #f8fafc;
	font-weight: bold;
	font-size: 8.3pt;
}

.sub-mapel {
	padding-left: 14px !important;
}

.summary-row td {
	background: #f1f5f9;
}

.empty-cell {
	padding: 10px !important;
	color: #555;
	font-style: italic;
}

.catatan-box {
	margin-top: 8px;
	border: 1px solid #444;
	padding: 5px 8px;
	font-size: 8.5pt;
}

.footer-ttd {
	display: flex;
	justify-content: flex-end;
	margin-top: 16px;
	page-break-inside: avoid;
}

.ttd-box {
	width: 220px;
	text-align: left;
	font-size: 9pt;
}

.ttd-sign {
	height: 48pt;
	display: flex;
	align-items: center;
	justify-content: flex-start;
}

.ttd-img {
	max-height: 46pt;
	max-width: 140pt;
	object-fit: contain;
}
</style>
</head>
<body>
${bgLogoSrc ? `<img class="watermark" src="${bgLogoSrc}" alt="" />` : ''}

${renderKopSurat(data, custom)}

<div class="doc-title">${escHtml(judul)}</div>
${subjudul ? `<div class="doc-subtitle">${escHtml(subjudul)}</div>` : `<div class="doc-subtitle">NIS / NISN: ${formatValue(murid.nis)} / ${formatValue(murid.nisn)}</div>`}

<div class="top-identity">
	<div class="top-identity-main">
		<div class="section-head">A. KETERANGAN PESERTA DIDIK</div>
		<table class="id-table">
			<tbody>
				${rowPair('1.', 'Nama Lengkap', murid.nama, true)}
				${rowPair('2.', 'NIS / NISN', `${formatValue(murid.nis)} / ${formatValue(murid.nisn)}`)}
				${rowPair('3.', 'NIK', murid.nik)}
				${rowPair('4.', 'Tempat, Tanggal Lahir', `${formatValue(murid.tempatLahir)}, ${formatValue(murid.tanggalLahir)}`)}
				${rowPair('5.', 'Jenis Kelamin', murid.jenisKelamin)}
				${rowPair('6.', 'Agama', murid.agama)}
				${rowPair('7.', 'Anak Ke', murid.anakKe)}
				${rowPair('8.', 'Pendidikan Sebelumnya', murid.pendidikanSebelumnya)}
				${rowPair('9.', 'Tanggal Masuk Sekolah', murid.tanggalMasuk)}
				${rowPair('10.', 'Kelas / Fase Aktif', `${formatValue(murid.kelasNama)} (Fase ${formatValue(murid.fase)})${murid.jurusanNama ? ` - ${murid.jurusanNama}` : ''}`)}
				${rowPair('11.', 'Status Peserta Didik', statusMuridLabel(murid.status))}
				${murid.tanggalLulus ? rowPair('12.', 'Tanggal Lulus', murid.tanggalLulus) : ''}
				${murid.tanggalKeluar ? rowPair('12.', 'Tanggal Keluar / Pindah', murid.tanggalKeluar) : ''}
				${murid.alasanKeluar ? rowPair('13.', 'Alasan Keluar / Pindah', murid.alasanKeluar) : ''}
				${rowPair('14.', 'Alamat Peserta Didik', formatAlamatFull(murid.alamat))}
			</tbody>
		</table>
	</div>
	${custom.tampilkanFoto ? `<div class="photo-box">${murid.foto ? `<img src="${murid.foto}" alt="Foto Peserta Didik" />` : 'PAS FOTO<br/>3 x 4'}</div>` : ''}
</div>

<div class="section-head">B. KETERANGAN ORANG TUA KANDUNG</div>
<table class="id-table">
	<tbody>
		${rowHeading('1.', 'Ayah Kandung')}
		${rowSub('a', 'Nama Ayah', orangTua.ayah.nama, true)}
		${rowSub('b', 'Pekerjaan', orangTua.ayah.pekerjaan)}
		${rowSub('c', 'No. Telepon / Kontak', orangTua.ayah.kontak)}
		${rowSub('d', 'Alamat', orangTua.ayah.alamat)}
		${rowHeading('2.', 'Ibu Kandung')}
		${rowSub('a', 'Nama Ibu', orangTua.ibu.nama, true)}
		${rowSub('b', 'Pekerjaan', orangTua.ibu.pekerjaan)}
		${rowSub('c', 'No. Telepon / Kontak', orangTua.ibu.kontak)}
		${rowSub('d', 'Alamat', orangTua.ibu.alamat)}
	</tbody>
</table>

<div class="section-head">C. KETERANGAN WALI PESERTA DIDIK</div>
<table class="id-table">
	<tbody>
		${rowPair('1.', 'Nama Wali', wali.nama, true)}
		${rowPair('2.', 'Pekerjaan Wali', wali.pekerjaan)}
		${rowPair('3.', 'No. Telepon / Kontak', wali.kontak)}
		${rowPair('4.', 'Alamat Wali', wali.alamat)}
	</tbody>
</table>

<div class="section-head">D. KELENGKAPAN ARSIP DOKUMEN</div>
<table class="arsip-grid">
	<thead>
		<tr>
			<th>Kartu Keluarga (KK)</th>
			<th>Akta Kelahiran</th>
			<th>Ijazah Sebelumnya</th>
			<th>Ijazah Sekolah</th>
		</tr>
	</thead>
	<tbody>
		<tr>
			<td class="text-center">${badgeArsip(arsipLampiran.kk)}</td>
			<td class="text-center">${badgeArsip(arsipLampiran.akta)}</td>
			<td class="text-center">${badgeArsip(arsipLampiran.ijazahTerakhir)}</td>
			<td class="text-center">${badgeArsip(arsipLampiran.ijazahSekolah)}</td>
		</tr>
	</tbody>
</table>

<div class="page-break"></div>

<div class="mini-header">
	<div><strong>Nama:</strong> ${formatUpper(murid.nama)} &nbsp;|&nbsp; <strong>NIS / NISN:</strong> ${formatValue(murid.nis)} / ${formatValue(murid.nisn)}</div>
	<div><strong>${formatUpper(sekolah.nama)}</strong></div>
</div>

<div class="section-head" style="margin-top: 2px;">E. REKAPITULASI NILAI INTRAKURIKULER LINTAS SEMESTER</div>
<table class="nilai-table">
	<thead>
		<tr>
			<th style="width: 28px;">No</th>
			<th>Mata Pelajaran</th>
			${semesterColsHtml}
			<th style="width: 58px;">Rata-rata</th>
		</tr>
	</thead>
	<tbody>
		${nilaiTableBody}
	</tbody>
</table>

<div class="section-head">F. RIWAYAT KEHADIRAN, EKSTRAKURIKULER, PKL, DAN KEPUTUSAN</div>
<table class="riwayat-table">
	<thead>
		<tr>
			<th style="width: 115px;">Semester</th>
			<th style="width: 68px;">Kelas</th>
			<th style="width: 56px;">S / I / A</th>
			<th>Ekstrakurikuler</th>
			<th>PKL</th>
			<th>Catatan &amp; Keputusan</th>
		</tr>
	</thead>
	<tbody>
		${riwayatRowsHtml}
	</tbody>
</table>

${custom.catatan ? `<div class="catatan-box"><strong>Catatan:</strong> ${escHtml(custom.catatan)}</div>` : ''}

<div class="footer-ttd">
	<div class="ttd-box">
		<div>${formatValue(ttd.tempat)}, ${formatValue(ttd.tanggal)}</div>
		<div>${escHtml(kepalaTitle)}</div>
		<div class="ttd-sign">
			${ttd.tandaTangan ? `<img class="ttd-img" src="${escHtml(ttd.tandaTangan)}" alt="" />` : ''}
		</div>
		<div class="font-bold" style="text-decoration: underline;">${formatValue(ttd.kepalaSekolah)}</div>
		<div>${escHtml(formatNiy(ttd.nip))}</div>
	</div>
</div>

</body>
</html>`;
}
