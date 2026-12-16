import db from '$lib/server/db';
import { insertInChunks, queryInChunks, runInChunks } from '$lib/server/db/chunk';
import {
	tableAsesmenFormatif,
	tableAsesmenSumatifTujuan,
	tableAuthUserKelas,
	tableJurnalMengajar,
	tableJurusan,
	tableKelas,
	tableMataPelajaran,
	tableTujuanPembelajaran
} from '$lib/server/db/schema';
import { DEFAULT_SMK_JURUSAN_MAP, ensureJurusanSchema } from '$lib/server/db/ensure-jurusan';
import { normMapelName } from '$lib/server/dapodik';
import { kelasKontenSet } from '$lib/server/kelas-akses';
import { getAksesMapelUser } from '$lib/server/mapel-access';
import { ensurePksMapelForClasses } from '$lib/server/mapel-pks';
import { planTpSync, tpEntryKey } from '$lib/server/tp-sync-plan';
import { pksMapelNames } from '$lib/statics';
import { compareNamaKelas, normalizeKodeJurusan, parseKelasKelompok } from '$lib/tingkat';
import { and, asc, count, eq, inArray, ne } from 'drizzle-orm';
import { isAdminUser } from '../../routes/pengguna/permissions';

export type MapelKelasDiampu = {
	mapelId: number;
	kelasId: number;
	kelasNama: string;
	tpCount: number;
	tingkatLabel: string;
	jurusanKode: string | null;
	jurusanNama: string | null;
};

const PKS_NAME_SET = new Set<string>(pksMapelNames);

/**
 * Mencari seluruh kelas lain pada semester yang sama yang diampu guru (atau
 * seluruh kelas di sekolah untuk admin/kepala sekolah) dengan mata pelajaran sama.
 */
