import { eq } from 'drizzle-orm';
import { cached, CACHE_TAGS } from '$lib/server/cache';
import db from '$lib/server/db';
import { tableSekolah } from '$lib/server/db/schema';

export function loadSekolahProfile(sekolahId = 0) {
	return cached(`${CACHE_TAGS.sekolah}:${sekolahId}`, () =>
		db.query.tableSekolah.findFirst({
			columns: { logo: false, logoDinas: false },
			with: {
				alamat: true,
				kepalaSekolah: { columns: { id: true, nama: true, nip: true } }
			},
			where: sekolahId ? eq(tableSekolah.id, sekolahId) : undefined
		})
	);
}
