import { urutanNama } from '$lib/server/urutan-nama';
import { error } from '@sveltejs/kit';
import { and, eq, exists, inArray, or, sql } from 'drizzle-orm';
import db from '$lib/server/db';
import { chunk, queryInChunks } from '$lib/server/db/chunk';
import { ensureAsesmenEkstrakurikulerSchema } from '$lib/server/db/ensure-asesmen-ekstrakurikuler';
import { listEkstrakurikulerBinaan } from '$lib/server/ekstrakurikuler-anggota';
import {
	tableAsesmenEkstrakurikuler,
	tableEkstrakurikuler,
	tableKelas,
	tableMurid,
	tableMuridEkstrakurikuler,
	tableNilaiEkstrakurikuler
} from '$lib/server/db/schema';
import {
	isEkstrakurikulerNilaiKategori,
	type EkstrakurikulerNilaiKategori
} from '$lib/ekstrakurikuler';

type EkstraBinaan = Awaited<ReturnType<typeof listEkstrakurikulerBinaan>>[number];
type NilaiMurid = {
	muridId: number;
	kategori: EkstrakurikulerNilaiKategori | null;
	deskripsi: string;
};
export const BATAS_DESKRIPSI_EKSKUL = 1000;

export function muridPunyaNilaiEkstra(ekstraIds?: number[]) {
	const current = db
		.select({ id: tableNilaiEkstrakurikuler.muridId })
		.from(tableNilaiEkstrakurikuler)
		.innerJoin(
			tableMuridEkstrakurikuler,
			and(
				eq(tableMuridEkstrakurikuler.muridId, tableNilaiEkstrakurikuler.muridId),
				eq(tableMuridEkstrakurikuler.ekstrakurikulerId, tableNilaiEkstrakurikuler.ekstrakurikulerId)
			)
		)
		.where(
			and(
				eq(tableNilaiEkstrakurikuler.muridId, tableMurid.id),
				ekstraIds ? inArray(tableNilaiEkstrakurikuler.ekstrakurikulerId, ekstraIds) : undefined
			)
		);
	const legacy = db
		.select({ id: tableAsesmenEkstrakurikuler.id })
		.from(tableAsesmenEkstrakurikuler)
		.where(
			and(
				eq(tableAsesmenEkstrakurikuler.muridId, tableMurid.id),
				ekstraIds ? inArray(tableAsesmenEkstrakurikuler.ekstrakurikulerId, ekstraIds) : undefined
			)
		);
	return or(exists(current), exists(legacy));
}

export async function loadNilaiEkstraRingkas(muridIds: number[]) {
	if (!muridIds.length) return [];
	await ensureAsesmenEkstrakurikulerSchema();
	return queryInChunks(muridIds, (ids) =>
		db
			.select({
				muridId: tableNilaiEkstrakurikuler.muridId,
				ekstrakurikulerId: tableNilaiEkstrakurikuler.ekstrakurikulerId,
				kategori: tableNilaiEkstrakurikuler.kategori,
				deskripsi: tableNilaiEkstrakurikuler.deskripsi,
				nama: tableEkstrakurikuler.nama
			})
			.from(tableNilaiEkstrakurikuler)
			.innerJoin(
				tableMuridEkstrakurikuler,
				and(
					eq(tableMuridEkstrakurikuler.muridId, tableNilaiEkstrakurikuler.muridId),
					eq(
						tableMuridEkstrakurikuler.ekstrakurikulerId,
						tableNilaiEkstrakurikuler.ekstrakurikulerId
					)
				)
			)
			.innerJoin(
				tableEkstrakurikuler,
				eq(tableEkstrakurikuler.id, tableNilaiEkstrakurikuler.ekstrakurikulerId)
			)
			.where(inArray(tableNilaiEkstrakurikuler.muridId, ids))
	);
}

export async function getEkstraUntukPenilaian(locals: App.Locals, id: number) {
	if (!locals.user || !locals.sekolah?.id)
		error(401, 'Masuk kembali untuk membuka nilai ekstrakurikuler.');
	if (!Number.isInteger(id) || id <= 0) error(400, 'Pilih ekstrakurikuler terlebih dahulu.');
	const [ekstra] = await listEkstrakurikulerBinaan(locals, id);
	if (!ekstra) error(403, 'Nilai hanya dapat diisi oleh pembina yang ditugaskan.');
	return ekstra;
}

