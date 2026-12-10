import fs from 'node:fs/promises';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import db from '$lib/server/db';
import { tableAppMeta } from '$lib/server/db/schema';
import { uploadsDir } from '$lib/server/data-dirs';
import {
	deleteBlobFile,
	shouldStoreInBlob,
	readBlobDataUri,
	readBlobFile,
	uploadBlobFile
} from '$lib/server/blob-storage';
import {
	bgCertificateDataUri,
	bgCertificate2DataUri,
	dataUriBytes
} from '$lib/server/bundled-assets';
import { isAuthorizedUser } from '../../routes/pengguna/permissions';

const ALLOWED_TEMPLATES = new Set(['1', '2']);
const MAKS_PIAGAM_BG_BYTES = 4 * 1024 * 1024;
type SupportedPiagamMime = 'image/png' | 'image/jpeg' | 'image/webp';

function detectImageMime(buffer: Buffer): SupportedPiagamMime | null {
	if (
		buffer.length >= 8 &&
		buffer[0] === 0x89 &&
		buffer[1] === 0x50 &&
		buffer[2] === 0x4e &&
		buffer[3] === 0x47 &&
		buffer[4] === 0x0d &&
		buffer[5] === 0x0a &&
		buffer[6] === 0x1a &&
		buffer[7] === 0x0a
	) {
		return 'image/png';
	}
	if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
		return 'image/jpeg';
	}
	if (
		buffer.length >= 12 &&
		buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
		buffer.subarray(8, 12).toString('ascii') === 'WEBP'
	) {
		return 'image/webp';
	}
	return null;
}

// Servable template, or null if not one of the known certificate variants. Keeps
// the source filename under `sekolah-<id>-piagam-bg-<1|2>.png` and blocks any
// path traversal via the `template` route param.
function resolveTemplate(template: string): string | null {
	return ALLOWED_TEMPLATES.has(template) ? template : null;
}

// Mutating the piagam background is a school-level setting. Only admin, kepala
// sekolah, or users holding the school-info permission may upload/delete it.
function canMutate(user: App.Locals['user'] | undefined): boolean {
	return isAuthorizedUser(['informasi_umum_sekolah'], user);
}

async function ensureUploadsDir() {
	const dir = uploadsDir();
	try {
		await fs.mkdir(dir, { recursive: true });
	} catch {
		// ignore
	}
	return dir;
}

function filenameFor(sekolahId: number, template: string) {
	return `sekolah-${sekolahId}-piagam-bg-${template}.png`;
}

function metaKeyFor(sekolahId: number, template: string) {
	return `sekolah.${sekolahId}.piagam_bg.${template}`;
}

async function readPiagamBlobUrl(sekolahId: number, template: string): Promise<string | null> {
	try {
		const row = await db.query.tableAppMeta.findFirst({
			where: eq(tableAppMeta.key, metaKeyFor(sekolahId, template))
		});
		const url = row?.value?.trim();
		return url || null;
	} catch {
		return null;
	}
}

/** Check whether a custom piagam background has been uploaded (Blob or local disk). */
export async function hasCustomPiagamBg(sekolahId: number, template: '1' | '2'): Promise<boolean> {
	if (!sekolahId) return false;
	const blobUrl = await readPiagamBlobUrl(sekolahId, template);
	if (blobUrl) return true;
	try {
		await fs.access(path.join(uploadsDir(), filenameFor(sekolahId, template)));
		return true;
	} catch {
		return false;
	}
}

/** Read custom piagam background as a raster image data URI (Blob first, then local disk). */
export async function getPiagamBgDataUri(
	sekolahId: number,
	template: '1' | '2'
): Promise<string | null> {
	const blobUrl = await readPiagamBlobUrl(sekolahId, template);
	if (blobUrl) {
		const uri = await readBlobDataUri(blobUrl, 'image/png');
		if (uri) return uri;
	}
	try {
		const filePath = path.join(uploadsDir(), filenameFor(sekolahId, template));
		const data = await fs.readFile(filePath);
		const mime = detectImageMime(data) ?? 'image/png';
		return `data:${mime};base64,${Buffer.from(data).toString('base64')}`;
	} catch {
		return null;
	}
}

