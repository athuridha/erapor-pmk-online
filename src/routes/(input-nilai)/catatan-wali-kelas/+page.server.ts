import { urutanNama } from '$lib/server/urutan-nama';
import db from '$lib/server/db';
import { resolveSekolahAcademicContext } from '$lib/server/db/academic';
import { ensureCatatanWaliSchema } from '$lib/server/db/ensure-catatan-wali';
import { tableCatatanWaliKelas, tableMurid, tableKelas } from '$lib/server/db/schema';
import { fail, redirect } from '@sveltejs/kit';
import { and, eq, inArray, isNotNull, isNull, or, sql } from 'drizzle-orm';
import { buildKelasContext, muridAktifDiKelas } from '$lib/server/route-utils';
import { insertInChunks, queryInChunks, runInChunks } from '$lib/server/db/chunk';
import { isWaliKelasAccount } from '$lib/server/kelas-akses';
import { normalisasiBarisPerHalaman } from '$lib/utils/pagination';

const MAX_CATATAN_LENGTH = 1000;

export async function load({ locals, url, depends, parent }) {
	depends('app:catatan-wali-kelas');
	await ensureCatatanWaliSchema();

	const parentData = await parent();
	const {
		sekolahId,
		kelasId: kelasIdKonteks,
		kelasIds,
		academicContext
	} = await buildKelasContext(locals, parentData, url);

	// Pilihan kelas untuk dropdown lokal halaman ini.
	const daftarKelas = (
		(parentData as { daftarKelas?: Array<{ id: number; nama: string; fase?: string | null }> })
			.daftarKelas ?? []
	).map((kelas) => ({ id: kelas.id, nama: kelas.nama, fase: kelas.fase ?? null }));

	// `?kelas=` dari dropdown lokal menang atas konteks kelas global; tanpa
	// parameter itu konteks global (kelas_id / kelas aktif) tetap dipakai.
	const kelasParam = url.searchParams.get('kelas');
	const kelasParamId =
		kelasParam && daftarKelas.some((kelas) => kelas.id === Number(kelasParam))
			? String(Number(kelasParam))
			: null;
	const kelasId = kelasParamId ?? kelasIdKonteks;

	const searchRaw = url.searchParams.get('q')?.trim() ?? '';
	const search = searchRaw || null;
	const status = url.searchParams.get('status') || 'all';
	const perPage = normalisasiBarisPerHalaman(url.searchParams.get('per_page'), 50);
	const requestedPage = Number(url.searchParams.get('page')) || 1;
	const pageNumber =
		Number.isFinite(requestedPage) && requestedPage > 0 ? Math.floor(requestedPage) : 1;

	if (!sekolahId || !kelasIds.length) {
		return {
			meta: { title: 'Catatan Wali Kelas' },
			academicContext,
			daftarKelas,
			daftarCatatan: [],
			statusCounts: { all: 0, filled: 0, empty: 0 },
			page: {
				kelasId,
				search,
				status,
				currentPage: 1,
				totalPages: 1,
				totalItems: 0,
				perPage
			}
		};
	}

	const activeSemesterId = academicContext?.activeSemesterId ?? null;

	const baseFilter = and(
		eq(tableMurid.sekolahId, sekolahId),
		activeSemesterId ? eq(tableMurid.semesterId, activeSemesterId) : undefined,
		kelasId ? eq(tableMurid.kelasId, Number(kelasId)) : inArray(tableMurid.kelasId, kelasIds),
		muridAktifDiKelas(),
		search ? sql`${tableMurid.nama} LIKE ${'%' + search + '%'} COLLATE NOCASE` : undefined
	);

	const statusCondition =
		status === 'filled'
			? and(
					isNotNull(tableCatatanWaliKelas.catatan),
					sql`trim(coalesce(${tableCatatanWaliKelas.catatan}, '')) != ''`
				)
			: status === 'empty'
				? or(
						isNull(tableCatatanWaliKelas.catatan),
						sql`trim(coalesce(${tableCatatanWaliKelas.catatan}, '')) = ''`
					)
				: undefined;

	const filter = and(baseFilter, statusCondition);

	const [statusCountsRaw, [{ totalItems }]] = await Promise.all([
		db
			.select({
				hasCatatan: sql<number>`case when trim(coalesce(${tableCatatanWaliKelas.catatan}, '')) != '' then 1 else 0 end`,
				count: sql<number>`count(*)`
			})
			.from(tableMurid)
			.leftJoin(tableCatatanWaliKelas, eq(tableMurid.id, tableCatatanWaliKelas.muridId))
			.where(baseFilter)
			.groupBy(
				sql`case when trim(coalesce(${tableCatatanWaliKelas.catatan}, '')) != '' then 1 else 0 end`
			),
		db
			.select({ totalItems: sql<number>`count(*)` })
			.from(tableMurid)
			.leftJoin(tableCatatanWaliKelas, eq(tableMurid.id, tableCatatanWaliKelas.muridId))
			.where(filter)
	]);

	let filledCount = 0;
	let emptyCount = 0;
	for (const row of statusCountsRaw) {
		if (row.hasCatatan === 1) filledCount = row.count;
		else emptyCount = row.count;
	}
	const statusCounts = {
		all: filledCount + emptyCount,
		filled: filledCount,
		empty: emptyCount
	};

	const total = totalItems ?? 0;
	const totalPages = Math.max(1, Math.ceil(total / perPage));
	const currentPage = Math.min(Math.max(pageNumber, 1), totalPages);
	const offset = (currentPage - 1) * perPage;

	if (pageNumber !== currentPage) {
		const params = new URLSearchParams(url.searchParams);
		if (currentPage <= 1) {
			params.delete('page');
		} else {
			params.set('page', String(currentPage));
		}
		throw redirect(303, `${url.pathname}${params.size ? `?${params}` : ''}`);
	}

	const rows = await db
		.select({
			id: tableMurid.id,
			nama: tableMurid.nama,
			catatan: tableCatatanWaliKelas.catatan,
			updatedAt: tableCatatanWaliKelas.updatedAt
		})
		.from(tableMurid)
		.leftJoin(tableCatatanWaliKelas, eq(tableMurid.id, tableCatatanWaliKelas.muridId))
		.where(filter)
		.orderBy(...urutanNama(tableMurid))
		.limit(perPage)
		.offset(offset);

	const daftarCatatan = rows.map((row, index) => ({
		id: row.id,
		nama: row.nama,
		catatan: row.catatan ?? null,
		updatedAt: row.updatedAt,
		no: offset + index + 1
	}));

	return {
		meta: { title: 'Catatan Wali Kelas' },
		academicContext,
		daftarKelas,
		daftarCatatan,
		statusCounts,
		page: {
			kelasId,
			search,
			status,
			currentPage,
			totalPages,
			totalItems: total,
			perPage
		}
	};
}

