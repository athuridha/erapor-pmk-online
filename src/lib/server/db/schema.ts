import type { StsPlan } from '../../penilaian-sts';
import { BOBOT_MAPEL_AWAL } from '$lib/penilaian-merdeka';
import { relations } from 'drizzle-orm';
import { statusKepegawaianOptions } from '../../profile';
import {
	blob,
	index,
	int,
	real,
	sqliteTable,
	text,
	unique,
	uniqueIndex,
	type AnySQLiteColumn
} from 'drizzle-orm/sqlite-core';

const audit = {
	createdAt: text()
		.$defaultFn(() => new Date().toISOString())
		.notNull(),
	updatedAt: text()
};

export const tableAuthUser = sqliteTable(
	'auth_user',
	{
		id: int().primaryKey({ autoIncrement: true }),
		username: text().notNull(),
		usernameNormalized: text().notNull(),
		passwordHash: text().notNull(),
		passwordSalt: text().notNull(),
		passwordUpdatedAt: text(),
		// Forced password change for temporary credentials and first-time accounts.
		// Login dipaksa untuk mengganti sandi lewat /pengaturan sebelum akses lain.
		mustChangePassword: int({ mode: 'boolean' }).default(false).notNull(),
		permissions: text({ mode: 'json' }).notNull().default('[]').$type<UserPermission[]>(),
		// tipe user menentukan template izin bawaan: admin (penuh), kepala_sekolah
		// (penuh, per sekolah aktif), wali_kelas (kelas_id-nya),
		// pembina_eskul (pembina ekstrakurikuler eksternal), atau user (guru mapel).
		// Izin tiap akun tetap bisa disesuaikan admin satu per satu.
		type: text({
			enum: ['admin', 'kepala_sekolah', 'wali_kelas', 'pembina_eskul', 'user']
		})
			.notNull()
			.default('admin'),
		// Multi-role: level operator opsional untuk akun guru (wali_kelas/user)
		// sekaligus admin/kepala sekolah. Kolom `type` tetap peran "utama"
		// (fitur guru: mapel, wali kelas, presensi guru); `operatorLevel` membuka
		// akses administrasi operator tanpa mengganti peran utama.
		operatorLevel: text({ enum: ['admin', 'kepala_sekolah'] }),
		// Daftar roles lengkap hasil centang form pengguna (bisa lebih dari satu,
		// contoh: ["guru","operator"]). Nilai null = akun lama, turunkan dari
		// `type` + `operatorLevel`.
		roles: text({ mode: 'json' }).$type<string[] | null>(),
		// optional: directly associate a user to a sekolah so login can pick it reliably
		sekolahId: int().references((): AnySQLiteColumn => tableSekolah.id),
		// referensi opsional ke pegawai (nama wali kelas disimpan di tablePegawai)
		pegawaiId: int().references(() => tablePegawai.id),
		// untuk wali_kelas kita bisa menyimpan kelas_id yang diijinkan
		kelasId: int().references(() => tableKelas.id),
		// untuk akun tipe 'user' kita simpan pilihan mata pelajaran yang diassign saat pembuatan akun
		mataPelajaranId: int().references(() => tableMataPelajaran.id),
		// Kunci API AI pribadi. Server-side only — jangan
		// pernah ikut payload locals.user; klien hanya melihat versi ter-mask.
		aiApiKey: text(),
		aiModel: text(),
		aiBaseUrl: text(),
		// Profil pribadi pengguna (diisi via /pengaturan/profil)
		namaLengkap: text(),
		tempatLahir: text(),
		tanggalLahir: text(),
		jenisKelamin: text({ enum: ['L', 'P'] }),
		ijazah: text(),
		tahunIjazah: int(),
		statusKepegawaian: text({
			enum: statusKepegawaianOptions
		}),
		golongan: text(),
		jabatan: text(),
		pangkat: text(),
		tanggalPangkat: text(),
		tanggalDiangkat: text(),
		tanggalBekerja: text(),
		tanggalGajiBerkala: text(),
		...audit
	},
	(table) => [unique().on(table.usernameNormalized)]
);

export const tableAuthSession = sqliteTable(
	'auth_session',
	{
		id: int().primaryKey({ autoIncrement: true }),
		userId: int()
			.references(() => tableAuthUser.id, { onDelete: 'cascade' })
			.notNull(),
		tokenHash: text().notNull(),
		userAgent: text(),
		ipAddress: text(),
		expiresAt: text().notNull(),
		...audit
	},
	(table) => [unique().on(table.tokenHash), index('auth_session_user_id_idx').on(table.userId)]
);

export const tableAlamat = sqliteTable('alamat', {
	id: int().primaryKey({ autoIncrement: true }),
	jalan: text().notNull(),
	desa: text().notNull(),
	kecamatan: text().notNull(),
	kabupaten: text().notNull(),
	provinsi: text(),
	kodePos: text(),
	...audit
});

export const tablePegawai = sqliteTable('pegawai', {
	id: int().primaryKey({ autoIncrement: true }),
	nama: text().notNull(),
	nip: text().notNull(),
	// NIK dipakai sebagai identitas login guru (selain username admin).
	nik: text(),
	// Sekolah pemilik pegawai (null utk placeholder/belum ditetapkan). Dipakai
	// dapodik sync utk memisahkan data GTK antar sekolah.
	sekolahId: int().references(() => tableSekolah.id),
	// Referensi Dapodik
	dapodikPtkId: text(),
	nuptk: text(),
	// Tanda tangan (PNG data URL) yang diunggah di /tanda-tangan. Disimpan di
	// database supaya ikut terbawa saat backup/restore .sqlite3.
	tandaTangan: text(),
	// Profil guru (identitas & kepegawaian). Foto disimpan sebagai data URL agar
	// ikut backup database, sama seperti tanda tangan.
	fotoProfil: text(),
	jenisKelamin: text({ enum: ['L', 'P'] }),
	tempatLahir: text(),
	tanggalLahir: text(),
	alamat: text(),
	noHp: text(),
	email: text(),
	statusKepegawaian: text(),
	jabatan: text(),
	pangkatGolongan: text(),
	statusAktif: text().default('aktif'),
	tanggalMulaiTugas: text(),
	pendidikanTerakhir: text(),
	programStudi: text(),
	...audit
});

export const tableSekolah = sqliteTable('sekolah', {
	id: int().primaryKey({ autoIncrement: true }),
	// include 'slb' and 'srt' as supported jenjang pendidikan
	jenjangPendidikan: text({ enum: ['sd', 'smp', 'sma', 'slb', 'pkbm', 'srt'] }).notNull(),
	// optional variant (e.g. mi, mts, smk, ma, mak, slb-dasar) stored as text
	jenjangVariant: text(),
	nama: text().notNull(),
	npsn: text().notNull(),
	alamatId: int()
		.references(() => tableAlamat.id)
		.notNull(),
	logo: blob().$type<Uint8Array>(),
	logoType: text(),
	logoDinas: blob().$type<Uint8Array>(),
	logoDinasType: text(),
	website: text(),
	email: text().notNull(),
	kepalaSekolahId: int()
		.references((): AnySQLiteColumn => tablePegawai.id)
		.notNull(),
	lokasiTandaTangan: text(),
	// Referensi Dapodik
	dapodikSekolahId: text(),
	// Naungan (organisasi pengelola sekolah — teks bebas atau kode baku)
	naungan: text().default('kemendikbud').notNull(),
	// Default weight distribution for sumatif: lingkup 60%, STS 20%, SAS 20%
	sumatifBobotLingkup: int().default(60).notNull(),
	sumatifBobotSts: int().default(20).notNull(),
	sumatifBobotSas: int().default(20).notNull(),
	// Rapor Tengah Semester weight distribution: lingkup 70%, STS 30%
	sumatifBobotRtsLingkup: int().default(70).notNull(),
	sumatifBobotRtsSts: int().default(30).notNull(),
	// Rapor: kriteria intrakurikuler (batas atas untuk kategori Cukup / Baik)
	raporKriteriaCukup: int().default(85).notNull(),
	raporKriteriaBaik: int().default(95).notNull(),
	// Status kepala sekolah: definitif, plt, atau teks kustom
	statusKepalaSekolah: text().default('definitif').notNull(),
	...audit
});

export const tableTahunAjaran = sqliteTable(
	'tahun_ajaran',
	{
		id: int().primaryKey({ autoIncrement: true }),
		sekolahId: int()
			.references(() => tableSekolah.id)
			.notNull(),
		nama: text().notNull(),
		tanggalMulai: text(),
		tanggalSelesai: text(),
		isAktif: int({ mode: 'boolean' }).default(false).notNull(),
		// Referensi Dapodik (tahun_ajaran_id, mis. '2025')
		dapodikTahunAjaranId: text(),
		...audit
	},
	(table) => [unique().on(table.sekolahId, table.nama)]
);

export const tableSemester = sqliteTable(
	'semester',
	{
		id: int().primaryKey({ autoIncrement: true }),
		tahunAjaranId: int()
			.references(() => tableTahunAjaran.id, { onDelete: 'cascade' })
			.notNull(),
		tipe: text({ enum: ['ganjil', 'genap'] }).notNull(),
		nama: text().notNull(),
		tanggalMulai: text(),
		tanggalSelesai: text(),
		tanggalBagiRaport: text(),
		tanggalMasuk: text(),
		isAktif: int({ mode: 'boolean' }).default(false).notNull(),
		// Referensi Dapodik (semester_id, mis. '20251')
		dapodikSemesterId: text(),
		...audit
	},
	(table) => [unique().on(table.tahunAjaranId, table.tipe)]
);

export const tableJurusan = sqliteTable(
	'jurusan',
	{
		id: int().primaryKey({ autoIncrement: true }),
		sekolahId: int()
			.references(() => tableSekolah.id, { onDelete: 'cascade' })
			.notNull(),
		kode: text().notNull(),
		nama: text().notNull(),
		...audit
	},
	(table) => [unique().on(table.sekolahId, table.kode)]
);

export const tableKelas = sqliteTable(
	'kelas',
	{
		id: int().primaryKey({ autoIncrement: true }),
		sekolahId: int()
			.references(() => tableSekolah.id, { onDelete: 'cascade' })
			.notNull(),
		tahunAjaranId: int()
			.references(() => tableTahunAjaran.id, { onDelete: 'cascade' })
			.notNull(),
		semesterId: int()
			.references(() => tableSemester.id, { onDelete: 'cascade' })
			.notNull(),
		nama: text().notNull(),
		fase: text(),
		jurusanId: int().references(() => tableJurusan.id, { onDelete: 'set null' }),
		waliKelasId: int().references(() => tablePegawai.id, { onDelete: 'set null' }),
		// Per-class rapor criteria. NULL = fall back to school-level values.
		raporKriteriaCukup: int(),
		raporKriteriaBaik: int(),
		// Referensi Dapodik (rombongan_belajar_id jenis_rombel 1, UUID)
		dapodikRombonganBelajarId: text(),
		...audit
	},
	(table) => [unique().on(table.sekolahId, table.semesterId, table.nama)]
);

export const tableTasks = sqliteTable('tasks', {
	id: int().primaryKey({ autoIncrement: true }),
	sekolahId: int()
		.references(() => tableSekolah.id, { onDelete: 'cascade' })
		.notNull(),
	kelasId: int().references(() => tableKelas.id, { onDelete: 'cascade' }),
	title: text().notNull(),
	status: text({ enum: ['active', 'completed'] })
		.default('active')
		.notNull(),
	...audit
});

export const tableSekolahRelations = relations(tableSekolah, ({ one, many }) => ({
	alamat: one(tableAlamat, { fields: [tableSekolah.alamatId], references: [tableAlamat.id] }),
	kepalaSekolah: one(tablePegawai, {
		fields: [tableSekolah.kepalaSekolahId],
		references: [tablePegawai.id]
	}),
	tahunAjaran: many(tableTahunAjaran),
	jurusan: many(tableJurusan),
	tasks: many(tableTasks),
	presensiSettings: one(tablePresensiSettings)
}));

