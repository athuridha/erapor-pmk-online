import db from '$lib/server/db';
import { activateSchoolSemester, invalidateAcademicCache } from '$lib/server/db/academic';
import { ensureSemesterRosterSynced } from '$lib/server/semester-roster';
import { tableKelas, tableSekolah, tableSemester, tableTahunAjaran } from '$lib/server/db/schema';
import { cookieNames } from '$lib/utils';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { fail, redirect } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { authority } from '../../../pengguna/utils.server';
import { isAdminUser, isFullAdmin } from '../../../pengguna/permissions';

const meta: PageMeta = {
	title: 'Tahun Ajaran',
	description: 'Pengelolaan tahun ajaran per sekolah'
};

type TahunAjaranWithMeta = typeof tableTahunAjaran.$inferSelect & {
	semester: (typeof tableSemester.$inferSelect)[];
	rombel: number;
};

async function getTahunAjaran(sekolahId: number): Promise<TahunAjaranWithMeta[]> {
	const tahunAjaranRows = await db.query.tableTahunAjaran.findMany({
		where: eq(tableTahunAjaran.sekolahId, sekolahId),
		orderBy: [desc(tableTahunAjaran.id)],
		with: { semester: true }
	});

	const kelasCounts = await db
		.select({
			tahunAjaranId: tableKelas.tahunAjaranId,
			jumlah: sql<number>`count(*)`
		})
		.from(tableKelas)
		.where(eq(tableKelas.sekolahId, sekolahId))
		.groupBy(tableKelas.tahunAjaranId);

	const kelasCountMap = new Map<number, number>();
	for (const row of kelasCounts) {
		if (row.tahunAjaranId) kelasCountMap.set(row.tahunAjaranId, row.jumlah);
	}

	return tahunAjaranRows.map((ta) => ({
		...ta,
		semester: [...ta.semester].sort((a, b) => a.tipe.localeCompare(b.tipe)),
		rombel: kelasCountMap.get(ta.id) ?? 0
	}));
}

export const load: PageServerLoad = async ({ locals, url }) => {
	authority('informasi_umum_sekolah');
	const fullAdmin = isFullAdmin(locals.user);

	const sekolahList =
		!fullAdmin && !locals.user?.sekolahId
			? []
			: await db.query.tableSekolah.findMany({
					where:
						!fullAdmin && locals.user?.sekolahId
							? eq(tableSekolah.id, locals.user.sekolahId)
							: undefined,
					columns: { id: true, nama: true },
					orderBy: [desc(tableSekolah.id)]
				});

	if (sekolahList.length === 0) {
		throw redirect(303, '/sekolah/form?init');
	}

	const requestedId = Number(url.searchParams.get('sekolahId'));
	const validRequested =
		fullAdmin &&
		Number.isFinite(requestedId) &&
		sekolahList.some((item) => item.id === requestedId);

	const fallbackId =
		locals.sekolah?.id && sekolahList.some((item) => item.id === locals.sekolah?.id)
			? locals.sekolah?.id
			: sekolahList[0]?.id;

	const selectedSekolahId = validRequested ? requestedId : (fallbackId ?? null);

	const selectedSekolah = selectedSekolahId
		? await db.query.tableSekolah.findFirst({
				columns: {
					id: true,
					nama: true,
					npsn: true,
					jenjangPendidikan: true
				},
				where: eq(tableSekolah.id, selectedSekolahId)
			})
		: null;

	const tahunAjaran = selectedSekolahId ? await getTahunAjaran(selectedSekolahId) : [];

	return {
		meta,
		sekolahList,
		selectedSekolahId,
		selectedSekolah,
		tahunAjaran
	};
};

