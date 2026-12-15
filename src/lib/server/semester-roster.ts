import db, { isD1Runtime } from '$lib/server/db';
import { invalidateAcademicCache, onAcademicCacheInvalidate } from '$lib/server/db/academic';
import { insertInChunks, queryInChunks, runInChunks } from '$lib/server/db/chunk';
import {
	tableKelas,
	tableMataPelajaran,
	tableMurid,
	tablePortalOrangtuaMurid,
	tableSemester,
	tableTahunAjaran
} from '$lib/server/db/schema';
import { and, asc, eq, inArray, ne } from 'drizzle-orm';

type DbExecutor = Pick<typeof db, 'select' | 'insert' | 'update' | 'delete' | 'query'>;

export type CopyRosterSummary = {
	insertedKelas: number;
	updatedKelas: number;
	insertedMurid: number;
	skippedMurid: number;
	totalSourceMurid: number;
	totalSourceKelas: number;
	insertedMapel: number;
};

const syncedSemesterKeys = new Set<string>();
const inFlightSyncs = new Map<string, Promise<void>>();

export function invalidateSemesterRosterCache(sekolahId?: number) {
	if (sekolahId != null) {
		const prefix = `${sekolahId}:`;
		for (const key of syncedSemesterKeys) {
			if (key.startsWith(prefix)) syncedSemesterKeys.delete(key);
		}
	} else {
		syncedSemesterKeys.clear();
	}
}

onAcademicCacheInvalidate((sekolahId) => {
	invalidateSemesterRosterCache(sekolahId);
});

function kelasColumnsPerRow(): number {
	return isD1Runtime() ? 10 : 3;
}

function muridColumnsPerRow(): number {
	return isD1Runtime() ? 26 : 3;
}

function mapelColumnsPerRow(): number {
	return isD1Runtime() ? 17 : 3;
}

/**
 * Batch-copy classes, active students (strictly excluding `keluar`/`lulus`/`pindah`),
 * parent portal links, and subject definitions (`mata_pelajaran`) from `sourceSemesterId`
 * into `targetSemesterId` without any per-class or per-student query loops.
 */
