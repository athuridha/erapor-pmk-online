import { env as dynamicEnv } from '$env/dynamic/private';

const BLOB_API_BASE = 'https://vercel.com/api/blob';
const BLOB_API_VERSION = '12';
const BLOB_HOST_RE = /^https:\/\/[a-z0-9.-]*blob\.vercel-storage\.com\//i;

export interface BlobUploadResult {
	url: string;
	downloadUrl?: string;
	pathname: string;
	contentType: string;
}

export interface BlobUploadOptions {
	addRandomSuffix?: boolean;
	allowOverwrite?: boolean;
	cacheControlMaxAge?: number;
}

function readEnvVar(key: string): string {
	return (process.env[key] || (dynamicEnv as Record<string, string | undefined>)[key] || '').trim();
}

export function getBlobToken(): string {
	const rw = readEnvVar('BLOB_READ_WRITE_TOKEN');
	if (rw) return rw;
	const oidc = readEnvVar('VERCEL_OIDC_TOKEN');
	if (oidc && readEnvVar('BLOB_STORE_ID')) return oidc;
	return '';
}

export function isBlobEnabled(): boolean {
	return Boolean(getBlobToken() && getBlobStoreId());
}

export function isBlobUrl(value: string | null | undefined): value is string {
	return typeof value === 'string' && BLOB_HOST_RE.test(value.trim());
}

export function getBlobStoreId(): string | null {
	const rawStoreId = readEnvVar('BLOB_STORE_ID');
	if (rawStoreId) {
		return rawStoreId.replace(/^store_/i, '');
	}
	const token = getBlobToken();
	const match = /^vercel_blob_rw_([A-Za-z0-9]+)_/i.exec(token);
	return match?.[1] ?? null;
}

function normalizePathname(pathname: string): string {
	const cleaned = pathname.replace(/\\/g, '/').replace(/^\/+/, '');
	if (!cleaned || cleaned.includes('..')) {
		throw new Error('Pathname Vercel Blob tidak valid.');
	}
	return cleaned;
}

function encodePathname(pathname: string): string {
	return pathname
		.split('/')
		.filter(Boolean)
		.map((seg) => encodeURIComponent(seg))
		.join('/');
}

/** Resolve a deterministic pathname to its public Vercel Blob URL for this store. */
export function getPublicBlobUrl(pathname: string): string | null {
	const storeId = getBlobStoreId();
	if (!storeId) return null;
	const clean = normalizePathname(pathname);
	return `https://${storeId}.public.blob.vercel-storage.com/${encodePathname(clean)}`;
}

/**
 * Upload binary data to Vercel Blob (`store_2l1mxCRq8YscwhUq` via BLOB_READ_WRITE_TOKEN).
 * Matches `@vercel/blob` API v12 (`https://vercel.com/api/blob`) directly with zero extra packages.
 */
