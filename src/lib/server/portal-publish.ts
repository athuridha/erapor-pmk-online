import { createClient, type InValue } from '@libsql/client';
import { env } from '$env/dynamic/private';
import { and, eq, inArray, isNotNull, or } from 'drizzle-orm';
import db, { dbDriver } from '$lib/server/db';
import { resolveSekolahAcademicContext } from '$lib/server/db/academic';
import { chunk, queryInChunks } from '$lib/server/db/chunk';
import {
	tableAsesmenSumatif,
	tableCatatanWaliKelas,
	tableJadwalPelajaran,
	tableKelas,
	tableKetidakhadiranRapor,
	tableMataPelajaran,
	tableMurid,
	tablePortalOrangtua,
	tablePortalOrangtuaMurid,
	tableSekolah,
	tableSemester,
	tableTahunAjaran
} from '$lib/server/db/schema';
import { personSignatureDataUrl } from '$lib/server/ttd';
import { konfigurasiNilaiDariSekolah, nilaiSumatifEfektif } from '$lib/server/nilai-sumatif';

/** D1 khusus portal; jangan pakai database pusat e-Rapor. */
export interface PortalD1Config {
	apiUrl: string;
	accountId: string;
	databaseId: string;
	apiToken: string;
	localDbUrl: string;
}

export function getPortalD1Config(): PortalD1Config {
	const apiUrl = (env.PORTAL_D1_API_URL || process.env.PORTAL_D1_API_URL || '').trim();
	const databaseId = (env.PORTAL_D1_DATABASE_ID || process.env.PORTAL_D1_DATABASE_ID || '').trim();
	const accountId = (env.CLOUDFLARE_ACCOUNT_ID || process.env.CLOUDFLARE_ACCOUNT_ID || '').trim();
	const apiToken = (
		env.PORTAL_D1_API_TOKEN ||
		process.env.PORTAL_D1_API_TOKEN ||
		(!apiUrl ? env.CLOUDFLARE_API_TOKEN || process.env.CLOUDFLARE_API_TOKEN : '') ||
		''
	).trim();
	const localDbUrl = (env.PORTAL_LOCAL_DB_URL || process.env.PORTAL_LOCAL_DB_URL || '').trim();

	return { apiUrl, accountId, databaseId, apiToken, localDbUrl };
}

export function getPortalTargetMode(): 'libsql' | 'd1' | 'local' | 'unconfigured' {
	if ((process.env.PORTAL_DB_DRIVER || env.PORTAL_DB_DRIVER)?.trim() === 'libsql') {
		return dbDriver() === 'turso' ? 'libsql' : 'unconfigured';
	}
	const cfg = getPortalD1Config();
	if (cfg.apiUrl && cfg.apiToken) return 'd1';
	if (cfg.accountId && cfg.databaseId && cfg.apiToken) return 'd1';
	if (cfg.localDbUrl) return 'local';
	return 'unconfigured';
}

export function isPortalConfigured(): boolean {
	return getPortalTargetMode() !== 'unconfigured';
}

async function executeD1Query(
	config: PortalD1Config,
	sqlQuery: string,
	params: unknown[] = []
): Promise<{ success: boolean; result?: unknown; error?: string }> {
	const remoteUrl =
		config.apiUrl && config.apiToken
			? config.apiUrl
			: config.accountId && config.databaseId && config.apiToken
				? `https://api.cloudflare.com/client/v4/accounts/${config.accountId}/d1/database/${config.databaseId}/query`
				: '';

	if (remoteUrl) {
		try {
			const res = await fetch(remoteUrl, {
				method: 'POST',
				headers: {
					Authorization: 'Bearer ' + config.apiToken,
					'Content-Type': 'application/json'
				},
				body: JSON.stringify({
					sql: sqlQuery,
					params
				})
			});

			const data = (await res.json().catch(() => null)) as {
				success?: boolean;
				result?: unknown;
				errors?: { code?: number; message?: string }[];
			} | null;

			if (!res.ok || !data?.success) {
				const message = data?.errors?.[0]?.message;
				return {
					success: false,
					error: message || `Permintaan D1 portal gagal dengan status ${res.status}.`
				};
			}

			const normalized = Array.isArray(data.result)
				? data.result
				: data.result
					? [data.result]
					: [];
			return { success: true, result: normalized };
		} catch (err) {
			return {
				success: false,
				error: err instanceof Error ? err.message : 'Koneksi ke D1 portal gagal.'
			};
		}
	}

	if (config.localDbUrl) {
		const client = createClient({ url: config.localDbUrl });
		try {
			const rs = await client.execute({ sql: sqlQuery, args: params as InValue[] });
			return { success: true, result: [{ results: rs.rows }] };
		} catch (err) {
			return {
				success: false,
				error: err instanceof Error ? err.message : 'Kueri database lokal portal gagal.'
			};
		} finally {
			client.close();
		}
	}

	return {
		success: false,
		error:
			'Kredensial D1 Portal (PORTAL_D1_DATABASE_ID, CLOUDFLARE_ACCOUNT_ID, & API Token) belum diisi.'
	};
}