export async function copySemesterRoster(
	tx: DbExecutor,
	opts: {
		sekolahId: number;
		sourceSemesterId: number;
		targetSemesterId: number;
		targetTahunAjaranId: number;
		syncExistingKelasMetadata?: boolean;
		includeMurid?: boolean;
		includeMapel?: boolean;
	}
): Promise<CopyRosterSummary> {
	const timestamp = new Date().toISOString();
	const includeMurid = opts.includeMurid !== false;
	const includeMapel = opts.includeMapel !== false;

	const [sourceKelas, targetKelas] = await Promise.all([
		tx.query.tableKelas.findMany({
			where: and(
				eq(tableKelas.sekolahId, opts.sekolahId),
				eq(tableKelas.semesterId, opts.sourceSemesterId)
			),
			orderBy: asc(tableKelas.nama)
		}),
		tx.query.tableKelas.findMany({
			where: and(
				eq(tableKelas.sekolahId, opts.sekolahId),
				eq(tableKelas.semesterId, opts.targetSemesterId)
			)
		})
	]);

	if (!sourceKelas.length) {
		return {
			insertedKelas: 0,
			updatedKelas: 0,
			insertedMurid: 0,
			skippedMurid: 0,
			totalSourceMurid: 0,
			totalSourceKelas: 0,
			insertedMapel: 0
		};
	}

	const targetByName = new Map<string, (typeof targetKelas)[number]>();
	for (const k of targetKelas) {
		targetByName.set(k.nama.trim().toLowerCase(), k);
	}

	const sourceToTargetKelasId = new Map<number, number>();
	const missingKelasValues: Array<typeof tableKelas.$inferInsert> = [];
	const sourceByNormName = new Map<string, (typeof sourceKelas)[number]>();
	let updatedKelas = 0;

	const kelasUpdates: Array<{
		id: number;
		fase: string | null;
		jurusanId: number | null;
		waliKelasId: number | null;
	}> = [];

	for (const k of sourceKelas) {
		const norm = k.nama.trim().toLowerCase();
		sourceByNormName.set(norm, k);
		const existing = targetByName.get(norm);
		if (existing) {
			sourceToTargetKelasId.set(k.id, existing.id);
			if (opts.syncExistingKelasMetadata) {
				const needsUpdate =
					(existing.fase ?? '') !== (k.fase ?? '') ||
					(existing.jurusanId ?? null) !== (k.jurusanId ?? null) ||
					(existing.waliKelasId ?? null) !== (k.waliKelasId ?? null);
				if (needsUpdate) {
					kelasUpdates.push({
						id: existing.id,
						fase: k.fase,
						jurusanId: k.jurusanId,
						waliKelasId: k.waliKelasId
					});
				}
			}
		} else {
			missingKelasValues.push({
				nama: k.nama,
				fase: k.fase,
				jurusanId: k.jurusanId,
				waliKelasId: k.waliKelasId,
				raporKriteriaCukup: k.raporKriteriaCukup,
				raporKriteriaBaik: k.raporKriteriaBaik,
				sekolahId: opts.sekolahId,
				tahunAjaranId: opts.targetTahunAjaranId,
				semesterId: opts.targetSemesterId,
				updatedAt: timestamp
			});
		}
	}

	if (kelasUpdates.length > 0) {
		await Promise.all(
			kelasUpdates.map((u) =>
				tx
					.update(tableKelas)
					.set({
						fase: u.fase,
						jurusanId: u.jurusanId,
						waliKelasId: u.waliKelasId,
						updatedAt: timestamp
					})
					.where(eq(tableKelas.id, u.id))
			)
		);
		updatedKelas = kelasUpdates.length;
	}

	let insertedKelas = 0;
	if (missingKelasValues.length > 0) {
		const insertedRows: Array<{ id: number; nama: string }> = [];
		await insertInChunks(missingKelasValues, kelasColumnsPerRow(), async (part) => {
			const res = await tx
				.insert(tableKelas)
				.values(part)
				.onConflictDoNothing()
				.returning({ id: tableKelas.id, nama: tableKelas.nama });
			insertedRows.push(...res);
		});
		insertedKelas = insertedRows.length;
		for (const row of insertedRows) {
			const src = sourceByNormName.get(row.nama.trim().toLowerCase());
			if (src) sourceToTargetKelasId.set(src.id, row.id);
		}
		if (insertedRows.length < missingKelasValues.length) {
			const refreshed = await tx.query.tableKelas.findMany({
				where: and(
					eq(tableKelas.sekolahId, opts.sekolahId),
					eq(tableKelas.semesterId, opts.targetSemesterId)
				),
				columns: { id: true, nama: true }
			});
			for (const row of refreshed) {
				const src = sourceByNormName.get(row.nama.trim().toLowerCase());
				if (src && !sourceToTargetKelasId.has(src.id)) {
					sourceToTargetKelasId.set(src.id, row.id);
				}
			}
		}
	}

	const fallbackTargetKelasId = [...sourceToTargetKelasId.values()][0] ?? null;

	let insertedMurid = 0;
	let skippedMurid = 0;
	let totalSourceMurid = 0;

	if (includeMurid && fallbackTargetKelasId != null) {
		// Copy only active students; expelled/transferred/graduated students in source
		// stay excluded from other semesters. Also preserve any existing rows (e.g. 'keluar')
		// already present in targetSemesterId without overwriting them.
		const [sourceMurid, targetExistingMurid] = await Promise.all([
			tx.query.tableMurid.findMany({
				where: and(
					eq(tableMurid.sekolahId, opts.sekolahId),
					eq(tableMurid.semesterId, opts.sourceSemesterId),
					eq(tableMurid.status, 'aktif')
				)
			}),
			tx.query.tableMurid.findMany({
				where: and(
					eq(tableMurid.sekolahId, opts.sekolahId),
					eq(tableMurid.semesterId, opts.targetSemesterId)
				),
				columns: { nis: true }
			})
		]);

		totalSourceMurid = sourceMurid.length;
		const existingNisSet = new Set(targetExistingMurid.map((m) => m.nis));
		const sourceIdByNis = new Map<string, number>();
		const muridValues: Array<typeof tableMurid.$inferInsert> = [];

		for (const m of sourceMurid) {
			if (existingNisSet.has(m.nis)) {
				skippedMurid += 1;
				continue;
			}
			const mappedKelasId = sourceToTargetKelasId.get(m.kelasId) ?? fallbackTargetKelasId;
			if (!mappedKelasId) {
				skippedMurid += 1;
				continue;
			}
			existingNisSet.add(m.nis);
			sourceIdByNis.set(m.nis, m.id);
			muridValues.push({
				sekolahId: opts.sekolahId,
				kelasId: mappedKelasId,
				semesterId: opts.targetSemesterId,
				nama: m.nama,
				nis: m.nis,
				nisn: m.nisn,
				tempatLahir: m.tempatLahir,
				tanggalLahir: m.tanggalLahir,
				jenisKelamin: m.jenisKelamin,
				agama: m.agama,
				pendidikanSebelumnya: m.pendidikanSebelumnya,
				tanggalMasuk: m.tanggalMasuk,
				status: 'aktif',
				belumAdaKelas: m.belumAdaKelas,
				alamatId: m.alamatId,
				ibuId: m.ibuId,
				ayahId: m.ayahId,
				waliId: m.waliId,
				foto: m.foto,
				nik: m.nik,
				anakKe: m.anakKe,
				updatedAt: timestamp
			});
		}

		if (muridValues.length > 0) {
			const insertedMuridRows: Array<{ id: number; nis: string }> = [];
			await insertInChunks(muridValues, muridColumnsPerRow(), async (part) => {
				const res = await tx
					.insert(tableMurid)
					.values(part)
					.onConflictDoNothing()
					.returning({ id: tableMurid.id, nis: tableMurid.nis });
				insertedMuridRows.push(...res);
			});
			insertedMurid = insertedMuridRows.length;

			const sourceIdsToCopyLinks = insertedMuridRows
				.map((r) => sourceIdByNis.get(r.nis))
				.filter((id): id is number => id != null);
			if (sourceIdsToCopyLinks.length > 0) {
				const sourceLinks = await queryInChunks(sourceIdsToCopyLinks, (ids) =>
					tx
						.select({
							orangtuaId: tablePortalOrangtuaMurid.orangtuaId,
							muridId: tablePortalOrangtuaMurid.muridId,
							hubungan: tablePortalOrangtuaMurid.hubungan
						})
						.from(tablePortalOrangtuaMurid)
						.where(inArray(tablePortalOrangtuaMurid.muridId, ids))
				);
				if (sourceLinks.length > 0) {
					const targetIdBySourceId = new Map<number, number>();
					for (const ins of insertedMuridRows) {
						const srcId = sourceIdByNis.get(ins.nis);
						if (srcId) targetIdBySourceId.set(srcId, ins.id);
					}
					const linkValues: Array<typeof tablePortalOrangtuaMurid.$inferInsert> = [];
					for (const link of sourceLinks) {
						const newMuridId = targetIdBySourceId.get(link.muridId);
						if (!newMuridId) continue;
						linkValues.push({
							orangtuaId: link.orangtuaId,
							muridId: newMuridId,
							hubungan: link.hubungan
						});
					}
					if (linkValues.length > 0) {
						await insertInChunks(linkValues, 3, (part) =>
							tx.insert(tablePortalOrangtuaMurid).values(part).onConflictDoNothing()
						);
					}
				}
			}
		}
	}

	let insertedMapel = 0;
	if (includeMapel) {
		const sourceKelasIds = [...sourceToTargetKelasId.keys()];
		const targetKelasIds = [...new Set(sourceToTargetKelasId.values())];
		if (sourceKelasIds.length > 0 && targetKelasIds.length > 0) {
			const [sourceMapels, targetMapels] = await Promise.all([
				queryInChunks(sourceKelasIds, (ids) =>
					tx
						.select({
							kelasId: tableMataPelajaran.kelasId,
							nama: tableMataPelajaran.nama,
							namaLokal: tableMataPelajaran.namaLokal,
							kode: tableMataPelajaran.kode,
							kkm: tableMataPelajaran.kkm,
							jenis: tableMataPelajaran.jenis,
							kategori: tableMataPelajaran.kategori,
							pengampuId: tableMataPelajaran.pengampuId,
							urutan: tableMataPelajaran.urutan,
							kelompokRapor: tableMataPelajaran.kelompokRapor,
							bobotFormatif: tableMataPelajaran.bobotFormatif,
							bobotSumatif: tableMataPelajaran.bobotSumatif,
							bobotAs: tableMataPelajaran.bobotAs,
							bobotSumatifMerdeka: tableMataPelajaran.bobotSumatifMerdeka
						})
						.from(tableMataPelajaran)
						.where(inArray(tableMataPelajaran.kelasId, ids))
				),
				queryInChunks(targetKelasIds, (ids) =>
					tx
						.select({
							kelasId: tableMataPelajaran.kelasId,
							nama: tableMataPelajaran.nama
						})
						.from(tableMataPelajaran)
						.where(inArray(tableMataPelajaran.kelasId, ids))
				)
			]);

			const existingMapelKeys = new Set(
				targetMapels.map((m) => `${m.kelasId}:${m.nama.trim().toLowerCase()}`)
			);
			const mapelValues: Array<typeof tableMataPelajaran.$inferInsert> = [];

			for (const mp of sourceMapels) {
				const targetKelasId = sourceToTargetKelasId.get(mp.kelasId);
				if (!targetKelasId) continue;
				const key = `${targetKelasId}:${mp.nama.trim().toLowerCase()}`;
				if (existingMapelKeys.has(key)) continue;
				existingMapelKeys.add(key);
				mapelValues.push({
					kelasId: targetKelasId,
					nama: mp.nama,
					namaLokal: mp.namaLokal,
					kode: mp.kode,
					kkm: mp.kkm,
					jenis: mp.jenis,
					kategori: mp.kategori,
					pengampuId: mp.pengampuId,
					urutan: mp.urutan,
					kelompokRapor: mp.kelompokRapor,
					bobotFormatif: mp.bobotFormatif,
					bobotSumatif: mp.bobotSumatif,
					bobotAs: mp.bobotAs,
					bobotSumatifMerdeka: mp.bobotSumatifMerdeka,
					updatedAt: timestamp
				});
			}

			if (mapelValues.length > 0) {
				await insertInChunks(mapelValues, mapelColumnsPerRow(), (part) =>
					tx.insert(tableMataPelajaran).values(part).onConflictDoNothing()
				);
				insertedMapel = mapelValues.length;
			}
		}
	}

	return {
		insertedKelas,
		updatedKelas,
		insertedMurid,
		skippedMurid,
		totalSourceMurid,
		totalSourceKelas: sourceKelas.length,
		insertedMapel
	};
}

