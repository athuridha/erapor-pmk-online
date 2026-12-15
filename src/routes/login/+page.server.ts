import { applySessionCookie, authenticateUser, createSession } from '$lib/server/auth';
import { getAppVersion } from '$lib/server/app-info';
import { isSecureRequest, resolveRequestProtocol } from '$lib/server/http';
import { cookieNames } from '$lib/utils';
import db from '$lib/server/db';
import { resolveSekolahAcademicContext } from '$lib/server/db/academic';
import { tableKelas, tableMataPelajaran, tableSekolah } from '$lib/server/db/schema';
import {
	checkLoginBlocked,
	completeLoginAttempt,
	clearLoginAttempts,
	computeDelayMs,
	pruneLoginAttempts,
	reserveLoginAttempt,
	recentFailureCount,
	sleep
} from '$lib/server/login-guard';
import { and, asc, desc, eq } from 'drizzle-orm';
import { fail, redirect } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';

function resolveRedirectTarget(value: string | null) {
	if (!value) return null;
	if (!value.startsWith('/') || value.startsWith('//') || value.includes('\\')) return null;
	try {
		const parsed = new URL(value, 'http://localhost');
		if (parsed.origin !== 'http://localhost') return null;
		return `${parsed.pathname}${parsed.search}${parsed.hash}`;
	} catch {
		return null;
	}
}

export const load: PageServerLoad = async ({ locals, url }) => {
	const isServerLimitActive = process.env.SERVER_LIMIT_ENABLED === 'true';

	if (isServerLimitActive) {
		throw redirect(307, '/server-limit');
	}

	if (locals.user) {
		const target = resolveRedirectTarget(url.searchParams.get('redirect')) ?? '/';
		throw redirect(303, target);
	}

	let logoUrl = '/sekolah/logo';
	try {
		const primarySekolah = await db.query.tableSekolah.findFirst({
			columns: { id: true, updatedAt: true },
			orderBy: asc(tableSekolah.id)
		});
		if (primarySekolah?.updatedAt) {
			logoUrl = `/sekolah/logo?v=${encodeURIComponent(String(primarySekolah.updatedAt))}`;
		}
	} catch {
		// Fall back cleanly if primary school table is not initialized yet.
	}

	const meta: PageMeta = {
		title: 'Masuk',
		description:
			'Masuk ke e-Rapor SMK Pratama Mulya Karawang untuk mengelola data penilaian dan rapor.',
		logoUrl
	};

	return { meta, appVersion: getAppVersion(), logoUrl };
};

const LOGIN_LOG_PREFIX = '[login action]';

function logLoginEvent(message: string, details?: Record<string, unknown>) {
	const payload = details ? `${message} ${JSON.stringify(details)}` : message;
	console.info(`${LOGIN_LOG_PREFIX} ${payload}`);
}

