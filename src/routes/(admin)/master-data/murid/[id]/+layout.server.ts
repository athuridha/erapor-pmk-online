import db from '$lib/server/db/index.js';
import { resolveSekolahAcademicContext } from '$lib/server/db/academic';
import { tableMurid } from '$lib/server/db/schema.js';
import { canAccessKelas, managedWaliKelasIdSet } from '$lib/server/kelas-akses';
import { error } from '@sveltejs/kit';
import { and, eq } from 'drizzle-orm';
import { isAdminUser, isAuthorizedUser } from '../../../../pengguna/permissions';

export async function load({ params, locals }) {
	if (!locals.user) error(401, 'Silakan login terlebih dahulu');
	const sekolahId = locals.sekolah?.id;
	if (!sekolahId) error(401, 'Sekolah aktif tidak ditemukan');
	if (!isAdminUser(locals.user) && !isAuthorizedUser(['informasi_umum_murid'], locals.user)) {
		error(403, 'Anda tidak memiliki akses untuk melihat data murid');
	}
	const muridId = Number(params.id);
	if (!Number.isInteger(muridId) || muridId <= 0) error(400, 'ID murid tidak valid');

	const [academic, murid] = await Promise.all([
		resolveSekolahAcademicContext(sekolahId),
		db.query.tableMurid.findFirst({
			where: and(eq(tableMurid.id, muridId), eq(tableMurid.sekolahId, sekolahId)),
			with: { kelas: true, alamat: true, ibu: true, ayah: true, wali: true, lampiran: true }
		})
	]);
	if (!murid) error(404, `Data murid tidak ditemukan`);
	if (academic.activeSemesterId && murid.semesterId !== academic.activeSemesterId) {
		error(404, `Data murid tidak ditemukan pada semester aktif`);
	}
	const adminMode = isAdminUser(locals.user);
	if (!adminMode && !murid.belumAdaKelas && murid.kelasId) {
		const allowed = await canAccessKelas(locals.user, sekolahId, murid.kelasId);
		if (!allowed) error(403, 'Anda tidak berwenang mengakses murid dari kelas ini');
	}
	const waliSet = !adminMode
		? await managedWaliKelasIdSet(locals.user, sekolahId, academic.activeSemesterId)
		: new Set<number>();
	const canEditMurid =
		adminMode || Boolean(!murid.belumAdaKelas && murid.kelasId && waliSet.has(murid.kelasId));
	return { murid, canEditMurid, meta: { title: 'Detail Murid' } };
}
