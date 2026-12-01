import { playSoundOnServer } from '$lib/server/bell-scheduler';
import { error, json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { isAdminUser } from '../../../pengguna/permissions';

const SAFE_TIPE_RE = /^[a-z0-9_-]{1,40}$/i;

export const POST: RequestHandler = async ({ request, locals }) => {
	const sekolahId = locals.sekolah?.id;
	if (!locals.user || !sekolahId) error(401, 'Sekolah tidak ditemukan');

	if (!isAdminUser(locals.user)) {
		error(403, 'Anda tidak memiliki izin');
	}

	const body = await request.json();
	const tipe = typeof body?.tipe === 'string' ? body.tipe.trim() : '';
	if (!tipe || !SAFE_TIPE_RE.test(tipe)) error(400, 'Tipe sound tidak valid');

	playSoundOnServer(sekolahId, tipe);

	return json({ message: 'Sound sedang diputar' });
};
