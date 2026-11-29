import db from '$lib/server/db/index.js';
import { normMapelName } from '$lib/server/dapodik';
import {
	canManageKelasMapel,
	resolveKelompokByKey,
	resolveKelompokForKelasId
} from '$lib/server/intrakurikuler-kelompok';
import { tableMataPelajaran, tableTujuanPembelajaran } from '$lib/server/db/schema.js';
import { isWaliOfKelas } from '$lib/server/kelas-akses';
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

		const id = +params.id;
		try {
			// Get the mapel being deleted
			const mapel = await db.query.tableMataPelajaran.findFirst({
				columns: { id: true, nama: true, kelasId: true },
				where: eq(tableMataPelajaran.id, id)
			});

			if (!mapel) {
				return fail(404, { fail: 'Mata pelajaran tidak ditemukan.' });
			}

			// Wali kelas hanya boleh menghapus mapel di kelas miliknya
			const user = locals.user as { type?: string; pegawaiId?: number | null } | null;
			if (user?.type === 'wali_kelas' && !(await isWaliOfKelas(user, mapel.kelasId))) {
				return fail(403, { fail: 'Anda tidak memiliki izin untuk menghapus di kelas ini.' });
			}

			let targetKelasIds = [mapel.kelasId];
			const sekolahId = locals.sekolah?.id;
			if (applyToGroup && groupKey && sekolahId) {
				const group = await resolveKelompokByKey(sekolahId, groupKey);
				if (group && group.kelasIds.includes(mapel.kelasId)) {
					const allowed: number[] = [];
					for (const kId of group.kelasIds) {
						if (await canManageKelasMapel(user, kId)) allowed.push(kId);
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
			const isAgamaParent = mapel.nama === 'Pendidikan Agama dan Budi Pekerti';

			const idsToDelete = new Set<number>(baseIds);

			// If deleting parent PKS or Agama, also delete all variants in the target classes
			if (isPksParent || isAgamaParent) {
				const pattern = isPksParent ? 'Pendalaman Kitab Suci%' : 'Pendidikan Agama%';
				const variants = await db.query.tableMataPelajaran.findMany({
					columns: { id: true },
					where: and(
						inArray(tableMataPelajaran.kelasId, targetKelasIds),
						like(tableMataPelajaran.nama, pattern)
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
			await db.delete(tableMataPelajaran).where(inArray(tableMataPelajaran.id, deleteList));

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