export const tableJurusanRelations = relations(tableJurusan, ({ one, many }) => ({
	sekolah: one(tableSekolah, { fields: [tableJurusan.sekolahId], references: [tableSekolah.id] }),
	kelas: many(tableKelas)
}));

export const tableTahunAjaranRelations = relations(tableTahunAjaran, ({ one, many }) => ({
	sekolah: one(tableSekolah, {
		fields: [tableTahunAjaran.sekolahId],
		references: [tableSekolah.id]
	}),
	semester: many(tableSemester)
}));

export const tableSemesterRelations = relations(tableSemester, ({ one }) => ({
	tahunAjaran: one(tableTahunAjaran, {
		fields: [tableSemester.tahunAjaranId],
		references: [tableTahunAjaran.id]
	})
}));

export const tableTasksRelations = relations(tableTasks, ({ one }) => ({
	sekolah: one(tableSekolah, {
		fields: [tableTasks.sekolahId],
		references: [tableSekolah.id]
	}),
	kelas: one(tableKelas, {
		fields: [tableTasks.kelasId],
		references: [tableKelas.id]
	})
}));

export const tableAuthUserRelations = relations(tableAuthUser, ({ many, one }) => ({
	sessions: many(tableAuthSession),
	// optional relation to pegawai (teacher/staff)
	pegawai: one(tablePegawai, { fields: [tableAuthUser.pegawaiId], references: [tablePegawai.id] }),
	// optional relation to kelas (for wali_kelas users)
	kelas: one(tableKelas, { fields: [tableAuthUser.kelasId], references: [tableKelas.id] }),
	// optional relation to a preferred mata pelajaran for 'user' accounts
	mataPelajaran: one(tableMataPelajaran, {
		fields: [tableAuthUser.mataPelajaranId],
		references: [tableMataPelajaran.id]
	}),
	// many-to-many: guru bisa mengajar multiple mata pelajaran
	mataPelajaranList: many(tableAuthUserMataPelajaran),
	// many-to-many: guru bisa mengakses multiple kelas
	kelasList: many(tableAuthUserKelas),
	// optional relation to a sekolah (when user was created for a specific sekolah)
	sekolah: one(tableSekolah, {
		fields: [tableAuthUser.sekolahId],
		references: [tableSekolah.id]
	})
}));

export const tableAuthSessionRelations = relations(tableAuthSession, ({ one }) => ({
	user: one(tableAuthUser, {
		fields: [tableAuthSession.userId],
		references: [tableAuthUser.id]
	})
}));

export const tableLoginAttempt = sqliteTable(
	'login_attempt',
	{
		id: int().primaryKey({ autoIncrement: true }),
		// username normalized (lowercase); NULL saat percobaan tanpa username
		username: text(),
		ipAddress: text().notNull(),
		succeeded: int({ mode: 'boolean' }).default(false).notNull(),
		// A reserved login slot counts immediately; only completed failures are
		// cleared after a successful login so concurrent guesses remain counted.
		completed: int({ mode: 'boolean' }).default(true).notNull(),
		...audit
	},
	(table) => [
		index('login_attempt_username_idx').on(table.username),
		index('login_attempt_ip_idx').on(table.ipAddress),
		index('login_attempt_created_idx').on(table.createdAt)
	]
);

export const tableKelasRelations = relations(tableKelas, ({ one, many }) => ({
	sekolah: one(tableSekolah, { fields: [tableKelas.sekolahId], references: [tableSekolah.id] }),
	tahunAjaran: one(tableTahunAjaran, {
		fields: [tableKelas.tahunAjaranId],
		references: [tableTahunAjaran.id]
	}),
	semester: one(tableSemester, {
		fields: [tableKelas.semesterId],
		references: [tableSemester.id]
	}),
	jurusan: one(tableJurusan, { fields: [tableKelas.jurusanId], references: [tableJurusan.id] }),
	waliKelas: one(tablePegawai, { fields: [tableKelas.waliKelasId], references: [tablePegawai.id] }),
	// many-to-many: kelas bisa diakses oleh multiple guru
	authUsers: many(tableAuthUserKelas)
}));

export const tableWaliMurid = sqliteTable('wali_murid', {
	id: int().primaryKey({ autoIncrement: true }),
	nama: text().notNull(),
	pekerjaan: text().notNull(),
	kontak: text(),
	alamat: text(),
	...audit
});

export const tableMurid = sqliteTable(
	'murid',
	{
		id: int().primaryKey({ autoIncrement: true }),
		nis: text().notNull(),
		nisn: text().notNull(),
		sekolahId: int()
			.references(() => tableSekolah.id)
			.notNull(),
		semesterId: int()
			.references(() => tableSemester.id, { onDelete: 'cascade' })
			.notNull(),
		kelasId: int()
			.references(() => tableKelas.id)
			.notNull(),
		nama: text().notNull(),
		tempatLahir: text().notNull(),
		tanggalLahir: text().notNull(),
		jenisKelamin: text({ enum: ['L', 'P'] }).notNull(),
		agama: text().notNull(),
		pendidikanSebelumnya: text().notNull(),
		tanggalMasuk: text().notNull(),
		// Status kelulusan dipakai untuk membuka arsip ijazah sekolah.
		status: text({ enum: ['aktif', 'lulus', 'pindah', 'keluar'] })
			.default('aktif')
			.notNull(),
		// Menandai murid yang sudah diinput operator tetapi belum ditempatkan ke kelas mana pun
		// (atau dilepas dari kelas), sementara kelas_id tetap memegang kelas acuan agar FK NOT NULL aman.
		belumAdaKelas: int({ mode: 'boolean' }).default(false).notNull(),
		tanggalLulus: text(),
		tanggalKeluar: text(),
		alasanKeluar: text(),
		alamatId: int()
			.references(() => tableAlamat.id)
			.notNull(),
		ibuId: int().references(() => tableWaliMurid.id),
		ayahId: int().references(() => tableWaliMurid.id),
		waliId: int().references(() => tableWaliMurid.id),
		// optional: path/filename (or url) ke foto murid
		foto: text(),
		// Referensi Dapodik
		dapodikPesertaDidikId: text(),
		dapodikAnggotaRombelId: text(),
		nik: text(),
		anakKe: int(),
		...audit
	},
	(t) => [unique().on(t.sekolahId, t.semesterId, t.nis)]
);

export const tableCatatanWaliKelas = sqliteTable(
	'catatan_wali_kelas',
	{
		id: int().primaryKey({ autoIncrement: true }),
		muridId: int()
			.references(() => tableMurid.id, { onDelete: 'cascade' })
			.notNull(),
		catatan: text(),
		...audit
	},
	(table) => [unique().on(table.muridId), index('catatan_wali_kelas_murid_idx').on(table.muridId)]
);

export const tableKehadiranMurid = sqliteTable(
	'kehadiran_murid',
	{
		id: int().primaryKey({ autoIncrement: true }),
		muridId: int()
			.references(() => tableMurid.id, { onDelete: 'cascade' })
			.notNull(),
		sakit: int().default(0).notNull(),
		izin: int().default(0).notNull(),
		alfa: int().default(0).notNull(),
		...audit
	},
	(table) => [unique().on(table.muridId), index('kehadiran_murid_murid_idx').on(table.muridId)]
);

// Satu berkas per jenis arsip per murid. Berkas fisik disimpan di data root,
// bukan blob database, agar backup .sqlite3 tetap ringan.
export const tableMuridLampiran = sqliteTable(
	'murid_lampiran',
	{
		id: int().primaryKey({ autoIncrement: true }),
		muridId: int()
			.references(() => tableMurid.id, { onDelete: 'cascade' })
			.notNull(),
		jenis: text({
			enum: ['kk', 'akta', 'ijazah_terakhir', 'ijazah_sekolah']
		}).notNull(),
		namaFile: text().notNull(),
		filePath: text().notNull(),
		mimeType: text().notNull(),
		ukuran: int().default(0).notNull(),
		...audit
	},
	(table) => [
		unique().on(table.muridId, table.jenis),
		index('murid_lampiran_murid_idx').on(table.muridId)
	]
);

export const tableMuridRelations = relations(tableMurid, ({ one, many }) => ({
	kelas: one(tableKelas, { fields: [tableMurid.kelasId], references: [tableKelas.id] }),
	semester: one(tableSemester, { fields: [tableMurid.semesterId], references: [tableSemester.id] }),
	alamat: one(tableAlamat, { fields: [tableMurid.alamatId], references: [tableAlamat.id] }),
	ibu: one(tableWaliMurid, { fields: [tableMurid.ibuId], references: [tableWaliMurid.id] }),
	ayah: one(tableWaliMurid, { fields: [tableMurid.ayahId], references: [tableWaliMurid.id] }),
	wali: one(tableWaliMurid, { fields: [tableMurid.waliId], references: [tableWaliMurid.id] }),
	kehadiran: one(tableKehadiranMurid, {
		fields: [tableMurid.id],
		references: [tableKehadiranMurid.muridId]
	}),
	catatanWali: one(tableCatatanWaliKelas, {
		fields: [tableMurid.id],
		references: [tableCatatanWaliKelas.muridId]
	}),
	keputusan: one(tableKeputusanMurid, {
		fields: [tableMurid.id],
		references: [tableKeputusanMurid.muridId]
	}),
	lampiran: many(tableMuridLampiran),
	muridMataPelajaran: many(tableMuridMataPelajaran),
	absensi: many(tableAbsensi),
	ketidakhadiranHarian: many(tableKetidakhadiranHarian)
}));

export const tableCatatanWaliKelasRelations = relations(tableCatatanWaliKelas, ({ one }) => ({
	murid: one(tableMurid, {
		fields: [tableCatatanWaliKelas.muridId],
		references: [tableMurid.id]
	})
}));

export const tableKehadiranMuridRelations = relations(tableKehadiranMurid, ({ one }) => ({
	murid: one(tableMurid, {
		fields: [tableKehadiranMurid.muridId],
		references: [tableMurid.id]
	})
}));

export const tableMuridLampiranRelations = relations(tableMuridLampiran, ({ one }) => ({
	murid: one(tableMurid, {
		fields: [tableMuridLampiran.muridId],
		references: [tableMurid.id]
	})
}));

export const tableKeputusanMurid = sqliteTable(
	'keputusan_murid',
	{
		id: int().primaryKey({ autoIncrement: true }),
		muridId: int()
			.references(() => tableMurid.id, { onDelete: 'cascade' })
			.notNull(),
		naik: int({ mode: 'boolean' }).default(true).notNull(),
		...audit
	},
	(table) => [unique().on(table.muridId), index('keputusan_murid_murid_idx').on(table.muridId)]
);

export const tableKeputusanMuridRelations = relations(tableKeputusanMurid, ({ one }) => ({
	murid: one(tableMurid, {
		fields: [tableKeputusanMurid.muridId],
		references: [tableMurid.id]
	})
}));

// Join table untuk many-to-many relationship antara auth_user dan mata_pelajaran
// Memungkinkan satu guru mengajar multiple mata pelajaran
export const tableAuthUserMataPelajaran = sqliteTable(
	'auth_user_mata_pelajaran',
	{
		id: int().primaryKey({ autoIncrement: true }),
		authUserId: int()
			.references(() => tableAuthUser.id, { onDelete: 'cascade' })
			.notNull(),
		mataPelajaranId: int()
			.references(() => tableMataPelajaran.id, { onDelete: 'cascade' })
			.notNull(),
		...audit
	},
	(table) => [
		unique().on(table.authUserId, table.mataPelajaranId),
		index('auth_user_mata_pelajaran_user_idx').on(table.authUserId),
		index('auth_user_mata_pelajaran_mapel_idx').on(table.mataPelajaranId)
	]
);

