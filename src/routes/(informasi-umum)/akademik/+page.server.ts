import db from '$lib/server/db';
import type { AcademicContext } from '$lib/server/db/academic';
import {
	activateSchoolSemester,
	activateSchoolTahunAjaran,
	invalidateAcademicCache,
	resolveSekolahAcademicContext
} from '$lib/server/db/academic';
import { copySemesterRoster, ensureSemesterRosterSynced } from '$lib/server/semester-roster';
import { backfillJurusanDariKelas, ensureJurusanSchema } from '$lib/server/db/ensure-jurusan';
import { ensurePresensiSettingsSchema } from '$lib/server/db/ensure-presensi-settings';
import { parseHariSekolahCustom } from '$lib/hari-sekolah';
import {
	tableAlamat,
	tableJadwalPelajaran,
	tableKelas,
	tableKelasPresensi,
	tableMurid,
	tablePresensiSettings,
	tableSekolah,
	tableSemester,
	tableTahunAjaran,
	tableWaliMurid,
	tableAuthUser
} from '$lib/server/db/schema';
import {
	loadKelasPresensi,
	encodeHariAktif,
	type HariAktifFlags,
	type KelasPresensiConfig
} from '$lib/server/absen/hari-efektif';
import { cookieNames, unflattenFormData } from '$lib/utils';
import { chunk, queryInChunks } from '$lib/server/db/chunk';
import { readBufferToAoA } from '$lib/utils/excel.js';
import { error, fail } from '@sveltejs/kit';
import { isAdminUser, isFullAdmin, isKepalaSekolahUser } from '../../pengguna/permissions';
import { and, desc, eq, inArray } from 'drizzle-orm';
import type { Actions, PageServerLoad } from './$types';

type TahunAjaranRow = typeof tableTahunAjaran.$inferSelect;
type SemesterRow = typeof tableSemester.$inferSelect;

type TransactionClient = Parameters<Parameters<typeof db.transaction>[0]>[0];

type CopySummary = {
	insertedKelas: number;
	updatedKelas: number;
	insertedMurid: number;
	skippedMurid: number;
	totalSourceMurid: number;
	totalSourceKelas: number;
};

const DEFAULT_DATE = '1970-01-01';
const MAX_STUDENT_IMPORT_FILE_BYTES = 10 * 1024 * 1024;
const STUDENT_IMPORT_WORKBOOK_LIMITS = {
	maxRows: 10_000,
	maxColumns: 100,
	maxCells: 250_000,
	maxUncompressedBytes: 40 * 1024 * 1024
};

function normalize(value: unknown): string {
	if (typeof value === 'string') return value.trim();
	if (typeof value === 'number') return String(value).trim();
	return '';
}

function ensureDate(value: unknown): string {
	if (value instanceof Date && !Number.isNaN(value.getTime())) {
		return value.toISOString().slice(0, 10);
	}
	const str = normalize(value);
	if (!str) return DEFAULT_DATE;
	if (/^\d{4}-\d{2}-\d{2}$/.test(str)) return str;
	const numeric = Number(str);
	if (!Number.isNaN(numeric) && numeric > 0) {
		const excelEpoch = new Date(Math.round((numeric - 25569) * 86400 * 1000));
		if (!Number.isNaN(excelEpoch.getTime())) return excelEpoch.toISOString().slice(0, 10);
	}
	const parsed = new Date(str);
	return Number.isNaN(parsed.getTime()) ? DEFAULT_DATE : parsed.toISOString().slice(0, 10);
}

function ensureJenisKelamin(value: unknown): 'L' | 'P' {
	const str = normalize(value).toUpperCase();
	return str === 'P' ? 'P' : 'L';
}

class ImportValidationError extends Error {
	constructor(message: string) {
		super(message);
		this.name = 'ImportValidationError';
	}
}