export async function getKelasDiampuLainForMapel(
	mapelId: number,
	user:
		| {
				id?: number;
				type?: string;
				pegawaiId?: number | null;
				mataPelajaranId?: number | null;
				kelasId?: number | null;
				permissions?: string[] | null;
		  }
		| null
		| undefined,
	sekolahId?: number | null
): Promise<MapelKelasDiampu[]> {
	const current = await db.query.tableMataPelajaran.findFirst({
		where: eq(tableMataPelajaran.id, mapelId),
		columns: { id: true, nama: true, kelasId: true, kategori: true },
		with: { kelas: { columns: { id: true, sekolahId: true, semesterId: true } } }
	});
	if (!current || !current.nama || !current.kelas) return [];

	const effectiveSekolahId = sekolahId ?? current.kelas.sekolahId;
	const semesterId = current.kelas.semesterId;
	const targetNorm = normMapelName(current.nama);
	if (!targetNorm) return [];

	const adminMode = isAdminUser(user ?? undefined);
	let allowedKelasIds: Set<number> | null = null;

	if (!adminMode) {
		if (!user?.id) return [];
		allowedKelasIds = await kelasKontenSet(user, effectiveSekolahId, semesterId);
		if (user.kelasId) allowedKelasIds.add(user.kelasId);
		const canUseExplicitKelas =
			user.type === 'user' ||
			(Array.isArray(user.permissions) && user.permissions.includes('kelas_pindah'));
		if (canUseExplicitKelas) {
			const explicitRows = await db.query.tableAuthUserKelas.findMany({
				columns: { kelasId: true },
				where: eq(tableAuthUserKelas.authUserId, user.id)
			});
			for (const r of explicitRows) allowedKelasIds.add(r.kelasId);
		}
	}

	// Pastikan varian PKS sudah tersedia di kelas sasaran sebelum mencocokkan nama.
	if (PKS_NAME_SET.has(current.nama)) {
		const semesterKelasRows = await db.query.tableKelas.findMany({
			columns: { id: true },
			where: and(
				eq(tableKelas.sekolahId, effectiveSekolahId),
				eq(tableKelas.semesterId, semesterId),
				ne(tableKelas.id, current.kelasId)
			)
		});
		const candidateKelasIds = semesterKelasRows
			.map((k) => k.id)
			.filter((id) => (allowedKelasIds ? allowedKelasIds.has(id) : true));
		if (candidateKelasIds.length > 0) {
			await ensurePksMapelForClasses(candidateKelasIds);
		}
	}

	await ensureJurusanSchema();

	const otherMapels = await db
		.select({
			id: tableMataPelajaran.id,
			nama: tableMataPelajaran.nama,
			kelasId: tableMataPelajaran.kelasId,
			pengampuId: tableMataPelajaran.pengampuId,
			kelasNama: tableKelas.nama,
			jurusanKode: tableJurusan.kode,
			jurusanNama: tableJurusan.nama
		})
		.from(tableMataPelajaran)
		.innerJoin(tableKelas, eq(tableMataPelajaran.kelasId, tableKelas.id))
		.leftJoin(tableJurusan, eq(tableKelas.jurusanId, tableJurusan.id))
		.where(
			and(
				ne(tableMataPelajaran.id, current.id),
				ne(tableMataPelajaran.kelasId, current.kelasId),
				eq(tableMataPelajaran.kategori, 'intrakurikuler'),
				eq(tableKelas.sekolahId, effectiveSekolahId),
				eq(tableKelas.semesterId, semesterId)
			)
		);

	const sameNameMapels = otherMapels.filter((m) => normMapelName(m.nama) === targetNorm);
	if (!sameNameMapels.length) return [];

	let allowedMapels = sameNameMapels;
	if (!adminMode && user?.id) {
		const akses = await getAksesMapelUser({
			id: user.id,
			pegawaiId: user.pegawaiId,
			mataPelajaranId: user.mataPelajaranId
		});
		allowedMapels = sameNameMapels.filter(
			(m) =>
				akses.ids.has(m.id) ||
				(m.pengampuId != null && user.pegawaiId != null && m.pengampuId === user.pegawaiId) ||
				(akses.names.has(targetNorm) && Boolean(allowedKelasIds?.has(m.kelasId)))
		);
	}

	if (!allowedMapels.length) return [];

	// Satu baris mapel per kelas tujuan agar tidak terjadi duplikasi saat sinkronisasi.
	const byKelasId = new Map<number, (typeof allowedMapels)[number]>();
	for (const m of allowedMapels) {
		const prev = byKelasId.get(m.kelasId);
		if (!prev) {
			byKelasId.set(m.kelasId, m);
			continue;
		}
		const prevOwned = user?.pegawaiId != null && prev.pengampuId === user.pegawaiId;
		const nextOwned = user?.pegawaiId != null && m.pengampuId === user.pegawaiId;
		if ((!prevOwned && nextOwned) || (prevOwned === nextOwned && m.id < prev.id)) {
			byKelasId.set(m.kelasId, m);
		}
	}
	const dedupedMapels = [...byKelasId.values()];

	const mapelIds = dedupedMapels.map((m) => m.id);
	const tpCounts = await queryInChunks(mapelIds, (part) =>
		db
			.select({
				mapelId: tableTujuanPembelajaran.mataPelajaranId,
				total: count()
			})
			.from(tableTujuanPembelajaran)
			.where(
				and(
					inArray(tableTujuanPembelajaran.mataPelajaranId, part),
					eq(tableTujuanPembelajaran.jenisAsesmen, 'formatif')
				)
			)
			.groupBy(tableTujuanPembelajaran.mataPelajaranId)
	);

	const tpCountMap = new Map<number, number>();
	for (const row of tpCounts) {
		tpCountMap.set(row.mapelId, Number(row.total));
	}

	return dedupedMapels
		.map((m) => {
			const parsed = parseKelasKelompok(m.kelasNama);
			const rawKode = m.jurusanKode ?? parsed.jurusan;
			const jurusanKode = rawKode ? normalizeKodeJurusan(rawKode) : null;
			const jurusanNama =
				m.jurusanNama ?? (jurusanKode ? (DEFAULT_SMK_JURUSAN_MAP[jurusanKode] ?? null) : null);
			return {
				mapelId: m.id,
				kelasId: m.kelasId,
				kelasNama: m.kelasNama,
				tpCount: tpCountMap.get(m.id) ?? 0,
				tingkatLabel: parsed.tingkatLabel,
				jurusanKode,
				jurusanNama
			};
		})
		.sort((a, b) => compareNamaKelas(a.kelasNama, b.kelasNama));
}

