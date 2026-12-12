import fs from 'node:fs';
import { join } from 'node:path';
import { uploadsDir } from '$lib/server/data-dirs';
import { getKopSuratLines } from '$lib/statics';
import { sharedStyles, formatUpper, formatValue, escHtml, customDoc, FALLBACK } from './shared';
import type { CustomCetak } from '$lib/server/cetak/customization';
import {
	kumerLogoDataUri as bundledKumerLogo,
	bgCertificateDataUri as bundledBgCertificate,
	bgCertificate2DataUri as bundledBgCertificate2,
	piagamFontDataUris
} from '../../bundled-assets';

export interface PiagamPrintData {
	sekolah: {
		id?: number;
		nama: string;
		jenjang: 'sd' | 'smp' | 'sma' | 'slb' | 'pkbm' | 'srt';
		jenjangVariant?: string | null;
		naungan?: string | null;
		npsn: string;
		alamat: {
			jalan: string;
			desa: string;
			kecamatan: string;
			kabupaten: string;
			provinsi?: string | null;
			kodePos?: string | null;
		};
		website?: string | null;
		email?: string | null;
		logoUrl?: string | null;
		bgLogoSrc?: string | null;
		logoDinasUrl?: string | null;
		customBg1DataUri?: string | null;
		customBg2DataUri?: string | null;
	};
	showBgLogo?: boolean;
	custom?: Pick<CustomCetak, 'perDokumen'>;
	murid: { nama: string };
	penghargaan: {
		rataRata: number | null;
		rataRataFormatted: string;
		ranking: number | null;
		rankingLabel: string;
		judul: string;
		subjudul: string;
		motivasi: string;
	};
	periode: { semester: string; tahunAjaran: string; namaKelas: string | null };
	ttd: {
		tempat: string;
		tanggal: string;
		kepalaSekolah: {
			nama: string;
			nip?: string | null;
			statusKepalaSekolah?: string | null;
			/** Tanda tangan kepala sekolah (diunggah di /tanda-tangan). */
			tandaTangan?: string | null;
		};
		waliKelas: {
			nama: string;
			nip?: string | null;
			/** Tanda tangan wali kelas. */
			tandaTangan?: string | null;
		};
	};
}

function getKumerLogoDataUri(): string | null {
	// Di-inline lewat bundle (bundled-assets) — bebas filesystem saat runtime.
	return bundledKumerLogo;
}

function getCustomBgPath(sekolahId: number, template: '1' | '2'): string {
	return join(uploadsDir(), `sekolah-${sekolahId}-piagam-bg-${template}.png`);
}

function getBgCertificateDataUri(sekolahId?: number): string | null {
	if (sekolahId) {
		try {
			const buf = readCustomBg(getCustomBgPath(sekolahId, '1'));
			return `data:image/png;base64,${buf.toString('base64')}`;
		} catch {
			// fall through
		}
	}
	// Di-inline lewat bundle (bundled-assets) — bebas filesystem saat runtime.
	return bundledBgCertificate;
}

function getBgCertificate2DataUri(sekolahId?: number): string | null {
	if (sekolahId) {
		try {
			const buf = readCustomBg(getCustomBgPath(sekolahId, '2'));
			return `data:image/png;base64,${buf.toString('base64')}`;
		} catch {
			// fall through
		}
	}
	// Di-inline lewat bundle (bundled-assets) — bebas filesystem saat runtime.
	return bundledBgCertificate2;
}

/** Baca latar piagam kustom dari uploadsDir (runtime, ephemeral di Vercel). */
function readCustomBg(filePath: string): Buffer {
	return fs.readFileSync(filePath);
}

function getJenjangLabel(jenjang: string | null, jenjangVariant?: string | null): string {
	if (jenjangVariant?.trim().toLowerCase() === 'smk') {
		return 'SEKOLAH MENENGAH KEJURUAN';
	}
	switch (jenjang) {
		case 'sd':
			return 'SEKOLAH DASAR';
		case 'smp':
			return 'SEKOLAH MENENGAH PERTAMA';
		case 'sma':
			return 'SEKOLAH MENENGAH ATAS';
		default:
			return 'SEKOLAH';
	}
}

