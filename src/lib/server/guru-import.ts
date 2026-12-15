import { normalizeEmploymentStatus } from '$lib/profile';
import type { Cell } from 'exceljs';
import { muatWorkbook } from '$lib/server/import-data/excel';
import { keJenisKelamin, keTanggalIso } from '$lib/server/import-data/parse';
import { assertXlsxExpandedSize } from '$lib/utils/xlsx-archive';

export type GuruImportRole = 'user' | 'wali_kelas' | 'pembina_eskul';

export type BarisGuruImpor = {
	barisNo: number;
	username: string;
	nama: string;
	nik: string | null;
	nip: string | null;
	nuptk: string | null;
	jenisKelamin: 'L' | 'P' | null;
	tempatLahir: string | null;
	tanggalLahir: string | null;
	alamat: string | null;
	noHp: string | null;
	email: string | null;
	statusKepegawaian: string | null;
	jabatan: string | null;
	pangkatGolongan: string | null;
	statusAktif: 'aktif' | 'nonaktif' | null;
	tanggalMulaiTugas: string | null;
	pendidikanTerakhir: string | null;
	programStudi: string | null;
	role: GuruImportRole;
	kataSandi: string | null;
};

export type HasilBacaDaftarGuru = {
	rows: BarisGuruImpor[];
	error?: string;
};

const MAX_GURU_IMPORT_ROWS = 1000;
const MAX_GURU_IMPORT_COLUMNS = 50;
const MAX_GURU_IMPORT_CELLS = 50_000;

class GuruImportLimitError extends Error {}

type KolomGuruKey =
	| 'username'
	| 'nama'
	| 'nik'
	| 'nip'
	| 'nuptk'
	| 'jenisKelamin'
	| 'tempatLahir'
	| 'tanggalLahir'
	| 'alamat'
	| 'noHp'
	| 'email'
	| 'statusKepegawaian'
	| 'jabatan'
	| 'pangkatGolongan'
	| 'statusAktif'
	| 'tanggalMulaiTugas'
	| 'pendidikanTerakhir'
	| 'programStudi'
	| 'role'
	| 'kataSandi';

export const GURU_TEMPLATE_COLUMNS: Array<{
	key: KolomGuruKey;
	label: string;
	width: number;
	wajib?: boolean;
	textColumn?: boolean;
	petunjuk: string;
}> = [
	{
		key: 'username',
		label: 'Username',
		width: 22,
		wajib: true,
		textColumn: true,
		petunjuk:
			'Username login (boleh sama dengan NIY/NIK). Jika dikosongkan, sistem otomatis memakai NIK atau NIY.'
	},
	{
		key: 'nama',
		label: 'Nama Lengkap',
		width: 32,
		wajib: true,
		petunjuk: 'Nama lengkap guru beserta gelar (wajib diisi).'
	},
	{
		key: 'nik',
		label: 'NIK',
		width: 20,
		textColumn: true,
		petunjuk: '16 digit angka (opsional; dipakai guru untuk login menggunakan NIK).'
	},
	{
		key: 'nip',
		label: 'NIY',
		width: 22,
		textColumn: true,
		petunjuk: 'Nomor Induk Yayasan (opsional, isi angka tanpa awalan).'
	},
	{
		key: 'nuptk',
		label: 'NUPTK',
		width: 20,
		textColumn: true,
		petunjuk: '16 digit angka NUPTK (opsional).'
	},
	{
		key: 'jenisKelamin',
		label: 'Jenis Kelamin (L/P)',
		width: 18,
		petunjuk: 'Isi L (Laki-laki) atau P (Perempuan).'
	},
	{
		key: 'tempatLahir',
		label: 'Tempat Lahir',
		width: 20,
		petunjuk: 'Kota atau kabupaten tempat lahir.'
	},
	{
		key: 'tanggalLahir',
		label: 'Tanggal Lahir',
		width: 16,
		textColumn: true,
		petunjuk: 'Format YYYY-MM-DD (mis. 1988-05-14) atau DD/MM/YYYY.'
	},
	{
		key: 'alamat',
		label: 'Alamat',
		width: 34,
		petunjuk: 'Alamat domisili lengkap.'
	},
	{
		key: 'noHp',
		label: 'No HP',
		width: 18,
		textColumn: true,
		petunjuk: 'Nomor HP atau WhatsApp aktif (mis. 081234567890).'
	},
	{
		key: 'email',
		label: 'Email',
		width: 26,
		petunjuk: 'Alamat email aktif guru.'
	},
	{
		key: 'statusKepegawaian',
		label: 'Status Kepegawaian',
		width: 20,
		petunjuk: 'Pilihan: PNS, PPPK, Guru Tetap Yayasan, GTT, Honor, atau Lainnya.'
	},
	{
		key: 'jabatan',
		label: 'Jabatan',
		width: 22,
		petunjuk: 'Contoh: Guru, Wali Kelas, Kepala Program, Wakil Kepala Sekolah.'
	},
	{
		key: 'pangkatGolongan',
		label: 'Pangkat / Golongan',
		width: 18,
		petunjuk: 'Contoh: III/a, III/b, IX.'
	},
	{
		key: 'statusAktif',
		label: 'Status Aktif',
		width: 14,
		petunjuk: 'Pilihan: aktif atau nonaktif (bawaan: aktif).'
	},
	{
		key: 'tanggalMulaiTugas',
		label: 'Tanggal Mulai Tugas',
		width: 20,
		textColumn: true,
		petunjuk: 'TMT mulai bertugas, format YYYY-MM-DD atau DD/MM/YYYY.'
	},
	{
		key: 'pendidikanTerakhir',
		label: 'Pendidikan Terakhir',
		width: 20,
		petunjuk: 'Pilihan: SMA/SMK, D3, S1, S2, atau S3.'
	},
	{
		key: 'programStudi',
		label: 'Program Studi',
		width: 26,
		petunjuk: 'Contoh: Pendidikan Informatika, Teknik Otomotif.'
	},
	{
		key: 'role',
		label: 'Peran (Role)',
		width: 16,
		petunjuk: 'Pilihan: guru, wali_kelas, atau pembina_eskul (bawaan: guru).'
	},
	{
		key: 'kataSandi',
		label: 'Kata Sandi',
		width: 18,
		textColumn: true,
		petunjuk: 'Opsional. Jika kosong, kata sandi mengikuti pengaturan di formulir impor.'
	}
];

