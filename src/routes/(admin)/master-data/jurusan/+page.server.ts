import { urutanNama } from '$lib/server/urutan-nama';
import db from '$lib/server/db';
import { invalidateAcademicCache } from '$lib/server/db/academic';
import { ensureJurusanSchema, simpanJurusanSekolah } from '$lib/server/db/ensure-jurusan';
import { tableJurusan, tableKelas } from '$lib/server/db/schema';
import { fail, redirect } from '@sveltejs/kit';
import { and, count, eq } from 'drizzle-orm';
import { isAdminUser, isAuthorizedUser } from '../../../pengguna/permissions';
import type { Actions, PageServerLoad } from './$types';

const REQUIRED_PERMISSION: UserPermission = 'overview_semua_kelas';

export const load: PageServerLoad = async ({ locals }) => {
	if (!isAuthorizedUser([REQUIRED_PERMISSION], locals.user)) {
		redirect(303, `/forbidden?required=${REQUIRED_PERMISSION}`);
	}

	const meta: PageMeta = {
		title: 'Data Jurusan',
		description: 'Kelola daftar kompetensi keahlian (jurusan) SMK untuk kelas dan rombel'
	};

	const sekolahId = locals.sekolah?.id ?? null;
	if (!sekolahId) {
		return {
			meta,
			daftarJurusan: [],
			bisaKelola: isAdminUser(locals.user)
		};
	}

	await ensureJurusanSchema();

	const [jurusanRows, kelasRows] = await Promise.all([
		db.query.tableJurusan.findMany({
			where: eq(tableJurusan.sekolahId, sekolahId),
			columns: { id: true, kode: true, nama: true },
			orderBy: urutanNama(tableJurusan)
		}),
		db.query.tableKelas.findMany({
			where: eq(tableKelas.sekolahId, sekolahId),
			columns: { id: true, jurusanId: true }
		})
	]);

	const jumlahKelasMap = new Map<number, number>();
	for (const k of kelasRows) {
		if (k.jurusanId == null) continue;
		jumlahKelasMap.set(k.jurusanId, (jumlahKelasMap.get(k.jurusanId) ?? 0) + 1);
	}

	const daftarJurusan = jurusanRows.map((item) => ({
		...item,
		jumlahKelas: jumlahKelasMap.get(item.id) ?? 0
	}));

	return {
		meta,
		daftarJurusan,
		bisaKelola: isAdminUser(locals.user)
	};
};

export const actions: Actions = {
	simpan: async ({ request, locals }) => {
		if (!locals.user || !isAdminUser(locals.user)) {
			return fail(403, { fail: 'Hanya admin dan kepala sekolah yang dapat mengelola jurusan.' });
		}
		const sekolahId = locals.sekolah?.id ?? null;
		if (!sekolahId) {
			return fail(401, { fail: 'Sekolah aktif tidak ditemukan.' });
		}

		const formData = await request.formData();
		const rawId = Number(formData.get('id'));
		const editId = Number.isInteger(rawId) && rawId > 0 ? rawId : null;
		const kode = String(formData.get('kode') ?? '');
		const nama = String(formData.get('nama') ?? '');

		const hasil = await simpanJurusanSekolah({
			sekolahId,
			id: editId,
			kode,
			nama
		});
		if (!hasil.ok) {
			return fail(hasil.status, { fail: hasil.fail });
		}

		return {
			message: hasil.isNew
				? `Jurusan ${hasil.jurusan.kode} berhasil ditambahkan.`
				: `Jurusan ${hasil.jurusan.kode} berhasil diperbarui.`,
			jurusan: hasil.jurusan
		};
	},

	hapus: async ({ request, locals }) => {
		if (!locals.user || !isAdminUser(locals.user)) {
			return fail(403, { fail: 'Hanya admin dan kepala sekolah yang dapat menghapus jurusan.' });
		}
		const sekolahId = locals.sekolah?.id ?? null;
		if (!sekolahId) {
			return fail(401, { fail: 'Sekolah aktif tidak ditemukan.' });
		}

		await ensureJurusanSchema();

		const formData = await request.formData();
		const id = Number(formData.get('id'));
		if (!Number.isInteger(id) || id <= 0) {
			return fail(400, { fail: 'ID jurusan tidak valid.' });
		}

		const jurusan = await db.query.tableJurusan.findFirst({
			columns: { id: true, kode: true, nama: true },
			where: and(eq(tableJurusan.id, id), eq(tableJurusan.sekolahId, sekolahId))
		});
		if (!jurusan) {
			return fail(404, { fail: 'Data jurusan tidak ditemukan.' });
		}

		const [{ n: jumlahKelas } = { n: 0 }] = await db
			.select({ n: count() })
			.from(tableKelas)
			.where(and(eq(tableKelas.sekolahId, sekolahId), eq(tableKelas.jurusanId, id)));
		if (jumlahKelas > 0) {
			return fail(400, {
				fail: `Jurusan ${jurusan.kode} tidak dapat dihapus karena masih dipakai oleh ${jumlahKelas} kelas.`
			});
		}

		await db
			.delete(tableJurusan)
			.where(and(eq(tableJurusan.id, id), eq(tableJurusan.sekolahId, sekolahId)));

		invalidateAcademicCache(sekolahId);
		return { message: `Jurusan ${jurusan.kode} berhasil dihapus.` };
	}
};