function schoolHeading(
	jenjang: string | null,
	jenjangVariant: string | null | undefined,
	nama: string
): string {
	const clean = (nama ?? '').trim();
	if (!clean) return FALLBACK;
	const upper = clean.toUpperCase();
	if (/\b(SMK|SMA|SMP|SD|MA|MTS|MI|SLB|PKBM|SEKOLAH|MADRASAH|TK|PAUD|RA)\b/i.test(upper)) {
		return upper;
	}
	const label = getJenjangLabel(jenjang, jenjangVariant);
	return `${label} ${upper}`;
}

function formatNip(nip?: string | null): string {
	const trimmed = (nip ?? '').trim();
	if (!trimmed) return '';
	return /^nip/i.test(trimmed) ? trimmed : `NIP. ${trimmed}`;
}

function resolveKepalaTitle(status?: string | null): string {
	const norm = (status ?? '').trim().toLowerCase();
	if (norm === 'plt') return 'Plt. Kepala Sekolah';
	if (norm === 'plh') return 'Plh. Kepala Sekolah';
	return 'Kepala Sekolah';
}

function piagamStyles(hasBg = true): string {
	let fontCss = '';
	for (const [name, file, style, weight] of [
		['EB Garamond', 'EBGaramond.woff2', 'normal', '400 700'],
		['EB Garamond', 'EBGaramond-Italic.woff2', 'italic', '400 700'],
		['Playfair Display', 'PlayfairDisplay.woff2', 'normal', '400 700'],
		['Playfair Display', 'PlayfairDisplay-Italic.woff2', 'italic', '400 700']
	] as const) {
		const dataUri = piagamFontDataUris[file];
		if (!dataUri) continue;
		fontCss += `@font-face{font-family:'${name}';src:url('${dataUri}') format('woff2');font-weight:${weight};font-style:${style}}\n`;
	}

	return `${fontCss}
@page {
	size: A4 landscape;
	margin: ${hasBg ? '0' : '14mm'};
}

.piagam-page {
	position: relative;
	width: 100%;
	height: ${hasBg ? '209.5mm' : '181.5mm'};
	padding: 0;
	display: flex;
	flex-direction: column;
	overflow: hidden;
	box-sizing: border-box;
}

.piagam-page.has-bg {
	padding: 12mm 20mm 24mm;
}

.piagam-bg {
	position: absolute;
	inset: 0;
	width: 100%;
	height: 100%;
	object-fit: cover;
	opacity: 0.6;
	z-index: 0;
	pointer-events: none;
}

.piagam-page img.watermark {
	position: absolute;
	z-index: 0;
}

.piagam-inner {
	position: relative;
	z-index: 1;
	display: flex;
	flex-direction: column;
	flex: 1;
	justify-content: space-between;
	min-height: 0;
}

.custom-note {
	margin-top: 2mm;
	font-size: 8.5pt;
	text-align: center;
	color: #334155;
}

.font-palatino {
	font-family: 'Playfair Display', 'Palatino Linotype', 'Book Antiqua', Palatino, 'Liberation Serif', serif;
}

.font-garamond {
	font-family: 'EB Garamond', 'Garamond', 'Liberation Serif', serif;
}

.header {
	display: grid;
	grid-template-columns: 20mm 1fr 20mm;
	align-items: center;
	gap: 4mm;
	margin-bottom: 2mm;
}

.header-logo {
	width: 20mm;
	height: 20mm;
	object-fit: contain;
	justify-self: center;
}

.header-center {
	flex: 1;
	text-align: center;
}

.header-text {
	font-weight: bold;
	font-size: 11pt;
}

.header-text-14 {
	font-weight: bold;
	font-size: 14pt;
}

.header-info {
	font-size: 9pt;
	font-style: italic;
}

.header-contact {
	font-size: 8pt;
	font-style: italic;
}

.double-line {
	border-top: 2px solid #000;
	border-bottom: 1px solid #000;
	height: 0;
	margin: 1mm 0 2mm;
}

.main-content {
	flex: 1;
	display: flex;
	flex-direction: column;
	align-items: center;
	justify-content: center;
	gap: 2mm;
}

.title-main {
	font-size: 24pt;
	font-weight: bold;
	text-transform: uppercase;
	text-align: center;
	line-height: 1.15;
}

.title-sub {
	font-size: 13.5pt;
	text-align: center;
}

.murid-name {
	font-size: 20pt;
	font-weight: bold;
	text-transform: uppercase;
	text-align: center;
}

.ranking-label {
	font-size: 18pt;
	font-weight: bold;
	text-transform: uppercase;
	text-align: center;
}

.achievement-text {
	font-size: 12pt;
	text-align: center;
	max-width: 210mm;
}

.motivation-text {
	font-size: 12pt;
	font-style: italic;
	text-align: center;
	max-width: 210mm;
}

.sebagai-text {
	font-size: 13.5pt;
	text-align: center;
}

.footer {
	display: flex;
	justify-content: space-between;
	align-items: flex-start;
	margin-top: 3mm;
	padding: 0 24mm;
}

.footer-col {
	width: 72mm;
	text-align: center;
}

.footer-top-line,
.footer-role {
	font-size: 11.5pt;
	line-height: 1.3;
}

.ttd-slot {
	height: 15mm;
	display: flex;
	align-items: center;
	justify-content: center;
	margin: 1mm 0;
}

.ttd-img {
	max-height: 15mm;
	max-width: 45mm;
	object-fit: contain;
}

.ttd-name {
	font-weight: bold;
	text-decoration: underline;
	font-size: 11.5pt;
	line-height: 1.25;
}

.ttd-nip {
	font-size: 10.5pt;
	margin-top: 0.5mm;
}

.t2-header-row {
	display: flex;
	align-items: center;
	justify-content: center;
	gap: 8mm;
	margin-bottom: 4mm;
}

.t2-header-logo {
	height: 20mm;
	width: auto;
	max-width: 55mm;
	object-fit: contain;
}

.t2-school-name {
	font-size: 21pt;
	font-weight: bold;
	text-align: center;
	margin-bottom: 1mm;
}

.t2-title {
	font-size: 32pt;
	font-weight: bold;
	text-align: center;
	line-height: 1.15;
}

.t2-murid-name {
	font-size: 23pt;
	font-weight: bold;
	font-style: italic;
	text-align: center;
	text-transform: capitalize;
}

.t2-subtitle {
	font-size: 13.5pt;
	text-align: center;
}
`;
}