type Row = Record<string, unknown>;

interface D1QueryResult {
	results?: Row[];
	meta?: { last_row_id?: number; changes?: number };
}

export interface PortalPublishResult {
	students: number;
	parents: number;
	links: number;
	grades: number;
	attendance: number;
	schedules: number;
	subjects: number;
}

const PORTAL_SCHEMA_DDL = [
	`CREATE TABLE IF NOT EXISTS portal_sekolah (
		id INTEGER PRIMARY KEY,
		nama TEXT NOT NULL,
		npsn TEXT,
		alamat TEXT,
		telepon TEXT,
		email TEXT,
		website TEXT,
		kepala_sekolah TEXT,
		kepala_sekolah_nip TEXT,
		kepala_sekolah_ttd TEXT,
		logo_data_url TEXT,
		updated_at TEXT
	)`,
	`CREATE TABLE IF NOT EXISTS portal_semester (
		id INTEGER PRIMARY KEY,
		nama TEXT NOT NULL,
		tipe TEXT,
		tahun_ajaran TEXT,
		tanggal_mulai TEXT,
		tanggal_selesai TEXT,
		tanggal_bagi_rapor TEXT,
		is_aktif INTEGER DEFAULT 0
	)`,
	`CREATE TABLE IF NOT EXISTS portal_kelas (
		id INTEGER PRIMARY KEY,
		nama TEXT NOT NULL,
		fase TEXT,
		semester_id INTEGER,
		tahun_ajaran TEXT,
		wali_kelas TEXT,
		wali_kelas_nip TEXT,
		wali_kelas_ttd TEXT,
		urutan INTEGER DEFAULT 0
	)`,
	`CREATE TABLE IF NOT EXISTS portal_murid (
		id INTEGER PRIMARY KEY,
		nis TEXT,
		nisn TEXT,
		nama TEXT NOT NULL,
		jenis_kelamin TEXT,
		agama TEXT,
		tempat_lahir TEXT,
		tanggal_lahir TEXT,
		alamat TEXT,
		kelas_id INTEGER,
		semester_id INTEGER,
		foto_data_url TEXT,
		wali_asuh_nama TEXT,
		wali_asuh_nip TEXT,
		ayah_nama TEXT,
		ibu_nama TEXT,
		wali_nama TEXT
	)`,
	`CREATE TABLE IF NOT EXISTS portal_mapel (
		id INTEGER PRIMARY KEY,
		kelas_id INTEGER,
		nama TEXT NOT NULL,
		nama_lokal TEXT,
		kode TEXT,
		kkm INTEGER DEFAULT 0,
		urutan INTEGER DEFAULT 0,
		jenis TEXT
	)`,
	`CREATE TABLE IF NOT EXISTS portal_nilai (
		murid_id INTEGER NOT NULL,
		mapel_id INTEGER NOT NULL,
		semester_id INTEGER NOT NULL,
		nilai REAL,
		nilai_rts REAL,
		deskripsi TEXT,
		PRIMARY KEY (murid_id, mapel_id, semester_id)
	)`,
	`CREATE TABLE IF NOT EXISTS portal_presensi (
		murid_id INTEGER NOT NULL,
		semester_id INTEGER NOT NULL,
		sakit INTEGER DEFAULT 0,
		izin INTEGER DEFAULT 0,
		alfa INTEGER DEFAULT 0,
		hari_efektif INTEGER,
		PRIMARY KEY (murid_id, semester_id)
	)`,
	`CREATE TABLE IF NOT EXISTS portal_catatan (
		murid_id INTEGER NOT NULL,
		semester_id INTEGER NOT NULL,
		catatan TEXT NOT NULL,
		PRIMARY KEY (murid_id, semester_id)
	)`,
	`CREATE TABLE IF NOT EXISTS portal_jadwal (
		id INTEGER PRIMARY KEY,
		kelas_id INTEGER NOT NULL,
		hari TEXT NOT NULL,
		jam_ke INTEGER NOT NULL,
		kode TEXT,
		nama TEXT NOT NULL,
		jenis TEXT
	)`,
	`CREATE TABLE IF NOT EXISTS portal_orangtua (
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		sekolah_id INTEGER NOT NULL,
		telepon TEXT NOT NULL UNIQUE,
		nama TEXT NOT NULL,
		password_hash TEXT NOT NULL,
		password_salt TEXT NOT NULL,
		must_change_password INTEGER DEFAULT 1 NOT NULL,
		is_active INTEGER DEFAULT 1 NOT NULL,
		created_at TEXT NOT NULL,
		updated_at TEXT
	)`,
	`CREATE TABLE IF NOT EXISTS portal_orangtua_murid (
		orangtua_id INTEGER NOT NULL,
		murid_id INTEGER NOT NULL,
		hubungan TEXT DEFAULT 'wali' NOT NULL,
		PRIMARY KEY (orangtua_id, murid_id)
	)`,
	`CREATE TABLE IF NOT EXISTS portal_meta (
		key TEXT PRIMARY KEY,
		value TEXT
	)`,
	`CREATE TABLE IF NOT EXISTS portal_sesi (
		id TEXT PRIMARY KEY,
		orangtua_id INTEGER NOT NULL,
		expires_at TEXT NOT NULL,
		created_at TEXT NOT NULL,
		user_agent TEXT
	)`
];

