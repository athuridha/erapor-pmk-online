import { invalidateAcademicCache } from '$lib/server/db/academic';
import { invalidatePegawaiMasterCache } from '$lib/server/cache';
import db from '$lib/server/db';
import {
	tableAlamat,
	tableEkstrakurikuler,
	tableEkstrakurikulerTujuan,
	tableKelas,
	tableKokurikuler,
	tableMataPelajaran,
	tableMurid,
	tablePegawai,
	tableSekolah,
	tableTasks,
	tableTahunAjaran,
	tableTujuanPembelajaran,
	tableAuthUser,
	tableAsesmenFormatif,
	tableAsesmenSumatif,
	tableAsesmenSumatifTujuan,
	tableAsesmenEkstrakurikuler,
	tableAsesmenKokurikuler,
	tableWaliMurid
} from '$lib/server/db/schema';
import { fail } from '@sveltejs/kit';
import { desc, eq, inArray, sql } from 'drizzle-orm';
import type { Actions, PageServerLoad } from './$types';
import { queryInChunks, runInChunks } from '$lib/server/db/chunk';
import { authority } from '../../pengguna/utils.server';
import { isFullAdmin } from '../../pengguna/permissions';
import { deleteMuridFiles } from '$lib/server/murid-files';

// ponytail: short in-process cache for the two full-table COUNTs so repeated visits
// don't re-scan the entire kelas/murid tables. Relies on TTL expiry only.
const COUNTS_TTL_MS = 15_000;
let countsCache: {
	kelas: Map<number, number>;
	murid: Map<number, number>;
	expiresAt: number;
} | null = null;

function resetCountsCache(force = false) {
	if (force || !countsCache || countsCache.expiresAt <= Date.now()) {
		countsCache = null;
	}
}

export const load: PageServerLoad = async ({ locals, depends }) => {
	depends('app:sekolah');
	authority('informasi_umum_sekolah');

	const fullAdmin = isFullAdmin(locals.user);
	const scopedSekolahId = fullAdmin ? null : (locals.user?.sekolahId ?? locals.sekolah?.id ?? null);

	resetCountsCache();
	let kelasCountMap = new Map<number, number>();
	let muridCountMap = new Map<number, number>();
	if (!fullAdmin) {
		if (scopedSekolahId) {
			const [kelasCounts, muridCounts] = await Promise.all([
				db
					.select({ sekolahId: tableKelas.sekolahId, total: sql<number>`count(*)` })
					.from(tableKelas)
					.where(eq(tableKelas.sekolahId, scopedSekolahId))
					.groupBy(tableKelas.sekolahId),
				db
					.select({ sekolahId: tableMurid.sekolahId, total: sql<number>`count(*)` })
					.from(tableMurid)
					.where(eq(tableMurid.sekolahId, scopedSekolahId))
					.groupBy(tableMurid.sekolahId)
			]);
			kelasCountMap = new Map(kelasCounts.map((r) => [r.sekolahId, r.total ?? 0]));
			muridCountMap = new Map(muridCounts.map((r) => [r.sekolahId, r.total ?? 0]));
		}
	} else if (!countsCache) {
		const [kelasCounts, muridCounts] = await Promise.all([
			db
				.select({ sekolahId: tableKelas.sekolahId, total: sql<number>`count(*)` })
				.from(tableKelas)
				.groupBy(tableKelas.sekolahId),
			db
				.select({ sekolahId: tableMurid.sekolahId, total: sql<number>`count(*)` })
				.from(tableMurid)
				.groupBy(tableMurid.sekolahId)
		]);
		kelasCountMap = new Map(kelasCounts.map((r) => [r.sekolahId, r.total ?? 0]));
		muridCountMap = new Map(muridCounts.map((r) => [r.sekolahId, r.total ?? 0]));
		countsCache = {
			kelas: kelasCountMap,
			murid: muridCountMap,
			expiresAt: Date.now() + COUNTS_TTL_MS
		};
	} else {
		kelasCountMap = countsCache.kelas;
		muridCountMap = countsCache.murid;
	}

	const sekolahRows =
		!fullAdmin && !scopedSekolahId
			? []
			: await db.query.tableSekolah.findMany({
					where: !fullAdmin && scopedSekolahId ? eq(tableSekolah.id, scopedSekolahId) : undefined,
					columns: { logo: false },
					with: {
						alamat: true,
						kepalaSekolah: true,
						tahunAjaran: { with: { semester: true } }
					},
					orderBy: [desc(tableSekolah.id)]
				});

	const sekolahList = sekolahRows.map(({ tahunAjaran, ...rest }) => {
		const activeTahunAjaran = tahunAjaran.find((item) => item.isAktif) ?? null;
		const activeSemester = activeTahunAjaran?.semester.find((item) => item.isAktif) ?? null;

		return {
			...rest,
			tahunAjaranAktif: activeTahunAjaran
				? {
						id: activeTahunAjaran.id,
						nama: activeTahunAjaran.nama
					}
				: null,
			semesterAktif: activeSemester
				? {
						id: activeSemester.id,
						nama: activeSemester.nama,
						tipe: activeSemester.tipe,
						tanggalBagiRaport: activeSemester.tanggalBagiRaport
					}
				: null,
			jumlahRombel: kelasCountMap.get(rest.id) ?? 0,
			jumlahMurid: muridCountMap.get(rest.id) ?? 0
		};
	});

	return {
		sekolahList,
		sekolah: locals.sekolah,
		meta: { title: 'Identitas Sekolah', logoUrl: '/sekolah/logo' }
	};
};