/**
 * Automatically populates an empty/uninitialized semester with matching classes,
 * active students (excluding `keluar`/`lulus`/`pindah`), and subject definitions
 * from the sibling populated semester in the same academic year. Steady-state
 * calls hit the in-memory cache with 0 DB queries.
 */
export async function ensureSemesterRosterSynced(
	sekolahId: number | null | undefined,
	targetSemesterId: number | null | undefined
): Promise<void> {
	if (!sekolahId || !targetSemesterId || targetSemesterId <= 0) return;

	const cacheKey = `${sekolahId}:${targetSemesterId}`;
	if (syncedSemesterKeys.has(cacheKey)) return;

	const pending = inFlightSyncs.get(cacheKey);
	if (pending) {
		await pending;
		return;
	}

	const run = (async () => {
		try {
			const [semesterList, muridCountRes, mapelCountRes] = await Promise.all([
				db
					.select({
						id: tableSemester.id,
						tahunAjaranId: tableSemester.tahunAjaranId,
						isAktif: tableSemester.isAktif
					})
					.from(tableSemester)
					.innerJoin(tableTahunAjaran, eq(tableSemester.tahunAjaranId, tableTahunAjaran.id))
					.where(eq(tableTahunAjaran.sekolahId, sekolahId)),
				db.$client.execute({
					sql: `SELECT semester_id, COUNT(*) AS total_cnt, SUM(CASE WHEN status = 'aktif' THEN 1 ELSE 0 END) AS active_cnt FROM murid WHERE sekolah_id = ? GROUP BY semester_id`,
					args: [sekolahId]
				}),
				db.$client.execute({
					sql: `SELECT k.semester_id AS semester_id, COUNT(mp.id) AS mapel_cnt FROM kelas k INNER JOIN mata_pelajaran mp ON mp.kelas_id = k.id WHERE k.sekolah_id = ? GROUP BY k.semester_id`,
					args: [sekolahId]
				})
			]);

			const targetSem = semesterList.find((s) => s.id === targetSemesterId);
			if (!targetSem) {
				syncedSemesterKeys.add(cacheKey);
				return;
			}

			const muridStats = new Map<number, { total: number; active: number }>();
			for (const row of muridCountRes.rows) {
				const r = row as unknown as {
					semester_id: number;
					total_cnt: number | bigint;
					active_cnt: number | bigint;
				};
				muridStats.set(Number(r.semester_id), {
					total: Number(r.total_cnt ?? 0),
					active: Number(r.active_cnt ?? 0)
				});
			}

			const mapelStats = new Map<number, number>();
			for (const row of mapelCountRes.rows) {
				const r = row as unknown as { semester_id: number; mapel_cnt: number | bigint };
				mapelStats.set(Number(r.semester_id), Number(r.mapel_cnt ?? 0));
			}

			const targetMuridTotal = muridStats.get(targetSemesterId)?.total ?? 0;
			const targetMapelTotal = mapelStats.get(targetSemesterId) ?? 0;
			const needMurid = targetMuridTotal === 0;
			const needMapel = targetMapelTotal === 0;

			if (!needMurid && !needMapel) {
				syncedSemesterKeys.add(cacheKey);
				return;
			}

			const scoreCandidate = (s: (typeof semesterList)[number], forMurid: boolean) => {
				if (s.id === targetSemesterId || s.tahunAjaranId !== targetSem.tahunAjaranId) return -1;
				const m = muridStats.get(s.id)?.active ?? 0;
				const mp = mapelStats.get(s.id) ?? 0;
				const primary = forMurid ? m : mp;
				if (primary <= 0) return -1;
				const sameYearBonus = s.tahunAjaranId === targetSem.tahunAjaranId ? 10_000_000 : 0;
				const activeBonus = s.isAktif ? 1_000_000 : 0;
				return sameYearBonus + activeBonus + m * 100 + mp;
			};

			const sortedCandidates = [...semesterList].sort((a, b) => {
				const sa = Math.max(
					needMurid ? scoreCandidate(a, true) : -1,
					needMapel ? scoreCandidate(a, false) : -1
				);
				const sb = Math.max(
					needMurid ? scoreCandidate(b, true) : -1,
					needMapel ? scoreCandidate(b, false) : -1
				);
				return sb - sa;
			});

			const bestSource = sortedCandidates.find(
				(s) =>
					(needMurid && scoreCandidate(s, true) >= 0) ||
					(needMapel && scoreCandidate(s, false) >= 0)
			);

			if (!bestSource) {
				syncedSemesterKeys.add(cacheKey);
				return;
			}

			const summary = await db.transaction((tx) =>
				copySemesterRoster(tx, {
					sekolahId,
					sourceSemesterId: bestSource.id,
					targetSemesterId,
					targetTahunAjaranId: targetSem.tahunAjaranId,
					includeMurid: needMurid,
					includeMapel: needMapel
				})
			);

			if (summary.insertedKelas > 0 || summary.insertedMurid > 0 || summary.insertedMapel > 0) {
				invalidateAcademicCache(sekolahId);
			}
			syncedSemesterKeys.add(cacheKey);
		} catch (err) {
			console.warn('[semester-roster] Auto-sync failed cleanly:', err);
		} finally {
			inFlightSyncs.delete(cacheKey);
		}
	})();

	inFlightSyncs.set(cacheKey, run);
	await run;
}

