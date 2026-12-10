import { createHash } from 'node:crypto';
import { createClient, type Client, type InStatement, type Value } from '@libsql/client';
import { env as dynamicEnv } from '$env/dynamic/private';
import db, { dbDriver, readTursoConfig } from '$lib/server/db';
import { createD1HttpClient } from '$lib/server/db/d1-client';
import { tableAppMeta } from '$lib/server/db/schema';
import { eq } from 'drizzle-orm';

export type BackupTargetName = 'turso' | 'd1';

export type BackupTargetResult = {
	target: BackupTargetName;
	ok: boolean;
	skipped?: boolean;
	reason?: string;
	host: string;
	startedAt: string;
	finishedAt: string;
	durationMs: number;
	totalTables: number;
	syncedTables: number;
	unchangedTables: number;
	schemaCreatedTables: number;
	schemaAddedColumns: number;
	rowsWritten: number;
	rowsDeleted: number;
	warnings: string[];
	error?: string;
};

export type BackupRunSummary = {
	runId: string;
	trigger: 'cron' | 'manual' | 'cli';
	startedAt: string;
	finishedAt: string;
	durationMs: number;
	ok: boolean;
	results: Partial<Record<BackupTargetName, BackupTargetResult>>;
};

export type StoredBackupStatus = {
	lastRun: BackupRunSummary | null;
	lastByTarget: Partial<Record<BackupTargetName, BackupTargetResult>>;
	history: Array<{
		runId: string;
		trigger: 'cron' | 'manual' | 'cli';
		finishedAt: string;
		durationMs: number;
		ok: boolean;
		targets: BackupTargetName[];
		rowsWritten: number;
	}>;
};

export type BackupConfigOverview = {
	primaryDriver: 'turso' | 'd1' | null;
	primaryHost: string;
	cronSecretConfigured: boolean;
	targets: {
		turso: { configured: boolean; host: string; reason?: string };
		d1: { configured: boolean; host: string; reason?: string };
	};
};

const STATUS_META_KEY = 'backup.cloud.status';
const TARGET_HASHES_META_KEY = 'backup.sync.target_hashes';
const MAX_HISTORY_ITEMS = 12;
const D1_MAX_CELL_BYTES = 650 * 1024; // Stay safely under Cloudflare D1's 1 MB row/param limit.
const D1_MAX_INLINE_TEXT_BYTES = 50 * 1024; // Stay safely under D1's 100 KB SQLITE_MAX_SQL_LENGTH.
const D1_MAX_BLOB_BYTES = 40 * 1024; // Hex literal X'...' doubles size, keep well under D1's 100 KB SQL limit.
const D1_MAX_SQL_BYTES = 64 * 1024;
const D1_MAX_ROWS_PER_STMT = 120;
const D1_CONCURRENCY = 4;
const TURSO_MAX_PARAMS_PER_STMT = 400;
const TURSO_MAX_STMTS_PER_BATCH = 40;
const TURSO_MAX_BATCH_BYTES = 3 * 1024 * 1024;

type SourceTableSchema = {
	name: string;
	sql: string;
	columns: Array<{
		name: string;
		type: string;
		notnull: number;
		dfltValue: string | null;
		pk: number;
	}>;
	pkColumns: string[];
	indexes: Array<{ name: string; sql: string }>;
};

type SyncDriver = {
	kind: BackupTargetName;
	host: string;
	execute: (stmt: InStatement) => Promise<{
		columns: string[];
		rows: Array<Record<string, unknown> & unknown[]>;
	}>;
	batch?: (stmts: InStatement[]) => Promise<unknown>;
	close: () => void;
};

type SourceTableMeta = {
	rowCount: number;
	signature: string;
};

function readEnvVar(key: string): string {
	return (process.env[key] || (dynamicEnv as Record<string, string | undefined>)[key] || '').trim();
}

export function maskEndpointHost(rawUrl: string): string {
	if (!rawUrl) return '';
	try {
		const u = new URL(rawUrl);
		return `${u.protocol}//${u.host}`;
	} catch {
		return rawUrl.slice(0, 48);
	}
}

export function getBackupConfigOverview(): BackupConfigOverview {
	const primaryDriver = dbDriver();
	const primaryTurso = readTursoConfig();
	const primaryD1Url = readEnvVar('CLOUDFLARE_API_URL');
	const primaryHost =
		primaryDriver === 'turso'
			? maskEndpointHost(primaryTurso?.url ?? '')
			: primaryDriver === 'd1'
				? maskEndpointHost(primaryD1Url)
				: '';

	const backupTursoUrl = readEnvVar('BACKUP_DB_URL');
	const backupTursoToken = readEnvVar('BACKUP_DB_TOKEN');
	let tursoConfigured = Boolean(backupTursoUrl && backupTursoToken);
	let tursoReason: string | undefined;
	if (!tursoConfigured) {
		tursoReason = 'BACKUP_DB_URL atau BACKUP_DB_TOKEN belum diisi.';
	} else if (primaryTurso?.url && backupTursoUrl === primaryTurso.url) {
		tursoConfigured = false;
		tursoReason = 'BACKUP_DB_URL sama dengan TURSO_DATABASE_URL aktif.';
	}

	const d1Url = readEnvVar('CLOUDFLARE_API_URL');
	const d1Token = readEnvVar('CLOUDFLARE_API_TOKEN');
	let d1Configured = Boolean(d1Url && d1Token);
	let d1Reason: string | undefined;
	if (!d1Configured) {
		d1Reason = 'CLOUDFLARE_API_URL atau CLOUDFLARE_API_TOKEN belum diisi.';
	} else if (primaryDriver === 'd1') {
		d1Configured = false;
		d1Reason = 'Cloudflare D1 sedang dipakai sebagai database utama.';
	}

	return {
		primaryDriver,
		primaryHost,
		cronSecretConfigured: Boolean(readEnvVar('CRON_SECRET')),
		targets: {
			turso: {
				configured: tursoConfigured,
				host: maskEndpointHost(backupTursoUrl),
				reason: tursoReason
			},
			d1: {
				configured: d1Configured,
				host: maskEndpointHost(d1Url),
				reason: d1Reason
			}
		}
	};
}

