import { ensureSchema } from './ensure-helper';

export async function ensurePortalRaporSchema() {
	await ensureSchema('portal_rapor_pdf', [
		`CREATE TABLE IF NOT EXISTS portal_sesi (
			id TEXT PRIMARY KEY, orangtua_id INTEGER NOT NULL,
			expires_at TEXT NOT NULL, created_at TEXT NOT NULL, user_agent TEXT
		)`,
		`CREATE TABLE IF NOT EXISTS portal_rapor_pdf (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			sekolah_id INTEGER NOT NULL REFERENCES sekolah(id) ON DELETE CASCADE,
			murid_id INTEGER NOT NULL REFERENCES murid(id) ON DELETE CASCADE,
			semester_id INTEGER NOT NULL REFERENCES semester(id) ON DELETE CASCADE,
			periode TEXT NOT NULL,
			murid_nama TEXT NOT NULL, nis TEXT, nisn TEXT, tanggal_lahir TEXT,
			blob_url TEXT NOT NULL, nama_file TEXT NOT NULL,
			ukuran INTEGER NOT NULL, sha256 TEXT NOT NULL,
			published_by INTEGER REFERENCES auth_user(id) ON DELETE SET NULL,
			published_at TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT
		)`,
		`CREATE UNIQUE INDEX IF NOT EXISTS portal_rapor_pdf_publikasi_idx
			ON portal_rapor_pdf (sekolah_id, murid_id, semester_id, periode)`
	]);
}
