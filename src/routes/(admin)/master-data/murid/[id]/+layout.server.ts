import db from '$lib/server/db/index.js';
import { resolveSekolahAcademicContext } from '$lib/server/db/academic';
import { tableMurid } from '$lib/server/db/schema.js';
import { canAccessKelas, managedWaliKelasIdSet } from '$lib/server/kelas-akses';
import { error } from '@sveltejs/kit';
import { and, eq } from 'drizzle-orm';
import { isAdminUser, isAuthorizedUser } from '../../../../pengguna/permissions';
import { loadMuridProgressionSummaries } from '$lib/server/murid-riwayat';
import { muridPhotoSrc } from '$lib/server/murid-photo';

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
	const adminMode = isAdminUser(locals.user);
	const isCrossSemesterAlumni = Boolean(
		adminMode &&
		murid.status === 'lulus' &&
		academic.activeSemesterId &&
		murid.semesterId !== academic.activeSemesterId
	);
	if (
		academic.activeSemesterId &&
		murid.semesterId !== academic.activeSemesterId &&
		!isCrossSemesterAlumni
	) {
		error(404, `Data murid tidak ditemukan pada semester aktif`);
	}
	if (!adminMode) {
		if (murid.belumAdaKelas || !murid.kelasId) {
			error(404, 'Data murid tidak ditemukan pada kelas yang dapat Anda akses');
		}
		const allowed = await canAccessKelas(locals.user, sekolahId, murid.kelasId);
		if (!allowed) error(403, 'Anda tidak berwenang mengakses murid dari kelas ini');
	}
	const waliSet = !adminMode
		? await managedWaliKelasIdSet(locals.user, sekolahId, academic.activeSemesterId)
		: new Set<number>();
	const canEditMurid =
		adminMode || Boolean(!murid.belumAdaKelas && murid.kelasId && waliSet.has(murid.kelasId));
	const realActiveSemesterId =
		academic.tahunAjaranList.flatMap((ta) => ta.semester).find((sem) => sem.isAktif)?.id ??
		academic.activeSemesterId ??
		null;
	const progresMap = await loadMuridProgressionSummaries(
		sekolahId,
		[
			{
				id: murid.id,
				nis: murid.nis,
				nisn: murid.nisn,
				kelasNama: murid.belumAdaKelas ? null : (murid.kelas?.nama ?? null),
				status: murid.status
			}
		],
		murid.semesterId,
		realActiveSemesterId
	);
	return {
		murid: { ...murid, foto: muridPhotoSrc(murid.id, murid.foto) },
		canEditMurid,
		progres: progresMap.get(murid.id) ?? null,
		meta: { title: 'Detail Murid' }
	};
}