// Join table untuk many-to-many relationship antara auth_user dan kelas
// Memungkinkan satu guru mengakses multiple kelas (dengan permission kelas_pindah)
export const tableAuthUserKelas = sqliteTable(
	'auth_user_kelas',
	{
		id: int().primaryKey({ autoIncrement: true }),
		authUserId: int()
			.references(() => tableAuthUser.id, { onDelete: 'cascade' })
			.notNull(),
		kelasId: int()
			.references(() => tableKelas.id, { onDelete: 'cascade' })
			.notNull(),
		...audit
	},
	(table) => [
		unique().on(table.authUserId, table.kelasId),
		index('auth_user_kelas_user_idx').on(table.authUserId),
		index('auth_user_kelas_kelas_idx').on(table.kelasId)
	]
);

export const tableMataPelajaran = sqliteTable(
	'mata_pelajaran',
	{
		id: int().primaryKey({ autoIncrement: true }),
		kelasId: int()
			.references(() => tableKelas.id)
			.notNull(),
		nama: text().notNull(),
		// Nama lokal tampilan (mis. nama mapel lokal Dapodik). NULL = pakai `nama`.
		namaLokal: text(),
		// optional short code for subjects (e.g. PAPB for Pendidikan Agama dan Budi Pekerti)
		kode: text(),
		kkm: int().notNull().default(0),
		jenis: text({
			enum: ['belum_dipetakan', 'wajib', 'pilihan', 'mulok', 'kejuruan', 'pemberdayaan']
		}).notNull(),
		// Kategori mapel: intrakurikuler (kurikulum inti) atau kokurikuler
		// (kegiatan pengembangan diri, mis. Uji Fisika, Uji Matematika).
		kategori: text({ enum: ['intrakurikuler', 'kokurikuler'] })
			.notNull()
			.default('intrakurikuler'),
		// Guru pengampu (hasil sinkronisasi pembelajaran Dapodik)
		pengampuId: int().references(() => tablePegawai.id, { onDelete: 'set null' }),
		// Nomor urut tampil mapel (tabel intrakurikuler & cetak rapor). NULL = belum diatur → tampil terakhir.
		urutan: int(),
		// Kelompok tampilan di rapor (mis. UMUM / KEJURUAN / custom). NULL = ikuti jenis mapel.
		kelompokRapor: text(),
		// Referensi Dapodik
		dapodikPembelajaranId: text(),
		dapodikMataPelajaranId: text(),
		// Pembelajaran induk pilihan (Sub Pembelajaran) saat kirim matev ke Dapodik.
		dapodikIndukPembelajaranId: text(),
		// Bobot kelompok penilaian per mapel (NULL = ikuti bobot default sekolah)
		bobotFormatif: int().$defaultFn(() => BOBOT_MAPEL_AWAL.lingkup),
		bobotSumatif: int().$defaultFn(() => BOBOT_MAPEL_AWAL.sts),
		bobotAs: int().$defaultFn(() => BOBOT_MAPEL_AWAL.sas),
		// Only subjects explicitly using S and AS retain this override.
		bobotSumatifMerdeka: int(),
		pengaturanSts: text({ mode: 'json' }).$type<StsPlan>(),
		...audit
	},
	(table) => [unique().on(table.kelasId, table.nama)]
);

export const tableTeknikPenilaian = sqliteTable(
	'teknik_penilaian',
	{
		id: int().primaryKey({ autoIncrement: true }),
		sekolahId: int()
			.references(() => tableSekolah.id, { onDelete: 'cascade' })
			.notNull(),
		nama: text().notNull(),
		singkatan: text().notNull(),
		keterangan: text(),
		urutan: int().default(0),
		...audit
	},
	(t) => [unique().on(t.sekolahId, t.nama)]
);

export const tableTujuanPembelajaran = sqliteTable('tujuan_pembelajaran', {
	id: int().primaryKey({ autoIncrement: true }),
	mataPelajaranId: int()
		.references(() => tableMataPelajaran.id)
		.notNull(),
	deskripsi: text().notNull(),
	lingkupMateri: text().notNull(),
	bobot: real().default(0).notNull(),
	// Percentage inside the formative group (0 = automatic). bobot belongs to the group.
	bobotTp: real().default(0).notNull(),
	// Controls only the report narrative. Existing TPs keep their previous visibility.
	deskripsiDiRapor: int({ mode: 'boolean' }).default(true).notNull(),
	jenisAsesmen: text({ enum: ['formatif', 'sumatif', 'as'] })
		.default('formatif')
		.notNull(),
	teknikPenilaianId: int().references(() => tableTeknikPenilaian.id, { onDelete: 'set null' }),
	...audit
});

export const tableAsesmenSumatif = sqliteTable(
	'asesmen_sumatif',
	{
		id: int().primaryKey({ autoIncrement: true }),
		muridId: int()
			.references(() => tableMurid.id, { onDelete: 'cascade' })
			.notNull(),
		mataPelajaranId: int()
			.references(() => tableMataPelajaran.id, { onDelete: 'cascade' })
			.notNull(),
		naLingkup: real(),
		nilaiUts: real(),
		stsTes: real(),
		stsNonTes: real(),
		sts: real(),
		sasTes: real(),
		sasNonTes: real(),
		sas: real(),
		nilaiAkhirAsli: real(),
		nilaiRevisi: real(),
		nilaiAkhir: real(),
		nilaiAkhirRts: real(),
		...audit
	},
	(table) => [
		unique().on(table.muridId, table.mataPelajaranId),
		index('asesmen_sumatif_murid_idx').on(table.muridId),
		index('asesmen_sumatif_mapel_idx').on(table.mataPelajaranId)
	]
);

export const tableAsesmenSumatifTujuan = sqliteTable(
	'asesmen_sumatif_tujuan',
	{
		id: int().primaryKey({ autoIncrement: true }),
		muridId: int()
			.references(() => tableMurid.id, { onDelete: 'cascade' })
			.notNull(),
		mataPelajaranId: int()
			.references(() => tableMataPelajaran.id, { onDelete: 'cascade' })
			.notNull(),
		tujuanPembelajaranId: int()
			.references(() => tableTujuanPembelajaran.id, { onDelete: 'cascade' })
			.notNull(),
		nilai: real(),
		...audit
	},
	(table) => [
		unique().on(table.muridId, table.tujuanPembelajaranId),
		index('asesmen_sumatif_tujuan_murid_idx').on(table.muridId),
		index('asesmen_sumatif_tujuan_mapel_idx').on(table.mataPelajaranId),
		index('asesmen_sumatif_tujuan_tp_idx').on(table.tujuanPembelajaranId)
	]
);

export const tableAsesmenFormatif = sqliteTable(
	'asesmen_formatif',
	{
		id: int().primaryKey({ autoIncrement: true }),
		muridId: int()
			.references(() => tableMurid.id, { onDelete: 'cascade' })
			.notNull(),
		mataPelajaranId: int()
			.references(() => tableMataPelajaran.id, { onDelete: 'cascade' })
			.notNull(),
		tujuanPembelajaranId: int()
			.references(() => tableTujuanPembelajaran.id, { onDelete: 'cascade' })
			.notNull(),
		tuntas: int({ mode: 'boolean' }).default(false).notNull(),
		catatan: text(),
		dinilaiPada: text(),
		...audit
	},
	(table) => [unique().on(table.muridId, table.tujuanPembelajaranId)]
);

/**
 * Kunci nilai: operator/admin mengunci nilai sumatif sebuah mata pelajaran
 * supaya guru tidak bisa mengubahnya setelah rapor dibagikan.
 */
export const tableKunciNilai = sqliteTable(
	'kunci_nilai',
	{
		id: int().primaryKey({ autoIncrement: true }),
		sekolahId: int()
			.references(() => tableSekolah.id, { onDelete: 'cascade' })
			.notNull(),
		mataPelajaranId: int()
			.references(() => tableMataPelajaran.id, { onDelete: 'cascade' })
			.notNull(),
		/** Akun yang mengunci (admin/kepala sekolah). */
		dikunciOleh: int().references(() => tableAuthUser.id),
		dikunciPada: text(),
		alasan: text(),
		...audit
	},
	(table) => [
		unique().on(table.mataPelajaranId),
		index('kunci_nilai_sekolah_idx').on(table.sekolahId)
	]
);

export const tableMataPelajaranRelations = relations(tableMataPelajaran, ({ one, many }) => ({
	tujuanPembelajaran: many(tableTujuanPembelajaran),
	asesmenFormatif: many(tableAsesmenFormatif),
	asesmenSumatif: many(tableAsesmenSumatif),
	asesmenSumatifTujuan: many(tableAsesmenSumatifTujuan),
	kelas: one(tableKelas, { fields: [tableMataPelajaran.kelasId], references: [tableKelas.id] }),
	pengampu: one(tablePegawai, {
		fields: [tableMataPelajaran.pengampuId],
		references: [tablePegawai.id]
	}),
	// many-to-many: mata pelajaran bisa diajar oleh multiple guru
	authUsers: many(tableAuthUserMataPelajaran),
	muridMataPelajaran: many(tableMuridMataPelajaran)
}));

export const tableTeknikPenilaianRelations = relations(tableTeknikPenilaian, ({ one, many }) => ({
	sekolah: one(tableSekolah, {
		fields: [tableTeknikPenilaian.sekolahId],
		references: [tableSekolah.id]
	}),
	tujuanPembelajaran: many(tableTujuanPembelajaran)
}));

export const tableTujuanPembelajaranRelations = relations(tableTujuanPembelajaran, ({ one }) => ({
	mataPelajaran: one(tableMataPelajaran, {
		fields: [tableTujuanPembelajaran.mataPelajaranId],
		references: [tableMataPelajaran.id]
	}),
	teknikPenilaian: one(tableTeknikPenilaian, {
		fields: [tableTujuanPembelajaran.teknikPenilaianId],
		references: [tableTeknikPenilaian.id]
	})
}));

export const tableAuthUserMataPelajaranRelations = relations(
	tableAuthUserMataPelajaran,
	({ one }) => ({
		authUser: one(tableAuthUser, {
			fields: [tableAuthUserMataPelajaran.authUserId],
			references: [tableAuthUser.id]
		}),
		mataPelajaran: one(tableMataPelajaran, {
			fields: [tableAuthUserMataPelajaran.mataPelajaranId],
			references: [tableMataPelajaran.id]
		})
	})
);

export const tableAuthUserKelasRelations = relations(tableAuthUserKelas, ({ one }) => ({
	authUser: one(tableAuthUser, {
		fields: [tableAuthUserKelas.authUserId],
		references: [tableAuthUser.id]
	}),
	kelas: one(tableKelas, {
		fields: [tableAuthUserKelas.kelasId],
		references: [tableKelas.id]
	})
}));

export const tableAsesmenFormatifRelations = relations(tableAsesmenFormatif, ({ one }) => ({
	murid: one(tableMurid, {
		fields: [tableAsesmenFormatif.muridId],
		references: [tableMurid.id]
	}),
	mataPelajaran: one(tableMataPelajaran, {
		fields: [tableAsesmenFormatif.mataPelajaranId],
		references: [tableMataPelajaran.id]
	}),
	tujuanPembelajaran: one(tableTujuanPembelajaran, {
		fields: [tableAsesmenFormatif.tujuanPembelajaranId],
		references: [tableTujuanPembelajaran.id]
	})
}));

export const tableAsesmenSumatifRelations = relations(tableAsesmenSumatif, ({ one }) => ({
	murid: one(tableMurid, {
		fields: [tableAsesmenSumatif.muridId],
		references: [tableMurid.id]
	}),
	mataPelajaran: one(tableMataPelajaran, {
		fields: [tableAsesmenSumatif.mataPelajaranId],
		references: [tableMataPelajaran.id]
	})
}));