async function d1(
	config: PortalD1Config,
	sql: string,
	params: unknown[] = []
): Promise<D1QueryResult[]> {
	const result = await executeD1Query(config, sql, params);
	if (!result.success) {
		throw new Error(result.error || 'Kueri D1 portal gagal.');
	}
	return (result.result as D1QueryResult[] | undefined) ?? [];
}

type PortalQuery = (sql: string, params?: unknown[]) => Promise<D1QueryResult[]>;

async function insertRows(
	query: PortalQuery,
	table: string,
	columns: string[],
	rows: Row[],
	maxBindings = 100
): Promise<void> {
	if (rows.length === 0) return;
	const chunkSize = Math.max(1, Math.floor(maxBindings / columns.length));
	for (let start = 0; start < rows.length; start += chunkSize) {
		const chunk = rows.slice(start, start + chunkSize);
		const placeholders = chunk.map(() => `(${columns.map(() => '?').join(', ')})`).join(', ');
		const params = chunk.flatMap((row) => columns.map((column) => row[column] ?? null));
		await query(`insert into ${table} (${columns.join(', ')}) values ${placeholders}`, params);
	}
}

function asDataUrl(blob: Uint8Array | null | undefined, mime: string | null | undefined) {
	if (!blob || blob.length === 0) return null;
	const type = mime || 'image/png';
	return `data:${type};base64,${Buffer.from(blob).toString('base64')}`;
}

function composeAddress(
	alamat:
		| {
				jalan: string;
				desa: string;
				kecamatan: string;
				kabupaten: string;
				provinsi: string | null;
				kodePos: string | null;
		  }
		| undefined
): string | null {
	if (!alamat) return null;
	return [
		alamat.jalan,
		alamat.desa,
		alamat.kecamatan,
		alamat.kabupaten,
		alamat.provinsi,
		alamat.kodePos
	]
		.filter((part) => part && part !== 'Belum diisi')
		.join(', ');
}

function scheduleLabel(
	kode: string,
	mapelNames: Map<string, string>
): { nama: string; jenis: string } {
	const normalized = kode.trim().toLowerCase();
	if (/^\d+$/.test(normalized)) {
		const name = mapelNames.get(normalized);
		if (name) return { nama: name, jenis: 'mapel' };
	}
	if (normalized.includes('upacara')) return { nama: 'Upacara bendera', jenis: 'upacara' };
	if (normalized.includes('istirahat')) return { nama: 'Istirahat', jenis: 'istirahat' };
	if (normalized.includes('pulang')) return { nama: 'Pulang', jenis: 'pulang' };
	if (normalized.includes('sholat') || normalized.includes('ibadah')) {
		return { nama: 'Ibadah', jenis: 'ibadah' };
	}
	return { nama: kode, jenis: 'mapel' };
}

async function signatureFor(pegawaiId: number | null | undefined): Promise<string | null> {
	if (!pegawaiId) return null;
	try {
		return (await personSignatureDataUrl(pegawaiId)) ?? null;
	} catch {
		return null;
	}
}

