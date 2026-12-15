import { CACHE_TAGS, invalidateCache } from '$lib/server/cache';
import { error } from '@sveltejs/kit';
import { eq } from 'drizzle-orm';
import db from '$lib/server/db';
import { tableAppMeta, tableSekolah } from '$lib/server/db/schema';
import {
	deleteBlobFile,
	isBlobEnabled,
	readBlobFile,
	uploadBlobFile
} from '$lib/server/blob-storage';

export function requireInteger(paramName: string, value: string | null): number {
	if (!value) {
		throw error(400, `Parameter ${paramName} wajib diisi.`);
	}
	const parsed = Number(value);
	if (!Number.isInteger(parsed)) {
		throw error(400, `Parameter ${paramName} tidak valid.`);
	}
	return parsed;
}

export function optionalInteger(paramName: string, value: string | null): number | null {
	if (!value) return null;
	const parsed = Number(value);
	if (!Number.isInteger(parsed)) {
		throw error(400, `Parameter ${paramName} tidak valid.`);
	}
	return parsed;
}

const LOCALE_ID = 'id-ID';

const LOGO_CACHE_TTL = 60_000;
const logoSrcCache = new Map<number, { src: string; expires: number }>();
const logoDinasSrcCache = new Map<number, { src: string; expires: number }>();

export type LogoBinaryCacheEntry = { data: Uint8Array; type: string; expires: number };
export const sekolahLogoBinaryCache = new Map<number, LogoBinaryCacheEntry>();
export const sekolahLogoDinasBinaryCache = new Map<number, LogoBinaryCacheEntry>();

export function invalidateLogoCache(sekolahId?: number): void {
	if (typeof sekolahId === 'number') {
		logoSrcCache.delete(sekolahId);
		logoDinasSrcCache.delete(sekolahId);
		sekolahLogoBinaryCache.delete(sekolahId);
		sekolahLogoDinasBinaryCache.delete(sekolahId);
		return;
	}
	logoSrcCache.clear();
	logoDinasSrcCache.clear();
	sekolahLogoBinaryCache.clear();
	sekolahLogoDinasBinaryCache.clear();
}

export function formatTanggal(
	value: string | Date | null | undefined,
	day: 'numeric' | '2-digit' = 'numeric'
): string {
	if (!value) return '';
	const date = value instanceof Date ? value : new Date(value);
	if (Number.isNaN(date.getTime())) return '';
	return new Intl.DateTimeFormat(LOCALE_ID, {
		day,
		month: 'long',
		year: 'numeric'
	}).format(date);
}

const SAFE_LOGO_MIMES = new Set(['image/png', 'image/jpeg', 'image/jpg', 'image/webp']);

export type SekolahLogoKind = 'logo' | 'logoDinas';

export function sekolahLogoMetaKey(sekolahId: number, kind: SekolahLogoKind): string {
	return kind === 'logo'
		? `sekolah.${sekolahId}.logo_blob`
		: `sekolah.${sekolahId}.logo_dinas_blob`;
}

async function readLogoBlobMeta(
	sekolahId: number,
	kind: SekolahLogoKind
): Promise<{ url: string; type: string } | null> {
	try {
		const row = await db.query.tableAppMeta.findFirst({
			where: eq(tableAppMeta.key, sekolahLogoMetaKey(sekolahId, kind))
		});
		if (!row?.value) return null;
		const parsed = JSON.parse(row.value) as { url?: unknown; type?: unknown };
		if (typeof parsed.url === 'string' && parsed.url.trim()) {
			const rawType = typeof parsed.type === 'string' ? parsed.type.toLowerCase() : 'image/png';
			return {
				url: parsed.url.trim(),
				type: SAFE_LOGO_MIMES.has(rawType) ? rawType : 'image/png'
			};
		}
	} catch {
		// Fall back to database binary column.
	}
	return null;
}

/** Upload a school or dinas logo to Vercel Blob and persist its URL in app_meta. */
export async function saveSekolahLogoToBlob(
	sekolahId: number,
	kind: SekolahLogoKind,
	bytes: Uint8Array,
	mime: string
): Promise<{ url: string; type: string }> {
	const safeMime = SAFE_LOGO_MIMES.has(mime.toLowerCase()) ? mime.toLowerCase() : 'image/png';
	const ext =
		safeMime === 'image/jpeg' || safeMime === 'image/jpg'
			? 'jpg'
			: safeMime === 'image/webp'
				? 'webp'
				: 'png';
	const previous = await readLogoBlobMeta(sekolahId, kind);

	const slug = kind === 'logo' ? 'logo' : 'logo-dinas';
	const uploaded = await uploadBlobFile(
		`sekolah-logo/sekolah-${sekolahId}-${slug}.${ext}`,
		bytes,
		safeMime,
		{ addRandomSuffix: true }
	);

	const now = new Date().toISOString();
	const metaKey = sekolahLogoMetaKey(sekolahId, kind);
	const value = JSON.stringify({ url: uploaded.url, type: safeMime });
	await db
		.insert(tableAppMeta)
		.values({ key: metaKey, value, createdAt: now, updatedAt: now })
		.onConflictDoUpdate({
			target: tableAppMeta.key,
			set: { value, updatedAt: now }
		});

	if (previous?.url && previous.url !== uploaded.url) {
		await deleteBlobFile(previous.url);
	}

	invalidateLogoCache(sekolahId);
	return { url: uploaded.url, type: safeMime };
}

const migratingLogoKeys = new Set<string>();

