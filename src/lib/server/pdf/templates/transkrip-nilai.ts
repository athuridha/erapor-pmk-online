import { formatNiy } from '$lib/niy';
import { sharedStyles, escHtml, formatValue, formatUpper, customDoc, FALLBACK } from './shared';
import type {
	RiwayatMuridCetakData,
	MapelLintasSemesterRow
} from '$lib/server/cetak/riwayat-murid';
import { groupMapelForRapor, isSmkJenjang, terapkanKelompokConfig } from '$lib/rapor-kelompok';

export interface TranskripNilaiPrintData extends RiwayatMuridCetakData {
	mode: 'ringkas' | 'rinci';
	nomorTranskrip?: string;
	tanggalTranskrip?: string;
	custom?: Record<string, unknown>;
}

const formatScore2 = new Intl.NumberFormat('id-ID', {
	minimumFractionDigits: 2,
	maximumFractionDigits: 2
});

const formatScoreShort = new Intl.NumberFormat('id-ID', {
	minimumFractionDigits: 0,
	maximumFractionDigits: 2
});

function formatNilaiAkhir(val: number | null | undefined): string {
	if (val === null || val === undefined || !Number.isFinite(val)) return FALLBACK;
	return formatScore2.format(val);
}

function formatNilaiSem(val: number | null | undefined): string {
	if (val === null || val === undefined || !Number.isFinite(val)) return FALLBACK;
	return formatScoreShort.format(val);
}

function formatAlamatRingkas(alamat: {
	jalan?: string | null;
	desa?: string | null;
	kecamatan?: string | null;
	kabupaten?: string | null;
	provinsi?: string | null;
	kodePos?: string | null;
}): string {
	const parts = [
		alamat.jalan?.trim(),
		alamat.desa?.trim(),
		alamat.kecamatan?.trim() ? `Kec. ${alamat.kecamatan.trim()}` : '',
		alamat.kabupaten?.trim(),
		alamat.provinsi?.trim(),
		alamat.kodePos?.trim()
	].filter(Boolean);
	return parts.join(', ');
}

function statusLabel(status: string | null | undefined): string {
	switch ((status ?? '').toLowerCase()) {
		case 'lulus':
			return 'Lulus';
		case 'pindah':
			return 'Pindah';
		case 'keluar':
			return 'Keluar';
		default:
			return 'Aktif';
	}
}

