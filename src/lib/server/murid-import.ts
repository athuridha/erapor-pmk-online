import db from '$lib/server/db';
import { invalidateAcademicCache } from '$lib/server/db/academic';
import { insertInChunks, queryInChunks } from '$lib/server/db/chunk';
import { tableAlamat, tableKelas, tableMurid, tableWaliMurid } from '$lib/server/db/schema';
import { muatWorkbook } from '$lib/server/import-data/excel';
import { keJenisKelamin, keTanggalIso } from '$lib/server/import-data/parse';
import { normalKolom } from '$lib/server/import-data/sheets';
import { markRekapKelasStale } from '$lib/server/rekap-nilai';
import { propagateNewStudentsToOtherSemesters } from '$lib/server/semester-roster';
import type { Cell, Worksheet } from 'exceljs';
import { and, asc, eq, inArray } from 'drizzle-orm';

export const MAKS_BERKAS_IMPOR_MURID = 2 * 1024 * 1024;
export const MAKS_BARIS_IMPOR_MURID = 3000;

const PLACEHOLDER_KOSONG = 'Belum diisi';

export type ModeDuplikatMurid = 'perbarui' | 'lewati';
export type AksiBarisMurid = 'baru' | 'ubah' | 'tetap' | 'gagal';

export type KolomImporMuridKey =
	| 'nis'
	| 'nisn'
	| 'nama'
	| 'jenis_kelamin'
	| 'kelas'
	| 'tempat_lahir'
	| 'tanggal_lahir'
	| 'agama'
	| 'nik'
	| 'anak_ke'
	| 'pendidikan_sebelumnya'
	| 'tanggal_masuk'
	| 'alamat_jalan'
	| 'alamat_desa'
	| 'alamat_kecamatan'
	| 'alamat_kabupaten'
	| 'alamat_provinsi'
	| 'alamat_kode_pos'
	| 'nama_ayah'
	| 'pekerjaan_ayah'
	| 'kontak_ayah'
	| 'nama_ibu'
	| 'pekerjaan_ibu'
	| 'kontak_ibu'
	| 'nama_wali'
	| 'pekerjaan_wali'
	| 'kontak_wali';

type KolomTemplateSpec = {
	key: KolomImporMuridKey;
	label: string;
	wajib?: boolean;
	teks?: boolean;
	contoh: string;
	petunjuk?: string;
	lebar: number;
};

export const KOLOM_TEMPLATE_MURID: KolomTemplateSpec[] = [
	{ key: 'nis', label: 'NIS', wajib: true, teks: true, contoh: '24001', lebar: 14 },
	{ key: 'nisn', label: 'NISN', teks: true, contoh: '0071234567', lebar: 16 },
	{ key: 'nama', label: 'Nama', wajib: true, contoh: 'Ahmad Fauzi', lebar: 30 },
	{
		key: 'jenis_kelamin',
		label: 'JK (L/P)',
		wajib: true,
		contoh: 'L',
		petunjuk: 'Isi L untuk laki-laki atau P untuk perempuan.',
		lebar: 12
	},
	{
		key: 'kelas',
		label: 'Kelas',
		contoh: 'X RPL 1',
		petunjuk: 'Nama kelas pada semester aktif. Boleh dikosongkan bila memakai kelas bawaan.',
		lebar: 18
	},
	{ key: 'tempat_lahir', label: 'Tempat Lahir', contoh: 'Karawang', lebar: 18 },
	{
		key: 'tanggal_lahir',
		label: 'Tanggal Lahir',
		contoh: '2009-05-17',
		petunjuk: 'Format YYYY-MM-DD, DD/MM/YYYY, atau DD-MM-YYYY.',
		lebar: 16
	},
	{ key: 'agama', label: 'Agama', contoh: 'Islam', lebar: 14 },
	{ key: 'nik', label: 'NIK', teks: true, contoh: '3215011705090001', lebar: 20 },
	{ key: 'anak_ke', label: 'Anak Ke', contoh: '1', lebar: 10 },
	{
		key: 'pendidikan_sebelumnya',
		label: 'Pendidikan Sebelumnya',
		contoh: 'SMPN 1 Purwasari',
		lebar: 22
	},
	{
		key: 'tanggal_masuk',
		label: 'Tanggal Masuk',
		contoh: '2024-07-15',
		petunjuk: 'Format tanggal sama dengan Tanggal Lahir.',
		lebar: 16
	},
	{ key: 'alamat_jalan', label: 'Alamat', contoh: 'Jl. Melati No. 3', lebar: 28 },
	{ key: 'alamat_desa', label: 'Kelurahan', contoh: 'Purwasari', lebar: 18 },
	{ key: 'alamat_kecamatan', label: 'Kecamatan', contoh: 'Purwasari', lebar: 18 },
	{ key: 'alamat_kabupaten', label: 'Kabupaten', contoh: 'Karawang', lebar: 18 },
	{ key: 'alamat_provinsi', label: 'Provinsi', contoh: 'Jawa Barat', lebar: 18 },
	{ key: 'alamat_kode_pos', label: 'Kode Pos', teks: true, contoh: '41373', lebar: 12 },
	{ key: 'nama_ayah', label: 'Nama Ayah', contoh: 'Slamet Riyadi', lebar: 24 },
	{ key: 'pekerjaan_ayah', label: 'Pekerjaan Ayah', contoh: 'Wiraswasta', lebar: 18 },
	{ key: 'kontak_ayah', label: 'Kontak Ayah', teks: true, contoh: '081234567890', lebar: 16 },
	{ key: 'nama_ibu', label: 'Nama Ibu', contoh: 'Siti Aminah', lebar: 24 },
	{ key: 'pekerjaan_ibu', label: 'Pekerjaan Ibu', contoh: 'Ibu Rumah Tangga', lebar: 18 },
	{ key: 'kontak_ibu', label: 'Kontak Ibu', teks: true, contoh: '081234567891', lebar: 16 },
	{ key: 'nama_wali', label: 'Nama Wali', contoh: '', lebar: 24 },
	{ key: 'pekerjaan_wali', label: 'Pekerjaan Wali', contoh: '', lebar: 18 },
	{ key: 'kontak_wali', label: 'Kontak Wali', teks: true, contoh: '', lebar: 16 }
];