async function migrateLegacyLogoBytesToBlob(
	sekolahId: number,
	kind: SekolahLogoKind,
	data: Uint8Array,
	mime: string
): Promise<void> {
	if (!isBlobEnabled() || !data.length) return;
	const lockKey = `${sekolahId}:${kind}`;
	if (migratingLogoKeys.has(lockKey)) return;
	migratingLogoKeys.add(lockKey);
	try {
		const saved = await saveSekolahLogoToBlob(sekolahId, kind, data, mime);
		const verified = await readBlobFile(saved.url);
		if (!verified || verified.data.length !== data.byteLength) {
			console.warn(`[blob] skip clearing ${kind} DB column: verify length mismatch`);
			return;
		}
		await db
			.update(tableSekolah)
			.set(
				kind === 'logo'
					? { logo: null, updatedAt: new Date().toISOString() }
					: { logoDinas: null, updatedAt: new Date().toISOString() }
			)
			.where(eq(tableSekolah.id, sekolahId));
		invalidateCache(CACHE_TAGS.sekolah);
	} catch (err) {
		console.warn(`[blob] lazy migration for sekolah#${sekolahId} ${kind} skipped:`, err);
	} finally {
		migratingLogoKeys.delete(lockKey);
	}
}

/** Read logo bytes from Vercel Blob first, falling back to the legacy SQLite BLOB column. */
export async function getSekolahLogoBinary(
	sekolahId: number,
	kind: SekolahLogoKind
): Promise<{ data: Uint8Array; type: string } | null> {
	const cache = kind === 'logo' ? sekolahLogoBinaryCache : sekolahLogoDinasBinaryCache;
	const cached = cache.get(sekolahId);
	if (cached && cached.expires > Date.now()) {
		return { data: cached.data, type: cached.type };
	}

	const blobMeta = await readLogoBlobMeta(sekolahId, kind);
	if (blobMeta) {
		const blob = await readBlobFile(blobMeta.url);
		if (blob?.data.length) {
			const data = new Uint8Array(blob.data);
			const rawType = (blobMeta.type || blob.contentType || 'image/png')
				.split(';')[0]
				.toLowerCase();
			const type = SAFE_LOGO_MIMES.has(rawType) ? rawType : 'image/png';
			cache.set(sekolahId, { data, type, expires: Date.now() + LOGO_CACHE_TTL });
			return { data, type };
		}
	}

	const row = await db.query.tableSekolah.findFirst({
		columns:
			kind === 'logo'
				? { logo: true, logoType: true, logoDinas: true, logoDinasType: true }
				: { logoDinas: true, logoDinasType: true },
		where: eq(tableSekolah.id, sekolahId)
	});
	const rawBytes =
		kind === 'logo' ? (row as { logo?: Uint8Array | null } | undefined)?.logo : row?.logoDinas;
	const rawMime = (
		(kind === 'logo'
			? (row as { logoType?: string | null } | undefined)?.logoType
			: row?.logoDinasType) || 'image/png'
	).toLowerCase();
	if (rawBytes?.length && SAFE_LOGO_MIMES.has(rawMime)) {
		const data = new Uint8Array(rawBytes);
		if (isBlobEnabled() && !blobMeta) {
			await migrateLegacyLogoBytesToBlob(sekolahId, kind, data, rawMime);
			// Also migrate sibling logoDinas on the first logo fetch so both move off SQLite.
			if (kind === 'logo' && row?.logoDinas?.length) {
				const dinasMime = (row.logoDinasType || 'image/png').toLowerCase();
				if (SAFE_LOGO_MIMES.has(dinasMime)) {
					const existingDinasBlob = await readLogoBlobMeta(sekolahId, 'logoDinas');
					if (!existingDinasBlob) {
						await migrateLegacyLogoBytesToBlob(
							sekolahId,
							'logoDinas',
							new Uint8Array(row.logoDinas),
							dinasMime
						);
					}
				}
			}
		}
		cache.set(sekolahId, { data, type: rawMime, expires: Date.now() + LOGO_CACHE_TTL });
		return { data, type: rawMime };
	}
	return null;
}

export async function getLogoSrc(sekolahId: number): Promise<string | null> {
	const cached = logoSrcCache.get(sekolahId);
	if (cached && cached.expires > Date.now()) return cached.src;

	const binary = await getSekolahLogoBinary(sekolahId, 'logo');
	if (binary?.data.length) {
		const src = `data:${binary.type};base64,${Buffer.from(binary.data).toString('base64')}`;
		logoSrcCache.set(sekolahId, { src, expires: Date.now() + LOGO_CACHE_TTL });
		return src;
	}
	return null;
}

export async function getLogoDinasSrc(sekolahId: number): Promise<string | null> {
	const cached = logoDinasSrcCache.get(sekolahId);
	if (cached && cached.expires > Date.now()) return cached.src;

	const binary = await getSekolahLogoBinary(sekolahId, 'logoDinas');
	if (binary?.data.length) {
		const src = `data:${binary.type};base64,${Buffer.from(binary.data).toString('base64')}`;
		logoDinasSrcCache.set(sekolahId, { src, expires: Date.now() + LOGO_CACHE_TTL });
		return src;
	}
	return null;
}

export function fallbackTempat(sekolah: NonNullable<App.Locals['sekolah']>): string {
	const explicit = sekolah.lokasiTandaTangan?.trim();
	if (explicit) return explicit;
	const alamat = sekolah.alamat;
	if (!alamat) return '';
	return alamat.kabupaten || alamat.kecamatan || alamat.desa || '';
}

export function composeAlamat(sekolah: NonNullable<App.Locals['sekolah']>): string {
	const alamat = sekolah.alamat;
	if (!alamat) return '';
	const parts = [alamat.jalan, alamat.desa, alamat.kecamatan, alamat.kabupaten, alamat.provinsi]
		.map((part) => (part ?? '').trim())
		.filter((part) => part.length > 0 && part !== '-');
	return parts.join(', ');
}