function renderKopSurat(
	data: TranskripNilaiPrintData,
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
	const alamatSekolah = custom.kopAlamat || formatAlamatRingkas(sekolah.alamat);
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

export function renderTranskripNilaiHTML(data: TranskripNilaiPrintData): string {
	const custom = customDoc(data);
	const { sekolah, murid, semesters, nilaiMapel, ttd } = data;
	const showBgLogo = (data.showBgLogo ?? true) && custom.tampilkanWatermark;
	const bgLogoSrc = showBgLogo ? sekolah.bgLogoSrc : null;
	const isRinci = data.mode === 'rinci' && semesters.length > 0;
	const judul = custom.judul.trim() || 'TRANSKRIP NILAI';
	const nomor = data.nomorTranskrip?.trim() || '';
	const subjudul = custom.subjudul.trim() || (nomor ? `Nomor: ${nomor}` : '');
	const tanggalCetak = data.tanggalTranskrip?.trim() || ttd.tanggal;
	const isSmk = isSmkJenjang(sekolah.jenjangVariant, sekolah.jenjangPendidikan);

	const groupedSections = terapkanKelompokConfig(
		groupMapelForRapor<MapelLintasSemesterRow>(nilaiMapel, {
			isSmk,
			includeBelumDipetakan: true
		}),
		data.kelompokRaporConfig
	);

	const semHeaders = isRinci
		? semesters
				.map(
					(s) =>
						`<th class="sem-col"><div>Sem ${s.nomor}</div><div class="sem-sub">${escHtml(s.shortLabel)}</div></th>`
				)
				.join('')
		: '';

	const totalCols = isRinci ? semesters.length + 3 : 3;

	let tableRows = '';
	if (groupedSections.length === 0) {
		tableRows = `<tr><td colspan="${totalCols}" class="text-center empty-cell">Belum ada data nilai untuk transkrip.</td></tr>`;
	} else {
		for (const section of groupedSections) {
			tableRows += `<tr class="group-row"><td colspan="${totalCols}">${escHtml(section.letter)}. ${escHtml(section.label)}</td></tr>`;
			for (const entry of section.items) {
				const row = entry.item;
				const semCells = isRinci
					? semesters
							.map(
								(s) =>
									`<td class="text-center">${formatNilaiSem(row.nilaiPerSemester[s.semesterId])}</td>`
							)
							.join('')
					: '';
				tableRows += `<tr${entry.isSubItem ? ' class="sub-item-row"' : ''}>
					<td class="text-center">${escHtml(entry.nomor)}</td>
					<td class="${entry.isSubItem ? 'sub-mapel' : ''}">${escHtml(row.mataPelajaran)}</td>
					${semCells}
					<td class="text-center font-bold">${formatNilaiAkhir(row.rataRata)}</td>
				</tr>`;
			}
		}

		const avgSemCells = isRinci
			? semesters
					.map(
						(s) =>
							`<td class="text-center font-bold">${formatNilaiSem(data.rataRataSemester[s.semesterId])}</td>`
					)
					.join('')
			: '';

		tableRows += `<tr class="summary-row">
			<td colspan="2" class="text-right font-bold">Rata-rata Keseluruhan</td>
			${avgSemCells}
			<td class="text-center font-bold">${formatNilaiAkhir(data.rataRataKeseluruhan)}</td>
		</tr>`;
	}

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
	margin: 14mm 16mm;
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
	font-size: 13pt;
	font-weight: bold;
	letter-spacing: 0.5px;
	margin-top: 8px;
}

.doc-subtitle {
	text-align: center;
	font-size: 9.5pt;
	margin-top: 2px;
	margin-bottom: 8px;
}

.meta-grid {
	display: grid;
	grid-template-columns: 1fr 1fr;
	gap: 14px;
	margin-top: 6px;
	margin-bottom: 10px;
	font-size: 9pt;
}

.meta-table {
	width: 100%;
}

.meta-table td {
	padding: 1.5px 2px;
	vertical-align: top;
}

.meta-label {
	width: 118px;
}

.meta-colon {
	width: 10px;
	text-align: center;
}

.nilai-table {
	width: 100%;
	border-collapse: collapse;
	font-size: 8.6pt;
}

.nilai-table th, .nilai-table td {
	border: 1px solid #000;
	padding: 3.5px 6px;
	vertical-align: middle;
}

.nilai-table th {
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
}

.sub-mapel {
	padding-left: 16px !important;
}

.summary-row td {
	background: #f1f5f9;
}

.empty-cell {
	padding: 12px !important;
	color: #555;
	font-style: italic;
}

.catatan-box {
	margin-top: 8px;
	border: 1px solid #444;
	padding: 5px 8px;
	font-size: 8.5pt;
}

.footer {
	display: flex;
	justify-content: flex-end;
	align-items: flex-end;
	gap: 24px;
	margin-top: 20px;
	page-break-inside: avoid;
}

.photo-box {
	width: 30mm;
	height: 40mm;
	border: 1.2px solid #000;
	display: flex;
	align-items: center;
	justify-content: center;
	text-align: center;
	font-size: 7.5pt;
	flex-shrink: 0;
}

.photo-box img {
	width: 100%;
	height: 100%;
	object-fit: cover;
	display: block;
}

.ttd-box {
	width: 220px;
	text-align: left;
	font-size: 9pt;
}

.ttd-sign {
	height: 50pt;
	display: flex;
	align-items: center;
	justify-content: flex-start;
}

.ttd-img {
	max-height: 48pt;
	max-width: 145pt;
	object-fit: contain;
}
</style>
</head>
<body>
${bgLogoSrc ? `<img class="watermark" src="${bgLogoSrc}" alt="" />` : ''}

${renderKopSurat(data, custom)}

<div class="doc-title">${escHtml(judul)}</div>
${subjudul ? `<div class="doc-subtitle">${escHtml(subjudul)}</div>` : '<div class="doc-subtitle"></div>'}

<div class="meta-grid">
	<table class="meta-table">
		<tbody>
			<tr>
				<td class="meta-label">Nama Peserta Didik</td>
				<td class="meta-colon">:</td>
				<td class="font-bold">${formatUpper(murid.nama)}</td>
			</tr>
			<tr>
				<td class="meta-label">NIS / NISN</td>
				<td class="meta-colon">:</td>
				<td>${formatValue(murid.nis)} / ${formatValue(murid.nisn)}</td>
			</tr>
			<tr>
				<td class="meta-label">Tempat, Tgl Lahir</td>
				<td class="meta-colon">:</td>
				<td>${formatValue(murid.tempatLahir)}, ${formatValue(murid.tanggalLahir)}</td>
			</tr>
		</tbody>
	</table>
	<table class="meta-table">
		<tbody>
			<tr>
				<td class="meta-label">${murid.jurusanNama ? 'Kompetensi Keahlian' : 'Kelas Terakhir'}</td>
				<td class="meta-colon">:</td>
				<td>${formatValue(murid.jurusanNama || murid.kelasNama)}</td>
			</tr>
			<tr>
				<td class="meta-label">Tanggal Masuk</td>
				<td class="meta-colon">:</td>
				<td>${formatValue(murid.tanggalMasuk)}</td>
			</tr>
			<tr>
				<td class="meta-label">${murid.status === 'lulus' ? 'Tanggal Lulus' : 'Status'}</td>
				<td class="meta-colon">:</td>
				<td>${murid.status === 'lulus' ? formatValue(murid.tanggalLulus || statusLabel(murid.status)) : escHtml(statusLabel(murid.status))}</td>
			</tr>
		</tbody>
	</table>
</div>

<table class="nilai-table">
	<thead>
		<tr>
			<th style="width: 30px;">No</th>
			<th>Mata Pelajaran</th>
			${semHeaders}
			<th style="width: 82px;">Nilai Akhir</th>
		</tr>
	</thead>
	<tbody>
		${tableRows}
	</tbody>
</table>

${custom.catatan ? `<div class="catatan-box"><strong>Catatan:</strong> ${escHtml(custom.catatan)}</div>` : ''}

<div class="footer">
	${custom.tampilkanFoto ? `<div class="photo-box">${murid.foto ? `<img src="${murid.foto}" alt="Foto Peserta Didik" />` : 'PAS FOTO<br/>3 x 4'}</div>` : ''}
	<div class="ttd-box">
		<div>${formatValue(ttd.tempat)}, ${formatValue(tanggalCetak)}</div>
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
