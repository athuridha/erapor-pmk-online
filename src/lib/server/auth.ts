import db from '$lib/server/db';
import { tableAuthSession, tableAuthUser, tablePegawai } from '$lib/server/db/schema';
import { userPermissions } from '../../routes/pengguna/permissions';
import { cookieNames } from '$lib/utils';
import type { Cookies } from '@sveltejs/kit';
import { and, eq, or, sql } from 'drizzle-orm';
import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

const SESSION_TTL_SECONDS = 60 * 60 * 12; // 12 hours
const SESSION_REFRESH_THRESHOLD_SECONDS = 60 * 60 * 2; // refresh token when less than 2 hours remain
const PASSWORD_KEY_LENGTH = 64;
const PASSWORD_SALT_BYTES = 16;

// In-memory session cache — keyed by token hash, TTL 30s.
// Invalidated on delete/refresh so stale data never persists.
const SESSION_CACHE_TTL = 30_000;
const sessionCache = new Map<string, { session: AuthSession; user: AuthUser; expires: number }>();

const defaultAdminAccount = {
	username: 'Admin',
	// Grant all known permissions to the default Admin role/account
	permissions: <UserPermission[]>userPermissions
};

interface SessionMetadata {
	userAgent?: string | null;
	ipAddress?: string | null;
}

interface SessionResolution {
	session: AuthSession;
	user: AuthUser;
	refreshed: boolean;
}

function normalizeUsername(username: string) {
	return username.trim().toLowerCase();
}

function hashToken(token: string) {
	return createHash('sha256').update(token).digest('hex');
}

function nowIso() {
	return new Date().toISOString();
}

export function hashPassword(password: string, salt?: string) {
	const resolvedSalt = salt ?? randomBytes(PASSWORD_SALT_BYTES).toString('hex');
	const derived = scryptSync(password, resolvedSalt, PASSWORD_KEY_LENGTH);
	return { hash: derived.toString('hex'), salt: resolvedSalt };
}

/** Generate an unguessable one-time credential that satisfies the shared policy. */
export function generateTemporaryPassword() {
	return `${randomBytes(24).toString('base64url')}A1`;
}

// New resets last until first use. Keep the deadline on previously issued resets.
export function hashNiyReset(niy: string) {
	const { hash, salt } = hashPassword(niy);
	return { hash: `niy:once:${hash}`, salt };
}

async function verifyLoginPassword(user: typeof tableAuthUser.$inferSelect, password: string) {
	if (!user.passwordHash.startsWith('niy:')) {
		return verifyPassword(password, user.passwordHash, user.passwordSalt);
	}
	const [, validity, hash] = user.passwordHash.split(':');
	if (!user.mustChangePassword || !hash) return false;
	if (validity !== 'once' && !(Number(validity) > Date.now())) return false;
	if (!verifyPassword(password, hash, user.passwordSalt)) return false;

	// Consume the temporary password atomically even across Vercel instances.
	const replacement = hashPassword(generateTemporaryPassword());
	const used = await db
		.update(tableAuthUser)
		.set({ passwordHash: replacement.hash, passwordSalt: replacement.salt })
		.where(
			and(
				eq(tableAuthUser.id, user.id),
				eq(tableAuthUser.passwordHash, user.passwordHash),
				eq(tableAuthUser.mustChangePassword, true)
			)
		)
		.returning({ id: tableAuthUser.id });
	return used.length === 1;
}

export function verifyPassword(password: string, hash: string, salt: string) {
	try {
		const derived = scryptSync(password, salt, PASSWORD_KEY_LENGTH);
		return timingSafeEqual(Buffer.from(hash, 'hex'), derived);
	} catch (error) {
		console.warn('[auth] password verification failed', error);
		return false;
	}
}