const ALIAS_KOLOM: Record<KolomImporMuridKey, string[]> = {
	nis: ['nis', 'nipd', 'noinduk', 'nomorinduk', 'noinduksiswa', 'nomorinduksiswa'],
	nisn: ['nisn'],
	nama: ['nama', 'namamurid', 'namasiswa', 'namalengkap', 'namapesertadidik', 'pesertadidik'],
	jenis_kelamin: ['jeniskelamin', 'jeniskelaminlp', 'jk', 'jklp', 'lp', 'kelamin', 'gender'],
	kelas: ['kelas', 'rombel', 'rombelsaatini', 'namakelas', 'rombonganbelajar', 'kelasrombel'],
	tempat_lahir: ['tempatlahir', 'tmplahir', 'kotalahir'],
	tanggal_lahir: ['tanggallahir', 'tgllahir'],
	agama: ['agama'],
	nik: ['nik', 'niksiswa', 'nikmurid'],
	anak_ke: ['anakke', 'anakkeberapa'],
	pendidikan_sebelumnya: ['pendidikansebelumnya', 'asalsekolah', 'sekolahasal', 'smpasal'],
	tanggal_masuk: ['tanggalmasuk', 'tglmasuk', 'tanggalditerima', 'tglditerima'],
	alamat_jalan: ['alamat', 'jalan', 'alamatjalan', 'alamatsiswa', 'alamatmurid'],
	alamat_desa: ['desakelurahan', 'kelurahan', 'desa', 'keldesa'],
	alamat_kecamatan: ['kecamatan', 'kec'],
	alamat_kabupaten: ['kabupatenkota', 'kabupaten', 'kota', 'kabkota'],
	alamat_provinsi: ['provinsi', 'propinsi'],
	alamat_kode_pos: ['kodepos'],
	nama_ayah: ['namaayah', 'ayah', 'ayahkandung', 'dataayahnama'],
	pekerjaan_ayah: ['pekerjaanayah', 'kerjaayah', 'dataayahpekerjaan'],
	kontak_ayah: ['kontakayah', 'hpayah', 'nohpayah', 'teleponayah', 'telpayah', 'dataayahhp'],
	nama_ibu: ['namaibu', 'ibu', 'ibukandung', 'dataibunama'],
	pekerjaan_ibu: ['pekerjaanibu', 'kerjaibu', 'dataibupekerjaan'],
	kontak_ibu: ['kontakibu', 'hpibu', 'nohpibu', 'teleponibu', 'telpibu', 'dataibuhp'],
	nama_wali: ['namawali', 'wali', 'datawalinama'],
	pekerjaan_wali: ['pekerjaanwali', 'kerjawali', 'datawalipekerjaan'],
	kontak_wali: ['kontakwali', 'hpwali', 'nohpwali', 'teleponwali', 'telpwali', 'datawalihp']
};

const ALIAS_MAP = new Map<string, KolomImporMuridKey>();
for (const [key, aliases] of Object.entries(ALIAS_KOLOM) as Array<[KolomImporMuridKey, string[]]>) {
	ALIAS_MAP.set(normalKolom(key), key);
	for (const alias of aliases) {
		ALIAS_MAP.set(normalKolom(alias), key);
	}
}

const SHEET_MURID_PRIORITY = new Set([
	'murid',
	'siswa',
	'datamurid',
	'datasiswa',
	'pesertadidik',
	'pd'
]);

export type BarisMentahMurid = {
	no: number;
	nilai: Partial<Record<KolomImporMuridKey, string>>;
};

export type HasilBacaMurid = {
	sheetNama: string;
	headerRow: number;
	kolomTerdeteksi: KolomImporMuridKey[];
	baris: BarisMentahMurid[];
	galat: string | null;
};

export type BarisPratinjauMurid = {
	no: number;
	nis: string;
	nama: string;
	kelasLabel: string;
	aksi: AksiBarisMurid;
	keterangan: string;
};

export type RingkasanImporMurid = {
	total: number;
	baru: number;
	ubah: number;
	tetap: number;
	gagal: number;
};

type AlamatInput = {
	jalan: string;
	desa: string;
	kecamatan: string;
	kabupaten: string;
	provinsi: string;
	kodePos: string;
};

type WaliInput = {
	nama: string;
	pekerjaan: string;
	kontak: string;
};

type InsertMuridPlan = {
	no: number;
	nis: string;
	nisn: string;
	nama: string;
	jenisKelamin: 'L' | 'P';
	kelasId: number;
	belumAdaKelas: boolean;
	tempatLahir: string;
	tanggalLahir: string;
	agama: string;
	nik: string | null;
	anakKe: number | null;
	pendidikanSebelumnya: string;
	tanggalMasuk: string;
	alamat: AlamatInput;
	adaAlamat: boolean;
	ayah: WaliInput | null;
	ibu: WaliInput | null;
	wali: WaliInput | null;
};

type UpdateMuridPlan = {
	no: number;
	id: number;
	nis: string;
	prevKelasId: number;
	prevBelumAdaKelas: boolean;
	alamatId: number;
	ayahId: number | null;
	ibuId: number | null;
	waliId: number | null;
	muridPatch: Partial<typeof tableMurid.$inferInsert>;
	alamatPatch: Partial<typeof tableAlamat.$inferInsert> | null;
	alamatLengkapBaru: string | null;
	ayahUpsert: WaliInput | null;
	ibuUpsert: WaliInput | null;
	waliUpsert: WaliInput | null;
};

export type RencanaImporMurid = {
	sekolahId: number;
	semesterId: number;
	ringkasan: RingkasanImporMurid;
	pratinjau: BarisPratinjauMurid[];
	toInsert: InsertMuridPlan[];
	toUpdate: UpdateMuridPlan[];
	galatFatal: string | null;
};

export type HasilEksekusiImporMurid = {
	dibuat: number;
	diubah: number;
	dilewati: number;
	gagal: number;
	pesanGagal: string[];
};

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
			return res == null ? '' : String(res).trim();
		}
		if ('hyperlink' in obj) return String(cell.text ?? '').trim();
	}
	if (typeof value === 'number') {
		if (!Number.isFinite(value)) return '';
		return Number.isInteger(value) ? String(value) : String(value);
	}
	return String(value).trim();
}

function parseCsvRows(rawText: string): string[][] {
	const text = rawText.replace(/^\uFEFF/, '');
	const firstLine = text.split(/\r?\n/).find((line) => line.trim().length > 0) ?? '';
	const countChar = (ch: string) => firstLine.split(ch).length - 1;
	const sep =
		countChar('\t') > countChar(',') && countChar('\t') >= countChar(';')
			? '\t'
			: countChar(';') > countChar(',')
				? ';'
				: ',';

	const rows: string[][] = [];
	let row: string[] = [];
	let cell = '';
	let inQuotes = false;

	for (let i = 0; i < text.length; i += 1) {
		const ch = text[i];
		if (inQuotes) {
			if (ch === '"') {
				if (text[i + 1] === '"') {
					cell += '"';
					i += 1;
				} else {
					inQuotes = false;
				}
			} else {
				cell += ch;
			}
			continue;
		}
		if (ch === '"') {
			inQuotes = true;
			continue;
		}
		if (ch === sep) {
			row.push(cell.trim());
			cell = '';
			continue;
		}
		if (ch === '\n') {
			row.push(cell.trim());
			rows.push(row);
			row = [];
			cell = '';
			continue;
		}
		if (ch === '\r') continue;
		cell += ch;
	}
	if (cell.length > 0 || row.length > 0) {
		row.push(cell.trim());
		rows.push(row);
	}
	return rows;
}