export async function loadNilaiEkstra(sekolahId: number, ekstra: EkstraBinaan) {
	await ensureAsesmenEkstrakurikulerSchema();
	return db
		.select({
			id: tableMurid.id,
			nis: tableMurid.nis,
			nama: tableMurid.nama,
			kelas: tableKelas.nama,
			kategori: tableNilaiEkstrakurikuler.kategori,
			deskripsi: tableNilaiEkstrakurikuler.deskripsi
		})
		.from(tableMuridEkstrakurikuler)
		.innerJoin(tableMurid, eq(tableMurid.id, tableMuridEkstrakurikuler.muridId))
		.innerJoin(tableKelas, eq(tableKelas.id, tableMurid.kelasId))
		.leftJoin(
			tableNilaiEkstrakurikuler,
			and(
				eq(tableNilaiEkstrakurikuler.muridId, tableMurid.id),
				eq(tableNilaiEkstrakurikuler.ekstrakurikulerId, tableMuridEkstrakurikuler.ekstrakurikulerId)
			)
		)
		.where(
			and(
				eq(tableMuridEkstrakurikuler.ekstrakurikulerId, ekstra.id),
				eq(tableMurid.sekolahId, sekolahId),
				eq(tableMurid.semesterId, ekstra.semesterId),
				eq(tableKelas.semesterId, ekstra.semesterId),
				eq(tableMurid.status, 'aktif'),
				eq(tableMurid.belumAdaKelas, false),
				ekstra.semuaKelas === 1 ? undefined : eq(tableMurid.kelasId, ekstra.kelasId)
			)
		)
		.orderBy(...urutanNama(tableMurid));
}

export function parseNilaiEkstra(raw: unknown): NilaiMurid[] | null {
	if (!Array.isArray(raw) || raw.length > 3000) return null;
	const byId = new Map<number, NilaiMurid>();
	for (const entry of raw) {
		if (
			!entry ||
			!Number.isInteger(entry.muridId) ||
			entry.muridId <= 0 ||
			typeof entry.deskripsi !== 'string'
		)
			return null;
		const deskripsi = entry.deskripsi.trim();
		const kategori = entry.kategori;
		if (
			deskripsi.length > BATAS_DESKRIPSI_EKSKUL ||
			(kategori === null ? Boolean(deskripsi) : !isEkstrakurikulerNilaiKategori(kategori))
		)
			return null;
		byId.set(entry.muridId, { muridId: entry.muridId, kategori, deskripsi });
	}
	return [...byId.values()];
}

export async function simpanNilaiEkstra(
	sekolahId: number,
	ekstra: EkstraBinaan,
	rows: NilaiMurid[]
) {
	if (!rows.length) return 0;
	const peserta = new Set((await loadNilaiEkstra(sekolahId, ekstra)).map((murid) => murid.id));
	if (rows.some((row) => !peserta.has(row.muridId)))
		error(400, 'Daftar anggota berubah. Muat ulang sebelum menyimpan nilai.');
	const now = new Date().toISOString();
	const hapus = rows.filter((row) => row.kategori === null).map((row) => row.muridId);
	const nilai = rows.flatMap(({ muridId, kategori, deskripsi }) =>
		kategori
			? [
					{
						muridId,
						kategori,
						deskripsi,
						ekstrakurikulerId: ekstra.id,
						createdAt: now,
						updatedAt: now
					}
				]
			: []
	);
	await db.transaction(async (tx) => {
		for (const ids of chunk(hapus)) {
			await tx
				.delete(tableNilaiEkstrakurikuler)
				.where(
					and(
						eq(tableNilaiEkstrakurikuler.ekstrakurikulerId, ekstra.id),
						inArray(tableNilaiEkstrakurikuler.muridId, ids)
					)
				);
		}
		for (const batch of chunk(nilai, 15)) {
			await tx
				.insert(tableNilaiEkstrakurikuler)
				.values(batch)
				.onConflictDoUpdate({
					target: [tableNilaiEkstrakurikuler.muridId, tableNilaiEkstrakurikuler.ekstrakurikulerId],
					set: {
						kategori: sql`excluded.kategori`,
						deskripsi: sql`excluded.deskripsi`,
						updatedAt: now
					}
				});
		}
	});
	return rows.length;
}