const HEADER_ALIASES: Record<KolomGuruKey, string[]> = {
	username: [
		'username',
		'pengguna/password',
		'pengguna / password',
		'pengguna',
		'user',
		'login',
		'akun',
		'userid',
		'user id',
		'nis'
	],
	nama: ['nama lengkap', 'nama guru', 'nama pegawai', 'nama ptk', 'nama pengguna', 'nama', 'name'],
	nik: ['nik', 'no ktp', 'nomor ktp', 'ktp'],
	nip: [
		'niy',
		'nomor induk yayasan',
		'no induk yayasan',
		'nip',
		'nomor induk pegawai',
		'no induk pegawai'
	],
	nuptk: ['nuptk'],
	jenisKelamin: ['jenis kelamin (l/p)', 'jenis kelamin', 'jk', 'kelamin', 'gender', 'l/p'],
	tempatLahir: ['tempat lahir', 'tmp lahir'],
	tanggalLahir: ['tanggal lahir', 'tgl lahir'],
	alamat: ['alamat', 'alamat domisili', 'alamat jalan', 'alamat lengkap'],
	noHp: ['no hp', 'nomor hp', 'hp', 'no telp', 'telepon', 'no wa', 'whatsapp', 'handphone'],
	email: ['email', 'e-mail', 'surel'],
	statusKepegawaian: ['status kepegawaian', 'kepegawaian', 'status pegawai'],
	jabatan: ['jabatan', 'jenis ptk', 'tugas tambahan'],
	pangkatGolongan: [
		'pangkat / golongan',
		'pangkat/golongan',
		'pangkat golongan',
		'golongan',
		'pangkat'
	],
	statusAktif: ['status aktif', 'status'],
	tanggalMulaiTugas: [
		'tanggal mulai tugas',
		'tgl mulai tugas',
		'tmt',
		'tmt pengangkatan',
		'mulai tugas'
	],
	pendidikanTerakhir: [
		'pendidikan terakhir',
		'pendidikan',
		'jenjang pendidikan',
		'ijazah',
		'jenjang'
	],
	programStudi: ['program studi', 'prodi', 'jurusan', 'bidang studi', 'program studi / jurusan'],
	role: ['peran (role)', 'peran', 'role', 'tipe akun', 'tipe'],
	kataSandi: ['kata sandi', 'password', 'sandi']
};

