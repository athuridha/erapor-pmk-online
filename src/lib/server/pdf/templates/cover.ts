import { tutwuriLogoDataUri } from '../../bundled-assets';
import {
	sharedStyles,
	formatValue,
	formatUpper,
	FALLBACK,
	getTutwuriBwDataUri,
	customDoc,
	escHtml
} from './shared';
import { jenjangPendidikanSederajat, resolveNaunganHeaderLines } from '$lib/statics';

export interface CoverPrintData {
	sekolah: {
		nama: string;
		jenjang: 'sd' | 'smp' | 'sma' | 'slb' | 'pkbm' | 'srt';
		jenjangVariant?: string | null;
		jenjangCustom?: string | null;
		npsn: string;
		naungan?: string | null;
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
		logoSrc?: string | null;
		bgLogoSrc?: string | null;
		logoDinasUrl?: string | null;
	};
	murid: {
		nama: string;
		nis?: string | null;
		nisn?: string | null;
	};
	showBgLogo?: boolean;
}

function getTutwuriDataUri(): string {
	// Di-inline lewat bundle (bundled-assets) — bebas filesystem saat runtime.
	return tutwuriLogoDataUri;
}

function getSchoolJenjang(data: CoverPrintData): string | null {
	if (data.sekolah.jenjangCustom?.trim()) {
		return formatUpper(data.sekolah.jenjangCustom.trim());
	}
	const raw = data.sekolah.jenjang;
	const variantKey = data.sekolah.jenjangVariant?.trim();
	if (variantKey) {
		for (const group of Object.values(jenjangPendidikanSederajat)) {
			const found = group.find((v) => v.key.toLowerCase() === variantKey.toLowerCase());
			if (found) return formatUpper(found.label);
		}
		return formatUpper(variantKey);
	}
	if (!raw) return null;
	const key = raw as keyof typeof jenjangPendidikanSederajat;
	const mapped = (jenjangPendidikanSederajat[key] ?? [])[0]?.label;
	return mapped ? formatUpper(mapped) : formatUpper(String(raw));
}

function coverStyles(): string {
	return `
.cover-page {
	position: relative;
	display: grid;
	grid-template-rows: auto 1fr auto;
	height: 100%;
	padding: 5mm 10mm;
}

.watermark-cover {
	position: absolute;
	top: 50%;
	left: 50%;
	transform: translate(-50%, -50%);
	opacity: 0.12;
	width: 45%;
	pointer-events: none;
	z-index: -1;
}

.cover-section {
	display: flex;
	flex-direction: column;
	align-items: center;
}

.cover-section.top {
	justify-content: flex-start;
	padding-top: 5mm;
}

.cover-section.middle {
	justify-content: center;
	min-height: 0;
}

.cover-section.bottom {
	justify-content: flex-end;
	padding-bottom: 5mm;
}

.cover-title {
	font-size: 22pt;
	font-weight: bold;
	text-align: center;
	letter-spacing: 2mm;
}

.cover-subtitle {
	font-size: 16pt;
	font-weight: bold;
	text-align: center;
}

.cover-school-name {
	font-size: 16pt;
	font-weight: bold;
	text-align: center;
	text-transform: uppercase;
}

.cover-logo {
	width: 55mm;
	height: 55mm;
	object-fit: contain;
}

.cover-label {
	font-size: 11pt;
	margin-bottom: 1mm;
}

.cover-value {
	border: 2px solid #000;
	padding: 3mm 8mm;
	font-size: 13pt;
	font-weight: bold;
	text-align: center;
	min-width: 120mm;
}

.cover-bottom-line {
	font-size: 14pt;
	font-weight: bold;
	text-align: center;
}

.biodata-page {
	position: relative;
	min-height: 100vh;
	padding-top: 10mm;
}

.biodata-title {
	font-size: 18pt;
	font-weight: bold;
	text-align: center;
	letter-spacing: 2mm;
	margin-bottom: 4mm;
}

.biodata-subtitle {
	font-size: 14pt;
	font-weight: bold;
	text-align: center;
	margin-bottom: 2mm;
}

.biodata-jenjang {
	font-size: 14pt;
	text-align: center;
	margin-bottom: 8mm;
}

.biodata-table {
	width: 100%;
	max-width: 280mm;
	margin: 0 auto;
}

body {
	font-size: 11pt;
}

.biodata-table td {
	padding: 2mm 2mm;
	vertical-align: top;
	font-size: 11pt;
}

.biodata-table td.colon {
	width: 5mm;
	text-align: center;
	font-weight: bold;
}

.biodata-table td.label {
	font-weight: bold;
	white-space: nowrap;
	text-align: left;
}

.biodata-table td.value {
	text-align: left;
}
`;
}

