import db from '$lib/server/db/index.js';
import { ensureMataPelajaranKategoriSchema } from '$lib/server/db/ensure-mata-pelajaran-kategori';
import { normMapelName, resolveReferensiMapelId } from '$lib/server/dapodik';
import { normalizeKelompokRaporInput } from '$lib/rapor-kelompok';
import { loadActiveSchoolKelas, resolvePageKelompok, canManageKelasMapel } from '$lib/server/intrakurikuler-kelompok';
import { opsiMapelDapodik } from '$lib/server/dapodik-mapel-options';
import { tableDapodikPembelajaran, tableKelas, tableMataPelajaran } from '$lib/server/db/schema';
import { cookieNames, unflattenFormData } from '$lib/utils';
import { fail } from '@sveltejs/kit';
import { and, eq, inArray, sql } from 'drizzle-orm';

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

		let targetKelasIds: number[] = [];
		if (semuaKelasCheck) {
			const allKelas = await db
				.select({ id: tableKelas.id })
				.from(tableKelas)
				.where(eq(tableKelas.sekolahId, sekolahId));
			targetKelasIds = allKelas.map((k) => k.id);
		} else if (selectedKelasIds.length > 0) {
			const owned = await db
				.select({ id: tableKelas.id })
				.from(tableKelas)
				.where(and(eq(tableKelas.sekolahId, sekolahId), inArray(tableKelas.id, selectedKelasIds)));
			targetKelasIds = owned.map((k) => k.id);
		} else if (cookieKelasId && Number.isInteger(cookieKelasId)) {
			const owned = await db
				.select({ id: tableKelas.id })
				.from(tableKelas)
				.where(and(eq(tableKelas.sekolahId, sekolahId), eq(tableKelas.id, cookieKelasId)));
			targetKelasIds = owned.map((k) => k.id);
		}

		const authorizedKelasIds: number[] = [];
		for (const kId of targetKelasIds) {
			if (await canManageKelasMapel(locals.user, kId)) authorizedKelasIds.push(kId);
		}
		targetKelasIds = authorizedKelasIds;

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

		// Mapel agama (semua varian, termasuk versi Dapodik tanpa "Budi Pekerti") dibuat
		// otomatis oleh ensureAgamaMapelForClasses — larang tambah manual.
		if (/^pendidikan (agama|kepercayaan)/i.test(nama)) {
			return fail(400, {
				fail: 'Tidak dapat menambahkan mapel agama karena PAPB dan sub mapel sudah ada di tabel'
			});
		}

		let insertedCount = 0;
		for (const targetKelasId of targetKelasIds) {
			const existing = await db.query.tableMataPelajaran.findFirst({
				where: and(eq(tableMataPelajaran.kelasId, targetKelasId), eq(tableMataPelajaran.nama, nama))
			});

			if (existing) {
				continue;
			}

			const mirrorRows = await db
				.select()
				.from(tableDapodikPembelajaran)
				.where(eq(tableDapodikPembelajaran.kelasId, targetKelasId));
			const namaKunci = normMapelName(nama);
			const mirror =
				mirrorRows.find((m) => m.mataPelajaranId && m.nama === nama) ??
				mirrorRows.find((m) => m.mataPelajaranId && normMapelName(m.nama) === namaKunci);

			let indukRow: (typeof mirrorRows)[number] | null = null;
			const indukIdRaw = formMapel.induk_pembelajaran_id?.toString().trim() ?? '';
			if (!mirror && indukIdRaw) {
				indukRow = mirrorRows.find((m) => m.pembelajaranId === indukIdRaw) ?? null;
			}

			const dapodikMatpelId = mirror?.mataPelajaranId ?? (await resolveReferensiMapelId(nama));

			const [{ maxUrutan }] = await db
				.select({ maxUrutan: sql<number>`coalesce(max(${tableMataPelajaran.urutan}), 0)` })
				.from(tableMataPelajaran)
				.where(eq(tableMataPelajaran.kelasId, targetKelasId));

			await db.insert(tableMataPelajaran).values({
				nama,
				namaLokal: namaLokal || null,
				jenis,
				kelompokRapor,
				kkm,
				kelasId: targetKelasId,
				kode: kode || null,
				urutan: (maxUrutan ?? 0) + 1,
				...(mirror ? { dapodikPembelajaranId: mirror.pembelajaranId } : {}),
				...(!mirror && indukRow ? { dapodikIndukPembelajaranId: indukRow.pembelajaranId } : {}),
				...(dapodikMatpelId ? { dapodikMataPelajaranId: dapodikMatpelId } : {})
			});
			insertedCount++;
		}

		return {
			message: `Data mata pelajaran "${nama}" berhasil diterapkan ke ${insertedCount} kelas.`
		};
	}
};