export async function publishPortal(
	sekolahId: number,
	{ historyOnly = false, semesterId }: { historyOnly?: boolean; semesterId?: number } = {}
): Promise<PortalPublishResult> {
	const mode = getPortalTargetMode();
	if (mode === 'unconfigured') throw new Error('Database portal belum dikonfigurasi.');
	const shared = mode === 'libsql';
	if (historyOnly && !shared) throw new Error('Sinkronisasi riwayat membutuhkan database bersama.');
	const school =
		(await db.query.tableSekolah.findFirst({ where: eq(tableSekolah.id, sekolahId) })) ??
		(await db.query.tableSekolah.findFirst());
	if (!school) throw new Error('Data sekolah belum ada.');

	const academicContext = await resolveSekolahAcademicContext(school.id);
	const activeTahunAjaran =
		academicContext.tahunAjaranList.find((ta) => ta.id === academicContext.activeTahunAjaranId) ??
		null;
	const activeSemester =
		activeTahunAjaran?.semester.find((s) => s.id === academicContext.activeSemesterId) ?? null;
	if (!activeSemester) throw new Error('Semester aktif belum diatur.');

	const tahunAjaranRows = await db.query.tableTahunAjaran.findMany({
		where: eq(tableTahunAjaran.sekolahId, school.id)
	});
	const tahunById = new Map(tahunAjaranRows.map((row) => [row.id, row]));
	const semesterRows = await queryInChunks(
		tahunAjaranRows.map((row) => row.id),
		(ids) => db.query.tableSemester.findMany({ where: inArray(tableSemester.tahunAjaranId, ids) })
	);
	const yearStart = (id: number) => Number(tahunById.get(id)?.nama.match(/^\s*(\d{4})/)?.[1]);
	const activeYear = yearStart(activeSemester.tahunAjaranId);
	const eligibleSemesters = semesterRows.filter((row) => {
		if (row.tahunAjaranId === activeSemester.tahunAjaranId) {
			return row.tipe === 'ganjil' || activeSemester.tipe === 'genap';
		}
		return yearStart(row.tahunAjaranId) < activeYear;
	});
	if (shared && semesterId === undefined) {
		const result = historyOnly
			? { students: 0, parents: 0, links: 0, grades: 0, attendance: 0, schedules: 0, subjects: 0 }
			: await publishPortal(school.id, { semesterId: activeSemester.id });
		for (const semester of eligibleSemesters) {
			if (semester.id === activeSemester.id) continue;
			const history = await publishPortal(school.id, {
				historyOnly: true,
				semesterId: semester.id
			});
			result.grades += history.grades;
			result.attendance += history.attendance;
			result.schedules += history.schedules;
			result.subjects += history.subjects;
		}
		return result;
	}
	const publishedSemesterIds = new Set(
		eligibleSemesters
			.filter(
				(row) =>
					(!historyOnly || row.id !== activeSemester.id) &&
					(semesterId === undefined || row.id === semesterId)
			)
			.map((row) => row.id)
	);
	if (semesterId !== undefined && !publishedSemesterIds.has(semesterId)) {
		throw new Error('Semester belum tersedia untuk publikasi.');
	}
	const [addressRows, classRows, waliRows, allPegawai] = await Promise.all([
		db.query.tableAlamat.findMany(),
		queryInChunks([...publishedSemesterIds], (ids) =>
			db.query.tableKelas.findMany({
				where: and(eq(tableKelas.sekolahId, school.id), inArray(tableKelas.semesterId, ids))
			})
		),
		db.query.tableWaliMurid.findMany({ columns: { id: true, nama: true } }),
		db.query.tablePegawai.findMany({ columns: { id: true, nama: true, nip: true } })
	]);
	const classById = new Map(classRows.map((row) => [row.id, row]));
	const addressMap = new Map(addressRows.map((row) => [row.id, row]));
	const pegawaiMap = new Map(allPegawai.map((row) => [row.id, row]));
	const waliMap = new Map(waliRows.map((row) => [row.id, row]));
	const classIds = classRows.map((row) => row.id);

	const [studentRows, subjectRows, accountRows] = await Promise.all([
		queryInChunks(classIds, (ids) =>
			db.query.tableMurid.findMany({
				where: and(
					eq(tableMurid.sekolahId, school.id),
					inArray(tableMurid.kelasId, ids),
					eq(tableMurid.belumAdaKelas, false)
				)
			})
		),
		queryInChunks(classIds, (ids) =>
			db.query.tableMataPelajaran.findMany({
				where: inArray(tableMataPelajaran.kelasId, ids)
			})
		),
		historyOnly
			? Promise.resolve([])
			: db.query.tablePortalOrangtua.findMany({
					where: eq(tablePortalOrangtua.sekolahId, school.id)
				})
	]);

	const enrolledStudents = studentRows.filter(
		(row) => classById.get(row.kelasId)?.semesterId === row.semesterId
	);
	const studentById = new Map(enrolledStudents.map((row) => [row.id, row]));
	const studentIds = [...studentById.keys()];
	const accountIds = accountRows.map((row) => row.id);

	const [gradeRows, attendanceRows, noteRows, scheduleRows, linkRows] = await Promise.all([
		subjectRows.length
			? queryInChunks(studentIds, (ids) =>
					db.query.tableAsesmenSumatif.findMany({
						where: and(
							inArray(tableAsesmenSumatif.muridId, ids),
							or(
								isNotNull(tableAsesmenSumatif.nilaiAkhir),
								isNotNull(tableAsesmenSumatif.nilaiAkhirRts),
								isNotNull(tableAsesmenSumatif.nilaiRevisi)
							)
						)
					})
				)
			: Promise.resolve([]),
		queryInChunks(studentIds, (ids) =>
			db.query.tableKetidakhadiranRapor.findMany({
				where: inArray(tableKetidakhadiranRapor.muridId, ids)
			})
		),
		queryInChunks(studentIds, (ids) =>
			db.query.tableCatatanWaliKelas.findMany({
				where: inArray(tableCatatanWaliKelas.muridId, ids)
			})
		),
		queryInChunks(classIds, (ids) =>
			db.query.tableJadwalPelajaran.findMany({
				where: inArray(tableJadwalPelajaran.kelasId, ids)
			})
		),
		queryInChunks(accountIds, (ids) =>
			db.query.tablePortalOrangtuaMurid.findMany({
				where: inArray(tablePortalOrangtuaMurid.orangtuaId, ids)
			})
		)
	]);

	const schoolAddress = addressMap.get(school.alamatId);
	const head = pegawaiMap.get(school.kepalaSekolahId);

	const waliKelasIds = [
		...new Set(
			classRows
				.filter((row) => row.semesterId === activeSemester.id)
				.map((row) => row.waliKelasId)
				.filter(Boolean)
		)
	] as number[];
	const waliSignatureEntries = await Promise.all(
		waliKelasIds.map(async (id) => [id, await signatureFor(id)] as const)
	);
	const waliSignatureMap = new Map(waliSignatureEntries);

	const mapelNameById = new Map(
		subjectRows.map((row) => [String(row.id), row.namaLokal || row.nama])
	);

	const config = getPortalD1Config();
	const statements: Array<{ sql: string; args: InValue[] }> = [];
	const query: PortalQuery = shared
		? async (sql, params = []) => {
				statements.push({ sql, args: params as InValue[] });
				return [];
			}
		: (sql, params) => d1(config, sql, params);
	const addRows = (table: string, columns: string[], rows: Row[]) =>
		insertRows(query, table, columns, rows, shared ? 800 : 100);
	for (const ddl of PORTAL_SCHEMA_DDL) await query(ddl);

	if (!shared) {
		await query('delete from portal_orangtua_murid');
		await query('update portal_orangtua set is_active = 0');
	}
	const snapshotTables = [
		['portal_nilai', 'semester_id'],
		['portal_presensi', 'semester_id'],
		['portal_catatan', 'semester_id'],
		['portal_jadwal', 'kelas_id'],
		['portal_mapel', 'kelas_id'],
		['portal_murid', 'semester_id'],
		['portal_kelas', 'semester_id'],
		['portal_semester', 'id']
	];
	for (const [table, scopeColumn] of snapshotTables) {
		if (!shared) {
			await query(`delete from ${table}`);
			continue;
		}
		for (const ids of chunk([...publishedSemesterIds])) {
			const params = ids.map(() => '?').join(', ');
			const targets =
				scopeColumn === 'kelas_id'
					? `select id from portal_kelas where semester_id in (${params})`
					: params;
			await query(`delete from ${table} where ${scopeColumn} in (${targets})`, ids);
		}
	}

	if (!historyOnly) {
		if (shared) {
			await query('update portal_semester set is_aktif = 0 where id <> ? and is_aktif = 1', [
				activeSemester.id
			]);
		}
		await query('delete from portal_sekolah');
		await addRows(
			'portal_sekolah',
			[
				'id',
				'nama',
				'npsn',
				'alamat',
				'telepon',
				'email',
				'website',
				'kepala_sekolah',
				'kepala_sekolah_nip',
				'kepala_sekolah_ttd',
				'logo_data_url',
				'updated_at'
			],
			[
				{
					id: school.id,
					nama: school.nama,
					npsn: school.npsn,
					alamat: composeAddress(schoolAddress),
					telepon: null,
					email: school.email,
					website: school.website,
					kepala_sekolah: head?.nama ?? null,
					kepala_sekolah_nip: head?.nip || null,
					kepala_sekolah_ttd: await signatureFor(school.kepalaSekolahId),
					logo_data_url: asDataUrl(school.logo, school.logoType),
					updated_at: new Date().toISOString()
				}
			]
		);
	}

	await addRows(
		'portal_semester',
		[
			'id',
			'nama',
			'tipe',
			'tahun_ajaran',
			'tanggal_mulai',
			'tanggal_selesai',
			'tanggal_bagi_rapor',
			'is_aktif'
		],
		semesterRows
			.filter((row) => publishedSemesterIds.has(row.id))
			.map((row) => ({
				id: row.id,
				nama: row.nama,
				tipe: row.tipe || 'Ganjil',
				tahun_ajaran: tahunById.get(row.tahunAjaranId)?.nama || '-',
				tanggal_mulai: row.tanggalMulai,
				tanggal_selesai: row.tanggalSelesai,
				tanggal_bagi_rapor: row.tanggalBagiRaport,
				is_aktif: row.id === activeSemester.id ? 1 : 0
			}))
	);

	await addRows(
		'portal_kelas',
		[
			'id',
			'nama',
			'fase',
			'semester_id',
			'tahun_ajaran',
			'wali_kelas',
			'wali_kelas_nip',
			'wali_kelas_ttd',
			'urutan'
		],
		classRows.map((row, index) => {
			const wali = row.waliKelasId ? pegawaiMap.get(row.waliKelasId) : null;
			return {
				id: row.id,
				nama: row.nama,
				fase: row.fase,
				semester_id: row.semesterId,
				tahun_ajaran: tahunById.get(row.tahunAjaranId)?.nama ?? '',
				wali_kelas: wali?.nama ?? null,
				wali_kelas_nip: wali?.nip || null,
				wali_kelas_ttd:
					row.semesterId === activeSemester.id && row.waliKelasId
						? (waliSignatureMap.get(row.waliKelasId) ?? null)
						: null,
				urutan: index
			};
		})
	);

	await addRows(
		'portal_murid',
		[
			'id',
			'nis',
			'nisn',
			'nama',
			'jenis_kelamin',
			'agama',
			'tempat_lahir',
			'tanggal_lahir',
			'alamat',
			'kelas_id',
			'semester_id',
			'foto_data_url',
			'ayah_nama',
			'ibu_nama',
			'wali_nama'
		],
		enrolledStudents.map((row) => ({
			id: row.id,
			nis: row.nis,
			nisn: row.nisn,
			nama: row.nama,
			jenis_kelamin: row.jenisKelamin,
			agama: row.agama,
			tempat_lahir: row.tempatLahir,
			tanggal_lahir: row.tanggalLahir,
			alamat: composeAddress(addressMap.get(row.alamatId)),
			kelas_id: row.kelasId,
			semester_id: row.semesterId,
			foto_data_url: row.foto?.startsWith('data:') ? row.foto : null,
			ayah_nama: row.ayahId ? (waliMap.get(row.ayahId)?.nama ?? null) : null,
			ibu_nama: row.ibuId ? (waliMap.get(row.ibuId)?.nama ?? null) : null,
			wali_nama: row.waliId ? (waliMap.get(row.waliId)?.nama ?? null) : null
		}))
	);

	await addRows(
		'portal_mapel',
		['id', 'kelas_id', 'nama', 'nama_lokal', 'kode', 'kkm', 'urutan', 'jenis'],
		subjectRows.map((row) => ({
			id: row.id,
			kelas_id: row.kelasId,
			nama: row.nama,
			nama_lokal: row.namaLokal,
			kode: row.kode,
			kkm: row.kkm,
			urutan: row.urutan,
			jenis: row.jenis
		}))
	);

	const konfigurasiSekolah = konfigurasiNilaiDariSekolah(school);
	const subjectById = new Map(subjectRows.map((row) => [row.id, row]));

	const gradePayload = gradeRows.flatMap((row) => {
		const student = studentById.get(row.muridId);
		const subject = subjectById.get(row.mataPelajaranId);
		if (!student || subject?.kelasId !== student.kelasId) return [];
		const efektif = nilaiSumatifEfektif(row, subject, konfigurasiSekolah);
		return [
			{
				murid_id: row.muridId,
				mapel_id: row.mataPelajaranId,
				semester_id: student.semesterId,
				nilai: efektif.nilaiAkhir,
				nilai_rts: efektif.nilaiAkhirRts,
				deskripsi: null
			}
		];
	});
	await addRows(
		'portal_nilai',
		['murid_id', 'mapel_id', 'semester_id', 'nilai', 'nilai_rts', 'deskripsi'],
		gradePayload
	);

	await addRows(
		'portal_presensi',
		['murid_id', 'semester_id', 'sakit', 'izin', 'alfa', 'hari_efektif'],
		attendanceRows
			.filter((row) => studentById.get(row.muridId)?.semesterId === row.semesterId)
			.map((row) => ({
				murid_id: row.muridId,
				semester_id: row.semesterId,
				sakit: row.sakit ?? 0,
				izin: row.izin ?? 0,
				alfa: row.alfa ?? 0,
				hari_efektif: null
			}))
	);

	await addRows(
		'portal_catatan',
		['murid_id', 'semester_id', 'catatan'],
		noteRows
			.filter((row) => row.catatan?.trim())
			.map((row) => ({
				murid_id: row.muridId,
				semester_id: studentById.get(row.muridId)?.semesterId,
				catatan: row.catatan?.trim() ?? ''
			}))
	);

	await addRows(
		'portal_jadwal',
		['id', 'kelas_id', 'hari', 'jam_ke', 'kode', 'nama', 'jenis'],
		scheduleRows.map((row) => {
			const label = scheduleLabel(row.kodeKegiatan, mapelNameById);
			return {
				id: row.id,
				kelas_id: row.kelasId,
				hari: row.hari,
				jam_ke: row.jamKe,
				kode: row.kodeKegiatan || '-',
				nama: label.nama,
				jenis: label.jenis
			};
		})
	);

	const activeAccounts = accountRows.filter((row) => row.isActive && !row.deletedAt);
	let publishedLinks: number;
	if (shared) {
		const studentSet = new Set(
			enrolledStudents.filter((row) => row.semesterId === activeSemester.id).map((row) => row.id)
		);
		const accountSet = new Set(activeAccounts.map((row) => row.id));
		publishedLinks = linkRows.filter(
			(row) => accountSet.has(row.orangtuaId) && studentSet.has(row.muridId)
		).length;
	} else {
		const forceAccounts = activeAccounts.filter((row) => row.forcePasswordSync);
		const preserveAccounts = activeAccounts.filter((row) => !row.forcePasswordSync);

		const accountColumns = [
			'sekolah_id',
			'telepon',
			'nama',
			'password_hash',
			'password_salt',
			'must_change_password',
			'is_active',
			'created_at',
			'updated_at'
		];
		const accountRow = (row: (typeof activeAccounts)[number]) => ({
			sekolah_id: row.sekolahId,
			telepon: row.telepon,
			nama: row.nama,
			password_hash: row.passwordHash,
			password_salt: row.passwordSalt,
			must_change_password: row.mustChangePassword ? 1 : 0,
			is_active: 1,
			created_at: row.createdAt,
			updated_at: new Date().toISOString()
		});

		// Akun baru / hasil reset: timpa hash di portal.
		await upsertAccounts(query, accountColumns, forceAccounts.map(accountRow), true);
		// Akun lama: perbarui nama saja, jangan sentuh password yang mungkin sudah
		// diganti orang tua di portal.
		await upsertAccounts(query, accountColumns, preserveAccounts.map(accountRow), false);

		// Pertahankan akun berbasis NIS/NISN yang sudah otomatis aktif saat orang tua masuk pertama kali di portal.
		const allPortalAccountsResult = await query(
			'select id, telepon, is_active from portal_orangtua'
		);
		const allPortalAccounts = allPortalAccountsResult[0]?.results ?? [];
		const portalAccountByKey = new Map(
			allPortalAccounts.map((row) => [
				String(row.telepon),
				{ id: Number(row.id), active: Number(row.is_active) === 1 }
			])
		);

		const localAccountPhone = new Map(accountRows.map((row) => [row.id, row.telepon]));
		const localAccountPhones = new Set(accountRows.map((row) => row.telepon));
		const linkedMuridIds = new Set<number>();
		const linkPayload: Row[] = [];
		for (const row of linkRows) {
			const phone = localAccountPhone.get(row.orangtuaId);
			const entry = phone ? portalAccountByKey.get(phone) : null;
			if (!entry || !entry.active) continue;
			linkedMuridIds.add(row.muridId);
			linkPayload.push({
				orangtua_id: entry.id,
				murid_id: row.muridId,
				hubungan: row.hubungan
			});
		}

		const reactivateIds: number[] = [];
		for (const student of enrolledStudents) {
			if (student.semesterId !== activeSemester.id) continue;
			if (linkedMuridIds.has(student.id)) continue;
			const nis = student.nis?.trim() ?? '';
			const nisn = student.nisn?.trim() ?? '';
			// A local account (including a deactivated or deleted tombstone) owns
			// this identifier. Never revive it through the NIS fallback.
			if ((nis && localAccountPhones.has(nis)) || (nisn && localAccountPhones.has(nisn))) continue;
			const matched =
				(nis ? portalAccountByKey.get(nis) : undefined) ??
				(nisn ? portalAccountByKey.get(nisn) : undefined);
			if (!matched) continue;
			if (!matched.active) reactivateIds.push(matched.id);
			linkPayload.push({
				orangtua_id: matched.id,
				murid_id: student.id,
				hubungan: 'wali'
			});
		}

		for (let i = 0; i < reactivateIds.length; i += 80) {
			const slice = reactivateIds.slice(i, i + 80);
			await query(
				`update portal_orangtua set is_active = 1 where id in (${slice.map(() => '?').join(', ')})`,
				slice
			);
		}

		await insertRows(
			query,
			'portal_orangtua_murid',
			['orangtua_id', 'murid_id', 'hubungan'],
			linkPayload
		);

		publishedLinks = linkPayload.length;
	}

	const now = new Date().toISOString();
	const metadata = historyOnly
		? [['last_sync_at', now]]
		: [
				['last_sync_at', now],
				['last_publish_at', now],
				['source', 'e-Rapor'],
				['sekolah_id', String(sekolahId)]
			];
	for (const [key, value] of metadata) {
		await query(
			`insert into portal_meta (key, value) values (?, ?)
			 on conflict(key) do update set value = excluded.value`,
			[key, value]
		);
	}

	if (shared) {
		if (!historyOnly) {
			await query('update portal_orangtua set last_published_at = ? where sekolah_id = ?', [
				now,
				sekolahId
			]);
		}
		await db.$client.batch(statements, 'write');
	} else {
		await db
			.update(tablePortalOrangtua)
			.set({ lastPublishedAt: now, forcePasswordSync: false })
			.where(eq(tablePortalOrangtua.sekolahId, sekolahId));
	}

	return {
		students: enrolledStudents.filter((row) => row.semesterId === activeSemester.id).length,
		parents: activeAccounts.length,
		links: publishedLinks,
		grades: gradePayload.length,
		attendance: attendanceRows.length,
		schedules: scheduleRows.length,
		subjects: subjectRows.length
	};
}

async function upsertAccounts(
	query: PortalQuery,
	columns: string[],
	rows: Row[],
	forcePassword: boolean
): Promise<void> {
	if (rows.length === 0) return;
	const chunkSize = Math.max(1, Math.floor(100 / columns.length));
	for (let start = 0; start < rows.length; start += chunkSize) {
		const chunk = rows.slice(start, start + chunkSize);
		const placeholders = chunk.map(() => `(${columns.map(() => '?').join(', ')})`).join(', ');
		const params = chunk.flatMap((row) => columns.map((column) => row[column] ?? null));
		const update = forcePassword
			? `nama = excluded.nama, sekolah_id = excluded.sekolah_id,
			   password_hash = excluded.password_hash, password_salt = excluded.password_salt,
			   must_change_password = excluded.must_change_password, is_active = 1,
			   updated_at = excluded.updated_at`
			: `nama = excluded.nama, sekolah_id = excluded.sekolah_id,
			   is_active = 1, updated_at = excluded.updated_at`;
		await query(
			`insert into portal_orangtua (${columns.join(', ')}) values ${placeholders}
			 on conflict(telepon) do update set ${update}`,
			params
		);
	}
}