function getRawClient(client: unknown): Client {
	return client as Client;
}

function normalizeBinary(value: unknown): Uint8Array | null {
	if (value instanceof Uint8Array) return value;
	if (Buffer.isBuffer(value)) return new Uint8Array(value);
	if (value instanceof ArrayBuffer) return new Uint8Array(value);
	if (
		value &&
		typeof value === 'object' &&
		'type' in value &&
		(value as { type?: unknown }).type === 'Buffer' &&
		'data' in value &&
		Array.isArray((value as { data?: unknown }).data)
	) {
		return new Uint8Array((value as { data: number[] }).data);
	}
	return null;
}

function toLibsqlValue(value: unknown): Value {
	if (value === null || value === undefined) return null;
	const bin = normalizeBinary(value);
	if (bin) {
		// Copy into a dedicated ArrayBuffer so TypeScript strict ArrayBufferLike checks pass.
		const copy = new Uint8Array(bin.byteLength);
		copy.set(bin);
		return copy.buffer;
	}
	if (typeof value === 'boolean') return value ? 1 : 0;
	if (typeof value === 'bigint') return value;
	if (typeof value === 'number' || typeof value === 'string') return value;
	if (value instanceof Date) return value.toISOString();
	return JSON.stringify(value);
}

function estimateValueBytes(value: unknown): number {
	if (value === null || value === undefined) return 4;
	const bin = normalizeBinary(value);
	if (bin) return bin.byteLength;
	if (typeof value === 'string') return Buffer.byteLength(value, 'utf8');
	return 16;
}

/** Format a JS value as a safe SQLite SQL literal (0 bind params for D1 multi-row batches). */
export function formatSqlLiteral(value: unknown): string {
	if (value === null || value === undefined) return 'NULL';
	const bin = normalizeBinary(value);
	if (bin) {
		return `X'${Buffer.from(bin).toString('hex')}'`;
	}
	if (typeof value === 'boolean') return value ? '1' : '0';
	if (typeof value === 'bigint') return value.toString();
	if (typeof value === 'number') {
		return Number.isFinite(value) ? String(value) : 'NULL';
	}
	const str =
		typeof value === 'string'
			? value
			: value instanceof Date
				? value.toISOString()
				: JSON.stringify(value);
	return `'${str.replace(/'/g, "''")}'`;
}

function quoteIdent(name: string): string {
	return `"${name.replace(/"/g, '""')}"`;
}

function ensureCreateIfNotExists(sql: string): string {
	const t = sql.trim();
	if (/^CREATE\s+TABLE\s+(?!IF\s+NOT\s+EXISTS)/i.test(t)) {
		return t.replace(/^(CREATE\s+TABLE)\s+/i, '$1 IF NOT EXISTS ');
	}
	if (/^CREATE\s+(UNIQUE\s+)?INDEX\s+(?!IF\s+NOT\s+EXISTS)/i.test(t)) {
		return t.replace(/^(CREATE\s+(?:UNIQUE\s+)?INDEX)\s+/i, '$1 IF NOT EXISTS ');
	}
	return t;
}

function isUniqueConstraintError(err: unknown): boolean {
	const msg = err instanceof Error ? err.message : String(err);
	return /SQLITE_CONSTRAINT_UNIQUE|UNIQUE constraint failed/i.test(msg);
}

function isResponseTooLargeError(err: unknown): boolean {
	const msg = err instanceof Error ? err.message : String(err);
	return /RESPONSE_TOO_LARGE|Response is too large/i.test(msg);
}

