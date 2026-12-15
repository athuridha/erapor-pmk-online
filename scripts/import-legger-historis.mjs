import fs from 'node:fs';
import path from 'node:path';
import { createClient } from '@libsql/client';
import ExcelJS from 'exceljs';

const DEFAULT_DIR = 'C:\\Users\\Hp\\Downloads\\Legger_RaporMerdeka_PMK_full';
const BATCH_SIZE = 100;

const SKIP_COLS = new Set([
	'No',
	'NISN',
	'NIS',
	'Nama',
	'Average',
	'Total',
	'Ranking',
	'Sakit',
	'Izin',
	'Alpa',
	'Alpha',
	'PRO',
	'MP',
	''
]);

/** Pemetaan kode mapel legger ke nama mapel standar (selaras 2026/2027 & LAPORAN_PEMETAAN.md). */
const SUBJECT_MAP = {
	PAI: { nama: 'Pendidikan Agama Islam dan Budi Pekerti', kode: 'PAI', jenis: 'wajib', urutan: 1 },
	PKN: { nama: 'Pendidikan Pancasila', kode: 'PP', jenis: 'wajib', urutan: 2 },
	BI: { nama: 'Bahasa Indonesia', kode: 'BIND', jenis: 'wajib', urutan: 3 },
	OR: {
		nama: 'Pendidikan Jasmani, Olahraga, dan Kesehatan',
		kode: 'PJOK',
		jenis: 'wajib',
		urutan: 4
	},
	SEJ: { nama: 'Sejarah', kode: 'SEJ', jenis: 'wajib', urutan: 5 },
	Sj: { nama: 'Sejarah', kode: 'SEJ', jenis: 'wajib', urutan: 5 },
	SEN: { nama: 'Seni Budaya', kode: 'SBD', jenis: 'wajib', urutan: 6 },
	SM: { nama: 'Seni Budaya', kode: 'SBD', jenis: 'wajib', urutan: 6 },
	BS: { nama: 'Bahasa Sunda', kode: 'BS', jenis: 'mulok', urutan: 7 },
	MTK: { nama: 'Matematika', kode: 'MTK', jenis: 'kejuruan', urutan: 8 },
	ENG: { nama: 'Bahasa Inggris', kode: 'BING', jenis: 'kejuruan', urutan: 9 },
	TIK: { nama: 'Informatika', kode: 'INF', jenis: 'kejuruan', urutan: 10 },
	INF: { nama: 'Informatika', kode: 'INF', jenis: 'kejuruan', urutan: 10 },
	IPAS: {
		nama: 'Projek Ilmu Pengetahuan Alam dan Sosial',
		kode: 'IPAS',
		jenis: 'kejuruan',
		urutan: 11
	},
	PKK: {
		nama: 'Kreativitas, Inovasi, dan Kewirausahaan',
		kode: 'KIK',
		jenis: 'kejuruan',
		urutan: 12
	},
	DMLB: {
		nama: 'Dasar-dasar Manajemen Perkantoran dan Layanan Bisnis',
		kode: 'DDMPLB',
		jenis: 'kejuruan',
		urutan: 13
	},
	PLG: {
		nama: 'Dasar-dasar Pengembangan Perangkat Lunak dan Gim',
		kode: 'DDPPLG',
		jenis: 'kejuruan',
		urutan: 13
	},
	TDO: {
		nama: 'Dasar-dasar Teknik Otomotif',
		kode: 'DDTO',
		jenis: 'kejuruan',
		urutan: 13
	},
	EKR: { nama: 'Elektrikal Kendaraan Ringan', kode: 'EKR', jenis: 'kejuruan', urutan: 14 },
	SEKR: { nama: 'Sistem Engine Kendaraan Ringan', kode: 'SEKR', jenis: 'kejuruan', urutan: 15 },
	SSKR: { nama: 'Sistem Sasis Kendaraan Ringan', kode: 'SSKR', jenis: 'kejuruan', urutan: 16 },
	PBKR: {
		nama: 'Perawatan Berkala Kendaraan Ringan',
		kode: 'PBKR',
		jenis: 'kejuruan',
		urutan: 17
	},
	PESM: {
		nama: 'Perawatan dan Perbaikan Engine Sepeda Motor',
		kode: 'PPESM',
		jenis: 'kejuruan',
		urutan: 14
	},
	PSSM: {
		nama: 'Perawatan dan Perbaikan Sasis Sepeda Motor',
		kode: 'PPSSM',
		jenis: 'kejuruan',
		urutan: 15
	},
	PKSM: {
		nama: 'Perawatan dan Perbaikan Sistem Kelistrikan Sepeda Motor',
		kode: 'PPSKS',
		jenis: 'kejuruan',
		urutan: 16
	},
	PEN: { nama: 'Pengelolaan Bengkel Sepeda Motor', kode: 'PBSM', jenis: 'kejuruan', urutan: 17 },
	PEM: { nama: 'Pemrograman Web', kode: 'PW', jenis: 'kejuruan', urutan: 14 },
	BAS: { nama: 'Basis Data', kode: 'BD', jenis: 'kejuruan', urutan: 15 },
	PTGM: {
		nama: 'Pemrograman Berbasis Teks, Grafik dan Multimedia',
		kode: 'PBTGM',
		jenis: 'kejuruan',
		urutan: 16
	},
	PPB: { nama: 'Pemrograman Perangkat Bergerak', kode: 'PPB', jenis: 'kejuruan', urutan: 17 },
	ADM: { nama: 'Administrasi Umum', kode: 'AU', jenis: 'kejuruan', urutan: 14 },
	EKO: { nama: 'Ekonomi Bisnis', kode: 'EB', jenis: 'kejuruan', urutan: 15 },
	KTK: { nama: 'Komunikasi Di Tempat Kerja', kode: 'KTK', jenis: 'kejuruan', urutan: 16 },
	PK: { nama: 'Pengelolaan Kearsipan', kode: 'PK', jenis: 'kejuruan', urutan: 17 },
	PKS: { nama: 'Pengelolaan Keuangan Sederhana', kode: 'PKS', jenis: 'kejuruan', urutan: 18 },
	PSDM: { nama: 'Pengelolaan Sumber Daya Manusia', kode: 'PSDM', jenis: 'kejuruan', urutan: 19 },
	PSP: { nama: 'Pengelolaan Sarana dan Prasarana', kode: 'PSP', jenis: 'kejuruan', urutan: 20 },
	PHK: { nama: 'Pengelolaan Humas dan Keprotokolan', kode: 'PHK', jenis: 'kejuruan', urutan: 21 },
	PRP: { nama: 'Pengelolaan Rapat/Pertemuan', kode: 'PR', jenis: 'kejuruan', urutan: 22 },
	TP: { nama: 'Teknologi Perkantoran', kode: 'TP', jenis: 'kejuruan', urutan: 23 },
	// Mapel historis tambahan di luar 38 mapel aktif 2026/2027
	GTO: { nama: 'Gambar Teknik Otomotif', kode: 'GTO', jenis: 'kejuruan', urutan: 24 },
	PDO: { nama: 'Pekerjaan Dasar Otomotif', kode: 'PDO', jenis: 'kejuruan', urutan: 25 },
	PSPT: {
		nama: 'Pemeliharaan Sasis dan Pemindah Tenaga',
		kode: 'PSPT',
		jenis: 'kejuruan',
		urutan: 26
	},
	PB: { nama: 'Pemrograman Berorientasi Objek', kode: 'PB', jenis: 'kejuruan', urutan: 27 },
	MPK: { nama: 'Manajemen Perkantoran', kode: 'MPK', jenis: 'kejuruan', urutan: 28 },
	TK: { nama: 'Tata Kelola Perkantoran', kode: 'TK', jenis: 'kejuruan', urutan: 29 }
};

