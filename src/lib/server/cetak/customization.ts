/**
 * Kustomisasi cetak: teks, gambar, dan jarak/layout untuk dokumen PDF.
 *
 * Pengaturan disimpan sebagai satu JSON di `app_meta` (key `cetak.custom`)
 * dengan referensi URL untuk gambar yang disimpan di Blob.
 */

import { eq, sql } from 'drizzle-orm';
import { deleteBlobFile } from '$lib/server/blob-storage';
import { piagamFontDataUris } from '$lib/server/bundled-assets';
import db from '$lib/server/db';
import { tableAppMeta } from '$lib/server/db/schema';

export const DOKUMEN_CETAK = [
	'cover',
	'biodata',
	'rapor',
	'piagam',
	'buku-induk',
	'transkrip-nilai',
	'rapor-program-unggulan',
	'daftar-hadir-rapor'
] as const;
export type DokumenCetak = (typeof DOKUMEN_CETAK)[number];

export const LABEL_DOKUMEN: Record<DokumenCetak, string> = {
	cover: 'Cover',
	biodata: 'Biodata Murid',
	rapor: 'Rapor',
	piagam: 'Piagam',
	'buku-induk': 'Buku Induk',
	'transkrip-nilai': 'Transkrip Nilai',
	'rapor-program-unggulan': 'Rapor Program Unggulan',
	'daftar-hadir-rapor': 'Daftar Hadir Pengambilan Rapor'
};

export interface CustomLayout {
	/** Margin halaman, contoh "20mm". */
	margin: string;
	/** Ukuran font dasar, contoh "11pt". */
	fontSize: string;
	/** Jarak antar baris, contoh "1.4". */
	lineHeight: string;
	/** Lebar logo kop, contoh "70px". */
	logoWidth: string;
	/** Lebar logo khusus halaman cover, contoh "55mm". */
	coverLogoWidth: string;
	/** Lebar watermark, contoh "45%". */
	watermarkWidth: string;
	/** Opasitas watermark 0-1. */
	watermarkOpacity: number;
	/** Padding sel tabel (px). Kosong = pakai padding bawaan template. */
	cellPadding: string;
	/** Jarak antar bagian cover (top/middle/bottom), contoh "10mm". Kosong = tidak ada jarak. */
	coverSectionGap: string;
	/** Padding atas piagam landscape, contoh "12mm". */
	piagamPaddingTop: string;
	/** Padding bawah piagam landscape, contoh "24mm". */
	piagamPaddingBottom: string;
	/** Padding kiri-kanan piagam landscape, contoh "20mm". */
	piagamPaddingX: string;
	/** Ukuran logo header piagam, contoh "20mm". */
	piagamLogoSize: string;
	/** Ukuran font judul piagam, contoh "24pt". */
	piagamTitleSize: string;
	/** Ukuran font nama penerima piagam, contoh "20pt". */
	piagamNameSize: string;
	/** Ukuran font label peringkat piagam, contoh "18pt". */
	piagamRankSize: string;
	/** Tinggi ruang tanda tangan piagam, contoh "15mm". */
	piagamTtdGap: string;
	/** Jarak samping footer tanda tangan piagam, contoh "24mm". */
	piagamFooterPaddingX: string;
	/** Opasitas background piagam 0-1. */
	piagamBgOpacity: number;
	/** Warna teks utama piagam (hex), contoh "#000000". */
	piagamTextColor: string;
}

export interface CustomGambar {
	kopDokumen: Partial<Record<DokumenCetak, string>>;
	/** Logo kop (data URL). */
	logo: string | null;
	logoDokumen: Partial<Record<DokumenCetak, string>>;
	/** Gambar watermark (Blob URL atau data URL lama). */
	watermark: string | null;
	watermarkDokumen: Partial<Record<DokumenCetak, string>>;
	piagamBg?: Partial<Record<'1' | '2', string>>;
}

export interface CustomTeks {
	/** Nama sekolah pada kop (kosong = pakai data master sekolah). */
	namaSekolah: string;
	/** NPSN pada kop (kosong = pakai data master sekolah). */
	npsn: string;
	/** Teks jenjang di halaman Cover (kosong = pakai data master sekolah). */
	jenjang: string;
	/** Alamat sekolah satu baris pada kop (kosong = pakai data master sekolah). */
	alamat: string;
	/** Rincian alamat jalan pada Cover biodata sekolah. */
	alamatJalan: string;
	/** Kode pos sekolah pada Cover biodata sekolah. */
	kodePos: string;
	/** Desa / Kelurahan pada Cover biodata sekolah. */
	desa: string;
	/** Kecamatan pada Cover biodata sekolah. */
	kecamatan: string;
	/** Kabupaten / Kota pada Cover biodata sekolah. */
	kabupaten: string;
	/** Provinsi pada Cover biodata sekolah. */
	provinsi: string;
	/** Website sekolah pada Cover biodata sekolah. */
	website: string;
	/** Email sekolah pada kop (kosong = pakai data master sekolah). */
	email: string;
	/** Kota penutup (kosong = pakai data master sekolah). */
	kota: string;
	/** Label sebelum tanda tangan kepala sekolah. */
	labelMengetahui: string;
	/** Tanggal penutup manual (kosong = tanggal rapor/bagi rapor). */
	tanggal: string;
	/** Judul tiap dokumen. */
	judul: Record<DokumenCetak, string>;
	/** Subjudul tiap dokumen. */
	subjudul: Record<DokumenCetak, string>;
	/** Baris kop tiap dokumen (mis. nama Kementerian, REPUBLIK INDONESIA). */
	kopBaris: Record<DokumenCetak, string[]>;
	/** Catatan kaki tiap dokumen. */
	catatan: Record<DokumenCetak, string>;
	/** Tampilkan foto murid. */
	tampilkanFoto: boolean;
	/** Tampilkan logo di kop dokumen. */
	tampilkanLogo: boolean;
	/** Tampilkan logo Pemda di sisi kiri kop (opsional, default mati). */
	tampilkanLogoPemda: boolean;
	/** Tampilkan nama Pemda/Dinas di atas nama sekolah pada kop (opsional, default mati). */
	tampilkanNamaPemda: boolean;
	/** Tampilkan watermark. */
	tampilkanWatermark: boolean;
	/** Tampilkan tabel nilai PKL di rapor semester. */
	tampilkanPkl: boolean;
	/** Label penghubung di piagam (mis. SEBAGAI). */
	piagamLabelSebagai: string;
	/** Kalimat capaian piagam kustom (kosong = bawaan template). */
	piagamTeksCapaian: string;
	/** Kalimat motivasi piagam (kosong = disembunyikan). */
	piagamMotivasi: string;
	/** Label jabatan penandatangan kanan di piagam (default Wali Kelas). */
	piagamLabelWali: string;
	/** Tampilkan kop surat & garis pada piagam Template 1. */
	piagamTampilkanKop: boolean;
	/** Tampilkan alamat & kontak pada kop piagam Template 1. */
	piagamTampilkanAlamat: boolean;
	/** Tampilkan nilai rata-rata di kalimat capaian piagam. */
	piagamTampilkanRataRata: boolean;
	/** Tampilkan background piagam. */
	piagamTampilkanBg: boolean;
}