export const actions: Actions = {
	async delete({ request, locals }) {
		authority('informasi_umum_sekolah');
		if (!isFullAdmin(locals.user)) {
			return fail(403, { fail: 'Hanya Admin global yang dapat menghapus sekolah.' });
		}
		const formData = await request.formData();
		const sekolahIdRaw = formData.get('sekolahId');
		const sekolahId = Number(sekolahIdRaw);

		if (!Number.isInteger(sekolahId) || sekolahId <= 0) {
			return fail(400, { fail: 'Sekolah tidak valid.' });
		}

		const sekolah = await db.query.tableSekolah.findFirst({
			where: eq(tableSekolah.id, sekolahId),
			columns: { id: true, alamatId: true, kepalaSekolahId: true }
		});

		if (!sekolah) {
			return fail(404, { fail: 'Sekolah tidak ditemukan.' });
		}

		const forceDelete = formData.get('forceDelete') === 'true';

		const [{ totalRombel }] = await db
			.select({ totalRombel: sql<number>`count(*)` })
			.from(tableKelas)
			.where(eq(tableKelas.sekolahId, sekolahId));

		const [{ totalMurid }] = await db
			.select({ totalMurid: sql<number>`count(*)` })
			.from(tableMurid)
			.where(eq(tableMurid.sekolahId, sekolahId));

		const rombelMasihAda = (totalRombel ?? 0) > 0;
		const muridMasihAda = (totalMurid ?? 0) > 0;

		if (!forceDelete && (rombelMasihAda || muridMasihAda)) {
			const message = `Sekolah masih memiliki ${totalRombel ?? 0} rombel dan ${
				totalMurid ?? 0
			} murid. Centang opsi "Hapus semua data sekolah beserta isinya" untuk menghapus permanen.`;
			return fail(400, { fail: message });
		}
		if (forceDelete && muridMasihAda) {
			const studentsToDelete = await db.query.tableMurid.findMany({
				columns: { id: true, foto: true },
				where: eq(tableMurid.sekolahId, sekolahId)
			});
			try {
				await deleteMuridFiles(studentsToDelete);
			} catch (cause) {
				console.error('[sekolah] gagal menghapus berkas fisik murid', cause);
				return fail(502, {
					fail: 'Berkas murid belum dapat dihapus. Data sekolah tetap disimpan.'
				});
			}
		}

		try {
			await db.transaction(async (tx) => {
				const kelasRows = await tx
					.select({ id: tableKelas.id, waliKelasId: tableKelas.waliKelasId })
					.from(tableKelas)
					.where(eq(tableKelas.sekolahId, sekolahId));
				const kelasIds = kelasRows.map((row) => row.id);
				const waliPegawaiIds = new Set<number>();
				for (const row of kelasRows) {
					if (row.waliKelasId) {
						waliPegawaiIds.add(row.waliKelasId);
					}
				}

				const muridRows = await tx
					.select({
						alamatId: tableMurid.alamatId,
						ibuId: tableMurid.ibuId,
						ayahId: tableMurid.ayahId,
						waliId: tableMurid.waliId
					})
					.from(tableMurid)
					.where(eq(tableMurid.sekolahId, sekolahId));

				const alamatIds = new Set<number>();
				if (sekolah.alamatId) {
					alamatIds.add(sekolah.alamatId);
				}

				const waliMuridIds = new Set<number>();
				for (const row of muridRows) {
					if (row.alamatId) {
						alamatIds.add(row.alamatId);
					}
					if (row.ibuId) {
						waliMuridIds.add(row.ibuId);
					}
					if (row.ayahId) {
						waliMuridIds.add(row.ayahId);
					}
					if (row.waliId) {
						waliMuridIds.add(row.waliId);
					}
				}

				const pegawaiIds = new Set<number>();
				if (sekolah.kepalaSekolahId) {
					pegawaiIds.add(sekolah.kepalaSekolahId);
				}
				for (const id of waliPegawaiIds) {
					pegawaiIds.add(id);
				}

				// remove auth_user rows tied to this sekolah early to avoid FK blocks
				await tx.delete(tableAuthUser).where(eq(tableAuthUser.sekolahId, sekolahId));

				if (kelasIds.length) {
					const mapelRows = await queryInChunks(kelasIds, (ids) =>
						tx
							.select({ id: tableMataPelajaran.id })
							.from(tableMataPelajaran)
							.where(inArray(tableMataPelajaran.kelasId, ids))
					);
					const mapelIds = mapelRows.map((row) => row.id);

					// remove auth_user rows that reference mata pelajaran or kelas (they may not have sekolahId)
					if (mapelIds.length) {
						await runInChunks(mapelIds, (ids) =>
							tx.delete(tableAuthUser).where(inArray(tableAuthUser.mataPelajaranId, ids))
						);
					}
					await runInChunks(kelasIds, (ids) =>
						tx.delete(tableAuthUser).where(inArray(tableAuthUser.kelasId, ids))
					);

					if (mapelIds.length) {
						await runInChunks(mapelIds, (ids) =>
							tx
								.delete(tableTujuanPembelajaran)
								.where(inArray(tableTujuanPembelajaran.mataPelajaranId, ids))
						);
						await runInChunks(mapelIds, (ids) =>
							tx.delete(tableMataPelajaran).where(inArray(tableMataPelajaran.id, ids))
						);
					}

					const ekstrakRows = await queryInChunks(kelasIds, (ids) =>
						tx
							.select({ id: tableEkstrakurikuler.id })
							.from(tableEkstrakurikuler)
							.where(inArray(tableEkstrakurikuler.kelasId, ids))
					);
					const ekstrakIds = ekstrakRows.map((row) => row.id);

					if (ekstrakIds.length) {
						await runInChunks(ekstrakIds, (ids) =>
							tx
								.delete(tableEkstrakurikulerTujuan)
								.where(inArray(tableEkstrakurikulerTujuan.ekstrakurikulerId, ids))
						);
						await runInChunks(ekstrakIds, (ids) =>
							tx.delete(tableEkstrakurikuler).where(inArray(tableEkstrakurikuler.id, ids))
						);
					}

					const kokurikulerRows = await queryInChunks(kelasIds, (ids) =>
						tx
							.select({ id: tableKokurikuler.id })
							.from(tableKokurikuler)
							.where(inArray(tableKokurikuler.kelasId, ids))
					);
					const kokurikulerIds = kokurikulerRows.map((row) => row.id);

					if (kokurikulerIds.length) {
						await runInChunks(kokurikulerIds, (ids) =>
							tx.delete(tableKokurikuler).where(inArray(tableKokurikuler.id, ids))
						);
					}

					// delete asesmen related to mata pelajaran
					if (mapelIds.length) {
						await runInChunks(mapelIds, (ids) =>
							tx
								.delete(tableAsesmenFormatif)
								.where(inArray(tableAsesmenFormatif.mataPelajaranId, ids))
						);
						await runInChunks(mapelIds, (ids) =>
							tx
								.delete(tableAsesmenSumatifTujuan)
								.where(inArray(tableAsesmenSumatifTujuan.mataPelajaranId, ids))
						);
						await runInChunks(mapelIds, (ids) =>
							tx
								.delete(tableAsesmenSumatif)
								.where(inArray(tableAsesmenSumatif.mataPelajaranId, ids))
						);
					}

					// delete asesmen ekstrakurikuler / tujuan ekstrakurikuler if ekstrak exists
					if (ekstrakIds.length) {
						await runInChunks(ekstrakIds, (ids) =>
							tx
								.delete(tableAsesmenEkstrakurikuler)
								.where(inArray(tableAsesmenEkstrakurikuler.ekstrakurikulerId, ids))
						);
					}

					// delete asesmen kokurikuler for kokurikulerIds
					if (kokurikulerIds.length) {
						await runInChunks(kokurikulerIds, (ids) =>
							tx
								.delete(tableAsesmenKokurikuler)
								.where(inArray(tableAsesmenKokurikuler.kokurikulerId, ids))
						);
					}
				}

				// remove remaining direct sekolah scoped rows
				await tx.delete(tableTasks).where(eq(tableTasks.sekolahId, sekolahId));
				await tx.delete(tableMurid).where(eq(tableMurid.sekolahId, sekolahId));
				await tx.delete(tableKelas).where(eq(tableKelas.sekolahId, sekolahId));
				await tx.delete(tableTahunAjaran).where(eq(tableTahunAjaran.sekolahId, sekolahId));

				await tx.delete(tableSekolah).where(eq(tableSekolah.id, sekolahId));

				const waliIdsArray = Array.from(waliMuridIds);
				if (waliIdsArray.length) {
					const stillReferencedParents = new Set<number>();
					const ibuRefs = await queryInChunks(waliIdsArray, (ids) =>
						tx
							.selectDistinct({ id: tableMurid.ibuId })
							.from(tableMurid)
							.where(inArray(tableMurid.ibuId, ids))
					);
					for (const row of ibuRefs) {
						if (row.id) stillReferencedParents.add(row.id);
					}
					const ayahRefs = await queryInChunks(waliIdsArray, (ids) =>
						tx
							.selectDistinct({ id: tableMurid.ayahId })
							.from(tableMurid)
							.where(inArray(tableMurid.ayahId, ids))
					);
					for (const row of ayahRefs) {
						if (row.id) stillReferencedParents.add(row.id);
					}
					const waliRefs = await queryInChunks(waliIdsArray, (ids) =>
						tx
							.selectDistinct({ id: tableMurid.waliId })
							.from(tableMurid)
							.where(inArray(tableMurid.waliId, ids))
					);
					for (const row of waliRefs) {
						if (row.id) stillReferencedParents.add(row.id);
					}
					const parentIdsToDelete = waliIdsArray.filter((id) => !stillReferencedParents.has(id));
					if (parentIdsToDelete.length) {
						await runInChunks(parentIdsToDelete, (ids) =>
							tx.delete(tableWaliMurid).where(inArray(tableWaliMurid.id, ids))
						);
					}
				}

				const pegawaiIdsArray = Array.from(pegawaiIds);
				if (pegawaiIdsArray.length) {
					const pegawaiStillUsed = new Set<number>();
					const kepalaRefs = await queryInChunks(pegawaiIdsArray, (ids) =>
						tx
							.selectDistinct({ id: tableSekolah.kepalaSekolahId })
							.from(tableSekolah)
							.where(inArray(tableSekolah.kepalaSekolahId, ids))
					);
					for (const row of kepalaRefs) {
						if (row.id) pegawaiStillUsed.add(row.id);
					}
					const waliRefs = await queryInChunks(pegawaiIdsArray, (ids) =>
						tx
							.selectDistinct({ id: tableKelas.waliKelasId })
							.from(tableKelas)
							.where(inArray(tableKelas.waliKelasId, ids))
					);
					for (const row of waliRefs) {
						if (row.id) pegawaiStillUsed.add(row.id);
					}

					// also consider auth_user.pegawaiId references (users created without sekolahId may reference pegawai)
					const authPegawaiRefs = await queryInChunks(pegawaiIdsArray, (ids) =>
						tx
							.selectDistinct({ id: tableAuthUser.pegawaiId })
							.from(tableAuthUser)
							.where(inArray(tableAuthUser.pegawaiId, ids))
					);
					for (const row of authPegawaiRefs) {
						if (row.id) pegawaiStillUsed.add(row.id);
					}
					const pegawaiToDelete = pegawaiIdsArray.filter((id) => !pegawaiStillUsed.has(id));
					if (pegawaiToDelete.length) {
						// delete any auth_user rows referencing these pegawai (they may not have sekolahId set)
						await runInChunks(pegawaiToDelete, (ids) =>
							tx.delete(tableAuthUser).where(inArray(tableAuthUser.pegawaiId, ids))
						);
						await runInChunks(pegawaiToDelete, (ids) =>
							tx.delete(tablePegawai).where(inArray(tablePegawai.id, ids))
						);
					}
				}

				const alamatIdsArray = Array.from(alamatIds);
				if (alamatIdsArray.length) {
					const alamatStillDigunakan = new Set<number>();
					const sekolahAlamatRefs = await queryInChunks(alamatIdsArray, (ids) =>
						tx
							.selectDistinct({ alamatId: tableSekolah.alamatId })
							.from(tableSekolah)
							.where(inArray(tableSekolah.alamatId, ids))
					);
					for (const row of sekolahAlamatRefs) {
						if (row.alamatId) alamatStillDigunakan.add(row.alamatId);
					}
					const muridAlamatRefs = await queryInChunks(alamatIdsArray, (ids) =>
						tx
							.selectDistinct({ alamatId: tableMurid.alamatId })
							.from(tableMurid)
							.where(inArray(tableMurid.alamatId, ids))
					);
					for (const row of muridAlamatRefs) {
						if (row.alamatId) alamatStillDigunakan.add(row.alamatId);
					}
					const alamatToDelete = alamatIdsArray.filter((id) => !alamatStillDigunakan.has(id));
					if (alamatToDelete.length) {
						await runInChunks(alamatToDelete, (ids) =>
							tx.delete(tableAlamat).where(inArray(tableAlamat.id, ids))
						);
					}
				}
			});
		} catch (error) {
			console.error('Gagal menghapus sekolah', error);
			return fail(400, {
				fail: 'Gagal menghapus sekolah. Pastikan tidak ada data terkait yang masih tersisa.'
			});
		} finally {
			invalidateAcademicCache(sekolahId);
			invalidatePegawaiMasterCache();
		}

		return {
			message: forceDelete
				? 'Sekolah beserta seluruh data terkait berhasil dihapus.'
				: 'Sekolah berhasil dihapus.'
		};
	}
};
