import { ensureSchema } from './ensure-helper';

/**
 * Tabel rekap tersimpan (`rekap_murid`, `rekap_kelas`).
 *
 * Dibuat otomatis saat start. Keduanya hanya cache hasil hitungan: bila
 * isinya hilang atau basi, `refreshRekapKelas` bisa membangunnya ulang dari
 * tabel sumber (nilai, absensi). Tidak ada data otoritatif di sini.
 */
export async function ensureRekapSchema() {
	await ensureSchema('rekap_murid', [
		`CREATE TABLE IF NOT EXISTS "rekap_murid" (
			"id" integer PRIMARY KEY AUTOINCREMENT NOT NULL,
			"sekolah_id" integer NOT NULL,
			"murid_id" integer NOT NULL,
			"kelas_id" integer NOT NULL,
			"semester_id" integer NOT NULL,
			"mapel_dinilai" integer DEFAULT 0 NOT NULL,
			"mapel_relevan" integer DEFAULT 0 NOT NULL,
			"nilai_rata_rata" real,
			"peringkat" integer DEFAULT 0 NOT NULL,
			"sakit" integer DEFAULT 0 NOT NULL,
			"izin" integer DEFAULT 0 NOT NULL,
			"alfa" integer DEFAULT 0 NOT NULL,
			"hadir" integer DEFAULT 0 NOT NULL,
			"punya_presensi" integer DEFAULT 0 NOT NULL,
			"total_hari_belajar" integer DEFAULT 0 NOT NULL,
			"stale" integer DEFAULT 0 NOT NULL,
			"dihitung_pada" text,
			"created_at" text NOT NULL,
			"updated_at" text,
			CONSTRAINT "rekap_murid_sekolah_id_sekolah_id_fk" FOREIGN KEY ("sekolah_id") REFERENCES "sekolah" ("id") ON UPDATE NO ACTION ON DELETE CASCADE,
			CONSTRAINT "rekap_murid_murid_id_murid_id_fk" FOREIGN KEY ("murid_id") REFERENCES "murid" ("id") ON UPDATE NO ACTION ON DELETE CASCADE,
			CONSTRAINT "rekap_murid_kelas_id_kelas_id_fk" FOREIGN KEY ("kelas_id") REFERENCES "kelas" ("id") ON UPDATE NO ACTION ON DELETE CASCADE,
			CONSTRAINT "rekap_murid_semester_id_semester_id_fk" FOREIGN KEY ("semester_id") REFERENCES "semester" ("id") ON UPDATE NO ACTION ON DELETE CASCADE
		)`,
		`CREATE UNIQUE INDEX IF NOT EXISTS "rekap_murid_murid_semester_idx" ON "rekap_murid" ("murid_id", "semester_id")`,
		`CREATE INDEX IF NOT EXISTS "rekap_murid_kelas_semester_idx" ON "rekap_murid" ("kelas_id", "semester_id")`,
		`CREATE INDEX IF NOT EXISTS "rekap_murid_sekolah_idx" ON "rekap_murid" ("sekolah_id")`
	]);

	await ensureSchema('rekap_kelas', [
		`CREATE TABLE IF NOT EXISTS "rekap_kelas" (
			"id" integer PRIMARY KEY AUTOINCREMENT NOT NULL,
			"sekolah_id" integer NOT NULL,
			"kelas_id" integer NOT NULL,
			"semester_id" integer NOT NULL,
			"jumlah_murid" integer DEFAULT 0 NOT NULL,
			"jumlah_laki_laki" integer DEFAULT 0 NOT NULL,
			"jumlah_perempuan" integer DEFAULT 0 NOT NULL,
			"jumlah_mapel" integer DEFAULT 0 NOT NULL,
			"jumlah_guru" integer DEFAULT 0 NOT NULL,
			"nilai_terisi" integer DEFAULT 0 NOT NULL,
			"nilai_diharapkan" integer DEFAULT 0 NOT NULL,
			"jumlah_nilai" real DEFAULT 0 NOT NULL,
			"ada_nilai" integer DEFAULT 0 NOT NULL,
			"sakit" integer DEFAULT 0 NOT NULL,
			"izin" integer DEFAULT 0 NOT NULL,
			"alfa" integer DEFAULT 0 NOT NULL,
			"murid_dengan_presensi" integer DEFAULT 0 NOT NULL,
			"stale" integer DEFAULT 0 NOT NULL,
			"dihitung_pada" text,
			"created_at" text NOT NULL,
			"updated_at" text,
			CONSTRAINT "rekap_kelas_sekolah_id_sekolah_id_fk" FOREIGN KEY ("sekolah_id") REFERENCES "sekolah" ("id") ON UPDATE NO ACTION ON DELETE CASCADE,
			CONSTRAINT "rekap_kelas_kelas_id_kelas_id_fk" FOREIGN KEY ("kelas_id") REFERENCES "kelas" ("id") ON UPDATE NO ACTION ON DELETE CASCADE,
			CONSTRAINT "rekap_kelas_semester_id_semester_id_fk" FOREIGN KEY ("semester_id") REFERENCES "semester" ("id") ON UPDATE NO ACTION ON DELETE CASCADE
		)`,
		`CREATE UNIQUE INDEX IF NOT EXISTS "rekap_kelas_kelas_semester_idx" ON "rekap_kelas" ("kelas_id", "semester_id")`,
		`CREATE INDEX IF NOT EXISTS "rekap_kelas_sekolah_semester_idx" ON "rekap_kelas" ("sekolah_id", "semester_id")`
	]);
}