const VALID_STATUS_KEPEGAWAIAN = new Map<string, string>([
	['pns', 'PNS'],
	['pppk', 'PPPK'],
	['p3k', 'PPPK'],
	['gtt', 'GTT'],
	['guru honor sekolah', 'Honor'],
	['honor', 'Honor'],
	['honorer', 'Honor'],
	['honorer sekolah', 'Honor'],
	['honor pemda', 'Honor'],
	['lainnya', 'Lainnya']
]);

const VALID_PENDIDIKAN = new Map<string, string>([
	['sma', 'SMA/SMK'],
	['smk', 'SMA/SMK'],
	['sma/smk', 'SMA/SMK'],
	['ma', 'SMA/SMK'],
	['d3', 'D3'],
	['d-3', 'D3'],
	['diii', 'D3'],
	['s1', 'S1'],
	['s-1', 'S1'],
	['d4', 'S1'],
	['d4/s1', 'S1'],
	['s2', 'S2'],
	['s-2', 'S2'],
	['s3', 'S3'],
	['s-3', 'S3']
]);

function normalizeHeader(value: string): string {
	return value.toLowerCase().replace(/[_.]+/g, ' ').replace(/\s+/g, ' ').trim();
}

function cleanText(value: unknown): string {
	if (value == null) return '';
	if (typeof value === 'number') {
		if (!Number.isFinite(value)) return '';
		return Number.isInteger(value) ? value.toFixed(0) : String(value);
	}
	return String(value)
		.replace(/\u00a0/g, ' ')
		.trim();
}

function cleanOptionalText(value: unknown): string | null {
	const text = cleanText(value);
	if (!text || text === '-' || text === '\u2014') return null;
	return text;
}

