import { urutanNama } from '$lib/server/urutan-nama';
import db from '$lib/server/db';
import { managedWaliKelasIdSet } from '$lib/server/kelas-akses';
import { tableKelas, tableMurid } from '$lib/server/db/schema';
import { error, json } from '@sveltejs/kit';
import { and, eq, inArray, ne, or, sql } from 'drizzle-orm';
import { isAdminUser } from '../../../pengguna/permissions';

export async function GET({ url, locals }) {
	const sekolahId = locals.sekolah?.id;
	if (!locals.user || !sekolahId) {
		throw error(401, 'Silakan login terlebih dahulu.');
	}

	const adminMode = isAdminUser(locals.user);
	const waliSet = adminMode
		? new Set<number>()
		: await managedWaliKelasIdSet(locals.user, sekolahId);
	if (!adminMode && waliSet.size === 0) {
		throw error(403, 'Anda tidak memiliki izin mengelola kelas murid.');
	}

	const targetKelasId = Number(url.searchParams.get('target_kelas_id') ?? '');
	if (!Number.isInteger(targetKelasId) || targetKelasId <= 0) {
		throw error(400, 'Kelas tujuan wajib dipilih.');
	}

	const targetKelas = await db.query.tableKelas.findFirst({
		columns: { id: true, nama: true, semesterId: true, sekolahId: true },
		where: and(eq(tableKelas.id, targetKelasId), eq(tableKelas.sekolahId, sekolahId))
	});
	if (!targetKelas) {
		throw error(404, 'Kelas tujuan tidak ditemukan.');
	}
	if (!adminMode && !waliSet.has(targetKelas.id)) {
		throw error(403, 'Anda hanya dapat memasukkan murid ke kelas perwalian Anda.');
	}

	const q = (url.searchParams.get('q') ?? '').trim();
	const sumber = url.searchParams.get('sumber') ?? 'semua';

	const sumberCondition =
		sumber === 'belum_ada_kelas'
			? eq(tableMurid.belumAdaKelas, true)
			: sumber === 'kelas_lain'
				? and(
						eq(tableMurid.belumAdaKelas, false),
						eq(tableMurid.status, 'aktif'),
						ne(tableMurid.kelasId, targetKelas.id)
					)
				: sumber === 'non_aktif'
					? and(
							eq(tableMurid.belumAdaKelas, false),
							inArray(tableMurid.status, ['keluar', 'pindah'])
						)
					: or(
							eq(tableMurid.belumAdaKelas, true),
							ne(tableMurid.kelasId, targetKelas.id),
							inArray(tableMurid.status, ['keluar', 'pindah'])
						);

	const searchCondition = q
		? or(
				sql`${tableMurid.nama} LIKE ${'%' + q + '%'} COLLATE NOCASE`,
				sql`${tableMurid.nis} LIKE ${'%' + q + '%'} COLLATE NOCASE`,
				sql`${tableMurid.nisn} LIKE ${'%' + q + '%'} COLLATE NOCASE`
			)
		: undefined;

	const rows = await db.query.tableMurid.findMany({
		columns: {
			id: true,
			nama: true,
			nis: true,
			nisn: true,
			status: true,
			kelasId: true,
			belumAdaKelas: true
		},
		with: {
			kelas: { columns: { id: true, nama: true } }
		},
		where: and(
			eq(tableMurid.sekolahId, sekolahId),
			eq(tableMurid.semesterId, targetKelas.semesterId),
			sumberCondition,
			searchCondition
		),
		orderBy: urutanNama(tableMurid),
		limit: 80
	});

	return json({
		items: rows.map((r) => ({
			id: r.id,
			nama: r.nama,
			nis: r.nis,
			nisn: r.nisn,
			status: r.status,
			kelasId: r.kelasId,
			belumAdaKelas: r.belumAdaKelas,
			kelasNama: r.belumAdaKelas ? 'Belum Ada Kelas' : (r.kelas?.nama ?? '-')
		}))
	});
}
