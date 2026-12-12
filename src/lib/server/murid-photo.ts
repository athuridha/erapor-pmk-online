import fs from 'node:fs';
import path from 'node:path';
import { isBlobUrl, isPrivateBlobUrl, readBlobDataUri } from '$lib/server/blob-storage';
import { uploadsDir } from '$lib/server/data-dirs';

export async function readMuridPhotoDataUri(
	stored: string | null | undefined
): Promise<string | null> {
	if (!stored) return null;
	if (isBlobUrl(stored)) return readBlobDataUri(stored, 'image/jpeg');

	try {
		const root = fs.realpathSync(uploadsDir());
		const filePath = fs.realpathSync(path.resolve(root, stored));
		const relative = path.relative(root, filePath);
		if (
			!relative ||
			relative === '..' ||
			relative.startsWith(`..${path.sep}`) ||
			path.isAbsolute(relative)
		) {
			return null;
		}

		const buffer = fs.readFileSync(filePath);
		const ext = path.extname(filePath).toLowerCase();
		const mime = ext === '.png' ? 'image/png' : 'image/jpeg';
		return `data:${mime};base64,${buffer.toString('base64')}`;
	} catch {
		return null;
	}
}

export function muridPhotoSrc(id: number, stored: string | null): string | null {
	if (!stored || !isPrivateBlobUrl(stored)) return stored;
	const version = new URL(stored).pathname.split('/').at(-1) ?? '';
	return `/api/murid-photo/${id}?v=${encodeURIComponent(version)}`;
}
