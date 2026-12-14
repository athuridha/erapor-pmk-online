import { urutanNama } from '$lib/server/urutan-nama';
import { menurutNama } from '$lib/urutan-nama';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import db from '$lib/server/db';
import { queryInChunks } from '$lib/server/db/chunk';
import { resolveSekolahAcademicContext } from '$lib/server/db/academic';
import { DEFAULT_SMK_JURUSAN_MAP, ensureJurusanSchema } from '$lib/server/db/ensure-jurusan';
import { ensurePortalOrangtuaSchema } from '$lib/server/db/ensure-portal-orangtua';
import {
	tableJurusan,
	tableKelas,
	tableMurid,
	tablePortalOrangtua,
	tablePortalOrangtuaMurid
} from '$lib/server/db/schema';
import { csvCell } from '$lib/server/portal-auth';
import { normalizeKodeJurusan, parseKelasKelompok } from '$lib/tingkat';
import { authority } from '../../pengguna/utils.server';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ locals }) => {
	authority('portal_orang_tua');
	await Promise.all([ensurePortalOrangtuaSchema(), ensureJurusanSchema()]);
	const sekolahId = locals.sekolah?.id;
	if (!sekolahId) return new Response('Sekolah aktif belum dipilih.', { status: 400 });

	const academicContext = await resolveSekolahAcademicContext(sekolahId);
	const activeSemesterId = academicContext.activeSemesterId;

	const accounts = await db.query.tablePortalOrangtua.findMany({
		where: and(eq(tablePortalOrangtua.sekolahId, sekolahId), isNull(tablePortalOrangtua.deletedAt)),
		orderBy: urutanNama(tablePortalOrangtua)
	});
	const accountIds = accounts.map((account) => account.id);
	const links =
		accountIds.length && activeSemesterId != null
			? await queryInChunks(accountIds, (ids) =>
					db
						.select({
							orangtuaId: tablePortalOrangtuaMurid.orangtuaId,
							nama: tableMurid.nama,
							nis: tableMurid.nis,
							belumAdaKelas: tableMurid.belumAdaKelas,
							kelasNama: tableKelas.nama,
							jurusanKode: tableJurusan.kode,
							jurusanNama: tableJurusan.nama
						})
						.from(tablePortalOrangtuaMurid)
						.innerJoin(tableMurid, eq(tablePortalOrangtuaMurid.muridId, tableMurid.id))
						.leftJoin(tableKelas, eq(tableMurid.kelasId, tableKelas.id))
						.leftJoin(tableJurusan, eq(tableKelas.jurusanId, tableJurusan.id))
						.where(
							and(
								inArray(tablePortalOrangtuaMurid.orangtuaId, ids),
								eq(tableMurid.sekolahId, sekolahId),
								eq(tableMurid.semesterId, activeSemesterId)
							)
						)
				)
			: [];

	const children = new Map<number, string[]>();
	const kelasJurusan = new Map<number, string[]>();
	for (const link of links.sort(menurutNama)) {
		const list = children.get(link.orangtuaId) ?? [];
		list.push(`${link.nama} (${link.nis})`);
		children.set(link.orangtuaId, list);

		const kjList = kelasJurusan.get(link.orangtuaId) ?? [];
		if (link.belumAdaKelas || !link.kelasNama) {
			kjList.push('Belum Ada Kelas');
		} else {
			const fallbackKode = parseKelasKelompok(link.kelasNama).jurusan;
			const fallbackNama = fallbackKode
				? DEFAULT_SMK_JURUSAN_MAP[normalizeKodeJurusan(fallbackKode)] || null
				: null;
			const resolvedJurusan =
				link.jurusanNama || fallbackNama || link.jurusanKode || fallbackKode || null;
			kjList.push(resolvedJurusan ? `${link.kelasNama} (${resolvedJurusan})` : link.kelasNama);
		}
		kelasJurusan.set(link.orangtuaId, kjList);
	}

	const lines = [
		['Nama', 'ID Masuk (No HP / NIS)', 'Siswa', 'Kelas / Jurusan', 'Wajib Ganti Sandi', 'Status']
			.map(csvCell)
			.join(','),
		...accounts.map((account) =>
			[
				account.nama,
				account.telepon,
				(children.get(account.id) ?? []).join('; '),
				(kelasJurusan.get(account.id) ?? []).join('; '),
				account.mustChangePassword ? 'Ya' : 'Tidak',
				account.isActive ? 'Aktif' : 'Nonaktif'
			]
				.map(csvCell)
				.join(',')
		)
	];

	return new Response('\uFEFF' + lines.join('\r\n'), {
		headers: {
			'Content-Type': 'text/csv; charset=utf-8',
			'Content-Disposition': 'attachment; filename="akun-portal-orang-tua.csv"',
			'Cache-Control': 'no-store'
		}
	});
};