export function renderPiagamHTML(data: PiagamPrintData, template: '1' | '2'): string {
	const custom = customDoc(data);
	const watermark =
		data.showBgLogo !== false && custom.tampilkanWatermark && data.sekolah.bgLogoSrc
			? `<img class="watermark" src="${escHtml(data.sekolah.bgLogoSrc)}" alt="" />`
			: '';
	const perDokumen = data.custom?.perDokumen as CustomCetak['perDokumen'] | undefined;
	const pageWatermark = Boolean(watermark) && perDokumen?.piagam?.watermarkMode === 'page';
	const logoUrl = data.sekolah.logoUrl || null;
	const logoDinasUrl = data.sekolah.logoDinasUrl || null;
	const kumerLogo = getKumerLogoDataUri();

	const alamatParts = [
		data.sekolah.alamat.jalan,
		data.sekolah.alamat.desa,
		data.sekolah.alamat.kecamatan,
		data.sekolah.alamat.kabupaten
	].filter(Boolean);
	const alamatLine = escHtml(custom.kopAlamat || alamatParts.join(', '));

	const contactParts: string[] = [];
	if (data.sekolah.npsn) contactParts.push(`NPSN: ${data.sekolah.npsn}`);
	if (data.sekolah.website) contactParts.push(`Website: ${data.sekolah.website}`);
	if (data.sekolah.email) contactParts.push(`Email: ${data.sekolah.email}`);
	const contactLine = escHtml(contactParts.join(' | '));

	const schoolHeadingText = escHtml(
		custom.kopNama ||
			schoolHeading(data.sekolah.jenjang, data.sekolah.jenjangVariant, data.sekolah.nama)
	);

	const kopBawaan = custom.tampilkanNamaPemda
		? getKopSuratLines({
				jenjangVariant: data.sekolah.jenjangVariant,
				naungan: data.sekolah.naungan,
				kabupaten: data.sekolah.alamat.kabupaten,
				provinsi: data.sekolah.alamat.provinsi
			})
		: [];
	// Baris kop bisa dioverride lewat halaman Kustomisasi Cetak.
	const kopLines = (custom.kopBaris.length ? custom.kopBaris : kopBawaan).map((line) =>
		escHtml(line)
	);
	const showLogoPemda = custom.tampilkanLogoPemda && Boolean(logoDinasUrl);
	const leftHeaderLogo = showLogoPemda ? logoDinasUrl : custom.tampilkanLogo ? logoUrl : null;
	const rightHeaderLogo = showLogoPemda && custom.tampilkanLogo ? logoUrl : null;

	const penghargaan = data.penghargaan;
	const periode = data.periode;
	const ttd = data.ttd;
	const sekolahId = data.sekolah.id;

	const rawSemester = (periode.semester ?? '').trim();
	const semesterText = rawSemester
		? /^semester\b/i.test(rawSemester)
			? rawSemester
			: `Semester ${rawSemester}`
		: '';
	const periodeParts = [
		semesterText,
		periode.tahunAjaran ? `tahun ajaran ${periode.tahunAjaran}` : ''
	]
		.filter(Boolean)
		.join(' ');
	const achievementTemplate = custom.piagamTeksCapaian.trim();
	const achievementText = escHtml(
		achievementTemplate
			? achievementTemplate
					.replaceAll('{rata_rata}', penghargaan.rataRataFormatted)
					.replaceAll('{kelas}', periode.namaKelas ?? '')
					.replaceAll('{semester}', semesterText)
					.replaceAll('{tahun_ajaran}', periode.tahunAjaran ?? '')
			: custom.piagamTampilkanRataRata === false
				? `${periode.namaKelas ? `Di kelas ${periode.namaKelas}` : 'Prestasi diraih'}${periodeParts ? ` pada ${periodeParts}` : ''}.`
				: `Dengan total nilai rata-rata ${penghargaan.rataRataFormatted}${periode.namaKelas ? ` di kelas ${periode.namaKelas}` : ''}${periodeParts ? ` pada ${periodeParts}` : ''}.`
	);
	const labelSebagai = custom.piagamLabelSebagai.trim();
	const motivasiRaw =
		custom.piagamMotivasi !== null ? custom.piagamMotivasi.trim() : penghargaan.motivasi;
	const waliRole = custom.piagamLabelWali.trim();

	function footerHTML(): string {
		const kepalaImg = ttd.kepalaSekolah.tandaTangan
			? `<img class="ttd-img" src="${escHtml(ttd.kepalaSekolah.tandaTangan)}" alt="" />`
			: '';
		const waliImg = ttd.waliKelas.tandaTangan
			? `<img class="ttd-img" src="${escHtml(ttd.waliKelas.tandaTangan)}" alt="" />`
			: '';
		const kepalaNip = formatNip(ttd.kepalaSekolah.nip);
		const waliNip = formatNip(ttd.waliKelas.nip);
		const tempatTanggal = [ttd.tempat, ttd.tanggal].filter(Boolean).join(', ');
		return `
	<div class="footer">
		<div class="footer-col">
			<div class="footer-top-line">${escHtml(custom.labelMengetahui)},</div>
			<div class="footer-role">${escHtml(resolveKepalaTitle(ttd.kepalaSekolah.statusKepalaSekolah))}</div>
			<div class="ttd-slot">${kepalaImg}</div>
			<div class="ttd-name">${formatValue(ttd.kepalaSekolah.nama)}</div>
			${kepalaNip ? `<div class="ttd-nip">${escHtml(kepalaNip)}</div>` : ''}
		</div>
		<div class="footer-col">
			<div class="footer-top-line">${escHtml(tempatTanggal || ' ')}</div>
			${waliRole ? `<div class="footer-role">${escHtml(waliRole)}</div>` : '<div class="footer-role">&nbsp;</div>'}
			<div class="ttd-slot">${waliImg}</div>
			<div class="ttd-name">${formatValue(ttd.waliKelas.nama)}</div>
			${waliNip ? `<div class="ttd-nip">${escHtml(waliNip)}</div>` : ''}
		</div>
	</div>`;
	}

	if (template === '1') {
		const bgCert = custom.piagamTampilkanBg
			? data.sekolah.customBg1DataUri || getBgCertificateDataUri(sekolahId)
			: null;
		const fullPage = Boolean(bgCert) || pageWatermark;

		return `<!DOCTYPE html>
<html lang="id">
<head>
<meta charset="UTF-8">
<style>
${sharedStyles()}
${piagamStyles(fullPage)}
</style>
</head>
<body class="font-palatino">
<div class="piagam-page${fullPage ? ' has-bg' : ''}">
	${bgCert ? `<img class="piagam-bg" src="${bgCert}" alt="" />` : ''}
	${watermark}
	<div class="piagam-inner">
		${
			custom.piagamTampilkanKop
				? `<div>
			<div class="header">
				${leftHeaderLogo ? `<img src="${leftHeaderLogo}" alt="" class="header-logo">` : '<div class="header-logo"></div>'}
				<div class="header-center">
					${kopLines.map((line) => `<div class="header-text">${line}</div>`).join('')}
					<div class="header-text-14">${schoolHeadingText}</div>
					${custom.piagamTampilkanAlamat && alamatLine ? `<div class="header-info">${alamatLine}</div>` : ''}
					${custom.piagamTampilkanAlamat && contactLine ? `<div class="header-contact">${contactLine}</div>` : ''}
				</div>
				${rightHeaderLogo ? `<img src="${rightHeaderLogo}" alt="" class="header-logo">` : '<div class="header-logo"></div>'}
			</div>
			<div class="double-line"></div>
		</div>`
				: '<div></div>'
		}

		<div class="main-content">
			<div class="title-main">${formatUpper(custom.judul || penghargaan.judul)}</div>
			<div class="title-sub">${formatUpper(custom.subjudul || penghargaan.subjudul)}</div>
			<div class="murid-name">${formatUpper(data.murid.nama)}</div>
			${labelSebagai ? `<div class="sebagai-text">${escHtml(labelSebagai)}</div>` : ''}
			<div class="ranking-label">${formatUpper(penghargaan.rankingLabel)}</div>
			<p class="achievement-text">${achievementText}</p>
			${motivasiRaw ? `<p class="motivation-text">${escHtml(motivasiRaw)}</p>` : ''}
		</div>

		<div>
			${footerHTML()}
			${custom.catatan ? `<div class="custom-note">${escHtml(custom.catatan)}</div>` : ''}
		</div>
	</div>
</div>
</body>
</html>`;
	}

	const bgCert2 = custom.piagamTampilkanBg
		? data.sekolah.customBg2DataUri || getBgCertificate2DataUri(sekolahId)
		: null;
	const fullPage = Boolean(bgCert2) || pageWatermark;

	return `<!DOCTYPE html>
<html lang="id">
<head>
<meta charset="UTF-8">
<style>
${sharedStyles()}
${piagamStyles(fullPage)}
</style>
</head>
<body class="font-garamond">
<div class="piagam-page${fullPage ? ' has-bg' : ''}">
	${bgCert2 ? `<img class="piagam-bg" src="${bgCert2}" alt="" />` : ''}
	${watermark}
	<div class="piagam-inner">
		<div>
			<div class="t2-header-row">
				${showLogoPemda ? `<img src="${logoDinasUrl}" alt="" class="t2-header-logo">` : ''}
				${kumerLogo ? `<img src="${kumerLogo}" alt="" class="t2-header-logo">` : ''}
				${custom.tampilkanLogo && logoUrl ? `<img src="${logoUrl}" alt="" class="t2-header-logo">` : ''}
			</div>
			${custom.kopBaris.map((line) => `<div class="header-info document-kop-line">${escHtml(line)}</div>`).join('')}
			<div class="t2-school-name">${formatUpper(custom.kopNama || data.sekolah.nama)}</div>
			${custom.piagamTampilkanAlamat && custom.kopAlamat ? `<div class="header-info document-kop-line">${alamatLine}</div>` : ''}
		</div>

		<div class="main-content">
			<div class="t2-title">${escHtml(custom.judul || penghargaan.judul)}</div>
			<div class="t2-subtitle">${escHtml(custom.subjudul || penghargaan.subjudul)}</div>
			<div class="t2-murid-name">${escHtml(data.murid.nama)}</div>
			${labelSebagai ? `<div class="sebagai-text">${escHtml(labelSebagai)}</div>` : ''}
			<div class="ranking-label">${formatUpper(penghargaan.rankingLabel)}</div>
			<p class="achievement-text">${achievementText}</p>
			${motivasiRaw ? `<p class="motivation-text">${escHtml(motivasiRaw)}</p>` : ''}
		</div>

		<div>
			${footerHTML()}
			${custom.catatan ? `<div class="custom-note">${escHtml(custom.catatan)}</div>` : ''}
		</div>
	</div>
</div>
</body>
</html>`;
}
