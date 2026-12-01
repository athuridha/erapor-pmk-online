import db from '$lib/server/db/index.js';
import { tableSekolah } from '$lib/server/db/schema.js';
import { eq } from 'drizzle-orm';
import { tutwuriLogoDataUri, dataUriBytes } from '$lib/server/bundled-assets';

const LOGO_CACHE_TTL = 60_000; // 60 seconds
let placeholderCache: Uint8Array | null = null;
const logoCache = new Map<number, { data: Uint8Array; type: string; expires: number }>();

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

	const cached = logoCache.get(sekolahId);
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
		columns: { logo: true, logoType: true },
		where: eq(tableSekolah.id, sekolahId)
	});

	if (sekolah?.logo?.length) {
		const rawType = (sekolah.logoType || 'image/png').toLowerCase();
		if (SAFE_LOGO_MIMES.has(rawType)) {
			logoCache.set(sekolahId, {
				data: sekolah.logo,
				type: rawType,
				expires: Date.now() + LOGO_CACHE_TTL
			});
			return new Response(Buffer.from(sekolah.logo), {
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