function cleanDigitsOrText(value: unknown): string | null {
	const text = cleanOptionalText(value);
	if (!text) return null;
	// Preserve digits if Excel exported IDs with stray spaces/apostrophes.
	return text.replace(/^'+/, '').trim() || null;
}

function normalizeStatusKepegawaian(raw: string | null): string | null {
	if (!raw) return null;
	const lower = raw.toLowerCase().trim();
	return VALID_STATUS_KEPEGAWAIAN.get(lower) ?? normalizeEmploymentStatus(raw);
}

function normalizePendidikan(raw: string | null): string | null {
	if (!raw) return null;
	const lower = raw.toLowerCase().replace(/\s+/g, '');
	return VALID_PENDIDIKAN.get(lower) ?? raw;
}

function normalizeStatusAktif(raw: string | null): 'aktif' | 'nonaktif' | null {
	if (!raw) return null;
	const lower = raw.toLowerCase().trim();
	if (lower === 'nonaktif' || lower === 'non aktif' || lower === 'tidak aktif' || lower === '0') {
		return 'nonaktif';
	}
	if (lower === 'aktif' || lower === '1') {
		return 'aktif';
	}
	return null;
}

function normalizeRole(raw: string | null): GuruImportRole {
	if (!raw) return 'user';
	const lower = raw
		.toLowerCase()
		.replace(/[\s-]+/g, '_')
		.trim();
	if (lower === 'wali_kelas' || lower === 'walikelas' || lower === 'wali') {
		return 'wali_kelas';
	}
	if (lower === 'pembina_eskul' || lower === 'pembina_ekskul' || lower === 'pembina') {
		return 'pembina_eskul';
	}
	return 'user';
}

function cellToText(cell: Cell): string {
	const value: unknown = cell.value;
	if (value == null) return '';
	if (value instanceof Date) {
		return Number.isNaN(value.getTime()) ? '' : value.toISOString().slice(0, 10);
	}
	if (typeof value === 'object') {
		const obj = value as Record<string, unknown>;
		if (Array.isArray(obj.richText)) {
			return (obj.richText as Array<{ text?: string }>)
				.map((part) => part.text ?? '')
				.join('')
				.trim();
		}
		if (typeof obj.text === 'string') return obj.text.trim();
		if ('result' in obj) {
			const res = obj.result;
			if (res instanceof Date) {
				return Number.isNaN(res.getTime()) ? '' : res.toISOString().slice(0, 10);
			}
			return cleanText(res);
		}
		if ('hyperlink' in obj) return cleanText(cell.text);
	}
	return cleanText(value);
}

function parseCsv(teks: string): string[][] {
	const clean = teks.replace(/^\uFEFF/, '');
	const barisPertama = clean.split(/\r?\n/).find((baris) => baris.trim().length > 0) ?? '';
	const pemisah = barisPertama.includes(';') && !barisPertama.includes(',') ? ';' : ',';

	const rows: string[][] = [];
	let row: string[] = [];
	let sel = '';
	let dalamKutip = false;

	for (let i = 0; i < clean.length; i += 1) {
		const ch = clean[i];
		if (dalamKutip) {
			if (ch === '"') {
				if (clean[i + 1] === '"') {
					sel += '"';
					i += 1;
				} else {
					dalamKutip = false;
				}
			} else {
				sel += ch;
			}
			continue;
		}
		if (ch === '"') {
			dalamKutip = true;
			continue;
		}
		if (ch === pemisah) {
			if (row.length >= MAX_GURU_IMPORT_COLUMNS) {
				throw new GuruImportLimitError(
					`File daftar guru maksimal ${MAX_GURU_IMPORT_COLUMNS} kolom.`
				);
			}
			row.push(sel.trim());
			sel = '';
			continue;
		}
		if (ch === '\n') {
			if (rows.length >= MAX_GURU_IMPORT_ROWS) {
				throw new GuruImportLimitError(`File daftar guru maksimal ${MAX_GURU_IMPORT_ROWS} baris.`);
			}
			if (row.length + 1 > MAX_GURU_IMPORT_COLUMNS) {
				throw new GuruImportLimitError(
					`File daftar guru maksimal ${MAX_GURU_IMPORT_COLUMNS} kolom.`
				);
			}
			row.push(sel.trim());
			rows.push(row);
			row = [];
			sel = '';
			continue;
		}
		if (ch === '\r') continue;
		sel += ch;
	}
	if (sel.length || row.length) {
		if (rows.length >= MAX_GURU_IMPORT_ROWS) {
			throw new GuruImportLimitError(`File daftar guru maksimal ${MAX_GURU_IMPORT_ROWS} baris.`);
		}
		if (row.length + 1 > MAX_GURU_IMPORT_COLUMNS) {
			throw new GuruImportLimitError(`File daftar guru maksimal ${MAX_GURU_IMPORT_COLUMNS} kolom.`);
		}
		row.push(sel.trim());
		rows.push(row);
	}
	const filtered = rows.filter((item) => item.some((value) => value !== ''));
	if (filtered.reduce((total, item) => total + item.length, 0) > MAX_GURU_IMPORT_CELLS) {
		throw new GuruImportLimitError('Jumlah sel pada file daftar guru melebihi batas.');
	}
	return filtered;
}

async function readRowsFromBuffer(
	buffer: Buffer,
	filename: string,
	mimeType?: string
): Promise<string[][]> {
	const lower = filename.toLowerCase();
	if (lower.endsWith('.csv') || mimeType === 'text/csv') {
		return parseCsv(buffer.toString('utf8'));
	}
	try {
		assertXlsxExpandedSize(buffer, 20 * 1024 * 1024);
	} catch (error) {
		if (error instanceof Error && error.name === 'WorkbookLimitError') {
			throw new GuruImportLimitError('Ukuran isi hasil ekstrak file guru terlalu besar.');
		}
		throw error;
	}
	const Workbook = await muatWorkbook();
	const wb = new Workbook();
	await wb.xlsx.load(buffer as unknown as ArrayBuffer);
	const sheet = wb.worksheets[0];
	if (!sheet) return [];
	if (
		sheet.rowCount > MAX_GURU_IMPORT_ROWS ||
		sheet.columnCount > MAX_GURU_IMPORT_COLUMNS ||
		sheet.rowCount * sheet.columnCount > MAX_GURU_IMPORT_CELLS
	) {
		throw new GuruImportLimitError(
			`File daftar guru maksimal ${MAX_GURU_IMPORT_ROWS} baris dan ${MAX_GURU_IMPORT_COLUMNS} kolom.`
		);
	}

	const rows: string[][] = [];
	for (let r = 1; r <= sheet.rowCount; r += 1) {
		const row = sheet.getRow(r);
		const values: string[] = [];
		let hasContent = false;
		for (let c = 1; c <= sheet.columnCount; c += 1) {
			const text = cellToText(row.getCell(c));
			values.push(text);
			if (text) hasContent = true;
		}
		if (hasContent) rows.push(values);
	}
	return rows;
}

function matchHeaderMap(row: string[]): Partial<Record<KolomGuruKey, number>> {
	const map: Partial<Record<KolomGuruKey, number>> = {};
	const normalized = row.map(normalizeHeader);

	// First pass: exact alias matches so "NIY" does not collide with "Username".
	for (const [key, aliases] of Object.entries(HEADER_ALIASES) as Array<[KolomGuruKey, string[]]>) {
		for (let i = 0; i < normalized.length; i += 1) {
			const cell = normalized[i];
			if (!cell) continue;
			if (aliases.includes(cell)) {
				map[key] = i;
				break;
			}
		}
	}

	// Second pass: prefix matches for custom labels (e.g. "Nama Lengkap Guru").
	const usedIndices = new Set(Object.values(map).filter((v): v is number => v != null));
	for (const [key, aliases] of Object.entries(HEADER_ALIASES) as Array<[KolomGuruKey, string[]]>) {
		if (map[key] != null) continue;
		for (let i = 0; i < normalized.length; i += 1) {
			if (usedIndices.has(i)) continue;
			const cell = normalized[i];
			if (!cell) continue;
			if (aliases.some((alias) => alias.length >= 4 && cell.startsWith(alias))) {
				map[key] = i;
				usedIndices.add(i);
				break;
			}
		}
	}

	return map;
}

export async function bacaDaftarGuruDariBuffer(
	buffer: Buffer,
	filename: string,
	mimeType?: string
): Promise<HasilBacaDaftarGuru> {
	let matrix: string[][];
	try {
		matrix = await readRowsFromBuffer(buffer, filename, mimeType);
	} catch (error) {
		if (error instanceof GuruImportLimitError) {
			return { rows: [], error: error.message };
		}
		throw error;
	}
	if (matrix.length < 2) {
		return { rows: [], error: 'File kosong atau tidak memiliki baris data.' };
	}

	// Scan the first 10 rows to find the header row (handles Dapodik title rows).
	let headerRowIndex = -1;
	let colMap: Partial<Record<KolomGuruKey, number>> = {};
	const scanLimit = Math.min(matrix.length, 10);
	for (let r = 0; r < scanLimit; r += 1) {
		const candidate = matchHeaderMap(matrix[r]);
		const hasNama = candidate.nama != null;
		const hasIdentifier =
			candidate.username != null ||
			candidate.nik != null ||
			candidate.nip != null ||
			candidate.nuptk != null;
		if (hasNama && hasIdentifier) {
			headerRowIndex = r;
			colMap = candidate;
			break;
		}
	}

	if (headerRowIndex === -1) {
		return {
			rows: [],
			error:
				'Header kolom tidak dikenali. Pastikan minimal terdapat kolom "Nama Lengkap" (atau "Nama") dan "Username" / "Pengguna/Password" (atau NIK/NIY).'
		};
	}

	const get = (row: string[], key: KolomGuruKey) => {
		const idx = colMap[key];
		return idx != null ? (row[idx] ?? '') : '';
	};

	const rows: BarisGuruImpor[] = [];
	for (let r = headerRowIndex + 1; r < matrix.length; r += 1) {
		const row = matrix[r];
		if (!row.some((c) => cleanText(c) !== '')) continue;

		const nama = cleanText(get(row, 'nama'));
		const nik = cleanDigitsOrText(get(row, 'nik'));
		const nipRaw = cleanDigitsOrText(get(row, 'nip'));
		const nuptk = cleanDigitsOrText(get(row, 'nuptk'));
		const rawUsername = cleanDigitsOrText(get(row, 'username'));
		const username = rawUsername || nik || nipRaw || nuptk || '';
		// Keep legacy behavior: if no explicit NIY column exists, store username as nip only when it looks numeric.
		const nip = nipRaw ?? (colMap.nip == null && /^\d{6,}$/.test(username) ? username : null);

		const jkRaw = cleanOptionalText(get(row, 'jenisKelamin'));
		const tglLahirRaw = cleanOptionalText(get(row, 'tanggalLahir'));
		const tmtRaw = cleanOptionalText(get(row, 'tanggalMulaiTugas'));

		rows.push({
			barisNo: r + 1,
			username,
			nama,
			nik,
			nip,
			nuptk,
			jenisKelamin: jkRaw ? keJenisKelamin(jkRaw) : null,
			tempatLahir: cleanOptionalText(get(row, 'tempatLahir')),
			tanggalLahir: tglLahirRaw ? (keTanggalIso(tglLahirRaw) ?? tglLahirRaw) : null,
			alamat: cleanOptionalText(get(row, 'alamat')),
			noHp: cleanDigitsOrText(get(row, 'noHp')),
			email: cleanOptionalText(get(row, 'email')),
			statusKepegawaian: normalizeStatusKepegawaian(
				cleanOptionalText(get(row, 'statusKepegawaian'))
			),
			jabatan: cleanOptionalText(get(row, 'jabatan')),
			pangkatGolongan: cleanOptionalText(get(row, 'pangkatGolongan')),
			statusAktif: normalizeStatusAktif(cleanOptionalText(get(row, 'statusAktif'))),
			tanggalMulaiTugas: tmtRaw ? (keTanggalIso(tmtRaw) ?? tmtRaw) : null,
			pendidikanTerakhir: normalizePendidikan(cleanOptionalText(get(row, 'pendidikanTerakhir'))),
			programStudi: cleanOptionalText(get(row, 'programStudi')),
			role: normalizeRole(cleanOptionalText(get(row, 'role'))),
			kataSandi: cleanOptionalText(get(row, 'kataSandi'))
		});
	}

	return { rows };
}

export async function buatTemplateImporGuruBuffer(): Promise<ArrayBuffer> {
	const Workbook = await muatWorkbook();
	const wb = new Workbook();
	wb.creator = 'e-Rapor SMK Pratama Mulya';

	const ws = wb.addWorksheet('Guru');
	GURU_TEMPLATE_COLUMNS.forEach((col, i) => {
		const cell = ws.getRow(1).getCell(i + 1);
		cell.value = col.label;
		cell.font = { bold: true, color: { argb: col.wajib ? 'FF0F172A' : 'FF1E293B' } };
		cell.fill = {
			type: 'pattern',
			pattern: 'solid',
			fgColor: { argb: col.wajib ? 'FFBFDBFE' : 'FFEFF6FF' }
		};
		ws.getColumn(i + 1).width = col.width;
	});
	ws.views = [{ state: 'frozen', ySplit: 1 }];

	const colIndex = (key: KolomGuruKey) => GURU_TEMPLATE_COLUMNS.findIndex((c) => c.key === key) + 1;

	for (let r = 2; r <= 250; r += 1) {
		const row = ws.getRow(r);
		for (let i = 0; i < GURU_TEMPLATE_COLUMNS.length; i += 1) {
			if (GURU_TEMPLATE_COLUMNS[i].textColumn) {
				row.getCell(i + 1).numFmt = '@';
			}
		}
		row.getCell(colIndex('jenisKelamin')).dataValidation = {
			type: 'list',
			allowBlank: true,
			formulae: ['"L,P"']
		};
		row.getCell(colIndex('statusKepegawaian')).dataValidation = {
			type: 'list',
			allowBlank: true,
			formulae: ['"PNS,PPPK,Guru Tetap Yayasan,GTT,Honor,Lainnya"']
		};
		row.getCell(colIndex('statusAktif')).dataValidation = {
			type: 'list',
			allowBlank: true,
			formulae: ['"aktif,nonaktif"']
		};
		row.getCell(colIndex('pendidikanTerakhir')).dataValidation = {
			type: 'list',
			allowBlank: true,
			formulae: ['"SMA/SMK,D3,S1,S2,S3"']
		};
		row.getCell(colIndex('role')).dataValidation = {
			type: 'list',
			allowBlank: true,
			formulae: ['"guru,wali_kelas,pembina_eskul"']
		};
	}

	const guide = wb.addWorksheet('Petunjuk');
	guide.getColumn(1).width = 24;
	guide.getColumn(2).width = 12;
	guide.getColumn(3).width = 64;

	const title = guide.addRow(['Petunjuk Impor Daftar Guru Lengkap']);
	title.getCell(1).font = { bold: true, size: 13 };
	guide.addRow([
		'Isi data guru pada sheet "Guru" mulai baris ke-2. Kolom berwarna biru tua wajib diisi; kolom lain opsional dan boleh dikosongkan.'
	]);
	guide.addRow([
		'Jika kolom Username dikosongkan tetapi NIK atau NIY terisi, sistem otomatis memakai NIK/NIY sebagai username login.'
	]);
	guide.addRow([
		'Berkas lama 2 kolom (Pengguna/Password + Nama) dan ekspor PTK/GTK Dapodik juga tetap dapat langsung diimpor.'
	]);
	guide.addRow([]);

	const head = guide.addRow(['Nama Kolom', 'Sifat', 'Keterangan']);
	head.getCell(1).font = { bold: true };
	head.getCell(2).font = { bold: true };
	head.getCell(3).font = { bold: true };
	for (const col of GURU_TEMPLATE_COLUMNS) {
		guide.addRow([col.label, col.wajib ? 'Wajib' : 'Opsional', col.petunjuk]);
	}

	const buf = await wb.xlsx.writeBuffer();
	return buf as ArrayBuffer;
}
