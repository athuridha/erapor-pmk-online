import db from '$lib/server/db/index.js';
import { tableSekolah } from '$lib/server/db/schema.js';
import { asc, eq } from 'drizzle-orm';
import { tutwuriLogoDataUri, dataUriBytes } from '$lib/server/bundled-assets';
import { sekolahLogoBinaryCache } from '$lib/server/pdf/preview-utils';

const LOGO_CACHE_TTL = 60_000; // 60 seconds
let placeholderCache: Uint8Array | null = null;

async function getPlaceholder() {
	if (!placeholderCache) {
		// Logo bawaan di-inline lewat bundle (bundled-assets) — bebas filesystem
		// saat runtime (dibutuhkan pada serverless Vercel).
		placeholderCache = dataUriBytes(tutwuriLogoDataUri);
	}
	return placeholderCache;
}

const SAFE_LOGO_MIMES = new Set(['image/png', 'image/jpeg', 'image/jpg', 'image/webp']);
const SECURITY_HEADERS = {
	'Content-Security-Policy': "sandbox; default-src 'none'",
	'X-Content-Type-Options': 'nosniff'
};

export async function GET({ locals }) {
	const isAuthenticated = Boolean(locals.user);
	let targetSekolahId: number | null =
		isAuthenticated && locals.sekolah?.id ? locals.sekolah.id : null;

	if (!targetSekolahId && !isAuthenticated) {
		try {
			const primary = await db.query.tableSekolah.findFirst({
				columns: { id: true },
				orderBy: asc(tableSekolah.id)
			});
			targetSekolahId = primary?.id ?? null;
		} catch {
			targetSekolahId = null;
		}
	}

	const noCacheHeaders = {
		'Cache-Control': 'no-store, max-age=0',
		Pragma: 'no-cache',
		...SECURITY_HEADERS
	};

	if (!targetSekolahId) {
		const data = await getPlaceholder();
		return new Response(Buffer.from(data), {
			headers: { 'Content-Type': 'image/png', ...noCacheHeaders }
		});
	}

	const cacheControl = isAuthenticated ? 'private, max-age=60' : 'public, max-age=60';
	const cached = sekolahLogoBinaryCache.get(targetSekolahId);
	if (cached && cached.expires > Date.now()) {
		return new Response(Buffer.from(cached.data), {
			headers: {
				'Content-Type': cached.type,
				'Cache-Control': cacheControl,
				...SECURITY_HEADERS
			}
		});
	}

	const sekolah = await db.query.tableSekolah.findFirst({
		columns: { logo: true, logoType: true },
		where: eq(tableSekolah.id, targetSekolahId)
	});

	if (sekolah?.logo?.length) {
		const rawType = (sekolah.logoType || 'image/png').toLowerCase();
		if (SAFE_LOGO_MIMES.has(rawType)) {
			sekolahLogoBinaryCache.set(targetSekolahId, {
				data: sekolah.logo,
				type: rawType,
				expires: Date.now() + LOGO_CACHE_TTL
			});
			return new Response(Buffer.from(sekolah.logo), {
				headers: {
					'Content-Type': rawType,
					'Cache-Control': cacheControl,
					...SECURITY_HEADERS
				}
			});
		}
	}

	const data = await getPlaceholder();
	return new Response(Buffer.from(data), {
		headers: { 'Content-Type': 'image/png', ...noCacheHeaders }
	});
}