function resolveHeaderColumn(
	headerText: string,
	groupText: string,
	existing: Map<KolomImporMuridKey, number>
): KolomImporMuridKey | null {
	const norm = normalKolom(headerText);
	if (!norm) return null;

	// Support Dapodik two-row headers (e.g. group "Data Ayah" + subheader "Nama").
	const normGroup = normalKolom(groupText);
	if (
		normGroup &&
		(normGroup.includes('ayah') || normGroup.includes('ibu') || normGroup.includes('wali'))
	) {
		const combined = ALIAS_MAP.get(normGroup + norm);
		if (combined && !existing.has(combined)) return combined;
		if (norm === 'nama') {
			const k: KolomImporMuridKey = normGroup.includes('ayah')
				? 'nama_ayah'
				: normGroup.includes('ibu')
					? 'nama_ibu'
					: 'nama_wali';
			if (!existing.has(k)) return k;
		}
		if (norm === 'pekerjaan') {
			const k: KolomImporMuridKey = normGroup.includes('ayah')
				? 'pekerjaan_ayah'
				: normGroup.includes('ibu')
					? 'pekerjaan_ibu'
					: 'pekerjaan_wali';
			if (!existing.has(k)) return k;
		}
	}

	const direct = ALIAS_MAP.get(norm);
	if (direct && !existing.has(direct)) return direct;
	return null;
}

function detectHeaderRow(matrix: string[][]): {
	headerIndex: number;
	colMap: Map<KolomImporMuridKey, number>;
} | null {
	const limit = Math.min(matrix.length, 15);
	let best: { headerIndex: number; colMap: Map<KolomImporMuridKey, number>; score: number } | null =
		null;

	for (let r = 0; r < limit; r += 1) {
		const row = matrix[r] ?? [];
		const prevRow = r > 0 ? (matrix[r - 1] ?? []) : [];
		const colMap = new Map<KolomImporMuridKey, number>();

		// Propagate merged group header label horizontally across blank cells in prevRow.
		let activeGroup = '';
		const maxCol = Math.max(row.length, prevRow.length);
		for (let c = 0; c < maxCol; c += 1) {
			const prevVal = (prevRow[c] ?? '').trim();
			if (prevVal) activeGroup = prevVal;
			const cellVal = (row[c] ?? '').trim();
			if (!cellVal) continue;
			const key = resolveHeaderColumn(cellVal, activeGroup, colMap);
			if (key) colMap.set(key, c);
		}

		const hasNama = colMap.has('nama');
		const hasNis = colMap.has('nis');
		if (!hasNama && !hasNis) continue;

		const score =
			colMap.size + (hasNama ? 5 : 0) + (hasNis ? 5 : 0) + (colMap.has('jenis_kelamin') ? 3 : 0);
		if (!best || score > best.score) {
			best = { headerIndex: r, colMap, score };
		}
	}

	return best ? { headerIndex: best.headerIndex, colMap: best.colMap } : null;
}

function worksheetToMatrix(ws: Worksheet): string[][] {
	const rows: string[][] = [];
	const maxRow = ws.rowCount;
	const maxCol = ws.columnCount;
	for (let r = 1; r <= maxRow; r += 1) {
		const row = ws.getRow(r);
		const vals: string[] = [];
		for (let c = 1; c <= maxCol; c += 1) {
			vals.push(cellToText(row.getCell(c)));
		}
		rows.push(vals);
	}
	return rows;
}

function pilihWorksheetMurid(worksheets: Worksheet[]): Worksheet | null {
	if (!worksheets.length) return null;
	const exact = worksheets.find((ws) => SHEET_MURID_PRIORITY.has(normalKolom(ws.name)));
	if (exact) return exact;
	const nonGuide = worksheets.find((ws) => normalKolom(ws.name) !== 'petunjuk');
	return nonGuide ?? worksheets[0];
}

export async function bacaBerkasMurid(buffer: Buffer, fileName: string): Promise<HasilBacaMurid> {
	const lower = fileName.toLowerCase();
	let sheetNama = 'CSV';
	let matrix: string[][];

	if (lower.endsWith('.csv')) {
		matrix = parseCsvRows(buffer.toString('utf8'));
	} else {
		const Workbook = await muatWorkbook();
		const wb = new Workbook();
		await wb.xlsx.load(buffer as unknown as Parameters<typeof wb.xlsx.load>[0]);
		const ws = pilihWorksheetMurid(wb.worksheets);
		if (!ws) {
			return {
				sheetNama: '',
				headerRow: 0,
				kolomTerdeteksi: [],
				baris: [],
				galat: 'Berkas Excel tidak memiliki lembar kerja (sheet). Periksa berkas lalu unggah lagi.'
			};
		}
		sheetNama = ws.name;
		matrix = worksheetToMatrix(ws);
	}

	const detected = detectHeaderRow(matrix);
	if (!detected) {
		return {
			sheetNama,
			headerRow: 0,
			kolomTerdeteksi: [],
			baris: [],
			galat:
				'Baris judul kolom tidak ditemukan. Pastikan berkas memuat kolom NIS (atau NIPD) dan Nama, atau pakai template yang disediakan.'
		};
	}

	const { headerIndex, colMap } = detected;
	const kurang: string[] = [];
	if (!colMap.has('nis')) kurang.push('NIS / NIPD');
	if (!colMap.has('nama')) kurang.push('Nama');
	if (!colMap.has('jenis_kelamin')) kurang.push('JK (L/P)');
	if (kurang.length > 0) {
		return {
			sheetNama,
			headerRow: headerIndex + 1,
			kolomTerdeteksi: [...colMap.keys()],
			baris: [],
			galat: `Kolom wajib belum ditemukan: ${kurang.join(', ')}. Unduh template Excel atau lengkapi judul kolomnya dulu.`
		};
	}

	const baris: BarisMentahMurid[] = [];
	for (let r = headerIndex + 1; r < matrix.length; r += 1) {
		const row = matrix[r] ?? [];
		const nilai: Partial<Record<KolomImporMuridKey, string>> = {};
		let adaIsi = false;
		for (const [key, colIdx] of colMap) {
			const val = (row[colIdx] ?? '').trim();
			nilai[key] = val;
			if (val) adaIsi = true;
		}
		if (!adaIsi) continue;
		baris.push({ no: r + 1, nilai });
		if (baris.length > MAKS_BARIS_IMPOR_MURID) {
			return {
				sheetNama,
				headerRow: headerIndex + 1,
				kolomTerdeteksi: [...colMap.keys()],
				baris: [],
				galat: `Jumlah baris melebihi batas ${MAKS_BARIS_IMPOR_MURID} siswa per unggahan. Pecah data menjadi beberapa berkas.`
			};
		}
	}

	if (baris.length === 0) {
		return {
			sheetNama,
			headerRow: headerIndex + 1,
			kolomTerdeteksi: [...colMap.keys()],
			baris: [],
			galat: 'Tidak ada baris data siswa di bawah baris judul kolom. Isi minimal satu baris siswa.'
		};
	}

	return {
		sheetNama,
		headerRow: headerIndex + 1,
		kolomTerdeteksi: [...colMap.keys()],
		baris,
		galat: null
	};
}