/**
 * Propagate newly inserted active students to any other already-populated sibling
 * semester in the same academic year (creating missing classes in batch and skipping existing NIS).
 */
export async function propagateNewStudentsToOtherSemesters(
	sekolahId: number,
	sourceSemesterId: number,
	insertedMuridIds: number[]
): Promise<void> {
	const uniqueIds = [...new Set(insertedMuridIds.filter((id) => Number.isInteger(id) && id > 0))];
	if (!uniqueIds.length) return;

	const sourceSem = await db.query.tableSemester.findFirst({
		where: eq(tableSemester.id, sourceSemesterId),
		columns: { tahunAjaranId: true }
	});
	if (!sourceSem?.tahunAjaranId) return;

	const [otherSemRes, sourceStudents] = await Promise.all([
		db.$client.execute({
			sql: `SELECT DISTINCT m.semester_id AS semester_id, s.tahun_ajaran_id AS tahun_ajaran_id FROM murid m INNER JOIN semester s ON s.id = m.semester_id WHERE m.sekolah_id = ? AND m.semester_id != ? AND s.tahun_ajaran_id = ?`,
			args: [sekolahId, sourceSemesterId, sourceSem.tahunAjaranId]
		}),
		queryInChunks(uniqueIds, (ids) =>
			db.query.tableMurid.findMany({
				where: and(
					eq(tableMurid.sekolahId, sekolahId),
					eq(tableMurid.semesterId, sourceSemesterId),
					eq(tableMurid.status, 'aktif'),
					inArray(tableMurid.id, ids)
				),
				with: { kelas: true }
			})
		)
	]);

	const otherSemesters = otherSemRes.rows.map((r) => {
		const row = r as unknown as { semester_id: number; tahun_ajaran_id: number };
		return {
			semesterId: Number(row.semester_id),
			tahunAjaranId: Number(row.tahun_ajaran_id)
		};
	});

	if (!otherSemesters.length || !sourceStudents.length) return;

	const otherSemIds = otherSemesters.map((s) => s.semesterId);
	const nises = [...new Set(sourceStudents.map((s) => s.nis))];
	const now = new Date().toISOString();

	const [existingClassesOther, existingMuridOther] = await Promise.all([
		queryInChunks(otherSemIds, (semIds) =>
			db.query.tableKelas.findMany({
				where: and(eq(tableKelas.sekolahId, sekolahId), inArray(tableKelas.semesterId, semIds)),
				columns: { id: true, semesterId: true, nama: true }
			})
		),
		queryInChunks(nises, (nisPart) =>
			db
				.select({ semesterId: tableMurid.semesterId, nis: tableMurid.nis })
				.from(tableMurid)
				.where(
					and(
						eq(tableMurid.sekolahId, sekolahId),
						inArray(tableMurid.semesterId, otherSemIds),
						inArray(tableMurid.nis, nisPart)
					)
				)
		)
	]);

	const kelasBySemName = new Map<string, number>();
	for (const k of existingClassesOther) {
		kelasBySemName.set(`${k.semesterId}:${k.nama.trim().toLowerCase()}`, k.id);
	}

	const uniqueSourceClasses = new Map<string, (typeof sourceStudents)[number]['kelas']>();
	for (const s of sourceStudents) {
		if (s.kelas) {
			uniqueSourceClasses.set(s.kelas.nama.trim().toLowerCase(), s.kelas);
		}
	}

	const missingKelasValues: Array<typeof tableKelas.$inferInsert> = [];
	for (const sem of otherSemesters) {
		for (const [normNama, srcKelas] of uniqueSourceClasses) {
			const key = `${sem.semesterId}:${normNama}`;
			if (!kelasBySemName.has(key)) {
				kelasBySemName.set(key, -1);
				missingKelasValues.push({
					sekolahId,
					tahunAjaranId: sem.tahunAjaranId,
					semesterId: sem.semesterId,
					nama: srcKelas.nama,
					fase: srcKelas.fase,
					jurusanId: srcKelas.jurusanId,
					waliKelasId: srcKelas.waliKelasId,
					updatedAt: now
				});
			}
		}
	}

	if (missingKelasValues.length > 0) {
		await insertInChunks(missingKelasValues, kelasColumnsPerRow(), async (part) => {
			const inserted = await db
				.insert(tableKelas)
				.values(part)
				.onConflictDoNothing()
				.returning({ id: tableKelas.id, semesterId: tableKelas.semesterId, nama: tableKelas.nama });
			for (const k of inserted) {
				kelasBySemName.set(`${k.semesterId}:${k.nama.trim().toLowerCase()}`, k.id);
			}
		});
	}

	const existingNisPairs = new Set(existingMuridOther.map((r) => `${r.semesterId}:${r.nis}`));
	const muridValues: Array<typeof tableMurid.$inferInsert> = [];

	for (const sem of otherSemesters) {
		for (const m of sourceStudents) {
			const pairKey = `${sem.semesterId}:${m.nis}`;
			if (existingNisPairs.has(pairKey)) continue;
			const normKelas = m.kelas?.nama?.trim().toLowerCase() ?? '';
			const targetKelasId = kelasBySemName.get(`${sem.semesterId}:${normKelas}`);
			if (!targetKelasId || targetKelasId <= 0) continue;

			existingNisPairs.add(pairKey);
			muridValues.push({
				sekolahId,
				kelasId: targetKelasId,
				semesterId: sem.semesterId,
				nama: m.nama,
				nis: m.nis,
				nisn: m.nisn,
				tempatLahir: m.tempatLahir,
				tanggalLahir: m.tanggalLahir,
				jenisKelamin: m.jenisKelamin,
				agama: m.agama,
				pendidikanSebelumnya: m.pendidikanSebelumnya,
				tanggalMasuk: m.tanggalMasuk,
				status: 'aktif',
				belumAdaKelas: m.belumAdaKelas,
				alamatId: m.alamatId,
				ibuId: m.ibuId,
				ayahId: m.ayahId,
				waliId: m.waliId,
				foto: m.foto,
				nik: m.nik,
				anakKe: m.anakKe,
				updatedAt: now
			});
		}
	}

	if (muridValues.length > 0) {
		await insertInChunks(muridValues, muridColumnsPerRow(), (part) =>
			db.insert(tableMurid).values(part).onConflictDoNothing()
		);
		invalidateAcademicCache(sekolahId);
	}
}