export const tableAsesmenSumatifTujuanRelations = relations(
	tableAsesmenSumatifTujuan,
	({ one }) => ({
		murid: one(tableMurid, {
			fields: [tableAsesmenSumatifTujuan.muridId],
			references: [tableMurid.id]
		}),
		mataPelajaran: one(tableMataPelajaran, {
			fields: [tableAsesmenSumatifTujuan.mataPelajaranId],
			references: [tableMataPelajaran.id]
		}),
		tujuanPembelajaran: one(tableTujuanPembelajaran, {
			fields: [tableAsesmenSumatifTujuan.tujuanPembelajaranId],
			references: [tableTujuanPembelajaran.id]
		})
	})
);

export const tableEkstrakurikuler = sqliteTable(
	'ekstrakurikuler',
	{
		id: int().primaryKey({ autoIncrement: true }),
		nama: text().notNull(),
		kelasId: int()
			.references(() => tableKelas.id)
			.notNull(),
		// 1 = ekstrakurikuler berlaku untuk semua kelas (kelasId hanya menjadi acuan).
		semuaKelas: int().notNull().default(0),
		// 1 = peserta ekstrakurikuler telah dikonfigurasi lewat tabel anggota.
		pesertaConfigured: int().notNull().default(0),
		// Pembina eskul berakun (pembina eksternal maupun guru internal).
		pembinaUserId: int().references(() => tableAuthUser.id, { onDelete: 'set null' }),
		// Nama pembina eksternal manual (fallback bila pelatih tidak dibuatkan akun).
		pembinaNama: text(),
		...audit
	},
	(table) => [unique().on(table.kelasId, table.nama)]
);

export const tableMuridEkstrakurikuler = sqliteTable(
	'murid_ekstrakurikuler',
	{
		id: int().primaryKey({ autoIncrement: true }),
		muridId: int()
			.references(() => tableMurid.id, { onDelete: 'cascade' })
			.notNull(),
		ekstrakurikulerId: int()
			.references(() => tableEkstrakurikuler.id, { onDelete: 'cascade' })
			.notNull(),
		nilaiKosong: int().notNull().default(0),
		...audit
	},
	(table) => [
		unique().on(table.muridId, table.ekstrakurikulerId),
		index('murid_ekstrakurikuler_murid_idx').on(table.muridId),
		index('murid_ekstrakurikuler_ekstrak_idx').on(table.ekstrakurikulerId)
	]
);

export const tableNilaiEkstrakurikuler = sqliteTable(
	'nilai_ekstrakurikuler',
	{
		muridId: int()
			.notNull()
			.references(() => tableMurid.id, { onDelete: 'cascade' }),
		ekstrakurikulerId: int()
			.notNull()
			.references(() => tableEkstrakurikuler.id, { onDelete: 'cascade' }),
		kategori: text({ enum: ['sangat-baik', 'baik', 'cukup', 'perlu-bimbingan'] }).notNull(),
		deskripsi: text().notNull().default(''),
		...audit
	},
	(table) => [
		unique().on(table.muridId, table.ekstrakurikulerId),
		index('nilai_ekstrakurikuler_kegiatan_idx').on(table.ekstrakurikulerId)
	]
);

export const tableMuridMataPelajaran = sqliteTable(
	'murid_mata_pelajaran',
	{
		id: int().primaryKey({ autoIncrement: true }),
		muridId: int()
			.references(() => tableMurid.id, { onDelete: 'cascade' })
			.notNull(),
		mataPelajaranId: int()
			.references(() => tableMataPelajaran.id, { onDelete: 'cascade' })
			.notNull(),
		nilaiKosong: int().notNull().default(0),
		...audit
	},
	(table) => [
		unique().on(table.muridId, table.mataPelajaranId),
		index('murid_mata_pelajaran_murid_idx').on(table.muridId),
		index('murid_mata_pelajaran_mapel_idx').on(table.mataPelajaranId)
	]
);

export const tableEkstrakurikulerTujuan = sqliteTable('ekstrakurikuler_tujuan', {
	id: int().primaryKey({ autoIncrement: true }),
	ekstrakurikulerId: int()
		.references(() => tableEkstrakurikuler.id, { onDelete: 'cascade' })
		.notNull(),
	deskripsi: text().notNull(),
	...audit
});

export const tableAsesmenEkstrakurikuler = sqliteTable(
	'asesmen_ekstrakurikuler',
	{
		id: int().primaryKey({ autoIncrement: true }),
		muridId: int()
			.references(() => tableMurid.id, { onDelete: 'cascade' })
			.notNull(),
		ekstrakurikulerId: int()
			.references(() => tableEkstrakurikuler.id, { onDelete: 'cascade' })
			.notNull(),
		tujuanId: int()
			.references(() => tableEkstrakurikulerTujuan.id, { onDelete: 'cascade' })
			.notNull(),
		kategori: text({ enum: ['sangat-baik', 'baik', 'cukup', 'perlu-bimbingan'] }).notNull(),
		dinilaiPada: text(),
		...audit
	},
	(table) => [
		unique().on(table.muridId, table.ekstrakurikulerId, table.tujuanId),
		index('asesmen_ekstrakurikuler_murid_idx').on(table.muridId),
		index('asesmen_ekstrakurikuler_ekstrak_idx').on(table.ekstrakurikulerId),
		index('asesmen_ekstrakurikuler_tujuan_idx').on(table.tujuanId)
	]
);

export const tableKokurikuler = sqliteTable(
	'kokurikuler',
	{
		id: int().primaryKey({ autoIncrement: true }),
		kelasId: int()
			.references(() => tableKelas.id)
			.notNull(),
		kode: text().notNull(),
		dimensi: text({ mode: 'json' }).$type<string[]>().notNull(),
		tujuan: text().notNull(),
		pembinaUserId: int().references(() => tableAuthUser.id, { onDelete: 'set null' }),
		...audit
	},
	(table) => [uniqueIndex('kokurikuler_kelas_kode_unique').on(table.kelasId, table.kode)]
);

export const tableEkstrakurikulerRelations = relations(tableEkstrakurikuler, ({ one, many }) => ({
	kelas: one(tableKelas, {
		fields: [tableEkstrakurikuler.kelasId],
		references: [tableKelas.id]
	}),
	pembinaUser: one(tableAuthUser, {
		fields: [tableEkstrakurikuler.pembinaUserId],
		references: [tableAuthUser.id]
	}),
	tujuan: many(tableEkstrakurikulerTujuan),
	asesmen: many(tableAsesmenEkstrakurikuler),
	muridEkstrakurikuler: many(tableMuridEkstrakurikuler)
}));

export const tableMuridEkstrakurikulerRelations = relations(
	tableMuridEkstrakurikuler,
	({ one }) => ({
		murid: one(tableMurid, {
			fields: [tableMuridEkstrakurikuler.muridId],
			references: [tableMurid.id]
		}),
		ekstrakurikuler: one(tableEkstrakurikuler, {
			fields: [tableMuridEkstrakurikuler.ekstrakurikulerId],
			references: [tableEkstrakurikuler.id]
		})
	})
);

export const tableMuridMataPelajaranRelations = relations(tableMuridMataPelajaran, ({ one }) => ({
	murid: one(tableMurid, {
		fields: [tableMuridMataPelajaran.muridId],
		references: [tableMurid.id]
	}),
	mataPelajaran: one(tableMataPelajaran, {
		fields: [tableMuridMataPelajaran.mataPelajaranId],
		references: [tableMataPelajaran.id]
	})
}));

export const tableEkstrakurikulerTujuanRelations = relations(
	tableEkstrakurikulerTujuan,
	({ one, many }) => ({
		ekstrakurikuler: one(tableEkstrakurikuler, {
			fields: [tableEkstrakurikulerTujuan.ekstrakurikulerId],
			references: [tableEkstrakurikuler.id]
		}),
		asesmen: many(tableAsesmenEkstrakurikuler)
	})
);

export const tableAsesmenEkstrakurikulerRelations = relations(
	tableAsesmenEkstrakurikuler,
	({ one }) => ({
		murid: one(tableMurid, {
			fields: [tableAsesmenEkstrakurikuler.muridId],
			references: [tableMurid.id]
		}),
		ekstrakurikuler: one(tableEkstrakurikuler, {
			fields: [tableAsesmenEkstrakurikuler.ekstrakurikulerId],
			references: [tableEkstrakurikuler.id]
		}),
		tujuan: one(tableEkstrakurikulerTujuan, {
			fields: [tableAsesmenEkstrakurikuler.tujuanId],
			references: [tableEkstrakurikulerTujuan.id]
		})
	})
);

export const tableKokurikulerRelations = relations(tableKokurikuler, ({ one }) => ({
	kelas: one(tableKelas, {
		fields: [tableKokurikuler.kelasId],
		references: [tableKelas.id]
	}),
	pembinaUser: one(tableAuthUser, {
		fields: [tableKokurikuler.pembinaUserId],
		references: [tableAuthUser.id]
	})
}));

export const tableAsesmenKokurikuler = sqliteTable(
	'asesmen_kokurikuler',
	{
		id: int().primaryKey({ autoIncrement: true }),
		muridId: int()
			.references(() => tableMurid.id, { onDelete: 'cascade' })
			.notNull(),
		kokurikulerId: int()
			.references(() => tableKokurikuler.id, { onDelete: 'cascade' })
			.notNull(),
		dimensi: text().notNull(),
		kategori: text({ enum: ['sangat-baik', 'baik', 'cukup', 'perlu-bimbingan'] }).notNull(),
		dinilaiPada: text(),
		...audit
	},
	(table) => [
		unique().on(table.muridId, table.kokurikulerId, table.dimensi),
		index('asesmen_kokurikuler_murid_idx').on(table.muridId),
		index('asesmen_kokurikuler_kokurikuler_idx').on(table.kokurikulerId)
	]
);

export const tableAsesmenKokurikulerRelations = relations(tableAsesmenKokurikuler, ({ one }) => ({
	murid: one(tableMurid, {
		fields: [tableAsesmenKokurikuler.muridId],
		references: [tableMurid.id]
	}),
	kokurikuler: one(tableKokurikuler, {
		fields: [tableAsesmenKokurikuler.kokurikulerId],
		references: [tableKokurikuler.id]
	})
}));

export const tablePresensiSettings = sqliteTable(
	'presensi_settings',
	{
		id: int().primaryKey({ autoIncrement: true }),
		sekolahId: int()
			.references(() => tableSekolah.id, { onDelete: 'cascade' })
			.notNull(),
		tahunAjaranId: int()
			.references(() => tableTahunAjaran.id, { onDelete: 'cascade' })
			.notNull(),
		jamMasuk: text().notNull().default('07:30'),
		jamPulang: text().notNull().default('15:00'),
		hariSekolah: int().notNull().default(6),
		hariSekolahCustom: text(),
		tipePresensi: text({ enum: ['masuk_pulang', 'masuk_saja', 'awal_mapel', 'awal_akhir_mapel'] })
			.notNull()
			.default('masuk_saja'),
		liburNasional: text().notNull().default('[]'),
		liburSemester: text().notNull().default('[]'),
		jenisPresensi: text({ enum: ['wali_kelas_saja', 'tiap_mapel'] })
			.notNull()
			.default('wali_kelas_saja'),
		...audit
	},
	(table) => [unique().on(table.sekolahId, table.tahunAjaranId)]
);

export const tablePresensiSettingsRelations = relations(tablePresensiSettings, ({ one }) => ({
	sekolah: one(tableSekolah, {
		fields: [tablePresensiSettings.sekolahId],
		references: [tableSekolah.id]
	}),
	tahunAjaran: one(tableTahunAjaran, {
		fields: [tablePresensiSettings.tahunAjaranId],
		references: [tableTahunAjaran.id]
	})
}));

export const tableAbsensi = sqliteTable(
	'absensi',
	{
		id: int().primaryKey({ autoIncrement: true }),
		muridId: int()
			.references(() => tableMurid.id, { onDelete: 'cascade' })
			.notNull(),
		mataPelajaranId: int().references(() => tableMataPelajaran.id, { onDelete: 'set null' }),
		waktu: text().notNull(),
		...audit
	},
	(table) => [index('absensi_murid_waktu_idx').on(table.muridId, table.waktu)]
);

