import db, { isD1Runtime } from '$lib/server/db';
import { ensureSchema } from './ensure-helper';

function extractCount(res: { rows?: Array<Record<string, unknown> | unknown[]> }): number {
	const row = res.rows?.[0];
	if (!row) return 0;
	const raw = Array.isArray(row) ? row[0] : (row as Record<string, unknown>).cnt;
	return Number(raw ?? 0);
}

async function tableExists(name: string): Promise<boolean> {
	const res = await db.$client.execute({
		sql: `SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?`,
		args: [name]
	});
	return (res.rows?.length ?? 0) > 0;
}

/**
 * Migrate `kokurikuler` from global `UNIQUE(kode)` to per-class `UNIQUE(kelas_id, kode)`
 * without losing any `kokurikuler` or `asesmen_kokurikuler` rows (whose FK uses ON DELETE CASCADE).
 */
async function ensureKokurikulerPerKelasUnique() {
	const masterRes = await db.$client.execute({
		sql: `SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'kokurikuler'`
	});
	const masterRow = masterRes.rows?.[0] as { sql?: unknown } | unknown[] | undefined;
	if (!masterRow) return;

	const tableSql = String(Array.isArray(masterRow) ? (masterRow[0] ?? '') : (masterRow.sql ?? ''));

	const indexListRes = await db.$client.execute({ sql: `PRAGMA index_list('kokurikuler')` });
	let hasLegacyGlobalUnique = false;
	let hasTargetIndex = false;

	for (const row of indexListRes.rows ?? []) {
		const r = row as Record<string, unknown>;
		const idxName = String(r.name ?? (Array.isArray(row) ? row[1] : '') ?? '');
		const isUnique = Number(r.unique ?? (Array.isArray(row) ? row[2] : 0) ?? 0) === 1;
		if (!isUnique || !idxName) continue;

		const safeName = idxName.replace(/'/g, "''");
		const infoRes = await db.$client.execute({ sql: `PRAGMA index_info('${safeName}')` });
		const cols = (infoRes.rows ?? [])
			.map((c) => {
				const cr = c as Record<string, unknown>;
				return String(cr.name ?? (Array.isArray(c) ? c[2] : '') ?? '').toLowerCase();
			})
			.filter(Boolean);

		if (cols.length === 1 && cols[0] === 'kode') {
			hasLegacyGlobalUnique = true;
		}
		if (cols.length === 2 && cols[0] === 'kelas_id' && cols[1] === 'kode') {
			hasTargetIndex = true;
		}
	}

	if (/\bkode\b[^,)]*\bUNIQUE\b/i.test(tableSql) || /UNIQUE\s*\(\s*"?kode"?\s*\)/i.test(tableSql)) {
		hasLegacyGlobalUnique = true;
	}

	if (!hasLegacyGlobalUnique && hasTargetIndex) {
		return;
	}

	if (!hasLegacyGlobalUnique) {
		await db.$client.execute(
			`CREATE UNIQUE INDEX IF NOT EXISTS "kokurikuler_kelas_kode_unique" ON "kokurikuler" ("kelas_id", "kode")`
		);
		return;
	}

	const hasAsesmen = await tableExists('asesmen_kokurikuler');
	const beforeKokurikulerCount = extractCount(
		await db.$client.execute(`SELECT COUNT(*) AS cnt FROM "kokurikuler"`)
	);
	const beforeAsesmenCount = hasAsesmen
		? extractCount(await db.$client.execute(`SELECT COUNT(*) AS cnt FROM "asesmen_kokurikuler"`))
		: 0;

	if (!isD1Runtime() && typeof db.$client.executeMultiple === 'function') {
		try {
			await db.$client.executeMultiple(`
				PRAGMA foreign_keys = OFF;
				BEGIN IMMEDIATE;
				DROP TABLE IF EXISTS "kokurikuler_new";
				CREATE TABLE "kokurikuler_new" (
					"id" integer PRIMARY KEY AUTOINCREMENT NOT NULL,
					"kelas_id" integer NOT NULL REFERENCES "kelas"("id"),
					"kode" text NOT NULL,
					"dimensi" text NOT NULL,
					"tujuan" text NOT NULL,
					"created_at" text NOT NULL,
					"updated_at" text
				);
				INSERT INTO "kokurikuler_new" ("id", "kelas_id", "kode", "dimensi", "tujuan", "created_at", "updated_at")
				SELECT "id", "kelas_id", "kode", "dimensi", "tujuan", "created_at", "updated_at" FROM "kokurikuler";
				DROP TABLE "kokurikuler";
				ALTER TABLE "kokurikuler_new" RENAME TO "kokurikuler";
				CREATE UNIQUE INDEX IF NOT EXISTS "kokurikuler_kelas_kode_unique" ON "kokurikuler" ("kelas_id", "kode");
				COMMIT;
				PRAGMA foreign_keys = ON;
			`);
		} catch (err) {
			try {
				await db.$client.executeMultiple(`ROLLBACK; PRAGMA foreign_keys = ON;`);
			} catch {
				// ignore rollback error
			}
			throw err;
		}
	} else {
		if (hasAsesmen) {
			await db.$client.execute(`DROP TABLE IF EXISTS "_bak_asesmen_kokurikuler"`);
			await db.$client.execute(
				`CREATE TABLE "_bak_asesmen_kokurikuler" AS SELECT * FROM "asesmen_kokurikuler"`
			);
			const backupCount = extractCount(
				await db.$client.execute(`SELECT COUNT(*) AS cnt FROM "_bak_asesmen_kokurikuler"`)
			);
			if (backupCount !== beforeAsesmenCount) {
				throw new Error(
					`[kokurikuler-migration] Backup count mismatch: expected ${beforeAsesmenCount}, got ${backupCount}`
				);
			}
		}

		await db.$client.execute(`DROP TABLE IF EXISTS "kokurikuler_new"`);
		await db.$client.execute(`
			CREATE TABLE "kokurikuler_new" (
				"id" integer PRIMARY KEY AUTOINCREMENT NOT NULL,
				"kelas_id" integer NOT NULL REFERENCES "kelas"("id"),
				"kode" text NOT NULL,
				"dimensi" text NOT NULL,
				"tujuan" text NOT NULL,
				"created_at" text NOT NULL,
				"updated_at" text
			)
		`);
		await db.$client.execute(`
			INSERT INTO "kokurikuler_new" ("id", "kelas_id", "kode", "dimensi", "tujuan", "created_at", "updated_at")
			SELECT "id", "kelas_id", "kode", "dimensi", "tujuan", "created_at", "updated_at" FROM "kokurikuler"
		`);
		const newCount = extractCount(
			await db.$client.execute(`SELECT COUNT(*) AS cnt FROM "kokurikuler_new"`)
		);
		if (newCount !== beforeKokurikulerCount) {
			throw new Error(
				`[kokurikuler-migration] Copy count mismatch: expected ${beforeKokurikulerCount}, got ${newCount}`
			);
		}

		await db.$client.execute(`DROP TABLE "kokurikuler"`);
		await db.$client.execute(`ALTER TABLE "kokurikuler_new" RENAME TO "kokurikuler"`);
		await db.$client.execute(
			`CREATE UNIQUE INDEX IF NOT EXISTS "kokurikuler_kelas_kode_unique" ON "kokurikuler" ("kelas_id", "kode")`
		);

		if (hasAsesmen) {
			if (beforeAsesmenCount > 0) {
				await db.$client.execute(`
					INSERT OR IGNORE INTO "asesmen_kokurikuler" ("id", "murid_id", "kokurikuler_id", "dimensi", "kategori", "dinilai_pada", "created_at", "updated_at")
					SELECT "id", "murid_id", "kokurikuler_id", "dimensi", "kategori", "dinilai_pada", "created_at", "updated_at" FROM "_bak_asesmen_kokurikuler"
				`);
			}
			const restoredCount = extractCount(
				await db.$client.execute(`SELECT COUNT(*) AS cnt FROM "asesmen_kokurikuler"`)
			);
			if (restoredCount !== beforeAsesmenCount) {
				throw new Error(
					`[kokurikuler-migration] Restore asesmen_kokurikuler count mismatch: expected ${beforeAsesmenCount}, got ${restoredCount}`
				);
			}
			await db.$client.execute(`DROP TABLE IF EXISTS "_bak_asesmen_kokurikuler"`);
		}
	}

	const afterKokurikulerCount = extractCount(
		await db.$client.execute(`SELECT COUNT(*) AS cnt FROM "kokurikuler"`)
	);
	const afterAsesmenCount = hasAsesmen
		? extractCount(await db.$client.execute(`SELECT COUNT(*) AS cnt FROM "asesmen_kokurikuler"`))
		: 0;
	if (
		afterKokurikulerCount !== beforeKokurikulerCount ||
		afterAsesmenCount !== beforeAsesmenCount
	) {
		throw new Error(
			`[kokurikuler-migration] Count verification failed (kokurikuler ${beforeKokurikulerCount}->${afterKokurikulerCount}, asesmen ${beforeAsesmenCount}->${afterAsesmenCount})`
		);
	}
}