/** Order tables topologically by FOREIGN KEY REFERENCES (parents first). */
export function orderTablesByForeignKeys(tables: SourceTableSchema[]): SourceTableSchema[] {
	const byName = new Map(tables.map((t) => [t.name, t]));
	const deps = new Map<string, Set<string>>();

	for (const t of tables) {
		const refs = new Set<string>();
		for (const m of t.sql.matchAll(/REFERENCES\s+["`[]?([A-Za-z0-9_]+)/gi)) {
			const target = m[1];
			if (target && target !== t.name && byName.has(target)) {
				refs.add(target);
			}
		}
		deps.set(t.name, refs);
	}

	const ordered: SourceTableSchema[] = [];
	const state = new Map<string, 'visiting' | 'done'>();

	const visit = (name: string) => {
		const s = state.get(name);
		if (s === 'done' || s === 'visiting') return;
		state.set(name, 'visiting');
		for (const dep of deps.get(name) ?? []) {
			visit(dep);
		}
		state.set(name, 'done');
		const item = byName.get(name);
		if (item) ordered.push(item);
	};

	for (const priority of ['alamat', 'pegawai', 'sekolah']) {
		if (byName.has(priority)) visit(priority);
	}
	for (const t of tables) {
		visit(t.name);
	}
	return ordered;
}

async function readSourceSchema(sourceClient: Client): Promise<SourceTableSchema[]> {
	const [tablesRes, indexesRes] = await Promise.all([
		sourceClient.execute(
			"SELECT name, sql FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' AND sql IS NOT NULL ORDER BY name"
		),
		sourceClient.execute(
			"SELECT name, tbl_name, sql FROM sqlite_master WHERE type='index' AND name NOT LIKE 'sqlite_%' AND sql IS NOT NULL ORDER BY name"
		)
	]);

	const indexesByTable = new Map<string, Array<{ name: string; sql: string }>>();
	for (const row of indexesRes.rows) {
		const tbl = String(row.tbl_name);
		const arr = indexesByTable.get(tbl) ?? [];
		arr.push({ name: String(row.name), sql: String(row.sql) });
		indexesByTable.set(tbl, arr);
	}

	const schemas: SourceTableSchema[] = [];
	for (const row of tablesRes.rows) {
		const name = String(row.name);
		const sql = String(row.sql);
		const info = await sourceClient.execute(`PRAGMA table_info(${quoteIdent(name)})`);
		const columns = info.rows.map((c) => ({
			name: String(c.name),
			type: String(c.type ?? ''),
			notnull: Number(c.notnull ?? 0),
			dfltValue: c.dflt_value == null ? null : String(c.dflt_value),
			pk: Number(c.pk ?? 0)
		}));
		const pkColumns = [...columns]
			.filter((c) => c.pk > 0)
			.sort((a, b) => a.pk - b.pk)
			.map((c) => c.name);

		schemas.push({
			name,
			sql,
			columns,
			pkColumns,
			indexes: indexesByTable.get(name) ?? []
		});
	}

	return orderTablesByForeignKeys(schemas);
}

/**
 * Lightweight SQL-side table signature (0 row payload transfer) so unchanged tables
 * including 50+ MB archives are skipped in milliseconds on daily cron runs.
 */
async function computeSourceTableMeta(
	sourceClient: Client,
	tbl: SourceTableSchema
): Promise<SourceTableMeta> {
	const colNames = tbl.columns.map((c) => c.name);
	const lenExpr = colNames.length
		? colNames.map((n) => `COALESCE(LENGTH(${quoteIdent(n)}), 0)`).join(' + ')
		: '0';
	const hasUpdatedAt = colNames.includes('updated_at');
	const hasCreatedAt = colNames.includes('created_at');
	const whereClause =
		tbl.name === 'app_meta'
			? ` WHERE "key" NOT IN ('${TARGET_HASHES_META_KEY}', '${STATUS_META_KEY}')`
			: '';

	const selectParts = [
		'COUNT(*) AS c',
		`COALESCE(SUM(${lenExpr}), 0) AS total_bytes`,
		hasUpdatedAt ? 'COALESCE(MAX("updated_at"), \'\') AS max_upd' : "'' AS max_upd",
		hasCreatedAt ? 'COALESCE(MAX("created_at"), \'\') AS max_cre' : "'' AS max_cre"
	];

	let rowCount = 0;
	let minId = '';
	let maxId = '';
	let totalBytes = '0';
	let maxUpd = '';
	let maxCre = '';

	const pkCol = tbl.pkColumns.length === 1 ? tbl.pkColumns[0] : null;
	if (pkCol) {
		selectParts.push(
			`COALESCE(CAST(MIN(${quoteIdent(pkCol)}) AS TEXT), '') AS min_k`,
			`COALESCE(CAST(MAX(${quoteIdent(pkCol)}) AS TEXT), '') AS max_k`
		);
	}

	const res = await sourceClient.execute(
		`SELECT ${selectParts.join(', ')} FROM ${quoteIdent(tbl.name)}${whereClause}`
	);
	const r = res.rows[0];
	if (r) {
		rowCount = Number(r.c ?? 0);
		totalBytes = String(r.total_bytes ?? 0);
		maxUpd = String(r.max_upd ?? '');
		maxCre = String(r.max_cre ?? '');
		minId = String(r.min_k ?? '');
		maxId = String(r.max_k ?? '');
	}

	const sigInput = [
		tbl.name,
		tbl.columns.map((c) => `${c.name}:${c.type}`).join(','),
		rowCount,
		minId,
		maxId,
		totalBytes,
		maxUpd,
		maxCre
	].join('|');

	return {
		rowCount,
		signature: createHash('sha256').update(sigInput).digest('hex').slice(0, 24)
	};
}

async function runWithConcurrency<T>(
	items: T[],
	limit: number,
	worker: (item: T) => Promise<void>
): Promise<void> {
	let idx = 0;
	const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
		while (idx < items.length) {
			const current = items[idx++];
			await worker(current);
		}
	});
	await Promise.all(runners);
}

async function readTargetHashes(target: SyncDriver): Promise<Record<string, string>> {
	try {
		const res = await target.execute({
			sql: `SELECT "value" FROM "app_meta" WHERE "key" = ? LIMIT 1`,
			args: [TARGET_HASHES_META_KEY]
		});
		const raw = res.rows[0]?.value;
		if (typeof raw === 'string' && raw.trim()) {
			const parsed = JSON.parse(raw);
			if (parsed && typeof parsed === 'object') return parsed as Record<string, string>;
		}
	} catch {
		// Target may not have app_meta initialized yet.
	}
	return {};
}

