import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { and, desc, eq, gte, lt, sql } from 'drizzle-orm';
import db from '$lib/server/db';
import {
	tableBukuTamuSettings,
	tableBukuTamuUnlockSession,
	tableLoginAttempt
} from '$lib/server/db/schema';
import { cookieNames } from '$lib/utils';
import type { Cookies } from '@sveltejs/kit';

const KEY_LENGTH = 64;
const SALT_BYTES = 16;
const UNLOCK_WINDOW_MS = 10 * 60 * 1000;
const MAX_SESSION_ATTEMPTS = 5;
const MAX_IP_ATTEMPTS = 100;
const UNLOCK_SESSION_MS = 8 * 60 * 60 * 1000;
const ATTEMPT_COOKIE = 'erapor-pmk-buku-tamu-attempt';

interface BukuTamuSettingsRow {
	id: number;
	sekolahId: number;
	passkeyHash: string | null;
	passkeySalt: string | null;
}

function hashPasskey(passkey: string, salt?: string) {
	const resolvedSalt = salt ?? randomBytes(SALT_BYTES).toString('hex');
	const derived = scryptSync(passkey, resolvedSalt, KEY_LENGTH);
	return { hash: derived.toString('hex'), salt: resolvedSalt };
}

export function verifyPasskey(passkey: string, hash: string, salt: string) {
	try {
		const derived = scryptSync(passkey, salt, KEY_LENGTH);
		return timingSafeEqual(Buffer.from(hash, 'hex'), derived);
	} catch {
		return false;
	}
}

/**
 * Resolve the sekolah to scope the passkey to. Public /tamu requests have no
 * authenticated user (so `locals.sekolah` is unset) — fall back to the first
 * sekolah, mirroring `resolveSekolahContext` in the buku-tamu API.
 */
export async function resolveBukuTamuSekolahId(sekolahId?: number | null): Promise<number | null> {
	if (sekolahId) return sekolahId;
	const sekolah = await db.query.tableSekolah.findFirst({
		columns: { id: true }
	});
	return sekolah?.id ?? null;
}

export async function getBukuTamuSettings(sekolahId: number): Promise<BukuTamuSettingsRow | null> {
	const row = await db.query.tableBukuTamuSettings.findFirst({
		where: eq(tableBukuTamuSettings.sekolahId, sekolahId)
	});
	return (row as BukuTamuSettingsRow | undefined) ?? null;
}

export async function isBukuTamuPasskeySet(sekolahId: number): Promise<boolean> {
	const row = await getBukuTamuSettings(sekolahId);
	return Boolean(row?.passkeyHash && row?.passkeySalt);
}

/** True when the visitor may use the guest book: no passkey configured, or the unlock cookie is valid. */
export async function isBukuTamuUnlocked(cookies: Cookies, sekolahId: number): Promise<boolean> {
	const row = await getBukuTamuSettings(sekolahId);
	if (!row?.passkeyHash || !row?.passkeySalt) return true;
	const token = cookies.get(cookieNames.BUKU_TAMU_PASS) ?? null;
	if (!token) return false;
	const session = await db.query.tableBukuTamuUnlockSession.findFirst({
		where: and(
			eq(tableBukuTamuUnlockSession.sekolahId, sekolahId),
			eq(tableBukuTamuUnlockSession.tokenHash, hashToken(token)),
			gte(tableBukuTamuUnlockSession.expiresAt, new Date().toISOString())
		)
	});
	return Boolean(session);
}

export async function getBukuTamuGateState(cookies: Cookies, sekolahId: number | null) {
	if (!sekolahId) return { passkeySet: false, unlocked: true };
	const row = await getBukuTamuSettings(sekolahId);
	const passkeySet = Boolean(row?.passkeyHash && row?.passkeySalt);
	if (!passkeySet) return { passkeySet: false, unlocked: true };
	const token = cookies.get(cookieNames.BUKU_TAMU_PASS) ?? null;
	if (!token) return { passkeySet, unlocked: false };
	const session = await db.query.tableBukuTamuUnlockSession.findFirst({
		where: and(
			eq(tableBukuTamuUnlockSession.sekolahId, sekolahId),
			eq(tableBukuTamuUnlockSession.tokenHash, hashToken(token)),
			gte(tableBukuTamuUnlockSession.expiresAt, new Date().toISOString())
		)
	});
	return { passkeySet, unlocked: Boolean(session) };
}

export async function setBukuTamuPasskey(sekolahId: number, passkey: string | null) {
	const now = new Date().toISOString();
	const existing = await getBukuTamuSettings(sekolahId);
	await db
		.delete(tableBukuTamuUnlockSession)
		.where(eq(tableBukuTamuUnlockSession.sekolahId, sekolahId));
	if (!passkey) {
		if (existing) {
			await db.delete(tableBukuTamuSettings).where(eq(tableBukuTamuSettings.id, existing.id));
		}
		return;
	}
	const { hash, salt } = hashPasskey(passkey);
	if (existing) {
		await db
			.update(tableBukuTamuSettings)
			.set({ passkeyHash: hash, passkeySalt: salt, unlockToken: null, updatedAt: now })
			.where(eq(tableBukuTamuSettings.id, existing.id));
	} else {
		await db.insert(tableBukuTamuSettings).values({
			sekolahId,
			passkeyHash: hash,
			passkeySalt: salt,
			createdAt: now,
			updatedAt: now
		});
	}
}

export function applyBukuTamuUnlockCookie(cookies: Cookies, token: string, secure: boolean) {
	cookies.set(cookieNames.BUKU_TAMU_PASS, token, {
		path: '/',
		httpOnly: true,
		sameSite: 'lax',
		secure,
		maxAge: UNLOCK_SESSION_MS / 1000
	});
}

