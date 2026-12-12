import db from '$lib/server/db';
import { resolveSekolahAcademicContext } from '$lib/server/db/academic';
import {
	tableEkstrakurikuler,
	tableEkstrakurikulerTujuan,
	tableKelas
} from '$lib/server/db/schema';
import { canAccessKelas } from '$lib/server/kelas-akses';
import { fail, redirect, error } from '@sveltejs/kit';
import { and, asc, eq, inArray } from 'drizzle-orm';
import { authority } from '../../../pengguna/utils.server';
import { isAdminUser } from '../../../pengguna/permissions';

async function verifyEkstraAccess(
	ekstrakurikulerId: number,
	locals: App.Locals
): Promise<
	| { ok: true; row: typeof tableEkstrakurikuler.$inferSelect }
	| { ok: false; status: 401 | 403 | 404; message: string }
> {
	const sekolahId = locals.sekolah?.id;
	if (!locals.user || !sekolahId) {
		return { ok: false, status: 401, message: 'Sesi atau sekolah aktif tidak ditemukan' };
	}
	const activeSemesterId =
		locals.activeSemesterId ?? (await resolveSekolahAcademicContext(sekolahId)).activeSemesterId;
	const rows = await db
		.select({ ekstra: tableEkstrakurikuler })
		.from(tableEkstrakurikuler)
		.innerJoin(tableKelas, eq(tableEkstrakurikuler.kelasId, tableKelas.id))
		.where(
			and(
				eq(tableEkstrakurikuler.id, ekstrakurikulerId),
				eq(tableKelas.sekolahId, sekolahId),
				activeSemesterId ? eq(tableKelas.semesterId, activeSemesterId) : undefined
			)
		)
		.limit(1);
	const row = rows[0]?.ekstra ?? null;
	if (!row) {
		return { ok: false, status: 404, message: 'Ekstrakurikuler tidak ditemukan' };
	}
	if (locals.user.type === 'pembina_eskul') {
		if (row.pembinaUserId !== locals.user.id) {
			return { ok: false, status: 403, message: 'Ekstrakurikuler ini bukan binaan Anda' };
		}
		return { ok: true, row };
	}
	if (
		!isAdminUser(locals.user) &&
		!row.semuaKelas &&
		!(await canAccessKelas(locals.user, sekolahId, row.kelasId))
	) {
		return {
			ok: false,
			status: 403,
			message: 'Anda tidak berwenang mengakses ekstrakurikuler ini'
		};
	}
	return { ok: true, row };
}

const TABLE_EKSTRA_MISSING_MESSAGE =
	'Tabel ekstrakurikuler belum tersedia. Jalankan "pnpm db:push" untuk menerapkan migrasi terbaru.';
const TABLE_TUJUAN_MISSING_MESSAGE =
	'Tabel tujuan ekstrakurikuler belum tersedia. Jalankan "pnpm db:push" untuk menerapkan migrasi terbaru.';

function isTableMissingError(error: unknown, tableName: string) {
	return (
		error instanceof Error &&
		error.message.includes('no such table') &&
		error.message.includes(tableName)
	);
}

