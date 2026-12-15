interface MenuItem {
	title: string;
	path?: string;
	icon?: IconName;
	tags?: string[];
	subMenu?: MenuItem[];
	condition?: 'genap' | 'ganjil';
}

interface PageMeta {
	title?: string;
	description?: string;
	logoUrl?: string;
	/** Sembunyikan panel kanan "Daftar tugas" & "Menu Favorit" di halaman ini. */
	hideTaskRail?: boolean;
}

interface CoverPrintData {
	sekolah: {
		nama: string;
		jenjang: 'sd' | 'smp' | 'sma' | 'slb' | 'pkbm' | 'srt';
		jenjangVariant?: string | null;
		npsn: string;
		naungan?: 'kemendikbud' | 'kemsos' | 'kemenag' | null;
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
		logoDinasUrl?: string | null;
	};
	murid: {
		nama: string;
		nis?: string | null;
		nisn?: string | null;
	};
}

interface BiodataPrintData {
	sekolah: {
		nama: string;
		logoSrc?: string | null;
		bgLogoSrc?: string | null;
		statusKepalaSekolah?: string | null;
	};
	showBgLogo?: boolean;
	murid: {
		id?: number;
		foto?: string | null;
		nama: string;
		nis: string;
		nisn: string;
		tempatLahir: string;
		tanggalLahir: string;
		jenisKelamin: string;
		agama: string;
		pendidikanSebelumnya: string;
		tanggalMasuk: string;
		alamat: {
			jalan: string;
			kelurahan: string;
			kecamatan: string;
			kabupaten: string;
			provinsi: string;
		};
	};
	orangTua: {
		ayah: {
			nama: string;
			pekerjaan: string;
		};
		ibu: {
			nama: string;
			pekerjaan: string;
		};
		alamat: {
			jalan: string;
			kelurahan: string;
			kecamatan: string;
			kabupaten: string;
			provinsi: string;
		};
	};
	wali: {
		nama: string;
		pekerjaan: string;
		alamat: string;
	};
	ttd: {
		tempat: string;
		tanggal: string;
		kepalaSekolah: string;
		nip: string;
		/** Tanda tangan kepala sekolah (diunggah di /tanda-tangan). */
		tandaTangan?: string | null;
	};
}

