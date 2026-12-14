import { urutanNama } from '$lib/server/urutan-nama';
import { menurutNamaKelas } from '$lib/tingkat';
import db from '$lib/server/db';
import { resolveSekolahAcademicContext } from '$lib/server/db/academic';
import { chunk, queryInChunks, runInChunks } from '$lib/server/db/chunk';
import { ensureEkstrakurikulerSchema } from '$lib/server/db/ensure-ekstrakurikuler';
import {
	tableEkstrakurikuler,
	tableKelas,
	tableMurid,
	tableMuridEkstrakurikuler
} from '$lib/server/db/schema';
import { and, countDistinct, eq, inArray, or } from 'drizzle-orm';
import { alias } from 'drizzle-orm/sqlite-core';
import { isAdminUser } from '../../routes/pengguna/permissions';

export function canManageEkstrakurikuler(
	user: App.Locals['user'],
	ekstra: { pembinaUserId: number | null }
) {
	return Boolean(user && (isAdminUser(user) || ekstra.pembinaUserId === user.id));
}

export async function listEkstrakurikulerBinaan(
	locals: App.Locals,
	ekstrakurikulerId?: number,
	onlyAssigned = false
) {
	const { user, sekolah } = locals;
	if (!user || !sekolah?.id) return [];
	await ensureEkstrakurikulerSchema();
	const semesterId =
		locals.activeSemesterId ?? (await resolveSekolahAcademicContext(sekolah.id)).activeSemesterId;
	if (!semesterId) return [];
	const rows = await db
		.select({ ekstra: tableEkstrakurikuler, semesterId: tableKelas.semesterId })
		.from(tableEkstrakurikuler)
		.innerJoin(tableKelas, eq(tableEkstrakurikuler.kelasId, tableKelas.id))
		.where(
			and(
				eq(tableKelas.sekolahId, sekolah.id),
				eq(tableKelas.semesterId, semesterId),
				ekstrakurikulerId ? eq(tableEkstrakurikuler.id, ekstrakurikulerId) : undefined,
				onlyAssigned || !isAdminUser(user)
					? eq(tableEkstrakurikuler.pembinaUserId, user.id)
					: undefined
			)
		)
		.orderBy(...urutanNama(tableEkstrakurikuler));
	return rows.map(({ ekstra, semesterId }) => ({ ...ekstra, semesterId }));
}

export type AnggotaMuridOption = {
	id: number;
	nama: string;
	nis: string;
	kelasId: number;
	kelasNama: string;
};

export type AnggotaEkstraModalPayload = {
	ekstra: {
		id: number;
		nama: string;
		semuaKelas: boolean;
		kelasId: number;
		pembinaUserId: number | null;
	};
	murid: AnggotaMuridOption[];
	kelas: Array<{ id: number; nama: string }>;
	anggotaAwal: number[];
	scopeKelasId: number | null;
};

/**
 * Load candidate active students and current enrollment IDs for an
 * extracurricular. When `restrictKelasIds` is provided (e.g. Wali Kelas),
 * only students in those classes are listed and managed.
 */
