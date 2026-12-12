import { readFile, writeFile, rename, mkdir } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { networkInterfaces } from 'node:os';
import { env } from '$env/dynamic/private';
import { dataRoot } from '$lib/server/data-dirs';

// Use the shared user-data root (ERAPOR_PMK_DATA_DIR -> LOCALAPPDATA\erapor-pmk-data
// on Windows -> <cwd>/data), so trusted origins persist across upgrades.
const dataDir = dataRoot();

const ORIGINS_FILE = join(dataDir, 'csrf-origins.txt');
const CACHE_TTL = 5_000; // ms

let cache: { set: Set<string>; fileExists: boolean; updatedAt: number } | null = null;

function normalizeOrigin(value: string | null | undefined): string | undefined {
	if (!value) return undefined;
	try {
		const origin = new URL(value).origin.toLowerCase();
		if (!origin.startsWith('http:') && !origin.startsWith('https:')) return undefined;
		return origin;
	} catch {
		return undefined;
	}
}

async function readFileOrigins(): Promise<{ set: Set<string>; fileExists: boolean }> {
	try {
		const raw = await readFile(ORIGINS_FILE, { encoding: 'utf8' });
		const entries = raw
			.split(/[,\n\r]+/) // allow CSV or newline separated
			.map((s) => s.trim())
			.filter(Boolean)
			.map((s) => normalizeOrigin(s))
			.filter((s): s is string => Boolean(s));
		return { set: new Set(entries), fileExists: true };
	} catch {
		// file may not exist or unreadable; treat as empty
		return { set: new Set(), fileExists: false };
	}
}

export async function getFileTrustedOrigins(): Promise<Set<string>> {
	const now = Date.now();
	if (cache && now - cache.updatedAt < CACHE_TTL) return cache.set;

	const file = await readFileOrigins();
	cache = { ...file, updatedAt: now };
	return file.set;
}

export async function writeFileTrustedOrigins(origins: string[]): Promise<void> {
	const normalized: string[] = [];
	for (const o of origins) {
		const n = normalizeOrigin(o);
		if (!n) throw new Error(`Invalid origin: ${o}`);
		normalized.push(n);
	}

	const out = normalized.join(',');
	const tmp = `${ORIGINS_FILE}.tmp`;
	// ensure parent directory exists (create if necessary)
	try {
		await mkdir(dirname(ORIGINS_FILE), { recursive: true });
	} catch {
		// ignore mkdir errors (will surface on write)
	}
	await writeFile(tmp, out, { encoding: 'utf8' });
	await rename(tmp, ORIGINS_FILE);
	// update cache immediately
	cache = { set: new Set(normalized), fileExists: true, updatedAt: Date.now() };
}

export async function readCombinedOriginsFromEnvAndFile(): Promise<Set<string>> {
	const envRaw = env.ERAPOR_PMK_CSRF_TRUSTED_ORIGINS || '';
	const envEntries = envRaw
		.split(',')
		.map((s) => s.trim())
		.filter(Boolean)
		.map((s) => normalizeOrigin(s))
		.filter((s): s is string => Boolean(s));

	const fileSet = await getFileTrustedOrigins();
	// Use the same data-root file that the settings page writes.
	const primary = cache?.fileExists ? new Set<string>(fileSet) : new Set<string>(envEntries);

	if (env.ERAPOR_PMK_AUTO_TRUST_LAN === 'true') {
		const port = (env.ERAPOR_PMK_PORT || env.PORT || '3000').toString();
		const detected = new Set<string>();
		try {
			const nets = networkInterfaces();
			for (const name of Object.keys(nets)) {
				const addrs = nets[name];
				if (!addrs) continue;
				for (const a of addrs) {
					if (a.family !== 'IPv4' || a.internal) continue;
					const ip = a.address;
					detected.add(normalizeOrigin(`http://${ip}:${port}`) ?? '');
					detected.add(normalizeOrigin(`https://${ip}:${port}`) ?? '');
					detected.add(normalizeOrigin(`http://${ip}`) ?? '');
					detected.add(normalizeOrigin(`https://${ip}`) ?? '');
				}
			}
		} catch {
			// ignore detection errors
		}
		const loopbacks = [
			`http://localhost:${port}`,
			`https://localhost:${port}`,
			`http://localhost`,
			`https://localhost`,
			`http://127.0.0.1:${port}`,
			`https://127.0.0.1:${port}`,
			`http://127.0.0.1`,
			`https://127.0.0.1`
		];
		for (const origin of loopbacks) {
			const normalized = normalizeOrigin(origin);
			if (normalized) detected.add(normalized);
		}
		for (const origin of detected) {
			if (origin) primary.add(origin);
		}
	}

	return primary;
}

export { normalizeOrigin };