export function renderCoverHTML(data: CoverPrintData): string {
	const custom = customDoc(data);
	const bgLogoSrc = data.showBgLogo !== false && custom.tampilkanWatermark
		? data.sekolah.bgLogoSrc || data.sekolah.logoSrc || getTutwuriBwDataUri()
		: null;

	const [headerBawaan1, headerBawaan2] = resolveNaunganHeaderLines(data.sekolah.naungan);
	const defaultKop = [headerBawaan1, headerBawaan2].filter(Boolean);
	const kopLines = custom.kopBaris.length ? custom.kopBaris : defaultKop;

	const namaMurid = formatUpper(data.murid.nama);
	const nisn = data.murid.nisn ?? null;
	const nis = data.murid.nis ?? null;
	const nisnNis = [nisn, nis].filter(Boolean).join(' / ') || FALLBACK;

	const logoImgSrc = data.sekolah.logoSrc || getTutwuriDataUri();

	const jenjang = getSchoolJenjang(data);
	const alamat = data.sekolah.alamat;

	return `<!DOCTYPE html>
<html lang="id">
<head>
<meta charset="UTF-8">
<style>
${sharedStyles()}
${coverStyles()}
</style>
</head>
<body>
<div class="cover-page">
	<div class="cover-section top">
		<div class="cover-title">${formatValue(custom.judul || 'LAPORAN')}</div>
		<div class="cover-subtitle">${formatValue(custom.subjudul || 'HASIL BELAJAR MURID')}</div>
		<div class="cover-school-name">${formatUpper(custom.kopNama || data.sekolah.nama)}</div>
	</div>

	<div class="cover-section middle">
		${custom.tampilkanLogo ? `<img src="${escHtml(logoImgSrc)}" alt="Logo" class="cover-logo">` : ''}
	</div>

	<div class="cover-section bottom" style="gap:3mm">
		<div style="text-align:center">
			<div style="font-size:13pt;margin-bottom:1mm">Nama Murid</div>
			<div style="border:2px solid #000;padding:3mm 8mm;font-size:13pt;font-weight:bold;text-align:center;min-width:120mm">${namaMurid}</div>
		</div>
		<div style="text-align:center">
			<div style="font-size:13pt;margin-bottom:1mm">NISN / NIS</div>
			<div style="border:2px solid #000;padding:3mm 8mm;font-size:13pt;font-weight:bold;text-align:center;min-width:120mm">${nisnNis}</div>
		</div>
		${kopLines
			.map(
				(line, index) =>
					`<div class="cover-bottom-line"${index === 0 ? ' style="margin-top:5mm"' : ''}>${escHtml(line)}</div>`
			)
			.join('\n\t\t')}
	</div>
</div>

<div class="page-break"></div>

<div class="biodata-page">
	${bgLogoSrc ? `<img src="${escHtml(bgLogoSrc)}" alt="Watermark" class="watermark-cover">` : ''}
	<div class="biodata-title">${formatValue(custom.judul || 'LAPORAN')}</div>
	<div class="biodata-subtitle">${formatValue(custom.subjudul || 'HASIL BELAJAR MURID')}</div>
	${jenjang ? `<div class="biodata-jenjang">${jenjang}</div>` : ''}

	<table class="biodata-table">
		<tr>
			<td class="label">Nama Sekolah</td>
			<td class="colon">:</td>
			<td class="value">${formatUpper(custom.kopNama || data.sekolah.nama)}</td>
		</tr>
		<tr>
			<td class="label">NPSN</td>
			<td class="colon">:</td>
			<td class="value">${formatValue(data.sekolah.npsn)}</td>
		</tr>
		<tr>
			<td class="label">Alamat Sekolah</td>
			<td class="colon">:</td>
			<td class="value">${formatValue(custom.kopAlamat || alamat.jalan)}</td>
		</tr>
		<tr>
			<td class="label">Kode Pos</td>
			<td class="colon">:</td>
			<td class="value">${formatValue(alamat.kodePos)}</td>
		</tr>
		<tr>
			<td class="label">Desa / Kelurahan</td>
			<td class="colon">:</td>
			<td class="value">${formatValue(alamat.desa)}</td>
		</tr>
		<tr>
			<td class="label">Kecamatan</td>
			<td class="colon">:</td>
			<td class="value">${formatValue(alamat.kecamatan)}</td>
		</tr>
		<tr>
			<td class="label">Kabupaten / Kota</td>
			<td class="colon">:</td>
			<td class="value">${formatValue(alamat.kabupaten)}</td>
		</tr>
		<tr>
			<td class="label">Provinsi</td>
			<td class="colon">:</td>
			<td class="value">${formatValue(alamat.provinsi)}</td>
		</tr>
		<tr>
			<td class="label">Website</td>
			<td class="colon">:</td>
			<td class="value">${formatValue(data.sekolah.website)}</td>
		</tr>
		<tr>
			<td class="label">E-mail</td>
			<td class="colon">:</td>
			<td class="value">${formatValue(data.sekolah.email)}</td>
		</tr>
	</table>
	${custom.catatan ? `<div class="custom-note">${formatValue(custom.catatan)}</div>` : ''}
</div>

</body>
</html>`;
}
