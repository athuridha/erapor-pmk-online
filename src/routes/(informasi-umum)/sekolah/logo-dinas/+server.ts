import { garudaPancasilaDataUri, dataUriBytes } from '$lib/server/bundled-assets';
import { getSekolahLogoBinary } from '$lib/server/pdf/preview-utils';

let placeholderCache: Uint8Array | null = null;

async function getPlaceholder() {
	if (!placeholderCache) {
		// Logo bawaan di-inline lewat bundle (bundled-assets) — bebas filesystem
		// saat runtime (dibutuhkan pada serverless Vercel).
		placeholderCache = dataUriBytes(garudaPancasilaDataUri);
	}
	return placeholderCache;
}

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

	const binary = await getSekolahLogoBinary(sekolahId, 'logoDinas');
	if (binary?.data.length) {
		return new Response(Buffer.from(binary.data), {
			headers: {
				'Content-Type': binary.type,
				'Cache-Control': 'private, max-age=60',
				...SECURITY_HEADERS
			}
		});
	}

	const data = await getPlaceholder();
	return new Response(Buffer.from(data), {
		headers: { 'Content-Type': 'image/png', ...noCacheHeaders }
	});
}