export async function ensureDefaultAdmin() {
	const normalized = normalizeUsername(defaultAdminAccount.username);
	// Find any existing admin account. Prefer exact username match, but also
	// accept records that have type='admin' to support renamed accounts.
	const existing = await db.query.tableAuthUser.findFirst({
		where: sql`${tableAuthUser.usernameNormalized} = ${normalized} OR ${tableAuthUser.type} = ${'admin'}`
	});
	// Respect permission changes on an existing admin; startup must not silently
	// restore capabilities an operator deliberately removed.
	if (existing) return existing;

	const initialPassword = process.env.INITIAL_ADMIN_PASSWORD;
	if (
		!initialPassword ||
		initialPassword.length < 16 ||
		!/[A-Za-z]/.test(initialPassword) ||
		!/\d/.test(initialPassword)
	) {
		throw new Error(
			'[auth] Admin belum ada. Atur INITIAL_ADMIN_PASSWORD (minimal 16 karakter, mengandung huruf dan angka) untuk bootstrap pertama.'
		);
	}

	const { hash, salt } = hashPassword(initialPassword);
	const timestamp = nowIso();
	const [created] = await db
		.insert(tableAuthUser)
		.values({
			username: defaultAdminAccount.username,
			usernameNormalized: normalized,
			passwordHash: hash,
			passwordSalt: salt,
			passwordUpdatedAt: timestamp,
			mustChangePassword: true,
			permissions: defaultAdminAccount.permissions,
			type: 'admin',
			createdAt: timestamp,
			updatedAt: timestamp
		})
		.returning();
	return created;
}

export async function authenticateUser(username: string, password: string) {
	const identifier = username.trim();
	const normalized = normalizeUsername(identifier);
	if (!normalized) return null;

	// Admin tetap memakai username. Akun guru juga bisa memakai username lama,
	// lalu dicocokkan ke NIK/NIP pegawai supaya login guru tidak terputus saat
	// migrasi data.
	const user = await db.query.tableAuthUser.findFirst({
		where: eq(tableAuthUser.usernameNormalized, normalized)
	});
	if (user) {
		const valid = await verifyLoginPassword(user, password);
		return valid ? user : null;
	}

	if (!identifier) return null;
	try {
		const compactId = identifier.replace(/\s+/g, '');
		const lookupConditions = [eq(tablePegawai.nik, identifier), eq(tablePegawai.nip, identifier)];
		if (compactId && compactId !== identifier) {
			lookupConditions.push(eq(tablePegawai.nik, compactId), eq(tablePegawai.nip, compactId));
		}
		const [byPegawai] = await db
			.select({ user: tableAuthUser })
			.from(tableAuthUser)
			.innerJoin(tablePegawai, eq(tableAuthUser.pegawaiId, tablePegawai.id))
			.where(or(...lookupConditions))
			.limit(1);
		if (!byPegawai?.user) return null;
		const valid = await verifyLoginPassword(byPegawai.user, password);
		return valid ? byPegawai.user : null;
	} catch (error) {
		// Kolom pegawai.nik mungkin belum ada pada proses startup yang sangat awal.
		console.warn('[auth] NIK login lookup failed', error);
		return null;
	}
}

function calculateExpiry(secondsFromNow: number) {
	return new Date(Date.now() + secondsFromNow * 1000).toISOString();
}

export async function createSession(userId: number, meta: SessionMetadata = {}) {
	const token = randomBytes(32).toString('base64url');
	const tokenHash = hashToken(token);
	const createdAt = nowIso();
	const expiresAt = calculateExpiry(SESSION_TTL_SECONDS);

	await db.insert(tableAuthSession).values({
		userId,
		tokenHash,
		userAgent: meta.userAgent ?? null,
		ipAddress: meta.ipAddress ?? null,
		expiresAt,
		createdAt,
		updatedAt: createdAt
	});

	return { token, expiresAt };
}

async function refreshSession(sessionId: number) {
	const expiresAt = calculateExpiry(SESSION_TTL_SECONDS);
	await db
		.update(tableAuthSession)
		.set({ expiresAt, updatedAt: nowIso() })
		.where(eq(tableAuthSession.id, sessionId));
	return expiresAt;
}

