import { ensureSchema } from './ensure-helper';

export async function ensureRaporHistory() {
	await ensureSchema('rapor_history', [
		`CREATE TABLE IF NOT EXISTS riwayat_nilai (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			sekolah_id INTEGER NOT NULL REFERENCES sekolah(id) ON DELETE CASCADE,
			kelas_id INTEGER NOT NULL, semester_id INTEGER NOT NULL,
			mapel_id INTEGER NOT NULL REFERENCES mata_pelajaran(id) ON DELETE CASCADE,
			murid_id INTEGER NOT NULL REFERENCES murid(id) ON DELETE CASCADE,
			user_id INTEGER NOT NULL, aktor TEXT NOT NULL, kelompok TEXT NOT NULL,
			sumber TEXT NOT NULL, sebelum TEXT NOT NULL, sesudah TEXT NOT NULL, rincian TEXT NOT NULL, created_at TEXT NOT NULL
		)`,
		'CREATE INDEX IF NOT EXISTS riwayat_nilai_mapel_idx ON riwayat_nilai(sekolah_id,mapel_id,id)',
		'CREATE INDEX IF NOT EXISTS riwayat_nilai_kelompok_idx ON riwayat_nilai(kelompok,mapel_id)',
		`CREATE TABLE IF NOT EXISTS arsip_rapor (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			sekolah_id INTEGER NOT NULL REFERENCES sekolah(id) ON DELETE CASCADE,
			kelas_id INTEGER NOT NULL, murid_id INTEGER NOT NULL, semester_id INTEGER NOT NULL,
			kelas_nama TEXT, semester_nama TEXT, tahun_nama TEXT,
			periode TEXT NOT NULL, murid_nama TEXT NOT NULL, nis TEXT, nisn TEXT, tanggal_lahir TEXT,
			blob_url TEXT NOT NULL UNIQUE, nama_file TEXT NOT NULL, ukuran INTEGER NOT NULL,
			sha256 TEXT NOT NULL, published_by INTEGER, published_at TEXT NOT NULL, portal INTEGER NOT NULL
		)`,
		'CREATE INDEX IF NOT EXISTS arsip_rapor_siswa_idx ON arsip_rapor(sekolah_id,murid_id,semester_id,periode)',
		`INSERT OR IGNORE INTO arsip_rapor (sekolah_id,kelas_id,murid_id,semester_id,periode,murid_nama,
			kelas_nama,semester_nama,tahun_nama,nis,nisn,tanggal_lahir,blob_url,nama_file,ukuran,sha256,published_by,published_at,portal)
		SELECT p.sekolah_id,m.kelas_id,p.murid_id,p.semester_id,p.periode,p.murid_nama,
			k.nama,s.nama,t.nama,p.nis,p.nisn,p.tanggal_lahir,p.blob_url,p.nama_file,p.ukuran,p.sha256,p.published_by,p.published_at,1
		FROM portal_rapor_pdf p JOIN murid m ON m.id=p.murid_id AND m.sekolah_id=p.sekolah_id
		LEFT JOIN kelas k ON k.id=m.kelas_id AND k.sekolah_id=p.sekolah_id
		LEFT JOIN semester s ON s.id=p.semester_id LEFT JOIN tahun_ajaran t ON t.id=s.tahun_ajaran_id AND t.sekolah_id=p.sekolah_id`
	]);
}