/**
 * Sync student personal bio fields across semesters in batch SQL UPDATEs
 * (preserving each semester's own `kelasId`, `semesterId`, `status`, and grades).
 * Bio fields match by `nis` or `nisn` so historical rows with different NIS still sync,
 * while an explicit NIS rename only updates rows sharing `oldNis`.
 */
export async function syncStudentProfileAcrossSemesters(
	sekolahId: number,
	oldNis: string,
	fields: {
		nama?: string;
		nis?: string;
		nisn?: string | null;
		tempatLahir?: string;
		tanggalLahir?: string;
		jenisKelamin?: 'L' | 'P';
		agama?: Murid['agama'];
		pendidikanSebelumnya?: string;
		tanggalMasuk?: string;
		nik?: string | null;
		anakKe?: number | null;
		foto?: string | null;
	},
	oldNisn?: string | null
): Promise<void> {
	const cleanOldNis = oldNis.trim();
	const cleanOldNisn = (oldNisn ?? '').trim();
	if (!cleanOldNis && !cleanOldNisn) return;

	const now = new Date().toISOString();
	const bioSet: Partial<typeof tableMurid.$inferInsert> = {
		updatedAt: now
	};
	if (fields.nama !== undefined) bioSet.nama = fields.nama;
	if (fields.nisn != null) bioSet.nisn = fields.nisn;
	if (fields.tempatLahir !== undefined) bioSet.tempatLahir = fields.tempatLahir;
	if (fields.tanggalLahir !== undefined) bioSet.tanggalLahir = fields.tanggalLahir;
	if (fields.jenisKelamin !== undefined) bioSet.jenisKelamin = fields.jenisKelamin;
	if (fields.agama !== undefined) bioSet.agama = fields.agama;
	if (fields.pendidikanSebelumnya !== undefined) {
		bioSet.pendidikanSebelumnya = fields.pendidikanSebelumnya;
	}
	if (fields.tanggalMasuk !== undefined) bioSet.tanggalMasuk = fields.tanggalMasuk;
	if (fields.nik !== undefined) bioSet.nik = fields.nik;
	if (fields.anakKe !== undefined) bioSet.anakKe = fields.anakKe;
	if (fields.foto !== undefined) bioSet.foto = fields.foto;

	// Use both identifiers together when available. Matching either one alone
	// can update a different student's profile when NIS/NISN values collide.
	const identityCond =
		cleanOldNis && cleanOldNisn
			? and(eq(tableMurid.nis, cleanOldNis), eq(tableMurid.nisn, cleanOldNisn))
			: cleanOldNis
				? eq(tableMurid.nis, cleanOldNis)
				: eq(tableMurid.nisn, cleanOldNisn);
	const matchingRows = await db
		.select({ id: tableMurid.id })
		.from(tableMurid)
		.where(and(eq(tableMurid.sekolahId, sekolahId), identityCond));
	const matchingIds = matchingRows.map((row) => row.id);

	if (Object.keys(bioSet).length > 1 && matchingIds.length) {
		try {
			await db
				.update(tableMurid)
				.set(bioSet)
				.where(and(eq(tableMurid.sekolahId, sekolahId), inArray(tableMurid.id, matchingIds)));
		} catch (err) {
			console.warn('[semester-roster] Cross-semester bio sync warning:', err);
		}
	}

	if (cleanOldNis && fields.nis !== undefined && fields.nis !== cleanOldNis && matchingIds.length) {
		try {
			await db
				.update(tableMurid)
				.set({ nis: fields.nis, updatedAt: now })
				.where(and(eq(tableMurid.sekolahId, sekolahId), inArray(tableMurid.id, matchingIds)));
		} catch (err) {
			// Ignore cross-semester unique NIS conflict during NIS rename.
			console.warn('[semester-roster] Cross-semester NIS rename sync warning:', err);
		}
	}
}