export const tableAbsensiRelations = relations(tableAbsensi, ({ one }) => ({
	murid: one(tableMurid, {
		fields: [tableAbsensi.muridId],
		references: [tableMurid.id]
	})
}));

export const tableKetidakhadiranHarian = sqliteTable(
	'ketidakhadiran_harian',
	{
		id: int().primaryKey({ autoIncrement: true }),
		muridId: int()
			.references(() => tableMurid.id, { onDelete: 'cascade' })
			.notNull(),
		tanggal: text().notNull(),
		mataPelajaranId: int().references(() => tableMataPelajaran.id, { onDelete: 'set null' }),
		keterangan: text(),
		keteranganPulang: text(),
		...audit
	},
	(table) => [
		uniqueIndex('ketidakhadiran_murid_tanggal_mapel_idx').on(
			table.muridId,
			table.tanggal,
			table.mataPelajaranId
		)
	]
);

export const tableKetidakhadiranHarianRelations = relations(
	tableKetidakhadiranHarian,
	({ one }) => ({
		murid: one(tableMurid, {
			fields: [tableKetidakhadiranHarian.muridId],
			references: [tableMurid.id]
		})
	})
);

export const tableKetidakhadiranRapor = sqliteTable(
	'ketidakhadiran_rapor',
	{
		id: int().primaryKey({ autoIncrement: true }),
		muridId: int()
			.references(() => tableMurid.id, { onDelete: 'cascade' })
			.notNull(),
		semesterId: int()
			.references(() => tableSemester.id, { onDelete: 'cascade' })
			.notNull(),
		sakit: int(),
		izin: int(),
		alfa: int(),
		...audit
	},
	(table) => [
		uniqueIndex('ketidakhadiran_rapor_murid_semester_idx').on(table.muridId, table.semesterId)
	]
);

export const tableKetidakhadiranRaporRelations = relations(tableKetidakhadiranRapor, ({ one }) => ({
	murid: one(tableMurid, {
		fields: [tableKetidakhadiranRapor.muridId],
		references: [tableMurid.id]
	}),
	semester: one(tableSemester, {
		fields: [tableKetidakhadiranRapor.semesterId],
		references: [tableSemester.id]
	})
}));

export const tableBellSettings = sqliteTable(
	'bell_settings',
	{
		id: int().primaryKey({ autoIncrement: true }),
		sekolahId: int()
			.notNull()
			.references(() => tableSekolah.id),
		jamPelajaranMenit: int().notNull().default(35),
		durasiIstirahat: int().notNull().default(30),
		durasiUpacara: int().notNull().default(70),
		jamMulai: text().notNull().default('07:00'),
		isActive: int().notNull().default(0),
		...audit
	},
	(table) => [uniqueIndex('bell_settings_sekolah_idx').on(table.sekolahId)]
);

export const tableKegiatanCustom = sqliteTable(
	'kegiatan_custom',
	{
		id: int().primaryKey({ autoIncrement: true }),
		sekolahId: int()
			.notNull()
			.references(() => tableSekolah.id),
		nama: text().notNull(),
		kode: text().notNull(),
		durasi: int(),
		soundFileName: text(),
		soundMimeType: text(),
		...audit
	},
	(table) => [uniqueIndex('kegiatan_custom_sekolah_kode_idx').on(table.sekolahId, table.kode)]
);

export const tableBellSounds = sqliteTable(
	'bell_sounds',
	{
		id: int().primaryKey({ autoIncrement: true }),
		sekolahId: int()
			.notNull()
			.references(() => tableSekolah.id),
		tipe: text().notNull(),
		fileName: text().notNull(),
		mimeType: text().notNull().default('audio/mpeg'),
		ttsMessage: text(),
		...audit
	},
	(table) => [uniqueIndex('bell_sounds_sekolah_tipe_idx').on(table.sekolahId, table.tipe)]
);

export const tableUserFavorites = sqliteTable(
	'user_favorites',
	{
		id: int().primaryKey({ autoIncrement: true }),
		userId: int()
			.references(() => tableAuthUser.id, { onDelete: 'cascade' })
			.notNull(),
		path: text().notNull(),
		title: text().notNull(),
		...audit
	},
	(table) => [
		unique().on(table.userId, table.path),
		index('user_favorites_user_idx').on(table.userId)
	]
);

export const tableUserFavoritesRelations = relations(tableUserFavorites, ({ one }) => ({
	user: one(tableAuthUser, {
		fields: [tableUserFavorites.userId],
		references: [tableAuthUser.id]
	})
}));

export const tableJurnalMengajar = sqliteTable(
	'jurnal_mengajar',
	{
		id: int().primaryKey({ autoIncrement: true }),
		authUserId: int()
			.references(() => tableAuthUser.id, { onDelete: 'cascade' })
			.notNull(),
		kelasId: int()
			.references(() => tableKelas.id, { onDelete: 'cascade' })
			.notNull(),
		mataPelajaranId: int()
			.references(() => tableMataPelajaran.id, { onDelete: 'cascade' })
			.notNull(),
		tanggal: text().notNull(),
		jamPelajaran: text().notNull(),
		lingkupMateri: text().notNull(),
		tujuanPembelajaranId: int().references(() => tableTujuanPembelajaran.id, {
			onDelete: 'set null'
		}),
		catatan: text(),
		...audit
	},
	(table) => [index('jurnal_mengajar_auth_user_idx').on(table.authUserId)]
);

export const tableJurnalMengajarRelations = relations(tableJurnalMengajar, ({ one }) => ({
	authUser: one(tableAuthUser, {
		fields: [tableJurnalMengajar.authUserId],
		references: [tableAuthUser.id]
	}),
	kelas: one(tableKelas, {
		fields: [tableJurnalMengajar.kelasId],
		references: [tableKelas.id]
	}),
	mataPelajaran: one(tableMataPelajaran, {
		fields: [tableJurnalMengajar.mataPelajaranId],
		references: [tableMataPelajaran.id]
	}),
	tujuanPembelajaran: one(tableTujuanPembelajaran, {
		fields: [tableJurnalMengajar.tujuanPembelajaranId],
		references: [tableTujuanPembelajaran.id]
	})
}));

export const tableJadwalPelajaran = sqliteTable(
	'jadwal_pelajaran',
	{
		id: int().primaryKey({ autoIncrement: true }),
		sekolahId: int()
			.notNull()
			.references(() => tableSekolah.id),
		hari: text().notNull(),
		jamKe: int().notNull(),
		kodeKegiatan: text().notNull(),
		kelasId: int()
			.notNull()
			.references(() => tableKelas.id),
		...audit
	},
	(table) => [
		uniqueIndex('jadwal_pelajaran_uniq_idx').on(
			table.sekolahId,
			table.hari,
			table.jamKe,
			table.kelasId
		)
	]
);

export const tableBukuTamu = sqliteTable(
	'buku_tamu',
	{
		id: int().primaryKey({ autoIncrement: true }),
		sekolahId: int()
			.references(() => tableSekolah.id, { onDelete: 'cascade' })
			.notNull(),
		tahunAjaranId: int().references(() => tableTahunAjaran.id, { onDelete: 'set null' }),
		semesterId: int().references(() => tableSemester.id, { onDelete: 'set null' }),
		nama: text().notNull(),
		asalInstansi: text().notNull(),
		nip: text(),
		keperluan: text().notNull(),
		pesanKesan: text(),
		tandaTangan: text(),
		...audit
	},
	(table) => [
		index('buku_tamu_sekolah_idx').on(table.sekolahId),
		index('buku_tamu_tanggal_idx').on(table.createdAt)
	]
);

export const tableBukuTamuSettings = sqliteTable(
	'buku_tamu_settings',
	{
		id: int().primaryKey({ autoIncrement: true }),
		sekolahId: int()
			.references(() => tableSekolah.id, { onDelete: 'cascade' })
			.notNull(),
		passkeyHash: text(),
		passkeySalt: text(),
		unlockToken: text(),
		...audit
	},
	(table) => [unique().on(table.sekolahId)]
);

export const tableBukuTamuUnlockSession = sqliteTable(
	'buku_tamu_unlock_session',
	{
		id: int().primaryKey({ autoIncrement: true }),
		sekolahId: int()
			.references(() => tableSekolah.id, { onDelete: 'cascade' })
			.notNull(),
		tokenHash: text().notNull(),
		expiresAt: text().notNull(),
		...audit
	},
	(table) => [
		uniqueIndex('buku_tamu_unlock_session_token_idx').on(table.tokenHash),
		index('buku_tamu_unlock_session_school_expiry_idx').on(table.sekolahId, table.expiresAt)
	]
);

// Global AI settings (single row, not per-sekolah). Admin/kepala_sekolah set the
// Gemini API key via /pengaturan; the key is read server-side only, never sent to the client.
export const tableAiSettings = sqliteTable('ai_settings', {
	id: int().primaryKey({ autoIncrement: true }),
	provider: text({ enum: ['gemini'] })
		.default('gemini')
		.notNull(),
	apiKey: text().notNull(),
	model: text().default('gemini-3.6-flash').notNull(),
	baseUrl: text(),
	...audit
});

export const tableSppd = sqliteTable(
	'sppd',
	{
		id: int().primaryKey({ autoIncrement: true }),
		sekolahId: int()
			.references(() => tableSekolah.id, { onDelete: 'cascade' })
			.notNull(),
		tahunAjaranId: int().references(() => tableTahunAjaran.id, { onDelete: 'set null' }),
		semesterId: int().references(() => tableSemester.id, { onDelete: 'set null' }),
		maksud: text().notNull(),
		nomorSuratTugas: text(),
		tanggalSuratTugas: text(),
		dasarSuratTugas: text(),
		alatAngkut: text(),
		tempatBerangkat: text(),
		tempatTujuan: text(),
		lamanya: text(),
		tanggalBerangkat: text().notNull(),
		tanggalKembali: text().notNull(),
		keteranganPengikut: text(),
		kodeRekening: text(),
		tingkatBiaya: text(),
		keteranganLain: text(),
		undanganFile: text(),
		...audit
	},
	(table) => [
		index('sppd_sekolah_idx').on(table.sekolahId),
		index('sppd_tanggal_berangkat_idx').on(table.tanggalBerangkat)
	]
);

export const tableSppdPegawai = sqliteTable(
	'sppd_pegawai',
	{
		id: int().primaryKey({ autoIncrement: true }),
		sppdId: int()
			.references(() => tableSppd.id, { onDelete: 'cascade' })
			.notNull(),
		authUserId: int().references(() => tableAuthUser.id, { onDelete: 'set null' }),
		nama: text().notNull(),
		urutan: int().notNull().default(0),
		...audit
	},
	(table) => [
		index('sppd_pegawai_sppd_idx').on(table.sppdId),
		index('sppd_pegawai_user_idx').on(table.authUserId)
	]
);

export const tableSppdPengikut = sqliteTable(
	'sppd_pengikut',
	{
		id: int().primaryKey({ autoIncrement: true }),
		sppdId: int()
			.references(() => tableSppd.id, { onDelete: 'cascade' })
			.notNull(),
		nama: text().notNull(),
		tempatLahir: text().notNull(),
		tanggalLahir: text().notNull(),
		...audit
	},
	(table) => [index('sppd_pengikut_sppd_idx').on(table.sppdId)]
);

export const tableSppdRelations = relations(tableSppd, ({ one, many }) => ({
	sekolah: one(tableSekolah, {
		fields: [tableSppd.sekolahId],
		references: [tableSekolah.id]
	}),
	tahunAjaran: one(tableTahunAjaran, {
		fields: [tableSppd.tahunAjaranId],
		references: [tableTahunAjaran.id]
	}),
	semester: one(tableSemester, {
		fields: [tableSppd.semesterId],
		references: [tableSemester.id]
	}),
	pegawai: many(tableSppdPegawai),
	pengikut: many(tableSppdPengikut)
}));

