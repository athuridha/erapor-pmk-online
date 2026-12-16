import '$lib/server/load-env';
import { building, dev } from '$app/environment';
import { timingSafeEqual } from 'node:crypto';
import { env } from '$env/dynamic/private';
import { missingTeacherProfileFields } from '$lib/profile';
import { applySessionCookie, resolveSession } from '$lib/server/auth';
import db from '$lib/server/db';
import { loadSekolahProfile } from '$lib/server/sekolah-profile';
import {
	resolveSekolahAcademicContext,
	runWithAcademicRequestContext
} from '$lib/server/db/academic';
import { tableEkstrakurikuler, tableKokurikuler } from '$lib/server/db/schema';
import { assertKelasParamAccess } from '$lib/server/route-utils';
import { isSecureRequest, resolveRequestProtocol } from '$lib/server/http';
import { cookieNames } from '$lib/utils';
import { error, json, redirect, type Handle } from '@sveltejs/kit';
import { sequence } from '@sveltejs/kit/hooks';
import { eq } from 'drizzle-orm';
import {
	readCombinedOriginsFromEnvAndFile,
	normalizeOrigin as normalizeFileOrigin
} from '$lib/server/csrf-origins';
import { runStartupEnsures } from '$lib/server/db/ensure-bootstrap';
import {
	isAuthorizedUser,
	isFullAdmin,
	resolveRoutePermission
} from './routes/pengguna/permissions';
import { startBellScheduler } from '$lib/server/bell-scheduler';
import { markActivity } from '$lib/server/activity';
import { isVercel } from '$lib/server/vercel-env';

if (!building) {
	setTimeout(() => {
		if (!isVercel()) {
			// Scheduler bel sekolah (setInterval + spawn pemutar audio) hanya relevan
			// di server lokal/installer — di Vercel instance-nya ephemeral & tanpa speaker.
			runStartupEnsures()
				.then(startBellScheduler)
				.catch((e) => {
					console.error('[hooks] local startup failed:', e);
				});
		}
	}, 1000);

	// Log combined trusted origins at startup to aid debugging in packaged prod builds.
	(async () => {
		try {
			const _origins = await readCombinedOriginsFromEnvAndFile();
			try {
				console.info('[csrf] combined trusted origins at startup:', Array.from(_origins).join(','));
			} catch {
				// swallow any console formatting errors
			}
		} catch (err) {
			console.warn('[csrf] failed to read combined trusted origins at startup', err);
		}
	})();
}

// Prevent crash only from benign socket write-after-close EOF errors
process.on('uncaughtException', (err) => {
	if (
		err &&
		(err as NodeJS.ErrnoException).code === 'EOF' &&
		(err as NodeJS.ErrnoException).syscall === 'write'
	) {
		console.warn('[server] Ignored socket write EOF');
		return;
	}
	console.error('[server] Uncaught exception:', err);
	if (!isVercel()) process.exit(1);
});

const normalizeOrigin = (value: string | null) => {
	if (!value) return undefined;
	try {
		return new URL(value).origin.toLowerCase();
	} catch {
		return undefined;
	}
};

const parseTrustedOrigins = async () => {
	// Combine process.env and file-based origins (file has precedence for persistence)
	const combined = await readCombinedOriginsFromEnvAndFile();
	// Ensure values are normalized (use local normalizeOrigin for any env entries that slipped through)
	const normalized = new Set<string>();
	for (const entry of Array.from(combined)) {
		const n = normalizeOrigin(entry) ?? normalizeFileOrigin(entry) ?? entry;
		if (n) normalized.add(n);
	}
	return normalized;
};

const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const LEGACY_ERAPOR_HOST = 'erapor-pmk.titipit.id';
const SCHOOL_ORIGIN = 'https://erapor.smkpratamamulyakarawang.sch.id';