/**
 * Menyalin/mensinkronkan seluruh Tujuan Pembelajaran dari satu mapel sumber
 * ke satu atau beberapa mapel tujuan secara batch (aman terhadap batas 100
 * parameter Cloudflare D1 dan menjaga FK penilaian siswa).
 */
export async function syncTujuanPembelajaran({
	sourceMapelId,
	targetMapelIds,
	mode = 'replace'
}: {
	sourceMapelId: number;
	targetMapelIds: number[];
	mode?: 'replace' | 'merge';
}): Promise<{
	success: boolean;
	syncedKelasCount: number;
	tpCount: number;
	message: string;
}> {
	const uniqueTargetIds = [
		...new Set(
			targetMapelIds.filter((id) => Number.isInteger(id) && id > 0 && id !== sourceMapelId)
		)
	];
	if (!uniqueTargetIds.length) {
		return {
			success: false,
			syncedKelasCount: 0,
			tpCount: 0,
			message: 'Pilih minimal satu kelas tujuan.'
		};
	}

	const sourceTPs = await db.query.tableTujuanPembelajaran.findMany({
		where: and(
			eq(tableTujuanPembelajaran.mataPelajaranId, sourceMapelId),
			eq(tableTujuanPembelajaran.jenisAsesmen, 'formatif')
		),
		orderBy: [asc(tableTujuanPembelajaran.createdAt), asc(tableTujuanPembelajaran.id)]
	});

	if (!sourceTPs.length) {
		return {
			success: false,
			syncedKelasCount: 0,
			tpCount: 0,
			message: 'Tidak ada tujuan pembelajaran di kelas sumber untuk disinkronkan.'
		};
	}

	const existingAll = await queryInChunks(uniqueTargetIds, (part) =>
		db.query.tableTujuanPembelajaran.findMany({
			where: and(
				inArray(tableTujuanPembelajaran.mataPelajaranId, part),
				eq(tableTujuanPembelajaran.jenisAsesmen, 'formatif')
			),
			orderBy: [asc(tableTujuanPembelajaran.createdAt), asc(tableTujuanPembelajaran.id)]
		})
	);

	const existingByMapel = new Map<number, typeof existingAll>();
	for (const row of existingAll) {
		const list = existingByMapel.get(row.mataPelajaranId) ?? [];
		list.push(row);
		existingByMapel.set(row.mataPelajaranId, list);
	}

	const usedTpIds = new Set<number>();
	const allExistingIds = existingAll.map((r) => r.id);
	if (allExistingIds.length > 0) {
		const [fmtList, sumList, jrnList] = await Promise.all([
			queryInChunks(allExistingIds, (part) =>
				db
					.select({ id: tableAsesmenFormatif.tujuanPembelajaranId })
					.from(tableAsesmenFormatif)
					.where(inArray(tableAsesmenFormatif.tujuanPembelajaranId, part))
			),
			queryInChunks(allExistingIds, (part) =>
				db
					.select({ id: tableAsesmenSumatifTujuan.tujuanPembelajaranId })
					.from(tableAsesmenSumatifTujuan)
					.where(inArray(tableAsesmenSumatifTujuan.tujuanPembelajaranId, part))
			),
			queryInChunks(allExistingIds, (part) =>
				db
					.select({ id: tableJurnalMengajar.tujuanPembelajaranId })
					.from(tableJurnalMengajar)
					.where(inArray(tableJurnalMengajar.tujuanPembelajaranId, part))
			)
		]);
		for (const r of fmtList) if (r.id) usedTpIds.add(r.id);
		for (const r of sumList) if (r.id) usedTpIds.add(r.id);
		for (const r of jrnList) if (r.id) usedTpIds.add(r.id);
	}

	const allToUpdate: Array<{
		id: number;
		values: {
			lingkupMateri: string;
			deskripsi: string;
			deskripsiDiRapor: boolean;
			bobot: number;
			bobotTp: number;
			teknikPenilaianId: number | null;
			jenisAsesmen: 'formatif' | 'sumatif' | 'as';
			createdAt: string;
		};
	}> = [];
	const allToInsert: Array<{
		mataPelajaranId: number;
		lingkupMateri: string;
		deskripsi: string;
		deskripsiDiRapor: boolean;
		bobot: number;
		bobotTp: number;
		teknikPenilaianId: number | null;
		jenisAsesmen: 'formatif' | 'sumatif' | 'as';
		createdAt: string;
	}> = [];
	const allToDeleteIds: number[] = [];
	const baseEpochMs = Date.now();

	for (const targetId of uniqueTargetIds) {
		const plan = planTpSync({
			sourceTPs,
			existingTargetTPs: existingByMapel.get(targetId) ?? [],
			usedTpIds,
			mode,
			baseEpochMs
		});
		allToUpdate.push(...plan.toUpdate);
		for (const ins of plan.toInsert) {
			allToInsert.push({ mataPelajaranId: targetId, ...ins });
		}
		allToDeleteIds.push(...plan.toDeleteIds);
	}

	await db.transaction(async (tx) => {
		if (allToDeleteIds.length > 0) {
			await runInChunks(allToDeleteIds, (part) =>
				tx
					.update(tableJurnalMengajar)
					.set({ tujuanPembelajaranId: null })
					.where(inArray(tableJurnalMengajar.tujuanPembelajaranId, part))
			);
			await runInChunks(allToDeleteIds, (part) =>
				tx.delete(tableTujuanPembelajaran).where(inArray(tableTujuanPembelajaran.id, part))
			);
		}

		for (const item of allToUpdate) {
			await tx
				.update(tableTujuanPembelajaran)
				.set(item.values)
				.where(eq(tableTujuanPembelajaran.id, item.id));
		}

		if (allToInsert.length > 0) {
			await insertInChunks(allToInsert, 9, (part) =>
				tx.insert(tableTujuanPembelajaran).values(part)
			);
		}
	});

	return {
		success: true,
		syncedKelasCount: uniqueTargetIds.length,
		tpCount: sourceTPs.length,
		message: `Berhasil mensinkronkan ${sourceTPs.length} Tujuan Pembelajaran ke ${uniqueTargetIds.length} kelas tujuan.`
	};
}

