import db from '$lib/server/db';
import { tableSekolah } from '$lib/server/db/schema';
import { eq } from 'drizzle-orm';
import { garudaPancasilaDataUri, dataUriBytes } from '$lib/server/bundled-assets';
import type { RequestHandler } from './$types';
import { isFullAdmin } from '../../../../pengguna/permissions';

const SAFE_LOGO_MIMES = new Set(['image/png', 'image/jpeg', 'image/jpg', 'image/webp']);
const SECURITY_HEADERS = {
	'Content-Security-Policy': "sandbox; default-src 'none'",
	'X-Content-Type-Options': 'nosniff'
};

let placeholderCache: Uint8Array | null = null;

async function getPlaceholder() {
	if (!placeholderCache) {
		// Logo bawaan di-inline lewat bundle (bundled-assets) — bebas filesystem
		// saat runtime (dibutuhkan pada serverless Vercel).
		placeholderCache = dataUriBytes(garudaPancasilaDataUri);
	}
	return placeholderCache;
}

export const GET: RequestHandler = async ({ params, locals }) => {
	const id = Number(params.id);
	const noCacheHeaders = {
		'Cache-Control': 'no-store, max-age=0',
		Pragma: 'no-cache',
		...SECURITY_HEADERS
	};

	const canViewId =
		Number.isInteger(id) &&
		id > 0 &&
		(locals.user ? isFullAdmin(locals.user) || locals.sekolah?.id === id : locals.sekolah?.id === id);

	if (!canViewId) {
		const data = await getPlaceholder();
		return new Response(Buffer.from(data), {
			headers: { 'Content-Type': 'image/png', ...noCacheHeaders }
		});
	}

	const sekolah = await db.query.tableSekolah.findFirst({
		columns: { logoDinas: true, logoDinasType: true },
		where: eq(tableSekolah.id, id)
	});

	const rawType = (sekolah?.logoDinasType || 'image/png').toLowerCase();
	if (sekolah?.logoDinas?.length && SAFE_LOGO_MIMES.has(rawType)) {
		return new Response(Buffer.from(sekolah.logoDinas), {
			headers: {
				'Content-Type': rawType,
				...noCacheHeaders
			}
		});
	}

	const data = await getPlaceholder();
	return new Response(Buffer.from(data), {
		headers: { 'Content-Type': 'image/png', ...noCacheHeaders }
	});
};
