#!/usr/bin/env node
/**
 * Impor dump SQL (hasil `.dump` SQLite/D1) ke database Turso sebagai cadangan.
 *
 * Sifat:
 *  - idempoten: INSERT ditulis ulang jadi INSERT OR REPLACE, CREATE TABLE jadi
 *    CREATE TABLE IF NOT EXISTS, jadi aman dijalankan berulang.
 *  - tahan FK: urutan tabel diturunkan dari REFERENCES di dump; foreign key
 *    ditunda per batch supaya siklus (pegawai <-> sekolah) tetap bisa masuk.
 *  - statement raksasa (dump ini punya INSERT 6,5 MB) dipecah per beberapa baris
 *    agar tetap di bawah batas request HTTP.
 *
 * Pakai:
 *   pnpm db:turso-import                 # pakai BACKUP_DB_* dari .env
 *   pnpm db:turso-import -- --file=x.sql --dry-run
 */
import fs from 'node:fs';
import path from 'node:path';
import { createClient } from '@libsql/client';

function loadEnvFile() {
	const envPath = path.resolve(process.cwd(), '.env');
	if (!fs.existsSync(envPath)) return;
	for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
		const m = line.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*)\s*$/);
		if (!m) continue;
		const key = m[1];
		let val = m[2] ?? '';
		if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
			val = val.slice(1, -1);
		}
		if (!process.env[key]) process.env[key] = val;
	}
}

function parseArgs(argv) {
	const opts = {
		file: 'backup.sql',
		url: '',
		token: '',
		chunkKb: 256,
		batchKb: 1200,
		batchMax: 150,
		dryRun: false,
		startAt: 0,
		only: null,
		verify: true
	};
	for (const arg of argv) {
		const [k, v] = arg.includes('=') ? arg.split(/=(.*)/s) : [arg, undefined];
		switch (k) {
			case '--file':
				opts.file = v;
				break;
			case '--url':
				opts.url = v;
				break;
			case '--token':
				opts.token = v;
				break;
			case '--chunk-kb':
				opts.chunkKb = Number(v);
				break;
			case '--batch-kb':
				opts.batchKb = Number(v);
				break;
			case '--batch-max':
				opts.batchMax = Number(v);
				break;
			case '--start-at':
				opts.startAt = Number(v);
				break;
			case '--only':
				opts.only = v
					.split(',')
					.map((s) => s.trim())
					.filter(Boolean);
				break;
			case '--dry-run':
				opts.dryRun = true;
				break;
			case '--no-verify':
				opts.verify = false;
				break;
			case '--help':
			case '-h':
				console.log(
					[
						'--file=PATH       dump SQL (default ./backup.sql)',
						'--url / --token   target (default BACKUP_DB_URL / BACKUP_DB_TOKEN)',
						'--chunk-kb=N      maks ukuran satu INSERT hasil pecahan (default 256)',
						'--batch-kb=N      maks ukuran satu batch (default 1200)',
						'--batch-max=N     maks statement per batch (default 150)',
						'--only=a,b        hanya tabel tertentu',
						'--start-at=N      lewati N statement pertama (resume)',
						'--dry-run         hitung & laporkan tanpa menulis',
						'--no-verify       lewati pemeriksaan jumlah baris'
					].join('\n')
				);
				process.exit(0);
				break;
			default:
				throw new Error(`argumen tidak dikenal: ${k}`);
		}
	}
	return opts;
}

