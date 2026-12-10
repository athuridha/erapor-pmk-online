import { ensureSchema } from './ensure-helper';

/**
 * Index komposit untuk pola filter nyata aplikasi.
 *
 * Cloudflare D1 menagih baris yang di-scan. Index satu kolom tidak menolong
 * filter tiga kolom (`kelas_id` + `semester_id`, atau `murid_id` + rentang
 * `waktu`), karena SQLite tetap harus menelusuri sisanya.
 *
 * Tambahan ini hanya index (tidak mengubah data), jadi aman dijalankan di
 * database yang sudah berisi.
 */
export async function ensurePerformaIndexSchema() {
	await ensureSchema('performa_index', [
		// Nilai per murid per mapel dibaca dengan filter dua kolom sekaligus.
		`CREATE INDEX IF NOT EXISTS "asesmen_sumatif_murid_mapel_idx" ON "asesmen_sumatif" ("murid_id", "mata_pelajaran_id")`,
		// Absensi dihitung per murid pada rentang tanggal tertentu.
		`CREATE INDEX IF NOT EXISTS "absensi_murid_mapel_waktu_idx" ON "absensi" ("murid_id", "mata_pelajaran_id", "waktu")`,
		// Kehadiran harian dibaca per murid + tanggal, sering lintas rentang.
		`CREATE INDEX IF NOT EXISTS "ketidakhadiran_murid_tanggal_idx" ON "ketidakhadiran_harian" ("murid_id", "tanggal")`,
		// Daftar murid satu kelas adalah filter terpanas (setiap halaman kelas).
		`CREATE INDEX IF NOT EXISTS "murid_kelas_status_idx" ON "murid" ("kelas_id", "status", "belum_ada_kelas")`,
		`CREATE INDEX IF NOT EXISTS "murid_sekolah_kelas_idx" ON "murid" ("sekolah_id", "kelas_id")`,
		// Daftar mapel per kelas + kategori (kokurikuler dipisah di memori).
		`CREATE INDEX IF NOT EXISTS "mata_pelajaran_kelas_kategori_idx" ON "mata_pelajaran" ("kelas_id", "kategori")`,
		// Kelas per sekolah + semester (dashboard, pemilih kelas, rekap).
		`CREATE INDEX IF NOT EXISTS "kelas_sekolah_semester_idx" ON "kelas" ("sekolah_id", "semester_id")`,
		// Asesmen formatif & ekstrakurikuler: pola (murid, mapel) dan (murid, ekskul).
		`CREATE INDEX IF NOT EXISTS "asesmen_formatif_murid_mapel_idx" ON "asesmen_formatif" ("murid_id", "mata_pelajaran_id")`,
		`CREATE INDEX IF NOT EXISTS "asesmen_ekstrakurikuler_murid_ekskul_idx" ON "asesmen_ekstrakurikuler" ("murid_id", "ekstrakurikuler_id")`,
		`CREATE INDEX IF NOT EXISTS "asesmen_kokurikuler_murid_kokur_idx" ON "asesmen_kokurikuler" ("murid_id", "kokurikuler_id")`,
		// Jurnal & jadwal dibaca per kelas + tanggal/hari.
		`CREATE INDEX IF NOT EXISTS "jadwal_pelajaran_kelas_hari_idx" ON "jadwal_pelajaran" ("kelas_id", "hari")`,
		`CREATE INDEX IF NOT EXISTS "jurnal_mengajar_kelas_tanggal_idx" ON "jurnal_mengajar" ("kelas_id", "tanggal")`,
		// Penugasan guru dibaca per mapel (daftar guru satu kelas).
		`CREATE INDEX IF NOT EXISTS "auth_user_mapel_mapel_user_idx" ON "auth_user_mata_pelajaran" ("mata_pelajaran_id", "auth_user_id")`
	]);
}