function hasValidInternalReloadSecret(event: Parameters<Handle>[0]['event']): boolean {
	if (event.url.pathname !== '/api/internal/db/reload') return false;
	const secret = env.INTERNAL_RELOAD_SECRET;
	const header = event.request.headers.get('x-internal-reload');
	if (!secret || !header) return false;
	const a = Buffer.from(secret);
	const b = Buffer.from(header);
	return a.length === b.length && timingSafeEqual(a, b);
}

const csrfGuard: Handle = async ({ event, resolve }) => {
	if (
		!MUTATING_METHODS.has(event.request.method.toUpperCase()) ||
		hasValidInternalReloadSecret(event)
	) {
		return resolve(event);
	}

	const headerOrigin = event.request.headers.get('origin');
	if (headerOrigin && headerOrigin.trim().toLowerCase() === 'null') {
		throw error(403, 'Permintaan ditolak karena origin tidak valid.');
	}
	const headerReferer = event.request.headers.get('referer');
	const incomingOrigin = normalizeOrigin(headerOrigin) ?? normalizeOrigin(headerReferer);
	if (!incomingOrigin) {
		throw error(403, 'Permintaan ditolak karena origin tidak valid.');
	}

	const requestOrigin = incomingOrigin;
	const currentOrigin = normalizeOrigin(event.url.origin);
	if (currentOrigin && requestOrigin === currentOrigin) {
		return resolve(event);
	}

	const trustedOrigins = await parseTrustedOrigins();
	if (trustedOrigins.has(requestOrigin)) {
		return resolve(event);
	}

	console.warn('CSRF guard blocked request from untrusted origin:', {
		origin: requestOrigin,
		method: event.request.method,
		path: event.url.pathname
	});
	throw error(403, 'Permintaan lintas origin tidak diizinkan.');
};

const PUBLIC_ROUTE_IDS = new Set([
	'/login',
	'/logout',
	'/tamu',
	'/jadwal-pelajaran',
	'/api/buku-tamu',
	// Uses the portal account session instead of a staff cookie.
	'/api/portal/rapor',
	'/api/cron/backup-db',
	'/api/cron/backup-db/turso',
	'/api/cron/backup-db/d1',
	'/(informasi-umum)/sekolah/logo',
	// Verifikasi rapor (publik) — orang tua memindai QR code pada rapor.
	'/rapor/verifikasi',
	'/server-limit',
	'/limit'
]);

// Image endpoints exempt from the menu-permission guard. They are fetched by the
// dashboard for every authenticated role (e.g. sekolah-overview-card), and must stay
// reachable even for roles without `informasi_umum_sekolah`. Keep in sync with the
// routes under /sekolah. Do NOT add page routes here — only GET-only image handlers.
const PERMISSION_EXEMPT_PREFIXES = ['/sekolah/logo', '/sekolah/logo-dinas'];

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

/**
 * Mirrors SvelteKit's named form action resolution (the first query key
 * starting with '/'). Using searchParams instead of raw `url.search` ensures
 * Vercel's adapter URL rewrite (`?%2Fchange-password=`) still matches cleanly.
 */
function resolveFormActionName(url: URL): string {
	for (const [key] of url.searchParams) {
		if (key.startsWith('/')) {
			return key.slice(1);
		}
	}
	return 'default';
}

