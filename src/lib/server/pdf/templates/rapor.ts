import { formatNamaPeserta } from '$lib/nama-peserta';
import { formatNiy } from '$lib/niy';
import {
	sharedStyles,
	formatValue,
	formatUpper,
	escHtml,
	getTutwuriBwDataUri,
	customDoc
} from './shared';
import { groupMapelForRapor, isSmkJenjang, terapkanKelompokConfig } from '$lib/rapor-kelompok';
import { parseTingkat, lastGradeOfFase, isGraduatingFase, isGraduatingGrade } from '$lib/tingkat';

export interface RaporPrintData {
	sekolah: {
		nama: string;
		alamat: string;
		logoSrc?: string | null;
		bgLogoSrc?: string | null;
		jenjangVariant?: string | null;
		jenjangPendidikan?: string | null;
	};
	raporPeriode?: 'rts' | 'ras';
	murid: {
		nama: string;
		nis: string;
		nisn: string;
	};
	rombel: {
		nama: string;
		fase: string;
		jurusan?: string | null;
	};
	periode: {
		tahunPelajaran: string;
		semester: string;
	};
	waliKelas: {
		nama: string;
		nip?: string | null;
		/** Tanda tangan wali kelas sebagai data URL (hasil unggah di /tanda-tangan). */
		tandaTangan?: string | null;
	};
	kepalaSekolah: {
		nama: string;
		nip?: string | null;
		statusKepalaSekolah?: string | null;
		/** Tanda tangan kepala sekolah sebagai data URL. */
		tandaTangan?: string | null;
	};
	nilaiIntrakurikuler: Array<{
		kelompok?: string | null;
		kelompokRapor?: string | null;
		dapodikPembelajaranId?: string | null;
		dapodikIndukPembelajaranId?: string | null;
		mataPelajaran: string;
		nilaiAkhir: string;
		deskripsi: string;
		jenis?: 'belum_dipetakan' | 'wajib' | 'pilihan' | 'mulok' | 'kejuruan' | 'pemberdayaan';
	}>;
	kokurikuler: string;
	hasKokurikuler: boolean;
	/**
	 * Nilai Praktik Kerja Lapangan (PKL), dirinci per tujuan pembelajaran dan
	 * dicetak sebagai tabel tersendiri di bawah kokurikuler. Dikosongkan bila
	 * sekolah tidak menyelenggarakan PKL pada semester ini.
	 */
	pkl?: Array<{
		urutan: number | null;
		deskripsi: string;
		nilai: string;
		predikat: string | null;
	}> | null;
	/** Keterangan tempat/periode PKL di atas tabel nilai. */
	pklInfo?: {
		tempat?: string | null;
		periode?: string | null;
		catatan?: string | null;
	} | null;
	ekstrakurikuler: Array<{
		nama: string;
		nilai?: string;
		deskripsi: string;
	}>;
	ketidakhadiran: {
		sakit: number;
		izin: number;
		tanpaKeterangan: number;
	};
	catatanWali: string;
	tanggapanOrangTua: string;
	naik: boolean;
	ttd: {
		tempat: string;
		tanggal: string;
	};
	/** QR verifikasi rapor (gambar data URI + tautan verifikasi). */
	qrCode?: {
		image: string;
		url: string;
	};

	tpMode?: 'compact' | 'full-desc';
	showBgLogo?: boolean;
	showPkl?: boolean;
	/**
	 * Urutan & huruf kelompok rapor yang diatur admin (format Dapodik).
	 * Kosong = huruf otomatis mengikuti urutan kelompok.
	 */
	kelompokRaporConfig?: {
		entries: Array<{ label: string; order: number; letter: string }>;
		hidden: string[];
	} | null;
}