async function writeTargetHashes(
	target: SyncDriver,
	hashes: Record<string, string>
): Promise<void> {
	const payload = JSON.stringify(hashes);
	const now = new Date().toISOString();
	await target.execute({
		sql: `INSERT INTO "app_meta" ("key", "value", "created_at", "updated_at") VALUES (?, ?, ?, ?) ON CONFLICT ("key") DO UPDATE SET "value" = excluded."value", "updated_at" = excluded."updated_at"`,
		args: [TARGET_HASHES_META_KEY, payload, now, now]
	});
}

async function ensureTargetSchema(
	target: SyncDriver,
	schemas: SourceTableSchema[],
	warnings: string[]
): Promise<{ createdTables: number; addedColumns: number }> {
	let createdTables = 0;
	let addedColumns = 0;

	const existingRes = await target.execute(
		"SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%'"
	);
	const existingSet = new Set(existingRes.rows.map((r) => String(r.name)));

	const createStmts: InStatement[] = [];
	const newlyCreated = new Set<string>();
	for (const tbl of schemas) {
		if (!existingSet.has(tbl.name)) {
			createStmts.push(ensureCreateIfNotExists(tbl.sql));
			for (const idx of tbl.indexes) {
				createStmts.push(ensureCreateIfNotExists(idx.sql));
			}
			newlyCreated.add(tbl.name);
			createdTables += 1;
		}
	}

	if (createStmts.length > 0) {
		if (target.batch) {
			await target.batch(['PRAGMA defer_foreign_keys = 1', ...createStmts]);
		} else {
			for (const stmt of createStmts) {
				await target.execute(stmt);
			}
		}
	}

	const tablesToCheckCols = schemas.filter(
		(t) => existingSet.has(t.name) && !newlyCreated.has(t.name)
	);
	const alterStmts: InStatement[] = [];

	await runWithConcurrency(
		tablesToCheckCols,
		target.kind === 'd1' ? D1_CONCURRENCY : 6,
		async (tbl) => {
			const info = await target.execute(`PRAGMA table_info(${quoteIdent(tbl.name)})`);
			const targetCols = new Set(info.rows.map((r) => String(r.name)));
			for (const col of tbl.columns) {
				if (targetCols.has(col.name)) continue;
				const colType = col.type || 'TEXT';
				let defClause = '';
				if (col.dfltValue != null) {
					defClause = ` DEFAULT ${col.dfltValue}`;
				} else if (col.notnull) {
					defClause = /INT|REAL|NUM/i.test(colType) ? ' DEFAULT 0' : " DEFAULT ''";
				}
				alterStmts.push(
					`ALTER TABLE ${quoteIdent(tbl.name)} ADD COLUMN ${quoteIdent(col.name)} ${colType}${defClause}`
				);
				addedColumns += 1;
			}
		}
	);

	for (const stmt of alterStmts) {
		try {
			await target.execute(stmt);
		} catch (err) {
			warnings.push(
				`Schema alter dilewati: ${String(err instanceof Error ? err.message : err).slice(0, 140)}`
			);
		}
	}

	return { createdTables, addedColumns };
}

function buildUpsertClauses(tbl: SourceTableSchema): {
	insertVerb: string;
	conflictSuffix: string;
} {
	if (tbl.pkColumns.length === 0) {
		return { insertVerb: 'INSERT OR REPLACE INTO', conflictSuffix: '' };
	}
	const pkSet = new Set(tbl.pkColumns);
	const conflictCols = tbl.pkColumns.map(quoteIdent).join(', ');
	const nonPkCols = tbl.columns.map((c) => c.name).filter((name) => !pkSet.has(name));
	if (nonPkCols.length === 0) {
		return {
			insertVerb: 'INSERT INTO',
			conflictSuffix: ` ON CONFLICT (${conflictCols}) DO NOTHING`
		};
	}
	const updateSet = nonPkCols
		.map((name) => `${quoteIdent(name)} = excluded.${quoteIdent(name)}`)
		.join(', ');
	return {
		insertVerb: 'INSERT INTO',
		conflictSuffix: ` ON CONFLICT (${conflictCols}) DO UPDATE SET ${updateSet}`
	};
}

function toReplaceFallbackSql(sql: string, conflictSuffix: string): string {
	const withoutConflict =
		conflictSuffix && sql.endsWith(conflictSuffix)
			? sql.slice(0, sql.length - conflictSuffix.length)
			: sql;
	return withoutConflict.replace(/^INSERT INTO\b/i, 'INSERT OR REPLACE INTO');
}

