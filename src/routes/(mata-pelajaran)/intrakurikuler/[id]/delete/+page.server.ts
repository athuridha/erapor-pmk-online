import db from '$lib/server/db/index.js';
import { resolveSekolahAcademicContext } from '$lib/server/db/academic';
import { normMapelName } from '$lib/server/dapodik';
import {
	canManageKelasMapel,
	resolveKelompokByKey,
	resolveKelompokForKelasId
} from '$lib/server/intrakurikuler-kelompok';
import { markRekapKelasStale } from '$lib/server/rekap-nilai';
import { tableKelas, tableMataPelajaran, tableTujuanPembelajaran } from '$lib/server/db/schema.js';
import { eq, inArray, and, like } from 'drizzle-orm';
import { fail } from '@sveltejs/kit';

export async function load({ parent, locals, url }) {
	const { mapel, user } = await parent();
	const sekolahId = locals.sekolah?.id;
	let kelompokInfo: {
		key: string;
		label: string;
		matchedKelasNames: string[];
	} | null = null;

	if (sekolahId && mapel) {
		const requestedKey = url.searchParams.get('kelompok')?.trim() || null;
		const group = requestedKey
			? await resolveKelompokByKey(sekolahId, requestedKey)
			: await resolveKelompokForKelasId(sekolahId, mapel.kelasId);
		if (group && group.kelasIds.includes(mapel.kelasId)) {
			const manageableIds: number[] = [];
			for (const kId of group.kelasIds) {
				if (await canManageKelasMapel(user, kId)) manageableIds.push(kId);
			}
			if (manageableIds.length > 1) {
				const sameNameRows = await db.query.tableMataPelajaran.findMany({
					columns: { id: true, nama: true, kelasId: true },
					where: and(
						inArray(tableMataPelajaran.kelasId, manageableIds),
						eq(tableMataPelajaran.kategori, 'intrakurikuler')
					)
				});
				const targetNorm = normMapelName(mapel.nama);
				const matchedKelasIds = new Set(
					sameNameRows
						.filter((r) => r.id === mapel.id || normMapelName(r.nama) === targetNorm)
						.map((r) => r.kelasId)
				);
				const matchedKelasNames = group.kelasNames.filter((_, idx) =>
					matchedKelasIds.has(group.kelasIds[idx])
				);
				if (matchedKelasNames.length > 1) {
					kelompokInfo = {
						key: group.key,
						label: group.label,
						matchedKelasNames
					};
				}
			}
		}
	}

	return {
		meta: { title: 'Hapus Mata Pelajaran' },
		kelompokInfo
	};
}

export const actions = {
	async delete({ params, request, locals }) {
		const form = await request.formData();
		if (!form.get('confirm')) {
			return fail(400, { fail: 'Konfirmasi penghapusan diperlukan.' });
		}

		const groupKey = String(form.get('groupKey') ?? '').trim() || null;
		const applyToGroup = form.get('applyToGroup') === '1';

		if (!locals.user) {
			return fail(401, { fail: 'Silakan login terlebih dahulu.' });
		}
		const sekolahId = locals.sekolah?.id;
		if (!sekolahId) {
			return fail(401, { fail: 'Sekolah aktif tidak ditemukan.' });
		}

		const id = +params.id;
		if (!Number.isInteger(id) || id <= 0) {
			return fail(400, { fail: 'ID mata pelajaran tidak valid.' });
		}
		try {
			// Get the mapel being deleted
			const [academic, mapel] = await Promise.all([
				resolveSekolahAcademicContext(sekolahId),
				db.query.tableMataPelajaran.findFirst({
					columns: { id: true, nama: true, kelasId: true },
					where: eq(tableMataPelajaran.id, id),
					with: { kelas: { columns: { sekolahId: true, semesterId: true } } }
				})
			]);

			if (
				!mapel ||
				mapel.kelas.sekolahId !== sekolahId ||
				(academic.activeSemesterId && mapel.kelas.semesterId !== academic.activeSemesterId)
			) {
				return fail(404, { fail: 'Mata pelajaran tidak ditemukan pada semester aktif.' });
			}

			if (!(await canManageKelasMapel(locals.user, mapel.kelasId, academic.activeSemesterId))) {
				return fail(403, { fail: 'Anda tidak memiliki izin untuk menghapus di kelas ini.' });
			}

			let targetKelasIds = [mapel.kelasId];
			if (applyToGroup && groupKey) {
				const group = await resolveKelompokByKey(sekolahId, groupKey);
				if (group && group.kelasIds.includes(mapel.kelasId)) {
					const allowed: number[] = [];
					for (const kId of group.kelasIds) {
						if (await canManageKelasMapel(locals.user, kId, academic.activeSemesterId)) {
							allowed.push(kId);
						}
					}
					if (allowed.includes(mapel.kelasId)) targetKelasIds = allowed;
				}
			}

			const targetNorm = normMapelName(mapel.nama);
			const groupRows =
				targetKelasIds.length > 1
					? await db.query.tableMataPelajaran.findMany({
							columns: { id: true, nama: true, kelasId: true },
							where: and(
								inArray(tableMataPelajaran.kelasId, targetKelasIds),
								eq(tableMataPelajaran.kategori, 'intrakurikuler')
							)
						})
					: [mapel];
			const baseIds = groupRows
				.filter((r) => r.id === id || normMapelName(r.nama) === targetNorm)
				.map((r) => r.id);

			const isPksParent = mapel.nama === 'Pendalaman Kitab Suci';

			const idsToDelete = new Set<number>(baseIds);

			// If deleting parent PKS, also delete its variants in the target classes
			if (isPksParent) {
				const variants = await db.query.tableMataPelajaran.findMany({
					columns: { id: true },
					where: and(
						inArray(tableMataPelajaran.kelasId, targetKelasIds),
						like(tableMataPelajaran.nama, 'Pendalaman Kitab Suci%')
					)
				});
				for (const v of variants) idsToDelete.add(v.id);
			}

			const deleteList = [...idsToDelete];

			// Hapus Tujuan Pembelajaran yang terkait dulu agar tidak menabrak constraint
			await db
				.delete(tableTujuanPembelajaran)
				.where(inArray(tableTujuanPembelajaran.mataPelajaranId, deleteList));

			// lalu hapus mata pelajaran
			const deletedMapels = await db
				.delete(tableMataPelajaran)
				.where(inArray(tableMataPelajaran.id, deleteList))
				.returning({ kelasId: tableMataPelajaran.kelasId });

			const affectedKelasIds = [...new Set(deletedMapels.map((m) => m.kelasId))];
			if (affectedKelasIds.length > 0) {
				const kelasRows = await db
					.select({ id: tableKelas.id, semesterId: tableKelas.semesterId })
					.from(tableKelas)
					.where(
						and(eq(tableKelas.sekolahId, sekolahId), inArray(tableKelas.id, affectedKelasIds))
					);
				for (const k of kelasRows) {
					if (k.semesterId) await markRekapKelasStale(k.id, k.semesterId);
				}
			}

			const deletedCount = deleteList.length;
			const message =
				deletedCount > 1
					? `Data mata pelajaran (${deletedCount} baris/varian) telah dihapus`
					: `Data mata pelajaran telah dihapus`;

			return { message };
		} catch (error) {
			console.error('Gagal menghapus mata pelajaran:', error);
			return fail(500, { fail: 'Gagal menghapus mata pelajaran.' });
		}
	}
};
