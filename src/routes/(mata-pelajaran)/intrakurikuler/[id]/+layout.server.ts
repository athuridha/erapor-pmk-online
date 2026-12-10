import db from '$lib/server/db';
import { resolveSekolahAcademicContext } from '$lib/server/db/academic';
import { ensureJurusanSchema } from '$lib/server/db/ensure-jurusan';
import { tableMataPelajaran } from '$lib/server/db/schema.js';
import { canAccessKelas } from '$lib/server/kelas-akses';
import { error } from '@sveltejs/kit';
import { eq } from 'drizzle-orm';
import { isAdminUser } from '../../../pengguna/permissions';

export async function load({ params, locals }) {
	if (!locals.user) error(401, 'Silakan login terlebih dahulu');
	const sekolahId = locals.sekolah?.id;
	if (!sekolahId) error(401, 'Sekolah aktif tidak ditemukan');
	const mapelId = Number(params.id);
	if (!Number.isInteger(mapelId) || mapelId <= 0) error(400, 'ID mata pelajaran tidak valid');

	await ensureJurusanSchema();

	const [academic, mapel] = await Promise.all([
		resolveSekolahAcademicContext(sekolahId),
		db.query.tableMataPelajaran.findFirst({
			where: eq(tableMataPelajaran.id, mapelId),
			with: { kelas: { with: { jurusan: { columns: { id: true, kode: true, nama: true } } } } }
		})
	]);
	if (
		!mapel ||
		mapel.kelas.sekolahId !== sekolahId ||
		(academic.activeSemesterId && mapel.kelas.semesterId !== academic.activeSemesterId)
	) {
		error(404, `Data mata pelajaran tidak ditemukan pada semester aktif`);
	}
	if (!isAdminUser(locals.user) && !(await canAccessKelas(locals.user, sekolahId, mapel.kelasId))) {
		error(403, 'Anda tidak berwenang mengakses mata pelajaran di kelas ini');
	}
	return {
		mapel,
		meta: { title: `Mata Pelajaran - ${mapel.nama}` }
	};
}
