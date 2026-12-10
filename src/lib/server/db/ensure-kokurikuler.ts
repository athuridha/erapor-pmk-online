import db from '$lib/server/db';
import { ensureSchema, isStartupSchemaReady } from './ensure-helper';

async function columnExists(table: string, column: string): Promise<boolean> {
	try {
		const result = await db.$client.execute(`PRAGMA table_info("${table}")`);
		return result.rows.some((row) => String((row as { name?: unknown }).name) === column);
	} catch {
		return false;
	}
}

/**
 * Pastikan tabel `kokurikuler` tersedia dan memiliki kolom `pembina_user_id`
 * untuk menandai pembina kokurikuler yang berwenang menginput nilai.
 */
export async function ensureKokurikulerSchema() {
	if (isStartupSchemaReady()) return;
	await ensureSchema('kokurikuler', [
		`CREATE TABLE IF NOT EXISTS "kokurikuler" (
			"id" integer PRIMARY KEY AUTOINCREMENT NOT NULL,
			"kelas_id" integer NOT NULL,
			"kode" text NOT NULL,
			"dimensi" text NOT NULL,
			"tujuan" text NOT NULL,
			"pembina_user_id" integer REFERENCES "auth_user" ("id") ON DELETE SET NULL,
			"created_at" text NOT NULL,
			"updated_at" text,
			CONSTRAINT "kokurikuler_kelas_id_kelas_id_fk" FOREIGN KEY ("kelas_id") REFERENCES "kelas" ("id") ON UPDATE NO ACTION ON DELETE NO ACTION
		)`,
		`CREATE UNIQUE INDEX IF NOT EXISTS "kokurikuler_kelas_kode_unique" ON "kokurikuler" ("kelas_id","kode")`
	]);

	if (!(await columnExists('kokurikuler', 'pembina_user_id'))) {
		await db.$client.execute(
			`ALTER TABLE "kokurikuler" ADD COLUMN "pembina_user_id" integer REFERENCES "auth_user" ("id") ON DELETE SET NULL`
		);
	}
}
