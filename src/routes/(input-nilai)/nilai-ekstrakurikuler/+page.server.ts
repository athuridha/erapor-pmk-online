import { fail } from '@sveltejs/kit';
import { listEkstrakurikulerBinaan } from '$lib/server/ekstrakurikuler-anggota';
import {
	getEkstraUntukPenilaian,
	loadNilaiEkstra,
	parseNilaiEkstra,
	simpanNilaiEkstra
} from '$lib/server/penilaian-ekstrakurikuler';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals, url, depends }) => {
	depends('app:nilai-ekstrakurikuler');
	const kegiatan = await listEkstrakurikulerBinaan(locals);
	const id = Number(url.searchParams.get('ekstrakurikuler_id'));
	const pilihan = kegiatan.find((item) => item.id === id) ?? kegiatan[0] ?? null;
	return {
		meta: { title: 'Nilai Ekstrakurikuler' },
		kegiatan: kegiatan.map(({ id, nama }) => ({ id, nama })),
		pilihan: pilihan ? { id: pilihan.id, nama: pilihan.nama } : null,
		anggotaHref: pilihan?.semuaKelas === 0
			? '/ekstrakurikuler?kelas_id=' + pilihan.kelasId
			: '/ekstrakurikuler',
		peserta: pilihan && locals.sekolah ? await loadNilaiEkstra(locals.sekolah.id, pilihan) : []
	};
};

export const actions: Actions = {
	async simpan({ locals, request }) {
		const form = await request.formData();
		const ekstra = await getEkstraUntukPenilaian(locals, Number(form.get('ekstrakurikulerId')));
		let payload: unknown;
		try {
			payload = JSON.parse(String(form.get('nilai') ?? ''));
		} catch {
			return fail(400, { fail: 'Data nilai tidak dapat dibaca. Muat ulang halaman.' });
		}
		const rows = parseNilaiEkstra(payload);
		if (!rows)
			return fail(400, {
				fail: 'Pilih kategori nilai dan batasi deskripsi hingga 1.000 karakter.'
			});
		const count = await simpanNilaiEkstra(locals.sekolah!.id, ekstra, rows);
		return { message: count ? 'Nilai ekstrakurikuler disimpan.' : 'Belum ada perubahan nilai.' };
	}
};