async function syncTableRowsToTurso(
	target: SyncDriver,
	tbl: SourceTableSchema,
	rows: Array<Record<string, unknown>>
): Promise<number> {
	if (rows.length === 0) return 0;
	const colNames = tbl.columns.map((c) => c.name);
	const colsSql = colNames.map(quoteIdent).join(', ');
	const { insertVerb, conflictSuffix } = buildUpsertClauses(tbl);
	const maxRowsPerStmt = Math.max(1, Math.floor(TURSO_MAX_PARAMS_PER_STMT / colNames.length));
	const rowPlaceholder = `(${colNames.map(() => '?').join(', ')})`;

	const prepared: Array<{ stmt: InStatement; bytes: number }> = [];
	let slice: Array<Record<string, unknown>> = [];
	let sliceBytes = 0;

	const flushSlice = () => {
		if (slice.length === 0) return;
		const args: Value[] = [];
		const placeholders: string[] = [];
		for (const row of slice) {
			placeholders.push(rowPlaceholder);
			for (const col of colNames) {
				args.push(toLibsqlValue(row[col]));
			}
		}
		prepared.push({
			stmt: {
				sql: `${insertVerb} ${quoteIdent(tbl.name)} (${colsSql}) VALUES ${placeholders.join(', ')}${conflictSuffix}`,
				args
			},
			bytes: sliceBytes
		});
		slice = [];
		sliceBytes = 0;
	};

	for (const row of rows) {
		let rowBytes = 0;
		for (const col of colNames) {
			rowBytes += estimateValueBytes(row[col]);
		}
		if (
			slice.length > 0 &&
			(slice.length >= maxRowsPerStmt || sliceBytes + rowBytes > TURSO_MAX_BATCH_BYTES)
		) {
			flushSlice();
		}
		slice.push(row);
		sliceBytes += rowBytes;
		if (rowBytes >= TURSO_MAX_BATCH_BYTES) {
			flushSlice();
		}
	}
	flushSlice();

	const sendChunk = async (chunk: InStatement[]) => {
		try {
			if (target.batch) {
				await target.batch(['PRAGMA defer_foreign_keys = 1', ...chunk]);
			} else {
				for (const s of chunk) await target.execute(s);
			}
		} catch (err) {
			if (chunk.length === 1) {
				if (isUniqueConstraintError(err)) {
					const single = chunk[0];
					const fallbackStmt: InStatement =
						typeof single === 'string'
							? toReplaceFallbackSql(single, conflictSuffix)
							: {
									sql: toReplaceFallbackSql(single.sql, conflictSuffix),
									args: single.args
								};
					if (target.batch) {
						await target.batch(['PRAGMA defer_foreign_keys = 1', fallbackStmt]);
					} else {
						await target.execute(fallbackStmt);
					}
					return;
				}
				throw err;
			}
			const mid = Math.ceil(chunk.length / 2);
			await sendChunk(chunk.slice(0, mid));
			await sendChunk(chunk.slice(mid));
		}
	};

	let currentBatch: InStatement[] = [];
	let currentBatchBytes = 0;
	for (const item of prepared) {
		if (
			currentBatch.length > 0 &&
			(currentBatch.length >= TURSO_MAX_STMTS_PER_BATCH ||
				currentBatchBytes + item.bytes > TURSO_MAX_BATCH_BYTES)
		) {
			await sendChunk(currentBatch);
			currentBatch = [];
			currentBatchBytes = 0;
		}
		currentBatch.push(item.stmt);
		currentBatchBytes += item.bytes;
	}
	if (currentBatch.length > 0) {
		await sendChunk(currentBatch);
	}

	return rows.length;
}

async function syncTableRowsToD1(
	target: SyncDriver,
	tbl: SourceTableSchema,
	rows: Array<Record<string, unknown>>,
	warnings: string[]
): Promise<number> {
	if (rows.length === 0) return 0;
	const colNames = tbl.columns.map((c) => c.name);
	const colMetaByName = new Map(tbl.columns.map((c) => [c.name, c]));
	const colsSql = colNames.map(quoteIdent).join(', ');
	const { insertVerb, conflictSuffix } = buildUpsertClauses(tbl);
	const prefix = `${insertVerb} ${quoteIdent(tbl.name)} (${colsSql}) VALUES `;

	const statements: InStatement[] = [];
	const warnedOversizedCols = new Set<string>();
	let currentTuples: string[] = [];
	let currentBytes = prefix.length + conflictSuffix.length;

	const flush = () => {
		if (currentTuples.length === 0) return;
		statements.push(prefix + currentTuples.join(', ') + conflictSuffix);
		currentTuples = [];
		currentBytes = prefix.length + conflictSuffix.length;
	};

	for (const row of rows) {
		let hasBlobLiteral = false;
		let hasLargeTextParam = false;
		const sanitizedVals: unknown[] = [];

		for (const col of colNames) {
			const val = row[col];
			const colMeta = colMetaByName.get(col);
			const bin = normalizeBinary(val);
			if (bin) {
				if (bin.byteLength > D1_MAX_BLOB_BYTES) {
					if (!warnedOversizedCols.has(col)) {
						warnedOversizedCols.add(col);
						warnings.push(
							`Kolom biner besar ${tbl.name}.${col} (${Math.round(bin.byteLength / 1024)} KB) dilewati di D1 karena batas ukuran query Cloudflare D1 (tetap utuh di Turso).`
						);
					}
					sanitizedVals.push(colMeta?.notnull ? '' : null);
				} else {
					hasBlobLiteral = true;
					sanitizedVals.push(bin);
				}
			} else if (typeof val === 'string' && Buffer.byteLength(val, 'utf8') > D1_MAX_CELL_BYTES) {
				const kb = Math.round(Buffer.byteLength(val, 'utf8') / 1024);
				if (!warnedOversizedCols.has(col)) {
					warnedOversizedCols.add(col);
					warnings.push(
						`Kolom teks besar ${tbl.name}.${col} (hingga ${kb} KB) diringkas di D1 karena batas 1 MB Cloudflare D1 (tetap utuh di Turso).`
					);
				}
				sanitizedVals.push(colMeta?.notnull ? '{}' : null);
			} else {
				if (typeof val === 'string' && Buffer.byteLength(val, 'utf8') > D1_MAX_INLINE_TEXT_BYTES) {
					hasLargeTextParam = true;
				}
				sanitizedVals.push(val);
			}
		}

		if (hasLargeTextParam && !hasBlobLiteral) {
			flush();
			statements.push({
				sql: `${prefix}(${colNames.map(() => '?').join(', ')})${conflictSuffix}`,
				args: sanitizedVals.map((v) => {
					if (v === null || v === undefined) return null;
					if (typeof v === 'boolean') return v ? 1 : 0;
					if (typeof v === 'bigint') return Number(v);
					if (typeof v === 'number' || typeof v === 'string') return v;
					return JSON.stringify(v);
				})
			});
			continue;
		}

		const tuple = `(${sanitizedVals.map(formatSqlLiteral).join(', ')})`;
		if (hasBlobLiteral) {
			flush();
			statements.push(prefix + tuple + conflictSuffix);
			continue;
		}

		if (
			currentTuples.length > 0 &&
			(currentTuples.length >= D1_MAX_ROWS_PER_STMT ||
				currentBytes + tuple.length + 2 > D1_MAX_SQL_BYTES)
		) {
			flush();
		}
		currentTuples.push(tuple);
		currentBytes += tuple.length + 2;
	}
	flush();

	const executeD1Safe = async (stmt: InStatement) => {
		try {
			await target.execute(stmt);
		} catch (err) {
			if (isUniqueConstraintError(err)) {
				const fallback: InStatement =
					typeof stmt === 'string'
						? toReplaceFallbackSql(stmt, conflictSuffix)
						: {
								sql: toReplaceFallbackSql(stmt.sql, conflictSuffix),
								args: stmt.args
							};
				await target.execute(fallback);
				return;
			}
			throw err;
		}
	};

	await runWithConcurrency(statements, D1_CONCURRENCY, executeD1Safe);

	return rows.length;
}

