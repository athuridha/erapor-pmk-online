import db from '$lib/server/db/index.js';
import { tableSekolah } from '$lib/server/db/schema.js';
import { asc } from 'drizzle-orm';
import { tutwuriLogoDataUri, dataUriBytes } from '$lib/server/bundled-assets';
import { getSekolahLogoBinary } from '$lib/server/pdf/preview-utils';

let placeholderCache: Uint8Array | null = null;

async function getPlaceholder() {
	if (!placeholderCache) {
		// Logo bawaan di-inline lewat bundle (bundled-assets) — bebas filesystem
		// saat runtime (dibutuhkan pada serverless Vercel).
		placeholderCache = dataUriBytes(tutwuriLogoDataUri);
	}
	return placeholderCache;
}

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
	const binary = await getSekolahLogoBinary(targetSekolahId, 'logo');
	if (binary?.data.length) {
		return new Response(Buffer.from(binary.data), {
			headers: {
				'Content-Type': binary.type,
				'Cache-Control': cacheControl,
				...SECURITY_HEADERS
			}
		});
	}

	const data = await getPlaceholder();
	return new Response(Buffer.from(data), {
		headers: { 'Content-Type': 'image/png', ...noCacheHeaders }
	});
}
