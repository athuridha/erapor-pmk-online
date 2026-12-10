import type { RequestHandler } from './$types';
import db from '$lib/server/db';
import { resolveSekolahAcademicContext } from '$lib/server/db/academic';
import { tableMataPelajaran, tableTujuanPembelajaran } from '$lib/server/db/schema';
import { canAccessKelas } from '$lib/server/kelas-akses';
import { groupFormatifByLingkup } from '$lib/nilai-sumatif-lingkup';
import { and, asc, eq, isNull, or } from 'drizzle-orm';

export const GET: RequestHandler = async ({ params, locals }) => {
	if (!locals.user || !locals.sekolah?.id) {
		return new Response(JSON.stringify({ error: 'Authentication required' }), { status: 401 });
	}
	const mapelId = Number(params.mapelId ?? NaN);
	if (!Number.isInteger(mapelId) || mapelId <= 0) {
		return new Response(JSON.stringify({ error: 'mapelId invalid' }), { status: 400 });
	}

	try {
		const activeSemesterId =
			locals.activeSemesterId ??
			(await resolveSekolahAcademicContext(locals.sekolah.id)).activeSemesterId;
		const mapel = await db.query.tableMataPelajaran.findFirst({
			columns: { id: true, kelasId: true },
			with: { kelas: { columns: { sekolahId: true, semesterId: true } } },
			where: eq(tableMataPelajaran.id, mapelId)
		});
		if (
			!mapel ||
			mapel.kelas?.sekolahId !== locals.sekolah.id ||
			(activeSemesterId && mapel.kelas?.semesterId !== activeSemesterId)
		) {
			return new Response(JSON.stringify({ error: 'Mata pelajaran tidak ditemukan' }), {
				status: 404
			});
		}
		if (!(await canAccessKelas(locals.user, locals.sekolah.id, mapel.kelasId))) {
			return new Response(JSON.stringify({ error: 'Akses ditolak' }), { status: 403 });
		}

		// Fetch Formatif TPs in deterministic ID order and group with the exact same helper
		// used by /asesmen-sumatif and /api/asesmen-sumatif/import.
		const rows = await db.query.tableTujuanPembelajaran.findMany({
			columns: { id: true, mataPelajaranId: true, lingkupMateri: true, bobot: true },
			where: and(
				eq(tableTujuanPembelajaran.mataPelajaranId, mapelId),
				or(
					eq(tableTujuanPembelajaran.jenisAsesmen, 'formatif'),
					isNull(tableTujuanPembelajaran.jenisAsesmen)
				)
			),
			orderBy: [asc(tableTujuanPembelajaran.id)]
		});

		const grouped = groupFormatifByLingkup(rows);
		const groups = grouped.map((g) => ({
			name: g.lingkupMateri,
			count: g.cols.length
		}));

		return new Response(JSON.stringify({ groups }), {
			headers: { 'content-type': 'application/json' }
		});
	} catch {
		return new Response(JSON.stringify({ error: 'server error' }), { status: 500 });
	}
};
