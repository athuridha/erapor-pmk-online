import db from '$lib/server/db/index.js';
import { tableMurid } from '$lib/server/db/schema.js';
import { error } from '@sveltejs/kit';
import { and, eq } from 'drizzle-orm';
import { isAdminUser } from '../../../../../pengguna/permissions';
import { deleteMuridFiles } from '$lib/server/murid-files';

export async function load({ locals }) {
	if (!isAdminUser(locals.user)) {
		error(403, 'Akses ditolak');
	}
	return { meta: { title: 'Hapus Murid' } };
}

export const actions = {
	async delete({ params, locals }) {
		if (!isAdminUser(locals.user)) {
			error(403, 'Hanya admin/kepala sekolah yang dapat menghapus data murid');
		}
		const sekolahId = locals.sekolah?.id;
		if (!sekolahId) {
			error(401, 'Sekolah aktif tidak ditemukan');
		}
		const muridId = Number(params.id);
		if (!Number.isInteger(muridId) || muridId <= 0) {
			error(400, 'ID murid tidak valid');
		}
		const existing = await db.query.tableMurid.findFirst({
			columns: { id: true, foto: true },
			where: and(eq(tableMurid.id, muridId), eq(tableMurid.sekolahId, sekolahId))
		});
		if (!existing) {
			error(404, 'Data murid tidak ditemukan di sekolah aktif');
		}
		try {
			await deleteMuridFiles([existing]);
		} catch (cause) {
			console.error('[murid] gagal menghapus berkas fisik murid', cause);
			error(502, 'Berkas murid belum dapat dihapus. Data murid tetap disimpan.');
		}
		await db
			.delete(tableMurid)
			.where(and(eq(tableMurid.id, muridId), eq(tableMurid.sekolahId, sekolahId)));
		return { message: `Data murid berhasil dihapus` };
	}
};