export async function load({ depends, url, parent, locals }) {
	const { kelasAktif, user } = await parent();

	// Permission check: Allow admin, wali_kelas, pembina_eskul, or permitted user
	const userType = (user as { type?: string } | null)?.type;
	if (
		userType !== 'admin' &&
		userType !== 'kepala_sekolah' &&
		userType !== 'wali_kelas' &&
		userType !== 'pembina_eskul'
	) {
		authority('mata_pelajaran_ekstrakurikuler');
	}

	depends('app:ekstrakurikuler:tp');
	const ekstrakurikulerIdParam = url.searchParams.get('ekstrakurikulerId');

	if (!ekstrakurikulerIdParam) {
		throw redirect(302, '/ekstrakurikuler');
	}

	const ekstrakurikulerId = Number(ekstrakurikulerIdParam);
	if (!Number.isInteger(ekstrakurikulerId)) {
		throw error(400, 'ID ekstrakurikuler tidak valid');
	}

	let ekstrakurikuler: Ekstrakurikuler | null;
	let tujuan: EkstrakurikulerTujuan[];
	let tujuanTableReady = true;

	try {
		const checked = await verifyEkstraAccess(ekstrakurikulerId, locals);
		if (!checked.ok) {
			throw error(checked.status, checked.message);
		}
		ekstrakurikuler = checked.row;
	} catch (err) {
		if (isTableMissingError(err, 'ekstrakurikuler')) {
			throw error(500, TABLE_EKSTRA_MISSING_MESSAGE);
		}
		throw err;
	}

	if (
		userType !== 'pembina_eskul' &&
		kelasAktif?.id &&
		ekstrakurikuler.kelasId !== kelasAktif.id &&
		!ekstrakurikuler.semuaKelas
	) {
		throw error(403, 'Ekstrakurikuler tidak termasuk dalam kelas aktif');
	}

	try {
		tujuan = await db.query.tableEkstrakurikulerTujuan.findMany({
			where: eq(tableEkstrakurikulerTujuan.ekstrakurikulerId, ekstrakurikulerId),
			orderBy: asc(tableEkstrakurikulerTujuan.createdAt)
		});
	} catch (err) {
		if (isTableMissingError(err, 'ekstrakurikuler_tujuan')) {
			tujuanTableReady = false;
			tujuan = [];
		} else {
			throw err;
		}
	}

	const meta: PageMeta = {
		title: `Tujuan Ekstrakurikuler · ${ekstrakurikuler.nama}`
	};

	return {
		meta,
		ekstrakurikuler,
		tujuan,
		tujuanTableReady
	};
}

