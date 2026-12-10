import db, { isD1Runtime } from '$lib/server/db/index.js';
import { invalidateAcademicCache, resolveSekolahAcademicContext } from '$lib/server/db/academic';
import { insertInChunks, queryInChunks } from '$lib/server/db/chunk';
import { ensureMataPelajaranKategoriSchema } from '$lib/server/db/ensure-mata-pelajaran-kategori';
import { normMapelName, resolveReferensiMapelId } from '$lib/server/dapodik';
import { normalizeKelompokRaporInput } from '$lib/rapor-kelompok';
import { loadActiveSchoolKelas, resolvePageKelompok } from '$lib/server/intrakurikuler-kelompok';
import { managedWaliKelasIdSet } from '$lib/server/kelas-akses';
import { opsiMapelDapodik } from '$lib/server/dapodik-mapel-options';
import { propagateMapelToOtherSemesters } from '$lib/server/semester-roster';
import { parseOptionalUrutan, repositionMapelUrutanInKelas } from '$lib/server/mapel-urutan';
import { markRekapKelasStale } from '$lib/server/rekap-nilai';
import { tableDapodikPembelajaran, tableKelas, tableMataPelajaran } from '$lib/server/db/schema';
import { cookieNames, unflattenFormData } from '$lib/utils';
import { fail } from '@sveltejs/kit';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { isAdminUser } from '../../../pengguna/permissions';

export async function load({ parent, locals, url }) {
	await ensureMataPelajaranKategoriSchema();
	const { kelasAktif, daftarKelas: parentDaftarKelas } = await parent();
	const sekolahId = locals.sekolah?.id;

	const daftarKelas = sekolahId ? await loadActiveSchoolKelas(sekolahId) : [];

	const allowedKelas =
		(parentDaftarKelas as Array<{ id: number; nama: string; fase?: string | null }> | undefined) ??
		daftarKelas;
	const { kelompokList, selectedGroup } = resolvePageKelompok({
		daftarKelas: allowedKelas,
		requestedKey: url.searchParams.get('kelompok'),
		requestedKelasId: Number(url.searchParams.get('kelas_id') ?? 0) || null,
		activeKelasId: kelasAktif?.id ?? null
	});

	const repKelasId = kelasAktif?.id ?? selectedGroup?.kelasIds[0] ?? allowedKelas[0]?.id ?? null;

	const { dapodikMapelList, indukList } = repKelasId
		? await opsiMapelDapodik(repKelasId, locals.sekolah)
		: { dapodikMapelList: [], indukList: [] };
	return {
		meta: { title: `Form Mata Pelajaran` },
		kelasAktif,
		daftarKelas,
		kelompokList,
		selectedGroup,
		dapodikMapelList,
		indukList: indukList.sort((a, b) => a.nama.localeCompare(b.nama, 'id'))
	};
}