function gabungAlamatLengkap(a: {
	jalan?: string | null;
	desa?: string | null;
	kecamatan?: string | null;
	kabupaten?: string | null;
}): string {
	return [a.jalan, a.desa, a.kecamatan, a.kabupaten]
		.filter((v): v is string => Boolean(v && v.trim() && v.trim() !== PLACEHOLDER_KOSONG))
		.join(', ');
}

function parseAnakKe(raw: string): { ok: true; value: number | null } | { ok: false } {
	const cleaned = raw.trim();
	if (!cleaned) return { ok: true, value: null };
	if (!/^\d+$/.test(cleaned)) return { ok: false };
	const num = Number(cleaned);
	if (!Number.isInteger(num) || num < 1 || num > 30) return { ok: false };
	return { ok: true, value: num };
}

export async function rencanakanImporMurid(opts: {
	sekolahId: number;
	semesterId: number;
	parsed: HasilBacaMurid;
	defaultKelasId: number | null;
	modeDuplikat: ModeDuplikatMurid;
}): Promise<RencanaImporMurid> {
	const { sekolahId, semesterId, parsed, defaultKelasId, modeDuplikat } = opts;

	const emptyResult = (galatFatal: string): RencanaImporMurid => ({
		sekolahId,
		semesterId,
		ringkasan: { total: 0, baru: 0, ubah: 0, tetap: 0, gagal: 0 },
		pratinjau: [],
		toInsert: [],
		toUpdate: [],
		galatFatal
	});

	if (parsed.galat) return emptyResult(parsed.galat);

	const [kelasRows, existingMuridRows] = await Promise.all([
		db
			.select({ id: tableKelas.id, nama: tableKelas.nama, fase: tableKelas.fase })
			.from(tableKelas)
			.where(and(eq(tableKelas.sekolahId, sekolahId), eq(tableKelas.semesterId, semesterId)))
			.orderBy(asc(tableKelas.nama)),
		db
			.select({
				id: tableMurid.id,
				nis: tableMurid.nis,
				nisn: tableMurid.nisn,
				nama: tableMurid.nama,
				tempatLahir: tableMurid.tempatLahir,
				tanggalLahir: tableMurid.tanggalLahir,
				jenisKelamin: tableMurid.jenisKelamin,
				agama: tableMurid.agama,
				pendidikanSebelumnya: tableMurid.pendidikanSebelumnya,
				tanggalMasuk: tableMurid.tanggalMasuk,
				kelasId: tableMurid.kelasId,
				belumAdaKelas: tableMurid.belumAdaKelas,
				alamatId: tableMurid.alamatId,
				ayahId: tableMurid.ayahId,
				ibuId: tableMurid.ibuId,
				waliId: tableMurid.waliId,
				nik: tableMurid.nik,
				anakKe: tableMurid.anakKe
			})
			.from(tableMurid)
			.where(and(eq(tableMurid.sekolahId, sekolahId), eq(tableMurid.semesterId, semesterId)))
	]);

	if (kelasRows.length === 0) {
		return emptyResult(
			'Belum ada kelas pada semester aktif. Buat minimal satu kelas dulu di menu Data Kelas.'
		);
	}

	const kelasByNorm = new Map<string, (typeof kelasRows)[number]>();
	const kelasById = new Map<number, (typeof kelasRows)[number]>();
	for (const k of kelasRows) {
		kelasById.set(k.id, k);
		const norm = normalKolom(k.nama);
		if (norm && !kelasByNorm.has(norm)) kelasByNorm.set(norm, k);
	}

	const defaultKelas = defaultKelasId ? (kelasById.get(defaultKelasId) ?? null) : null;
	if (defaultKelasId && !defaultKelas) {
		return emptyResult('Kelas bawaan yang dipilih tidak ada pada semester aktif.');
	}
	const fallbackRefKelas = kelasRows[0];

	const muridByNis = new Map<string, (typeof existingMuridRows)[number]>();
	for (const m of existingMuridRows) {
		const norm = normalKolom(m.nis);
		if (norm && !muridByNis.has(norm)) muridByNis.set(norm, m);
	}

	// Only load existing alamat and wali rows for students that appear in the uploaded file.
	const matchedExisting: Array<(typeof existingMuridRows)[number]> = [];
	for (const b of parsed.baris) {
		const nisNorm = normalKolom(b.nilai.nis ?? '');
		const match = nisNorm ? muridByNis.get(nisNorm) : undefined;
		if (match) matchedExisting.push(match);
	}

	const alamatIds = [...new Set(matchedExisting.map((m) => m.alamatId))];
	const waliIds = [
		...new Set(
			matchedExisting
				.flatMap((m) => [m.ayahId, m.ibuId, m.waliId])
				.filter((id): id is number => id != null)
		)
	];

	const [alamatRows, waliRows] = await Promise.all([
		alamatIds.length
			? queryInChunks(alamatIds, (ids) =>
					db
						.select({
							id: tableAlamat.id,
							jalan: tableAlamat.jalan,
							desa: tableAlamat.desa,
							kecamatan: tableAlamat.kecamatan,
							kabupaten: tableAlamat.kabupaten,
							provinsi: tableAlamat.provinsi,
							kodePos: tableAlamat.kodePos
						})
						.from(tableAlamat)
						.where(inArray(tableAlamat.id, ids))
				)
			: Promise.resolve([]),
		waliIds.length
			? queryInChunks(waliIds, (ids) =>
					db
						.select({
							id: tableWaliMurid.id,
							nama: tableWaliMurid.nama,
							pekerjaan: tableWaliMurid.pekerjaan,
							kontak: tableWaliMurid.kontak
						})
						.from(tableWaliMurid)
						.where(inArray(tableWaliMurid.id, ids))
				)
			: Promise.resolve([])
	]);

	const alamatById = new Map(alamatRows.map((a) => [a.id, a]));
	const waliById = new Map(waliRows.map((w) => [w.id, w]));

	const pratinjau: BarisPratinjauMurid[] = [];
	const toInsert: InsertMuridPlan[] = [];
	const toUpdate: UpdateMuridPlan[] = [];
	const seenNis = new Set<string>();

	const ringkasan: RingkasanImporMurid = {
		total: parsed.baris.length,
		baru: 0,
		ubah: 0,
		tetap: 0,
		gagal: 0
	};

	const pushFail = (no: number, nis: string, nama: string, kelasLabel: string, reason: string) => {
		ringkasan.gagal += 1;
		pratinjau.push({
			no,
			nis: nis || '-',
			nama: nama || '-',
			kelasLabel: kelasLabel || '-',
			aksi: 'gagal',
			keterangan: reason
		});
	};

	for (const { no, nilai } of parsed.baris) {
		const nis = (nilai.nis ?? '').trim();
		const nama = (nilai.nama ?? '').trim();
		const kelasRaw = (nilai.kelas ?? '').trim();

		if (!nis || !nama) {
			pushFail(no, nis, nama, kelasRaw, 'NIS dan Nama wajib diisi.');
			continue;
		}

		const nisKey = normalKolom(nis);
		if (seenNis.has(nisKey)) {
			pushFail(no, nis, nama, kelasRaw, 'NIS ganda di dalam berkas ini.');
			continue;
		}
		seenNis.add(nisKey);

		const jk = keJenisKelamin(nilai.jenis_kelamin ?? '');
		if (!jk) {
			pushFail(no, nis, nama, kelasRaw, 'Jenis kelamin harus L atau P.');
			continue;
		}

		let targetKelasId = fallbackRefKelas.id;
		let belumAdaKelas = true;
		let kelasLabel = 'Belum Ada Kelas';

		if (kelasRaw) {
			const matchedKelas = kelasByNorm.get(normalKolom(kelasRaw));
			if (!matchedKelas) {
				pushFail(
					no,
					nis,
					nama,
					kelasRaw,
					`Kelas "${kelasRaw}" tidak ditemukan pada semester aktif.`
				);
				continue;
			}
			targetKelasId = matchedKelas.id;
			belumAdaKelas = false;
			kelasLabel = matchedKelas.nama;
		} else if (defaultKelas) {
			targetKelasId = defaultKelas.id;
			belumAdaKelas = false;
			kelasLabel = defaultKelas.nama;
		}

		const tglLahirRaw = (nilai.tanggal_lahir ?? '').trim();
		const tglMasukRaw = (nilai.tanggal_masuk ?? '').trim();
		const tanggalLahir = tglLahirRaw ? keTanggalIso(tglLahirRaw) : '';
		const tanggalMasuk = tglMasukRaw ? keTanggalIso(tglMasukRaw) : '';

		if (tglLahirRaw && !tanggalLahir) {
			pushFail(
				no,
				nis,
				nama,
				kelasLabel,
				`Format tanggal lahir "${tglLahirRaw}" tidak dikenali (pakai YYYY-MM-DD atau DD/MM/YYYY).`
			);
			continue;
		}
		if (tglMasukRaw && !tanggalMasuk) {
			pushFail(
				no,
				nis,
				nama,
				kelasLabel,
				`Format tanggal masuk "${tglMasukRaw}" tidak dikenali (pakai YYYY-MM-DD atau DD/MM/YYYY).`
			);
			continue;
		}

		const anakKeParsed = parseAnakKe(nilai.anak_ke ?? '');
		if (!anakKeParsed.ok) {
			pushFail(no, nis, nama, kelasLabel, `Anak Ke "${nilai.anak_ke}" harus berupa angka 1-30.`);
			continue;
		}

		const nisn = (nilai.nisn ?? '').trim();
		const tempatLahir = (nilai.tempat_lahir ?? '').trim();
		const agama = (nilai.agama ?? '').trim();
		const nik = (nilai.nik ?? '').trim();
		const pendidikanSebelumnya = (nilai.pendidikan_sebelumnya ?? '').trim();

		const alamat: AlamatInput = {
			jalan: (nilai.alamat_jalan ?? '').trim(),
			desa: (nilai.alamat_desa ?? '').trim(),
			kecamatan: (nilai.alamat_kecamatan ?? '').trim(),
			kabupaten: (nilai.alamat_kabupaten ?? '').trim(),
			provinsi: (nilai.alamat_provinsi ?? '').trim(),
			kodePos: (nilai.alamat_kode_pos ?? '').trim()
		};
		const adaAlamat = Object.values(alamat).some((v) => v !== '');

		const buildWali = (
			nKey: KolomImporMuridKey,
			pKey: KolomImporMuridKey,
			kKey: KolomImporMuridKey
		): WaliInput | null => {
			const wNama = (nilai[nKey] ?? '').trim();
			const wKerja = (nilai[pKey] ?? '').trim();
			const wKontak = (nilai[kKey] ?? '').trim();
			if (!wNama) return null;
			return { nama: wNama, pekerjaan: wKerja, kontak: wKontak };
		};

		const ayah = buildWali('nama_ayah', 'pekerjaan_ayah', 'kontak_ayah');
		const ibu = buildWali('nama_ibu', 'pekerjaan_ibu', 'kontak_ibu');
		const wali = buildWali('nama_wali', 'pekerjaan_wali', 'kontak_wali');

		const existing = muridByNis.get(nisKey);

		if (!existing) {
			ringkasan.baru += 1;
			toInsert.push({
				no,
				nis,
				nisn,
				nama,
				jenisKelamin: jk,
				kelasId: targetKelasId,
				belumAdaKelas,
				tempatLahir,
				tanggalLahir: tanggalLahir ?? '',
				agama,
				nik: nik || null,
				anakKe: anakKeParsed.value,
				pendidikanSebelumnya,
				tanggalMasuk: tanggalMasuk ?? '',
				alamat,
				adaAlamat,
				ayah,
				ibu,
				wali
			});
			pratinjau.push({
				no,
				nis,
				nama,
				kelasLabel,
				aksi: 'baru',
				keterangan: `Siswa baru (${jk})`
			});
			continue;
		}

		if (modeDuplikat === 'lewati') {
			ringkasan.tetap += 1;
			const kelasAdaLabel = existing.belumAdaKelas
				? 'Belum Ada Kelas'
				: (kelasById.get(existing.kelasId)?.nama ?? kelasLabel);
			pratinjau.push({
				no,
				nis,
				nama,
				kelasLabel: kelasAdaLabel,
				aksi: 'tetap',
				keterangan: 'Dilewati karena NIS sudah terdaftar'
			});
			continue;
		}

		// Update mode: only overwrite optional fields when uploaded value is non-empty,
		// so partial spreadsheets never erase previously saved biodata.
		const changedLabels: string[] = [];
		const muridPatch: Partial<typeof tableMurid.$inferInsert> = {};

		if (existing.nama !== nama) {
			muridPatch.nama = nama;
			changedLabels.push('nama');
		}
		if (existing.jenisKelamin !== jk) {
			muridPatch.jenisKelamin = jk;
			changedLabels.push('JK');
		}
		if (nisn && existing.nisn !== nisn) {
			muridPatch.nisn = nisn;
			changedLabels.push('NISN');
		}
		if (tempatLahir && existing.tempatLahir !== tempatLahir) {
			muridPatch.tempatLahir = tempatLahir;
			changedLabels.push('tempat lahir');
		}
		if (tanggalLahir && existing.tanggalLahir !== tanggalLahir) {
			muridPatch.tanggalLahir = tanggalLahir;
			changedLabels.push('tanggal lahir');
		}
		if (agama && existing.agama !== agama) {
			muridPatch.agama = agama;
			changedLabels.push('agama');
		}
		if (nik && (existing.nik ?? '') !== nik) {
			muridPatch.nik = nik;
			changedLabels.push('NIK');
		}
		if (anakKeParsed.value != null && existing.anakKe !== anakKeParsed.value) {
			muridPatch.anakKe = anakKeParsed.value;
			changedLabels.push('anak ke');
		}
		if (pendidikanSebelumnya && existing.pendidikanSebelumnya !== pendidikanSebelumnya) {
			muridPatch.pendidikanSebelumnya = pendidikanSebelumnya;
			changedLabels.push('pendidikan sebelumnya');
		}
		if (tanggalMasuk && existing.tanggalMasuk !== tanggalMasuk) {
			muridPatch.tanggalMasuk = tanggalMasuk;
			changedLabels.push('tanggal masuk');
		}

		// Update class only when spreadsheet specifies a class or a default class is explicitly picked.
		const hasExplicitClass = Boolean(kelasRaw || defaultKelas);
		if (hasExplicitClass) {
			if (existing.kelasId !== targetKelasId || existing.belumAdaKelas !== belumAdaKelas) {
				muridPatch.kelasId = targetKelasId;
				muridPatch.belumAdaKelas = belumAdaKelas;
				changedLabels.push('kelas');
			}
		}

		let alamatPatch: Partial<typeof tableAlamat.$inferInsert> | null = null;
		let alamatLengkapBaru: string | null = null;
		if (adaAlamat) {
			const existingAlamat = alamatById.get(existing.alamatId);
			const nextAlamat = {
				jalan: alamat.jalan || existingAlamat?.jalan || PLACEHOLDER_KOSONG,
				desa: alamat.desa || existingAlamat?.desa || PLACEHOLDER_KOSONG,
				kecamatan: alamat.kecamatan || existingAlamat?.kecamatan || PLACEHOLDER_KOSONG,
				kabupaten: alamat.kabupaten || existingAlamat?.kabupaten || PLACEHOLDER_KOSONG,
				provinsi: alamat.provinsi || existingAlamat?.provinsi || null,
				kodePos: alamat.kodePos || existingAlamat?.kodePos || null
			};
			const alamatBerubah =
				!existingAlamat ||
				existingAlamat.jalan !== nextAlamat.jalan ||
				existingAlamat.desa !== nextAlamat.desa ||
				existingAlamat.kecamatan !== nextAlamat.kecamatan ||
				existingAlamat.kabupaten !== nextAlamat.kabupaten ||
				(existingAlamat.provinsi ?? null) !== nextAlamat.provinsi ||
				(existingAlamat.kodePos ?? null) !== nextAlamat.kodePos;
			if (alamatBerubah) {
				alamatPatch = nextAlamat;
				alamatLengkapBaru = gabungAlamatLengkap(nextAlamat);
				changedLabels.push('alamat');
			}
		}

		const diffWali = (
			input: WaliInput | null,
			existingId: number | null,
			label: string
		): WaliInput | null => {
			if (!input) return null;
			const cur = existingId ? waliById.get(existingId) : undefined;
			const nextKerja = input.pekerjaan || cur?.pekerjaan || PLACEHOLDER_KOSONG;
			const nextKontak = input.kontak || cur?.kontak || '';
			if (
				!cur ||
				cur.nama !== input.nama ||
				cur.pekerjaan !== nextKerja ||
				(cur.kontak ?? '') !== nextKontak
			) {
				changedLabels.push(label);
				return { nama: input.nama, pekerjaan: nextKerja, kontak: nextKontak };
			}
			return null;
		};

		const ayahUpsert = diffWali(ayah, existing.ayahId, 'data ayah');
		const ibuUpsert = diffWali(ibu, existing.ibuId, 'data ibu');
		const waliUpsert = diffWali(wali, existing.waliId, 'data wali');

		const finalKelasLabel = hasExplicitClass
			? kelasLabel
			: existing.belumAdaKelas
				? 'Belum Ada Kelas'
				: (kelasById.get(existing.kelasId)?.nama ?? '-');

		if (changedLabels.length === 0) {
			ringkasan.tetap += 1;
			pratinjau.push({
				no,
				nis,
				nama,
				kelasLabel: finalKelasLabel,
				aksi: 'tetap',
				keterangan: 'Tidak ada perubahan'
			});
			continue;
		}

		ringkasan.ubah += 1;
		toUpdate.push({
			no,
			id: existing.id,
			nis,
			prevKelasId: existing.kelasId,
			prevBelumAdaKelas: Boolean(existing.belumAdaKelas),
			alamatId: existing.alamatId,
			ayahId: existing.ayahId,
			ibuId: existing.ibuId,
			waliId: existing.waliId,
			muridPatch,
			alamatPatch,
			alamatLengkapBaru,
			ayahUpsert,
			ibuUpsert,
			waliUpsert
		});
		pratinjau.push({
			no,
			nis,
			nama,
			kelasLabel: finalKelasLabel,
			aksi: 'ubah',
			keterangan: `Perbarui: ${changedLabels.join(', ')}`
		});
	}

	return {
		sekolahId,
		semesterId,
		ringkasan,
		pratinjau,
		toInsert,
		toUpdate,
		galatFatal: null
	};
}