function resolveSubject(code, jurusanKode) {
	if (code === 'DAS') {
		if (jurusanKode === 'MP') return SUBJECT_MAP.DMLB;
		if (jurusanKode === 'RPL') return SUBJECT_MAP.PLG;
		return SUBJECT_MAP.TDO;
	}
	return SUBJECT_MAP[code] ?? null;
}

function parseArgs(argv) {
	let dir = DEFAULT_DIR;
	let apply = false;
	for (let i = 0; i < argv.length; i++) {
		const a = argv[i];
		if (a === '--apply') apply = true;
		else if (a === '--dry-run') apply = false;
		else if (a === '--dir' && argv[i + 1]) {
			dir = argv[++i];
		}
	}
	return { dir, apply };
}

function cellRaw(value) {
	if (value == null) return '';
	if (typeof value === 'object') {
		if ('result' in value && value.result !== undefined) return cellRaw(value.result);
		if ('text' in value && value.text !== undefined) return String(value.text);
		if ('richText' in value && Array.isArray(value.richText)) {
			return value.richText.map((r) => r.text ?? '').join('');
		}
		return '';
	}
	return String(value);
}

function cleanText(value) {
	return cellRaw(value).trim().replace(/\s+/g, ' ');
}

function cleanIdCode(value) {
	const raw = cellRaw(value).trim();
	if (!raw) return '';
	return raw.endsWith('.0') ? raw.slice(0, -2) : raw;
}

function parseScore(value) {
	const raw = cellRaw(value).trim();
	if (!raw || raw === '-') return null;
	const num = Number(raw.replace(',', '.'));
	if (!Number.isFinite(num) || num < 0 || num > 100) return null;
	return Math.round(num * 100) / 100;
}

function parseNonNegInt(value) {
	const raw = cellRaw(value).trim();
	if (!raw || raw === '-') return 0;
	const num = Number(raw.replace(',', '.'));
	if (!Number.isFinite(num) || num < 0) return 0;
	return Math.round(num);
}

function normalizeKelasName(raw) {
	return raw
		.replace(/_/g, ' ')
		.replace(/\s+/g, ' ')
		.trim()
		.replace(/\bMPLB\b/gi, 'MP')
		.replace(/\bPPLG\b/gi, 'RPL')
		.replace(/\bTBSM\b/gi, 'TSM')
		.replace(/\b(?:TKRO|KRO|OTM|Otomotif)\b/gi, 'TKR');
}

function parseTingkatAndJurusan(kelasNama) {
	const parts = kelasNama.split(/\s+/);
	const tingkat = parts[0]?.toUpperCase() ?? '';
	const fase = tingkat === 'X' ? 'Fase E' : 'Fase F';
	const jurToken = parts[1]?.toUpperCase() ?? '';
	let jurusanKode = 'TKR';
	if (['MP', 'RPL', 'TKR', 'TSM'].includes(jurToken)) {
		jurusanKode = jurToken;
	}
	return { tingkat, fase, jurusanKode };
}