/** Pecah teks SQL menjadi statement, menghormati kutipan, komentar, dan trigger. */
function splitStatements(text) {
	const out = [];
	let buf = '';
	let line = 1;
	let startLine = 1;
	let i = 0;
	let quote = null;
	let blockComment = false;
	let lineComment = false;
	let isTrigger = false;

	while (i < text.length) {
		const ch = text[i];

		if (lineComment) {
			buf += ch;
			if (ch === '\n') {
				lineComment = false;
				line++;
			}
			i++;
			continue;
		}
		if (blockComment) {
			buf += ch;
			if (ch === '*' && text[i + 1] === '/') {
				buf += '/';
				i += 2;
				blockComment = false;
				continue;
			}
			if (ch === '\n') line++;
			i++;
			continue;
		}
		if (quote) {
			buf += ch;
			if (ch === quote) {
				if (text[i + 1] === quote) {
					buf += quote;
					i += 2;
					continue;
				}
				quote = null;
			}
			if (ch === '\n') line++;
			i++;
			continue;
		}

		if (ch === '-' && text[i + 1] === '-') {
			lineComment = true;
			buf += '--';
			i += 2;
			continue;
		}
		if (ch === '/' && text[i + 1] === '*') {
			blockComment = true;
			buf += '/*';
			i += 2;
			continue;
		}
		if (ch === "'" || ch === '"' || ch === '`') {
			quote = ch;
			buf += ch;
			i++;
			continue;
		}
		if (ch === ';') {
			// Trigger punya `;` di dalam BEGIN ... END; jangan potong di situ.
			if (isTrigger) {
				const tail = buf.toUpperCase();
				if (!/\bEND\s*$/.test(tail)) {
					buf += ch;
					i++;
					continue;
				}
			}
			const sql = buf.trim();
			if (sql) out.push({ sql, line: startLine });
			buf = '';
			i++;
			startLine = line;
			isTrigger = false;
			continue;
		}

		if (ch === '\n') line++;
		buf += ch;
		i++;
		if (/\bCREATE\s+(TEMP\s+|TEMPORARY\s+)?TRIGGER\b/i.test(buf)) isTrigger = true;
	}

	const tail = buf.trim();
	if (tail) out.push({ sql: tail, line: startLine });
	return out.filter((s) => s.sql && !/^BEGIN TRANSACTION$/i.test(s.sql));
}