async function importKelasDanMuridFromExcel(
	file: File,
	opts: {
		sekolahId: number;
		tahunAjaranId: number;
		semesterId: number;
		kabupatenFallback?: string;
	}
) {
	if (!opts.tahunAjaranId || !opts.semesterId) {
		throw new ImportValidationError('Pilih tahun ajaran dan semester sebelum mengimpor data.');
	}
	if (file.size <= 0 || file.size > MAX_STUDENT_IMPORT_FILE_BYTES) {
		throw new ImportValidationError('Ukuran file Excel maksimal 10 MB.');
	}
	let buffer: ArrayBuffer;
	let rows: (string | number)[][];
	try {
		buffer = await file.arrayBuffer();
		rows = await readBufferToAoA(buffer, STUDENT_IMPORT_WORKBOOK_LIMITS);
	} catch (error) {
		if (error instanceof Error && error.name === 'WorkbookLimitError') {
			throw new ImportValidationError(
				`Data Excel maksimal ${STUDENT_IMPORT_WORKBOOK_LIMITS.maxRows.toLocaleString('id-ID')} baris, ${STUDENT_IMPORT_WORKBOOK_LIMITS.maxColumns} kolom, dan ${STUDENT_IMPORT_WORKBOOK_LIMITS.maxCells.toLocaleString('id-ID')} sel.`
			);
		}
		throw new ImportValidationError('File Excel tidak valid atau rusak.');
	}

	if (!Array.isArray(rows) || rows.length === 0) {
		throw new ImportValidationError('Sheet pertama pada file tidak ditemukan.');
	}

	const headerIndex = rows.findIndex(
		(row) =>
			row.some((cell) => normalize(cell).toLowerCase() === 'nama') &&
			row.some((cell) => normalize(cell).toLowerCase() === 'nipd') &&
			row.some((cell) => normalize(cell).toLowerCase().startsWith('rombel'))
	);

	if (headerIndex === -1) {
		throw new ImportValidationError('Header kolom tidak ditemukan pada file.');
	}

	const header = rows[headerIndex].map((cell) => normalize(cell));
	const canonicalize = (value: string) =>
		normalize(value)
			.toLowerCase()
			.replace(/[^a-z0-9]+/g, ' ')
			.trim();
	const headerCanonical = header.map((cell) => canonicalize(cell));

	const findColumnIndex = (...labels: string[]) => {
		for (const label of labels) {
			const canonicalLabel = canonicalize(label);
			const idx = headerCanonical.findIndex((cell) => cell === canonicalLabel);
			if (idx !== -1) return idx;
		}
		for (const label of labels) {
			const canonicalLabel = canonicalize(label);
			const idx = headerCanonical.findIndex((cell) => cell.includes(canonicalLabel));
			if (idx !== -1) return idx;
		}
		return undefined;
	};

	const findColumnByPredicate = (
		predicate: (canonical: string, original: string, index: number) => boolean
	): number | undefined => {
		const idx = header.findIndex((cell, index) => predicate(headerCanonical[index], cell, index));
		return idx >= 0 ? idx : undefined;
	};

	const idxNama = findColumnIndex('Nama', 'Nama Peserta Didik', 'Nama Siswa');
	const idxNipd = findColumnIndex('NIPD', 'NIS', 'Nomor Induk', 'No Induk');
	const idxRombel = findColumnByPredicate((canonical) => canonical.startsWith('rombel'));
	if (idxNama === undefined || idxNipd === undefined || idxRombel === undefined) {
		throw new ImportValidationError('Kolom Nama, NIPD/NIS, atau Rombel tidak lengkap.');
	}

	const idxNisn = findColumnIndex('NISN');
	const idxTempatLahir = findColumnIndex('Tempat Lahir', 'Tempat Lahir Peserta Didik');
	const idxTanggalLahir = findColumnIndex('Tanggal Lahir', 'Tanggal Lahir Peserta Didik');
	const idxJk = findColumnIndex('JK', 'Jenis Kelamin');
	const idxAgama = findColumnIndex('Agama');
	const idxAlamat = findColumnIndex('Alamat', 'Alamat Jalan', 'Alamat Peserta Didik');
	const idxKelurahan = findColumnIndex('Kelurahan', 'Kelurahan/Desa', 'Kelurahan / Desa', 'Desa');
	const idxKecamatan = findColumnIndex('Kecamatan');
	const idxKabupaten = findColumnIndex('Kabupaten', 'Kabupaten/Kota', 'Kabupaten / Kota');
	const idxKodePos = findColumnIndex('Kode Pos');
	const idxSekolahAsal = findColumnIndex('Sekolah Asal', 'Sekolah Asal Siswa');
	const idxTelepon = findColumnIndex('Telepon', 'No Telepon', 'No. Telepon', 'Telepon Rumah');
	const idxHp = findColumnIndex('HP', 'No HP', 'No. HP', 'Nomor HP', 'Nomor Hp', 'HP Siswa');
	const idxEmail = findColumnIndex('E-Mail', 'Email', 'Surel');
	const idxKontakOrangTua = findColumnIndex(
		'Kontak',
		'Kontak Orang Tua',
		'Kontak Ortu',
		'Nomor Kontak Orang Tua',
		'No HP Orang Tua',
		'No Hp Orang Tua',
		'No Hp Ortu',
		'No Telepon Orang Tua',
		'No Telpon Orang Tua',
		'No Telepon Ortu',
		'Telepon Orang Tua',
		'HP Orang Tua',
		'HP Ortu'
	);

	const idxAyahNama = findColumnIndex('Nama Ayah', 'Nama Ayah Kandung');
	const idxAyahJob = findColumnIndex('Pekerjaan Ayah', 'Pekerjaan Ayah Kandung');
	const idxAyahKontak = findColumnIndex('Kontak Ayah', 'No HP Ayah', 'No Hp Ayah', 'Telepon Ayah');
	const idxAyahBase = findColumnIndex('Data Ayah');

	const idxIbuNama = findColumnIndex('Nama Ibu', 'Nama Ibu Kandung');
	const idxIbuJob = findColumnIndex('Pekerjaan Ibu', 'Pekerjaan Ibu Kandung');
	const idxIbuKontak = findColumnIndex('Kontak Ibu', 'No HP Ibu', 'No Hp Ibu', 'Telepon Ibu');
	const idxIbuBase = findColumnIndex('Data Ibu');

	const idxWaliNama = findColumnIndex('Nama Wali', 'Nama Wali Murid');
	const idxWaliJob = findColumnIndex('Pekerjaan Wali', 'Pekerjaan Wali Murid');
	const idxWaliKontak = findColumnIndex('Kontak Wali', 'No HP Wali', 'No Hp Wali', 'Telepon Wali');
	const idxWaliBase = findColumnIndex('Data Wali');

	const ayahNameIdx =
		idxAyahNama ?? (idxAyahBase !== undefined && idxAyahBase >= 0 ? idxAyahBase : undefined);
	const ayahJobIdx =
		idxAyahJob ?? (idxAyahBase !== undefined && idxAyahBase >= 0 ? idxAyahBase + 3 : undefined);
	const ibuNameIdx =
		idxIbuNama ?? (idxIbuBase !== undefined && idxIbuBase >= 0 ? idxIbuBase : undefined);
	const ibuJobIdx =
		idxIbuJob ?? (idxIbuBase !== undefined && idxIbuBase >= 0 ? idxIbuBase + 3 : undefined);
	const waliNameIdx =
		idxWaliNama ?? (idxWaliBase !== undefined && idxWaliBase >= 0 ? idxWaliBase : undefined);
	const waliJobIdx =
		idxWaliJob ?? (idxWaliBase !== undefined && idxWaliBase >= 0 ? idxWaliBase + 3 : undefined);

	const dataRows = rows
		.slice(headerIndex + 1)
		.filter((row) => idxNama !== undefined && normalize(row[idxNama]) !== '');

	const timestamp = new Date().toISOString();
	const rombelMap = new Map<string, string>();

	type WaliPayload = {
		nama: string;
		pekerjaan: string;
		kontak?: string | null;
		alamat?: string | null;
	};

	type StudentPayload = {
		nama: string;
		nis: string;
		rombel: string;
		nisn: string;
		tempatLahir: string;
		tanggalLahir: string;
		jk: 'L' | 'P';
		agama: string;
		alamat: string;
		desa: string;
		kecamatan: string;
		kabupaten: string;
		kodePos?: string;
		pendidikanSebelumnya: string;
		tanggalMasuk: string;
		ayah: WaliPayload | null;
		ibu: WaliPayload | null;
		wali: WaliPayload | null;
	};

	const chooseKontak = (row: (string | number)[]): string => {
		const kontakOrtu = idxKontakOrangTua !== undefined ? normalize(row[idxKontakOrangTua]) : '';
		if (kontakOrtu) return kontakOrtu;
		const kontakAyah = idxAyahKontak !== undefined ? normalize(row[idxAyahKontak]) : '';
		if (kontakAyah) return kontakAyah;
		const kontakIbu = idxIbuKontak !== undefined ? normalize(row[idxIbuKontak]) : '';
		if (kontakIbu) return kontakIbu;
		const kontakWali = idxWaliKontak !== undefined ? normalize(row[idxWaliKontak]) : '';
		if (kontakWali) return kontakWali;
		const hp = idxHp !== undefined ? normalize(row[idxHp]) : '';
		if (hp) return hp;
		const telp = idxTelepon !== undefined ? normalize(row[idxTelepon]) : '';
		if (telp) return telp;
		const email = idxEmail !== undefined ? normalize(row[idxEmail]) : '';
		return email;
	};

	const buildWaliPayload = (
		row: (string | number)[],
		nameIdx?: number,
		jobIdx?: number,
		kontak?: string,
		alamatLengkap?: string
	): WaliPayload | null => {
		if (nameIdx === undefined) return null;
		const nama = normalize(row[nameIdx]);
		if (!nama) return null;
		const pekerjaan = jobIdx !== undefined ? normalize(row[jobIdx]) : '';
		return {
			nama,
			pekerjaan: pekerjaan || 'Belum diisi',
			kontak: kontak || null,
			alamat: alamatLengkap || null
		};
	};

	const students = dataRows
		.map((row) => {
			const nama = normalize(row[idxNama]).trim();
			const nis = normalize(row[idxNipd]).replace(/\.0$/, '').trim();
			const rombel = normalize(row[idxRombel]).trim();
			if (!nama || !nis || !rombel) return null;
			rombelMap.set(rombel.toLowerCase(), rombel);

			const alamat = normalize(idxAlamat !== undefined ? row[idxAlamat] : '') || 'Belum diisi';
			const desa = normalize(idxKelurahan !== undefined ? row[idxKelurahan] : '') || 'Belum diisi';
			const kecamatan =
				normalize(idxKecamatan !== undefined ? row[idxKecamatan] : '') || 'Belum diisi';
			const kabupaten =
				normalize(idxKabupaten !== undefined ? row[idxKabupaten] : '') ||
				opts.kabupatenFallback ||
				'Belum diisi';
			const alamatLengkap = [alamat, desa, kecamatan, kabupaten]
				.filter((value) => !!value && value !== 'Belum diisi')
				.join(', ');
			const alamatUntukWali = alamatLengkap || (alamat !== 'Belum diisi' ? alamat : null);
			const kontakOrangTua = chooseKontak(row);
			const kontakAyah = idxAyahKontak !== undefined ? normalize(row[idxAyahKontak]) : '';
			const kontakIbu = idxIbuKontak !== undefined ? normalize(row[idxIbuKontak]) : '';
			const kontakWali = idxWaliKontak !== undefined ? normalize(row[idxWaliKontak]) : '';

			return {
				nama,
				nis,
				rombel,
				nisn: normalize(idxNisn !== undefined ? row[idxNisn] : '').trim() || `BELUM-${nis}`,
				tempatLahir:
					normalize(idxTempatLahir !== undefined ? row[idxTempatLahir] : '') || 'Tidak diketahui',
				tanggalLahir: ensureDate(
					idxTanggalLahir !== undefined ? row[idxTanggalLahir] : DEFAULT_DATE
				),
				jk: ensureJenisKelamin(idxJk !== undefined ? row[idxJk] : 'L'),
				agama: normalize(idxAgama !== undefined ? row[idxAgama] : '') || 'Belum diisi',
				alamat,
				desa,
				kecamatan,
				kabupaten,
				kodePos: normalize(idxKodePos !== undefined ? row[idxKodePos] : '') || undefined,
				pendidikanSebelumnya:
					normalize(idxSekolahAsal !== undefined ? row[idxSekolahAsal] : '') || 'Belum diisi',
				tanggalMasuk: timestamp.slice(0, 10),
				ayah: buildWaliPayload(
					row,
					ayahNameIdx,
					ayahJobIdx,
					kontakAyah || kontakOrangTua,
					alamatUntukWali ?? undefined
				),
				ibu: buildWaliPayload(
					row,
					ibuNameIdx,
					ibuJobIdx,
					kontakIbu || kontakOrangTua,
					alamatUntukWali ?? undefined
				),
				wali: buildWaliPayload(
					row,
					waliNameIdx,
					waliJobIdx,
					kontakWali || kontakOrangTua,
					alamatUntukWali ?? undefined
				)
			} satisfies StudentPayload;
		})
		.filter(Boolean) as StudentPayload[];

	const upsertWali = async (
		tx: TransactionClient,
		existingId: number | null | undefined,
		payload: WaliPayload | null
	): Promise<number | null> => {
		if (!payload || !payload.nama) {
			return existingId ?? null;
		}

		const values = {
			nama: payload.nama,
			pekerjaan: payload.pekerjaan || 'Belum diisi',
			kontak: payload.kontak && payload.kontak.length ? payload.kontak : null,
			alamat: payload.alamat && payload.alamat.length ? payload.alamat : null,
			updatedAt: timestamp
		};

		if (existingId) {
			await tx.update(tableWaliMurid).set(values).where(eq(tableWaliMurid.id, existingId));
			return existingId;
		}

		const [inserted] = await tx
			.insert(tableWaliMurid)
			.values(values)
			.returning({ id: tableWaliMurid.id });

		return inserted?.id ?? null;
	};

	if (!students.length) {
		throw new ImportValidationError('Tidak ada baris data valid pada file.');
	}

	const rombelNames = Array.from(rombelMap.values());

	await ensureJurusanSchema();

	let insertedKelas = 0;
	let insertedMurid = 0;
	let updatedMurid = 0;

	await db.transaction(async (tx) => {
		const existingKelas = rombelNames.length
			? await queryInChunks(rombelNames, (part) =>
					tx.query.tableKelas.findMany({
						where: and(
							eq(tableKelas.sekolahId, opts.sekolahId),
							eq(tableKelas.tahunAjaranId, opts.tahunAjaranId),
							eq(tableKelas.semesterId, opts.semesterId),
							inArray(tableKelas.nama, part)
						)
					})
				)
			: [];

		const kelasMap = new Map<string, number>();
		for (const item of existingKelas) {
			if (item.tahunAjaranId !== opts.tahunAjaranId || item.semesterId !== opts.semesterId) {
				await tx
					.update(tableKelas)
					.set({
						tahunAjaranId: opts.tahunAjaranId,
						semesterId: opts.semesterId,
						updatedAt: timestamp
					})
					.where(eq(tableKelas.id, item.id));
			}
			kelasMap.set(item.nama.toLowerCase(), item.id);
		}

		const newKelasValues = rombelNames
			.filter((nama) => !kelasMap.has(nama.toLowerCase()))
			.map((nama) => ({
				nama,
				sekolahId: opts.sekolahId,
				tahunAjaranId: opts.tahunAjaranId,
				semesterId: opts.semesterId,
				updatedAt: timestamp
			}));
		if (newKelasValues.length) {
			for (const part of chunk(newKelasValues, 18)) {
				const inserted = await tx
					.insert(tableKelas)
					.values(part)
					.returning({ id: tableKelas.id, nama: tableKelas.nama });
				inserted.forEach((item) => kelasMap.set(item.nama.toLowerCase(), item.id));
				insertedKelas += inserted.length;
			}
		}

		const nisList = students.map((s) => s.nis);
		const existingMurid = nisList.length
			? await queryInChunks(nisList, (part) =>
					tx.query.tableMurid.findMany({
						where: and(
							eq(tableMurid.sekolahId, opts.sekolahId),
							eq(tableMurid.semesterId, opts.semesterId),
							inArray(tableMurid.nis, part)
						)
					})
				)
			: [];
		const muridByNis = new Map(existingMurid.map((item) => [item.nis, item]));

		for (const student of students) {
			const kelasId = kelasMap.get(student.rombel.toLowerCase());
			if (!kelasId) continue;

			const existing = muridByNis.get(student.nis);
			if (existing) {
				const ayahId = await upsertWali(tx, existing.ayahId, student.ayah);
				const ibuId = await upsertWali(tx, existing.ibuId, student.ibu);
				const waliId = await upsertWali(tx, existing.waliId, student.wali);
				await tx
					.update(tableMurid)
					.set({
						nama: student.nama,
						nisn: student.nisn,
						tempatLahir: student.tempatLahir,
						tanggalLahir: student.tanggalLahir,
						jenisKelamin: student.jk,
						agama: student.agama,
						pendidikanSebelumnya: student.pendidikanSebelumnya,
						tanggalMasuk: student.tanggalMasuk,
						ayahId,
						ibuId,
						waliId,
						kelasId,
						semesterId: opts.semesterId,
						updatedAt: timestamp
					})
					.where(eq(tableMurid.id, existing.id));
				updatedMurid += 1;
				continue;
			}

			const [alamat] = await tx
				.insert(tableAlamat)
				.values({
					jalan: student.alamat,
					desa: student.desa,
					kecamatan: student.kecamatan,
					kabupaten: student.kabupaten,
					kodePos: student.kodePos,
					updatedAt: timestamp
				})
				.returning({ id: tableAlamat.id });

			const ayahId = await upsertWali(tx, null, student.ayah);
			const ibuId = await upsertWali(tx, null, student.ibu);
			const waliId = await upsertWali(tx, null, student.wali);

			await tx.insert(tableMurid).values({
				sekolahId: opts.sekolahId,
				kelasId,
				semesterId: opts.semesterId,
				nama: student.nama,
				nis: student.nis,
				nisn: student.nisn,
				tempatLahir: student.tempatLahir,
				tanggalLahir: student.tanggalLahir,
				jenisKelamin: student.jk,
				agama: student.agama,
				pendidikanSebelumnya: student.pendidikanSebelumnya,
				tanggalMasuk: student.tanggalMasuk,
				alamatId: alamat.id,
				ayahId,
				ibuId,
				waliId,
				updatedAt: timestamp
			});
			insertedMurid += 1;
		}
	});

	if (insertedKelas > 0) {
		await backfillJurusanDariKelas({ force: true });
	}

	return {
		message: `Impor selesai: ${insertedKelas} kelas baru, ${insertedMurid} murid baru, ${updatedMurid} murid diperbarui.`
	} as const;
}