function semOrder(ta, tipe) {
	const startYear = Number(ta.split('/')[0]) || 0;
	return startYear * 10 + (tipe === 'genap' ? 2 : 1);
}

function normNama(nama) {
	return nama.trim().toLowerCase().replace(/\s+/g, ' ');
}

async function runBatched(client, stmts) {
	for (let i = 0; i < stmts.length; i += BATCH_SIZE) {
		const chunk = stmts.slice(i, i + BATCH_SIZE);
		await client.batch(chunk, 'write');
	}
}

async function parseAllFiles(dir) {
	if (!fs.existsSync(dir)) {
		throw new Error(`Direktori legger tidak ditemukan: ${dir}`);
	}
	const files = fs
		.readdirSync(dir)
		.filter((f) => f.toLowerCase().endsWith('.xlsx'))
		.sort();

	const classesByKey = new Map();
	const unknownCodes = new Set();
	const taSet = new Set();
	const semSet = new Set();
	let totalScores = 0;

	for (const file of files) {
		const m = file.match(/^Daftar_Legger_-_(.+?)_-_Semester_(1|2)__(\d{4}-\d{4})_\.xlsx$/i);
		if (!m) {
			throw new Error(`Nama file tidak sesuai pola: ${file}`);
		}
		const rawKelas = m[1];
		const semNum = m[2];
		const ta = m[3].replace('-', '/');
		const tipe = semNum === '1' ? 'ganjil' : 'genap';
		const kelasNama = normalizeKelasName(rawKelas);
		const classKey = `${ta}|${tipe}|${kelasNama}`;

		if (classesByKey.has(classKey)) {
			throw new Error(
				`Bentrok nama kelas di ${ta} ${tipe}: "${kelasNama}" dari "${classesByKey.get(classKey).file}" dan "${file}"`
			);
		}

		taSet.add(ta);
		semSet.add(`${ta}|${tipe}`);

		const { tingkat, fase, jurusanKode } = parseTingkatAndJurusan(kelasNama);
		const wb = new ExcelJS.Workbook();
		await wb.xlsx.readFile(path.join(dir, file));
		const ws = wb.worksheets[0];
		if (!ws) {
			throw new Error(`Worksheet kosong pada file: ${file}`);
		}

		const headerRow = ws.getRow(3);
		let nisnCol = 2;
		let nisCol = 3;
		let namaCol = 4;
		let sakitCol = null;
		let izinCol = null;
		let alpaCol = null;

		const subjectCols = [];
		for (let c = 1; c <= ws.columnCount; c++) {
			const h = cleanText(headerRow.getCell(c).value);
			if (!h) continue;
			if (h === 'NISN') nisnCol = c;
			else if (h === 'NIS') nisCol = c;
			else if (h === 'Nama') namaCol = c;
			else if (h === 'Sakit') sakitCol = c;
			else if (h === 'Izin') izinCol = c;
			else if (h === 'Alpa' || h === 'Alpha') alpaCol = c;
			else if (!SKIP_COLS.has(h)) {
				const mapped = resolveSubject(h, jurusanKode);
				if (!mapped) {
					unknownCodes.add(`${h} (${file})`);
				} else {
					subjectCols.push({ col: c, meta: mapped });
				}
			}
		}

		const students = [];
		const activeSubjects = new Map();
		const allMappedSubjects = new Map();
		for (const sc of subjectCols) {
			allMappedSubjects.set(sc.meta.nama, sc.meta);
		}

		for (let r = 4; r <= ws.rowCount; r++) {
			const row = ws.getRow(r);
			const noRaw = cleanText(row.getCell(1).value);
			const nama = cleanText(row.getCell(namaCol).value);
			if (!nama) continue;
			if (!/^\d+$/.test(noRaw) && /rata|terendah|tertinggi|jumlah/i.test(nama)) {
				continue;
			}

			const nisn = cleanIdCode(row.getCell(nisnCol).value);
			const nis = cleanIdCode(row.getCell(nisCol).value);
			const sakit = sakitCol ? parseNonNegInt(row.getCell(sakitCol).value) : 0;
			const izin = izinCol ? parseNonNegInt(row.getCell(izinCol).value) : 0;
			const alpa = alpaCol ? parseNonNegInt(row.getCell(alpaCol).value) : 0;

			const scores = new Map();
			for (const sc of subjectCols) {
				if (scores.has(sc.meta.nama)) continue;
				const score = parseScore(row.getCell(sc.col).value);
				if (score !== null) {
					scores.set(sc.meta.nama, score);
					activeSubjects.set(sc.meta.nama, sc.meta);
					totalScores += 1;
				}
			}

			students.push({
				nama,
				nis,
				nisn,
				sakit,
				izin,
				alpa,
				scores
			});
		}

		const subjects = [...(activeSubjects.size > 0 ? activeSubjects : allMappedSubjects).values()];
		classesByKey.set(classKey, {
			file,
			ta,
			tipe,
			kelasNama,
			tingkat,
			fase,
			jurusanKode,
			subjects,
			students
		});
	}

	return {
		filesCount: files.length,
		classes: [...classesByKey.values()],
		unknownCodes: [...unknownCodes],
		taList: [...taSet].sort(),
		semList: [...semSet].sort(),
		totalScores
	};
}