interface RaporPrintData {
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
		/** Tanda tangan wali kelas (diunggah di /tanda-tangan). */
		tandaTangan?: string | null;
	};
	kepalaSekolah: {
		nama: string;
		nip?: string | null;
		statusKepalaSekolah?: string | null;
		/** Tanda tangan kepala sekolah (diunggah di /tanda-tangan). */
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
	/** Urutan & huruf kelompok rapor yang diatur admin (format Dapodik). */
	kelompokRaporConfig?: {
		entries: Array<{ label: string; order: number; letter: string }>;
		hidden: string[];
	} | null;
	/** Nilai PKL per tujuan pembelajaran, dicetak di bawah kokurikuler. */
	pkl?: Array<{
		urutan: number | null;
		deskripsi: string;
		nilai: string;
		predikat: string | null;
	}> | null;
	pklInfo?: {
		tempat?: string | null;
		periode?: string | null;
		catatan?: string | null;
	} | null;
	ekstrakurikuler: Array<{
		nama: string;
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
	/** QR verifikasi rapor (ditandatangani HMAC, Contains ke halaman /rapor/verifikasi). */
	qrCode?: {
		image: string;
		url: string;
	};

	// Mode for tujuan pembelajaran display: compact | full-desc
	tpMode?: 'compact' | 'full-desc';
	showBgLogo?: boolean;
}

interface PiagamPrintData {
	sekolah: {
		nama: string;
		jenjang: 'sd' | 'smp' | 'sma' | 'slb' | 'pkbm' | 'srt';
		jenjangVariant?: string | null;
		naungan?: 'kemendikbud' | 'kemsos' | 'kemenag' | null;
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
		logoDinasUrl?: string | null;
	};
	murid: {
		nama: string;
	};
	penghargaan: {
		rataRata: number | null;
		rataRataFormatted: string;
		ranking: number | null;
		rankingLabel: string;
		judul: string;
		subjudul: string;
		motivasi: string;
	};
	periode: {
		semester: string;
		tahunAjaran: string;
		namaKelas: string | null;
	};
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

type MaybePromise<T> = T | Promise<T>;

type FormSubmitEvent = SubmitEvent & { currentTarget: EventTarget & HTMLFormElement };

type OptId<T, ID = number> = Omit<T, 'id'> & { id?: ID };

type ValueOf<T> = T[keyof T];

interface UpdateAsset {
	id: number;
	name: string;
	size: number;
	downloadUrl: string;
	contentType: string | null;
}

interface ReleaseSummary {
	version: string;
	name: string;
	notes: string;
	publishedAt: string;
	htmlUrl: string;
	isPrerelease: boolean;
	assets: UpdateAsset[];
}

interface UpdateCheckResponse {
	currentVersion: string;
	updateAvailable: boolean;
	latest: ReleaseSummary | null;
}

type UpdateDownloadState = 'pending' | 'downloading' | 'completed' | 'failed' | 'cancelled';

interface UpdateDownloadStatus {
	id: string;
	version: string;
	assetName: string;
	status: UpdateDownloadState;
	downloadedBytes: number;
	totalBytes: number | null;
	error: string | null;
	installScheduled: boolean;
}

// Declare exceljs module for TS when types are not present in node_modules
declare module 'exceljs' {
	// Minimal typing surface used in the project. Keep conservative types to
	// avoid pulling a heavy dependency for full typings.
	export class Workbook {
		constructor();
		creator: string;
		title: string;
		worksheets: Worksheet[];
		calcProperties: { fullCalcOnLoad: boolean };
		readonly xlsx: {
			load(buffer: Buffer | ArrayBuffer | Uint8Array): Promise<void>;
			writeBuffer(): Promise<ArrayBuffer | ArrayBufferView>;
		};
		addWorksheet(
			name?: string,
			options?: {
				views?: unknown[];
				state?: 'visible' | 'hidden' | 'veryHidden';
				pageSetup?: {
					orientation?: 'portrait' | 'landscape';
					fitToPage?: boolean;
					fitToWidth?: number;
					fitToHeight?: number;
					printTitlesRow?: string;
					margins?: Record<'top' | 'bottom' | 'left' | 'right' | 'header' | 'footer', number>;
				};
			}
		): Worksheet;
		getWorksheet(name: string): Worksheet | undefined;
	}

	export interface Worksheet {
		name: string;
		rowCount: number;
		columnCount: number;
		getRow(index: number): Row;
		getCell(addressOrRow: string | number, col?: number): Cell;
		addRow(values: Array<unknown>): Row;
		addRows(rows: Array<unknown>): void;
		getColumn(index: number | string): { width?: number; numFmt?: string };
		mergeCells(rangeOrTop: string | number, left?: number, bottom?: number, right?: number): void;
		eachRow(callback: (row: Row, rowNumber: number) => void): void;
		eachRow(
			options: { includeEmpty?: boolean },
			callback: (row: Row, rowNumber: number) => void
		): void;
		columns?: Array<{ width?: number; numFmt?: string }>;
		views?: unknown;
	}

	export interface Row {
		readonly number: number;
		hidden?: boolean;
		readonly cellCount: number;
		height?: number;
		font?: unknown;
		alignment?: unknown;
		getCell(index: number | string): Cell;
		eachCell(callback: (cell: Cell, colNumber: number) => void): void;
		eachCell(
			options: { includeEmpty?: boolean },
			callback: (cell: Cell, colNumber: number) => void
		): void;
		values: Array<unknown>;
	}

	export interface Cell {
		readonly address: string;
		value: unknown;
		text: string;
		font?: unknown;
		fill?: unknown;
		border?: unknown;
		alignment?: unknown;
		numFmt?: string;
		dataValidation?: unknown;
	}

	const ExcelJS: {
		Workbook: typeof Workbook;
	};

	export default ExcelJS;
}