export const tableSppdPegawaiRelations = relations(tableSppdPegawai, ({ one }) => ({
	sppd: one(tableSppd, {
		fields: [tableSppdPegawai.sppdId],
		references: [tableSppd.id]
	}),
	authUser: one(tableAuthUser, {
		fields: [tableSppdPegawai.authUserId],
		references: [tableAuthUser.id]
	})
}));

export const tableSppdPengikutRelations = relations(tableSppdPengikut, ({ one }) => ({
	sppd: one(tableSppd, {
		fields: [tableSppdPengikut.sppdId],
		references: [tableSppd.id]
	})
}));

export const tableDinasLuarPermohonan = sqliteTable(
	'dinas_luar_permohonan',
	{
		id: int().primaryKey({ autoIncrement: true }),
		sekolahId: int()
			.references(() => tableSekolah.id, { onDelete: 'cascade' })
			.notNull(),
		authUserId: int()
			.references(() => tableAuthUser.id, { onDelete: 'cascade' })
			.notNull(),
		nama: text().notNull(),
		maksud: text().notNull(),
		undanganFile: text(),
		...audit
	},
	(table) => [
		index('dinas_luar_permohonan_sekolah_idx').on(table.sekolahId),
		index('dinas_luar_permohonan_auth_user_idx').on(table.authUserId)
	]
);

export const tableDinasLuarPermohonanRelations = relations(tableDinasLuarPermohonan, ({ one }) => ({
	sekolah: one(tableSekolah, {
		fields: [tableDinasLuarPermohonan.sekolahId],
		references: [tableSekolah.id]
	}),
	authUser: one(tableAuthUser, {
		fields: [tableDinasLuarPermohonan.authUserId],
		references: [tableAuthUser.id]
	})
}));

export const tableDinasLuarBukti = sqliteTable(
	'dinas_luar_bukti',
	{
		id: int().primaryKey({ autoIncrement: true }),
		sppdId: int()
			.references(() => tableSppd.id, { onDelete: 'cascade' })
			.notNull(),
		authUserId: int().references(() => tableAuthUser.id, { onDelete: 'set null' }),
		jenis: text({ enum: ['pdf', 'foto'] }).notNull(),
		namaFile: text().notNull(),
		...audit
	},
	(table) => [
		index('dinas_luar_bukti_sppd_idx').on(table.sppdId),
		index('dinas_luar_bukti_auth_user_idx').on(table.authUserId)
	]
);

export const tableDinasLuarBuktiRelations = relations(tableDinasLuarBukti, ({ one }) => ({
	sppd: one(tableSppd, {
		fields: [tableDinasLuarBukti.sppdId],
		references: [tableSppd.id]
	}),
	authUser: one(tableAuthUser, {
		fields: [tableDinasLuarBukti.authUserId],
		references: [tableAuthUser.id]
	})
}));

export const tableAppMeta = sqliteTable('app_meta', {
	key: text().primaryKey(),
	value: text().notNull(),
	...audit
});

// Kredensial WebService Dapodik desktop per sekolah (Bearer token, lihat docs/erapor.md §5.2).
export const tableDapodikSettings = sqliteTable(
	'dapodik_settings',
	{
		id: int().primaryKey({ autoIncrement: true }),
		sekolahId: int()
			.references(() => tableSekolah.id, { onDelete: 'cascade' })
			.notNull(),
		// Base URL WebService Dapodik, mis. http://192.168.8.114:5774/WebService
		url: text().notNull(),
		token: text().notNull(),
		npsn: text(),
		semesterIdDapodikTerakhir: text(),
		lastSyncAt: text(),
		...audit
	},
	(table) => [unique().on(table.sekolahId)]
);

export const tableDapodikSettingsRelations = relations(tableDapodikSettings, ({ one }) => ({
	sekolah: one(tableSekolah, {
		fields: [tableDapodikSettings.sekolahId],
		references: [tableSekolah.id]
	})
}));

/**
 * Referensi mata pelajaran nasional Dapodik (endpoint getMataPelajaran).
 * Primary key = ID referensi Dapodik (mis. 400200000 = "Guru Kelas SD/MI/SLB") sehingga
 * mapel lokal yang dipetakan ke ID ini bisa dirujuk saat posting nilai balik ke Dapodik.
 */
export const tableDapodikMataPelajaran = sqliteTable('dapodik_mata_pelajaran', {
	mataPelajaranId: int().primaryKey(),
	nama: text().notNull(),
	jurusanId: text(),
	pilihanSekolah: int({ mode: 'boolean' }).default(false).notNull(),
	pilihanBuku: int({ mode: 'boolean' }).default(false).notNull(),
	pilihanKepengawasan: int({ mode: 'boolean' }).default(false).notNull(),
	pilihanEvaluasi: int({ mode: 'boolean' }).default(false).notNull(),
	...audit
});

/**
 * Cermin pembelajaran Dapodik per rombel (nested pada getRombonganBelajar).
 * Tidak otomatis menjadi baris mata_pelajaran — dipakai sebagai daftar pilihan
 * nama mapel (sesuai rombel kelasnya) pada form "Tambah Mata Pelajaran".
 */
export const tableDapodikPembelajaran = sqliteTable(
	'dapodik_pembelajaran',
	{
		id: int().primaryKey({ autoIncrement: true }),
		kelasId: int()
			.references(() => tableKelas.id, { onDelete: 'cascade' })
			.notNull(),
		pembelajaranId: text().notNull(),
		// ID referensi dapodik_mata_pelajaran (bila ada).
		mataPelajaranId: text(),
		nama: text().notNull(),
		...audit
	},
	(table) => [unique().on(table.pembelajaranId)]
);

// Akun portal orang tua. Sumber kebenaran akun ada di e-Rapor; portal hanya
// menerima salinan hash password lewat publikasi. `forcePasswordSync` dipakai
// agar reset password dari e-Rapor menimpa password portal, sementara password
// yang sudah diganti orang tua di portal tidak ikut tertimpa saat publikasi
// berikutnya.
export const tablePortalOrangtua = sqliteTable(
	'portal_orangtua',
	{
		id: int().primaryKey({ autoIncrement: true }),
		sekolahId: int()
			.references(() => tableSekolah.id, { onDelete: 'cascade' })
			.notNull(),
		telepon: text().notNull(),
		nama: text().notNull(),
		passwordHash: text().notNull(),
		passwordSalt: text().notNull(),
		mustChangePassword: int({ mode: 'boolean' }).default(true).notNull(),
		isActive: int({ mode: 'boolean' }).default(true).notNull(),
		forcePasswordSync: int({ mode: 'boolean' }).default(true).notNull(),
		lastPublishedAt: text(),
		deletedAt: text(),
		...audit
	},
	(table) => [uniqueIndex('portal_orangtua_sekolah_telepon_idx').on(table.sekolahId, table.telepon)]
);

export const tablePortalOrangtuaMurid = sqliteTable(
	'portal_orangtua_murid',
	{
		orangtuaId: int()
			.references(() => tablePortalOrangtua.id, { onDelete: 'cascade' })
			.notNull(),
		muridId: int()
			.references(() => tableMurid.id, { onDelete: 'cascade' })
			.notNull(),
		hubungan: text({ enum: ['ayah', 'ibu', 'wali'] })
			.default('wali')
			.notNull()
	},
	(table) => [
		uniqueIndex('portal_orangtua_murid_pair_idx').on(table.orangtuaId, table.muridId),
		index('portal_orangtua_murid_murid_idx').on(table.muridId),
		index('portal_orangtua_murid_orangtua_idx').on(table.orangtuaId)
	]
);

export const tablePortalSesi = sqliteTable('portal_sesi', {
	id: text().primaryKey(),
	orangtuaId: int().notNull(),
	expiresAt: text().notNull(),
	createdAt: text().notNull(),
	userAgent: text()
});

/** The published PDF is immutable until a staff member explicitly replaces it. */
// Historical PDFs keep their original enrollment metadata after a roster change.
export const tableArsipRapor = sqliteTable(
	'arsip_rapor',
	{
		id: int().primaryKey({ autoIncrement: true }),
		sekolahId: int()
			.notNull()
			.references(() => tableSekolah.id, { onDelete: 'cascade' }),
		kelasId: int().notNull(),
		kelasNama: text(),
		semesterNama: text(),
		tahunNama: text(),
		muridId: int().notNull(),
		semesterId: int().notNull(),
		periode: text({ enum: ['ras', 'rts'] }).notNull(),
		muridNama: text().notNull(),
		nis: text(),
		nisn: text(),
		tanggalLahir: text(),
		blobUrl: text().notNull().unique(),
		namaFile: text().notNull(),
		ukuran: int().notNull(),
		sha256: text().notNull(),
		publishedBy: int(),
		publishedAt: text().notNull(),
		portal: int({ mode: 'boolean' }).notNull()
	},
	(t) => [index('arsip_rapor_siswa_idx').on(t.sekolahId, t.muridId, t.semesterId, t.periode)]
);

export const tableRiwayatNilai = sqliteTable(
	'riwayat_nilai',
	{
		id: int().primaryKey({ autoIncrement: true }),
		sekolahId: int()
			.notNull()
			.references(() => tableSekolah.id, { onDelete: 'cascade' }),
		kelasId: int().notNull(),
		semesterId: int().notNull(),
		mapelId: int()
			.notNull()
			.references(() => tableMataPelajaran.id, { onDelete: 'cascade' }),
		muridId: int()
			.notNull()
			.references(() => tableMurid.id, { onDelete: 'cascade' }),
		userId: int().notNull(),
		aktor: text().notNull(),
		kelompok: text().notNull(),
		sumber: text({ enum: ['manual', 'massal', 'excel', 'pulihkan'] }).notNull(),
		sebelum: text().notNull(),
		sesudah: text().notNull(),
		rincian: text().notNull(),
		createdAt: text().notNull()
	},
	(t) => [
		index('riwayat_nilai_mapel_idx').on(t.sekolahId, t.mapelId, t.id),
		index('riwayat_nilai_kelompok_idx').on(t.kelompok, t.mapelId)
	]
);

export const tablePortalRaporPdf = sqliteTable(
	'portal_rapor_pdf',
	{
		id: int().primaryKey({ autoIncrement: true }),
		sekolahId: int()
			.references(() => tableSekolah.id, { onDelete: 'cascade' })
			.notNull(),
		muridId: int()
			.references(() => tableMurid.id, { onDelete: 'cascade' })
			.notNull(),
		semesterId: int()
			.references(() => tableSemester.id, { onDelete: 'cascade' })
			.notNull(),
		periode: text({ enum: ['rts', 'ras'] }).notNull(),
		muridNama: text().notNull(),
		nis: text(),
		nisn: text(),
		tanggalLahir: text(),
		blobUrl: text().notNull(),
		namaFile: text().notNull(),
		ukuran: int().notNull(),
		sha256: text().notNull(),
		publishedBy: int().references(() => tableAuthUser.id, { onDelete: 'set null' }),
		publishedAt: text().notNull(),
		...audit
	},
	(table) => [
		uniqueIndex('portal_rapor_pdf_publikasi_idx').on(
			table.sekolahId,
			table.muridId,
			table.semesterId,
			table.periode
		)
	]
);

/**
 * Jejak audit: mencatat siapa mengubah apa dan kapan.
 * Dipakai untuk perubahan nilai (import massal maupun manual) agar nilai rapor
 * bisa ditelusuri.
 */
export const tableAuditLog = sqliteTable(
	'audit_log',
	{
		id: int().primaryKey({ autoIncrement: true }),
		sekolahId: int()
			.references(() => tableSekolah.id, { onDelete: 'cascade' })
			.notNull(),
		userId: int().references(() => tableAuthUser.id, { onDelete: 'set null' }),
		aktor: text(),
		aksi: text().notNull(),
		entitas: text().notNull(),
		entitasId: int(),
		ringkasan: text(),
		detail: text({ mode: 'json' }).$type<Record<string, unknown> | null>(),
		...audit
	},
	(table) => [
		index('audit_log_sekolah_idx').on(table.sekolahId),
		index('audit_log_aksi_idx').on(table.aksi),
		index('audit_log_created_idx').on(table.createdAt)
	]
);