export const actions = {
	save: async ({ request, locals }) => {
		const sekolahId = locals.sekolah?.id;
		if (!sekolahId) {
			return fail(401, { fail: 'Sekolah tidak ditemukan' });
		}

		// Permission check: admin/kepala_sekolah, atau wali kelas — termasuk guru
		// merangkap wali kelas (tipe 'user' dengan relasi waliKelasId).
		const saveUserType = (locals.user as { type?: string } | null)?.type;
		const saveIsStaff = saveUserType === 'admin' || saveUserType === 'kepala_sekolah';
		if (!saveIsStaff && !(await isWaliKelasAccount(locals.user))) {
			return fail(403, { fail: 'Anda tidak memiliki izin untuk menulis catatan wali kelas.' });
		}

		await ensureCatatanWaliSchema();

		const formData = await request.formData();
		const muridIdRaw = formData.get('muridId');
		const catatanRaw = formData.get('catatan');

		const muridId = Number(muridIdRaw);
		if (!Number.isInteger(muridId) || muridId <= 0) {
			return fail(400, { fail: 'Data murid tidak valid' });
		}

		const academicContext = await resolveSekolahAcademicContext(sekolahId);
		const activeSemesterId = academicContext.activeSemesterId;

		const murid = await db.query.tableMurid.findFirst({
			columns: { id: true, kelasId: true, semesterId: true },
			where: and(eq(tableMurid.id, muridId), eq(tableMurid.sekolahId, sekolahId))
		});

		if (!murid) {
			return fail(404, { fail: 'Murid tidak ditemukan' });
		}
		if (activeSemesterId && murid.semesterId !== activeSemesterId) {
			return fail(403, { fail: 'Murid tidak berada pada semester aktif' });
		}

		// Wali kelas (tipe legacy maupun guru-wali) diverifikasi terhadap kelas murid.
		if (!saveIsStaff) {
			const pegawaiId = (locals.user as { pegawaiId?: number | null }).pegawaiId;
			if (!pegawaiId) {
				return fail(403, { fail: 'Data wali kelas tidak lengkap.' });
			}
			const kelas = await db.query.tableKelas.findFirst({
				columns: { id: true, waliKelasId: true, semesterId: true },
				where: eq(tableKelas.id, murid.kelasId)
			});
			if (
				!kelas ||
				kelas.waliKelasId !== pegawaiId ||
				(activeSemesterId && kelas.semesterId !== activeSemesterId)
			) {
				return fail(403, { fail: 'Anda bukan wali kelas dari murid ini.' });
			}
		}

		const catatanValue = typeof catatanRaw === 'string' ? catatanRaw : '';
		if (catatanValue.length > MAX_CATATAN_LENGTH) {
			return fail(400, { fail: `Catatan maksimal ${MAX_CATATAN_LENGTH} karakter.` });
		}
		const trimmed = catatanValue.trim();
		const now = new Date().toISOString();

		if (!trimmed) {
			await db.delete(tableCatatanWaliKelas).where(eq(tableCatatanWaliKelas.muridId, muridId));
			return { message: 'Catatan dihapus' };
		}

		await db
			.insert(tableCatatanWaliKelas)
			.values({
				muridId,
				catatan: catatanValue,
				updatedAt: now
			})
			.onConflictDoUpdate({
				target: tableCatatanWaliKelas.muridId,
				set: {
					catatan: catatanValue,
					updatedAt: now
				}
			});

		return { message: 'Catatan tersimpan' };
	},
	fillAll: async ({ request, locals }) => {
		const sekolahId = locals.sekolah?.id;
		if (!sekolahId) {
			return fail(401, { fail: 'Sekolah tidak ditemukan' });
		}

		// Permission check: admin/kepala_sekolah, atau wali kelas — termasuk guru
		// merangkap wali kelas (tipe 'user' dengan relasi waliKelasId).
		const fillUserType = (locals.user as { type?: string } | null)?.type;
		const fillIsStaff = fillUserType === 'admin' || fillUserType === 'kepala_sekolah';
		if (!fillIsStaff && !(await isWaliKelasAccount(locals.user))) {
			return fail(403, { fail: 'Anda tidak memiliki izin untuk menulis catatan wali kelas.' });
		}

		await ensureCatatanWaliSchema();

		const formData = await request.formData();
		const muridIdsRaw = formData.get('muridIds');
		const catatanRaw = formData.get('catatan');

		if (typeof muridIdsRaw !== 'string') {
			return fail(400, { fail: 'Daftar murid tidak valid' });
		}

		let parsedIds: unknown;
		try {
			parsedIds = JSON.parse(muridIdsRaw);
		} catch (error) {
			console.error('Gagal mengurai muridIds', error);
			return fail(400, { fail: 'Format daftar murid tidak valid' });
		}

		const muridIds = Array.isArray(parsedIds)
			? parsedIds
					.map((value) => Number(value))
					.filter((value) => Number.isInteger(value) && value > 0)
			: [];

		if (!muridIds.length) {
			return fail(400, { fail: 'Tidak ada murid yang dipilih' });
		}

		const academicContext = await resolveSekolahAcademicContext(sekolahId);
		const activeSemesterId = academicContext.activeSemesterId;

		// Wali kelas (tipe legacy maupun guru-wali) diverifikasi terhadap kelas semua murid terpilih.
		if (!fillIsStaff) {
			const pegawaiId = (locals.user as { pegawaiId?: number | null }).pegawaiId;
			if (!pegawaiId) {
				return fail(403, { fail: 'Data wali kelas tidak lengkap.' });
			}
			const fillMuridList = await queryInChunks(muridIds, (ids) =>
				db
					.select({ id: tableMurid.id, kelasId: tableMurid.kelasId })
					.from(tableMurid)
					.where(
						and(
							eq(tableMurid.sekolahId, sekolahId),
							activeSemesterId ? eq(tableMurid.semesterId, activeSemesterId) : undefined,
							inArray(tableMurid.id, ids)
						)
					)
			);
			if (fillMuridList.length !== muridIds.length) {
				return fail(403, { fail: 'Sebagian murid bukan anggota semester aktif.' });
			}
			const uniqueKelasIds = new Set(fillMuridList.map((m) => m.kelasId));
			for (const kId of uniqueKelasIds) {
				const kelasRow = await db.query.tableKelas.findFirst({
					columns: { id: true, waliKelasId: true, semesterId: true },
					where: eq(tableKelas.id, kId)
				});
				if (
					!kelasRow ||
					kelasRow.waliKelasId !== pegawaiId ||
					(activeSemesterId && kelasRow.semesterId !== activeSemesterId)
				) {
					return fail(403, { fail: 'Anda bukan wali kelas dari salah satu murid yang dipilih.' });
				}
			}
		}

		const muridList = await queryInChunks(muridIds, (ids) =>
			db
				.select({ id: tableMurid.id })
				.from(tableMurid)
				.where(
					and(
						eq(tableMurid.sekolahId, sekolahId),
						activeSemesterId ? eq(tableMurid.semesterId, activeSemesterId) : undefined,
						inArray(tableMurid.id, ids)
					)
				)
		);

		const validIds = muridList.map((item) => item.id);
		if (!validIds.length) {
			return fail(404, { fail: 'Murid tidak ditemukan' });
		}

		const catatanValue = typeof catatanRaw === 'string' ? catatanRaw : '';
		if (catatanValue.length > MAX_CATATAN_LENGTH) {
			return fail(400, { fail: `Catatan maksimal ${MAX_CATATAN_LENGTH} karakter.` });
		}
		const trimmed = catatanValue.trim();
		const now = new Date().toISOString();

		if (!trimmed) {
			await runInChunks(validIds, (ids) =>
				db.delete(tableCatatanWaliKelas).where(inArray(tableCatatanWaliKelas.muridId, ids))
			);
			return { message: `Catatan dihapus untuk ${validIds.length} murid` };
		}

		const payload = validIds.map((id) => ({
			muridId: id,
			catatan: catatanValue,
			updatedAt: now
		}));

		await insertInChunks(payload, 3, (part) =>
			db
				.insert(tableCatatanWaliKelas)
				.values(part)
				.onConflictDoUpdate({
					target: tableCatatanWaliKelas.muridId,
					set: {
						catatan: catatanValue,
						updatedAt: now
					}
				})
		);

		return { message: `Catatan diterapkan ke ${validIds.length} murid` };
	},
	saveBatch: async ({ request, locals }) => {
		const sekolahId = locals.sekolah?.id;
		if (!sekolahId) {
			return fail(401, { fail: 'Sekolah tidak ditemukan' });
		}

		const batchUserType = (locals.user as { type?: string } | null)?.type;
		const batchIsStaff = batchUserType === 'admin' || batchUserType === 'kepala_sekolah';
		if (!batchIsStaff && !(await isWaliKelasAccount(locals.user))) {
			return fail(403, { fail: 'Anda tidak memiliki izin untuk menulis catatan wali kelas.' });
		}

		await ensureCatatanWaliSchema();

		const formData = await request.formData();
		const itemsRaw = formData.get('items');
		if (typeof itemsRaw !== 'string') {
			return fail(400, { fail: 'Daftar catatan tidak valid.' });
		}

		let parsed: unknown;
		try {
			parsed = JSON.parse(itemsRaw);
		} catch {
			return fail(400, { fail: 'Format daftar catatan tidak valid.' });
		}

		if (!Array.isArray(parsed)) {
			return fail(400, { fail: 'Format daftar catatan tidak valid.' });
		}

		const byMuridId = new Map<number, string>();
		for (const entry of parsed) {
			if (!entry || typeof entry !== 'object') continue;
			const obj = entry as Record<string, unknown>;
			const id = Number(obj.muridId);
			const text = typeof obj.catatan === 'string' ? obj.catatan.trim() : '';
			if (!Number.isInteger(id) || id <= 0 || !text) continue;
			if (text.length > MAX_CATATAN_LENGTH) {
				return fail(400, { fail: `Catatan maksimal ${MAX_CATATAN_LENGTH} karakter.` });
			}
			byMuridId.set(id, text);
		}

		const muridIds = Array.from(byMuridId.keys());
		if (!muridIds.length) {
			return fail(400, { fail: 'Tidak ada catatan terisi yang dipilih untuk disimpan.' });
		}

		const academicContext = await resolveSekolahAcademicContext(sekolahId);
		const activeSemesterId = academicContext.activeSemesterId;

		const muridList = await queryInChunks(muridIds, (ids) =>
			db
				.select({ id: tableMurid.id, kelasId: tableMurid.kelasId })
				.from(tableMurid)
				.where(
					and(
						eq(tableMurid.sekolahId, sekolahId),
						activeSemesterId ? eq(tableMurid.semesterId, activeSemesterId) : undefined,
						inArray(tableMurid.id, ids)
					)
				)
		);

		if (muridList.length !== muridIds.length) {
			return fail(403, { fail: 'Sebagian murid bukan anggota semester aktif.' });
		}

		if (!batchIsStaff) {
			const pegawaiId = (locals.user as { pegawaiId?: number | null }).pegawaiId;
			if (!pegawaiId) {
				return fail(403, { fail: 'Data wali kelas tidak lengkap.' });
			}
			const uniqueKelasIds = new Set(muridList.map((m) => m.kelasId));
			for (const kId of uniqueKelasIds) {
				const kelasRow = await db.query.tableKelas.findFirst({
					columns: { id: true, waliKelasId: true, semesterId: true },
					where: eq(tableKelas.id, kId)
				});
				if (
					!kelasRow ||
					kelasRow.waliKelasId !== pegawaiId ||
					(activeSemesterId && kelasRow.semesterId !== activeSemesterId)
				) {
					return fail(403, { fail: 'Anda bukan wali kelas dari salah satu murid yang dipilih.' });
				}
			}
		}

		const now = new Date().toISOString();
		const payload = muridList.map((m) => ({
			muridId: m.id,
			catatan: byMuridId.get(m.id)!,
			updatedAt: now
		}));

		await insertInChunks(payload, 3, (part) =>
			db
				.insert(tableCatatanWaliKelas)
				.values(part)
				.onConflictDoUpdate({
					target: tableCatatanWaliKelas.muridId,
					set: {
						catatan: sql`excluded.catatan`,
						updatedAt: now
					}
				})
		);

		return { message: `Catatan AI tersimpan untuk ${payload.length} murid.` };
	}
};