const authGuard: Handle = async ({ event, resolve }) => {
	if (!building && event.route.id && !['/server-limit', '/limit'].includes(event.route.id)) {
		await runStartupEnsures();
	}

	const sessionToken = event.cookies.get(cookieNames.AUTH_SESSION);
	const resolvedProtocol = resolveRequestProtocol(event.request, event.url);
	const secure = isSecureRequest(event.request, event.url);
	event.locals.requestIsSecure = secure;
	if (!sessionToken && dev) {
		console.debug('[auth guard] No session cookie on incoming request', {
			path: event.url.pathname,
			protocol: event.url.protocol,
			resolvedProtocol,
			xForwardedProto: event.request.headers.get('x-forwarded-proto') ?? undefined,
			forwarded: event.request.headers.get('forwarded') ?? undefined,
			host: event.url.host
		});
	}

	if (sessionToken) {
		const resolved = await resolveSession(sessionToken);
		if (resolved) {
			// Expose key user fields on locals for downstream loaders/guards.
			// expose the flag so hooks/layouts can force a password change
			event.locals.user = {
				id: resolved.user.id,
				username: resolved.user.username,
				namaLengkap: resolved.user.namaLengkap ?? null,
				permissions: resolved.user.permissions,
				type: resolved.user.type,
				operatorLevel: resolved.user.operatorLevel ?? null,
				kelasId: resolved.user.kelasId,
				pegawaiId: resolved.user.pegawaiId,
				sekolahId: resolved.user.sekolahId,
				mustChangePassword: resolved.user.mustChangePassword,
				// preferred/assigned mata pelajaran for 'user' accounts (may be undefined)
				mataPelajaranId:
					(resolved.user as unknown as { mataPelajaranId?: number }).mataPelajaranId ?? null
			};
			event.locals.session = {
				id: resolved.session.id,
				expiresAt: resolved.session.expiresAt,
				tokenHash: resolved.session.tokenHash
			};
			if (resolved.refreshed) {
				applySessionCookie(event.cookies, sessionToken, resolved.session.expiresAt, secure);
			}

			// Cek apakah sedang dalam mode switch user (impersonasi)
			const impersonatorToken = event.cookies.get(cookieNames.IMPERSONATOR_SESSION);
			if (impersonatorToken) {
				const original = await resolveSession(impersonatorToken);
				if (original && isFullAdmin(original.user) && original.user.id !== resolved.user.id) {
					event.locals.impersonator = {
						id: original.user.id,
						username: original.user.username,
						type: original.user.type,
						operatorLevel: original.user.operatorLevel ?? null,
						pegawaiId: original.user.pegawaiId,
						sekolahId: original.user.sekolahId
					};
				} else {
					event.cookies.delete(cookieNames.IMPERSONATOR_SESSION, { path: '/', secure });
				}
			}
			if (!event.locals.impersonator) {
				event.locals.missingProfileFields = missingTeacherProfileFields(resolved.user);
			}
		} else {
			console.warn('[auth guard] Provided session token invalid or expired', {
				path: event.url.pathname
			});
			event.locals.user = undefined;
			event.locals.session = undefined;
			event.cookies.delete(cookieNames.AUTH_SESSION, { path: '/', secure });
		}
	} else {
		event.locals.user = undefined;
		event.locals.session = undefined;
	}

	// A login redirect would navigate away from the unsaved form in an old tab.
	if (
		event.url.hostname === LEGACY_ERAPOR_HOST &&
		MUTATING_METHODS.has(event.request.method) &&
		(!event.locals.user || event.route.id === '/login')
	) {
		const message = `Buka ${SCHOOL_ORIGIN} di tab baru untuk masuk. Salin isian yang belum tersimpan sebelum menutup tab ini.`;
		return json(
			{ type: 'error', status: 401, error: { message }, success: false, message },
			{ status: 401, headers: { 'Cache-Control': 'no-store' } }
		);
	}

	await assertKelasParamAccess(event, event.url.searchParams);

	const routeId = event.route.id;
	const isPublicRoute = !routeId || PUBLIC_ROUTE_IDS.has(routeId);
	const isLoginPath = event.url.pathname === '/login';

	if (event.locals.user?.mustChangePassword && !event.locals.impersonator) {
		const pathname = event.url.pathname;
		if (pathname.startsWith('/api/')) {
			throw error(403, 'Silakan perbarui kata sandi terlebih dahulu.');
		}
		const isPengaturanRoot = pathname === '/pengaturan' || pathname === '/pengaturan/';
		const isLogout = pathname === '/logout' || pathname === '/login';
		const isLogoGet =
			event.request.method === 'GET' &&
			PERMISSION_EXEMPT_PREFIXES.some((p) => pathname === p || pathname.startsWith(p + '/'));
		const isChangePasswordPost =
			isPengaturanRoot &&
			event.request.method === 'POST' &&
			resolveFormActionName(event.url) === 'change-password';

		if (
			!isLogout &&
			!isLogoGet &&
			!(isPengaturanRoot && event.request.method === 'GET') &&
			!isChangePasswordPost
		) {
			throw redirect(303, '/pengaturan?force=1');
		}
	}

	if (event.locals.user && isLoginPath) {
		const redirectTarget = resolveRedirectTarget(event.url.searchParams.get('redirect')) ?? '/';
		throw redirect(303, redirectTarget);
	}

	if (!event.locals.user && !isPublicRoute) {
		// API endpoints must never redirect to the HTML login page — a client
		// `fetch()` would follow the redirect and try to parse the page as JSON.
		if (event.url.pathname.startsWith('/api/')) {
			throw error(401, 'Sesi berakhir. Silakan login kembali.');
		}
		if (event.request.method === 'GET') {
			const redirectTarget =
				routeId === '/cetak/rapor.pdf'
					? '/cetak'
					: resolveRedirectTarget(`${event.url.pathname}${event.url.search}`);
			const query =
				redirectTarget && redirectTarget !== '/'
					? `?redirect=${encodeURIComponent(redirectTarget)}`
					: '';
			throw redirect(303, `/login${query}`);
		}
		throw redirect(303, '/login');
	}

	// Menu-based page access: block any route that belongs to a drawer menu item
	// when the user lacks the corresponding access permission. Admins always pass.
	if (event.locals.user) {
		const pathname = event.url.pathname;
		const isPermissionExempt = PERMISSION_EXEMPT_PREFIXES.some(
			(p) => pathname === p || pathname.startsWith(p + '/')
		);
		if (!isPermissionExempt) {
			const required = resolveRoutePermission(pathname);
			if (required && !isAuthorizedUser([required], event.locals.user)) {
				let allowPembinaKokurikuler = false;
				if (required === 'input_nilai_asesmen_kokurikuler' && event.locals.user.id) {
					const assigned = await db.query.tableKokurikuler.findFirst({
						columns: { id: true },
						where: eq(tableKokurikuler.pembinaUserId, event.locals.user.id)
					});
					allowPembinaKokurikuler = Boolean(assigned);
				}
				const allowPembinaEkstrakurikuler =
					(pathname === '/ekstrakurikuler' || pathname === '/nilai-ekstrakurikuler') &&
					Boolean(
						await db.query.tableEkstrakurikuler.findFirst({
							columns: { id: true },
							where: eq(tableEkstrakurikuler.pembinaUserId, event.locals.user.id)
						})
					);
				if (!allowPembinaKokurikuler && !allowPembinaEkstrakurikuler) {
					throw redirect(303, `/forbidden?required=${required}`);
				}
			}
		}
	}

	return resolve(event);
};