export function renderRaporHTML(data: RaporPrintData): string {
	const custom = customDoc(data);
	const tampilNilaiEkskul = data.ekstrakurikuler?.some((ekstra) => Boolean(ekstra.nilai));
	const bgLogoSrc =
		data.showBgLogo && custom.tampilkanWatermark
			? data.sekolah.bgLogoSrc || getTutwuriBwDataUri()
			: null;

	const isGenap =
		data.periode.semester.toLowerCase().includes('genap') || data.periode.semester.includes('2');
	const tingkat = parseTingkat(data.rombel.nama);
	const isGraduating =
		isGraduatingGrade(tingkat) ||
		(isGraduatingFase(data.rombel.fase ?? '') &&
			(tingkat === null ? true : lastGradeOfFase[data.rombel.fase ?? ''] === tingkat));
	const { sakit, izin, tanpaKeterangan } = data.ketidakhadiran;

	const isSMK = isSmkJenjang(data.sekolah.jenjangVariant, data.sekolah.jenjangPendidikan);
	const raporSections = terapkanKelompokConfig(
		groupMapelForRapor(data.nilaiIntrakurikuler, { isSmk: isSMK }),
		data.kelompokRaporConfig ?? { entries: [], hidden: [] }
	);

	const kepalaStatus =
		data.kepalaSekolah.statusKepalaSekolah === 'plt' ? 'Plt. Kepala Sekolah' : 'Kepala Sekolah';
	const nomorWali = formatNiy(data.waliKelas.nip);
	const nomorKepala = formatNiy(data.kepalaSekolah.nip);

	const hasKeputusan = isGenap && data.raporPeriode !== 'rts';
	const pklItems = (data.showPkl ?? custom.tampilkanPkl) && data.pkl?.length ? data.pkl : null;

	function renderDeskripsi(deskripsi: string): string {
		return formatValue(deskripsi)
			.split('\n')
			.filter(Boolean)
			.map((p) => `<div class="text-justify">${p}</div>`)
			.join('');
	}

	const bottomLeftLabel =
		`${data.rombel.nama} | ${formatNamaPeserta(data.murid.nama)} | ${data.murid.nis}`.replace(
			/["\\\n\r<>{}]/g,
			''
		);

	return `<!DOCTYPE html>
<html lang="id">
<head>
<meta charset="UTF-8">
<style>
${sharedStyles()}

@page {
	size: A4 portrait;
	margin-left: 20mm;
	margin-right: 15mm;
	margin-top: 15mm;
	margin-bottom: 15mm;
	@bottom-left {
		content: "${bottomLeftLabel}";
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

/* ── Title ── */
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

/* ── Identity grid — mirrors DaisyUI grid-cols-[8rem_auto_1fr_8rem_auto_auto] ── */
.identity-grid {
	display: grid;
	grid-template-columns: 8rem auto 1fr 8rem auto auto;
	column-gap: 0.75rem;
	row-gap: 0.5rem;
	font-size: 10pt;
}

/* ── PDF table — mirrors DaisyUI .table.border.rounded-none.border-base-content ── */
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
.pdf-table .group-header td {
	font-weight: 700;
	text-align: left;
	text-transform: uppercase;
	background: #fafafa;
}

/* Allow page breaks inside table rows — used for intra/koko/ekstra */
.pdf-table.breakable tbody,
.pdf-table.breakable tr,
.pdf-table.breakable td {
	page-break-inside: auto;
	break-inside: auto;
}

/* ── Non-breakable section ── */
.no-break {
	page-break-inside: avoid;
}

/* ── Grid helpers — mirrors DaisyUI grid-cols-{ratio} ── */
.grid-2col {
	display: grid;
	gap: 1rem;
}
.grid-2col.ratio-35-65 {
	grid-template-columns: 35fr 65fr;
}
.grid-2col.ratio-70-30 {
	grid-template-columns: 70fr 30fr;
}
.grid-2col.ratio-60-40 {
	grid-template-columns: 60fr 40fr;
}
.grid-2col.ratio-40-60 {
	grid-template-columns: 40fr 60fr;
}
.grid-2col.ratio-45-55 {
	grid-template-columns: 45fr 55fr;
}

/* ── Full-height table helper ── */
.full-height {
	height: 100%;
}

/* ── Signature table ── */
.ttd-table {
	width: 100%;
	border-collapse: collapse;
}

/* ── Gambar tanda tangan (diunggah di /tanda-tangan) ── */
.ttd-img {
	height: 55pt;
	max-width: 150pt;
	object-fit: contain;
	vertical-align: middle;
}

/* ── Spacer heights — mirrors DaisyUI h-24, h-25, h-10 ── */
.spacer-4 { height: 4rem; }
.spacer-5 { height: 5rem; }
.spacer-6 { height: 6rem; }
.spacer-2-5 { height: 2.5rem; }
.spacer-6-25 { height: 6.25rem; }

/* ── Checkbox row — mirrors DaisyUI space-y-2 + flex justify-between ── */
.check-row {
	display: flex;
	justify-content: space-between;
	align-items: center;
}
.check-mark {
	font-size: 16pt;
	line-height: 1;
}
.check-group {
	display: flex;
	flex-direction: column;
	gap: 0.25rem;
	margin-top: 0.5rem;
}

/* ── Watermark ── */
.watermark {
	position: fixed;
	top: 50%;
	left: 50%;
	transform: translate(-50%, -50%);
	opacity: 0.12;
	width: 45%;
	pointer-events: none;
	z-index: -1;
}
@media print {
	.watermark { position: fixed; }
}

/* ── QR verifikasi rapor ── */
.qr-verifikasi {
	text-align: right;
	margin-top: 6pt;
}

.qr-verifikasi img {
	width: 58pt;
	height: 58pt;
}

.qr-verifikasi div {
	font-size: 6.5pt;
	color: #555;
}

/* ── Text utilities — mirrors DaisyUI text-center, text-justify, etc. ── */
.text-center { text-align: center; }
.text-left { text-align: left; }
.text-justify { text-align: justify; }
.align-top { vertical-align: top; }
.font-bold { font-weight: bold; }
.underline { text-decoration: underline; }
</style>
</head>
<body>

${bgLogoSrc ? `<img src="${escHtml(bgLogoSrc)}" alt="" class="watermark">` : ''}

<!-- Title -->
${custom.tampilkanLogo && data.sekolah.logoSrc ? `<img class="document-logo" src="${escHtml(data.sekolah.logoSrc)}" alt="Logo sekolah" />` : ''}
${custom.kopBaris.map((line) => `<div class="document-kop-line">${escHtml(line)}</div>`).join('')}
<div class="header-title">${formatValue(custom.judul || 'LAPORAN HASIL BELAJAR')}${data.raporPeriode === 'rts' ? '<br>TENGAH SEMESTER' : ''}</div>
<div class="header-subtitle">${formatValue(custom.subjudul || '(RAPOR)')}</div>

<!-- Identity -->
<div class="identity-grid">
	<div class="font-bold">Nama Murid</div>
	<div>:</div>
	<div>${formatUpper(data.murid.nama)}</div>
	<div class="font-bold">Kelas</div>
	<div>:</div>
	<div>${formatValue(data.rombel.nama)}</div>

	<div class="font-bold">NIS / NISN</div>
	<div>:</div>
	<div>${formatValue(data.murid.nis)} / ${formatValue(data.murid.nisn)}</div>
	<div class="font-bold">Fase</div>
	<div>:</div>
	<div>${formatValue(data.rombel.fase)}</div>

	<div class="font-bold">Sekolah</div>
	<div>:</div>
	<div>${formatUpper(custom.kopNama || data.sekolah.nama)}</div>
	<div class="font-bold">Semester</div>
	<div>:</div>
	<div>${formatValue(data.periode.semester)}</div>

	<div class="font-bold">Alamat</div>
	<div>:</div>
	<div>${formatValue(custom.kopAlamat || data.sekolah.alamat)}</div>
	<div class="font-bold">Tahun Ajaran</div>
	<div>:</div>
	<div>${formatValue(data.periode.tahunPelajaran)}</div>
${
	isSMK && data.rombel.jurusan
		? `	<div class="font-bold">Jurusan</div>
	<div>:</div>
	<div style="grid-column: span 4;">${formatValue(data.rombel.jurusan)}</div>`
		: ''
}
</div>

${
	data.qrCode?.image
		? `
<!-- QR verifikasi -->
<div class="qr-verifikasi">
	<img src="${escHtml(data.qrCode.image)}" alt="" />
	<div>Scan untuk verifikasi rapor</div>
</div>`
		: ''
}

<!-- Intrakurikuler -->
<table class="pdf-table breakable" data-ref="intrakurikuler" style="margin-top:12pt;">
	<thead>
		<tr>
			<th style="width:6%;">No</th>
			<th style="width:28%;">Mata Pelajaran</th>
			<th style="width:12%;">Nilai Akhir</th>
			<th style="width:54%;">Capaian Kompetensi</th>
		</tr>
	</thead>
	<tbody>
${raporSections
	.map(
		(section) => `		<tr class="group-header">
			<td colspan="4">${section.letter}. ${escHtml(section.label)}</td>
		</tr>
${section.items
	.map(
		(entry) => `		<tr>
			<td class="text-center align-top">${escHtml(entry.nomor)}</td>
			<td class="align-top"${entry.isSubItem ? ' style="padding-left:16pt;"' : ''}>${formatValue(entry.item.mataPelajaran)}</td>
			<td class="text-center align-top">${formatValue(entry.item.nilaiAkhir)}</td>
			<td class="align-top">${renderDeskripsi(entry.item.deskripsi)}</td>
		</tr>`
	)
	.join('\n')}`
	)
	.join('\n')}
	</tbody>
</table>

${
	data.hasKokurikuler && data.kokurikuler
		? `
<!-- Kokurikuler -->
<table class="pdf-table breakable" data-ref="kokurikuler" style="margin-top:12pt;">
	<thead>
		<tr>
			<th>Kokurikuler</th>
		</tr>
	</thead>
	<tbody>
		<tr>
			<td class="align-top text-justify">${renderDeskripsi(data.kokurikuler)}</td>
		</tr>
	</tbody>
</table>`
		: ''
}

${
	pklItems
		? `
<!-- Praktik Kerja Lapangan (PKL) -->
<table class="pdf-table breakable" data-ref="pkl" style="margin-top:12pt;">
	<thead>
		<tr>
			<th style="width:6%;">No</th>
			<th style="width:58%;">Praktik Kerja Lapangan</th>
			<th style="width:14%;">Nilai</th>
			<th style="width:22%;">Predikat</th>
		</tr>
	</thead>
	<tbody>
		${
			data.pklInfo?.tempat || data.pklInfo?.periode
				? `<tr>
			<td class="text-center align-top">&mdash;</td>
			<td class="align-top">
				${formatValue(data.pklInfo?.tempat ?? '')}
				${data.pklInfo?.periode ? `<br /><span style="font-size:8pt;">${formatValue(data.pklInfo.periode)}</span>` : ''}
			</td>
			<td class="text-center align-top">&mdash;</td>
			<td class="text-center align-top">&mdash;</td>
		</tr>`
				: ''
		}
${pklItems
	.map(
		(entry, index) => `		<tr>
			<td class="text-center align-top">${entry.urutan ?? index + 1}</td>
			<td class="align-top text-justify">${formatValue(entry.deskripsi)}</td>
			<td class="text-center align-top">${formatValue(entry.nilai)}</td>
			<td class="align-top">${formatValue(entry.predikat ?? '')}</td>
		</tr>`
	)
	.join('\n')}
	</tbody>
</table>
${
	data.pklInfo?.catatan
		? `<div class="pdf-note" style="margin-top:4pt;">Catatan PKL: ${formatValue(data.pklInfo.catatan)}</div>`
		: ''
}`
		: ''
}

${
	data.ekstrakurikuler?.length
		? `
<!-- Ekstrakurikuler -->
<table class="pdf-table breakable" data-ref="ekstrakurikuler" style="margin-top:12pt;">
	<thead>
		<tr>
			<th style="width:6%;">No</th>
			<th style="width:30%;">Ekstrakurikuler</th>
			${tampilNilaiEkskul ? '<th style="width:15%;">Nilai</th>' : ''}
			<th>Keterangan</th>
		</tr>
	</thead>
	<tbody>
${data.ekstrakurikuler
	.map(
		(e, i) => `		<tr>
			<td class="text-center align-top">${i + 1}</td>
			<td class="align-top">${formatValue(e.nama)}</td>
			${tampilNilaiEkskul ? `<td class="text-center align-top">${formatValue(e.nilai)}</td>` : ''}
			<td class="align-top text-justify">${renderDeskripsi(e.deskripsi)}</td>
		</tr>`
	)
	.join('\n')}
	</tbody>
</table>`
		: ''
}

<!-- Ketidakhadiran & Catatan Wali Kelas -->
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
					<td style="text-align:center;">${tanpaKeterangan} Hari</td>
				</tr>
			</tbody>
		</table>
		<table class="pdf-table full-height">
			<thead>
				<tr>
					<th>Catatan Wali Kelas</th>
				</tr>
			</thead>
			<tbody>
				<tr>
					<td class="align-top spacer-6-25 text-justify">${formatValue(data.catatanWali)}</td>
				</tr>
			</tbody>
		</table>
	</div>
</div>

${
	hasKeputusan
		? `
<!-- Tanggapan Orang Tua & Keputusan -->
<div class="no-break" style="margin-top:12pt;">
	<div class="grid-2col ratio-60-40">
		<table class="pdf-table">
			<thead>
				<tr>
					<th>Tanggapan Orang Tua / Wali</th>
				</tr>
			</thead>
			<tbody>
				<tr>
					<td class="align-top spacer-6-25">${escHtml(data.tanggapanOrangTua || '')}</td>
				</tr>
			</tbody>
		</table>
		<table class="pdf-table">
			<thead>
				<tr>
					<th>Keputusan</th>
				</tr>
			</thead>
			<tbody>
				<tr>
					<td class="align-top">
						<div class="text-left">Berdasarkan capaian seluruh kompetensi, ananda ${formatUpper(data.murid.nama)} dinyatakan:</div>
						<div class="check-group">
							<div class="check-row">
								<span>${isGraduating ? 'Lulus' : 'Naik Kelas'}</span>
								<span class="check-mark">${data.naik ? '☑' : '☐'}</span>
							</div>
							<div class="check-row">
								<span>${isGraduating ? 'Tidak Lulus' : 'Tidak Naik Kelas'}</span>
								<span class="check-mark">${data.naik ? '☐' : '☑'}</span>
							</div>
						</div>
					</td>
				</tr>
			</tbody>
		</table>
	</div>
</div>`
		: `
<!-- Tanggapan Orang Tua -->
<div class="no-break" style="margin-top:12pt;">
	<table class="pdf-table">
		<thead>
			<tr>
				<th>Tanggapan Orang Tua / Wali</th>
			</tr>
		</thead>
		<tbody>
			<tr>
				<td class="align-top spacer-6-25">${escHtml(data.tanggapanOrangTua || '')}</td>
			</tr>
		</tbody>
	</table>
</div>`
}

<!-- Tanda Tangan -->
<div class="no-break" style="margin-top:12pt;">
	<table class="ttd-table">
		<colgroup>
			<col style="width:50%;">
			<col style="width:50%;">
		</colgroup>
		<tbody>
			<tr>
				<td></td>
				<td class="text-center" style="padding-bottom:6pt;">${escHtml(data.ttd.tempat)}, ${escHtml(data.ttd.tanggal)}</td>
			</tr>
			<tr>
				<td class="text-center font-bold">Orang Tua / Wali Murid</td>
				<td class="text-center font-bold">Wali Kelas</td>
			</tr>
			<tr>
				<td class="spacer-5"></td>
				<td class="text-center spacer-5">
					${
						data.waliKelas.tandaTangan
							? `<img class="ttd-img" src="${escHtml(data.waliKelas.tandaTangan)}" alt="" />`
							: ''
					}
				</td>
			</tr>
			<tr>
				<td class="text-center">____________________</td>
				<td class="text-center font-bold underline">${formatValue(data.waliKelas.nama)}</td>
			</tr>
			${
				nomorWali
					? `
			<tr>
				<td></td>
				<td class="text-center">${escHtml(nomorWali)}</td>
			</tr>`
					: ''
			}
		</tbody>
		<tbody>
			<tr>
				<td colspan="2" class="text-center font-bold" style="padding-top:8pt;">${kepalaStatus}</td>
			</tr>
			<tr>
				<td colspan="2" class="text-center spacer-5">
					${
						data.kepalaSekolah.tandaTangan
							? `<img class="ttd-img" src="${escHtml(data.kepalaSekolah.tandaTangan)}" alt="" />`
							: ''
					}
				</td>
			</tr>
			<tr>
				<td colspan="2" class="text-center font-bold underline">${formatValue(data.kepalaSekolah.nama)}</td>
			</tr>
			${
				nomorKepala
					? `
			<tr>
				<td colspan="2" class="text-center">${escHtml(nomorKepala)}</td>
			</tr>`
					: ''
			}
		</tbody>
	</table>
</div>

${custom.catatan ? `<div class="custom-note">${escHtml(custom.catatan)}</div>` : ''}

</body>
</html>`;
}