/**
 * Create tables for academic modules that are not covered by any other
 * ensure-* helper: penilaian (tujuan pembelajaran), presensi rekap,
 * ekstrakurikuler, dan kokurikuler. These used to exist only on
 * databases provisioned via `pnpm db:push`; fresh databases (e.g. first run
 * filled directly by Dapodik sync) need them created at startup.
 *
 * Idempotent — safe to run on every startup.
 */
export async function ensureAcademicModulesSchema() {
	await ensureSchema('academic_modules', [
		// --- Penilaian intrakurikuler ---
		`CREATE TABLE IF NOT EXISTS tujuan_pembelajaran (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			mata_pelajaran_id INTEGER NOT NULL REFERENCES mata_pelajaran(id),
			deskripsi TEXT NOT NULL,
			lingkup_materi TEXT NOT NULL,
			bobot REAL NOT NULL DEFAULT 0,
			bobot_tp REAL NOT NULL DEFAULT 0,
			created_at TEXT NOT NULL,
			updated_at TEXT
		)`,
		`CREATE TABLE IF NOT EXISTS murid_mata_pelajaran (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			murid_id INTEGER NOT NULL REFERENCES murid(id) ON DELETE CASCADE,
			mata_pelajaran_id INTEGER NOT NULL REFERENCES mata_pelajaran(id) ON DELETE CASCADE,
			nilai_kosong INTEGER NOT NULL DEFAULT 0,
			created_at TEXT NOT NULL,
			updated_at TEXT,
			UNIQUE(murid_id, mata_pelajaran_id)
		)`,
		`CREATE INDEX IF NOT EXISTS murid_mata_pelajaran_murid_idx ON murid_mata_pelajaran(murid_id)`,
		`CREATE INDEX IF NOT EXISTS murid_mata_pelajaran_mapel_idx ON murid_mata_pelajaran(mata_pelajaran_id)`,
		// --- Presensi murid (rekap) & keputusan kenaikan ---
		`CREATE TABLE IF NOT EXISTS kehadiran_murid (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			murid_id INTEGER NOT NULL REFERENCES murid(id) ON DELETE CASCADE,
			sakit INTEGER NOT NULL DEFAULT 0,
			izin INTEGER NOT NULL DEFAULT 0,
			alfa INTEGER NOT NULL DEFAULT 0,
			created_at TEXT NOT NULL,
			updated_at TEXT,
			UNIQUE(murid_id)
		)`,
		`CREATE INDEX IF NOT EXISTS kehadiran_murid_murid_idx ON kehadiran_murid(murid_id)`,
		`CREATE TABLE IF NOT EXISTS keputusan_murid (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			murid_id INTEGER NOT NULL REFERENCES murid(id) ON DELETE CASCADE,
			naik INTEGER NOT NULL DEFAULT 1,
			created_at TEXT NOT NULL,
			updated_at TEXT,
			UNIQUE(murid_id)
		)`,
		`CREATE INDEX IF NOT EXISTS keputusan_murid_murid_idx ON keputusan_murid(murid_id)`,
		// --- Ekstrakurikuler ---
		`CREATE TABLE IF NOT EXISTS ekstrakurikuler (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			nama TEXT NOT NULL,
			kelas_id INTEGER NOT NULL REFERENCES kelas(id),
			created_at TEXT NOT NULL,
			updated_at TEXT,
			UNIQUE(kelas_id, nama)
		)`,
		`CREATE TABLE IF NOT EXISTS murid_ekstrakurikuler (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			murid_id INTEGER NOT NULL REFERENCES murid(id) ON DELETE CASCADE,
			ekstrakurikuler_id INTEGER NOT NULL REFERENCES ekstrakurikuler(id) ON DELETE CASCADE,
			nilai_kosong INTEGER NOT NULL DEFAULT 0,
			created_at TEXT NOT NULL,
			updated_at TEXT,
			UNIQUE(murid_id, ekstrakurikuler_id)
		)`,
		`CREATE INDEX IF NOT EXISTS murid_ekstrakurikuler_murid_idx ON murid_ekstrakurikuler(murid_id)`,
		`CREATE INDEX IF NOT EXISTS murid_ekstrakurikuler_ekstrak_idx ON murid_ekstrakurikuler(ekstrakurikuler_id)`,
		`CREATE TABLE IF NOT EXISTS ekstrakurikuler_tujuan (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			ekstrakurikuler_id INTEGER NOT NULL REFERENCES ekstrakurikuler(id) ON DELETE CASCADE,
			deskripsi TEXT NOT NULL,
			created_at TEXT NOT NULL,
			updated_at TEXT
		)`,
		// --- Kokurikuler ---
		`CREATE TABLE IF NOT EXISTS kokurikuler (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			kelas_id INTEGER NOT NULL REFERENCES kelas(id),
			kode TEXT NOT NULL,
			dimensi TEXT NOT NULL,
			tujuan TEXT NOT NULL,
			created_at TEXT NOT NULL,
			updated_at TEXT
		)`,
		`CREATE UNIQUE INDEX IF NOT EXISTS "kokurikuler_kelas_kode_unique" ON "kokurikuler" ("kelas_id", "kode")`
	]);

	await ensureKokurikulerPerKelasUnique();
}