/* ==================== PKL (Prakerin) ==================== */

export const tablePklPerusahaan = sqliteTable(
	'pkl_perusahaan',
	{
		id: int().primaryKey({ autoIncrement: true }),
		sekolahId: int()
			.references(() => tableSekolah.id, { onDelete: 'cascade' })
			.notNull(),
		nama: text().notNull(),
		alamat: text(),
		bidangUsaha: text(),
		pembimbing: text(),
		telepon: text(),
		...audit
	},
	(table) => [index('pkl_perusahaan_sekolah_idx').on(table.sekolahId)]
);

export const tablePklPerusahaanRelations = relations(tablePklPerusahaan, ({ one, many }) => ({
	sekolah: one(tableSekolah, {
		fields: [tablePklPerusahaan.sekolahId],
		references: [tableSekolah.id]
	}),
	pklKelompok: many(tablePklKelompok)
}));

export const tablePklKelompok = sqliteTable(
	'pkl_kelompok',
	{
		id: int().primaryKey({ autoIncrement: true }),
		sekolahId: int()
			.references(() => tableSekolah.id, { onDelete: 'cascade' })
			.notNull(),
		kelasId: int()
			.references(() => tableKelas.id, { onDelete: 'cascade' })
			.notNull(),
		perusahaanId: int().references(() => tablePklPerusahaan.id, { onDelete: 'set null' }),
		pembimbingPegawaiId: int().references(() => tablePegawai.id, { onDelete: 'set null' }),
		nama: text(),
		skPenugasan: text(),
		tanggalMulai: text(),
		tanggalSelesai: text(),
		lokasi: text(),
		catatan: text(),
		...audit
	},
	(table) => [index('pkl_kelompok_sekolah_idx').on(table.sekolahId)]
);

export const tablePklKelompokRelations = relations(tablePklKelompok, ({ one, many }) => ({
	sekolah: one(tableSekolah, {
		fields: [tablePklKelompok.sekolahId],
		references: [tableSekolah.id]
	}),
	kelas: one(tableKelas, { fields: [tablePklKelompok.kelasId], references: [tableKelas.id] }),
	perusahaan: one(tablePklPerusahaan, {
		fields: [tablePklKelompok.perusahaanId],
		references: [tablePklPerusahaan.id]
	}),
	pembimbing: one(tablePegawai, {
		fields: [tablePklKelompok.pembimbingPegawaiId],
		references: [tablePegawai.id]
	}),
	anggota: many(tablePklMurid)
}));

export const tablePklMurid = sqliteTable(
	'pkl_murid',
	{
		id: int().primaryKey({ autoIncrement: true }),
		sekolahId: int()
			.references(() => tableSekolah.id, { onDelete: 'cascade' })
			.notNull(),
		kelompokId: int()
			.references(() => tablePklKelompok.id, { onDelete: 'cascade' })
			.notNull(),
		muridId: int()
			.references(() => tableMurid.id, { onDelete: 'cascade' })
			.notNull(),
		catatan: text(),
		...audit
	},
	(table) => [
		unique().on(table.kelompokId, table.muridId),
		index('pkl_murid_murid_idx').on(table.muridId)
	]
);

export const tablePklMuridRelations = relations(tablePklMurid, ({ one }) => ({
	kelompok: one(tablePklKelompok, {
		fields: [tablePklMurid.kelompokId],
		references: [tablePklKelompok.id]
	}),
	murid: one(tableMurid, { fields: [tablePklMurid.muridId], references: [tableMurid.id] })
}));

export const tablePklTujuan = sqliteTable(
	'pkl_tujuan',
	{
		id: int().primaryKey({ autoIncrement: true }),
		sekolahId: int()
			.references(() => tableSekolah.id, { onDelete: 'cascade' })
			.notNull(),
		urutan: int().default(0),
		deskripsi: text().notNull(),
		...audit
	},
	(table) => [index('pkl_tujuan_sekolah_idx').on(table.sekolahId)]
);

export const tablePklTujuanRelations = relations(tablePklTujuan, ({ one }) => ({
	sekolah: one(tableSekolah, { fields: [tablePklTujuan.sekolahId], references: [tableSekolah.id] })
}));

export const tablePklNilai = sqliteTable(
	'pkl_nilai',
	{
		id: int().primaryKey({ autoIncrement: true }),
		sekolahId: int()
			.references(() => tableSekolah.id, { onDelete: 'cascade' })
			.notNull(),
		muridId: int()
			.references(() => tableMurid.id, { onDelete: 'cascade' })
			.notNull(),
		tujuanId: int()
			.references(() => tablePklTujuan.id, { onDelete: 'cascade' })
			.notNull(),
		nilais: text().notNull(),
		predikat: text(),
		catatan: text(),
		...audit
	},
	(table) => [
		unique().on(table.muridId, table.tujuanId),
		index('pkl_nilai_murid_idx').on(table.muridId)
	]
);

export const tablePklNilaiRelations = relations(tablePklNilai, ({ one }) => ({
	murid: one(tableMurid, { fields: [tablePklNilai.muridId], references: [tableMurid.id] }),
	tujuan: one(tablePklTujuan, { fields: [tablePklNilai.tujuanId], references: [tablePklTujuan.id] })
}));

/* ==================== Poin Siswa (Tata tertib) ==================== */

export const tablePoinPelanggaran = sqliteTable(
	'poin_pelanggaran',
	{
		id: int().primaryKey({ autoIncrement: true }),
		sekolahId: int()
			.references(() => tableSekolah.id, { onDelete: 'cascade' })
			.notNull(),
		nama: text().notNull(),
		poin: int().notNull().default(0),
		kategori: text(),
		...audit
	},
	(table) => [unique().on(table.sekolahId, table.nama)]
);

export const tablePoinPelanggaranRelations = relations(tablePoinPelanggaran, ({ one }) => ({
	sekolah: one(tableSekolah, {
		fields: [tablePoinPelanggaran.sekolahId],
		references: [tableSekolah.id]
	})
}));

export const tablePoinSiswa = sqliteTable(
	'poin_siswa',
	{
		id: int().primaryKey({ autoIncrement: true }),
		sekolahId: int()
			.references(() => tableSekolah.id, { onDelete: 'cascade' })
			.notNull(),
		muridId: int()
			.references(() => tableMurid.id, { onDelete: 'cascade' })
			.notNull(),
		pelanggaranId: int()
			.references(() => tablePoinPelanggaran.id, { onDelete: 'cascade' })
			.notNull(),
		tanggal: text().notNull(),
		pelaporPegawaiId: int().references(() => tablePegawai.id, { onDelete: 'set null' }),
		catatan: text(),
		...audit
	},
	(table) => [
		index('poin_siswa_murid_idx').on(table.muridId),
		index('poin_siswa_sekolah_idx').on(table.sekolahId)
	]
);

export const tablePoinSiswaRelations = relations(tablePoinSiswa, ({ one }) => ({
	sekolah: one(tableSekolah, { fields: [tablePoinSiswa.sekolahId], references: [tableSekolah.id] }),
	murid: one(tableMurid, { fields: [tablePoinSiswa.muridId], references: [tableMurid.id] }),
	pelanggaran: one(tablePoinPelanggaran, {
		fields: [tablePoinSiswa.pelanggaranId],
		references: [tablePoinPelanggaran.id]
	}),
	pelapor: one(tablePegawai, {
		fields: [tablePoinSiswa.pelaporPegawaiId],
		references: [tablePegawai.id]
	})
}));

/* ==================== P5 BK (Projek Profil Pancasila) ==================== */

/** Daftar tema resmi P5 — nilai acuan, opsional dipakai UI. */
export const P5_TEMA = [
	'Gaya Hidup Berkelanjutan',
	'Kearifan Lokal',
	'Bhinneka Tunggal Ika',
	'Bangunlah Jiwa dan Raganya',
	'Suara Demokrasi',
	'Berekayasa dan Berteknologi untuk Membangun NKRI',
	'Kewirausahaan'
] as const;

export const tableP5Projek = sqliteTable(
	'p5_projek',
	{
		id: int().primaryKey({ autoIncrement: true }),
		sekolahId: int()
			.references(() => tableSekolah.id, { onDelete: 'cascade' })
			.notNull(),
		kelasId: int()
			.references(() => tableKelas.id, { onDelete: 'cascade' })
			.notNull(),
		tema: text().notNull(),
		judul: text().notNull(),
		pembinaPegawaiId: int().references(() => tablePegawai.id, { onDelete: 'set null' }),
		tahunTahunAjaranId: int().references(() => tableTahunAjaran.id, { onDelete: 'cascade' }),
		catatan: text(),
		...audit
	},
	(table) => [index('p5_projek_sekolah_idx').on(table.sekolahId)]
);

export const tableP5ProjekRelations = relations(tableP5Projek, ({ one, many }) => ({
	sekolah: one(tableSekolah, { fields: [tableP5Projek.sekolahId], references: [tableSekolah.id] }),
	kelas: one(tableKelas, { fields: [tableP5Projek.kelasId], references: [tableKelas.id] }),
	pembina: one(tablePegawai, {
		fields: [tableP5Projek.pembinaPegawaiId],
		references: [tablePegawai.id]
	}),
	tahunAjaran: one(tableTahunAjaran, {
		fields: [tableP5Projek.tahunTahunAjaranId],
		references: [tableTahunAjaran.id]
	}),
	anggota: many(tableP5Anggota),
	nilais: many(tableP5Nilai)
}));

export const tableP5Anggota = sqliteTable(
	'p5_anggota',
	{
		id: int().primaryKey({ autoIncrement: true }),
		sekolahId: int()
			.references(() => tableSekolah.id, { onDelete: 'cascade' })
			.notNull(),
		projekId: int()
			.references(() => tableP5Projek.id, { onDelete: 'cascade' })
			.notNull(),
		muridId: int()
			.references(() => tableMurid.id, { onDelete: 'cascade' })
			.notNull(),
		...audit
	},
	(table) => [
		unique().on(table.projekId, table.muridId),
		index('p5_anggota_murid_idx').on(table.muridId)
	]
);

export const tableP5AnggotaRelations = relations(tableP5Anggota, ({ one }) => ({
	projek: one(tableP5Projek, {
		fields: [tableP5Anggota.projekId],
		references: [tableP5Projek.id]
	}),
	murid: one(tableMurid, { fields: [tableP5Anggota.muridId], references: [tableMurid.id] })
}));

export const tableP5Nilai = sqliteTable(
	'p5_nilai',
	{
		id: int().primaryKey({ autoIncrement: true }),
		sekolahId: int()
			.references(() => tableSekolah.id, { onDelete: 'cascade' })
			.notNull(),
		projekId: int()
			.references(() => tableP5Projek.id, { onDelete: 'cascade' })
			.notNull(),
		muridId: int()
			.references(() => tableMurid.id, { onDelete: 'cascade' })
			.notNull(),
		dimensi: text().notNull(),
		rating: text({ enum: ['BB', 'MB', 'BSH', 'BSB'] }).notNull(),
		catatan: text(),
		...audit
	},
	(table) => [
		unique().on(table.projekId, table.muridId, table.dimensi),
		index('p5_nilai_murid_idx').on(table.muridId)
	]
);

export const tableP5NilaiRelations = relations(tableP5Nilai, ({ one }) => ({
	projek: one(tableP5Projek, { fields: [tableP5Nilai.projekId], references: [tableP5Projek.id] }),
	murid: one(tableMurid, { fields: [tableP5Nilai.muridId], references: [tableMurid.id] })
}));

/* ==================== Presensi per kelas (hari efektif & jam tiap kelas) ==================== */