export const actions: Actions = {
	create: async ({ request, locals }) => {
		authority('informasi_umum_sekolah');

		const formData = await request.formData();
		const nama = (formData.get('nama') as string | null)?.trim();
		const sekolahId = Number(formData.get('sekolahId'));

		if (!sekolahId || Number.isNaN(sekolahId)) {
			return fail(400, { fail: 'Pilih sekolah terlebih dahulu.' });
		}
		if (
			!isFullAdmin(locals.user) &&
			(!locals.user?.sekolahId || sekolahId !== locals.user.sekolahId)
		) {
			return fail(403, { fail: 'Anda hanya dapat mengelola tahun ajaran sekolah aktif Anda.' });
		}

		if (!nama) {
			return fail(400, { fail: 'Nama tahun ajaran wajib diisi.' });
		}

		const sekolah = await db.query.tableSekolah.findFirst({
			columns: { id: true },
			where: eq(tableSekolah.id, sekolahId)
		});

		if (!sekolah) {
			return fail(404, { fail: 'Data sekolah tidak ditemukan.' });
		}

		await db.transaction(async (tx) => {
			const [tahunAjaran] = await tx
				.insert(tableTahunAjaran)
				.values({ sekolahId, nama })
				.returning({ id: tableTahunAjaran.id });

			if (!tahunAjaran?.id) {
				throw fail(500, { fail: 'Gagal menyimpan tahun ajaran.' });
			}

			await tx.insert(tableSemester).values([
				{
					tahunAjaranId: tahunAjaran.id,
					tipe: 'ganjil',
					nama: 'Semester Ganjil'
				},
				{
					tahunAjaranId: tahunAjaran.id,
					tipe: 'genap',
					nama: 'Semester Genap'
				}
			]);
		});

		invalidateAcademicCache(sekolahId);

		return {
			message: 'Tahun ajaran baru ditambahkan.',
			tahunAjaran: await getTahunAjaran(sekolahId)
		};
	},
	update: async ({ request, locals }) => {
		authority('informasi_umum_sekolah');

		const formData = await request.formData();
		const tahunAjaranId = Number(formData.get('id'));
		const sekolahId = Number(formData.get('sekolahId'));
		const nama = (formData.get('nama') as string | null)?.trim();

		if (!sekolahId || Number.isNaN(sekolahId)) {
			return fail(400, { fail: 'Pilih sekolah terlebih dahulu.' });
		}
		if (
			!isFullAdmin(locals.user) &&
			(!locals.user?.sekolahId || sekolahId !== locals.user.sekolahId)
		) {
			return fail(403, { fail: 'Anda hanya dapat mengelola tahun ajaran sekolah aktif Anda.' });
		}

		if (!tahunAjaranId || Number.isNaN(tahunAjaranId)) {
			return fail(400, { fail: 'Identitas tahun ajaran tidak valid.' });
		}

		if (!nama) {
			return fail(400, { fail: 'Nama tahun ajaran wajib diisi.' });
		}

		const tahunAjaran = await db.query.tableTahunAjaran.findFirst({
			where: and(eq(tableTahunAjaran.id, tahunAjaranId), eq(tableTahunAjaran.sekolahId, sekolahId))
		});

		if (!tahunAjaran) {
			return fail(404, { fail: 'Data tahun ajaran tidak ditemukan.' });
		}

		await db.update(tableTahunAjaran).set({ nama }).where(eq(tableTahunAjaran.id, tahunAjaranId));
		invalidateAcademicCache(sekolahId);

		return {
			message: 'Tahun ajaran diperbarui.',
			tahunAjaran: await getTahunAjaran(sekolahId)
		};
	},
	delete: async ({ request, locals }) => {
		authority('informasi_umum_sekolah');

		const formData = await request.formData();
		const sekolahId = Number(formData.get('sekolahId'));
		const idsRaw = formData.getAll('ids');
		const ids = idsRaw.map((val) => Number(val)).filter((val) => Number.isFinite(val));

		if (!sekolahId || Number.isNaN(sekolahId)) {
			return fail(400, { fail: 'Pilih sekolah terlebih dahulu.' });
		}
		if (
			!isFullAdmin(locals.user) &&
			(!locals.user?.sekolahId || sekolahId !== locals.user.sekolahId)
		) {
			return fail(403, { fail: 'Anda hanya dapat mengelola tahun ajaran sekolah aktif Anda.' });
		}

		if (!ids.length) {
			return fail(400, { fail: 'Tidak ada tahun ajaran terpilih.' });
		}

		await db
			.delete(tableTahunAjaran)
			.where(and(eq(tableTahunAjaran.sekolahId, sekolahId), inArray(tableTahunAjaran.id, ids)));
		invalidateAcademicCache(sekolahId);

		return {
			message: 'Tahun ajaran terhapus.',
			tahunAjaran: await getTahunAjaran(sekolahId)
		};
	},
	activateSemester: async ({ request, locals, cookies }) => {
		authority('informasi_umum_sekolah');

		const formData = await request.formData();
		const sekolahId = Number(formData.get('sekolahId'));
		const semesterId = Number(formData.get('semesterId'));

		if (!sekolahId || Number.isNaN(sekolahId)) {
			return fail(400, { fail: 'Pilih sekolah terlebih dahulu.' });
		}
		if (
			!isFullAdmin(locals.user) &&
			(!locals.user?.sekolahId || sekolahId !== locals.user.sekolahId)
		) {
			return fail(403, { fail: 'Anda hanya dapat mengelola tahun ajaran sekolah aktif Anda.' });
		}
		if (!Number.isInteger(semesterId) || semesterId <= 0) {
			return fail(400, { fail: 'Semester yang dipilih tidak valid.' });
		}

		const activated = await activateSchoolSemester(sekolahId, semesterId);
		if (!activated) {
			return fail(404, { fail: 'Semester tidak ditemukan untuk sekolah ini.' });
		}
		await ensureSemesterRosterSynced(sekolahId, activated.semester.id);

		if (locals.sekolah?.id === sekolahId) {
			const secure = locals.requestIsSecure ?? false;
			cookies.set(cookieNames.ACTIVE_SEMESTER_ID, String(activated.semester.id), {
				path: '/',
				maxAge: 31536000,
				sameSite: 'lax',
				httpOnly: false,
				secure
			});
			const currentKelasCookie = cookies.get(cookieNames.ACTIVE_KELAS_ID);
			if (!(currentKelasCookie === 'semua' && isAdminUser(locals.user))) {
				cookies.delete(cookieNames.ACTIVE_KELAS_ID, { path: '/', secure });
			}
		}

		return {
			message: `Semester aktif sekolah ditetapkan ke ${activated.tahunAjaran.nama} · ${activated.semester.nama}.`,
			tahunAjaran: await getTahunAjaran(sekolahId)
		};
	},
	setStatus: async ({ request, locals, cookies }) => {
		authority('informasi_umum_sekolah');

		const formData = await request.formData();
		const sekolahId = Number(formData.get('sekolahId'));
		const tahunAjaranId = Number(formData.get('tahunAjaranId'));
		const statusValue = String(formData.get('status') ?? '').trim();

		if (!sekolahId || Number.isNaN(sekolahId)) {
			return fail(400, { fail: 'Pilih sekolah terlebih dahulu.' });
		}
		if (
			!isFullAdmin(locals.user) &&
			(!locals.user?.sekolahId || sekolahId !== locals.user.sekolahId)
		) {
			return fail(403, { fail: 'Anda hanya dapat mengelola tahun ajaran sekolah aktif Anda.' });
		}
		if (!Number.isInteger(tahunAjaranId) || tahunAjaranId <= 0) {
			return fail(400, { fail: 'Identitas tahun ajaran tidak valid.' });
		}

		const tahunAjaran = await db.query.tableTahunAjaran.findFirst({
			where: and(eq(tableTahunAjaran.id, tahunAjaranId), eq(tableTahunAjaran.sekolahId, sekolahId)),
			with: { semester: true }
		});
		if (!tahunAjaran) {
			return fail(404, { fail: 'Data tahun ajaran tidak ditemukan.' });
		}

		const secure = locals.requestIsSecure ?? false;

		if (statusValue === 'nonaktif') {
			const nowIso = new Date().toISOString();
			await db.transaction(async (tx) => {
				await tx
					.update(tableTahunAjaran)
					.set({ isAktif: false, updatedAt: nowIso })
					.where(eq(tableTahunAjaran.id, tahunAjaranId));
				await tx
					.update(tableSemester)
					.set({ isAktif: false, updatedAt: nowIso })
					.where(eq(tableSemester.tahunAjaranId, tahunAjaranId));
			});
			invalidateAcademicCache(sekolahId);

			if (locals.sekolah?.id === sekolahId) {
				const cookieSemId = Number(cookies.get(cookieNames.ACTIVE_SEMESTER_ID) ?? 0);
				if (tahunAjaran.semester.some((s) => s.id === cookieSemId)) {
					cookies.delete(cookieNames.ACTIVE_SEMESTER_ID, { path: '/', secure });
					const currentKelasCookie = cookies.get(cookieNames.ACTIVE_KELAS_ID);
					if (!(currentKelasCookie === 'semua' && isAdminUser(locals.user))) {
						cookies.delete(cookieNames.ACTIVE_KELAS_ID, { path: '/', secure });
					}
				}
			}

			return {
				message: `Tahun ajaran ${tahunAjaran.nama} dinonaktifkan.`,
				tahunAjaran: await getTahunAjaran(sekolahId)
			};
		}

		const semMatch = /^semester:(\d+)$/.exec(statusValue);
		const semesterId = semMatch ? Number(semMatch[1]) : NaN;
		if (!Number.isInteger(semesterId) || semesterId <= 0) {
			return fail(400, { fail: 'Pilihan status semester tidak valid.' });
		}
		if (!tahunAjaran.semester.some((s) => s.id === semesterId)) {
			return fail(400, { fail: 'Semester tidak sesuai dengan tahun ajaran yang dipilih.' });
		}

		const activated = await activateSchoolSemester(sekolahId, semesterId);
		if (!activated) {
			return fail(404, { fail: 'Semester tidak ditemukan untuk sekolah ini.' });
		}
		await ensureSemesterRosterSynced(sekolahId, activated.semester.id);

		if (locals.sekolah?.id === sekolahId) {
			cookies.set(cookieNames.ACTIVE_SEMESTER_ID, String(activated.semester.id), {
				path: '/',
				maxAge: 31536000,
				sameSite: 'lax',
				httpOnly: false,
				secure
			});
			const currentKelasCookie = cookies.get(cookieNames.ACTIVE_KELAS_ID);
			if (!(currentKelasCookie === 'semua' && isAdminUser(locals.user))) {
				cookies.delete(cookieNames.ACTIVE_KELAS_ID, { path: '/', secure });
			}
		}

		return {
			message: `Semester aktif sekolah ditetapkan ke ${activated.tahunAjaran.nama} · ${activated.semester.nama}.`,
			tahunAjaran: await getTahunAjaran(sekolahId)
		};
	}
};