async function copyKelasDanMuridDariGanjilKeGenap(opts: {
	sekolahId: number;
	sourceSemester: SemesterRow;
	targetSemester: SemesterRow;
}): Promise<CopySummary> {
	const summary = await db.transaction((tx) =>
		copySemesterRoster(tx, {
			sekolahId: opts.sekolahId,
			sourceSemesterId: opts.sourceSemester.id,
			targetSemesterId: opts.targetSemester.id,
			targetTahunAjaranId: opts.targetSemester.tahunAjaranId,
			syncExistingKelasMetadata: true,
			includeMurid: true,
			includeMapel: true
		})
	);
	invalidateAcademicCache(opts.sekolahId);
	return {
		insertedKelas: summary.insertedKelas,
		updatedKelas: summary.updatedKelas,
		insertedMurid: summary.insertedMurid,
		skippedMurid: summary.skippedMurid,
		totalSourceMurid: summary.totalSourceMurid,
		totalSourceKelas: summary.totalSourceKelas
	};
}

function canManageAkademikUser(user: App.Locals['user'] | null | undefined): boolean {
	if (!user) return false;
	const permissions = (user as { permissions?: string[] }).permissions ?? [];
	return isAdminUser(user) || permissions.includes('informasi_umum_akademik');
}

export const load: PageServerLoad = async ({ locals, depends }) => {
	depends('app:akademik');

	const meta: PageMeta = {
		title: 'Akademik',
		description: 'Kelola sekolah aktif, tahun ajaran, semester, presensi, dan jadwal pelajaran.'
	};

	const activeSekolahId = locals.sekolah?.id ?? null;
	let tahunAjaranList: Array<TahunAjaranRow & { semester: SemesterRow[] }> = [];
	let activeTahunAjaranId: number | null = null;
	let activeSemesterId: number | null = null;
	let defaultTahunAjaranId: number | null = null;
	let defaultSemesterId: number | null = null;
	let tanggalBagiRaport: AcademicContext['tanggalBagiRaport'] = {};
	let tanggalMasuk: AcademicContext['tanggalMasuk'] = {};

	const [sekolahList, academicContext] = await Promise.all([
		isFullAdmin(locals.user)
			? db.query.tableSekolah.findMany({
					columns: { logo: false },
					orderBy: [desc(tableSekolah.id)]
				})
			: activeSekolahId
				? db.query.tableSekolah.findMany({
						columns: { logo: false },
						where: eq(tableSekolah.id, activeSekolahId)
					})
				: Promise.resolve([]),
		activeSekolahId ? resolveSekolahAcademicContext(activeSekolahId) : null
	]);

	if (academicContext) {
		({
			tahunAjaranList,
			activeTahunAjaranId,
			activeSemesterId,
			defaultTahunAjaranId,
			defaultSemesterId,
			tanggalBagiRaport,
			tanggalMasuk
		} = academicContext);
	}

	let presensiSettingsList: (typeof tablePresensiSettings.$inferSelect)[] = [];
	let kelasList: Array<{ id: number; nama: string }> = [];
	let kelasPresensi: Record<number, KelasPresensiConfig> = {};
	if (activeSekolahId) {
		await ensurePresensiSettingsSchema();
		presensiSettingsList = await db.query.tablePresensiSettings.findMany({
			where: eq(tablePresensiSettings.sekolahId, activeSekolahId)
		});
		if (activeSemesterId) {
			[kelasList, kelasPresensi] = await Promise.all([
				db.query.tableKelas.findMany({
					where: and(
						eq(tableKelas.sekolahId, activeSekolahId),
						eq(tableKelas.semesterId, activeSemesterId)
					),
					columns: { id: true, nama: true },
					orderBy: [tableKelas.nama]
				}),
				loadKelasPresensi(activeSekolahId)
			]);
		}
	}

	return {
		meta,
		sekolahList,
		activeSekolahId,
		tahunAjaranList,
		activeTahunAjaranId,
		activeSemesterId,
		defaultTahunAjaranId,
		defaultSemesterId,
		tanggalBagiRaport,
		tanggalMasuk,
		presensiSettingsList,
		kelasList,
		kelasPresensi
	};
};

