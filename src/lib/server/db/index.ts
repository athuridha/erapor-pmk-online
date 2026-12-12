import { env } from '$env/dynamic/private';
import path from 'node:path';
import fs from 'node:fs';
import { createClient, type Client } from '@libsql/client';
import { drizzle } from 'drizzle-orm/libsql/node';
import * as schema from './schema';
import { createD1HttpClient } from './d1-client';

function loadDotEnvIfPresent() {
	if (process.env.VERCEL === '1') return;
	try {
		const envPath = path.resolve(process.cwd(), '.env');
		if (!fs.existsSync(envPath)) return;
		const raw = fs.readFileSync(envPath, 'utf8');
		for (const line of raw.split(/\r?\n/)) {
			const m = line.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*)\s*$/);
			if (!m) continue;
			const key = m[1];
			let val = m[2] ?? '';
			if (
				(val.startsWith('"') && val.endsWith('"')) ||
				(val.startsWith("'") && val.endsWith("'"))
			) {
				val = val.slice(1, -1);
			}
			if (!process.env[key]) {
				process.env[key] = val;
			}
		}
	} catch (e) {
		console.warn('[db] failed to read .env file:', e);
	}
}

loadDotEnvIfPresent();

const clientKey = '__eraporPmkD1Client';

export type DbDriver = 'd1' | 'turso';

function readEnv(key: string): string {
	return (process.env[key] || (env as Record<string, string | undefined>)[key] || '').trim();
}

export function readTursoConfig(): { url: string; authToken: string } | null {
	const url = readEnv('TURSO_DATABASE_URL');
	if (!url) return null;
	return { url, authToken: readEnv('TURSO_AUTH_TOKEN') };
}

function readD1Config(): { url: string; token: string } | null {
	const url = readEnv('CLOUDFLARE_API_URL');
	const token = readEnv('CLOUDFLARE_API_TOKEN');
	if (!url || !token) return null;
	return { url, token };
}

/**
 * Driver aktif. `DB_DRIVER` (d1|turso) menang; tanpa itu Turso dipakai bila
 * kredensialnya lengkap, lalu D1. Kredensial cadangan memakai prefiks
 * BACKUP_DB_* supaya tidak pernah ikut terdeteksi di sini.
 */
export function dbDriver(): DbDriver | null {
	const forced = readEnv('DB_DRIVER').toLowerCase();
	if (forced === 'turso') return readTursoConfig() ? 'turso' : null;
	if (forced === 'd1') return readD1Config() ? 'd1' : null;
	if (readTursoConfig()) return 'turso';
	if (readD1Config()) return 'd1';
	return null;
}

export function isD1Runtime(): boolean {
	return dbDriver() === 'd1';
}

function createClientInstance(): Client {
	const driver = dbDriver();

	if (driver === 'turso') {
		const cfg = readTursoConfig() as { url: string; authToken: string };
		console.info(`[db] connecting to Turso (${cfg.url})...`);
		return createClient({ url: cfg.url, authToken: cfg.authToken || undefined });
	}

	if (driver === 'd1') {
		const cfg = readD1Config() as { url: string; token: string };
		console.info(`[db] connecting directly to Cloudflare D1 (${cfg.url})...`);
		return createD1HttpClient({ url: cfg.url, token: cfg.token });
	}

	throw new Error(
		'Konfigurasi database belum lengkap: set TURSO_DATABASE_URL + TURSO_AUTH_TOKEN, ' +
			'atau CLOUDFLARE_API_URL + CLOUDFLARE_API_TOKEN (atau pilih lewat DB_DRIVER).'
	);
}

function initClient(): Client {
	const store = globalThis as unknown as Record<string, Client | undefined>;
	const existing = store[clientKey];
	if (existing) return existing;

	const client = createClientInstance();
	store[clientKey] = client;
	return client;
}

type DbInstance = ReturnType<typeof drizzle<typeof schema>>;
let currentClient: Client | null = null;
let currentDb: DbInstance | null = null;

function getDb(): DbInstance {
	if (!currentDb) {
		currentClient = initClient();
		currentDb = drizzle(currentClient, { casing: 'snake_case', schema });
	}
	return currentDb;
}

export async function closeDbClient() {
	const store = globalThis as unknown as Record<string, Client | undefined>;
	delete store[clientKey];
	currentClient = null;
	currentDb = null;
}

export async function reloadDbClient() {
	try {
		await closeDbClient();
		const client = createClientInstance();
		const store = globalThis as unknown as Record<string, Client | undefined>;
		store[clientKey] = client;
		currentClient = client;
		currentDb = drizzle(currentClient, { casing: 'snake_case', schema });
		console.info(`[db] reloaded ${dbDriver() ?? 'unknown'} client and drizzle instance`);
	} catch (e) {
		console.error('[db] failed to reload client', e);
	}
}

const dbProxy = new Proxy(
	{},
	{
		get(_t, prop) {
			const target = getDb() as unknown as Record<string, unknown>;
			const v = target[String(prop)];
			if (typeof v === 'function')
				return (v as unknown as (...args: unknown[]) => unknown).bind(target);
			return v;
		},
		set(_t, prop, value) {
			const target = getDb() as unknown as Record<string, unknown>;
			target[String(prop)] = value;
			return true;
		}
	}
);

export default dbProxy as unknown as DbInstance;