async function main() {
	const { dir, apply } = parseArgs(process.argv.slice(2));
	const url = (process.env.TURSO_DATABASE_URL ?? '').trim();
	const authToken = (process.env.TURSO_AUTH_TOKEN ?? '').trim();
	if (!url) {
		throw new Error('TURSO_DATABASE_URL belum tersedia. Jalankan dengan: node --env-file=.env ...');
	}

	console.log(`Mode      : ${apply ? 'APPLY (TULIS KE DB)' : 'DRY-RUN (SIMULASI)'}`);
	console.log(`Database  : ${url}`);
	console.log(`Sumber    : ${dir}`);

	const parsed = await parseAllFiles(dir);
	console.log(`File xlsx : ${parsed.filesCount}`);
	console.log(`Kelas unik: ${parsed.classes.length} lintas ${parsed.semList.length} semester`);
	console.log(`Total sel : ${parsed.totalScores}`);

	if (parsed.unknownCodes.length > 0) {
		throw new Error(`Ada kode mapel belum dipetakan: ${parsed.unknownCodes.join(', ')}`);
	}

	const client = createClient({ url, authToken: authToken || undefined });

	// Ambil data sekolah, jurusan, semester, dan siswa 2026/2027 dari DB
	const sekRes = await client.execute('SELECT id, nama FROM sekolah ORDER BY id LIMIT 1');
	const sekolahId = Number(sekRes.rows[0]?.id ?? 0);
	if (!sekolahId) throw new Error('Data sekolah tidak ditemukan di database.');

	const jurRes = await client.execute({
		sql: 'SELECT id, kode FROM jurusan WHERE sekolah_id = ?',
		args: [sekolahId]
	});
	const jurusanIdByKode = new Map(
		jurRes.rows.map((r) => [String(r.kode).toUpperCase(), Number(r.id)])
	);

	// Safety check terhadap semester 2025/2026 (jika sudah ada di DB)
	const sem25Res = await client.execute({
		sql: `SELECT s.id, ta.nama AS ta, s.tipe
		      FROM semester s
		      JOIN tahun_ajaran ta ON ta.id = s.tahun_ajaran_id
		      WHERE ta.sekolah_id = ? AND ta.nama = '2025/2026'`,
		args: [sekolahId]
	});
	const sem25Ids = sem25Res.rows.map((r) => Number(r.id));
	if (sem25Ids.length > 0) {
		const idList = sem25Ids.join(',');
		const guards = [
			[
				'asesmen_sumatif',
				`SELECT COUNT(*) AS n FROM asesmen_sumatif a JOIN murid m ON m.id=a.murid_id WHERE m.semester_id IN (${idList})`
			],
			[
				'asesmen_formatif',
				`SELECT COUNT(*) AS n FROM asesmen_formatif a JOIN murid m ON m.id=a.murid_id WHERE m.semester_id IN (${idList})`
			],
			[
				'kehadiran_murid',
				`SELECT COUNT(*) AS n FROM kehadiran_murid a JOIN murid m ON m.id=a.murid_id WHERE m.semester_id IN (${idList})`
			],
			[
				'catatan_wali_kelas',
				`SELECT COUNT(*) AS n FROM catatan_wali_kelas a JOIN murid m ON m.id=a.murid_id WHERE m.semester_id IN (${idList})`
			],
			[
				'keputusan_murid',
				`SELECT COUNT(*) AS n FROM keputusan_murid a JOIN murid m ON m.id=a.murid_id WHERE m.semester_id IN (${idList})`
			],
			[
				'murid_lampiran',
				`SELECT COUNT(*) AS n FROM murid_lampiran a JOIN murid m ON m.id=a.murid_id WHERE m.semester_id IN (${idList})`
			],
			[
				'auth_user.kelas_id',
				`SELECT COUNT(*) AS n FROM auth_user u JOIN kelas k ON k.id=u.kelas_id WHERE k.semester_id IN (${idList})`
			],
			[
				'auth_user_kelas',
				`SELECT COUNT(*) AS n FROM auth_user_kelas uk JOIN kelas k ON k.id=uk.kelas_id WHERE k.semester_id IN (${idList})`
			],
			[
				'pkl_kelompok',
				`SELECT COUNT(*) AS n FROM pkl_kelompok p JOIN kelas k ON k.id=p.kelas_id WHERE k.semester_id IN (${idList})`
			]
		];
		for (const [label, sql] of guards) {
			const res = await client.execute(sql);
			const cnt = Number(res.rows[0]?.n ?? 0);
			if (cnt > 0) {
				throw new Error(
					`Safety check gagal: ${label} pada semester 2025/2026 sudah terisi (${cnt} baris). Batal agar tidak menimpa data ada.`
				);
			}
		}
		try {
			const krRes = await client.execute(
				`SELECT COUNT(*) AS n FROM ketidakhadiran_rapor WHERE semester_id IN (${idList})`
			);
			const krCnt = Number(krRes.rows[0]?.n ?? 0);
			if (krCnt > 0) {
				throw new Error(
					`Safety check gagal: ketidakhadiran_rapor pada semester 2025/2026 sudah terisi (${krCnt} baris). Batal agar tidak menimpa data ada.`
				);
			}
		} catch (err) {
			if (err instanceof Error && err.message.startsWith('Safety check gagal:')) {
				throw err;
			}
			// Abaikan jika tabel ketidakhadiran_rapor belum dibuat pada DB target
		}
	}

	// Muat seluruh siswa 2026/2027 untuk menyalin biodata & mencegah penandaan lulus pada siswa aktif
	const activeStudentsRes = await client.execute({
		sql: `SELECT m.nis, m.nisn, m.nama, m.tempat_lahir, m.tanggal_lahir, m.jenis_kelamin, m.agama,
		             m.pendidikan_sebelumnya, m.tanggal_masuk, m.alamat_id, m.ibu_id, m.ayah_id, m.wali_id,
		             k.nama AS kelas_nama
		      FROM murid m
		      JOIN kelas k ON k.id = m.kelas_id
		      JOIN semester s ON s.id = m.semester_id
		      JOIN tahun_ajaran ta ON ta.id = s.tahun_ajaran_id
		      WHERE m.sekolah_id = ? AND ta.nama = '2026/2027'`,
		args: [sekolahId]
	});

	const activeByNisn = new Map();
	const activeByNis = new Map();
	const activeXiXiiNisns = new Set();
	for (const row of activeStudentsRes.rows) {
		const nisn = String(row.nisn ?? '').trim();
		const nis = String(row.nis ?? '').trim();
		if (nisn) activeByNisn.set(nisn, row);
		if (nis) activeByNis.set(nis, row);
		const kelasNama = String(row.kelas_nama ?? '');
		if ((kelasNama.startsWith('XI ') || kelasNama.startsWith('XII ')) && nisn) {
			activeXiXiiNisns.add(nisn);
		}
	}

	// Normalisasi NIS unik per semester + lacak kelas terakhir tiap murid untuk status 'lulus'
	const dedupedStudents = [];
	const seenNisPerSem = new Map(); // semKey|nis -> entry
	const latestByIdentity = new Map(); // identity -> { order, tingkat }
	const matchedHistorisNisns = new Set();

	let duplicatesSkipped = 0;
	let nisDisambiguated = 0;
	let syntheticIndex = 0;

	for (const cls of parsed.classes) {
		const semKey = `${cls.ta}|${cls.tipe}`;
		const orderVal = semOrder(cls.ta, cls.tipe);

		for (const stu of cls.students) {
			syntheticIndex += 1;
			let effectiveNis =
				stu.nis ||
				stu.nisn ||
				`LEG-${cls.ta.replace('/', '')}-${cls.tipe === 'ganjil' ? 1 : 2}-${syntheticIndex}`;

			const existingKey = `${semKey}|${effectiveNis}`;
			const prev = seenNisPerSem.get(existingKey);
			if (prev) {
				const sameNisn = Boolean(stu.nisn && prev.nisn && stu.nisn === prev.nisn);
				const sameName = normNama(stu.nama) === normNama(prev.nama);
				if (sameNisn || sameName) {
					duplicatesSkipped += 1;
					if (stu.scores.size > prev.scores.size) {
						prev.kelasNama = cls.kelasNama;
						prev.tingkat = cls.tingkat;
						prev.scores = stu.scores;
						prev.sakit = stu.sakit;
						prev.izin = stu.izin;
						prev.alpa = stu.alpa;
					}
					continue;
				}
				const suffix = stu.nisn ? stu.nisn.slice(-4) : String(syntheticIndex);
				effectiveNis = `${effectiveNis}-${suffix}`;
				nisDisambiguated += 1;
			}

			const identity = stu.nisn || effectiveNis;
			const prevLatest = latestByIdentity.get(identity);
			if (!prevLatest || orderVal > prevLatest.order) {
				latestByIdentity.set(identity, { order: orderVal, tingkat: cls.tingkat });
			}

			if (stu.nisn && activeXiXiiNisns.has(stu.nisn)) {
				matchedHistorisNisns.add(stu.nisn);
			}

			const entry = {
				ta: cls.ta,
				tipe: cls.tipe,
				semKey,
				kelasNama: cls.kelasNama,
				tingkat: cls.tingkat,
				identity,
				nama: stu.nama,
				nis: effectiveNis,
				nisn: stu.nisn || effectiveNis,
				sakit: stu.sakit,
				izin: stu.izin,
				alpa: stu.alpa,
				scores: stu.scores
			};
			seenNisPerSem.set(`${semKey}|${effectiveNis}`, entry);
			dedupedStudents.push(entry);
		}
	}

	let lulusCount = 0;
	for (const entry of dedupedStudents) {
		const isStillActive26 =
			(entry.nisn && activeByNisn.has(entry.nisn)) || activeByNis.has(entry.nis);
		const latest = latestByIdentity.get(entry.identity);
		if (!isStillActive26 && latest?.tingkat === 'XII' && entry.tingkat === 'XII') {
			entry.status = 'lulus';
			entry.tanggalLulus = `${entry.ta.split('/')[1]}-05-05`;
			lulusCount += 1;
		} else {
			entry.status = 'aktif';
			entry.tanggalLulus = null;
		}
	}

	const totalMapelToCreate = parsed.classes.reduce((acc, c) => acc + c.subjects.length, 0);
	const totalNilaiToUpsert = dedupedStudents.reduce((acc, s) => acc + s.scores.size, 0);

	console.log('--- Ringkasan Dry-Run / Rencana Impor ---');
	console.log(`Tahun Ajaran historis : ${parsed.taList.join(', ')}`);
	console.log(`Semester historis     : ${parsed.semList.length} semester`);
	console.log(`Kelas historis        : ${parsed.classes.length}`);
	console.log(`Mata pelajaran kelas  : ${totalMapelToCreate}`);
	console.log(
		`Baris murid-semester  : ${dedupedStudents.length} (duplikat dilewati: ${duplicatesSkipped}, NIS didisambiguasi: ${nisDisambiguated})`
	);
	console.log(`Status lulus (alumni) : ${lulusCount} baris kelas XII`);
	console.log(`Nilai sumatif         : ${totalNilaiToUpsert}`);
	console.log(`Data kehadiran (S/I/A): ${dedupedStudents.length}`);
	console.log(
		`Kecocokan XI/XII 26/27: ${matchedHistorisNisns.size} / ${activeXiXiiNisns.size} murid punya riwayat NISN di legger`
	);

	if (!apply) {
		console.log('\nDry-run selesai aman. Jalankan dengan --apply untuk menulis ke database.');
		return;
	}

	const now = new Date().toISOString();

	// Step A: Cari atau buat 1 alamat placeholder bersama
	let placeholderAlamatId = null;
	const existingAlamat = await client.execute({
		sql: "SELECT id FROM alamat WHERE jalan='-' AND desa='-' AND kecamatan='-' AND kabupaten='Karawang' LIMIT 1",
		args: []
	});
	if (existingAlamat.rows[0]?.id) {
		placeholderAlamatId = Number(existingAlamat.rows[0].id);
	} else {
		const insAlamat = await client.execute({
			sql: "INSERT INTO alamat (jalan, desa, kecamatan, kabupaten, provinsi, created_at, updated_at) VALUES ('-', '-', '-', 'Karawang', 'Jawa Barat', ?, ?)",
			args: [now, now]
		});
		placeholderAlamatId = Number(insAlamat.lastInsertRowid);
	}

	// Step B: Bersihkan kloningan kosong semester 2025/2026 (sudah lolos safety check 0 nilai/relasi)
	if (sem25Ids.length > 0) {
		const idList = sem25Ids.join(',');
		console.log(`Membersihkan data kloning kosong pada semester 2025/2026 (id=${idList})...`);
		await runBatched(client, [
			{
				sql: `DELETE FROM tujuan_pembelajaran WHERE mata_pelajaran_id IN (SELECT mp.id FROM mata_pelajaran mp JOIN kelas k ON k.id=mp.kelas_id WHERE k.semester_id IN (${idList}))`,
				args: []
			},
			{
				sql: `DELETE FROM mata_pelajaran WHERE kelas_id IN (SELECT id FROM kelas WHERE semester_id IN (${idList}))`,
				args: []
			},
			{
				sql: `DELETE FROM murid WHERE semester_id IN (${idList})`,
				args: []
			},
			{
				sql: `DELETE FROM kelas WHERE semester_id IN (${idList})`,
				args: []
			}
		]);
	}

	// Step C: Upsert tahun_ajaran & semester historis (is_aktif = 0)
	const taStmts = parsed.taList.map((ta) => ({
		sql: `INSERT INTO tahun_ajaran (sekolah_id, nama, is_aktif, created_at, updated_at)
		      VALUES (?, ?, 0, ?, ?)
		      ON CONFLICT (sekolah_id, nama) DO UPDATE SET updated_at = excluded.updated_at`,
		args: [sekolahId, ta, now, now]
	}));
	await runBatched(client, taStmts);

	const taRowsRes = await client.execute({
		sql: 'SELECT id, nama FROM tahun_ajaran WHERE sekolah_id = ?',
		args: [sekolahId]
	});
	const taIdByNama = new Map(taRowsRes.rows.map((r) => [String(r.nama), Number(r.id)]));

	const semStmts = parsed.semList.map((semKey) => {
		const [ta, tipe] = semKey.split('|');
		const taId = taIdByNama.get(ta);
		const nama = tipe === 'ganjil' ? 'Semester Ganjil' : 'Semester Genap';
		return {
			sql: `INSERT INTO semester (tahun_ajaran_id, tipe, nama, is_aktif, created_at, updated_at)
			      VALUES (?, ?, ?, 0, ?, ?)
			      ON CONFLICT (tahun_ajaran_id, tipe) DO UPDATE SET nama = excluded.nama, updated_at = excluded.updated_at`,
			args: [taId, tipe, nama, now, now]
		};
	});
	await runBatched(client, semStmts);

	const semRowsRes = await client.execute({
		sql: `SELECT s.id, ta.nama AS ta, s.tipe
		      FROM semester s
		      JOIN tahun_ajaran ta ON ta.id = s.tahun_ajaran_id
		      WHERE ta.sekolah_id = ?`,
		args: [sekolahId]
	});
	const semIdByKey = new Map(
		semRowsRes.rows.map((r) => [`${String(r.ta)}|${String(r.tipe)}`, Number(r.id)])
	);

	// Step D: Upsert kelas
	console.log('Menulis kelas historis...');
	const kelasStmts = parsed.classes.map((cls) => {
		const taId = taIdByNama.get(cls.ta);
		const semId = semIdByKey.get(`${cls.ta}|${cls.tipe}`);
		const jurusanId = jurusanIdByKode.get(cls.jurusanKode) ?? null;
		return {
			sql: `INSERT INTO kelas (sekolah_id, tahun_ajaran_id, semester_id, nama, fase, jurusan_id, created_at, updated_at)
			      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
			      ON CONFLICT (sekolah_id, semester_id, nama) DO UPDATE SET
			        fase = excluded.fase,
			        jurusan_id = excluded.jurusan_id,
			        updated_at = excluded.updated_at`,
			args: [sekolahId, taId, semId, cls.kelasNama, cls.fase, jurusanId, now, now]
		};
	});
	await runBatched(client, kelasStmts);

	const histSemIds = parsed.semList
		.map((k) => semIdByKey.get(k))
		.filter((v) => Number.isInteger(v));
	const histSemListSql = histSemIds.join(',');

	const kelasRowsRes = await client.execute({
		sql: `SELECT id, semester_id, nama FROM kelas WHERE sekolah_id = ? AND semester_id IN (${histSemListSql})`,
		args: [sekolahId]
	});
	const kelasIdBySemNama = new Map(
		kelasRowsRes.rows.map((r) => [`${r.semester_id}|${String(r.nama)}`, Number(r.id)])
	);

	// Step E: Upsert mata_pelajaran
	console.log('Menulis mata pelajaran historis...');
	const mapelStmts = [];
	for (const cls of parsed.classes) {
		const semId = semIdByKey.get(`${cls.ta}|${cls.tipe}`);
		const kelasId = kelasIdBySemNama.get(`${semId}|${cls.kelasNama}`);
		for (const subj of cls.subjects) {
			mapelStmts.push({
				sql: `INSERT INTO mata_pelajaran (kelas_id, nama, kode, kkm, jenis, kategori, urutan, created_at, updated_at)
				      VALUES (?, ?, ?, 75, ?, 'intrakurikuler', ?, ?, ?)
				      ON CONFLICT (kelas_id, nama) DO UPDATE SET
				        kode = excluded.kode,
				        jenis = excluded.jenis,
				        urutan = excluded.urutan,
				        updated_at = excluded.updated_at`,
				args: [kelasId, subj.nama, subj.kode, subj.jenis, subj.urutan, now, now]
			});
		}
	}
	await runBatched(client, mapelStmts);

	const mapelRowsRes = await client.execute({
		sql: `SELECT mp.id, mp.kelas_id, mp.nama
		      FROM mata_pelajaran mp
		      JOIN kelas k ON k.id = mp.kelas_id
		      WHERE k.semester_id IN (${histSemListSql})`,
		args: []
	});
	const mapelIdByKelasNama = new Map(
		mapelRowsRes.rows.map((r) => [`${r.kelas_id}|${String(r.nama)}`, Number(r.id)])
	);

	// Step F: Upsert murid
	console.log('Menulis data murid historis...');
	const muridStmts = dedupedStudents.map((stu) => {
		const semId = semIdByKey.get(stu.semKey);
		const kelasId = kelasIdBySemNama.get(`${semId}|${stu.kelasNama}`);
		const activeRef = activeByNisn.get(stu.nisn) ?? activeByNis.get(stu.nis) ?? null;

		const tempatLahir = String(activeRef?.tempat_lahir ?? '-');
		const tanggalLahir = String(activeRef?.tanggal_lahir ?? '');
		const jenisKelamin = activeRef?.jenis_kelamin === 'P' ? 'P' : 'L';
		const agama = String(activeRef?.agama ?? 'Islam');
		const pendidikanSebelumnya = String(activeRef?.pendidikan_sebelumnya ?? '-');
		const tanggalMasuk = String(activeRef?.tanggal_masuk ?? '');
		const alamatId = Number(activeRef?.alamat_id ?? placeholderAlamatId);
		const ibuId = activeRef?.ibu_id != null ? Number(activeRef.ibu_id) : null;
		const ayahId = activeRef?.ayah_id != null ? Number(activeRef.ayah_id) : null;
		const waliId = activeRef?.wali_id != null ? Number(activeRef.wali_id) : null;

		return {
			sql: `INSERT INTO murid (
			        nis, nisn, sekolah_id, semester_id, kelas_id, nama,
			        tempat_lahir, tanggal_lahir, jenis_kelamin, agama,
			        pendidikan_sebelumnya, tanggal_masuk, status, belum_ada_kelas,
			        tanggal_lulus, alamat_id, ibu_id, ayah_id, wali_id,
			        created_at, updated_at
			      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?)
			      ON CONFLICT (sekolah_id, semester_id, nis) DO UPDATE SET
			        nisn = excluded.nisn,
			        kelas_id = excluded.kelas_id,
			        nama = excluded.nama,
			        status = excluded.status,
			        tanggal_lulus = excluded.tanggal_lulus,
			        alamat_id = excluded.alamat_id,
			        updated_at = excluded.updated_at`,
			args: [
				stu.nis,
				stu.nisn,
				sekolahId,
				semId,
				kelasId,
				stu.nama,
				tempatLahir,
				tanggalLahir,
				jenisKelamin,
				agama,
				pendidikanSebelumnya,
				tanggalMasuk,
				stu.status,
				stu.tanggalLulus,
				alamatId,
				ibuId,
				ayahId,
				waliId,
				now,
				now
			]
		};
	});
	await runBatched(client, muridStmts);

	const muridRowsRes = await client.execute({
		sql: `SELECT id, semester_id, kelas_id, nis FROM murid WHERE sekolah_id = ? AND semester_id IN (${histSemListSql})`,
		args: [sekolahId]
	});
	const muridBySemNis = new Map(
		muridRowsRes.rows.map((r) => [
			`${r.semester_id}|${String(r.nis)}`,
			{ id: Number(r.id), kelasId: Number(r.kelas_id) }
		])
	);

	// Step G & H: Upsert asesmen_sumatif, kehadiran_murid, & ketidakhadiran_rapor
	console.log('Menulis nilai sumatif & ketidakhadiran historis...');
	await client.execute(`CREATE TABLE IF NOT EXISTS ketidakhadiran_rapor (
		id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
		murid_id INTEGER NOT NULL REFERENCES murid(id) ON DELETE CASCADE,
		semester_id INTEGER NOT NULL REFERENCES semester(id) ON DELETE CASCADE,
		sakit INTEGER,
		izin INTEGER,
		alfa INTEGER,
		created_at TEXT NOT NULL,
		updated_at TEXT
	)`);
	await client.execute(
		'CREATE UNIQUE INDEX IF NOT EXISTS ketidakhadiran_rapor_murid_semester_idx ON ketidakhadiran_rapor (murid_id, semester_id)'
	);

	const nilaiStmts = [];
	const hadirStmts = [];
	const hadirRaporStmts = [];

	for (const stu of dedupedStudents) {
		const semId = semIdByKey.get(stu.semKey);
		const mInfo = muridBySemNis.get(`${semId}|${stu.nis}`);
		if (!mInfo) {
			throw new Error(`Murid tidak ditemukan setelah upsert: ${stu.semKey} nis=${stu.nis}`);
		}

		hadirStmts.push({
			sql: `INSERT INTO kehadiran_murid (murid_id, sakit, izin, alfa, created_at, updated_at)
			      VALUES (?, ?, ?, ?, ?, ?)
			      ON CONFLICT (murid_id) DO UPDATE SET
			        sakit = excluded.sakit,
			        izin = excluded.izin,
			        alfa = excluded.alfa,
			        updated_at = excluded.updated_at`,
			args: [mInfo.id, stu.sakit, stu.izin, stu.alpa, now, now]
		});

		hadirRaporStmts.push({
			sql: `INSERT INTO ketidakhadiran_rapor (murid_id, semester_id, sakit, izin, alfa, created_at, updated_at)
			      VALUES (?, ?, ?, ?, ?, ?, ?)
			      ON CONFLICT (murid_id, semester_id) DO UPDATE SET
			        sakit = excluded.sakit,
			        izin = excluded.izin,
			        alfa = excluded.alfa,
			        updated_at = excluded.updated_at`,
			args: [mInfo.id, semId, stu.sakit, stu.izin, stu.alpa, now, now]
		});

		for (const [mapelNama, score] of stu.scores.entries()) {
			const mapelId = mapelIdByKelasNama.get(`${mInfo.kelasId}|${mapelNama}`);
			if (!mapelId) {
				throw new Error(`Mapel "${mapelNama}" tidak ditemukan di kelasId=${mInfo.kelasId}`);
			}
			nilaiStmts.push({
				sql: `INSERT INTO asesmen_sumatif (
				        murid_id, mata_pelajaran_id, na_lingkup, sts_tes, sts_non_tes, sts,
				        sas_tes, sas_non_tes, sas, nilai_akhir_asli, nilai_akhir, nilai_akhir_rts,
				        created_at, updated_at
				      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
				      ON CONFLICT (murid_id, mata_pelajaran_id) DO UPDATE SET
				        na_lingkup = excluded.na_lingkup,
				        sts_tes = excluded.sts_tes,
				        sts_non_tes = excluded.sts_non_tes,
				        sts = excluded.sts,
				        sas_tes = excluded.sas_tes,
				        sas_non_tes = excluded.sas_non_tes,
				        sas = excluded.sas,
				        nilai_akhir_asli = excluded.nilai_akhir_asli,
				        nilai_akhir = excluded.nilai_akhir,
				        nilai_akhir_rts = excluded.nilai_akhir_rts,
				        updated_at = excluded.updated_at`,
				args: [
					mInfo.id,
					mapelId,
					score,
					score,
					score,
					score,
					score,
					score,
					score,
					score,
					score,
					score,
					now,
					now
				]
			});
		}
	}

	await runBatched(client, hadirStmts);
	await runBatched(client, hadirRaporStmts);
	await runBatched(client, nilaiStmts);

	console.log('\nImpor legger historis selesai!');
	console.log(`- Kelas ditulis       : ${kelasStmts.length}`);
	console.log(`- Mapel ditulis       : ${mapelStmts.length}`);
	console.log(`- Murid-semester      : ${muridStmts.length} (${lulusCount} status lulus)`);
	console.log(`- Kehadiran murid     : ${hadirStmts.length}`);
	console.log(`- Ketidakhadiran rapor: ${hadirRaporStmts.length}`);
	console.log(`- Nilai asesmen       : ${nilaiStmts.length}`);
}

main().catch((err) => {
	console.error('[import-legger-historis] GAGAL:', err?.message || err);
	process.exit(1);
});