export const actions = {
	async add({ request, cookies, locals }) {
		const rawFormData = await request.formData();
		const formMapel = unflattenFormData<{
			nama?: string;
			nama_lokal?: string;
			jenis?: string;
			kelompok_rapor?: string;
			kkm?: string;
			kode?: string;
			urutan?: string;
			induk_pembelajaran_id?: string;
		}>(rawFormData);

		if (!locals.user) {
			return fail(401, { fail: 'Silakan login terlebih dahulu.' });
		}
		const sekolahId = locals.sekolah?.id;
		if (!sekolahId) {
			return fail(400, { fail: 'Pilih sekolah aktif terlebih dahulu.' });
		}

		const semuaKelasCheck =
			rawFormData.get('semuaKelas') === 'on' ||
			rawFormData.get('semuaKelas') === '1' ||
			rawFormData.get('semuaKelas') === 'true';

		const rawKelasIds = rawFormData.getAll('kelasIds');
		const selectedKelasIds = rawKelasIds
			.map((id) => Number(id))
			.filter((id) => Number.isInteger(id) && id > 0);

		const kelasIdCookie = cookies.get(cookieNames.ACTIVE_KELAS_ID);
		const cookieKelasId = kelasIdCookie && kelasIdCookie !== 'semua' ? Number(kelasIdCookie) : null;

		const academic = await resolveSekolahAcademicContext(sekolahId);
		const activeSemesterId = academic.activeSemesterId;

		let targetKelasIds: number[] = [];
		if (semuaKelasCheck) {
			const allKelas = await db
				.select({ id: tableKelas.id })
				.from(tableKelas)
				.where(
					activeSemesterId
						? and(eq(tableKelas.sekolahId, sekolahId), eq(tableKelas.semesterId, activeSemesterId))
						: eq(tableKelas.sekolahId, sekolahId)
				);
			targetKelasIds = allKelas.map((k) => k.id);
		} else if (selectedKelasIds.length > 0) {
			const owned = await db
				.select({ id: tableKelas.id })
				.from(tableKelas)
				.where(
					and(
						eq(tableKelas.sekolahId, sekolahId),
						activeSemesterId ? eq(tableKelas.semesterId, activeSemesterId) : undefined,
						inArray(tableKelas.id, selectedKelasIds)
					)
				);
			targetKelasIds = owned.map((k) => k.id);
		} else if (cookieKelasId && Number.isInteger(cookieKelasId)) {
			const owned = await db
				.select({ id: tableKelas.id })
				.from(tableKelas)
				.where(
					and(
						eq(tableKelas.sekolahId, sekolahId),
						activeSemesterId ? eq(tableKelas.semesterId, activeSemesterId) : undefined,
						eq(tableKelas.id, cookieKelasId)
					)
				);
			targetKelasIds = owned.map((k) => k.id);
		}

		if (!isAdminUser(locals.user)) {
			const managedSet = await managedWaliKelasIdSet(locals.user, sekolahId, activeSemesterId);
			targetKelasIds = targetKelasIds.filter(
				(kId) =>
					managedSet.has(kId) ||
					(locals.user?.type === 'wali_kelas' && Number(locals.user.kelasId) === kId)
			);
		}

		if (!targetKelasIds.length) {
			return fail(403, { fail: 'Anda tidak memiliki izin atau kelas tujuan tidak valid.' });
		}

		const nama = formMapel.nama?.trim();
		const namaLokal = formMapel.nama_lokal?.toString().trim() ?? '';
		const jenis = formMapel.jenis?.toLowerCase() as MataPelajaran['jenis'] | undefined;
		const kelompokRapor = normalizeKelompokRaporInput(formMapel.kelompok_rapor);
		const kkmValue = formMapel.kkm ? Number(formMapel.kkm) : Number.NaN;
		const kode = formMapel.kode?.toString().trim() ?? '';

		if (!nama || !jenis || Number.isNaN(kkmValue)) {
			return fail(400, { fail: 'Harap lengkapi data mata pelajaran.' });
		}

		if (
			!['belum_dipetakan', 'wajib', 'pilihan', 'mulok', 'kejuruan', 'pemberdayaan'].includes(jenis)
		) {
			return fail(400, { fail: 'Jenis mata pelajaran tidak valid.' });
		}

		const kkm = Math.max(0, Math.round(kkmValue));
		const requestedUrutan = parseOptionalUrutan(formMapel.urutan);

		const [existingMapels, allMirrors, maxUrutanRows, fallbackRefMatpelId] = await Promise.all([
			queryInChunks(targetKelasIds, (ids) =>
				db
					.select({ kelasId: tableMataPelajaran.kelasId })
					.from(tableMataPelajaran)
					.where(and(inArray(tableMataPelajaran.kelasId, ids), eq(tableMataPelajaran.nama, nama)))
			),
			queryInChunks(targetKelasIds, (ids) =>
				db
					.select()
					.from(tableDapodikPembelajaran)
					.where(inArray(tableDapodikPembelajaran.kelasId, ids))
			),
			queryInChunks(targetKelasIds, (ids) =>
				db
					.select({
						kelasId: tableMataPelajaran.kelasId,
						maxUrutan: sql<number>`coalesce(max(${tableMataPelajaran.urutan}), 0)`
					})
					.from(tableMataPelajaran)
					.where(inArray(tableMataPelajaran.kelasId, ids))
					.groupBy(tableMataPelajaran.kelasId)
			),
			resolveReferensiMapelId(nama)
		]);

		const existingKelasSet = new Set(existingMapels.map((m) => m.kelasId));
		const mirrorsByKelas = new Map<number, (typeof allMirrors)[number][]>();
		for (const row of allMirrors) {
			const list = mirrorsByKelas.get(row.kelasId) ?? [];
			list.push(row);
			mirrorsByKelas.set(row.kelasId, list);
		}
		const maxUrutanByKelas = new Map(
			maxUrutanRows.map((r) => [r.kelasId, Number(r.maxUrutan ?? 0)])
		);

		const namaKunci = normMapelName(nama);
		const indukIdRaw = formMapel.induk_pembelajaran_id?.toString().trim() ?? '';
		const toInsert: Array<typeof tableMataPelajaran.$inferInsert> = [];
		const insertedKelasIds: number[] = [];

		for (const targetKelasId of targetKelasIds) {
			if (existingKelasSet.has(targetKelasId)) continue;
			const mirrorRows = mirrorsByKelas.get(targetKelasId) ?? [];
			const mirror =
				mirrorRows.find((m) => m.mataPelajaranId && m.nama === nama) ??
				mirrorRows.find((m) => m.mataPelajaranId && normMapelName(m.nama) === namaKunci);

			const indukRow =
				!mirror && indukIdRaw
					? (mirrorRows.find((m) => m.pembelajaranId === indukIdRaw) ?? null)
					: null;
			const dapodikMatpelId = mirror?.mataPelajaranId ?? fallbackRefMatpelId;
			const maxUrutan = maxUrutanByKelas.get(targetKelasId) ?? 0;

			toInsert.push({
				nama,
				namaLokal: namaLokal || null,
				jenis,
				kelompokRapor,
				kkm,
				kelasId: targetKelasId,
				kode: kode || null,
				urutan: maxUrutan + 1,
				...(mirror ? { dapodikPembelajaranId: mirror.pembelajaranId } : {}),
				...(!mirror && indukRow ? { dapodikIndukPembelajaranId: indukRow.pembelajaranId } : {}),
				...(dapodikMatpelId ? { dapodikMataPelajaranId: dapodikMatpelId } : {})
			});
			insertedKelasIds.push(targetKelasId);
		}

		const insertedCount = toInsert.length;
		if (toInsert.length > 0) {
			await insertInChunks(toInsert, isD1Runtime() ? 14 : 3, (part) =>
				db.insert(tableMataPelajaran).values(part).onConflictDoNothing()
			);
			if (requestedUrutan != null) {
				const insertedRows = await queryInChunks(insertedKelasIds, (ids) =>
					db
						.select({ id: tableMataPelajaran.id, kelasId: tableMataPelajaran.kelasId })
						.from(tableMataPelajaran)
						.where(and(inArray(tableMataPelajaran.kelasId, ids), eq(tableMataPelajaran.nama, nama)))
				);
				for (const row of insertedRows) {
					await repositionMapelUrutanInKelas(db, row.kelasId, row.id, requestedUrutan);
				}
			}
		}

		await propagateMapelToOtherSemesters(sekolahId, targetKelasIds, [
			{
				nama,
				namaLokal: namaLokal || null,
				kode: kode || null,
				kkm,
				jenis,
				kategori: 'intrakurikuler',
				kelompokRapor
			}
		]);

		if (insertedKelasIds.length > 0) {
			const kelasRows = await queryInChunks(insertedKelasIds, (ids) =>
				db
					.select({ id: tableKelas.id, semesterId: tableKelas.semesterId })
					.from(tableKelas)
					.where(and(eq(tableKelas.sekolahId, sekolahId), inArray(tableKelas.id, ids)))
			);
			await Promise.all(
				kelasRows
					.filter((k) => Boolean(k.semesterId))
					.map((k) => markRekapKelasStale(k.id, k.semesterId))
			);
			invalidateAcademicCache(sekolahId);
		}

		return {
			message: `Data mata pelajaran "${nama}" berhasil diterapkan ke ${insertedCount} kelas.`
		};
	}
};