export interface CustomDocumentStyle {
	kopSource: 'template' | 'custom';
	kopWidth: number;
	kopNama: string;
	kopAlamat: string;
	kopLogoSize: number | null;
	logoSource: 'template' | 'global' | 'custom' | 'none';
	marginTop: number | null;
	marginRight: number | null;
	marginBottom: number | null;
	marginLeft: number | null;
	fontFamily: '' | 'sans' | 'serif';
	fontSize: number | null;
	lineHeight: number | null;
	titleSize: number | null;
	titleColor: string;
	tableHeaderColor: string;
	tableHeaderText: string;
	stripeRows: boolean;
	cellPadding: number | null;
	showPhoto: boolean | null;
	watermarkSource: 'global' | 'custom' | 'none';
	watermarkOpacity: number | null;
	watermarkMode: 'sized' | 'page';
	watermarkWidth: number | null;
	watermarkHeight: number | null;
	watermarkX: number | null;
	watermarkY: number | null;
}

export interface CustomCetak {
	perDokumen: Record<DokumenCetak, CustomDocumentStyle>;
	layout: CustomLayout;
	teks: CustomTeks;
	gambar: CustomGambar;
}

const META_KEY = 'cetak.custom';

export const DEFAULT_JUDUL: Record<DokumenCetak, string> = {
	cover: 'LAPORAN',
	biodata: 'IDENTITAS MURID',
	rapor: 'LAPORAN HASIL BELAJAR',
	piagam: '',
	'buku-induk': 'BUKU INDUK PESERTA DIDIK',
	'transkrip-nilai': 'TRANSKRIP NILAI',
	'rapor-program-unggulan': 'PROGRAM UNGGULAN',
	'daftar-hadir-rapor': 'DAFTAR HADIR PENGAMBILAN RAPOR'
};

export const DEFAULT_SUBJUDUL: Record<DokumenCetak, string> = {
	cover: 'HASIL BELAJAR MURID',
	biodata: '',
	rapor: '(RAPOR)',
	piagam: '',
	'buku-induk': '',
	'transkrip-nilai': '',
	'rapor-program-unggulan': '',
	'daftar-hadir-rapor': ''
};

const DEFAULT_DOCUMENT_STYLE: CustomDocumentStyle = {
	kopSource: 'template',
	kopWidth: 100,
	kopNama: '',
	kopAlamat: '',
	kopLogoSize: null,
	logoSource: 'template',
	marginTop: null,
	marginRight: null,
	marginBottom: null,
	marginLeft: null,
	fontFamily: '',
	fontSize: null,
	lineHeight: null,
	titleSize: null,
	titleColor: '',
	tableHeaderColor: '',
	tableHeaderText: '',
	stripeRows: false,
	cellPadding: null,
	showPhoto: null,
	watermarkSource: 'global',
	watermarkOpacity: null,
	watermarkMode: 'sized',
	watermarkWidth: null,
	watermarkHeight: null,
	watermarkX: null,
	watermarkY: null
};

function documentStyles(
	input?: Partial<CustomCetak['perDokumen']>,
	logoDokumen: CustomGambar['logoDokumen'] = {}
): CustomCetak['perDokumen'] {
	return Object.fromEntries(
		DOKUMEN_CETAK.map((doc) => {
			const value = input?.[doc];
			const savedSource = value?.logoSource;
			const logoSource = savedSource === 'template' || savedSource === 'global' || savedSource === 'custom' || savedSource === 'none'
				? savedSource : logoDokumen[doc] ? 'custom' : 'template';
			if (!value) return [doc, { ...DEFAULT_DOCUMENT_STYLE, logoSource }];
			return [
				doc,
				{
					kopSource: value.kopSource === 'custom' ? 'custom' : 'template',
					kopWidth: optionalNumber(value.kopWidth, 50, 100) ?? 100,
					kopNama: teks(value.kopNama).trim().slice(0, 160),
					kopAlamat: teks(value.kopAlamat).trim().slice(0, 500),
					kopLogoSize: optionalNumber(value.kopLogoSize, 8, doc === 'cover' ? 80 : 35),
					logoSource,
					marginTop: optionalNumber(value.marginTop, 5, 35),
					marginRight: optionalNumber(value.marginRight, 5, 35),
					marginBottom: optionalNumber(value.marginBottom, 5, 35),
					marginLeft: optionalNumber(value.marginLeft, 5, 35),
					fontFamily: value.fontFamily === 'sans' || value.fontFamily === 'serif' ? value.fontFamily : '',
					fontSize: optionalNumber(value.fontSize, 8, 20),
					lineHeight: optionalNumber(value.lineHeight, 1, 2.5, 10),
					titleSize: optionalNumber(value.titleSize, 10, 34),
					titleColor: safeHexColor(value.titleColor, ''),
					tableHeaderColor: safeHexColor(value.tableHeaderColor, ''),
					tableHeaderText: safeHexColor(value.tableHeaderText, ''),
					stripeRows: value.stripeRows === true,
					cellPadding: optionalNumber(value.cellPadding, 0, 12),
					showPhoto: typeof value.showPhoto === 'boolean' ? value.showPhoto : null,
					watermarkSource: value.watermarkSource === 'custom' || value.watermarkSource === 'none'
						? value.watermarkSource
						: 'global',
					watermarkOpacity: optionalNumber(value.watermarkOpacity, 0, 100),
					watermarkMode: value.watermarkMode === 'page' ? 'page' : 'sized',
					watermarkWidth: optionalNumber(value.watermarkWidth, 10, 100),
					watermarkHeight: optionalNumber(value.watermarkHeight, 10, 100),
					watermarkX: optionalNumber(value.watermarkX, 20, 80),
					watermarkY: optionalNumber(value.watermarkY, 20, 80)
				} satisfies CustomDocumentStyle
			];
		})
	) as CustomCetak['perDokumen'];
}