export async function loadEkstrakurikulerAnggota(params: {
	sekolahId: number;
	ekstrakurikulerId: number;
	scopeKelasId?: number | null;
	restrictKelasIds?: number[] | null;
}): Promise<AnggotaEkstraModalPayload | null> {
	await ensureEkstrakurikulerSchema();
	const { sekolahId, ekstrakurikulerId, scopeKelasId = null, restrictKelasIds = null } = params;

	const [ekstraRow] = await db
		.select({
			id: tableEkstrakurikuler.id,
			nama: tableEkstrakurikuler.nama,
			semuaKelas: tableEkstrakurikuler.semuaKelas,
			kelasId: tableEkstrakurikuler.kelasId,
			pembinaUserId: tableEkstrakurikuler.pembinaUserId,
			semesterId: tableKelas.semesterId
		})
		.from(tableEkstrakurikuler)
		.innerJoin(tableKelas, eq(tableEkstrakurikuler.kelasId, tableKelas.id))
		.where(and(eq(tableEkstrakurikuler.id, ekstrakurikulerId), eq(tableKelas.sekolahId, sekolahId)))
		.limit(1);

	if (!ekstraRow) return null;

	const academic = await resolveSekolahAcademicContext(sekolahId);
	if (academic.activeSemesterId && ekstraRow.semesterId !== academic.activeSemesterId) {
		return null;
	}
	const targetSemesterId = ekstraRow.semesterId;
	const allowedKelasIds =
		ekstraRow.semuaKelas !== 1
			? [ekstraRow.kelasId]
			: restrictKelasIds?.length
				? [...new Set(restrictKelasIds)]
				: null;

	const kelasCondition = allowedKelasIds
		? and(
				eq(tableKelas.sekolahId, sekolahId),
				eq(tableKelas.semesterId, targetSemesterId),
				inArray(tableKelas.id, allowedKelasIds)
			)
		: and(eq(tableKelas.sekolahId, sekolahId), eq(tableKelas.semesterId, targetSemesterId));

	const kelasRows = await db
		.select({ id: tableKelas.id, nama: tableKelas.nama })
		.from(tableKelas)
		.where(kelasCondition);

	const kelasIds = kelasRows.map((k) => k.id);
	const muridRows = kelasIds.length
		? await db
				.select({
					id: tableMurid.id,
					nama: tableMurid.nama,
					nis: tableMurid.nis,
					kelasId: tableMurid.kelasId,
					kelasNama: tableKelas.nama
				})
				.from(tableMurid)
				.innerJoin(tableKelas, eq(tableMurid.kelasId, tableKelas.id))
				.where(
					and(
						eq(tableMurid.sekolahId, sekolahId),
						eq(tableMurid.semesterId, targetSemesterId),
						inArray(tableMurid.kelasId, kelasIds),
						eq(tableMurid.status, 'aktif'),
						eq(tableMurid.belumAdaKelas, false)
					)
				)
				.orderBy(...urutanNama(tableMurid))
		: [];

	const visibleMuridSet = new Set(muridRows.map((m) => m.id));
	const existingRows = await db
		.select({ muridId: tableMuridEkstrakurikuler.muridId })
		.from(tableMuridEkstrakurikuler)
		.where(eq(tableMuridEkstrakurikuler.ekstrakurikulerId, ekstrakurikulerId));

	const anggotaAwal = existingRows.map((r) => r.muridId).filter((id) => visibleMuridSet.has(id));

	return {
		ekstra: {
			id: ekstraRow.id,
			nama: ekstraRow.nama,
			semuaKelas: ekstraRow.semuaKelas === 1,
			kelasId: ekstraRow.kelasId,
			pembinaUserId: ekstraRow.pembinaUserId ?? null
		},
		murid: muridRows,
		kelas: kelasRows.sort(menurutNamaKelas),
		anggotaAwal,
		scopeKelasId: allowedKelasIds?.length === 1 ? allowedKelasIds[0] : scopeKelasId
	};
}

/**
 * Persist extracurricular members. When `restrictKelasIds` is provided, only
 * members within those classes are replaced so other classes stay intact.
 */