export async function uploadBlobFile(
	pathname: string,
	data: Buffer | Uint8Array,
	contentType: string,
	options: BlobUploadOptions = {}
): Promise<BlobUploadResult> {
	const token = getBlobToken();
	if (!token) {
		throw new Error('BLOB_READ_WRITE_TOKEN belum dikonfigurasi.');
	}

	const cleanPath = normalizePathname(pathname);
	const storeId = getBlobStoreId() ?? '';
	const addRandomSuffix = options.addRandomSuffix ?? true;
	const allowOverwrite = options.allowOverwrite ?? true;
	const cacheControlMaxAge = options.cacheControlMaxAge ?? 31_536_000;

	const params = new URLSearchParams({ pathname: cleanPath });
	const url = `${BLOB_API_BASE}/?${params.toString()}`;
	const body = new Uint8Array(data.byteLength);
	body.set(data);
	const requestId = `${storeId}:${Date.now()}:${Math.random().toString(16).slice(2)}`;

	const res = await fetch(url, {
		method: 'PUT',
		headers: {
			authorization: `Bearer ${token}`,
			'x-api-version': BLOB_API_VERSION,
			'x-api-blob-request-id': requestId,
			'x-api-blob-request-attempt': '0',
			...(storeId ? { 'x-vercel-blob-store-id': storeId } : {}),
			'x-vercel-blob-access': 'public',
			'x-content-type': contentType || 'application/octet-stream',
			'x-add-random-suffix': addRandomSuffix ? '1' : '0',
			'x-allow-overwrite': allowOverwrite ? '1' : '0',
			'x-cache-control-max-age': String(cacheControlMaxAge)
		},
		body
	});

	if (!res.ok) {
		const detail = await res.text().catch(() => '');
		throw new Error(`Gagal mengunggah ke Vercel Blob (${res.status}): ${detail.slice(0, 240)}`);
	}

	const json = (await res.json()) as Partial<BlobUploadResult>;
	if (!json.url) {
		throw new Error('Respons Vercel Blob tidak memuat URL.');
	}
	return {
		url: json.url,
		downloadUrl: json.downloadUrl,
		pathname: json.pathname ?? cleanPath,
		contentType: json.contentType ?? contentType
	};
}

/**
 * Read a file from Vercel Blob by full Blob URL or store pathname.
 * Returns null if not found (404) or if Blob storage is not configured.
 */
export async function readBlobFile(
	urlOrPathname: string
): Promise<{ data: Buffer; contentType: string } | null> {
	if (!urlOrPathname) return null;

	const targetUrl = isBlobUrl(urlOrPathname)
		? urlOrPathname.trim()
		: getPublicBlobUrl(urlOrPathname);
	if (!targetUrl) return null;

	try {
		let res = await fetch(targetUrl, { cache: 'no-store' });
		if ((res.status === 401 || res.status === 403) && getBlobToken()) {
			res = await fetch(targetUrl, {
				cache: 'no-store',
				headers: { authorization: `Bearer ${getBlobToken()}` }
			});
		}
		if (!res.ok) return null;
		const ab = await res.arrayBuffer();
		return {
			data: Buffer.from(ab),
			contentType: res.headers.get('content-type') || 'application/octet-stream'
		};
	} catch {
		return null;
	}
}

/** Read a Vercel Blob file and return it as a `data:<mime>;base64,...` URI for PDF templates. */
export async function readBlobDataUri(
	urlOrPathname: string,
	fallbackMime = 'image/png'
): Promise<string | null> {
	const file = await readBlobFile(urlOrPathname);
	if (!file || !file.data.length) return null;
	const mime = file.contentType.split(';')[0]?.trim() || fallbackMime;
	return `data:${mime};base64,${file.data.toString('base64')}`;
}

/** Delete one or more blobs by full Blob URL or store pathname (best-effort). */
export async function deleteBlobFile(urlOrPathname: string | null | undefined): Promise<void> {
	if (!urlOrPathname) return;
	const token = getBlobToken();
	if (!token) return;

	const targetUrl = isBlobUrl(urlOrPathname)
		? urlOrPathname.trim()
		: getPublicBlobUrl(urlOrPathname);
	if (!targetUrl) return;

	try {
		const storeId = getBlobStoreId() ?? '';
		const requestId = `${storeId}:${Date.now()}:${Math.random().toString(16).slice(2)}`;
		await fetch(`${BLOB_API_BASE}/delete`, {
			method: 'POST',
			headers: {
				authorization: `Bearer ${token}`,
				'x-api-version': BLOB_API_VERSION,
				'x-api-blob-request-id': requestId,
				'x-api-blob-request-attempt': '0',
				...(storeId ? { 'x-vercel-blob-store-id': storeId } : {}),
				'content-type': 'application/json'
			},
			body: JSON.stringify({ urls: [targetUrl] })
		});
	} catch {
		// Ignore non-fatal cleanup failures.
	}
}