export async function handleGet({
	params,
	locals
}: {
	params: Record<string, string>;
	locals: App.Locals;
}) {
	const template = params.template;
	const sekolahId = locals.sekolah?.id;
	const staticFile = async (tpl: string | null) => {
		// Latar bawaan di-inline lewat bundle (bundled-assets) — bebas filesystem
		// saat runtime (dibutuhkan pada serverless Vercel).
		const uri = tpl === '2' ? bgCertificate2DataUri : bgCertificateDataUri;
		return dataUriBytes(uri);
	};

	const resolved = resolveTemplate(template);
	if (!sekolahId || !resolved) {
		// No active school or unknown template: serve the static default only.
		return new Response(Buffer.from(await staticFile(resolved)), {
			headers: { 'Content-Type': 'image/png' }
		});
	}

	const blobUrl = await readPiagamBlobUrl(sekolahId, resolved);
	if (blobUrl) {
		const blob = await readBlobFile(blobUrl);
		if (blob?.data.length) {
			const mime = detectImageMime(blob.data) ?? 'image/png';
			return new Response(new Uint8Array(blob.data), {
				headers: { 'Content-Type': mime, 'Cache-Control': 'no-cache' }
			});
		}
	}

	const dir = await ensureUploadsDir();
	const filePath = path.join(dir, filenameFor(sekolahId, resolved));
	try {
		const data = await fs.readFile(filePath);
		const mime = detectImageMime(data) ?? 'image/png';
		return new Response(Buffer.from(data), { headers: { 'Content-Type': mime } });
	} catch {
		return new Response(Buffer.from(await staticFile(resolved)), {
			headers: { 'Content-Type': 'image/png' }
		});
	}
}

export async function handlePost({
	params,
	locals,
	request
}: {
	params: Record<string, string>;
	locals: App.Locals;
	request: Request;
}) {
	const template = params.template;
	const sekolahId = locals.sekolah?.id;
	if (!sekolahId) return new Response('Sekolah aktif tidak ditemukan.', { status: 401 });
	if (!canMutate(locals.user)) return new Response('Akses ditolak.', { status: 403 });
	const resolved = resolveTemplate(template);
	if (!resolved) return new Response('Template tidak valid.', { status: 400 });

	const contentType = request.headers.get('content-type') || '';
	if (!contentType.includes('multipart/form-data')) {
		return new Response('Bad request', { status: 400 });
	}

	const formData = await request.formData();
	const file = formData.get('bg') as File | null;
	if (!file || !file.size) {
		return new Response('No file', { status: 400 });
	}
	if (file.size > MAKS_PIAGAM_BG_BYTES) {
		return new Response('Ukuran gambar maksimal 4 MB.', { status: 400 });
	}

	if (!/^image\/(png|jpeg|jpg|webp)$/i.test(file.type)) {
		return new Response('Format gambar harus PNG, JPG, atau WEBP.', { status: 400 });
	}

	const buffer = Buffer.from(await file.arrayBuffer());
	const detectedMime = detectImageMime(buffer);
	if (!detectedMime) {
		return new Response('Isi gambar tidak valid (harus PNG, JPG, atau WEBP).', { status: 400 });
	}

	if (shouldStoreInBlob()) {
		const previousUrl = await readPiagamBlobUrl(sekolahId, resolved);
		const uploaded = await uploadBlobFile(
			`piagam-bg/${filenameFor(sekolahId, resolved)}`,
			buffer,
			detectedMime,
			{ addRandomSuffix: true }
		);
		const now = new Date().toISOString();
		const key = metaKeyFor(sekolahId, resolved);
		await db
			.insert(tableAppMeta)
			.values({ key, value: uploaded.url, createdAt: now, updatedAt: now })
			.onConflictDoUpdate({
				target: tableAppMeta.key,
				set: { value: uploaded.url, updatedAt: now }
			});
		if (previousUrl && previousUrl !== uploaded.url) {
			await deleteBlobFile(previousUrl);
		}
		return new Response('OK');
	}

	const dir = await ensureUploadsDir();
	const resolvedPath = path.resolve(dir, filenameFor(sekolahId, resolved));
	if (!resolvedPath.startsWith(path.resolve(dir) + path.sep)) {
		return new Response('Path tidak valid.', { status: 403 });
	}
	await fs.writeFile(resolvedPath, buffer, { mode: 0o644 });

	return new Response('OK');
}

export async function handleDelete({
	params,
	locals
}: {
	params: Record<string, string>;
	locals: App.Locals;
}) {
	const template = params.template;
	const sekolahId = locals.sekolah?.id;
	if (!sekolahId) return new Response('Sekolah aktif tidak ditemukan.', { status: 401 });
	if (!canMutate(locals.user)) return new Response('Akses ditolak.', { status: 403 });
	const resolved = resolveTemplate(template);
	if (!resolved) return new Response('Template tidak valid.', { status: 400 });

	const blobUrl = await readPiagamBlobUrl(sekolahId, resolved);
	if (blobUrl) {
		await deleteBlobFile(blobUrl);
		await db
			.delete(tableAppMeta)
			.where(eq(tableAppMeta.key, metaKeyFor(sekolahId, resolved)))
			.catch(() => {});
	}

	const dir = await ensureUploadsDir();
	const filePath = path.join(dir, filenameFor(sekolahId, resolved));
	try {
		// attempt to unlink; ignore if not exists
		await fs.unlink(filePath);
	} catch {
		// ignore
	}
	return new Response('OK');
}
