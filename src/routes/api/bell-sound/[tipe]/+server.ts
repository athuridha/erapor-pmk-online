import fs from 'node:fs/promises';
import path from 'node:path';
import db from '$lib/server/db';
import { ensureJadwalBellSchema } from '$lib/server/db/ensure-jadwal-bell';
import { tableBellSounds } from '$lib/server/db/schema';
import { soundsDir } from '$lib/server/data-dirs';
import { deleteBlobFile, readBlobFile, uploadBlobFile } from '$lib/server/blob-storage';
import { isVercel } from '$lib/server/vercel-env';
import { error } from '@sveltejs/kit';
import { eq, and } from 'drizzle-orm';
import type { RequestHandler } from './$types';
import { isAdminUser } from '../../../pengguna/permissions';

const allowedTypes = [
	'upacara',
	'istirahat',
	'selesai_istirahat',
	'pergantian',
	'custom',
	'masuk',
	'pulang'
];

function isValidMp3(buf: Buffer): boolean {
	if (buf.length < 3) return false;
	const hasId3 = buf[0] === 0x49 && buf[1] === 0x44 && buf[2] === 0x33;
	const hasFrameSync = buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0;
	return hasId3 || hasFrameSync;
}

function filePath(dir: string, sekolahId: number, tipe: string) {
	return path.join(dir, `${sekolahId}_${tipe}.mp3`);
}

function blobPath(sekolahId: number, tipe: string, updatedAt: string) {
	return `bell-sound/${sekolahId}_${tipe}_${Date.parse(updatedAt)}.mp3`;
}

export const GET: RequestHandler = async ({ params, locals }) => {
	const sekolahId = locals.sekolah?.id;
	if (!locals.user || !sekolahId) error(401, 'Sekolah tidak ditemukan');

	const tipe = params.tipe;
	if (!allowedTypes.includes(tipe)) error(400, 'Tipe sound tidak valid');

	await ensureJadwalBellSchema();

	const sound = await db.query.tableBellSounds.findFirst({
		where: and(eq(tableBellSounds.sekolahId, sekolahId), eq(tableBellSounds.tipe, tipe))
	});

	if (!sound) error(404, 'Sound tidak ditemukan');

	const dir = soundsDir();
	const fPath = filePath(dir, sekolahId, tipe);
	const safeName = (sound.fileName || `${tipe}.mp3`).replace(/[^\w.\- ]+/g, '_');

	try {
		const stored = sound.updatedAt
			? await readBlobFile(blobPath(sekolahId, tipe, sound.updatedAt), 'private')
			: null;
		const data = stored?.data ?? (await fs.readFile(fPath));
		return new Response(new Uint8Array(data), {
			headers: {
				'Content-Type': 'audio/mpeg',
				'Content-Disposition': `inline; filename="${safeName}"`,
				'Cache-Control': 'private, no-cache',
				'X-Content-Type-Options': 'nosniff'
			}
		});
	} catch {
		error(404, 'Sound tidak ditemukan');
	}
};

export const POST: RequestHandler = async ({ params, request, locals }) => {
	const sekolahId = locals.sekolah?.id;
	if (!locals.user || !sekolahId) error(401, 'Sekolah tidak ditemukan');

	if (!isAdminUser(locals.user)) {
		error(403, 'Anda tidak memiliki izin');
	}

	const tipe = params.tipe;
	if (!allowedTypes.includes(tipe)) error(400, 'Tipe sound tidak valid');

	const formData = await request.formData();
	const file = formData.get('file') as File | null;
	if (!file) error(400, 'File tidak ditemukan');

	if (!file.name.toLowerCase().endsWith('.mp3') && file.type !== 'audio/mpeg') {
		error(400, 'Hanya file MP3 yang dapat diterima');
	}

	const maxSize = 2 * 1024 * 1024;
	if (file.size > maxSize) error(400, 'Ukuran file maksimal 2MB');

	const buffer = Buffer.from(await file.arrayBuffer());
	if (!isValidMp3(buffer)) {
		error(400, 'Isi file bukan MP3 yang valid');
	}

	const safeName = file.name.replace(/[^\w.\- ]+/g, '_') || `${tipe}.mp3`;
	await ensureJadwalBellSchema();
	const timestamp = new Date().toISOString();
	const existing = await db.query.tableBellSounds.findFirst({
		columns: { updatedAt: true },
		where: and(eq(tableBellSounds.sekolahId, sekolahId), eq(tableBellSounds.tipe, tipe))
	});
	let blobUrl: string | undefined;
	if (isVercel()) {
		blobUrl = (
			await uploadBlobFile(blobPath(sekolahId, tipe, timestamp), buffer, 'audio/mpeg', {
				access: 'private',
				addRandomSuffix: false,
				allowOverwrite: false
			})
		).url;
	} else {
		const dir = soundsDir();
		await fs.mkdir(dir, { recursive: true });
		await fs.writeFile(filePath(dir, sekolahId, tipe), buffer, { mode: 0o644 });
	}

	await db
		.insert(tableBellSounds)
		.values({
			sekolahId,
			tipe,
			fileName: safeName,
			mimeType: 'audio/mpeg',
			updatedAt: timestamp
		})
		.onConflictDoUpdate({
			target: [tableBellSounds.sekolahId, tableBellSounds.tipe],
			set: {
				fileName: safeName,
				mimeType: 'audio/mpeg',
				updatedAt: timestamp
			}
		})
		.catch(async (cause) => {
			await deleteBlobFile(blobUrl);
			throw cause;
		});
	if (existing?.updatedAt && existing.updatedAt !== timestamp) {
		await deleteBlobFile(blobPath(sekolahId, tipe, existing.updatedAt), 'private');
	}

	return new Response(JSON.stringify({ message: 'Sound berhasil diupload' }), {
		headers: { 'Content-Type': 'application/json' }
	});
};

export const DELETE: RequestHandler = async ({ params, locals }) => {
	const sekolahId = locals.sekolah?.id;
	if (!locals.user || !sekolahId) error(401, 'Sekolah tidak ditemukan');

	if (!isAdminUser(locals.user)) {
		error(403, 'Anda tidak memiliki izin');
	}

	const tipe = params.tipe;
	if (!allowedTypes.includes(tipe)) error(400, 'Tipe sound tidak valid');

	await ensureJadwalBellSchema();

	const sound = await db.query.tableBellSounds.findFirst({
		where: and(eq(tableBellSounds.sekolahId, sekolahId), eq(tableBellSounds.tipe, tipe))
	});

	if (!sound) error(404, 'Sound tidak ditemukan');

	await db
		.delete(tableBellSounds)
		.where(and(eq(tableBellSounds.sekolahId, sekolahId), eq(tableBellSounds.tipe, tipe)));
	if (sound.updatedAt) await deleteBlobFile(blobPath(sekolahId, tipe, sound.updatedAt), 'private');

	const dir = soundsDir();
	const fPath = filePath(dir, sekolahId, tipe);
	try {
		await fs.unlink(fPath);
	} catch {
		// file may not exist
	}

	return new Response(JSON.stringify({ message: 'Sound berhasil dihapus' }), {
		headers: { 'Content-Type': 'application/json' }
	});
};