function tableOfInsert(sql) {
	const m = sql.match(/^\s*(?:INSERT|REPLACE)(?:\s+OR\s+\w+)?\s+INTO\s+["`[]?([A-Za-z0-9_]+)/i);
	return m ? m[1] : null;
}

function tableOfCreate(sql) {
	const m = sql.match(
		/^\s*CREATE\s+(?:TEMP\s+|TEMPORARY\s+)?TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?["`[]?([A-Za-z0-9_]+)/i
	);
	return m ? m[1] : null;
}

/** Ambil bagian header + daftar tuple `(...)` dari sebuah INSERT. */
function valueTuples(sql) {
	const m = sql.match(/\bVALUES\b/i);
	if (!m) return null;
	const head = sql.slice(0, m.index + m[0].length);
	const body = sql.slice(m.index + m[0].length);

	const tuples = [];
	let depth = 0;
	let quote = null;
	let start = -1;
	for (let i = 0; i < body.length; i++) {
		const ch = body[i];
		if (quote) {
			if (ch === quote) {
				if (body[i + 1] === quote) {
					i++;
					continue;
				}
				quote = null;
			}
			continue;
		}
		if (ch === "'" || ch === '"' || ch === '`') {
			quote = ch;
			continue;
		}
		if (ch === '(') {
			if (depth === 0) start = i;
			depth++;
			continue;
		}
		if (ch === ')') {
			depth--;
			if (depth === 0 && start >= 0) {
				tuples.push(body.slice(start, i + 1));
				start = -1;
			}
		}
	}
	if (!tuples.length) return null;
	return { head, tuples };
}

/** Pecah `INSERT ... VALUES (..),(..)` menjadi beberapa statement berukuran wajar. */
function splitInsert(sql, maxBytes) {
	if (sql.length <= maxBytes) return [sql];
	const tupless = valueTuples(sql);
	if (!tupless) return [sql];
	const { head, tuples } = tupless;

	const out = [];
	let current = [];
	let size = head.length;
	for (const t of tuples) {
		if (current.length && size + t.length > maxBytes) {
			out.push(`${head} ${current.join(',')}`);
			current = [];
			size = head.length;
		}
		current.push(t);
		size += t.length + 1;
	}
	if (current.length) out.push(`${head} ${current.join(',')}`);
	return out;
}

function normalizeStatement(sql) {
	const t = sql.trim();
	if (/^PRAGMA\s+defer_foreign_keys/i.test(t)) return null;
	if (/^PRAGMA\s+foreign_keys/i.test(t)) return null;
	// Penghapus sequence cukup diabaikan: nilai berikutnya tetap dihitung dari max(rowid).
	if (/^DELETE\s+FROM\s+["`[]?sqlite_sequence/i.test(t)) return null;
	if (/^CREATE\s+TABLE\s+(?!IF\s+NOT\s+EXISTS)/i.test(t)) {
		return t.replace(/^(CREATE\s+TABLE)\s+/i, '$1 IF NOT EXISTS ');
	}
	if (/^CREATE\s+(UNIQUE\s+)?INDEX\s+(?!IF\s+NOT\s+EXISTS)/i.test(t)) {
		return t.replace(/^(CREATE\s+(?:UNIQUE\s+)?INDEX)\s+/i, '$1 IF NOT EXISTS ');
	}
	if (/^CREATE\s+TRIGGER\s+(?!IF\s+NOT\s+EXISTS)/i.test(t)) {
		return t.replace(/^(CREATE\s+TRIGGER)\s+/i, '$1 IF NOT EXISTS ');
	}
	if (/^(INSERT|REPLACE)\b/i.test(t)) {
		return t.replace(/^(INSERT|REPLACE)(\s+OR\s+\w+)?\s+INTO\s+/i, 'INSERT OR REPLACE INTO ');
	}
	return t;
}

/** Urutkan tabel agar induk lebih dulu; siklus dibiarkan apa adanya. */
function orderTables(statements, tableOrderHint) {
	const tables = [];
	const deps = new Map();
	for (const { sql } of statements) {
		const t = tableOfCreate(sql);
		if (!t) continue;
		tables.push(t);
		const refs = new Set();
		for (const m of sql.matchAll(/REFERENCES\s+["`[]?([A-Za-z0-9_]+)/gi)) {
			if (m[1].toLowerCase() !== t.toLowerCase()) refs.add(m[1]);
		}
		deps.set(t, refs);
	}
	const ordered = [];
	const state = new Map();
	const visit = (t, trail) => {
		const s = state.get(t);
		if (s === 'done') return;
		if (s === 'visiting') return; // siklus: biarkan, ditangani defer_foreign_keys
		state.set(t, 'visiting');
		for (const d of deps.get(t) ?? []) {
			if (deps.has(d)) visit(d, [...trail, t]);
		}
		state.set(t, 'done');
		ordered.push(t);
	};
	const base = tableOrderHint?.length ? tableOrderHint.filter((t) => deps.has(t)) : tables;
	for (const t of base) visit(t, []);
	for (const t of tables) visit(t, []);
	return ordered;
}

async function main() {
	loadEnvFile();
	const opts = parseArgs(process.argv.slice(2));
	const url = opts.url || process.env.BACKUP_DB_URL || '';
	const token = opts.token || process.env.BACKUP_DB_TOKEN || '';
	if (!opts.dryRun && (!url || !token)) {
		throw new Error('Set BACKUP_DB_URL dan BACKUP_DB_TOKEN (atau pakai --url/--token).');
	}
	if (!fs.existsSync(opts.file)) throw new Error(`file dump tidak ditemukan: ${opts.file}`);

	const started = Date.now();
	const raw = fs.readFileSync(opts.file, 'utf8');
	console.log(`dump: ${opts.file} (${(raw.length / 1024 / 1024).toFixed(1)} MB)`);

	const parsed = splitStatements(raw);
	const works = [];
	let skipped = 0;
	let dropped = 0;
	for (const st of parsed) {
		const table = tableOfInsert(st.sql) ?? tableOfCreate(st.sql);
		if (opts.only && table && !opts.only.includes(table)) {
			skipped++;
			continue;
		}
		const norm = normalizeStatement(st.sql);
		if (!norm) {
			dropped++;
			continue;
		}
		const before = /^INSERT|^REPLACE/i.test(norm) ? valueTuples(norm) : null;
		const rowCount = before ? before.tuples.length : 0;
		for (const piece of /^INSERT|^REPLACE/i.test(norm)
			? splitInsert(norm, opts.chunkKb * 1024)
			: [norm]) {
			works.push({ sql: piece, table, line: st.line, rows: rowCount });
		}
	}

	const creates = works.filter((w) => /^CREATE/i.test(w.sql));
	const inserts = works.filter((w) => /^INSERT/i.test(w.sql));
	const others = works.filter((w) => !/^(CREATE|INSERT)/i.test(w.sql));
	console.log(
		`statement: ${parsed.length} → ${works.length} (create ${creates.length}, insert ${inserts.length}, lain ${others.length})` +
			(skipped ? `, dilewati ${skipped} (--only)` : '') +
			(dropped ? `, pragma dibuang ${dropped}` : '')
	);

	// CREATE dulu (urut dependensi), lalu INSERT (urut dependensi), lalu sisanya.
	const hint = orderTables(creates.length ? creates : works, null);
	const rank = new Map(hint.map((t, i) => [t, i]));
	const byRank = (a, b) => (rank.get(a.table) ?? 1e9) - (rank.get(b.table) ?? 1e9);
	const plan = [...creates.sort(byRank), ...inserts.sort(byRank), ...others];

	const expected = new Map();
	for (const w of inserts) {
		if (!w.table) continue;
		expected.set(w.table, (expected.get(w.table) ?? 0) + w.rows);
	}

	if (opts.dryRun) {
		const tupless = works.reduce((s, w) => s + (w.rows ?? 0), 0);
		console.log(`\n[DRY RUN] total baris dalam dump: ${tupless}`);
		console.log('perkiraan baris per tabel:');
		for (const [t, n] of [...expected.entries()].sort()) console.log(`  ${t}: ${n}`);
		const totalBytes = plan.reduce((s, w) => s + w.sql.length, 0);
		console.log(`\ntotal payload: ${(totalBytes / 1024 / 1024).toFixed(1)} MB`);
		return;
	}

	const client = createClient({ url, authToken: token });
	let done = opts.startAt;
	const failures = [];

	const sendBatch = async (batch) => {
		try {
			await client.batch([{ sql: 'PRAGMA defer_foreign_keys = 1' }, ...batch.map((b) => b.sql)]);
			return true;
		} catch (err) {
			if (batch.length === 1) {
				const only = batch[0];
				failures.push({
					table: only.table,
					line: only.line,
					error: String(err.message).slice(0, 300)
				});
				console.error(
					`  ✗ gagal L${only.line} [${only.table}]: ${String(err.message).slice(0, 160)}`
				);
				return false;
			}
			const mid = Math.ceil(batch.length / 2);
			await sendBatch(batch.slice(0, mid));
			await sendBatch(batch.slice(mid));
			return true;
		}
	};

	const queue = plan.slice(opts.startAt);
	let batch = [];
	let batchBytes = 0;
	const total = plan.length;

	const flush = async () => {
		if (!batch.length) return;
		await sendBatch(batch);
		done += batch.length;
		batch = [];
		batchBytes = 0;
		const pct = ((done / total) * 100).toFixed(1);
		const elapsed = (Date.now() - started) / 1000;
		const eta = done > 0 ? (elapsed / done) * (total - done) : 0;
		process.stdout.write(
			`\r  ${done}/${total} (${pct}%)  ${elapsed.toFixed(0)}s  sisa ~${eta.toFixed(0)}s   `
		);
	};

	for (const item of queue) {
		batch.push(item);
		batchBytes += item.sql.length;
		if (batch.length >= opts.batchMax || batchBytes >= opts.batchKb * 1024) await flush();
	}
	await flush();
	process.stdout.write('\n');

	if (failures.length) {
		console.error(`\n${failures.length} statement gagal:`);
		for (const f of failures.slice(0, 20)) console.error(`  L${f.line} [${f.table}] ${f.error}`);
	}

	if (opts.verify && !failures.length) {
		console.log('\nverifikasi jumlah baris:');
		let bad = 0;
		for (const [table, n] of [...expected.entries()].sort()) {
			const res = await client.execute(`SELECT COUNT(*) AS c FROM "${table}"`);
			const got = Number(res.rows[0].c);
			const ok = got >= n;
			if (!ok) bad++;
			console.log(`  ${ok ? '✓' : '✗'} ${table}: ${got} baris (dump ${n})`);
		}
		if (bad) console.log(`\n${bad} tabel kurang dari isi dump.`);
	}

	client.close();
	console.log(`\nselesai dalam ${((Date.now() - started) / 1000).toFixed(1)} detik.`);
	if (failures.length) process.exitCode = 1;
}

main().catch((e) => {
	console.error('gagal:', e.message);
	process.exitCode = 1;
});