function hashToken(value: string): string {
	return createHash('sha256').update(value).digest('hex');
}

export function ensureBukuTamuAttemptCookie(cookies: Cookies, secure: boolean): string {
	const current = cookies.get(ATTEMPT_COOKIE);
	if (current && /^[A-Za-z0-9_-]{32,64}$/.test(current)) return current;
	const token = randomBytes(32).toString('base64url');
	cookies.set(ATTEMPT_COOKIE, token, {
		path: '/tamu',
		httpOnly: true,
		sameSite: 'lax',
		secure,
		maxAge: 30 * 24 * 60 * 60
	});
	return token;
}

export async function issueBukuTamuUnlockToken(sekolahId: number): Promise<string> {
	const token = randomBytes(32).toString('base64url');
	const now = new Date();
	await db.insert(tableBukuTamuUnlockSession).values({
		sekolahId,
		tokenHash: hashToken(token),
		expiresAt: new Date(now.getTime() + UNLOCK_SESSION_MS).toISOString(),
		createdAt: now.toISOString()
	});
	await db
		.delete(tableBukuTamuUnlockSession)
		.where(lt(tableBukuTamuUnlockSession.expiresAt, now.toISOString()))
		.catch(() => {});
	return token;
}

function attemptKeys(sekolahId: number, ip: string, sessionToken: string) {
	return {
		session: `buku-tamu:${sekolahId}:${hashToken(sessionToken)}`,
		ip: `buku-tamu-ip:${sekolahId}:${hashToken(ip)}`
	};
}

function windowStart() {
	return new Date(Date.now() - UNLOCK_WINDOW_MS).toISOString();
}

async function countFailedAttempts(column: 'username' | 'ipAddress', key: string): Promise<number> {
	const field = column === 'username' ? tableLoginAttempt.username : tableLoginAttempt.ipAddress;
	const rows = await db
		.select({ count: sql<number>`count(*)` })
		.from(tableLoginAttempt)
		.where(
			and(
				eq(tableLoginAttempt.succeeded, false),
				gte(tableLoginAttempt.createdAt, windowStart()),
				eq(field, key)
			)
		);
	return Number(rows[0]?.count ?? 0);
}

async function retryAfterForAttempts(
	column: 'username' | 'ipAddress',
	key: string,
	threshold: number
): Promise<number> {
	const field = column === 'username' ? tableLoginAttempt.username : tableLoginAttempt.ipAddress;
	const rows = await db.query.tableLoginAttempt.findMany({
		where: and(
			eq(tableLoginAttempt.succeeded, false),
			gte(tableLoginAttempt.createdAt, windowStart()),
			eq(field, key)
		),
		orderBy: desc(tableLoginAttempt.createdAt),
		limit: threshold,
		columns: { createdAt: true }
	});
	const oldestCounted = rows[threshold - 1];
	if (!oldestCounted) return 60;
	const unlockAt = new Date(oldestCounted.createdAt).getTime() + UNLOCK_WINDOW_MS;
	return Math.max(1, Math.ceil((unlockAt - Date.now()) / 1000));
}

export async function checkUnlockBlocked(
	sekolahId: number,
	ip: string,
	sessionToken: string
): Promise<{ blocked: boolean; retryAfterSeconds?: number }> {
	const keys = attemptKeys(sekolahId, ip, sessionToken);
	const sessionFailures = await countFailedAttempts('username', keys.session);
	if (sessionFailures >= MAX_SESSION_ATTEMPTS) {
		return {
			blocked: true,
			retryAfterSeconds: await retryAfterForAttempts('username', keys.session, MAX_SESSION_ATTEMPTS)
		};
	}
	const ipFailures = await countFailedAttempts('ipAddress', keys.ip);
	if (ipFailures >= MAX_IP_ATTEMPTS) {
		return {
			blocked: true,
			retryAfterSeconds: await retryAfterForAttempts('ipAddress', keys.ip, MAX_IP_ATTEMPTS)
		};
	}
	return { blocked: false };
}

/** Atomically reserve one durable attempt slot before running scrypt. */
export async function reserveUnlockAttempt(
	sekolahId: number,
	ip: string,
	sessionToken: string
): Promise<number | null> {
	const keys = attemptKeys(sekolahId, ip, sessionToken);
	const now = new Date().toISOString();
	const since = windowStart();
	const result = await db.$client.execute({
		sql: `INSERT INTO login_attempt
			(username, ip_address, succeeded, completed, created_at, updated_at)
			SELECT ?, ?, 0, 0, ?, ?
			WHERE (SELECT COUNT(*) FROM login_attempt
				WHERE succeeded = 0 AND username = ? AND created_at >= ?) < ?
			AND (SELECT COUNT(*) FROM login_attempt
				WHERE succeeded = 0 AND ip_address = ? AND created_at >= ?) < ?
			RETURNING id`,
		args: [
			keys.session,
			keys.ip,
			now,
			now,
			keys.session,
			since,
			MAX_SESSION_ATTEMPTS,
			keys.ip,
			since,
			MAX_IP_ATTEMPTS
		]
	});
	const id = result.rows[0]?.id;
	return id == null ? null : Number(id);
}

export async function completeUnlockAttempt(id: number, succeeded: boolean): Promise<void> {
	await db
		.update(tableLoginAttempt)
		.set({ succeeded, completed: true, updatedAt: new Date().toISOString() })
		.where(eq(tableLoginAttempt.id, id));
}
