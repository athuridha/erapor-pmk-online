import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import {
	listEkstrakurikulerBinaan,
	loadEkstrakurikulerAnggota
} from '$lib/server/ekstrakurikuler-anggota';

export const GET: RequestHandler = async ({ params, locals }) => {
	const sekolahId = locals.sekolah?.id;
	if (!locals.user || !sekolahId) {
		return json({ message: 'Masuk kembali untuk membuka daftar peserta.' }, { status: 401 });
	}

	const ekstrakurikulerId = Number(params.id);
	if (!Number.isInteger(ekstrakurikulerId) || ekstrakurikulerId <= 0) {
		return json({ message: 'Pilih ekstrakurikuler yang akan dikelola.' }, { status: 400 });
	}

	const [ekstra] = await listEkstrakurikulerBinaan(locals, ekstrakurikulerId);
	if (!ekstra) {
		return json(
			{ message: 'Peserta hanya dapat diatur oleh pembina yang ditugaskan.' },
			{ status: 403 }
		);
	}

	const payload = await loadEkstrakurikulerAnggota({ sekolahId, ekstrakurikulerId });
	if (!payload) return json({ message: 'Data peserta tidak ditemukan.' }, { status: 404 });
	return json(payload);
};