async function runWithConcurrency<T>(
	items: readonly T[],
	concurrency: number,
	worker: (item: T) => Promise<void>
): Promise<void> {
	let idx = 0;
	const runners = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
		while (idx < items.length) {
			const current = items[idx];
			idx += 1;
			await worker(current);
		}
	});
	await Promise.all(runners);
}

export async function terapkanImporMurid(
	rencana: RencanaImporMurid
): Promise<HasilEksekusiImporMurid> {
	const now = new Date().toISOString();
	const pesanGagal: string[] = [];
	let dibuat = 0;
	let diubah = 0;
	const insertedMuridIds: number[] = [];
	const affectedKelasIds = new Set<number>();

	// 1. Batch-insert all new students (alamat -> wali -> murid) to keep remote RTT low.
	if (rencana.toInsert.length > 0) {
		const alamatValues = rencana.toInsert.map((item) => ({
			jalan: item.adaAlamat ? item.alamat.jalan || PLACEHOLDER_KOSONG : PLACEHOLDER_KOSONG,
			desa: item.adaAlamat ? item.alamat.desa || PLACEHOLDER_KOSONG : PLACEHOLDER_KOSONG,
			kecamatan: item.adaAlamat ? item.alamat.kecamatan || PLACEHOLDER_KOSONG : PLACEHOLDER_KOSONG,
			kabupaten: item.adaAlamat ? item.alamat.kabupaten || PLACEHOLDER_KOSONG : PLACEHOLDER_KOSONG,
			provinsi: item.alamat.provinsi || null,
			kodePos: item.alamat.kodePos || null,
			createdAt: now,
			updatedAt: now
		}));

		const insertedAlamatIds: number[] = [];
		await insertInChunks(alamatValues, 8, async (part) => {
			const rows = await db.insert(tableAlamat).values(part).returning({ id: tableAlamat.id });
			for (const row of rows) insertedAlamatIds.push(row.id);
		});

		type WaliTag = { itemIdx: number; role: 'ayah' | 'ibu' | 'wali' };
		const waliTags: WaliTag[] = [];
		const waliValues: Array<typeof tableWaliMurid.$inferInsert> = [];

		rencana.toInsert.forEach((item, itemIdx) => {
			const alamatLengkap = item.adaAlamat ? gabungAlamatLengkap(item.alamat) || null : null;
			for (const role of ['ayah', 'ibu', 'wali'] as const) {
				const w = item[role];
				if (!w) continue;
				waliTags.push({ itemIdx, role });
				waliValues.push({
					nama: w.nama,
					pekerjaan: w.pekerjaan || PLACEHOLDER_KOSONG,
					kontak: w.kontak || null,
					alamat: role === 'wali' ? null : alamatLengkap,
					createdAt: now,
					updatedAt: now
				});
			}
		});

		const waliIdByItem = new Map<
			number,
			{ ayahId: number | null; ibuId: number | null; waliId: number | null }
		>();
		if (waliValues.length > 0) {
			const insertedWaliIds: number[] = [];
			await insertInChunks(waliValues, 6, async (part) => {
				const rows = await db
					.insert(tableWaliMurid)
					.values(part)
					.returning({ id: tableWaliMurid.id });
				for (const row of rows) insertedWaliIds.push(row.id);
			});
			for (let i = 0; i < waliTags.length; i += 1) {
				const tag = waliTags[i];
				const wId = insertedWaliIds[i] ?? null;
				const slot = waliIdByItem.get(tag.itemIdx) ?? { ayahId: null, ibuId: null, waliId: null };
				if (tag.role === 'ayah') slot.ayahId = wId;
				else if (tag.role === 'ibu') slot.ibuId = wId;
				else slot.waliId = wId;
				waliIdByItem.set(tag.itemIdx, slot);
			}
		}

		const muridValues: Array<typeof tableMurid.$inferInsert> = rencana.toInsert.map((item, idx) => {
			const waliSlot = waliIdByItem.get(idx);
			return {
				nis: item.nis,
				nisn: item.nisn,
				sekolahId: rencana.sekolahId,
				semesterId: rencana.semesterId,
				kelasId: item.kelasId,
				belumAdaKelas: item.belumAdaKelas,
				status: 'aktif',
				nama: item.nama,
				tempatLahir: item.tempatLahir,
				tanggalLahir: item.tanggalLahir,
				jenisKelamin: item.jenisKelamin,
				agama: item.agama,
				pendidikanSebelumnya: item.pendidikanSebelumnya,
				tanggalMasuk: item.tanggalMasuk,
				alamatId: insertedAlamatIds[idx],
				ayahId: waliSlot?.ayahId ?? null,
				ibuId: waliSlot?.ibuId ?? null,
				waliId: waliSlot?.waliId ?? null,
				nik: item.nik,
				anakKe: item.anakKe,
				createdAt: now,
				updatedAt: now
			};
		});

		await insertInChunks(muridValues, 22, async (part) => {
			try {
				const rows = await db.insert(tableMurid).values(part).onConflictDoNothing().returning({
					id: tableMurid.id,
					kelasId: tableMurid.kelasId,
					belumAdaKelas: tableMurid.belumAdaKelas
				});
				dibuat += rows.length;
				for (const row of rows) {
					insertedMuridIds.push(row.id);
					if (!row.belumAdaKelas) affectedKelasIds.add(row.kelasId);
				}
			} catch (err) {
				// Fallback to per-row insert so one unexpected constraint error doesn't drop the batch.
				for (const single of part) {
					try {
						const rows = await db
							.insert(tableMurid)
							.values(single)
							.onConflictDoNothing()
							.returning({
								id: tableMurid.id,
								kelasId: tableMurid.kelasId,
								belumAdaKelas: tableMurid.belumAdaKelas
							});
						if (rows[0]) {
							dibuat += 1;
							insertedMuridIds.push(rows[0].id);
							if (!rows[0].belumAdaKelas) affectedKelasIds.add(rows[0].kelasId);
						}
					} catch (singleErr) {
						pesanGagal.push(`NIS ${single.nis} (${single.nama}): ${(singleErr as Error).message}`);
					}
				}
				if (pesanGagal.length === 0) {
					pesanGagal.push((err as Error).message);
				}
			}
		});
	}

	// 2. Apply updates for existing students in controlled parallel batches.
	if (rencana.toUpdate.length > 0) {
		await runWithConcurrency(rencana.toUpdate, 6, async (item) => {
			try {
				const muridSet: Partial<typeof tableMurid.$inferInsert> = {
					...item.muridPatch,
					updatedAt: now
				};

				if (item.alamatPatch) {
					await db
						.update(tableAlamat)
						.set({ ...item.alamatPatch, updatedAt: now })
						.where(eq(tableAlamat.id, item.alamatId));
				}

				const upsertWali = async (
					input: WaliInput | null,
					existingId: number | null,
					withAlamat: boolean
				): Promise<number | null> => {
					if (!input) {
						if (withAlamat && item.alamatLengkapBaru && existingId) {
							await db
								.update(tableWaliMurid)
								.set({ alamat: item.alamatLengkapBaru, updatedAt: now })
								.where(eq(tableWaliMurid.id, existingId));
						}
						return existingId;
					}
					if (existingId) {
						await db
							.update(tableWaliMurid)
							.set({
								nama: input.nama,
								pekerjaan: input.pekerjaan || PLACEHOLDER_KOSONG,
								kontak: input.kontak || null,
								...(withAlamat && item.alamatLengkapBaru ? { alamat: item.alamatLengkapBaru } : {}),
								updatedAt: now
							})
							.where(eq(tableWaliMurid.id, existingId));
						return existingId;
					}
					const inserted = await db
						.insert(tableWaliMurid)
						.values({
							nama: input.nama,
							pekerjaan: input.pekerjaan || PLACEHOLDER_KOSONG,
							kontak: input.kontak || null,
							alamat: withAlamat ? item.alamatLengkapBaru : null,
							createdAt: now,
							updatedAt: now
						})
						.returning({ id: tableWaliMurid.id });
					return inserted[0]?.id ?? null;
				};

				const nextAyahId = await upsertWali(item.ayahUpsert, item.ayahId, true);
				const nextIbuId = await upsertWali(item.ibuUpsert, item.ibuId, true);
				const nextWaliId = await upsertWali(item.waliUpsert, item.waliId, false);

				if (nextAyahId !== item.ayahId) muridSet.ayahId = nextAyahId;
				if (nextIbuId !== item.ibuId) muridSet.ibuId = nextIbuId;
				if (nextWaliId !== item.waliId) muridSet.waliId = nextWaliId;

				await db
					.update(tableMurid)
					.set(muridSet)
					.where(and(eq(tableMurid.id, item.id), eq(tableMurid.sekolahId, rencana.sekolahId)));

				diubah += 1;
				if (!item.prevBelumAdaKelas) affectedKelasIds.add(item.prevKelasId);
				const nextBelumAdaKelas =
					muridSet.belumAdaKelas !== undefined
						? Boolean(muridSet.belumAdaKelas)
						: item.prevBelumAdaKelas;
				const nextKelasId = muridSet.kelasId ?? item.prevKelasId;
				if (!nextBelumAdaKelas && nextKelasId) affectedKelasIds.add(nextKelasId);
			} catch (err) {
				pesanGagal.push(`Baris ${item.no} (NIS ${item.nis}): ${(err as Error).message}`);
			}
		});
	}

	// 3. Post-import cache invalidation & cross-semester roster propagation.
	await Promise.all(
		[...affectedKelasIds].map((kelasId) => markRekapKelasStale(kelasId, rencana.semesterId))
	);
	if (insertedMuridIds.length > 0) {
		await propagateNewStudentsToOtherSemesters(
			rencana.sekolahId,
			rencana.semesterId,
			insertedMuridIds
		);
	}
	invalidateAcademicCache(rencana.sekolahId);

	return {
		dibuat,
		diubah,
		dilewati: rencana.ringkasan.tetap,
		gagal: rencana.ringkasan.gagal + pesanGagal.length,
		pesanGagal
	};
}