function optionalNumber(value: unknown, min: number, max: number, precision = 1): number | null {
	if (typeof value !== 'number' || !Number.isFinite(value)) return null;
	return Math.min(max, Math.max(min, Math.round(value * precision) / precision));
}

export const DEFAULT_CUSTOM_CETAK: CustomCetak = {
	perDokumen: documentStyles(),
	layout: {
		margin: '20mm',
		fontSize: '11pt',
		lineHeight: '1.4',
		logoWidth: '70px',
		coverLogoWidth: '55mm',
		watermarkWidth: '45%',
		watermarkOpacity: 0.12,
		cellPadding: '',
		coverSectionGap: '',
		piagamPaddingTop: '12mm',
		piagamPaddingBottom: '24mm',
		piagamPaddingX: '20mm',
		piagamLogoSize: '20mm',
		piagamTitleSize: '24pt',
		piagamNameSize: '20pt',
		piagamRankSize: '18pt',
		piagamTtdGap: '15mm',
		piagamFooterPaddingX: '24mm',
		piagamBgOpacity: 0.6,
		piagamTextColor: '#000000'
	},
	teks: {
		namaSekolah: '',
		npsn: '',
		jenjang: '',
		alamat: '',
		alamatJalan: '',
		kodePos: '',
		desa: '',
		kecamatan: '',
		kabupaten: '',
		provinsi: '',
		website: '',
		email: '',
		kota: '',
		labelMengetahui: 'Mengetahui',
		tanggal: '',
		judul: { ...DEFAULT_JUDUL },
		subjudul: { ...DEFAULT_SUBJUDUL },
		kopBaris: {
			cover: [],
			biodata: [],
			rapor: [],
			piagam: [],
			'buku-induk': [],
			'transkrip-nilai': [],
			'rapor-program-unggulan': [],
			'daftar-hadir-rapor': []
		},
		catatan: {
			cover: '',
			biodata: '',
			rapor: '',
			piagam: '',
			'buku-induk': '',
			'transkrip-nilai': '',
			'rapor-program-unggulan': '',
			'daftar-hadir-rapor': ''
		},
		tampilkanFoto: true,
		tampilkanLogo: true,
		tampilkanLogoPemda: false,
		tampilkanNamaPemda: false,
		tampilkanWatermark: true,
		tampilkanPkl: true,
		piagamLabelSebagai: 'SEBAGAI',
		piagamTeksCapaian: '',
		piagamMotivasi:
			'Semoga prestasi yang diraih menjadi motivasi untuk meraih kesuksesan di masa yang akan datang.',
		piagamLabelWali: 'Wali Kelas',
		piagamTampilkanKop: true,
		piagamTampilkanAlamat: true,
		piagamTampilkanRataRata: true,
		piagamTampilkanBg: true
	},
	gambar: {
		kopDokumen: {},
		logo: null,
		logoDokumen: {},
		watermark: null,
		watermarkDokumen: {}
	}
};

function teks(value: unknown, fallback = ''): string {
	if (typeof value !== 'string') return fallback;
	return value;
}

function bool(value: unknown, fallback: boolean): boolean {
	if (typeof value === 'boolean') return value;
	if (value === '1' || value === 'true') return true;
	if (value === '0' || value === 'false') return false;
	return fallback;
}

const SAFE_CSS_LEN_RE =
	/^(?:\d{1,3}(?:\.\d{1,2})?(?:mm|px|pt|cm|em|rem|%)|0)(?:\s+(?:\d{1,3}(?:\.\d{1,2})?(?:mm|px|pt|cm|em|rem|%)|0)){0,3}$/;
