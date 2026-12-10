import { ensureSchema } from './ensure-helper';

/**
 * Ensure tables for standalone Program Unggulan reports exist (idempotent).
 */
export async function ensureProgramUnggulanSchema() {
	await ensureSchema('program_unggulan', [
		`CREATE TABLE IF NOT EXISTS "program_unggulan" (
			"id" integer PRIMARY KEY AUTOINCREMENT NOT NULL,
			"sekolah_id" integer NOT NULL,
			"semester_id" integer NOT NULL,
			"nama" text NOT NULL,
			"judul" text NOT NULL,
			"standar_kompetensi" text NOT NULL,
			"label_kolom_materi" text DEFAULT 'Materi Pokok' NOT NULL,
			"nama_yayasan" text,
			"telepon" text,
			"guru_pegawai_id" integer,
			"guru_user_id" integer,
			"label_jabatan_guru" text,
			"batas_a" integer DEFAULT 85 NOT NULL,
			"batas_b" integer DEFAULT 75 NOT NULL,
			"created_at" text NOT NULL,
			"updated_at" text,
			CONSTRAINT "program_unggulan_sekolah_id_fk" FOREIGN KEY ("sekolah_id") REFERENCES "sekolah" ("id") ON UPDATE NO ACTION ON DELETE CASCADE,
			CONSTRAINT "program_unggulan_semester_id_fk" FOREIGN KEY ("semester_id") REFERENCES "semester" ("id") ON UPDATE NO ACTION ON DELETE CASCADE,
			CONSTRAINT "program_unggulan_guru_pegawai_id_fk" FOREIGN KEY ("guru_pegawai_id") REFERENCES "pegawai" ("id") ON UPDATE NO ACTION ON DELETE SET NULL,
			CONSTRAINT "program_unggulan_guru_user_id_fk" FOREIGN KEY ("guru_user_id") REFERENCES "auth_user" ("id") ON UPDATE NO ACTION ON DELETE SET NULL
		)`,
		`CREATE INDEX IF NOT EXISTS "program_unggulan_sekolah_semester_idx" ON "program_unggulan" ("sekolah_id","semester_id")`
	]);

	await ensureSchema('program_unggulan_materi', [
		`CREATE TABLE IF NOT EXISTS "program_unggulan_materi" (
			"id" integer PRIMARY KEY AUTOINCREMENT NOT NULL,
			"program_id" integer NOT NULL,
			"urutan" integer DEFAULT 1 NOT NULL,
			"judul" text NOT NULL,
			"sub_materi" text DEFAULT '' NOT NULL,
			"created_at" text NOT NULL,
			"updated_at" text,
			CONSTRAINT "program_unggulan_materi_program_id_fk" FOREIGN KEY ("program_id") REFERENCES "program_unggulan" ("id") ON UPDATE NO ACTION ON DELETE CASCADE
		)`,
		`CREATE INDEX IF NOT EXISTS "program_unggulan_materi_program_idx" ON "program_unggulan_materi" ("program_id")`
	]);

	await ensureSchema('program_unggulan_peserta', [
		`CREATE TABLE IF NOT EXISTS "program_unggulan_peserta" (
			"id" integer PRIMARY KEY AUTOINCREMENT NOT NULL,
			"sekolah_id" integer NOT NULL,
			"program_id" integer NOT NULL,
			"murid_id" integer NOT NULL,
			"deskripsi" text,
			"created_at" text NOT NULL,
			"updated_at" text,
			CONSTRAINT "program_unggulan_peserta_sekolah_id_fk" FOREIGN KEY ("sekolah_id") REFERENCES "sekolah" ("id") ON UPDATE NO ACTION ON DELETE CASCADE,
			CONSTRAINT "program_unggulan_peserta_program_id_fk" FOREIGN KEY ("program_id") REFERENCES "program_unggulan" ("id") ON UPDATE NO ACTION ON DELETE CASCADE,
			CONSTRAINT "program_unggulan_peserta_murid_id_fk" FOREIGN KEY ("murid_id") REFERENCES "murid" ("id") ON UPDATE NO ACTION ON DELETE CASCADE
		)`,
		`CREATE UNIQUE INDEX IF NOT EXISTS "program_unggulan_peserta_program_murid_unique" ON "program_unggulan_peserta" ("program_id","murid_id")`,
		`CREATE INDEX IF NOT EXISTS "program_unggulan_peserta_murid_idx" ON "program_unggulan_peserta" ("murid_id")`
	]);

	await ensureSchema('program_unggulan_nilai', [
		`CREATE TABLE IF NOT EXISTS "program_unggulan_nilai" (
			"id" integer PRIMARY KEY AUTOINCREMENT NOT NULL,
			"sekolah_id" integer NOT NULL,
			"program_id" integer NOT NULL,
			"murid_id" integer NOT NULL,
			"materi_id" integer NOT NULL,
			"nilai" real NOT NULL,
			"created_at" text NOT NULL,
			"updated_at" text,
			CONSTRAINT "program_unggulan_nilai_sekolah_id_fk" FOREIGN KEY ("sekolah_id") REFERENCES "sekolah" ("id") ON UPDATE NO ACTION ON DELETE CASCADE,
			CONSTRAINT "program_unggulan_nilai_program_id_fk" FOREIGN KEY ("program_id") REFERENCES "program_unggulan" ("id") ON UPDATE NO ACTION ON DELETE CASCADE,
			CONSTRAINT "program_unggulan_nilai_murid_id_fk" FOREIGN KEY ("murid_id") REFERENCES "murid" ("id") ON UPDATE NO ACTION ON DELETE CASCADE,
			CONSTRAINT "program_unggulan_nilai_materi_id_fk" FOREIGN KEY ("materi_id") REFERENCES "program_unggulan_materi" ("id") ON UPDATE NO ACTION ON DELETE CASCADE
		)`,
		`CREATE UNIQUE INDEX IF NOT EXISTS "program_unggulan_nilai_program_murid_materi_unique" ON "program_unggulan_nilai" ("program_id","murid_id","materi_id")`,
		`CREATE INDEX IF NOT EXISTS "program_unggulan_nilai_murid_idx" ON "program_unggulan_nilai" ("murid_id")`
	]);
}
