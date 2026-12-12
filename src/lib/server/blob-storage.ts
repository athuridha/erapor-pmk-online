import { env as dynamicEnv } from '$env/dynamic/private';
import { isVercel } from '$lib/server/vercel-env';

const BLOB_API_BASE = 'https://vercel.com/api/blob';
const BLOB_API_VERSION = '12';
const BLOB_HOST_RE = /^https:\/\/[a-z0-9]+\.(public|private)\.blob\.vercel-storage\.com\//i;

type BlobAccess = 'public' | 'private';

export interface BlobUploadResult {
	url: string;
	downloadUrl?: string;
	pathname: string;
	contentType: string;
}

export interface BlobUploadOptions {
	access?: BlobAccess;
	addRandomSuffix?: boolean;
	allowOverwrite?: boolean;
	cacheControlMaxAge?: number;
}

function readEnvVar(key: string): string {
	return (process.env[key] || (dynamicEnv as Record<string, string | undefined>)[key] || '').trim();
}

export function getBlobToken(access: BlobAccess = 'public'): string {
	const rw = readEnvVar(
		access === 'private' ? 'BLOB_PRIVATE_READ_WRITE_TOKEN' : 'BLOB_READ_WRITE_TOKEN'
	);
	if (rw) return rw;
	const oidc = readEnvVar('VERCEL_OIDC_TOKEN');
	if (oidc && readEnvVar(access === 'private' ? 'BLOB_PRIVATE_STORE_ID' : 'BLOB_STORE_ID'))
		return oidc;
	return '';
}

export function isBlobEnabled(access: BlobAccess = 'public'): boolean {
	return Boolean(getBlobToken(access) && getBlobStoreId(access));
}

export function shouldStoreInBlob(access: BlobAccess = 'public'): boolean {
	return isVercel() || isBlobEnabled(access);
}

export function isBlobUrl(value: string | null | undefined): value is string {
	return typeof value === 'string' && BLOB_HOST_RE.test(value.trim());
}

export function isPrivateBlobUrl(value: string | null | undefined): value is string {
	return (
		typeof value === 'string' && BLOB_HOST_RE.exec(value.trim())?.[1].toLowerCase() === 'private'
	);
}

export function getBlobStoreId(access: BlobAccess = 'public'): string | null {
	const rawStoreId = readEnvVar(access === 'private' ? 'BLOB_PRIVATE_STORE_ID' : 'BLOB_STORE_ID');
	if (rawStoreId) {
		return rawStoreId.replace(/^store_/i, '');
	}
	const token = getBlobToken(access);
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
function getBlobUrl(pathname: string, access: BlobAccess): string | null {
	const storeId = getBlobStoreId(access);
	if (!storeId) return null;
	const clean = normalizePathname(pathname);
	return `https://${storeId}.${access}.blob.vercel-storage.com/${encodePathname(clean)}`;
}

export function getPublicBlobUrl(pathname: string): string | null {
	return getBlobUrl(pathname, 'public');
}

function tokenForBlobUrl(url: string, access: BlobAccess) {
	const storeId = getBlobStoreId(access);
	const host = `${storeId}.${access}.blob.vercel-storage.com`.toLowerCase();
	return storeId && new URL(url).hostname === host ? getBlobToken(access) : '';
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
	const access = options.access ?? 'public';
	const token = getBlobToken(access);
	if (!token) {
		throw new Error('BLOB_READ_WRITE_TOKEN belum dikonfigurasi.');
	}

	const cleanPath = normalizePathname(pathname);
	const storeId = getBlobStoreId(access) ?? '';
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
		signal: AbortSignal.timeout(25_000),
		headers: {
			authorization: `Bearer ${token}`,
			'x-api-version': BLOB_API_VERSION,
			'x-api-blob-request-id': requestId,
			'x-api-blob-request-attempt': '0',
			...(storeId ? { 'x-vercel-blob-store-id': storeId } : {}),
			'x-vercel-blob-access': access,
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
	if (!isBlobUrl(json.url) || !tokenForBlobUrl(json.url, access)) {
		throw new Error('Respons Vercel Blob tidak memuat URL dari penyimpanan yang dipilih.');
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
	urlOrPathname: string,
	access: BlobAccess = 'public'
): Promise<{ data: Buffer; contentType: string } | null> {
	if (!urlOrPathname) return null;

	const targetUrl = isBlobUrl(urlOrPathname)
		? urlOrPathname.trim()
		: getBlobUrl(urlOrPathname, access);
	if (!targetUrl) return null;

	try {
		const privateBlob = isPrivateBlobUrl(targetUrl);
		const token = tokenForBlobUrl(targetUrl, privateBlob ? 'private' : 'public');
		if (privateBlob && !token) return null;
		const requestOptions = {
			cache: 'no-store' as const,
			redirect: 'error' as const,
			signal: AbortSignal.timeout(15_000)
		};
		let res = await fetch(targetUrl, {
			...requestOptions,
			headers: privateBlob ? { authorization: `Bearer ${token}` } : undefined
		});
		if (!privateBlob && (res.status === 401 || res.status === 403) && token) {
			res = await fetch(targetUrl, {
				...requestOptions,
				headers: { authorization: `Bearer ${token}` }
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

/** Delete a blob and surface failures to operations that must not lose its reference. */
export async function deleteBlobFileStrict(
	urlOrPathname: string | null | undefined,
	access: BlobAccess = 'public'
): Promise<void> {
	if (!urlOrPathname) return;

	const targetUrl = isBlobUrl(urlOrPathname)
		? urlOrPathname.trim()
		: getBlobUrl(urlOrPathname, access);
	if (!targetUrl) throw new Error('Konfigurasi Vercel Blob untuk berkas ini tidak tersedia.');

	const targetAccess = isPrivateBlobUrl(targetUrl) ? 'private' : 'public';
	const token = tokenForBlobUrl(targetUrl, targetAccess);
	if (!token) throw new Error('Token Vercel Blob untuk menghapus berkas ini tidak tersedia.');
	const storeId = getBlobStoreId(targetAccess) ?? '';
	const requestId = `${storeId}:${Date.now()}:${Math.random().toString(16).slice(2)}`;
	const response = await fetch(`${BLOB_API_BASE}/delete`, {
		method: 'POST',
		signal: AbortSignal.timeout(8_000),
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
	if (!response.ok) throw new Error(`Vercel Blob menolak penghapusan (${response.status}).`);
}

/** Best-effort deletion for replacement/cleanup paths where DB state is already safe. */
export async function deleteBlobFile(
	urlOrPathname: string | null | undefined,
	access: BlobAccess = 'public'
): Promise<void> {
	try {
		await deleteBlobFileStrict(urlOrPathname, access);
	} catch {
		// Ignore non-fatal cleanup failures.
	}
}