const SAFE_CSS_LINE_RE = /^\d{1,2}(?:\.\d{1,2})?(?:mm|px|pt|cm|em|rem|%)?$/;
const SAFE_RASTER_DATA_URI_RE = /^data:image\/(?:png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/i;
const SAFE_HEX_COLOR_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

function cssLen(value: unknown, fallback: string, allowEmpty = false): string {
	if (typeof value !== 'string') return fallback;
	const trimmed = value.trim();
	if (!trimmed && allowEmpty) return '';
	return SAFE_CSS_LEN_RE.test(trimmed) ? trimmed : fallback;
}

function cssLineHeight(value: unknown, fallback: string): string {
	if (typeof value !== 'string') return fallback;
	const trimmed = value.trim();
	return SAFE_CSS_LINE_RE.test(trimmed) ? trimmed : fallback;
}

export function isCustomCetakBlobUrl(value: string): boolean {
	return /^https:\/\/[a-z0-9]+\.public\.blob\.vercel-storage\.com\/cetak-custom\/(kop|logo|watermark|piagam-[12])-[a-z0-9-]+\.(png|jpg|webp)$/i.test(
		value
	);
}

export function safeRasterSource(value: unknown): string | null {
	if (typeof value !== 'string') return null;
	const trimmed = value.trim();
	return SAFE_RASTER_DATA_URI_RE.test(trimmed) || isCustomCetakBlobUrl(trimmed) ? trimmed : null;
}

function documentRasterSources(input: Partial<Record<DokumenCetak, string>> | undefined) {
	return Object.fromEntries(
		DOKUMEN_CETAK.flatMap((doc) => {
			const source = safeRasterSource(input?.[doc]);
			return source ? [[doc, source]] : [];
		})
	);
}

function safeHexColor(value: unknown, fallback: string): string {
	if (typeof value !== 'string') return fallback;
	const trimmed = value.trim();
	return SAFE_HEX_COLOR_RE.test(trimmed) ? trimmed : fallback;
}

function nomor(value: unknown, fallback: number, min: number, max: number): number {
	const parsed = Number(value);
	if (!Number.isFinite(parsed)) return fallback;
	return Math.min(max, Math.max(min, parsed));
}

/** Gabungkan nilai tersimpan dengan default agar field baru tetap punya nilai. */
export function normalisasiCustomCetak(input: unknown): CustomCetak {
	const raw = (input ?? {}) as Partial<CustomCetak>;
	const layout = (raw.layout ?? {}) as Partial<CustomLayout>;
	const teksRaw = (raw.teks ?? {}) as Partial<CustomTeks> & {
		kopBaris1?: Record<string, unknown>;
		kopBaris2?: Record<string, unknown>;
	};
	const gambar = (raw.gambar ?? {}) as Partial<CustomGambar>;
	const logoDokumen = documentRasterSources(gambar.logoDokumen);

	const judul = { ...DEFAULT_JUDUL };
	const subjudul = { ...DEFAULT_SUBJUDUL };
	const kopBaris: Record<DokumenCetak, string[]> = {
		cover: [],
		biodata: [],
		rapor: [],
		piagam: [],
		'buku-induk': [],
		'transkrip-nilai': [],
		'rapor-program-unggulan': [],
		'daftar-hadir-rapor': []
	};
	const catatan: Record<DokumenCetak, string> = {
		cover: '',
		biodata: '',
		rapor: '',
		piagam: '',
		'buku-induk': '',
		'transkrip-nilai': '',
		'rapor-program-unggulan': '',
		'daftar-hadir-rapor': ''
	};
	for (const doc of DOKUMEN_CETAK) {
		// Judul/subjudul kosong berarti pakai bawaan template.
		judul[doc] = teks(teksRaw.judul?.[doc]).trim() || DEFAULT_JUDUL[doc];
		subjudul[doc] = teks(teksRaw.subjudul?.[doc]).trim() || DEFAULT_SUBJUDUL[doc];
		const rawLines = teksRaw.kopBaris?.[doc];
		if (Array.isArray(rawLines)) {
			kopBaris[doc] = rawLines
				.filter((line): line is string => typeof line === 'string')
				.map((line) => line.trim())
				.filter(Boolean);
		} else {
			// Migrasi data lama (kopBaris1/kopBaris2) menjadi array.
			kopBaris[doc] = [teks(teksRaw.kopBaris1?.[doc]), teks(teksRaw.kopBaris2?.[doc])]
				.map((line) => line.trim())
				.filter(Boolean);
		}
		catatan[doc] = teks(teksRaw.catatan?.[doc], '');
	}

	return {
		perDokumen: documentStyles(raw.perDokumen, logoDokumen),
		layout: {
			margin: cssLen(layout.margin, DEFAULT_CUSTOM_CETAK.layout.margin),
			fontSize: cssLen(layout.fontSize, DEFAULT_CUSTOM_CETAK.layout.fontSize),
			lineHeight: cssLineHeight(layout.lineHeight, DEFAULT_CUSTOM_CETAK.layout.lineHeight),
			logoWidth: cssLen(layout.logoWidth, DEFAULT_CUSTOM_CETAK.layout.logoWidth),
			coverLogoWidth: cssLen(layout.coverLogoWidth, DEFAULT_CUSTOM_CETAK.layout.coverLogoWidth),
			watermarkWidth: cssLen(layout.watermarkWidth, DEFAULT_CUSTOM_CETAK.layout.watermarkWidth),
			watermarkOpacity: nomor(
				layout.watermarkOpacity,
				DEFAULT_CUSTOM_CETAK.layout.watermarkOpacity,
				0,
				1
			),
			cellPadding: cssLen(layout.cellPadding, '', true),
			coverSectionGap: cssLen(layout.coverSectionGap, '', true),
			piagamPaddingTop: cssLen(
				layout.piagamPaddingTop,
				DEFAULT_CUSTOM_CETAK.layout.piagamPaddingTop
			),
			piagamPaddingBottom: cssLen(
				layout.piagamPaddingBottom,
				DEFAULT_CUSTOM_CETAK.layout.piagamPaddingBottom
			),
			piagamPaddingX: cssLen(layout.piagamPaddingX, DEFAULT_CUSTOM_CETAK.layout.piagamPaddingX),
			piagamLogoSize: cssLen(layout.piagamLogoSize, DEFAULT_CUSTOM_CETAK.layout.piagamLogoSize),
			piagamTitleSize: cssLen(layout.piagamTitleSize, DEFAULT_CUSTOM_CETAK.layout.piagamTitleSize),
			piagamNameSize: cssLen(layout.piagamNameSize, DEFAULT_CUSTOM_CETAK.layout.piagamNameSize),
			piagamRankSize: cssLen(layout.piagamRankSize, DEFAULT_CUSTOM_CETAK.layout.piagamRankSize),
			piagamTtdGap: cssLen(layout.piagamTtdGap, DEFAULT_CUSTOM_CETAK.layout.piagamTtdGap),
			piagamFooterPaddingX: cssLen(
				layout.piagamFooterPaddingX,
				DEFAULT_CUSTOM_CETAK.layout.piagamFooterPaddingX
			),
			piagamBgOpacity: nomor(
				layout.piagamBgOpacity,
				DEFAULT_CUSTOM_CETAK.layout.piagamBgOpacity,
				0,
				1
			),
			piagamTextColor: safeHexColor(
				layout.piagamTextColor,
				DEFAULT_CUSTOM_CETAK.layout.piagamTextColor
			)
		},
		teks: {
			namaSekolah: teks(teksRaw.namaSekolah),
			npsn: teks(teksRaw.npsn),
			jenjang: teks(teksRaw.jenjang),
			alamat: teks(teksRaw.alamat),
			alamatJalan: teks(teksRaw.alamatJalan),
			kodePos: teks(teksRaw.kodePos),
			desa: teks(teksRaw.desa),
			kecamatan: teks(teksRaw.kecamatan),
			kabupaten: teks(teksRaw.kabupaten),
			provinsi: teks(teksRaw.provinsi),
			website: teks(teksRaw.website),
			email: teks(teksRaw.email),
			kota: teks(teksRaw.kota),
			labelMengetahui: teks(teksRaw.labelMengetahui, DEFAULT_CUSTOM_CETAK.teks.labelMengetahui),
			tanggal: teks(teksRaw.tanggal),
			judul,
			subjudul,
			kopBaris,
			catatan,
			tampilkanFoto: bool(teksRaw.tampilkanFoto, true),
			tampilkanLogo: bool(teksRaw.tampilkanLogo, true),
			tampilkanLogoPemda: bool(teksRaw.tampilkanLogoPemda, false),
			tampilkanNamaPemda: bool(teksRaw.tampilkanNamaPemda, false),
			tampilkanWatermark: bool(teksRaw.tampilkanWatermark, true),
			tampilkanPkl: bool(teksRaw.tampilkanPkl, true),
			piagamLabelSebagai:
				typeof teksRaw.piagamLabelSebagai === 'string'
					? teksRaw.piagamLabelSebagai
					: DEFAULT_CUSTOM_CETAK.teks.piagamLabelSebagai,
			piagamTeksCapaian: teks(
				teksRaw.piagamTeksCapaian,
				DEFAULT_CUSTOM_CETAK.teks.piagamTeksCapaian
			),
			piagamMotivasi:
				typeof teksRaw.piagamMotivasi === 'string'
					? teksRaw.piagamMotivasi
					: DEFAULT_CUSTOM_CETAK.teks.piagamMotivasi,
			piagamLabelWali:
				typeof teksRaw.piagamLabelWali === 'string'
					? teksRaw.piagamLabelWali
					: DEFAULT_CUSTOM_CETAK.teks.piagamLabelWali,
			piagamTampilkanKop: bool(
				teksRaw.piagamTampilkanKop,
				DEFAULT_CUSTOM_CETAK.teks.piagamTampilkanKop
			),
			piagamTampilkanAlamat: bool(
				teksRaw.piagamTampilkanAlamat,
				DEFAULT_CUSTOM_CETAK.teks.piagamTampilkanAlamat
			),
			piagamTampilkanRataRata: bool(
				teksRaw.piagamTampilkanRataRata,
				DEFAULT_CUSTOM_CETAK.teks.piagamTampilkanRataRata
			),
			piagamTampilkanBg: bool(
				teksRaw.piagamTampilkanBg,
				DEFAULT_CUSTOM_CETAK.teks.piagamTampilkanBg
			)
		},
		gambar: {
			kopDokumen: documentRasterSources(gambar.kopDokumen),
			logo: safeRasterSource(gambar.logo),
			logoDokumen,
			watermark: safeRasterSource(gambar.watermark),
			watermarkDokumen: documentRasterSources(gambar.watermarkDokumen),
			piagamBg: Object.fromEntries(
				(['1', '2'] as const).flatMap((template) => {
					const source = safeRasterSource(gambar.piagamBg?.[template]);
					return source ? [[template, source]] : [];
				})
			)
		}
	};
}

/** Baca pengaturan kustomisasi cetak dari `app_meta`. */
export async function loadCustomCetak(): Promise<CustomCetak> {
	try {
		const row = await db.query.tableAppMeta.findFirst({ where: eq(tableAppMeta.key, META_KEY) });
		if (!row?.value) return normalisasiCustomCetak({});
		return normalisasiCustomCetak(JSON.parse(row.value));
	} catch (error) {
		console.warn('[cetak-custom] gagal membaca pengaturan:', error);
		return normalisasiCustomCetak({});
	}
}

/** Simpan pengaturan kustomisasi cetak ke `app_meta`. */
export async function simpanCustomCetak(custom: CustomCetak): Promise<void> {
	const { layout, teks, perDokumen } = normalisasiCustomCetak(custom);
	const value = JSON.stringify({ layout, teks, perDokumen });
	const timestamp = new Date().toISOString();
	await db
		.insert(tableAppMeta)
		.values({ key: META_KEY, value, createdAt: timestamp, updatedAt: timestamp })
		.onConflictDoUpdate({
			target: tableAppMeta.key,
			set: {
				value: sql`json_set(${value}, '$.gambar', json(CASE WHEN json_valid(${tableAppMeta.value})
					THEN coalesce(json_extract(${tableAppMeta.value}, '$.gambar'), '{}') ELSE '{}' END))`,
				updatedAt: timestamp
			}
		});
}

export async function simpanGambarCetak(
	jenis: 'logo' | 'watermark' | 'kop',
	source: string | null,
	doc?: DokumenCetak
) {
	if (jenis === 'kop' && doc !== 'rapor-program-unggulan') throw new Error('Dokumen tidak sesuai.');
	const documentField = `${jenis}Dokumen`;
	const sourceField = `${jenis}Source`;
	const field = doc ? `$.gambar.${documentField}."${doc}"` : `$.gambar.${jenis}`;
	const existing = await db
		.select({
			url: sql<string | null>`CASE WHEN json_valid(${tableAppMeta.value}) THEN
				CASE WHEN substr(json_extract(${tableAppMeta.value}, ${field}), 1, 8) = 'https://'
					THEN json_extract(${tableAppMeta.value}, ${field}) END
				END`
		})
		.from(tableAppMeta)
		.where(eq(tableAppMeta.key, META_KEY))
		.get();
	const timestamp = new Date().toISOString();
	const withImage = sql`json_set(CASE WHEN json_valid(${tableAppMeta.value})
		THEN ${tableAppMeta.value} ELSE '{}' END, ${field}, ${source})`;
	const updateSource = doc && (source || jenis === 'kop');
	const nextSource = source ? 'custom' : 'template';
	await db
		.insert(tableAppMeta)
		.values({
			key: META_KEY,
			value: JSON.stringify({
				gambar: doc ? { [documentField]: { [doc]: source } } : { [jenis]: source },
				...(updateSource && doc ? { perDokumen: { [doc]: { [sourceField]: nextSource } } } : {})
			}),
			createdAt: timestamp,
			updatedAt: timestamp
		})
		.onConflictDoUpdate({
			target: tableAppMeta.key,
			set: {
				value: updateSource
					? sql`json_set(${withImage}, ${`$.perDokumen."${doc}".${sourceField}`}, ${nextSource})`
					: withImage,
				updatedAt: timestamp
			}
		});
	if (existing?.url && existing.url !== source && isCustomCetakBlobUrl(existing.url)) {
		await deleteBlobFile(existing.url);
	}
}

function documentStyleCss(style: CustomDocumentStyle, doc: DokumenCetak): string {
	const rules: string[] = [];
	if (doc === 'rapor-program-unggulan' && style.kopSource === 'custom') {
		rules.push(`.pu-kop-image { width: ${style.kopWidth}%; }`);
	}
	if (style.kopLogoSize != null) {
		const size = `${style.kopLogoSize}mm`;
		if (doc === 'cover') {
			rules.push(`img.cover-logo { width: ${size}; }`);
		} else if (doc === 'piagam') {
			rules.push(`.header { grid-template-columns: ${size} 1fr ${size}; }
.header-logo { width: ${size}; height: ${size}; }
.t2-header-logo { height: ${size}; }`);
		} else if (doc === 'rapor-program-unggulan') {
			rules.push(`.kop-logo-col, .kop-logo-spacer { flex-basis: ${size}; width: ${size}; }
.pu-kop-logo { width: ${size}; height: ${size}; max-width: 100%; max-height: none; }`);
		} else if (doc === 'daftar-hadir-rapor' || doc === 'buku-induk' || doc === 'transkrip-nilai') {
			rules.push(`.kop-logo { width: ${size}; height: ${size}; }`);
		} else {
			rules.push(`img.document-logo { width: ${size}; height: ${size}; }`);
		}
	}
	const margins = [
		['top', style.marginTop],
		['right', style.marginRight],
		['bottom', style.marginBottom],
		['left', style.marginLeft]
	] as const;
	const edgeProperty = doc === 'piagam' ? 'padding' : 'margin';
	const edges = margins.flatMap(([side, value]) => value == null ? [] : [`${edgeProperty}-${side}: ${value}mm;`]).join(' ');
	if (edges) rules.push(`${doc === 'piagam' ? '.piagam-page, .piagam-page.has-bg' : '@page'} { ${edges} }`);
	if (doc === 'rapor-program-unggulan' && (style.marginTop != null || style.marginBottom != null)) {
		rules.push(`.pu-page { min-height: ${292 - (style.marginTop ?? 12) - (style.marginBottom ?? 12)}mm; }`);
	}
	if (doc === 'rapor-program-unggulan' && style.watermarkMode === 'page') {
		// Native print clips fixed content to the page margins. Move those margins
		// onto each student sheet when the watermark must reach the paper edges.
		rules.push(`@page { margin: 0; }
.pu-page { min-height: 292mm; box-decoration-break: clone;
	padding: ${style.marginTop ?? 12}mm ${style.marginRight ?? 16}mm ${style.marginBottom ?? 12}mm ${style.marginLeft ?? 16}mm; }
img.watermark { inset: 0; transform: none; width: 100% !important; height: 100%; object-fit: cover; }`);
	}
	if (style.fontFamily) {
		const serif = style.fontFamily === 'serif';
		const font = serif ? '"EB Garamond", serif' : 'Arial, "Open Sans", sans-serif';
		if (serif && doc !== 'piagam') {
			rules.push(`@font-face {
	font-family: "EB Garamond";
	src: url("${piagamFontDataUris['EBGaramond.woff2']}") format("woff2");
	font-weight: 400 700;
}`);
		}
		rules.push(`body, .piagam-page * { font-family: ${font} !important; }`);
	}
	if (style.fontSize != null || style.lineHeight != null) {
		const fontSize = style.fontSize == null ? '' : `font-size: ${style.fontSize}pt;`;
		const lineHeight = style.lineHeight == null ? '' : `line-height: ${style.lineHeight};`;
		rules.push(`body, table tbody, .identity-grid, .achievement-text, .motivation-text { ${fontSize} ${lineHeight} }`);
	}
	if (style.titleSize != null || style.titleColor) {
		rules.push(`
.cover-title, .biodata-title, .header-title, .doc-title, .title-main, .t2-title {
	${style.titleSize == null ? '' : `font-size: ${style.titleSize}pt !important;`}
	${style.titleColor ? `color: ${style.titleColor} !important;` : ''}
}`);
	}
	if (style.tableHeaderColor || style.tableHeaderText) {
		rules.push(`table thead th, table thead td {
	${style.tableHeaderColor ? `background-color: ${style.tableHeaderColor} !important;` : ''}
	${style.tableHeaderText ? `color: ${style.tableHeaderText} !important;` : ''}
}`);
	}
	if (style.stripeRows) {
		rules.push('table:has(thead) tbody tr:nth-child(even):not(.group-header) td { background-color: #f1f5f9; }');
	}
	if (style.cellPadding != null) {
		rules.push(`table td, table th { padding: ${style.cellPadding}px !important; }`);
	}
	if (style.watermarkOpacity != null) {
		rules.push(`img.watermark, img.watermark-cover { opacity: ${style.watermarkOpacity / 100} !important; }`);
	}
	if (doc === 'piagam' && style.watermarkMode === 'page') {
		rules.push('.piagam-page img.watermark { position: absolute; inset: 0; width: 100% !important; height: 100%; transform: none; object-fit: cover; }');
	}
	if (style.watermarkMode === 'sized') {
		const geometry = [
			['width', style.watermarkWidth],
			['height', style.watermarkHeight],
			['left', style.watermarkX],
			['top', style.watermarkY]
		] as const;
		const declarations = geometry
			.filter(([, value]) => value != null)
			.map(([property, value]) => `${property}: ${value}% !important;`)
			.join(' ');
		if (declarations) {
			rules.push(`img.watermark, img.watermark-cover { ${declarations} object-fit: contain; }`);
		}
	}
	return rules.join('\n');
}

/** CSS tambahan untuk mengatur jarak/layout seluruh dokumen cetak. */
export function customCss(custom: CustomCetak, docType?: string): string {
	const { layout } = custom;
	const padding = layout.cellPadding.trim();
	const coverGap = layout.coverSectionGap.trim();
	const isPiagam = docType === 'piagam';
	const isProgramUnggulan = docType === 'rapor-program-unggulan';
	return `
/* — kustomisasi cetak — */
${
	isPiagam || isProgramUnggulan
		? ''
		: `@page {
	margin: ${layout.margin};
}

body {
	font-size: ${layout.fontSize};
	line-height: ${layout.lineHeight};
}`
}

.custom-note {
	margin-top: ${isPiagam ? '2mm' : '8mm'};
	font-size: ${isPiagam ? '8.5pt' : '9pt'};
	text-align: center;
}

img.watermark,
img.watermark-cover {
	opacity: ${layout.watermarkOpacity} !important;
	width: ${layout.watermarkWidth} !important;
}

img.cover-logo {
	width: ${layout.coverLogoWidth};
	height: auto;
}

${
	isPiagam
		? `.piagam-page {
	color: ${layout.piagamTextColor};
}
.piagam-page.has-bg {
	padding: ${layout.piagamPaddingTop} ${layout.piagamPaddingX} ${layout.piagamPaddingBottom};
}
.piagam-bg {
	opacity: ${layout.piagamBgOpacity};
}
.header {
	grid-template-columns: ${layout.piagamLogoSize} 1fr ${layout.piagamLogoSize};
}
.header-logo {
	width: ${layout.piagamLogoSize};
	height: ${layout.piagamLogoSize};
}
.t2-header-logo {
	height: ${layout.piagamLogoSize};
}
.title-main,
.t2-title {
	font-size: ${layout.piagamTitleSize};
}
.murid-name,
.t2-murid-name {
	font-size: ${layout.piagamNameSize};
}
.ranking-label {
	font-size: ${layout.piagamRankSize};
}
.footer {
	padding: 0 ${layout.piagamFooterPaddingX};
}
.ttd-slot {
	height: ${layout.piagamTtdGap};
}
.ttd-img {
	max-height: ${layout.piagamTtdGap};
}`
		: `img.header-logo,
img.kop-logo {
	width: ${layout.logoWidth};
	height: auto;
}`
}
${coverGap ? `.cover-page { gap: ${coverGap}; }` : ''}
${padding ? `table td, table th { padding: ${padding} !important; }` : ''}
${docType && Object.hasOwn(custom.perDokumen, docType)
	? documentStyleCss(custom.perDokumen[docType as DokumenCetak], docType as DokumenCetak)
	: ''}
`;
}

/**
 * Bersihkan override identitas sekolah yang tersinkron langsung ke tabel
 * `sekolah` & `alamat` supaya data master selalu menjadi sumber tunggal.
 */
export function clearSchoolSyncCustomFields(
	custom: CustomCetak,
	options: { keepSingleLineAlamat?: boolean } = {}
): CustomCetak {
	return {
		...custom,
		teks: {
			...custom.teks,
			namaSekolah: '',
			npsn: '',
			jenjang: '',
			alamat: options.keepSingleLineAlamat ? custom.teks.alamat : '',
			alamatJalan: '',
			kodePos: '',
			desa: '',
			kecamatan: '',
			kabupaten: '',
			provinsi: '',
			website: '',
			email: '',
			kota: ''
		}
	};
}

/**
 * Terapkan teks/gambar kustom ke data cetak. Nilai kosong berarti pakai
 * data master sekolah, jadi tidak ada perubahan tampilan.
 */
export function resolveWatermark(
	custom: CustomCetak,
	sekolah: Record<string, unknown>,
	doc?: DokumenCetak
): string | null {
	const source = doc ? custom.perDokumen[doc].watermarkSource : 'global';
	if (source === 'none') return null;
	const fallback = custom.gambar.logo ??
		(typeof sekolah.bgLogoSrc === 'string' ? sekolah.bgLogoSrc : null);
	if (source === 'custom' && doc) {
		return custom.gambar.watermarkDokumen[doc] ?? fallback ??
			(typeof sekolah.logoSrc === 'string' ? sekolah.logoSrc :
				typeof sekolah.logoUrl === 'string' ? sekolah.logoUrl : null);
	}
	if (!custom.teks.tampilkanWatermark) return null;
	return custom.gambar.watermark ?? (doc === 'piagam' ? null : fallback);
}

export function terapkanCustom<T extends Record<string, unknown>>(
	data: T,
	custom: CustomCetak,
	docType: DokumenCetak,
	options: { explicitDraft?: boolean } = {}
): T {
	const hasil: Record<string, unknown> = { ...data };
	const sekolah = (hasil.sekolah ?? {}) as Record<string, unknown>;
	const overrideSekolah: Record<string, unknown> = { ...sekolah };
	const style = custom.perDokumen[docType];
	const explicitDraft = options.explicitDraft === true;

	if (custom.teks.namaSekolah.trim()) overrideSekolah.nama = custom.teks.namaSekolah.trim();
	if (custom.teks.npsn.trim()) overrideSekolah.npsn = custom.teks.npsn.trim();
	if (explicitDraft) {
		overrideSekolah.jenjangCustom = custom.teks.jenjang.trim() || null;
		overrideSekolah.website = custom.teks.website.trim() || null;
		overrideSekolah.email = custom.teks.email.trim() || null;
	} else {
		if (custom.teks.jenjang.trim()) overrideSekolah.jenjangCustom = custom.teks.jenjang.trim();
		if (custom.teks.website.trim()) overrideSekolah.website = custom.teks.website.trim();
		if (custom.teks.email.trim()) overrideSekolah.email = custom.teks.email.trim();
	}

	const existingAlamat = overrideSekolah.alamat;
	if (existingAlamat && typeof existingAlamat === 'object') {
		const prev = existingAlamat as Record<string, unknown>;
		overrideSekolah.alamat = explicitDraft
			? {
					...prev,
					jalan: custom.teks.alamatJalan.trim(),
					kodePos: custom.teks.kodePos.trim() || null,
					desa: custom.teks.desa.trim(),
					kecamatan: custom.teks.kecamatan.trim(),
					kabupaten: custom.teks.kabupaten.trim(),
					provinsi: custom.teks.provinsi.trim() || null
				}
			: {
					...prev,
					jalan:
						custom.teks.alamatJalan !== ''
							? custom.teks.alamatJalan.trim()
							: String(prev.jalan ?? ''),
					kodePos:
						custom.teks.kodePos !== ''
							? custom.teks.kodePos.trim() || null
							: (prev.kodePos ?? null),
					desa: custom.teks.desa !== '' ? custom.teks.desa.trim() : String(prev.desa ?? ''),
					kecamatan:
						custom.teks.kecamatan !== ''
							? custom.teks.kecamatan.trim()
							: String(prev.kecamatan ?? ''),
					kabupaten:
						custom.teks.kabupaten !== ''
							? custom.teks.kabupaten.trim()
							: String(prev.kabupaten ?? ''),
					provinsi:
						custom.teks.provinsi !== ''
							? custom.teks.provinsi.trim() || null
							: (prev.provinsi ?? null)
				};
	} else {
		const composedParts = [
			custom.teks.alamatJalan,
			custom.teks.desa,
			custom.teks.kecamatan,
			custom.teks.kabupaten,
			custom.teks.provinsi
		]
			.map((p) => p.trim())
			.filter(Boolean);
		if (custom.teks.alamat.trim()) {
			overrideSekolah.alamat = custom.teks.alamat.trim();
		} else if (composedParts.length > 0) {
			overrideSekolah.alamat = composedParts.join(', ');
		}
	}

	const watermark = resolveWatermark(custom, overrideSekolah, docType);
	overrideSekolah.bgLogoSrc = watermark;
	const tampilkanWatermark = style.watermarkSource === 'custom' ||
		(style.watermarkSource === 'global' && custom.teks.tampilkanWatermark);
	if (!tampilkanWatermark) hasil.showBgLogo = false;
	const logo = (style.logoSource === 'custom' ? custom.gambar.logoDokumen[docType] : null) ?? custom.gambar.logo;
	if (logo) {
		overrideSekolah.logoSrc = logo;
		overrideSekolah.logoUrl = logo;
	}
	if (docType === 'rapor-program-unggulan' && style.kopSource === 'custom') {
		overrideSekolah.kopSrc = custom.gambar.kopDokumen[docType] ?? null;
	}
	if (docType === 'piagam') {
		const backgrounds = custom.gambar.piagamBg;
		if (backgrounds?.['1']) overrideSekolah.customBg1DataUri = backgrounds['1'];
		if (backgrounds?.['2']) overrideSekolah.customBg2DataUri = backgrounds['2'];
	}
	hasil.sekolah = overrideSekolah;

	const ttd = (hasil.ttd ?? {}) as Record<string, unknown>;
	const overrideTtd: Record<string, unknown> = { ...ttd };
	if (custom.teks.kota.trim()) overrideTtd.tempat = custom.teks.kota.trim();
	if (custom.teks.tanggal.trim()) overrideTtd.tanggal = custom.teks.tanggal.trim();
	if (custom.teks.labelMengetahui.trim()) {
		overrideTtd.labelMengetahui = custom.teks.labelMengetahui.trim();
	}
	hasil.ttd = overrideTtd;

	hasil.custom = {
		...custom,
		docType,
		judul: custom.teks.judul[docType] || DEFAULT_JUDUL[docType],
		subjudul: custom.teks.subjudul[docType] || DEFAULT_SUBJUDUL[docType],
		kopNama: style.kopNama,
		kopAlamat: style.kopAlamat,
		kopBaris: custom.teks.kopBaris[docType] ?? [],
		kopBaris1: custom.teks.kopBaris[docType]?.[0] ?? '',
		kopBaris2: custom.teks.kopBaris[docType]?.[1] ?? '',
		catatan: custom.teks.catatan[docType] || '',
		tampilkanLogo: style.logoSource === 'custom' || (
			style.logoSource !== 'none' && custom.teks.tampilkanLogo &&
			(style.logoSource !== 'template' || (docType !== 'biodata' && docType !== 'rapor'))
		),
		tampilkanFoto: style.showPhoto ?? custom.teks.tampilkanFoto,
		tampilkanPkl: custom.teks.tampilkanPkl,
		tampilkanLogoPemda: custom.teks.tampilkanLogoPemda,
		tampilkanNamaPemda: custom.teks.tampilkanNamaPemda,
		tampilkanWatermark
	};

	return hasil as T;
}