export const actions: Actions = {
	login: async ({ request, cookies, getClientAddress, url }) => {
		const isServerLimitActive = process.env.SERVER_LIMIT_ENABLED === 'true';

		if (isServerLimitActive) {
			throw redirect(307, '/server-limit');
		}

		const formData = await request.formData();
		const usernameRaw = String(formData.get('username') ?? '').trim();
		const password = String(formData.get('password') ?? '');
		const username = usernameRaw.toLowerCase();
		const client = getClientAddress();

		logLoginEvent('Attempt received', {
			username,
			client,
			origin: request.headers.get('origin') ?? undefined,
			referer: request.headers.get('referer') ?? undefined
		});

		if (!usernameRaw || !password) {
			logLoginEvent('Missing credentials', { username, client });
			return fail(400, {
				message: 'Nama pengguna / NIK dan kata sandi wajib diisi.'
			});
		}
		if (usernameRaw.length > 128 || password.length > 256) {
			return fail(400, { message: 'Nama pengguna atau kata sandi terlalu panjang.' });
		}

		const attemptId = await reserveLoginAttempt(username, client);
		if (attemptId == null) {
			const blocked = await checkLoginBlocked(username, client, { silent: true });
			return fail(429, {
				message: `Terlalu banyak percobaan masuk. Coba lagi dalam ${blocked.retryAfterSeconds || 30} detik.`
			});
		}
		const priorFailures = Math.max(0, (await recentFailureCount(username, client)) - 1);
		await sleep(computeDelayMs(priorFailures));

		const user = await authenticateUser(username, password);
		if (!user) {
			await completeLoginAttempt(attemptId, false);
			await pruneLoginAttempts();
			logLoginEvent('Invalid credentials', { username, client });
			return fail(401, {
				message: 'Nama pengguna / NIK atau kata sandi tidak valid.'
			});
		}
		await completeLoginAttempt(attemptId, true);
		await pruneLoginAttempts();
		await clearLoginAttempts(username);

		const session = await createSession(user.id, {
			userAgent: request.headers.get('user-agent'),
			ipAddress: client
		});

		logLoginEvent('Authentication success', {
			username,
			userId: user.id,
			expiresAt: session.expiresAt
		});

		const secure = isSecureRequest(request, url);
		const resolvedProtocol = resolveRequestProtocol(request, url);
		logLoginEvent('Setting session cookie', {
			secure,
			protocol: url.protocol,
			resolvedProtocol,
			xForwardedProto: request.headers.get('x-forwarded-proto') ?? undefined,
			forwarded: request.headers.get('forwarded') ?? undefined,
			host: url.host
		});
		// A fresh login is a new principal. Never carry an administrator's
		// impersonation token into the next account using this browser.
		cookies.delete(cookieNames.IMPERSONATOR_SESSION, { path: '/', secure });
		applySessionCookie(cookies, session.token, session.expiresAt, secure);
		if (user.type === 'user' || user.type === 'wali_kelas') {
			cookies.set(cookieNames.REVIEW_GRADES, String(user.id), {
				path: '/',
				httpOnly: true,
				sameSite: 'lax',
				secure,
				maxAge: 1800
			});
		} else {
			cookies.delete(cookieNames.REVIEW_GRADES, { path: '/', secure });
		}
		cookies.delete(cookieNames.ACTIVE_SEMESTER_ID, { path: '/', secure });

		// Reset module/class cookies based on the signed-in user's role so previous
		// browser sessions never leak another user's selected module or class.
		try {
			const authUser = user as AuthUser & { sekolahId?: number };
			let resolvedSekolahId: number | null = authUser.sekolahId ?? null;

			if (resolvedSekolahId) {
				cookies.set(cookieNames.ACTIVE_SEKOLAH_ID, String(resolvedSekolahId), {
					path: '/',
					secure
				});
			} else if (authUser.type === 'user' && authUser.mataPelajaranId) {
				try {
					const mpRow = await db.query.tableMataPelajaran.findFirst({
						columns: { kelasId: true },
						where: eq(tableMataPelajaran.id, authUser.mataPelajaranId)
					});
					if (mpRow?.kelasId) {
						const kelas = await db.query.tableKelas.findFirst({
							columns: { sekolahId: true },
							where: eq(tableKelas.id, mpRow.kelasId)
						});
						if (kelas?.sekolahId) {
							resolvedSekolahId = kelas.sekolahId;
							cookies.set(cookieNames.ACTIVE_SEKOLAH_ID, String(kelas.sekolahId), {
								path: '/',
								secure
							});
						}
					}
				} catch (err) {
					console.warn(
						'[login action] failed to resolve mata_pelajaran->kelas->sekolah mapping',
						err
					);
				}
			}

			if (!resolvedSekolahId) {
				cookies.delete(cookieNames.ACTIVE_SEKOLAH_ID, { path: '/', secure });
			}

			const academic = resolvedSekolahId
				? await resolveSekolahAcademicContext(resolvedSekolahId, null)
				: null;
			const activeSemesterId = academic?.activeSemesterId ?? null;

			const findHomeroomKelas = async (pegawaiId: number) => {
				const activeMatch = activeSemesterId
					? await db.query.tableKelas.findFirst({
							columns: { id: true, sekolahId: true },
							where: and(
								eq(tableKelas.waliKelasId, pegawaiId),
								eq(tableKelas.semesterId, activeSemesterId)
							)
						})
					: null;
				if (activeMatch) return activeMatch;
				return await db.query.tableKelas.findFirst({
					columns: { id: true, sekolahId: true },
					where: eq(tableKelas.waliKelasId, pegawaiId),
					orderBy: [desc(tableKelas.semesterId)]
				});
			};

			if (authUser.type === 'admin' || authUser.type === 'kepala_sekolah') {
				cookies.set(cookieNames.ACTIVE_MODUL, 'admin', {
					path: '/',
					maxAge: 31536000,
					sameSite: 'lax',
					httpOnly: false,
					secure
				});
				cookies.set(cookieNames.ACTIVE_KELAS_ID, 'semua', {
					path: '/',
					maxAge: 31536000,
					sameSite: 'lax',
					httpOnly: false,
					secure
				});
			} else if (authUser.type === 'wali_kelas') {
				cookies.set(cookieNames.ACTIVE_MODUL, 'wali_kelas', {
					path: '/',
					maxAge: 31536000,
					sameSite: 'lax',
					httpOnly: false,
					secure
				});
				const waliKelas = authUser.pegawaiId ? await findHomeroomKelas(authUser.pegawaiId) : null;
				if (waliKelas) {
					cookies.set(cookieNames.ACTIVE_KELAS_ID, String(waliKelas.id), {
						path: '/',
						httpOnly: false,
						secure
					});
					if (waliKelas.sekolahId) {
						cookies.set(cookieNames.ACTIVE_SEKOLAH_ID, String(waliKelas.sekolahId), {
							path: '/',
							secure
						});
					}
				} else {
					cookies.delete(cookieNames.ACTIVE_KELAS_ID, { path: '/', secure });
				}
			} else if (authUser.type === 'user') {
				const homeroom = authUser.pegawaiId ? await findHomeroomKelas(authUser.pegawaiId) : null;
				if (homeroom) {
					cookies.set(cookieNames.ACTIVE_MODUL, 'wali_kelas', {
						path: '/',
						maxAge: 31536000,
						sameSite: 'lax',
						httpOnly: false,
						secure
					});
					cookies.set(cookieNames.ACTIVE_KELAS_ID, String(homeroom.id), {
						path: '/',
						httpOnly: false,
						secure
					});
					if (homeroom.sekolahId && !resolvedSekolahId) {
						cookies.set(cookieNames.ACTIVE_SEKOLAH_ID, String(homeroom.sekolahId), {
							path: '/',
							secure
						});
					}
				} else {
					cookies.set(cookieNames.ACTIVE_MODUL, 'guru', {
						path: '/',
						maxAge: 31536000,
						sameSite: 'lax',
						httpOnly: false,
						secure
					});
					cookies.delete(cookieNames.ACTIVE_KELAS_ID, { path: '/', secure });
				}
			} else if (authUser.type === 'pembina_eskul') {
				cookies.set(cookieNames.ACTIVE_MODUL, 'pembina_eskul', {
					path: '/',
					maxAge: 31536000,
					sameSite: 'lax',
					httpOnly: false,
					secure
				});
				cookies.delete(cookieNames.ACTIVE_KELAS_ID, { path: '/', secure });
			} else {
				cookies.delete(cookieNames.ACTIVE_MODUL, { path: '/', secure });
				cookies.delete(cookieNames.ACTIVE_KELAS_ID, { path: '/', secure });
			}
		} catch (err) {
			// non-critical: log but don't block login flow
			console.warn('[login action] failed to set active module/kelas cookies', err);
		}

		// Accounts flagged with mustChangePassword (e.g. the default Admin) will
		// see a modal in the layout after login, and can change password anywhere.
		// No redirect here.

		const target = resolveRedirectTarget(url.searchParams.get('redirect')) ?? '/';
		logLoginEvent('Redirecting after success', { username, target });
		throw redirect(303, target);
	}
};