async function deleteStaleRows(
	target: SyncDriver,
	tbl: SourceTableSchema,
	sourceRows: Array<Record<string, unknown>>,
	warnings: string[]
): Promise<number> {
	if (tbl.pkColumns.length !== 1) return 0;
	const pk = tbl.pkColumns[0];

	const sourceKeys = new Set<string>();
	for (const r of sourceRows) {
		if (r[pk] !== null && r[pk] !== undefined) {
			sourceKeys.add(String(r[pk]));
		}
	}

	const targetRes = await target.execute(
		`SELECT ${quoteIdent(pk)} AS k FROM ${quoteIdent(tbl.name)}`
	);
	const staleKeys: Value[] = [];
	for (const r of targetRes.rows) {
		const rawKey = r.k;
		if (rawKey === null || rawKey === undefined) continue;
		const keyStr = String(rawKey);
		if (tbl.name === 'app_meta' && keyStr === TARGET_HASHES_META_KEY) continue;
		if (!sourceKeys.has(keyStr)) {
			staleKeys.push(toLibsqlValue(rawKey));
		}
	}

	if (staleKeys.length === 0) return 0;

	const chunkSize = target.kind === 'd1' ? 80 : 300;
	let deleted = 0;
	for (let i = 0; i < staleKeys.length; i += chunkSize) {
		const part = staleKeys.slice(i, i + chunkSize);
		try {
			if (target.kind === 'd1') {
				const listSql = part.map(formatSqlLiteral).join(', ');
				await target.execute(
					`DELETE FROM ${quoteIdent(tbl.name)} WHERE ${quoteIdent(pk)} IN (${listSql})`
				);
			} else if (target.batch) {
				const placeholders = part.map(() => '?').join(', ');
				await target.batch([
					'PRAGMA defer_foreign_keys = 1',
					{
						sql: `DELETE FROM ${quoteIdent(tbl.name)} WHERE ${quoteIdent(pk)} IN (${placeholders})`,
						args: part
					}
				]);
			}
			deleted += part.length;
		} catch (err) {
			warnings.push(
				`Hapus baris usang di ${tbl.name} dilewati: ${String(err instanceof Error ? err.message : err).slice(0, 120)}`
			);
		}
	}
	return deleted;
}

async function readSourceTableRows(
	sourceClient: Client,
	tbl: SourceTableSchema,
	expectedRowCount: number
): Promise<Array<Record<string, unknown>>> {
	const orderBy = tbl.pkColumns.length
		? ` ORDER BY ${tbl.pkColumns.map(quoteIdent).join(', ')}`
		: '';
	const whereClause =
		tbl.name === 'app_meta'
			? ` WHERE "key" NOT IN ('${TARGET_HASHES_META_KEY}', '${STATUS_META_KEY}')`
			: '';

	const mapRow = (row: Record<string, unknown>) => {
		const obj: Record<string, unknown> = {};
		for (const col of tbl.columns) {
			obj[col.name] = row[col.name];
		}
		return obj;
	};

	try {
		const res = await sourceClient.execute(
			`SELECT * FROM ${quoteIdent(tbl.name)}${whereClause}${orderBy}`
		);
		return res.rows.map((r) => mapRow(r as unknown as Record<string, unknown>));
	} catch (err) {
		if (!isResponseTooLargeError(err)) throw err;
		// Paginate row-by-row for tables containing multi-MB rows (e.g., packages.payload_json).
		const rows: Array<Record<string, unknown>> = [];
		const limit = Math.max(expectedRowCount, 1);
		for (let offset = 0; offset < limit; offset += 1) {
			const pageRes = await sourceClient.execute(
				`SELECT * FROM ${quoteIdent(tbl.name)}${whereClause}${orderBy} LIMIT 1 OFFSET ${offset}`
			);
			if (pageRes.rows.length === 0) break;
			rows.push(mapRow(pageRes.rows[0] as unknown as Record<string, unknown>));
		}
		return rows;
	}
}