/**
 * When a student is expelled (`keluar_sekolah`) during `ganjil`, also mark their
 * matching active record in sibling `genap` (same academic year) as `keluar`
 * in 1 batch query without altering completed past semesters.
 */
export async function propagateExpulsionToSiblingGenap(
	sekolahId: number,
	sourceSemesterId: number,
	nises: string[],
	info: { tanggalKeluar: string; alasanKeluar: string }
): Promise<void> {
	const uniqueNis = [...new Set(nises.filter(Boolean))];
	if (!uniqueNis.length) return;

	const sourceSem = await db.query.tableSemester.findFirst({
		where: eq(tableSemester.id, sourceSemesterId),
		columns: { id: true, tahunAjaranId: true, tipe: true }
	});
	if (!sourceSem || sourceSem.tipe !== 'ganjil') return;

	const siblingGenap = await db.query.tableSemester.findFirst({
		where: and(
			eq(tableSemester.tahunAjaranId, sourceSem.tahunAjaranId),
			eq(tableSemester.tipe, 'genap'),
			ne(tableSemester.id, sourceSemesterId)
		),
		columns: { id: true }
	});
	if (!siblingGenap) return;

	const now = new Date().toISOString();
	await runInChunks(uniqueNis, (nisPart) =>
		db
			.update(tableMurid)
			.set({
				status: 'keluar',
				tanggalKeluar: info.tanggalKeluar,
				alasanKeluar: info.alasanKeluar,
				updatedAt: now
			})
			.where(
				and(
					eq(tableMurid.sekolahId, sekolahId),
					eq(tableMurid.semesterId, siblingGenap.id),
					eq(tableMurid.status, 'aktif'),
					inArray(tableMurid.nis, nisPart)
				)
			)
	);
	invalidateAcademicCache(sekolahId);
}