export async function resolveSession(token: string): Promise<SessionResolution | null> {
	const tokenHash = hashToken(token);

	const cached = sessionCache.get(tokenHash);
	if (cached && cached.expires > Date.now()) {
		const secondsRemaining = Math.floor(
			(new Date(cached.session.expiresAt).getTime() - Date.now()) / 1000
		);
		if (secondsRemaining <= 0) {
			sessionCache.delete(tokenHash);
		} else {
			let refreshed = false;
			let expiresAt = cached.session.expiresAt;
			if (secondsRemaining < SESSION_REFRESH_THRESHOLD_SECONDS) {
				expiresAt = await refreshSession(cached.session.id);
				refreshed = true;
				sessionCache.set(tokenHash, {
					session: { ...cached.session, expiresAt },
					user: cached.user,
					expires: Date.now() + SESSION_CACHE_TTL
				});
			}
			return { session: { ...cached.session, expiresAt }, user: cached.user, refreshed };
		}
	}

	const record = await db.query.tableAuthSession.findFirst({
		where: eq(tableAuthSession.tokenHash, tokenHash),
		with: { user: true }
	});

	if (!record || !record.user) {
		return null;
	}

	const expiresAtValue = new Date(record.expiresAt).getTime();
	if (!Number.isFinite(expiresAtValue) || expiresAtValue <= Date.now()) {
		await db.delete(tableAuthSession).where(eq(tableAuthSession.id, record.id));
		sessionCache.delete(tokenHash);
		return null;
	}

	const secondsRemaining = Math.floor((expiresAtValue - Date.now()) / 1000);
	let refreshed = false;
	let expiresAt = record.expiresAt;
	if (secondsRemaining < SESSION_REFRESH_THRESHOLD_SECONDS) {
		expiresAt = await refreshSession(record.id);
		refreshed = true;
	}

	const { user: rawUser, ...sessionData } = record;
	const user = rawUser as AuthUser;
	const session: AuthSession = { ...sessionData, expiresAt };

	sessionCache.set(tokenHash, {
		session,
		user,
		expires: Date.now() + SESSION_CACHE_TTL
	});

	return { session, user, refreshed };
}

export async function deleteSessionByToken(token: string) {
	const tokenHash = hashToken(token);
	sessionCache.delete(tokenHash);
	await db.delete(tableAuthSession).where(eq(tableAuthSession.tokenHash, tokenHash));
}

export function invalidateSessionCache(_userId?: number) {
	sessionCache.clear();
}

export async function deleteSessionsForUser(userId: number) {
	// Clear entire cache since we don't have token hashes to invalidate selectively
	sessionCache.clear();
	await db.delete(tableAuthSession).where(eq(tableAuthSession.userId, userId));
}

export async function updateUserPassword(userId: number, newPassword: string) {
	const { hash, salt } = hashPassword(newPassword);
	const timestamp = nowIso();
	await db
		.update(tableAuthUser)
		.set({
			passwordHash: hash,
			passwordSalt: salt,
			passwordUpdatedAt: timestamp,
			updatedAt: timestamp
		})
		.where(eq(tableAuthUser.id, userId));
}

export async function verifyUserPassword(userId: number, password: string) {
	const user = await db.query.tableAuthUser.findFirst({
		where: eq(tableAuthUser.id, userId)
	});
	if (!user) return false;
	return verifyPassword(password, user.passwordHash, user.passwordSalt);
}

export function applySessionCookie(
	cookies: Cookies,
	token: string,
	_expiresAt: string,
	secure: boolean
) {
	// Use a session cookie so credentials are cleared once the app/browser closes.
	cookies.set(cookieNames.AUTH_SESSION, token, {
		path: '/',
		httpOnly: true,
		sameSite: 'lax',
		secure
	});
}