export const actions = {
	create: async ({ request, locals }) => {
		const userType = (locals.user as { type?: string } | null)?.type;
		if (
			userType !== 'admin' &&
			userType !== 'kepala_sekolah' &&
			userType !== 'wali_kelas' &&
			userType !== 'pembina_eskul'
		) {
			authority('mata_pelajaran_ekstrakurikuler');
		}

		const formData = await request.formData();
		const ekstrakurikulerIdRaw = formData.get('ekstrakurikulerId');
		const deskripsi = formData.get('deskripsi')?.toString().trim() ?? '';

		if (!ekstrakurikulerIdRaw) {
			return fail(400, { fail: 'Ekstrakurikuler tidak valid' });
		}

		const ekstrakurikulerId = Number(ekstrakurikulerIdRaw);
		if (!Number.isInteger(ekstrakurikulerId)) {
			return fail(400, { fail: 'Ekstrakurikuler tidak valid' });
		}

		const checked = await verifyEkstraAccess(ekstrakurikulerId, locals);
		if (!checked.ok) {
			return fail(checked.status, { fail: checked.message });
		}

		if (!deskripsi) {
			return fail(400, { fail: 'Tujuan pembelajaran ekstrakurikuler wajib diisi' });
		}
		if (deskripsi.length > 2000) {
			return fail(400, { fail: 'Deskripsi maksimal 2.000 karakter.' });
		}

		try {
			await db.insert(tableEkstrakurikulerTujuan).values({ ekstrakurikulerId, deskripsi });
		} catch (err) {
			if (isTableMissingError(err, 'ekstrakurikuler_tujuan')) {
				return fail(500, { fail: TABLE_TUJUAN_MISSING_MESSAGE });
			}
			if (isTableMissingError(err, 'ekstrakurikuler')) {
				return fail(500, { fail: TABLE_EKSTRA_MISSING_MESSAGE });
			}
			throw err;
		}

		return { message: 'Tujuan ekstrakurikuler berhasil ditambahkan' };
	},

	update: async ({ request, locals }) => {
		const userType = (locals.user as { type?: string } | null)?.type;
		if (
			userType !== 'admin' &&
			userType !== 'kepala_sekolah' &&
			userType !== 'wali_kelas' &&
			userType !== 'pembina_eskul'
		) {
			authority('mata_pelajaran_ekstrakurikuler');
		}

		const formData = await request.formData();
		const idRaw = formData.get('id');
		const ekstrakurikulerIdRaw = formData.get('ekstrakurikulerId');
		const deskripsi = formData.get('deskripsi')?.toString().trim() ?? '';

		if (!idRaw) {
			return fail(400, { fail: 'ID tujuan tidak ditemukan' });
		}
		const id = Number(idRaw);
		if (!Number.isInteger(id) || id <= 0) {
			return fail(400, { fail: 'ID tujuan tidak valid' });
		}

		if (!ekstrakurikulerIdRaw) {
			return fail(400, { fail: 'Ekstrakurikuler tidak valid' });
		}
		const ekstrakurikulerId = Number(ekstrakurikulerIdRaw);
		if (!Number.isInteger(ekstrakurikulerId)) {
			return fail(400, { fail: 'Ekstrakurikuler tidak valid' });
		}

		const checked = await verifyEkstraAccess(ekstrakurikulerId, locals);
		if (!checked.ok) {
			return fail(checked.status, { fail: checked.message });
		}

		if (!deskripsi) {
			return fail(400, { fail: 'Tujuan pembelajaran ekstrakurikuler wajib diisi' });
		}
		if (deskripsi.length > 2000) {
			return fail(400, { fail: 'Deskripsi maksimal 2.000 karakter.' });
		}

		try {
			const updated = await db
				.update(tableEkstrakurikulerTujuan)
				.set({ deskripsi, updatedAt: new Date().toISOString() })
				.where(
					and(
						eq(tableEkstrakurikulerTujuan.id, id),
						eq(tableEkstrakurikulerTujuan.ekstrakurikulerId, ekstrakurikulerId)
					)
				)
				.returning({ id: tableEkstrakurikulerTujuan.id });

			if (!updated.length) {
				return fail(404, { fail: 'Tujuan ekstrakurikuler tidak ditemukan' });
			}
		} catch (err) {
			if (isTableMissingError(err, 'ekstrakurikuler_tujuan')) {
				return fail(500, { fail: TABLE_TUJUAN_MISSING_MESSAGE });
			}
			throw err;
		}

		return { message: 'Tujuan ekstrakurikuler berhasil diperbarui', id };
	},

	delete: async ({ request, locals }) => {
		const userType = (locals.user as { type?: string } | null)?.type;
		if (
			userType !== 'admin' &&
			userType !== 'kepala_sekolah' &&
			userType !== 'wali_kelas' &&
			userType !== 'pembina_eskul'
		) {
			authority('mata_pelajaran_ekstrakurikuler');
		}

		const formData = await request.formData();
		const rawIds = formData.getAll('ids');
		const ids = Array.from(
			new Set(
				rawIds
					.map((value) => Number(value))
					.filter((value): value is number => Number.isInteger(value) && value > 0)
			)
		);

		if (!ids.length) {
			return fail(400, { fail: 'Pilih tujuan ekstrakurikuler yang akan dihapus' });
		}

		const sekolahId = locals.sekolah?.id;
		if (!locals.user || !sekolahId) {
			return fail(401, { fail: 'Sesi atau sekolah aktif tidak ditemukan' });
		}
		const activeSemesterId =
			locals.activeSemesterId ?? (await resolveSekolahAcademicContext(sekolahId)).activeSemesterId;

		const targetRows = await db
			.select({
				id: tableEkstrakurikulerTujuan.id,
				kelasId: tableEkstrakurikuler.kelasId,
				semuaKelas: tableEkstrakurikuler.semuaKelas,
				pembinaUserId: tableEkstrakurikuler.pembinaUserId
			})
			.from(tableEkstrakurikulerTujuan)
			.innerJoin(
				tableEkstrakurikuler,
				eq(tableEkstrakurikulerTujuan.ekstrakurikulerId, tableEkstrakurikuler.id)
			)
			.innerJoin(tableKelas, eq(tableEkstrakurikuler.kelasId, tableKelas.id))
			.where(
				and(
					inArray(tableEkstrakurikulerTujuan.id, ids),
					eq(tableKelas.sekolahId, sekolahId),
					activeSemesterId ? eq(tableKelas.semesterId, activeSemesterId) : undefined
				)
			);

		if (targetRows.length !== ids.length) {
			return fail(403, { fail: 'Sebagian tujuan ekstrakurikuler bukan milik sekolah aktif.' });
		}
		if (userType === 'pembina_eskul') {
			if (targetRows.some((r) => r.pembinaUserId !== locals.user?.id)) {
				return fail(403, { fail: 'Anda hanya dapat menghapus tujuan ekstrakurikuler binaan Anda' });
			}
		} else if (!isAdminUser(locals.user)) {
			for (const row of targetRows) {
				if (!row.semuaKelas && !(await canAccessKelas(locals.user, sekolahId, row.kelasId))) {
					return fail(403, {
						fail: 'Anda tidak berwenang menghapus tujuan ekstrakurikuler kelas ini'
					});
				}
			}
		}

		try {
			await db
				.delete(tableEkstrakurikulerTujuan)
				.where(inArray(tableEkstrakurikulerTujuan.id, ids));
		} catch (err) {
			if (isTableMissingError(err, 'ekstrakurikuler_tujuan')) {
				return fail(500, { fail: TABLE_TUJUAN_MISSING_MESSAGE });
			}
			throw err;
		}

		return { message: `${ids.length} tujuan ekstrakurikuler berhasil dihapus` };
	},

	bulkCreate: async ({ request, locals }) => {
		const userType = (locals.user as { type?: string } | null)?.type;
		if (
			userType !== 'admin' &&
			userType !== 'kepala_sekolah' &&
			userType !== 'wali_kelas' &&
			userType !== 'pembina_eskul'
		) {
			authority('mata_pelajaran_ekstrakurikuler');
		}

		const formData = await request.formData();
		const ekstrakurikulerId = Number(formData.get('ekstrakurikulerId'));
		const itemsRaw = formData.get('items');

		if (!Number.isInteger(ekstrakurikulerId) || ekstrakurikulerId <= 0) {
			return fail(400, { fail: 'Ekstrakurikuler tidak valid.' });
		}
		if (typeof itemsRaw !== 'string') {
			return fail(400, { fail: 'Daftar tujuan ekstrakurikuler tidak valid.' });
		}

		const checked = await verifyEkstraAccess(ekstrakurikulerId, locals);
		if (!checked.ok) {
			return fail(checked.status, { fail: checked.message });
		}

		let parsed: unknown;
		try {
			parsed = JSON.parse(itemsRaw);
		} catch {
			return fail(400, { fail: 'Format daftar tujuan ekstrakurikuler tidak valid.' });
		}
		const deskripsiList = Array.isArray(parsed)
			? Array.from(
					new Set(
						parsed
							.map((v) => (typeof v === 'string' ? v.trim() : ''))
							.filter((text) => text.length > 0)
					)
				)
			: [];
		if (deskripsiList.length > 100 || deskripsiList.some((text) => text.length > 2000)) {
			return fail(400, {
				fail: 'Maksimal 100 tujuan per permintaan, dengan deskripsi maksimal 2.000 karakter.'
			});
		}

		if (!deskripsiList.length) {
			return fail(400, { fail: 'Pilih minimal satu tujuan pembelajaran untuk disimpan.' });
		}

		try {
			await db
				.insert(tableEkstrakurikulerTujuan)
				.values(deskripsiList.map((deskripsi) => ({ ekstrakurikulerId, deskripsi })));
		} catch (err) {
			if (isTableMissingError(err, 'ekstrakurikuler_tujuan')) {
				return fail(500, { fail: TABLE_TUJUAN_MISSING_MESSAGE });
			}
			if (isTableMissingError(err, 'ekstrakurikuler')) {
				return fail(500, { fail: TABLE_EKSTRA_MISSING_MESSAGE });
			}
			throw err;
		}

		return { message: `${deskripsiList.length} tujuan ekstrakurikuler berhasil ditambahkan.` };
	}
};