export async function saveEkstrakurikulerAnggota(params: {
	sekolahId: number;
	ekstrakurikulerId: number;
	muridIds: number[];
	restrictKelasIds?: number[] | null;
}): Promise<{ message?: string; fail?: string; count?: number }> {
	await ensureEkstrakurikulerSchema();
	const { sekolahId, ekstrakurikulerId, muridIds, restrictKelasIds = null } = params;

	const [ekstra] = await db
		.select({
			id: tableEkstrakurikuler.id,
			nama: tableEkstrakurikuler.nama,
			kelasId: tableEkstrakurikuler.kelasId,
			semuaKelas: tableEkstrakurikuler.semuaKelas,
			semesterId: tableKelas.semesterId
		})
		.from(tableEkstrakurikuler)
		.innerJoin(tableKelas, eq(tableEkstrakurikuler.kelasId, tableKelas.id))
		.where(and(eq(tableEkstrakurikuler.id, ekstrakurikulerId), eq(tableKelas.sekolahId, sekolahId)))
		.limit(1);
	if (!ekstra) return { fail: 'Ekstrakurikuler tidak ditemukan.' };

	const academic = await resolveSekolahAcademicContext(sekolahId);
	if (academic.activeSemesterId && ekstra.semesterId !== academic.activeSemesterId) {
		return { fail: 'Ekstrakurikuler tidak berada pada semester aktif.' };
	}

	const scopedKelas =
		ekstra.semuaKelas !== 1
			? [ekstra.kelasId]
			: restrictKelasIds?.length
				? [...new Set(restrictKelasIds)]
				: null;
	const dedupedInput = [...new Set(muridIds.filter((id) => Number.isInteger(id) && id > 0))];

	const validIds = dedupedInput.length
		? (
				await queryInChunks(dedupedInput, (ids) =>
					db
						.select({ id: tableMurid.id })
						.from(tableMurid)
						.where(
							and(
								eq(tableMurid.sekolahId, sekolahId),
								eq(tableMurid.semesterId, ekstra.semesterId),
								eq(tableMurid.status, 'aktif'),
								eq(tableMurid.belumAdaKelas, false),
								inArray(tableMurid.id, ids),
								scopedKelas ? inArray(tableMurid.kelasId, scopedKelas) : undefined
							)
						)
				)
			).map((r) => r.id)
		: [];
	if (validIds.length !== dedupedInput.length) {
		return { fail: 'Sebagian peserta sudah tidak tersedia. Muat ulang daftar anggota.' };
	}

	const now = new Date().toISOString();

	try {
		await db.transaction(async (tx) => {
			const existingRows = await tx
				.select({
					muridId: tableMuridEkstrakurikuler.muridId,
					kelasId: tableMurid.kelasId
				})
				.from(tableMuridEkstrakurikuler)
				.innerJoin(tableMurid, eq(tableMuridEkstrakurikuler.muridId, tableMurid.id))
				.where(
					and(
						eq(tableMuridEkstrakurikuler.ekstrakurikulerId, ekstrakurikulerId),
						eq(tableMurid.semesterId, ekstra.semesterId)
					)
				);

			const scopedExisting = scopedKelas
				? existingRows.filter((r) => scopedKelas.includes(r.kelasId))
				: existingRows;

			const lamaSet = new Set(scopedExisting.map((r) => r.muridId));
			const baruSet = new Set(validIds);
			const hapus = [...lamaSet].filter((id) => !baruSet.has(id));
			const tambah = validIds.filter((id) => !lamaSet.has(id));

			if (hapus.length) {
				await runInChunks(hapus, (muridChunk) =>
					tx
						.delete(tableMuridEkstrakurikuler)
						.where(
							and(
								eq(tableMuridEkstrakurikuler.ekstrakurikulerId, ekstrakurikulerId),
								inArray(tableMuridEkstrakurikuler.muridId, muridChunk)
							)
						)
				);
			}
			if (tambah.length) {
				for (const muridChunk of chunk(tambah, 40)) {
					await tx.insert(tableMuridEkstrakurikuler).values(
						muridChunk.map((muridId) => ({
							muridId,
							ekstrakurikulerId,
							createdAt: now
						}))
					);
				}
			}

			await tx
				.update(tableEkstrakurikuler)
				.set({ pesertaConfigured: 1, updatedAt: now })
				.where(eq(tableEkstrakurikuler.id, ekstrakurikulerId));
		});
	} catch (err) {
		return {
			fail: err instanceof Error ? err.message : 'Gagal menyimpan peserta ekstrakurikuler.'
		};
	}

	return {
		message: `Peserta ${ekstra.nama} berhasil disimpan (${validIds.length} murid).`,
		count: validIds.length
	};
}

/**
 * Count the active students eligible for the member dialog, optionally scoped
 * to one class. Detached students and enrollment outside the activity's scope
 * must not inflate the number shown on the participant button.
 */
export async function getEkstrakurikulerMemberCounts(
	ekstrakurikulerIds: number[],
	scopeKelasId?: number | null
): Promise<Map<number, number>> {
	const counts = new Map<number, number>();
	if (!ekstrakurikulerIds.length) return counts;
	const kelasPeserta = alias(tableKelas, 'kelas_peserta_ekstra_count');

	const rows = await queryInChunks(ekstrakurikulerIds, (ids) =>
		db
			.select({
				ekstrakurikulerId: tableMuridEkstrakurikuler.ekstrakurikulerId,
				total: countDistinct(tableMurid.id)
			})
			.from(tableMuridEkstrakurikuler)
			.innerJoin(tableMurid, eq(tableMuridEkstrakurikuler.muridId, tableMurid.id))
			.innerJoin(
				tableEkstrakurikuler,
				eq(tableMuridEkstrakurikuler.ekstrakurikulerId, tableEkstrakurikuler.id)
			)
			.innerJoin(tableKelas, eq(tableEkstrakurikuler.kelasId, tableKelas.id))
			.innerJoin(kelasPeserta, eq(tableMurid.kelasId, kelasPeserta.id))
			.where(
				and(
					inArray(tableMuridEkstrakurikuler.ekstrakurikulerId, ids),
					eq(tableMurid.sekolahId, tableKelas.sekolahId),
					eq(kelasPeserta.sekolahId, tableKelas.sekolahId),
					eq(tableMurid.semesterId, tableKelas.semesterId),
					eq(kelasPeserta.semesterId, tableKelas.semesterId),
					eq(tableMurid.status, 'aktif'),
					eq(tableMurid.belumAdaKelas, false),
					or(
						eq(tableEkstrakurikuler.semuaKelas, 1),
						eq(tableMurid.kelasId, tableEkstrakurikuler.kelasId)
					),
					scopeKelasId ? eq(tableMurid.kelasId, scopeKelasId) : undefined
				)
			)
			.groupBy(tableMuridEkstrakurikuler.ekstrakurikulerId)
	);

	for (const row of rows) {
		counts.set(row.ekstrakurikulerId, Number(row.total ?? 0));
	}
	return counts;
}