const cookieParser: Handle = async ({ event, resolve }) => {
	if (!event.locals.user) {
		return resolve(event);
	}

	const secure = event.locals.requestIsSecure ?? false;
	let sekolahId = Number(event.cookies.get(cookieNames.ACTIVE_SEKOLAH_ID) || '');

	// Every non-global-admin account with an assigned sekolahId is pinned to its
	// own sekolah to prevent cross-tenant switching via active-sekolah-id cookies.
	const activeUser = event.locals.user as {
		type?: string;
		operatorLevel?: string | null;
		sekolahId?: number | null;
	} | null;
	if (activeUser && !isFullAdmin(activeUser)) {
		if (activeUser.sekolahId && activeUser.sekolahId > 0) {
			if (sekolahId !== activeUser.sekolahId) {
				event.cookies.set(cookieNames.ACTIVE_SEKOLAH_ID, String(activeUser.sekolahId), {
					path: '/',
					secure
				});
				sekolahId = activeUser.sekolahId;
			}
		} else {
			// A school-scoped account without a school assignment must never gain
			// tenant access by choosing an arbitrary active-sekolah-id cookie.
			event.cookies.delete(cookieNames.ACTIVE_SEKOLAH_ID, { path: '/', secure });
			sekolahId = 0;
		}
	}

	if (!(sekolahId === event.locals.sekolah?.id && !event.locals.sekolahDirty)) {
		const sekolah =
			(await loadSekolahProfile(sekolahId)) ??
			(sekolahId ? await loadSekolahProfile(0) : undefined);

		if (sekolah && sekolah.id !== sekolahId) {
			event.cookies.set(cookieNames.ACTIVE_SEKOLAH_ID, String(sekolah.id), {
				path: '/',
				secure
			});
		} else if (!sekolah && sekolahId) {
			event.cookies.delete(cookieNames.ACTIVE_SEKOLAH_ID, { path: '/', secure });
		}

		if (
			!sekolah?.id &&
			event.route.id != '/(informasi-umum)/sekolah/form' &&
			// Modal sinkronisasi Dapodik dirender di atas /sekolah/form; tetap harus
			// bisa dimuat saat init agar tombolnya berfungsi sebelum sekolah disimpan.
			event.route.id != '/(informasi-umum)/sekolah/form/sync-dapodik' &&
			event.route.id != '/api/database/import' &&
			event.route.id != '/server-limit' &&
			event.route.id != '/limit'
		) {
			throw redirect(303, `/sekolah/form?init`);
		}

		event.locals.sekolah = sekolah ? structuredClone(sekolah) : undefined;
	}

	if (event.locals.sekolah?.id) {
		const rawSemesterCookie = event.cookies.get(cookieNames.ACTIVE_SEMESTER_ID);
		const parsedSemesterId = rawSemesterCookie ? Number(rawSemesterCookie) : NaN;
		const validCookieSemesterId =
			Number.isInteger(parsedSemesterId) && parsedSemesterId > 0 ? parsedSemesterId : null;

		const academic = await resolveSekolahAcademicContext(
			event.locals.sekolah.id,
			validCookieSemesterId
		);

		if (
			rawSemesterCookie !== undefined &&
			(validCookieSemesterId === null || academic.activeSemesterId !== validCookieSemesterId)
		) {
			event.cookies.delete(cookieNames.ACTIVE_SEMESTER_ID, { path: '/', secure });
		}

		event.locals.activeSemesterId = academic.activeSemesterId;
		event.locals.activeTahunAjaranId = academic.activeTahunAjaranId;

		return runWithAcademicRequestContext(
			{
				sekolahId: event.locals.sekolah.id,
				semesterId: academic.activeSemesterId,
				tahunAjaranId: academic.activeTahunAjaranId
			},
			() => resolve(event)
		);
	}

	return resolve(event);
};

