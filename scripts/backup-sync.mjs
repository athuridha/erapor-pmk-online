#!/usr/bin/env node
/**
 * Jalankan backup sinkronisasi database aktif ke Turso Cloud dan/atau Cloudflare D1.
 *
 * Pemakaian:
 *   pnpm db:backup-sync                 # backup ke Turso + D1
 *   pnpm db:backup-sync -- --target=turso
 *   pnpm db:backup-sync -- --target=d1 --force
 */
import fs from 'node:fs';
import path from 'node:path';
import { registerHooks } from 'node:module';
import { pathToFileURL } from 'node:url';

const rootDir = process.cwd();

// Load .env before importing DB modules.
const envPath = path.resolve(rootDir, '.env');
if (fs.existsSync(envPath)) {
	for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
		const m = line.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*)\s*$/);
		if (!m) continue;
		let val = m[2].trim();
		if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
			val = val.slice(1, -1);
		}
		if (!process.env[m[1]]) process.env[m[1]] = val;
	}
}

registerHooks({
	resolve(specifier, context, nextResolve) {
		if (specifier === '$env/dynamic/private') {
			return {
				url: 'data:text/javascript,export const env = process.env;',
				shortCircuit: true
			};
		}
		if (specifier.startsWith('$lib/')) {
			const rel = specifier.slice('$lib/'.length);
			const base = path.join(rootDir, 'src/lib', rel);
			for (const candidate of [base + '.ts', base + '.js', path.join(base, 'index.ts')]) {
				if (fs.existsSync(candidate)) {
					return { url: pathToFileURL(candidate).href, shortCircuit: true };
				}
			}
		}
		if (
			(specifier.startsWith('./') || specifier.startsWith('../')) &&
			context.parentURL?.startsWith('file:') &&
			!path.extname(specifier)
		) {
			const parentPath = new URL(context.parentURL).pathname.replace(/^\/([A-Za-z]:)/, '$1');
			const base = path.resolve(path.dirname(parentPath), specifier);
			for (const candidate of [base + '.ts', base + '.js', path.join(base, 'index.ts')]) {
				if (fs.existsSync(candidate)) {
					return { url: pathToFileURL(candidate).href, shortCircuit: true };
				}
			}
		}
		return nextResolve(specifier, context);
	}
});

function parseArgs(argv) {
	let target = 'all';
	let force = false;
	for (const arg of argv) {
		if (arg === '--force') {
			force = true;
		} else if (arg.startsWith('--target=')) {
			target = arg.slice('--target='.length).trim().toLowerCase();
		} else if (arg === '--help' || arg === '-h') {
			console.log('Pakai: pnpm db:backup-sync [-- --target=all|turso|d1] [--force]');
			process.exit(0);
		}
	}
	const targets = target === 'turso' ? ['turso'] : target === 'd1' ? ['d1'] : ['turso', 'd1'];
	return { targets, force };
}

const { targets, force } = parseArgs(process.argv.slice(2));
const mod = await import(
	pathToFileURL(path.join(rootDir, 'src/lib/server/db-backup-sync.ts')).href
);

console.log(`Menjalankan backup database ke: ${targets.join(', ')}${force ? ' (force)' : ''}...`);
const summary = await mod.runCloudDatabaseBackup({
	targets,
	trigger: 'cli',
	force
});

for (const key of targets) {
	const r = summary.results[key];
	if (!r) continue;
	const status = r.ok ? 'OK' : r.skipped ? 'SKIP' : 'GAGAL';
	console.log(
		`[${status}] ${key.toUpperCase()} (${r.host || '-'}) | tabel: ${r.syncedTables} disinkronkan, ${r.unchangedTables} tetap, skema +${r.schemaCreatedTables} tabel/+${r.schemaAddedColumns} kolom | baris: +${r.rowsWritten}/-${r.rowsDeleted} | ${(r.durationMs / 1000).toFixed(2)}s`
	);
	if (r.warnings?.length) {
		for (const w of r.warnings) console.log(`  ! ${w}`);
	}
	if (r.error) {
		console.error(`  x ${r.error}`);
	}
}

console.log(`Selesai (${summary.runId}) dalam ${(summary.durationMs / 1000).toFixed(2)}s.`);
if (!summary.ok) process.exitCode = 1;
