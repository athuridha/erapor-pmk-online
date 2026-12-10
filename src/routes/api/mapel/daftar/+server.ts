import db from '$lib/server/db';
import { resolveSekolahAcademicContext } from '$lib/server/db/academic';
import { canAccessKelas } from '$lib/server/kelas-akses';
import { getAksesMapelUser } from '$lib/server/mapel-access';
import { tableKelas, tableMataPelajaran } from '$lib/server/db/schema';
import { error, json } from '@sveltejs/kit';
import { and, asc, eq, inArray } from 'drizzle-orm';

export async function GET({ url, locals }) {
	const sekolahId = locals.sekolah?.id;
	if (!locals.user || !sekolahId) {
		throw error(401, 'Unauthorized');
	}

	const kelasIdRaw = url.searchParams.get('kelas_id');
	if (!kelasIdRaw) {
		throw error(400, 'kelas_id required');
	}
	const kelasId = Number(kelasIdRaw);
	if (!Number.isInteger(kelasId) || kelasId <= 0) {
		throw error(400, 'Invalid kelas_id');
	}

	const activeSemesterId =
		locals.activeSemesterId ?? (await resolveSekolahAcademicContext(sekolahId)).activeSemesterId;

	const kelas = await db.query.tableKelas.findFirst({
		columns: { id: true, sekolahId: true, semesterId: true },
		where: and(
			eq(tableKelas.id, kelasId),
			eq(tableKelas.sekolahId, sekolahId),
			activeSemesterId ? eq(tableKelas.semesterId, activeSemesterId) : undefined
		)
	});

	if (!kelas) {
		throw error(404, 'Kelas tidak ditemukan');
	}
	if (!(await canAccessKelas(locals.user, sekolahId, kelasId))) {
		throw error(403, 'Akses kelas ditolak');
	}

	let where = eq(tableMataPelajaran.kelasId, kelasId);

	// Guru mapel ('user') hanya melihat mapel yang berhak dia akses
	// (termasuk sub pembelajaran induknya).
	const user = locals.user as
		{ id?: number; type?: string; mataPelajaranId?: number | null } | undefined;
	if (user?.type === 'user' && typeof user.id === 'number') {
		const akses = await getAksesMapelUser(
			{ id: user.id, mataPelajaranId: user.mataPelajaranId },
			kelasId
		);
		const ids = Array.from(akses.ids);
		if (!ids.length) {
			return json([]);
		}
		where = and(where, inArray(tableMataPelajaran.id, ids))!;
	}

	const mapelList = await db.query.tableMataPelajaran.findMany({
		columns: { id: true, nama: true },
		where,
		orderBy: asc(tableMataPelajaran.nama)
	});

	return json(mapelList);
}
