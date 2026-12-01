import { env } from '$env/dynamic/private';
import path from 'node:path';
import fs from 'node:fs';
import { type Client } from '@libsql/client';
import { drizzle } from 'drizzle-orm/libsql/node';
import * as schema from './schema';
import { createD1HttpClient } from './d1-client';

function loadDotEnvIfPresent() {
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

export function isD1Runtime(): boolean {
	return true;
}

function createClientInstance(): Client {
	const url = (process.env.CLOUDFLARE_API_URL || env.CLOUDFLARE_API_URL || '').trim();
	const token = (process.env.CLOUDFLARE_API_TOKEN || env.CLOUDFLARE_API_TOKEN || '').trim();
	if (!url || !token) {
		throw new Error(
			'Konfigurasi Cloudflare D1 belum lengkap: set CLOUDFLARE_API_URL dan CLOUDFLARE_API_TOKEN.'
		);
	}

	console.info(`[db] connecting directly to Cloudflare D1 (${url})...`);
	return createD1HttpClient({ url, token });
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
		console.info('[db] reloaded Cloudflare D1 client and drizzle instance');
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