export async function buatTemplateImporMuridBuffer(daftarKelasNama: string[]): Promise<Buffer> {
	const Workbook = await muatWorkbook();
	const wb = new Workbook();
	wb.creator = 'e-Rapor SMK Pratama Mulya';
	wb.title = 'Template Impor Siswa';

	const ws = wb.addWorksheet('Murid');
	const petunjuk = wb.addWorksheet('Petunjuk');

	KOLOM_TEMPLATE_MURID.forEach((kolom, i) => {
		const cell = ws.getRow(1).getCell(i + 1);
		cell.value = `${kolom.label}${kolom.wajib ? ' *' : ''}`;
		cell.font = { bold: true, color: { argb: 'FF0F172A' } };
		cell.fill = {
			type: 'pattern',
			pattern: 'solid',
			fgColor: { argb: kolom.wajib ? 'FFDBEAFE' : 'FFF1F5F9' }
		};
		ws.getColumn(i + 1).width = kolom.lebar;
	});
	ws.views = [{ state: 'frozen', ySplit: 1 }];

	const kelasColIndex = KOLOM_TEMPLATE_MURID.findIndex((k) => k.key === 'kelas') + 1;
	const jkColIndex = KOLOM_TEMPLATE_MURID.findIndex((k) => k.key === 'jenis_kelamin') + 1;
	const agamaColIndex = KOLOM_TEMPLATE_MURID.findIndex((k) => k.key === 'agama') + 1;
	const teksCols = KOLOM_TEMPLATE_MURID.map((k, i) => ({ teks: k.teks, col: i + 1 })).filter(
		(x) => x.teks
	);

	// Populate Petunjuk sheet (also holds active class list for dropdown validation).
	petunjuk.getColumn(1).width = 24;
	petunjuk.getColumn(2).width = 10;
	petunjuk.getColumn(3).width = 22;
	petunjuk.getColumn(4).width = 56;
	petunjuk.getColumn(5).width = 4;
	petunjuk.getColumn(6).width = 24;

	const titleRow = petunjuk.addRow(['Template Impor Siswa']);
	titleRow.getCell(1).font = { bold: true, size: 14 };
	petunjuk.addRow(['Isi data pada sheet Murid mulai baris ke-2. Baris kosong diabaikan.']);
	petunjuk.addRow(['Kolom bertanda * wajib diisi: NIS, Nama, dan JK (L/P).']);
	petunjuk.addRow([
		'Anda juga bisa mengunggah ulang berkas hasil Unduh Murid atau ekspor Peserta Didik Dapodik.'
	]);
	petunjuk.addRow([]);

	const headRow = petunjuk.addRow(['Kolom', 'Wajib', 'Contoh', 'Keterangan']);
	for (let c = 1; c <= 4; c += 1) headRow.getCell(c).font = { bold: true };
	for (const kolom of KOLOM_TEMPLATE_MURID) {
		petunjuk.addRow([kolom.label, kolom.wajib ? 'Ya' : '', kolom.contoh, kolom.petunjuk ?? '']);
	}

	const kelasUnik = [...new Set(daftarKelasNama.map((k) => k.trim()).filter(Boolean))];
	if (kelasUnik.length > 0) {
		const kelasHeader = petunjuk.getRow(1).getCell(6);
		kelasHeader.value = 'Kelas Semester Aktif';
		kelasHeader.font = { bold: true };
		kelasUnik.forEach((namaKelas, idx) => {
			petunjuk.getRow(idx + 2).getCell(6).value = namaKelas;
		});
	}

	const BARIS_SIAP = 500;
	for (let r = 2; r <= BARIS_SIAP; r += 1) {
		const row = ws.getRow(r);
		for (const { col } of teksCols) row.getCell(col).numFmt = '@';
		if (jkColIndex > 0) {
			row.getCell(jkColIndex).dataValidation = {
				type: 'list',
				allowBlank: true,
				formulae: ['"L,P"']
			};
		}
		if (agamaColIndex > 0) {
			row.getCell(agamaColIndex).dataValidation = {
				type: 'list',
				allowBlank: true,
				formulae: ['"Islam,Kristen,Katolik,Hindu,Buddha,Konghucu"']
			};
		}
		if (kelasColIndex > 0 && kelasUnik.length > 0) {
			row.getCell(kelasColIndex).dataValidation = {
				type: 'list',
				allowBlank: true,
				formulae: [`Petunjuk!$F$2:$F$${kelasUnik.length + 1}`]
			};
		}
	}

	const buf = await wb.xlsx.writeBuffer();
	return Buffer.from(buf as ArrayBuffer);
}