/**
 * Menghapus butir TP dengan pasangan (lingkupMateri, deskripsi) yang sama pada
 * kelas-kelas tujuan saat pengguna memilih hapus lintas kelas.
 */
export async function deleteMatchingTpAcrossTargets({
	deletedRows,
	targetMapelIds
}: {
	deletedRows: Array<{ lingkupMateri: string; deskripsi: string }>;
	targetMapelIds: number[];
}): Promise<number[]> {
	const uniqueTargetIds = [
		...new Set(targetMapelIds.filter((id) => Number.isInteger(id) && id > 0))
	];
	if (!deletedRows.length || !uniqueTargetIds.length) return [];

	const keySet = new Set(deletedRows.map((r) => tpEntryKey(r.lingkupMateri, r.deskripsi)));
	const existingAll = await queryInChunks(uniqueTargetIds, (part) =>
		db.query.tableTujuanPembelajaran.findMany({
			columns: { id: true, mataPelajaranId: true, lingkupMateri: true, deskripsi: true },
			where: and(
				inArray(tableTujuanPembelajaran.mataPelajaranId, part),
				eq(tableTujuanPembelajaran.jenisAsesmen, 'formatif')
			)
		})
	);

	const matched = existingAll.filter((r) => keySet.has(tpEntryKey(r.lingkupMateri, r.deskripsi)));
	if (!matched.length) return [];

	const idsToDelete = matched.map((r) => r.id);
	await db.transaction(async (tx) => {
		await runInChunks(idsToDelete, (part) =>
			tx
				.update(tableJurnalMengajar)
				.set({ tujuanPembelajaranId: null })
				.where(inArray(tableJurnalMengajar.tujuanPembelajaranId, part))
		);
		await runInChunks(idsToDelete, (part) =>
			tx.delete(tableTujuanPembelajaran).where(inArray(tableTujuanPembelajaran.id, part))
		);
	});

	return [...new Set(matched.map((r) => r.mataPelajaranId))];
}
