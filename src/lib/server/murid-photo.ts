import { isPrivateBlobUrl } from '$lib/server/blob-storage';

export function muridPhotoSrc(id: number, stored: string | null): string | null {
	if (!stored || !isPrivateBlobUrl(stored)) return stored;
	const version = new URL(stored).pathname.split('/').at(-1) ?? '';
	return `/api/murid-photo/${id}?v=${encodeURIComponent(version)}`;
}