/**
 * Resolve students shown in `/nilai-ekstrakurikuler`, template download, and
 * Excel import. When participant membership has been configured (or rows exist
 * in `murid_ekstrakurikuler`), only enrolled students are returned so
 * non-participating students are excluded.
 */
export async function resolveEkstrakurikulerPeserta(params: {
	ekstrakurikuler: {
		id: number;
		kelasId: number;
		semuaKelas: number;
		pesertaConfigured?: number | null;
	};
	kelasId: number;
	isPembinaAllClasses: boolean;
}): Promise<Array<{ id: number; nama: string; kelasNama: string | null }>> {
	await ensureEkstrakurikulerSchema();
	const { ekstrakurikuler, kelasId, isPembinaAllClasses } = params;

	const ekstraKelas = await db.query.tableKelas.findFirst({
		columns: { id: true, semesterId: true },
		where: eq(tableKelas.id, ekstrakurikuler.kelasId)
	});
	if (!ekstraKelas) return [];

	const enrolledAll = await db
		.select({
			id: tableMurid.id,
			nama: tableMurid.nama,
			kelasId: tableMurid.kelasId,
			kelasNama: tableKelas.nama
		})
		.from(tableMuridEkstrakurikuler)
		.innerJoin(tableMurid, eq(tableMuridEkstrakurikuler.muridId, tableMurid.id))
		.innerJoin(tableKelas, eq(tableMurid.kelasId, tableKelas.id))
		.where(
			and(
				eq(tableMuridEkstrakurikuler.ekstrakurikulerId, ekstrakurikuler.id),
				eq(tableMurid.semesterId, ekstraKelas.semesterId),
				eq(tableKelas.semesterId, ekstraKelas.semesterId),
				eq(tableMurid.status, 'aktif'),
				eq(tableMurid.belumAdaKelas, false)
			)
		)
		.orderBy(...urutanNama(tableMurid));

	const isConfigured = ekstrakurikuler.pesertaConfigured === 1 || enrolledAll.length > 0;

	if (isPembinaAllClasses) {
		if (isConfigured || ekstrakurikuler.semuaKelas === 1) {
			return enrolledAll.map(({ id, nama, kelasNama }) => ({ id, nama, kelasNama }));
		}
		const fallback = await db
			.select({
				id: tableMurid.id,
				nama: tableMurid.nama,
				kelasNama: tableKelas.nama
			})
			.from(tableMurid)
			.innerJoin(tableKelas, eq(tableMurid.kelasId, tableKelas.id))
			.where(
				and(
					eq(tableMurid.kelasId, ekstrakurikuler.kelasId),
					eq(tableMurid.semesterId, ekstraKelas.semesterId),
					eq(tableMurid.status, 'aktif'),
					eq(tableMurid.belumAdaKelas, false)
				)
			)
			.orderBy(...urutanNama(tableMurid));
		return fallback;
	}

	if (isConfigured) {
		return enrolledAll
			.filter((m) => m.kelasId === kelasId)
			.map(({ id, nama }) => ({ id, nama, kelasNama: null }));
	}

	const classRows = await db.query.tableMurid.findMany({
		columns: { id: true, nama: true },
		where: and(
			eq(tableMurid.kelasId, kelasId),
			eq(tableMurid.semesterId, ekstraKelas.semesterId),
			eq(tableMurid.status, 'aktif'),
			eq(tableMurid.belumAdaKelas, false)
		),
		orderBy: urutanNama(tableMurid)
	});
	return classRows.map((r) => ({ id: r.id, nama: r.nama, kelasNama: null }));
}
