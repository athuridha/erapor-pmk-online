import db from '$lib/server/db/index.js';
import { tableSekolah } from '$lib/server/db/schema.js';
import { eq } from 'drizzle-orm';
import { garudaPancasilaDataUri, dataUriBytes } from '$lib/server/bundled-assets';
import { sekolahLogoDinasBinaryCache } from '$lib/server/pdf/preview-utils';

const LOGO_CACHE_TTL = 60_000; // 60 seconds
let placeholderCache: Uint8Array | null = null;

async function getPlaceholder() {
	if (!placeholderCache) {
		// Logo bawaan di-inline lewat bundle (bundled-assets) — bebas filesystem
		// saat runtime (dibutuhkan pada serverless Vercel).
		placeholderCache = dataUriBytes(garudaPancasilaDataUri);
	}
	return placeholderCache;
}

const SAFE_LOGO_MIMES = new Set(['image/png', 'image/jpeg', 'image/jpg', 'image/webp']);
const SECURITY_HEADERS = {
	'Content-Security-Policy': "sandbox; default-src 'none'",
	'X-Content-Type-Options': 'nosniff'
};

export async function GET({ locals }) {
	const sekolahId = locals.sekolah?.id;
	const noCacheHeaders = {
		'Cache-Control': 'no-store, max-age=0',
		Pragma: 'no-cache',
		...SECURITY_HEADERS
	};

	if (!sekolahId) {
		const data = await getPlaceholder();
		return new Response(Buffer.from(data), {
			headers: { 'Content-Type': 'image/png', ...noCacheHeaders }
		});
	}

	const cached = sekolahLogoDinasBinaryCache.get(sekolahId);
	if (cached && cached.expires > Date.now()) {
		return new Response(Buffer.from(cached.data), {
			headers: {
				'Content-Type': cached.type,
				'Cache-Control': 'private, max-age=60',
				...SECURITY_HEADERS
			}
		});
	}

	const sekolah = await db.query.tableSekolah.findFirst({
		columns: { logoDinas: true, logoDinasType: true },
		where: eq(tableSekolah.id, sekolahId)
	});

	if (sekolah?.logoDinas?.length) {
		const rawType = (sekolah.logoDinasType || 'image/png').toLowerCase();
		if (SAFE_LOGO_MIMES.has(rawType)) {
			sekolahLogoDinasBinaryCache.set(sekolahId, {
				data: sekolah.logoDinas,
				type: rawType,
				expires: Date.now() + LOGO_CACHE_TTL
			});
			return new Response(Buffer.from(sekolah.logoDinas), {
				headers: {
					'Content-Type': rawType,
					'Cache-Control': 'private, max-age=60',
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