export const actions: Actions = {
	switch: async ({ request, cookies, locals }) => {
		const formData = await request.formData();
		const sekolahIdRaw = formData.get('sekolahId');

		const sekolahId = Number(sekolahIdRaw);
		if (!sekolahIdRaw || Number.isNaN(sekolahId)) {
			error(400, 'Identitas sekolah tidak valid');
		}

		const sekolah = await db.query.tableSekolah.findFirst({
			columns: { id: true, nama: true },
			where: eq(tableSekolah.id, sekolahId)
		});

		if (!sekolah) {
			error(404, 'Data sekolah tidak ditemukan');
		}

		// Kepala sekolah is locked to their own sekolah — cannot switch active sekolah.
		const authUser = locals.user as {
			type?: string;
			operatorLevel?: string | null;
			sekolahId?: number | null;
		} | null;
		if (
			(isKepalaSekolahUser(authUser) || !isFullAdmin(authUser)) &&
			authUser?.sekolahId !== sekolah.id
		) {
			error(403, 'Kepala Sekolah hanya dapat mengakses sekolah aktifnya.');
		}

		const secure = locals.requestIsSecure ?? false;
		cookies.set(cookieNames.ACTIVE_SEKOLAH_ID, String(sekolah.id), {
			path: '/',
			secure
		});
		locals.sekolahDirty = true;

		// Persist the selected sekolah on the user's account so admin users
		// will retain their last-active sekolah across server restarts.
		try {
			if (locals.user && isFullAdmin(locals.user)) {
				await db
					.update(tableAuthUser)
					.set({ sekolahId: sekolah.id })
					.where(eq(tableAuthUser.id, Number((locals.user as { id?: number }).id)));
			}
		} catch (err) {
			console.warn('[akademik.switch] failed to persist sekolahId to user record', err);
		}

		const context = await resolveSekolahAcademicContext(sekolah.id, null);
		cookies.delete(cookieNames.ACTIVE_SEMESTER_ID, { path: '/', secure });
		const currentKelasCookie = cookies.get(cookieNames.ACTIVE_KELAS_ID);
		if (!(currentKelasCookie === 'semua' && isAdminUser(locals.user))) {
			cookies.delete(cookieNames.ACTIVE_KELAS_ID, { path: '/', secure });
		}

		return {
			message: `Sekolah aktif: ${sekolah.nama}`,
			activeSekolahId: sekolah.id,
			...context
		};
	},
	save: async ({ request, locals, cookies }) => {
		if (!canManageAkademikUser(locals.user)) {
			return fail(403, { fail: 'Anda tidak memiliki izin untuk mengubah pengaturan akademik.' });
		}
		const sekolahId = locals.sekolah?.id;
		if (!sekolahId) {
			return fail(400, { fail: 'Pilih sekolah terlebih dahulu' });
		}

		const formData = await request.formData();
		const tahunAjaranIdRaw = formData.get('tahunAjaranId');
		const semesterIdRaw = formData.get('semesterId');
		const tahunAjaranCandidate = Number(tahunAjaranIdRaw);
		const semesterCandidate = Number(semesterIdRaw);
		const hasSemester = Number.isFinite(semesterCandidate) && semesterCandidate > 0;
		const hasTahunAjaran = Number.isFinite(tahunAjaranCandidate) && tahunAjaranCandidate > 0;

		let resolvedTahunAjaranId: number | null = hasTahunAjaran ? tahunAjaranCandidate : null;
		const resolvedSemesterId: number | null = hasSemester ? semesterCandidate : null;

		let semesterRecord:
			(typeof tableSemester.$inferSelect & { tahunAjaran: TahunAjaranRow }) | null = null;
		let tahunAjaranRecord:
			(typeof tableTahunAjaran.$inferSelect & { semester: SemesterRow[] }) | null = null;

		if (resolvedSemesterId) {
			const semesterRow = await db.query.tableSemester.findFirst({
				where: eq(tableSemester.id, resolvedSemesterId),
				with: { tahunAjaran: true }
			});

			if (!semesterRow || semesterRow.tahunAjaran.sekolahId !== sekolahId) {
				return fail(404, { fail: 'Data semester tidak ditemukan.' });
			}

			if (hasTahunAjaran && semesterRow.tahunAjaranId !== tahunAjaranCandidate) {
				return fail(400, { fail: 'Semester tidak sesuai dengan tahun ajaran yang dipilih.' });
			}

			resolvedTahunAjaranId = semesterRow.tahunAjaranId;
			semesterRecord = semesterRow;
		} else if (resolvedTahunAjaranId) {
			const tahunAjaranRow = await db.query.tableTahunAjaran.findFirst({
				where: and(
					eq(tableTahunAjaran.id, resolvedTahunAjaranId),
					eq(tableTahunAjaran.sekolahId, sekolahId)
				),
				with: { semester: true }
			});

			if (!tahunAjaranRow) {
				return fail(404, { fail: 'Data tahun ajaran tidak ditemukan.' });
			}
			tahunAjaranRecord = tahunAjaranRow;
		}

		let importMessage: string | null = null;
		const fileField = (formData.get('data') ?? formData.get('file')) as File | null;
		if (fileField instanceof File && fileField.size > 0) {
			if (!resolvedTahunAjaranId || !resolvedSemesterId) {
				return fail(400, { fail: 'Pilih tahun ajaran dan semester sebelum mengimpor data.' });
			}

			try {
				const { message } = await importKelasDanMuridFromExcel(fileField, {
					sekolahId,
					tahunAjaranId: resolvedTahunAjaranId,
					semesterId: resolvedSemesterId,
					kabupatenFallback: locals.sekolah?.alamat?.kabupaten ?? undefined
				});
				importMessage = message;
			} catch (err) {
				if (err instanceof ImportValidationError) {
					return fail(400, { fail: err.message });
				}
				throw err;
			}
		}

		if (semesterRecord) {
			await activateSchoolSemester(sekolahId, semesterRecord.id);
		} else if (tahunAjaranRecord) {
			await activateSchoolTahunAjaran(sekolahId, tahunAjaranRecord.id);
		}

		const form = unflattenFormData<{
			ganjil?: { id?: string; tanggalBagiRaport?: string; tanggalMasuk?: string };
			genap?: { id?: string; tanggalBagiRaport?: string; tanggalMasuk?: string };
		}>(formData);

		const ids = [form.ganjil?.id, form.genap?.id]
			.map((value) => Number(value))
			.filter((value) => Number.isFinite(value) && value > 0) as number[];

		if (ids.length) {
			const semesterList = await db.query.tableSemester.findMany({
				where: inArray(tableSemester.id, ids),
				with: { tahunAjaran: true }
			});

			for (const semester of semesterList) {
				if (semester.tahunAjaran.sekolahId !== sekolahId) {
					return fail(403, { fail: 'Semester tidak sesuai dengan sekolah aktif' });
				}
			}

			await db.transaction(async (tx) => {
				for (const semester of semesterList) {
					const tipe = semester.tipe as 'ganjil' | 'genap';
					const tanggal = form[tipe]?.tanggalBagiRaport?.trim() || null;
					const tanggalMasukVal = form[tipe]?.tanggalMasuk?.trim() || null;
					await tx
						.update(tableSemester)
						.set({ tanggalBagiRaport: tanggal, tanggalMasuk: tanggalMasukVal })
						.where(eq(tableSemester.id, semester.id));
				}
			});
		}

		invalidateAcademicCache(sekolahId);
		const targetPreferred = semesterRecord
			? semesterRecord.id
			: tahunAjaranRecord
				? null
				: undefined;
		const context = await resolveSekolahAcademicContext(sekolahId, targetPreferred);
		if ((semesterRecord || tahunAjaranRecord) && context.activeSemesterId) {
			const secure = locals.requestIsSecure ?? false;
			cookies.set(cookieNames.ACTIVE_SEMESTER_ID, String(context.activeSemesterId), {
				path: '/',
				maxAge: 31536000,
				sameSite: 'lax',
				httpOnly: false,
				secure
			});
			const currentKelasCookie = cookies.get(cookieNames.ACTIVE_KELAS_ID);
			if (!(currentKelasCookie === 'semua' && isAdminUser(locals.user))) {
				cookies.delete(cookieNames.ACTIVE_KELAS_ID, { path: '/', secure });
			}
		}

		return {
			message: importMessage ? `Pengaturan tersimpan. ${importMessage}` : 'Pengaturan tersimpan',
			activeSekolahId: sekolahId,
			...context
		};
	},
	'copy-semester': async ({ request, locals }) => {
		if (!canManageAkademikUser(locals.user)) {
			return fail(403, { fail: 'Anda tidak memiliki izin untuk menyalin semester.' });
		}
		const sekolahId = locals.sekolah?.id;
		if (!sekolahId) {
			return fail(400, { fail: 'Pilih sekolah terlebih dahulu' });
		}

		const formData = await request.formData();
		const targetSemesterId = Number(formData.get('targetSemesterId'));
		const sourceSemesterIdRaw = formData.get('sourceSemesterId');
		const sourceSemesterId = sourceSemesterIdRaw ? Number(sourceSemesterIdRaw) : null;

		if (!Number.isFinite(targetSemesterId) || targetSemesterId <= 0) {
			return fail(400, { fail: 'Semester tujuan tidak valid.' });
		}

		const targetSemester = await db.query.tableSemester.findFirst({
			where: eq(tableSemester.id, targetSemesterId),
			with: { tahunAjaran: true }
		});

		if (!targetSemester || targetSemester.tahunAjaran.sekolahId !== sekolahId) {
			return fail(404, { fail: 'Semester tujuan tidak ditemukan.' });
		}

		if (targetSemester.tipe !== 'genap') {
			return fail(400, { fail: 'Penyalinan hanya tersedia untuk semester genap.' });
		}

		let sourceSemester:
			(typeof tableSemester.$inferSelect & { tahunAjaran: TahunAjaranRow }) | null;

		if (Number.isFinite(sourceSemesterId) && (sourceSemesterId ?? 0) > 0) {
			const candidate = await db.query.tableSemester.findFirst({
				where: eq(tableSemester.id, Number(sourceSemesterId)),
				with: { tahunAjaran: true }
			});

			if (
				!candidate ||
				candidate.tipe !== 'ganjil' ||
				candidate.tahunAjaranId !== targetSemester.tahunAjaranId ||
				candidate.tahunAjaran.sekolahId !== sekolahId
			) {
				return fail(404, { fail: 'Semester ganjil sumber tidak valid.' });
			}

			sourceSemester = candidate ?? null;
		} else {
			const fetched = await db.query.tableSemester.findFirst({
				where: and(
					eq(tableSemester.tahunAjaranId, targetSemester.tahunAjaranId),
					eq(tableSemester.tipe, 'ganjil')
				),
				with: { tahunAjaran: true }
			});
			sourceSemester = fetched ?? null;
		}

		if (!sourceSemester || sourceSemester.tahunAjaran.sekolahId !== sekolahId) {
			return fail(404, { fail: 'Semester ganjil sumber tidak ditemukan.' });
		}

		if (sourceSemester.id === targetSemester.id) {
			return fail(400, { fail: 'Semester tujuan tidak boleh sama dengan semester sumber.' });
		}

		const summary = await copyKelasDanMuridDariGanjilKeGenap({
			sekolahId,
			sourceSemester,
			targetSemester
		});

		if (summary.totalSourceKelas === 0) {
			return fail(400, { fail: 'Tidak ada kelas pada semester ganjil untuk disalin.' });
		}

		const context = await resolveSekolahAcademicContext(sekolahId);

		const kelasParts: string[] = [];
		if (summary.insertedKelas) {
			kelasParts.push(`${summary.insertedKelas} kelas baru`);
		}
		if (summary.updatedKelas) {
			kelasParts.push(`${summary.updatedKelas} kelas diperbarui`);
		}

		const kelasInfo = kelasParts.length ? kelasParts.join(', ') : 'Tidak ada perubahan kelas';
		const muridInfo = summary.insertedMurid
			? `${summary.insertedMurid} murid disalin`
			: 'Tidak ada murid yang disalin';
		const skippedInfo = summary.skippedMurid
			? ` ${summary.skippedMurid} murid dilewati karena sudah ada pada semester genap.`
			: '';

		return {
			message: `Penyalinan semester selesai. ${kelasInfo}. ${muridInfo}.${skippedInfo}`,
			activeSekolahId: sekolahId,
			...context
		};
	},
	'set-tahun-ajaran': async ({ request, locals, cookies }) => {
		if (!canManageAkademikUser(locals.user)) {
			return fail(403, { fail: 'Anda tidak memiliki izin untuk mengubah tahun ajaran aktif.' });
		}
		const sekolahId = locals.sekolah?.id;
		if (!sekolahId) {
			return fail(400, { fail: 'Pilih sekolah terlebih dahulu' });
		}

		const formData = await request.formData();
		const tahunAjaranId = Number(formData.get('tahunAjaranId'));
		if (!tahunAjaranId) {
			return fail(400, { fail: 'Tahun ajaran tidak valid' });
		}

		const activated = await activateSchoolTahunAjaran(sekolahId, tahunAjaranId);
		if (!activated) {
			return fail(404, { fail: 'Data tahun ajaran tidak ditemukan' });
		}
		if (activated.semester?.id) {
			await ensureSemesterRosterSynced(sekolahId, activated.semester.id);
		}

		const context = await resolveSekolahAcademicContext(sekolahId, null);
		const secure = locals.requestIsSecure ?? false;
		if (context.activeSemesterId) {
			cookies.set(cookieNames.ACTIVE_SEMESTER_ID, String(context.activeSemesterId), {
				path: '/',
				maxAge: 31536000,
				sameSite: 'lax',
				httpOnly: false,
				secure
			});
		} else {
			cookies.delete(cookieNames.ACTIVE_SEMESTER_ID, { path: '/', secure });
		}
		const currentKelasCookie = cookies.get(cookieNames.ACTIVE_KELAS_ID);
		if (!(currentKelasCookie === 'semua' && isAdminUser(locals.user))) {
			cookies.delete(cookieNames.ACTIVE_KELAS_ID, { path: '/', secure });
		}
		return {
			message: 'Tahun ajaran aktif diperbarui',
			activeSekolahId: sekolahId,
			...context
		};
	},
	'set-semester': async ({ request, locals, cookies }) => {
		if (!canManageAkademikUser(locals.user)) {
			return fail(403, { fail: 'Anda tidak memiliki izin untuk mengubah semester aktif.' });
		}
		const sekolahId = locals.sekolah?.id;
		if (!sekolahId) {
			return fail(400, { fail: 'Pilih sekolah terlebih dahulu' });
		}

		const formData = await request.formData();
		const semesterId = Number(formData.get('semesterId'));
		if (!semesterId) {
			return fail(400, { fail: 'Semester tidak valid' });
		}

		const activated = await activateSchoolSemester(sekolahId, semesterId);
		if (!activated) {
			return fail(404, { fail: 'Data semester tidak ditemukan' });
		}
		await ensureSemesterRosterSynced(sekolahId, activated.semester.id);

		const context = await resolveSekolahAcademicContext(sekolahId, activated.semester.id);
		const secure = locals.requestIsSecure ?? false;
		cookies.set(cookieNames.ACTIVE_SEMESTER_ID, String(activated.semester.id), {
			path: '/',
			maxAge: 31536000,
			sameSite: 'lax',
			httpOnly: false,
			secure
		});
		const currentKelasCookie = cookies.get(cookieNames.ACTIVE_KELAS_ID);
		if (!(currentKelasCookie === 'semua' && isAdminUser(locals.user))) {
			cookies.delete(cookieNames.ACTIVE_KELAS_ID, { path: '/', secure });
		}
		return {
			message: `Semester aktif sekolah ditetapkan ke ${activated.tahunAjaran.nama} · ${activated.semester.nama}.`,
			activeSekolahId: sekolahId,
			...context
		};
	},
	'update-rapor': async ({ request, locals }) => {
		if (!canManageAkademikUser(locals.user)) {
			return fail(403, { fail: 'Anda tidak memiliki izin untuk mengubah tanggal rapor.' });
		}
		const sekolahId = locals.sekolah?.id;
		if (!sekolahId) {
			return fail(400, { fail: 'Pilih sekolah terlebih dahulu' });
		}

		const formData = await request.formData();
		const form = unflattenFormData<{
			ganjil?: { id?: string; tanggalBagiRaport?: string; tanggalMasuk?: string };
			genap?: { id?: string; tanggalBagiRaport?: string; tanggalMasuk?: string };
		}>(formData);

		const ids = [form.ganjil?.id, form.genap?.id]
			.map((value) => Number(value))
			.filter((value) => Number.isFinite(value)) as number[];

		if (!ids.length) {
			return fail(400, { fail: 'Tidak ada semester yang diperbarui' });
		}

		const semesterList = await db.query.tableSemester.findMany({
			where: inArray(tableSemester.id, ids),
			with: { tahunAjaran: true }
		});

		for (const semester of semesterList) {
			if (semester.tahunAjaran.sekolahId !== sekolahId) {
				return fail(403, { fail: 'Semester tidak sesuai dengan sekolah aktif' });
			}
		}

		await db.transaction(async (tx) => {
			for (const semester of semesterList) {
				const tipe = semester.tipe as 'ganjil' | 'genap';
				const tanggal = form[tipe]?.tanggalBagiRaport?.trim() || null;
				const tanggalMasukVal = form[tipe]?.tanggalMasuk?.trim() || null;
				await tx
					.update(tableSemester)
					.set({ tanggalBagiRaport: tanggal, tanggalMasuk: tanggalMasukVal })
					.where(eq(tableSemester.id, semester.id));
			}
		});

		invalidateAcademicCache(sekolahId);
		return { message: 'Tanggal bagi rapor diperbarui' };
	},
	savePresensiSettings: async ({ request, locals }) => {
		const sekolahId = locals.sekolah?.id ?? null;
		if (!sekolahId) {
			return fail(401, { fail: 'Sekolah tidak ditemukan' });
		}

		if (locals.user?.type === 'user') {
			return fail(403, { fail: 'Anda tidak memiliki izin untuk mengubah pengaturan presensi' });
		}

		const formData = await request.formData();
		const tahunAjaranId = Number(formData.get('tahunAjaranId'));
		if (!tahunAjaranId) {
			return fail(400, { fail: 'Tahun ajaran tidak valid' });
		}

		const tahunAjaran = await db.query.tableTahunAjaran.findFirst({
			where: and(eq(tableTahunAjaran.id, tahunAjaranId), eq(tableTahunAjaran.sekolahId, sekolahId))
		});
		if (!tahunAjaran) {
			return fail(404, { fail: 'Data tahun ajaran tidak ditemukan' });
		}

		const jamMasuk = formData.get('jamMasuk')?.toString().trim() ?? '';
		const jamPulang = formData.get('jamPulang')?.toString().trim() ?? '';
		const hariSekolahRaw = formData.get('hariSekolah')?.toString().trim() ?? '';
		const hariSekolahCustomRaw = formData.get('hariSekolahCustom')?.toString() ?? '';
		const tipePresensi = formData.get('tipePresensi')?.toString().trim() ?? '';
		const liburNasionalRaw = formData.get('liburNasional')?.toString() ?? '[]';

		let liburNasionalParsed: string[] = [];
		try {
			const parsed = JSON.parse(liburNasionalRaw);
			if (Array.isArray(parsed)) {
				liburNasionalParsed = parsed.filter(
					(d: unknown) => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d)
				);
			}
		} catch {
			// invalid JSON, use empty array
		}
		const liburNasional = JSON.stringify(liburNasionalParsed);

		const liburSemesterRaw = formData.get('liburSemester')?.toString() ?? '[]';
		let liburSemesterParsed: Array<{ start: string; end: string }> = [];
		try {
			const parsed = JSON.parse(liburSemesterRaw);
			if (Array.isArray(parsed)) {
				liburSemesterParsed = parsed.filter(
					(d: unknown) =>
						typeof d === 'object' &&
						d !== null &&
						'start' in d &&
						'end' in d &&
						/^\d{4}-\d{2}-\d{2}$/.test((d as { start: string }).start) &&
						/^\d{4}-\d{2}-\d{2}$/.test((d as { end: string }).end) &&
						(d as { start: string; end: string }).start <= (d as { start: string; end: string }).end
				) as Array<{ start: string; end: string }>;
			}
		} catch {
			// invalid JSON, use empty array
		}
		const liburSemester = JSON.stringify(liburSemesterParsed);

		const timeRegex = /^\d{2}:\d{2}$/;
		if (!jamMasuk || !timeRegex.test(jamMasuk)) {
			return fail(400, { fail: 'Jam masuk harus diisi dengan format HH:mm' });
		}
		if (!jamPulang || !timeRegex.test(jamPulang)) {
			return fail(400, { fail: 'Jam pulang harus diisi dengan format HH:mm' });
		}
		if (jamMasuk >= jamPulang) {
			return fail(400, { fail: 'Jam masuk harus lebih awal dari jam pulang' });
		}

		let hariSekolah: number;
		let hariSekolahCustom: string | null = null;
		if (hariSekolahRaw === 'custom') {
			const parsedCustom = parseHariSekolahCustom(hariSekolahCustomRaw);
			if (!parsedCustom || parsedCustom.length === 0) {
				return fail(400, { fail: 'Pilih minimal satu hari belajar' });
			}
			hariSekolah = 0;
			hariSekolahCustom = JSON.stringify(parsedCustom);
		} else {
			hariSekolah = Number(hariSekolahRaw);
			if (!Number.isInteger(hariSekolah) || ![5, 6].includes(hariSekolah)) {
				return fail(400, { fail: 'Hari sekolah tidak valid' });
			}
		}

		const validTipe = ['masuk_saja', 'awal_mapel', 'awal_akhir_mapel'];
		const tipePresensiEnum = tipePresensi as 'masuk_saja' | 'awal_mapel' | 'awal_akhir_mapel';
		if (!validTipe.includes(tipePresensiEnum)) {
			return fail(400, { fail: 'Tipe presensi tidak valid' });
		}

		const jenisPresensi = formData.get('jenisPresensi')?.toString().trim() ?? 'wali_kelas_saja';
		const jenisPresensiEnum = jenisPresensi as 'wali_kelas_saja' | 'tiap_mapel';
		if (!['wali_kelas_saja', 'tiap_mapel'].includes(jenisPresensiEnum)) {
			return fail(400, { fail: 'Jenis presensi tidak valid' });
		}

		if (jenisPresensiEnum === 'tiap_mapel') {
			const academic = await resolveSekolahAcademicContext(sekolahId);
			const activeSemesterId = academic.activeSemesterId;
			const activeSemesterKelas = activeSemesterId
				? await db.query.tableKelas.findMany({
						columns: { id: true },
						where: and(
							eq(tableKelas.sekolahId, sekolahId),
							eq(tableKelas.semesterId, activeSemesterId)
						)
					})
				: [];
			const activeSemesterKelasIds = activeSemesterKelas.map((k) => k.id);
			let hasJadwal = false;
			if (activeSemesterKelasIds.length > 0) {
				const jadwalRows = await queryInChunks(activeSemesterKelasIds, (part) =>
					db
						.select({ id: tableJadwalPelajaran.id })
						.from(tableJadwalPelajaran)
						.where(
							and(
								eq(tableJadwalPelajaran.sekolahId, sekolahId),
								inArray(tableJadwalPelajaran.kelasId, part)
							)
						)
						.limit(1)
				);
				hasJadwal = jadwalRows.length > 0;
			}
			if (!hasJadwal) {
				return fail(400, {
					fail: 'Jadwal pelajaran harus diisi terlebih dahulu agar dapat menggunakan presensi tiap mapel'
				});
			}
		} else if (['awal_mapel', 'awal_akhir_mapel'].includes(tipePresensiEnum)) {
			return fail(400, {
				fail: 'Tipe presensi Awal/Awal & Akhir Mapel hanya tersedia untuk jenis presensi Tiap Mapel'
			});
		}

		await ensurePresensiSettingsSchema();

		await db
			.insert(tablePresensiSettings)
			.values({
				sekolahId,
				tahunAjaranId,
				jamMasuk,
				jamPulang,
				hariSekolah,
				hariSekolahCustom,
				tipePresensi: tipePresensiEnum,
				jenisPresensi: jenisPresensiEnum,
				liburNasional,
				liburSemester,
				updatedAt: new Date().toISOString()
			})
			.onConflictDoUpdate({
				target: [tablePresensiSettings.sekolahId, tablePresensiSettings.tahunAjaranId],
				set: {
					jamMasuk,
					jamPulang,
					hariSekolah,
					hariSekolahCustom,
					tipePresensi: tipePresensiEnum,
					jenisPresensi: jenisPresensiEnum,
					liburNasional,
					liburSemester,
					updatedAt: new Date().toISOString()
				}
			});

		return { message: 'Pengaturan presensi berhasil disimpan' };
	},
	simpanPresensiKelas: async ({ request, locals }) => {
		const sekolahId = locals.sekolah?.id ?? null;
		if (!sekolahId) {
			return fail(401, { fail: 'Sekolah tidak ditemukan' });
		}

		if (locals.user?.type === 'user') {
			return fail(403, { fail: 'Anda tidak memiliki izin untuk mengubah pengaturan presensi' });
		}

		const formData = await request.formData();
		const timeRegex = /^\d{2}:\d{2}$/;

		// Collect distinct class ids from the per-class field names.
		const kelasIds = new Set<number>();
		for (const key of formData.keys()) {
			const match = /^kelas_(\d+)_(?:hariAktif|jamMasuk|jamPulang)$/.exec(key);
			if (match) kelasIds.add(Number(match[1]));
		}
		if (!kelasIds.size) {
			return fail(400, { fail: 'Tidak ada data presensi kelas untuk disimpan' });
		}

		const ownedKelas = await queryInChunks([...kelasIds], (part) =>
			db.query.tableKelas.findMany({
				where: and(eq(tableKelas.sekolahId, sekolahId), inArray(tableKelas.id, part)),
				columns: { id: true }
			})
		);
		const ownedIds = new Set(ownedKelas.map((k) => k.id));

		const timestamp = new Date().toISOString();
		try {
			for (const kelasId of kelasIds) {
				if (!ownedIds.has(kelasId)) continue;

				const flags = Array.from({ length: 7 }, () => false) as HariAktifFlags;
				for (const value of formData.getAll(`kelas_${kelasId}_hariAktif`)) {
					const index = Number(value);
					if (Number.isInteger(index) && index >= 0 && index <= 6) flags[index] = true;
				}
				const hariAktif = encodeHariAktif(flags);

				const jamMasuk = formData.get(`kelas_${kelasId}_jamMasuk`)?.toString().trim() ?? '';
				const jamPulang = formData.get(`kelas_${kelasId}_jamPulang`)?.toString().trim() ?? '';
				if (jamMasuk && !timeRegex.test(jamMasuk)) {
					return fail(400, { fail: 'Format jam masuk tidak valid (HH:mm)' });
				}
				if (jamPulang && !timeRegex.test(jamPulang)) {
					return fail(400, { fail: 'Format jam pulang tidak valid (HH:mm)' });
				}
				if (jamMasuk && jamPulang && jamMasuk >= jamPulang) {
					return fail(400, { fail: 'Jam masuk harus lebih awal dari jam pulang' });
				}

				await db
					.insert(tableKelasPresensi)
					.values({
						sekolahId,
						kelasId,
						hariAktif,
						jamMasuk: jamMasuk || null,
						jamPulang: jamPulang || null,
						updatedAt: timestamp
					})
					.onConflictDoUpdate({
						target: tableKelasPresensi.kelasId,
						set: {
							hariAktif,
							jamMasuk: jamMasuk || null,
							jamPulang: jamPulang || null,
							updatedAt: timestamp
						}
					});
			}
		} catch (err) {
			console.warn('[akademik.simpanPresensiKelas] failed to save kelas presensi', err);
			return fail(500, { fail: 'Gagal menyimpan pengaturan presensi kelas' });
		}

		return { message: 'Pengaturan presensi kelas berhasil disimpan' };
	}
};