/**
 * Propagate newly added subjects (`mata_pelajaran`) to any other already-populated
 * sibling semester in the same academic year matching by class name, in batch queries (0 N+1).
 */
export async function propagateMapelToOtherSemesters(
	sekolahId: number,
	sourceKelasIds: number[],
	specs: Array<{
		nama: string;
		namaLokal?: string | null;
		kode?: string | null;
		kkm: number;
		jenis: MataPelajaran['jenis'];
		kategori?: 'intrakurikuler' | 'kokurikuler';
		pengampuId?: number | null;
		urutan?: number | null;
		kelompokRapor?: string | null;
	}>
): Promise<void> {
	const uniqueSourceKelasIds = [
		...new Set(sourceKelasIds.filter((id) => Number.isInteger(id) && id > 0))
	];
	if (!uniqueSourceKelasIds.length || !specs.length) return;

	const sourceKelasRows = await queryInChunks(uniqueSourceKelasIds, (ids) =>
		db.query.tableKelas.findMany({
			where: and(eq(tableKelas.sekolahId, sekolahId), inArray(tableKelas.id, ids))
		})
	);
	if (!sourceKelasRows.length) return;

	const sourceSemIdSet = new Set(sourceKelasRows.map((k) => k.semesterId));
	const sourceTaIdSet = new Set(sourceKelasRows.map((k) => k.tahunAjaranId));
	const populatedRes = await db.$client.execute({
		sql: `SELECT DISTINCT sem_id, s.tahun_ajaran_id AS ta_id
			  FROM (
				SELECT semester_id AS sem_id FROM murid WHERE sekolah_id = ?
				UNION
				SELECT k.semester_id AS sem_id FROM mata_pelajaran mp INNER JOIN kelas k ON k.id = mp.kelas_id WHERE k.sekolah_id = ?
			  ) pop
			  INNER JOIN semester s ON s.id = pop.sem_id`,
		args: [sekolahId, sekolahId]
	});

	const otherSemesters = populatedRes.rows
		.map((r) => {
			const row = r as unknown as { sem_id: number; ta_id: number };
			return { semesterId: Number(row.sem_id), tahunAjaranId: Number(row.ta_id) };
		})
		.filter((s) => !sourceSemIdSet.has(s.semesterId) && sourceTaIdSet.has(s.tahunAjaranId));

	if (!otherSemesters.length) return;

	const otherSemIds = otherSemesters.map((s) => s.semesterId);
	const existingClassesOther = await queryInChunks(otherSemIds, (semIds) =>
		db.query.tableKelas.findMany({
			where: and(eq(tableKelas.sekolahId, sekolahId), inArray(tableKelas.semesterId, semIds)),
			columns: { id: true, semesterId: true, nama: true }
		})
	);

	const kelasBySemName = new Map<string, number>();
	for (const k of existingClassesOther) {
		kelasBySemName.set(`${k.semesterId}:${k.nama.trim().toLowerCase()}`, k.id);
	}

	const now = new Date().toISOString();
	const missingKelas: Array<typeof tableKelas.$inferInsert> = [];
	const targetKelasIds: number[] = [];

	for (const sem of otherSemesters) {
		for (const srcK of sourceKelasRows) {
			if (sem.tahunAjaranId !== srcK.tahunAjaranId) continue;
			const key = `${sem.semesterId}:${srcK.nama.trim().toLowerCase()}`;
			const existingId = kelasBySemName.get(key);
			if (existingId && existingId > 0) {
				targetKelasIds.push(existingId);
			} else if (!kelasBySemName.has(key)) {
				kelasBySemName.set(key, -1);
				missingKelas.push({
					sekolahId,
					tahunAjaranId: sem.tahunAjaranId,
					semesterId: sem.semesterId,
					nama: srcK.nama,
					fase: srcK.fase,
					jurusanId: srcK.jurusanId,
					waliKelasId: srcK.waliKelasId,
					updatedAt: now
				});
			}
		}
	}

	if (missingKelas.length > 0) {
		await insertInChunks(missingKelas, kelasColumnsPerRow(), async (part) => {
			const inserted = await db
				.insert(tableKelas)
				.values(part)
				.onConflictDoNothing()
				.returning({ id: tableKelas.id, semesterId: tableKelas.semesterId, nama: tableKelas.nama });
			for (const k of inserted) {
				kelasBySemName.set(`${k.semesterId}:${k.nama.trim().toLowerCase()}`, k.id);
				targetKelasIds.push(k.id);
			}
		});
	}

	const uniqueTargetKelasIds = [...new Set(targetKelasIds.filter((id) => id > 0))];
	if (!uniqueTargetKelasIds.length) return;

	const existingMapelsOther = await queryInChunks(uniqueTargetKelasIds, (ids) =>
		db
			.select({ kelasId: tableMataPelajaran.kelasId, nama: tableMataPelajaran.nama })
			.from(tableMataPelajaran)
			.where(inArray(tableMataPelajaran.kelasId, ids))
	);
	const existingKeys = new Set(
		existingMapelsOther.map((m) => `${m.kelasId}:${m.nama.trim().toLowerCase()}`)
	);

	const toInsert: Array<typeof tableMataPelajaran.$inferInsert> = [];
	for (const kId of uniqueTargetKelasIds) {
		for (const sp of specs) {
			const key = `${kId}:${sp.nama.trim().toLowerCase()}`;
			if (existingKeys.has(key)) continue;
			existingKeys.add(key);
			toInsert.push({
				kelasId: kId,
				nama: sp.nama,
				namaLokal: sp.namaLokal ?? null,
				kode: sp.kode ?? null,
				kkm: sp.kkm,
				jenis: sp.jenis,
				kategori: sp.kategori ?? 'intrakurikuler',
				pengampuId: sp.pengampuId ?? null,
				urutan: sp.urutan ?? null,
				kelompokRapor: sp.kelompokRapor ?? null,
				createdAt: now,
				updatedAt: now
			});
		}
	}

	if (toInsert.length > 0) {
		await insertInChunks(toInsert, mapelColumnsPerRow(), (part) =>
			db.insert(tableMataPelajaran).values(part).onConflictDoNothing()
		);
		invalidateAcademicCache(sekolahId);
	}
}