async function syncSingleTarget(
	sourceClient: Client,
	schemas: SourceTableSchema[],
	metaCache: Map<string, SourceTableMeta>,
	rowsCache: Map<string, Array<Record<string, unknown>>>,
	target: SyncDriver,
	force: boolean
): Promise<BackupTargetResult> {
	const startedAt = new Date().toISOString();
	const t0 = Date.now();
	const warnings: string[] = [];

	let syncedTables = 0;
	let unchangedTables = 0;
	let rowsWritten = 0;
	let rowsDeleted = 0;
	let schemaCreatedTables = 0;
	let schemaAddedColumns = 0;

	try {
		const schemaStats = await ensureTargetSchema(target, schemas, warnings);
		schemaCreatedTables = schemaStats.createdTables;
		schemaAddedColumns = schemaStats.addedColumns;

		const prevHashes = force ? {} : await readTargetHashes(target);
		const nextHashes: Record<string, string> = { ...prevHashes };
		const tablesToSync: SourceTableSchema[] = [];

		// Identify changed tables using zero-payload SQL signatures.
		await runWithConcurrency(schemas, 6, async (tbl) => {
			let meta = metaCache.get(tbl.name);
			if (!meta) {
				meta = await computeSourceTableMeta(sourceClient, tbl);
				metaCache.set(tbl.name, meta);
			}

			let needSync = force || prevHashes[tbl.name] !== meta.signature;
			if (!needSync) {
				try {
					const countSql =
						tbl.name === 'app_meta'
							? `SELECT COUNT(*) AS c FROM "app_meta" WHERE "key" NOT IN ('${TARGET_HASHES_META_KEY}', '${STATUS_META_KEY}')`
							: `SELECT COUNT(*) AS c FROM ${quoteIdent(tbl.name)}`;
					const cRes = await target.execute(countSql);
					const targetCount = Number(cRes.rows[0]?.c ?? -1);
					if (targetCount !== meta.rowCount) {
						needSync = true;
					}
				} catch {
					needSync = true;
				}
			}

			if (needSync) {
				tablesToSync.push(tbl);
			} else {
				unchangedTables += 1;
			}
		});

		// Re-sort changed tables strictly in parent->child FK order.
		const rankMap = new Map(schemas.map((t, i) => [t.name, i]));
		tablesToSync.sort((a, b) => (rankMap.get(a.name) ?? 0) - (rankMap.get(b.name) ?? 0));

		// Pre-load rows for changed tables only.
		for (const tbl of tablesToSync) {
			if (!rowsCache.has(tbl.name)) {
				const meta = metaCache.get(tbl.name);
				const rows = await readSourceTableRows(sourceClient, tbl, meta?.rowCount ?? 0);
				rowsCache.set(tbl.name, rows);
			}
		}

		// Pass 0 (child -> parent): delete stale rows before upserts to prevent secondary UNIQUE collisions.
		for (const tbl of [...tablesToSync].reverse()) {
			const rows = rowsCache.get(tbl.name) ?? [];
			rowsDeleted += await deleteStaleRows(target, tbl, rows, warnings);
		}

		// Pass 1 (parent -> child): safe ON CONFLICT UPSERT of all changed tables.
		for (const tbl of tablesToSync) {
			const rows = rowsCache.get(tbl.name) ?? [];
			if (target.kind === 'turso') {
				rowsWritten += await syncTableRowsToTurso(target, tbl, rows);
			} else {
				rowsWritten += await syncTableRowsToD1(target, tbl, rows, warnings);
			}
			const meta = metaCache.get(tbl.name);
			if (meta) nextHashes[tbl.name] = meta.signature;
			syncedTables += 1;
		}

		if (syncedTables > 0 || force) {
			await writeTargetHashes(target, nextHashes);
		}

		return {
			target: target.kind,
			ok: true,
			host: target.host,
			startedAt,
			finishedAt: new Date().toISOString(),
			durationMs: Date.now() - t0,
			totalTables: schemas.length,
			syncedTables,
			unchangedTables,
			schemaCreatedTables,
			schemaAddedColumns,
			rowsWritten,
			rowsDeleted,
			warnings
		};
	} catch (err) {
		return {
			target: target.kind,
			ok: false,
			host: target.host,
			startedAt,
			finishedAt: new Date().toISOString(),
			durationMs: Date.now() - t0,
			totalTables: schemas.length,
			syncedTables,
			unchangedTables,
			schemaCreatedTables,
			schemaAddedColumns,
			rowsWritten,
			rowsDeleted,
			warnings,
			error: err instanceof Error ? err.message : String(err)
		};
	} finally {
		target.close();
	}
}

