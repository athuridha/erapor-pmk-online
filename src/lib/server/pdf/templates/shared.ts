import { tutwuriBwDataUri } from '../../bundled-assets';

export function getTutwuriBwDataUri(): string {
	// Di-inline lewat bundle (bundled-assets) — bebas filesystem saat runtime.
	return tutwuriBwDataUri;
}

export function sharedStyles(): string {
	return `
.document-logo {
	width: 17mm;
	height: 17mm;
	object-fit: contain;
	display: block;
	margin: 0 auto 2mm;
}

.document-kop-line {
	text-align: center;
}
* {
	margin: 0;
	padding: 0;
	box-sizing: border-box;
}

@page {
	size: A4 portrait;
	margin: 20mm;
}

html, body {
	height: 100%;
}

body {
	font-family: Helvetica, Arial, sans-serif;
	font-size: 12pt;
	color: #000;
	line-height: 1.4;
}

.page-break {
	page-break-before: always;
}

.text-center { text-align: center; }
.text-left { text-align: left; }
.text-right { text-align: right; }

.font-bold { font-weight: bold; }
.font-normal { font-weight: normal; }
.uppercase { text-transform: uppercase; }

table {
	border-collapse: collapse;
	width: 100%;
}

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
`;
}

export const FALLBACK = '\u2014';

export interface CustomCetakDoc {
	judul: string;
	subjudul: string;
	kopNama: string;
	kopAlamat: string;
	kopBaris: string[];
	kopBaris1: string;
	kopBaris2: string;
	catatan: string;
	tampilkanFoto: boolean;
	tampilkanLogo: boolean;
	tampilkanLogoPemda: boolean;
	tampilkanNamaPemda: boolean;
	tampilkanWatermark: boolean;
	tampilkanPkl: boolean;
	labelMengetahui: string;
	piagamLabelSebagai: string;
	piagamTeksCapaian: string;
	piagamMotivasi: string | null;
	piagamLabelWali: string;
	piagamTampilkanKop: boolean;
	piagamTampilkanAlamat: boolean;
	piagamTampilkanRataRata: boolean;
	piagamTampilkanBg: boolean;
}

/**
 * Ambil pengaturan kustomisasi cetak yang menempel di data cetak.
 * Semua field opsional: template lama tetap aman kalau data tidak memuatnya.
 */
export function customDoc(data: unknown): CustomCetakDoc {
	const raw = (data as { custom?: Record<string, unknown> } | null)?.custom ?? {};
	const teks = (raw.teks ?? {}) as {
		labelMengetahui?: string;
		tampilkanFoto?: boolean;
		tampilkanLogo?: boolean;
		tampilkanLogoPemda?: boolean;
		tampilkanNamaPemda?: boolean;
		tampilkanWatermark?: boolean;
		tampilkanPkl?: boolean;
		piagamLabelSebagai?: string;
		piagamTeksCapaian?: string;
		piagamMotivasi?: string;
		piagamLabelWali?: string;
		piagamTampilkanKop?: boolean;
		piagamTampilkanAlamat?: boolean;
		piagamTampilkanRataRata?: boolean;
		piagamTampilkanBg?: boolean;
	};
	const legacy1 = typeof raw.kopBaris1 === 'string' ? raw.kopBaris1 : '';
	const legacy2 = typeof raw.kopBaris2 === 'string' ? raw.kopBaris2 : '';
	const lines = Array.isArray(raw.kopBaris)
		? raw.kopBaris
				.filter((line): line is string => typeof line === 'string')
				.map((line) => line.trim())
				.filter(Boolean)
		: [legacy1, legacy2].map((line) => line.trim()).filter(Boolean);
	return {
		judul: typeof raw.judul === 'string' ? raw.judul : '',
		subjudul: typeof raw.subjudul === 'string' ? raw.subjudul : '',
		kopNama: typeof raw.kopNama === 'string' ? raw.kopNama : '',
		kopAlamat: typeof raw.kopAlamat === 'string' ? raw.kopAlamat : '',
		kopBaris: lines,
		kopBaris1: lines[0] ?? '',
		kopBaris2: lines[1] ?? '',
		catatan: typeof raw.catatan === 'string' ? raw.catatan : '',
		tampilkanFoto:
			typeof raw.tampilkanFoto === 'boolean' ? raw.tampilkanFoto : teks.tampilkanFoto !== false,
		tampilkanLogo:
			typeof raw.tampilkanLogo === 'boolean' ? raw.tampilkanLogo : teks.tampilkanLogo !== false,
		tampilkanLogoPemda:
			typeof raw.tampilkanLogoPemda === 'boolean'
				? raw.tampilkanLogoPemda
				: teks.tampilkanLogoPemda === true,
		tampilkanNamaPemda:
			typeof raw.tampilkanNamaPemda === 'boolean'
				? raw.tampilkanNamaPemda
				: teks.tampilkanNamaPemda === true,
		tampilkanWatermark:
			typeof raw.tampilkanWatermark === 'boolean'
				? raw.tampilkanWatermark
				: teks.tampilkanWatermark !== false,
		tampilkanPkl:
			typeof raw.tampilkanPkl === 'boolean' ? raw.tampilkanPkl : teks.tampilkanPkl !== false,
		labelMengetahui: teks.labelMengetahui || 'Mengetahui',
		piagamLabelSebagai:
			typeof teks.piagamLabelSebagai === 'string' ? teks.piagamLabelSebagai : 'SEBAGAI',
		piagamTeksCapaian: typeof teks.piagamTeksCapaian === 'string' ? teks.piagamTeksCapaian : '',
		piagamMotivasi: typeof teks.piagamMotivasi === 'string' ? teks.piagamMotivasi : null,
		piagamLabelWali: typeof teks.piagamLabelWali === 'string' ? teks.piagamLabelWali : 'Wali Kelas',
		piagamTampilkanKop: teks.piagamTampilkanKop !== false,
		piagamTampilkanAlamat: teks.piagamTampilkanAlamat !== false,
		piagamTampilkanRataRata: teks.piagamTampilkanRataRata !== false,
		piagamTampilkanBg: teks.piagamTampilkanBg !== false
	};
}

// Escape a string for safe interpolation into an HTML template. Used before any
// user-supplied text is placed into a template's text node or a double-quoted
// attribute, preventing stored-HTML injection.
export function escHtml(val: string | number | null | undefined): string {
	if (val === null || val === undefined) return '';
	return String(val)
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;')
		.replace(/'/g, '&#39;');
}

export function formatValue(val: string | number | null | undefined): string {
	if (val === null || val === undefined || val === '') return FALLBACK;
	return escHtml(val);
}

export function formatUpper(val: string | null | undefined): string {
	if (val === null || val === undefined || val === '') return FALLBACK;
	// Uppercase the raw value first, then escape, so HTML entities like ``&amp;``
	// are not uppercased into ``&AMP;``.
	return escHtml(String(val).toUpperCase());
}
