import { ensureSchema } from './ensure-helper';
import db from '$lib/server/db';

const TABLE = 'buku_tamu_settings';

export async function ensureBukuTamuSettingsSchema() {
	await ensureSchema(TABLE, [
		`CREATE TABLE IF NOT EXISTS "${TABLE}" (
			"id" integer PRIMARY KEY AUTOINCREMENT NOT NULL,
			"sekolah_id" integer NOT NULL,
			"passkey_hash" text,
			"passkey_salt" text,
			"unlock_token" text,
			"created_at" text NOT NULL,
			"updated_at" text,
			FOREIGN KEY ("sekolah_id") REFERENCES "sekolah" ("id") ON UPDATE NO ACTION ON DELETE CASCADE,
			CONSTRAINT "buku_tamu_settings_sekolah_id_unique" UNIQUE("sekolah_id")
		)`
	]);
	// Unlock cookies are now per-session random tokens stored as hashes. Remove
	// legacy reusable plaintext tokens from existing databases.
	await db.$client.execute(
		`UPDATE "${TABLE}" SET "unlock_token" = NULL WHERE "unlock_token" IS NOT NULL`
	);
	await ensureSchema('buku_tamu_unlock_session', [
		`CREATE TABLE IF NOT EXISTS "buku_tamu_unlock_session" (
			"id" integer PRIMARY KEY AUTOINCREMENT NOT NULL,
			"sekolah_id" integer NOT NULL,
			"token_hash" text NOT NULL,
			"expires_at" text NOT NULL,
			"created_at" text NOT NULL,
			"updated_at" text,
			FOREIGN KEY ("sekolah_id") REFERENCES "sekolah" ("id") ON UPDATE NO ACTION ON DELETE CASCADE
		)`,
		`CREATE UNIQUE INDEX IF NOT EXISTS "buku_tamu_unlock_session_token_idx" ON "buku_tamu_unlock_session" ("token_hash")`,
		`CREATE INDEX IF NOT EXISTS "buku_tamu_unlock_session_school_expiry_idx" ON "buku_tamu_unlock_session" ("sekolah_id", "expires_at")`
	]);
}