function createTargetDriver(kind: BackupTargetName): SyncDriver | { error: string; host: string } {
	const cfg = getBackupConfigOverview();
	if (kind === 'turso') {
		if (!cfg.targets.turso.configured) {
			return {
				error: cfg.targets.turso.reason ?? 'Target Turso belum dikonfigurasi.',
				host: cfg.targets.turso.host
			};
		}
		const url = readEnvVar('BACKUP_DB_URL');
		const authToken = readEnvVar('BACKUP_DB_TOKEN');
		const client = createClient({ url, authToken });
		return {
			kind: 'turso',
			host: cfg.targets.turso.host,
			execute: (stmt) => client.execute(stmt) as never,
			batch: (stmts) => client.batch(stmts),
			close: () => client.close()
		};
	}

	if (!cfg.targets.d1.configured) {
		return {
			error: cfg.targets.d1.reason ?? 'Target Cloudflare D1 belum dikonfigurasi.',
			host: cfg.targets.d1.host
		};
	}
	const url = readEnvVar('CLOUDFLARE_API_URL');
	const token = readEnvVar('CLOUDFLARE_API_TOKEN');
	const client = createD1HttpClient({ url, token });
	return {
		kind: 'd1',
		host: cfg.targets.d1.host,
		execute: (stmt) => client.execute(stmt) as never,
		close: () => client.close()
	};
}

export async function loadStoredBackupStatus(): Promise<StoredBackupStatus> {
	try {
		const row = await db.query.tableAppMeta.findFirst({
			where: eq(tableAppMeta.key, STATUS_META_KEY)
		});
		if (row?.value) {
			const parsed = JSON.parse(row.value) as StoredBackupStatus;
			if (parsed && typeof parsed === 'object') {
				return {
					lastRun: parsed.lastRun ?? null,
					lastByTarget: parsed.lastByTarget ?? {},
					history: Array.isArray(parsed.history) ? parsed.history : []
				};
			}
		}
	} catch (err) {
		console.warn('[backup-sync] gagal membaca status backup:', err);
	}
	return { lastRun: null, lastByTarget: {}, history: [] };
}

async function saveStoredBackupStatus(summary: BackupRunSummary): Promise<void> {
	try {
		const prev = await loadStoredBackupStatus();
		const lastByTarget: Partial<Record<BackupTargetName, BackupTargetResult>> = {
			...prev.lastByTarget
		};
		const targetsRun: BackupTargetName[] = [];
		let totalWritten = 0;

		for (const key of ['turso', 'd1'] as const) {
			const res = summary.results[key];
			if (res) {
				lastByTarget[key] = res;
				targetsRun.push(key);
				totalWritten += res.rowsWritten;
			}
		}

		const next: StoredBackupStatus = {
			lastRun: summary,
			lastByTarget,
			history: [
				{
					runId: summary.runId,
					trigger: summary.trigger,
					finishedAt: summary.finishedAt,
					durationMs: summary.durationMs,
					ok: summary.ok,
					targets: targetsRun,
					rowsWritten: totalWritten
				},
				...prev.history
			].slice(0, MAX_HISTORY_ITEMS)
		};

		const now = new Date().toISOString();
		await db
			.insert(tableAppMeta)
			.values({ key: STATUS_META_KEY, value: JSON.stringify(next), createdAt: now, updatedAt: now })
			.onConflictDoUpdate({
				target: tableAppMeta.key,
				set: { value: JSON.stringify(next), updatedAt: now }
			});
	} catch (err) {
		console.warn('[backup-sync] gagal menyimpan status backup:', err);
	}
}

export async function runCloudDatabaseBackup(options: {
	targets: BackupTargetName[];
	trigger: 'cron' | 'manual' | 'cli';
	force?: boolean;
}): Promise<BackupRunSummary> {
	const startedAt = new Date().toISOString();
	const t0 = Date.now();
	const runId = `bk-${Date.now().toString(36)}`;
	const sourceClient = getRawClient(db.$client);
	const schemas = await readSourceSchema(sourceClient);
	const metaCache = new Map<string, SourceTableMeta>();
	const rowsCache = new Map<string, Array<Record<string, unknown>>>();

	const results: Partial<Record<BackupTargetName, BackupTargetResult>> = {};
	let allOk = true;

	for (const kind of options.targets) {
		const driverOrErr = createTargetDriver(kind);
		if ('error' in driverOrErr) {
			const now = new Date().toISOString();
			results[kind] = {
				target: kind,
				ok: false,
				skipped: true,
				reason: driverOrErr.error,
				host: driverOrErr.host,
				startedAt: now,
				finishedAt: now,
				durationMs: 0,
				totalTables: schemas.length,
				syncedTables: 0,
				unchangedTables: 0,
				schemaCreatedTables: 0,
				schemaAddedColumns: 0,
				rowsWritten: 0,
				rowsDeleted: 0,
				warnings: [],
				error: driverOrErr.error
			};
			allOk = false;
			continue;
		}

		const res = await syncSingleTarget(
			sourceClient,
			schemas,
			metaCache,
			rowsCache,
			driverOrErr,
			Boolean(options.force)
		);
		results[kind] = res;
		if (!res.ok) allOk = false;
	}

	const summary: BackupRunSummary = {
		runId,
		trigger: options.trigger,
		startedAt,
		finishedAt: new Date().toISOString(),
		durationMs: Date.now() - t0,
		ok: allOk,
		results
	};

	await saveStoredBackupStatus(summary);
	return summary;
}