function parseAsBytes(value: string | undefined, fallback = '512K') {
	const v = (value ?? fallback).trim();
	if (!v) return NaN;
	const last = v[v.length - 1].toUpperCase();
	const multiplier =
		{
			K: 1024,
			M: 1024 * 1024,
			G: 1024 * 1024 * 1024
		}[last] ?? 1;
	const numeric = multiplier !== 1 ? v.substring(0, v.length - 1) : v;
	return Number(numeric) * multiplier;
}

// Compose the middleware sequence but ensure every internal `resolve` call
// uses the `bodySizeLimit` derived from `process.env.BODY_SIZE_LIMIT` so
// parsing limits follow the .env configuration in dev and prod.
const _composed = sequence(csrfGuard, authGuard, cookieParser);
export const handle: Handle = async ({ event, resolve }) => {
	// Only redirect document visits. Open tabs still need same-origin form
	// actions, API calls and SvelteKit data reloads after a successful save.
	if (
		event.url.hostname === LEGACY_ERAPOR_HOST &&
		(event.request.method === 'GET' || event.request.method === 'HEAD') &&
		!event.isDataRequest &&
		!event.url.pathname.startsWith('/api/')
	) {
		return new Response(null, {
			status: 301,
			headers: {
				Location: SCHOOL_ORIGIN + event.url.pathname + event.url.search,
				'Cache-Control': 'no-store'
			}
		});
	}

	// Catat aktivitas setiap request — dipakai deteksi "aplikasi menganggur"
	// oleh mesin auto update sebelum installer dijalankan otomatis.
	markActivity();

	// Mode Server Limit (Quota Exceeded / Please Upgrade)
	// Dinonaktifkan secara default. Aktifkan bila perlu via env SERVER_LIMIT_ENABLED=true.
	const isServerLimitActive = process.env.SERVER_LIMIT_ENABLED === 'true';
	const pathname = event.url.pathname;
	const isStaticAsset =
		pathname.startsWith('/_app/') ||
		pathname.startsWith('/favicon') ||
		pathname.startsWith('/icons/') ||
		pathname.endsWith('.css') ||
		pathname.endsWith('.js') ||
		pathname.endsWith('.png') ||
		pathname.endsWith('.svg') ||
		pathname.endsWith('.ico') ||
		pathname.endsWith('.woff2');

	const isLimitRoute = pathname === '/server-limit' || pathname === '/limit';

	if (isServerLimitActive) {
		if (!isStaticAsset && !isLimitRoute) {
			if (pathname.startsWith('/api/')) {
				return new Response(
					JSON.stringify({
						error: 'SERVER_LIMIT_REACHED',
						status: 508,
						message:
							'Server has reached its allocated execution and resource limits. Please upgrade plan to continue.',
						upgradeRequired: true
					}),
					{
						status: 508,
						headers: {
							'Content-Type': 'application/json',
							'Retry-After': '3600'
						}
					}
				);
			}
			throw redirect(307, '/server-limit');
		}
	}

	const bodySizeLimit = parseAsBytes(process.env.BODY_SIZE_LIMIT, '512K');
	// eslint-disable-next-line @typescript-eslint/ban-ts-comment
	// @ts-ignore -- allow adding a custom property to locals
	event.locals.bodySizeLimit = bodySizeLimit;
	const response =
		event.route.id === '/api/rapor/verifikasi' && event.request.method === 'POST'
			? await resolve(event)
			: await _composed({ event, resolve });

	// Security headers
	response.headers.set(
		'Content-Security-Policy',
		"default-src 'self'; script-src 'self' 'unsafe-inline' 'unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https://*.public.blob.vercel-storage.com https://*.blob.vercel-storage.com; object-src 'self' blob:; embed-src 'self' blob:; frame-src 'self' blob:; font-src 'self'; connect-src 'self' https://*.public.blob.vercel-storage.com https://*.blob.vercel-storage.com; frame-ancestors 'none'; base-uri 'self'; form-action 'self'"
	);
	response.headers.set('X-Frame-Options', 'DENY');
	response.headers.set('X-Content-Type-Options', 'nosniff');
	if (event.url.protocol === 'https:') {
		response.headers.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
	}
	const raporPreview = event.route.id === '/cetak/rapor.pdf';
	response.headers.set(
		'Referrer-Policy',
		raporPreview ? 'no-referrer' : 'strict-origin-when-cross-origin'
	);
	if (raporPreview) response.headers.set('Cache-Control', 'private, no-store');

	return response;
};

const sqliteErrors = {
	SQLITE_CONSTRAINT_UNIQUE: 'Terdapat duplikasi data',
	SQLITE_CONSTRAINT_FOREIGNKEY: 'Data memiliki relasi ke data lainnya yang masih utuh'
};

export const handleError = ({
	error,
	message,
	status
}: {
	error: unknown;
	message: string;
	status: number;
}) => {
	console.error(error);
	if (status >= 500) {
		// eslint-disable-next-line @typescript-eslint/no-explicit-any
		const code = (error as any)?.cause?.code as keyof typeof sqliteErrors;
		const customMessage = sqliteErrors[code] || message;
		return { message: customMessage };
	}
	return { message };
};