export const tableKelasPresensi = sqliteTable(
	'kelas_presensi',
	{
		id: int().primaryKey({ autoIncrement: true }),
		sekolahId: int()
			.references(() => tableSekolah.id, { onDelete: 'cascade' })
			.notNull(),
		kelasId: int()
			.references(() => tableKelas.id, { onDelete: 'cascade' })
			.notNull(),
		/** Senin–Minggu, '1' masuk '0' tidak, contoh '1,1,1,1,1,1,0'. */
		hariAktif: text().notNull().default('1,1,1,1,1,1,0'),
		jamMasuk: text(),
		jamPulang: text(),
		...audit
	},
	(table) => [unique().on(table.kelasId)]
);

export const tableKelasPresensiRelations = relations(tableKelasPresensi, ({ one }) => ({
	sekolah: one(tableSekolah, {
		fields: [tableKelasPresensi.sekolahId],
		references: [tableSekolah.id]
	}),
	kelas: one(tableKelas, { fields: [tableKelasPresensi.kelasId], references: [tableKelas.id] })
}));

/**
 * Rekap nilai per murid per semester — hasil hitungan yang disimpan, bukan
 * dihitung ulang setiap halaman rekap/cetak dibuka.
 *
 * Sebelumnya halaman rekap menyapu seluruh `asesmen_sumatif` satu kelas (plus
 * riwayat semester lain) untuk menghitung rata-rata dan peringkat setiap kali
 * dibuka; dengan Cloudflare D1 yang menagih baris ter-scan, itu jadi pemakan
 * jatah utama. Tabel ini membuat pembacaan rekap jatuh ke satu baris per siswa.
 *
 * Baris ditulis ulang saat nilai/absensi berubah (`refreshRekapMurid`), dan
 * ditandai `stale` bila ada perubahan yang belum sempat dihitung.
 */
export const tableRekapMurid = sqliteTable(
	'rekap_murid',
	{
		id: int().primaryKey({ autoIncrement: true }),
		sekolahId: int()
			.references(() => tableSekolah.id, { onDelete: 'cascade' })
			.notNull(),
		muridId: int()
			.references(() => tableMurid.id, { onDelete: 'cascade' })
			.notNull(),
		kelasId: int()
			.references(() => tableKelas.id, { onDelete: 'cascade' })
			.notNull(),
		semesterId: int()
			.references(() => tableSemester.id, { onDelete: 'cascade' })
			.notNull(),
		/** Jumlah mapel yang punya nilai untuk murid ini. */
		mapelDinilai: int().notNull().default(0),
		/** Jumlah mapel relevan (setelah varian agama/PKS dipilih). */
		mapelRelevan: int().notNull().default(0),
		/** Rata-rata nilai akhir mapel relevan. */
		nilaiRataRata: real(),
		/** Peringkat dalam kelas; 0 = belum dihitung. */
		peringkat: int().notNull().default(0),
		/** Kehadiran rekap (dari isian manual atau agregat harian). */
		sakit: int().notNull().default(0),
		izin: int().notNull().default(0),
		alfa: int().notNull().default(0),
		hadir: int().notNull().default(0),
		punyaPresensi: int({ mode: 'boolean' }).notNull().default(false),
		/** Pertemuan/hari belajar pada rentang rapor (penyebut persentase). */
		totalHariBelajar: int().notNull().default(0),
		/** 1 bila nilai berubah setelah baris ini ditulis dan belum dihitung ulang. */
		stale: int({ mode: 'boolean' }).notNull().default(false),
		dihitungPada: text(),
		...audit
	},
	(table) => [
		uniqueIndex('rekap_murid_murid_semester_idx').on(table.muridId, table.semesterId),
		index('rekap_murid_kelas_semester_idx').on(table.kelasId, table.semesterId),
		index('rekap_murid_sekolah_idx').on(table.sekolahId)
	]
);

export const tableRekapMuridRelations = relations(tableRekapMurid, ({ one }) => ({
	sekolah: one(tableSekolah, {
		fields: [tableRekapMurid.sekolahId],
		references: [tableSekolah.id]
	}),
	murid: one(tableMurid, { fields: [tableRekapMurid.muridId], references: [tableMurid.id] }),
	kelas: one(tableKelas, { fields: [tableRekapMurid.kelasId], references: [tableKelas.id] }),
	semester: one(tableSemester, {
		fields: [tableRekapMurid.semesterId],
		references: [tableSemester.id]
	})
}));

/**
 * Ringkasan per kelas per semester — agregat dari `rekap_murid`.
 * Dipakai dashboard dan halaman "Semua Kelas" supaya tidak perlu menyapu
 * tabel nilai sama sekali.
 */
export const tableRekapKelas = sqliteTable(
	'rekap_kelas',
	{
		id: int().primaryKey({ autoIncrement: true }),
		sekolahId: int()
			.references(() => tableSekolah.id, { onDelete: 'cascade' })
			.notNull(),
		kelasId: int()
			.references(() => tableKelas.id, { onDelete: 'cascade' })
			.notNull(),
		semesterId: int()
			.references(() => tableSemester.id, { onDelete: 'cascade' })
			.notNull(),
		jumlahMurid: int().notNull().default(0),
		jumlahLakiLaki: int().notNull().default(0),
		jumlahPerempuan: int().notNull().default(0),
		jumlahMapel: int().notNull().default(0),
		jumlahGuru: int().notNull().default(0),
		/** Sel nilai terisi vs sel yang diharapkan (murid × baris mapel). */
		nilaiTerisi: int().notNull().default(0),
		nilaiDiharapkan: int().notNull().default(0),
		jumlahNilai: real().notNull().default(0),
		adaNilai: int().notNull().default(0),
		sakit: int().notNull().default(0),
		izin: int().notNull().default(0),
		alfa: int().notNull().default(0),
		muridDenganPresensi: int().notNull().default(0),
		stale: int({ mode: 'boolean' }).notNull().default(false),
		dihitungPada: text(),
		...audit
	},
	(table) => [
		uniqueIndex('rekap_kelas_kelas_semester_idx').on(table.kelasId, table.semesterId),
		index('rekap_kelas_sekolah_semester_idx').on(table.sekolahId, table.semesterId)
	]
);

export const tableRekapKelasRelations = relations(tableRekapKelas, ({ one }) => ({
	sekolah: one(tableSekolah, {
		fields: [tableRekapKelas.sekolahId],
		references: [tableSekolah.id]
	}),
	kelas: one(tableKelas, { fields: [tableRekapKelas.kelasId], references: [tableKelas.id] }),
	semester: one(tableSemester, {
		fields: [tableRekapKelas.semesterId],
		references: [tableSemester.id]
	})
}));

/* ==================== Program Unggulan (Rapor Terpisah) ==================== */

export const tableProgramUnggulan = sqliteTable(
	'program_unggulan',
	{
		id: int().primaryKey({ autoIncrement: true }),
		sekolahId: int()
			.references(() => tableSekolah.id, { onDelete: 'cascade' })
			.notNull(),
		semesterId: int()
			.references(() => tableSemester.id, { onDelete: 'cascade' })
			.notNull(),
		nama: text().notNull(),
		judul: text().notNull(),
		standarKompetensi: text().notNull(),
		labelKolomMateri: text().notNull().default('Materi Pokok'),
		namaYayasan: text(),
		telepon: text(),
		guruPegawaiId: int().references(() => tablePegawai.id, { onDelete: 'set null' }),
		guruUserId: int().references(() => tableAuthUser.id, { onDelete: 'set null' }),
		labelJabatanGuru: text(),
		batasA: int().notNull().default(85),
		batasB: int().notNull().default(75),
		...audit
	},
	(table) => [index('program_unggulan_sekolah_semester_idx').on(table.sekolahId, table.semesterId)]
);

export const tableProgramUnggulanRelations = relations(tableProgramUnggulan, ({ one, many }) => ({
	sekolah: one(tableSekolah, {
		fields: [tableProgramUnggulan.sekolahId],
		references: [tableSekolah.id]
	}),
	semester: one(tableSemester, {
		fields: [tableProgramUnggulan.semesterId],
		references: [tableSemester.id]
	}),
	guru: one(tablePegawai, {
		fields: [tableProgramUnggulan.guruPegawaiId],
		references: [tablePegawai.id]
	}),
	guruUser: one(tableAuthUser, {
		fields: [tableProgramUnggulan.guruUserId],
		references: [tableAuthUser.id]
	}),
	materi: many(tableProgramUnggulanMateri),
	peserta: many(tableProgramUnggulanPeserta),
	nilais: many(tableProgramUnggulanNilai)
}));

export const tableProgramUnggulanMateri = sqliteTable(
	'program_unggulan_materi',
	{
		id: int().primaryKey({ autoIncrement: true }),
		programId: int()
			.references(() => tableProgramUnggulan.id, { onDelete: 'cascade' })
			.notNull(),
		urutan: int().notNull().default(1),
		judul: text().notNull(),
		subMateri: text().notNull().default(''),
		...audit
	},
	(table) => [index('program_unggulan_materi_program_idx').on(table.programId)]
);

export const tableProgramUnggulanMateriRelations = relations(
	tableProgramUnggulanMateri,
	({ one, many }) => ({
		program: one(tableProgramUnggulan, {
			fields: [tableProgramUnggulanMateri.programId],
			references: [tableProgramUnggulan.id]
		}),
		nilais: many(tableProgramUnggulanNilai)
	})
);

export const tableProgramUnggulanPeserta = sqliteTable(
	'program_unggulan_peserta',
	{
		id: int().primaryKey({ autoIncrement: true }),
		sekolahId: int()
			.references(() => tableSekolah.id, { onDelete: 'cascade' })
			.notNull(),
		programId: int()
			.references(() => tableProgramUnggulan.id, { onDelete: 'cascade' })
			.notNull(),
		muridId: int()
			.references(() => tableMurid.id, { onDelete: 'cascade' })
			.notNull(),
		deskripsi: text(),
		...audit
	},
	(table) => [
		unique().on(table.programId, table.muridId),
		index('program_unggulan_peserta_murid_idx').on(table.muridId)
	]
);

export const tableProgramUnggulanPesertaRelations = relations(
	tableProgramUnggulanPeserta,
	({ one }) => ({
		program: one(tableProgramUnggulan, {
			fields: [tableProgramUnggulanPeserta.programId],
			references: [tableProgramUnggulan.id]
		}),
		murid: one(tableMurid, {
			fields: [tableProgramUnggulanPeserta.muridId],
			references: [tableMurid.id]
		})
	})
);

export const tableProgramUnggulanNilai = sqliteTable(
	'program_unggulan_nilai',
	{
		id: int().primaryKey({ autoIncrement: true }),
		sekolahId: int()
			.references(() => tableSekolah.id, { onDelete: 'cascade' })
			.notNull(),
		programId: int()
			.references(() => tableProgramUnggulan.id, { onDelete: 'cascade' })
			.notNull(),
		muridId: int()
			.references(() => tableMurid.id, { onDelete: 'cascade' })
			.notNull(),
		materiId: int()
			.references(() => tableProgramUnggulanMateri.id, { onDelete: 'cascade' })
			.notNull(),
		nilai: real().notNull(),
		...audit
	},
	(table) => [
		unique().on(table.programId, table.muridId, table.materiId),
		index('program_unggulan_nilai_murid_idx').on(table.muridId)
	]
);

export const tableProgramUnggulanNilaiRelations = relations(
	tableProgramUnggulanNilai,
	({ one }) => ({
		program: one(tableProgramUnggulan, {
			fields: [tableProgramUnggulanNilai.programId],
			references: [tableProgramUnggulan.id]
		}),
		murid: one(tableMurid, {
			fields: [tableProgramUnggulanNilai.muridId],
			references: [tableMurid.id]
		}),
		materi: one(tableProgramUnggulanMateri, {
			fields: [tableProgramUnggulanNilai.materiId],
			references: [tableProgramUnggulanMateri.id]
		})
	})
);
