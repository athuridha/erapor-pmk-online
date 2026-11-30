import db from '$lib/server/db';
import {
	tableAbsensi,
	tableJadwalPelajaran,
	tableKehadiranMurid,
	tableKelas,
	tableKetidakhadiranHarian,
	tableKetidakhadiranRapor,
	tableMataPelajaran,
	tablePresensiSettings,
	tableSemester,
	tableTahunAjaran
} from '$lib/server/db/schema';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { chunk, queryInChunks } from '$lib/server/db/chunk';
import { buildRangeLiburDates, buildRangeRedDays } from './libur';
import { getUniqueSubjectKodes } from './first-mapel';
import { waktuToLocalDate } from './utils';
import { isWaliKelasAccount, isWaliOfKelas } from '../kelas-akses';
import { isAdminUser, isAuthorizedUser } from '../../../routes/pengguna/permissions';

export type AttendanceSummary = {
	sakit: number;
	izin: number;
	alfa: number;
	hadir: number;
	overridden: boolean;
	hasRecord: boolean;
};

export type ManualAttendanceInput = {
	muridId: number;
	semesterId: number;
	sakit: number | null;
	izin: number | null;
	alfa: number | null;
};

/**
 * Resolves whether `user` is permitted to view/edit manual rapor attendance
 * (single row, bulk save, reset, template download, and Excel import).
 * Admin/kepala sekolah always have access; legacy `wali_kelas` and modern
 * guru-merangkap-wali (`user` with `waliKelasId`) require `administrasi_absen`
 * and ownership of `kelasId` when specified.
 */
export async function canUserManageManualAbsen(
	user: NonNullable<App.Locals['user']> | null | undefined,
	_sekolahId: number,
	kelasId?: number | null
): Promise<boolean> {
	if (!user) return false;
	if (isAdminUser(user)) return true;
	if (!isAuthorizedUser(['administrasi_absen'], user)) return false;

	if (user.type === 'wali_kelas') {
		if (kelasId == null) return true;
		if (user.pegawaiId) return isWaliOfKelas(user, kelasId);
		return user.kelasId == null || Number(user.kelasId) === kelasId;
	}

	if (user.type === 'user') {
		if (kelasId != null) return isWaliOfKelas(user, kelasId);
		return isWaliKelasAccount(user);
	}

	return false;
}

/**
 * Resolves the target `semesterId` for a class so read and write operations
 * always agree on the exact same semester key (falling back to the school's
 * active semester only when `kelas.semesterId` is absent).
 */
export async function resolveKelasAttendanceContext(sekolahId: number, kelasId: number) {
	const kelas = await db.query.tableKelas.findFirst({
		columns: {
			id: true,
			nama: true,
			fase: true,
			semesterId: true,
			tahunAjaranId: true
		},
		where: and(eq(tableKelas.id, kelasId), eq(tableKelas.sekolahId, sekolahId))
	});
	if (!kelas) return null;

	let tahunAjaranId: number | null = kelas.tahunAjaranId ?? null;
	if (!tahunAjaranId) {
		const activeTa = await db.query.tableTahunAjaran.findFirst({
			columns: { id: true },
			where: and(eq(tableTahunAjaran.sekolahId, sekolahId), eq(tableTahunAjaran.isAktif, true))
		});
		tahunAjaranId = activeTa?.id ?? null;
	}

	let semesterId: number | null = kelas.semesterId ?? null;
	if (!semesterId && tahunAjaranId) {
		const activeSem = await db.query.tableSemester.findFirst({
			columns: { id: true },
			where: and(eq(tableSemester.tahunAjaranId, tahunAjaranId), eq(tableSemester.isAktif, true))
		});
		semesterId = activeSem?.id ?? null;
	}

	return {
		kelas,
		tahunAjaranId,
		semesterId
	};
}

/**
 * Computes daily attendance counts (Hadir, Sakit, Izin, Alfa) across a date
 * range for a list of students in a class, honoring `wali_kelas_saja` and
 * `tiap_mapel` (first subject per day) rules identically to Rapor mode.
 */
export async function calculateDailyRaporTotals(params: {
	sekolahId: number;
	kelasId: number;
	muridIds: number[];
	presensiSettings: typeof tablePresensiSettings.$inferSelect | null;
	tanggalMulaiRapor: string;
	tanggalAkhirRapor: string;
}): Promise<{
	totalHariBelajar: number;
	totalsByMurid: Map<number, { hadir: number; sakit: number; izin: number; alfa: number }>;
}> {
	const { sekolahId, kelasId, muridIds, presensiSettings, tanggalMulaiRapor, tanggalAkhirRapor } =
		params;

	const totalsByMurid = new Map<
		number,
		{ hadir: number; sakit: number; izin: number; alfa: number }
	>();
	for (const id of muridIds) {
		totalsByMurid.set(id, { hadir: 0, sakit: 0, izin: 0, alfa: 0 });
	}
	if (muridIds.length === 0) {
		return { totalHariBelajar: 0, totalsByMurid };
	}

	const hariSekolah = presensiSettings?.hariSekolah ?? 6;
	const hariSekolahCustom = presensiSettings?.hariSekolahCustom ?? null;
	const rangeLiburDates = presensiSettings
		? buildRangeLiburDates(presensiSettings, tanggalMulaiRapor, tanggalAkhirRapor)
		: new Set<string>();
	const { allDates, redDaySet } = buildRangeRedDays(
		hariSekolah,
		hariSekolahCustom,
		tanggalMulaiRapor,
		tanggalAkhirRapor,
		rangeLiburDates
	);
	const totalHariBelajar = allDates.filter((tgl) => !redDaySet.has(tgl)).length;

	const jenisPresensi = presensiSettings?.jenisPresensi ?? 'wali_kelas_saja';
	const tipePresensi = presensiSettings?.tipePresensi ?? '';
	const isWaliKelasMasukPulang =
		jenisPresensi === 'wali_kelas_saja' && tipePresensi === 'masuk_pulang';
	const isTiapMapel = jenisPresensi === 'tiap_mapel';

	const rangeStartISO = new Date(tanggalMulaiRapor + 'T00:00:00').toISOString();
	const rangeEndISO = new Date(tanggalAkhirRapor + 'T23:59:59.999').toISOString();

	const dateSubjectKodesMap = new Map<string, string[]>();
	const kodeToMpMap = new Map<string, number>();

	if (isTiapMapel) {
		const dayNames = ['minggu', 'senin', 'selasa', 'rabu', 'kamis', 'jumat', 'sabtu'];
		const hariJadwalCache = new Map<string, string[]>();

		for (const tgl of allDates) {
			if (redDaySet.has(tgl)) continue;
			const hariNama = dayNames[new Date(tgl + 'T00:00:00').getDay()];
			let uniqueKode = hariJadwalCache.get(hariNama);
			if (!uniqueKode) {
				const jadwal = await db.query.tableJadwalPelajaran.findMany({
					columns: { kodeKegiatan: true, jamKe: true },
					where: and(
						eq(tableJadwalPelajaran.sekolahId, sekolahId),
						eq(tableJadwalPelajaran.kelasId, kelasId),
						eq(tableJadwalPelajaran.hari, hariNama)
					),
					orderBy: [asc(tableJadwalPelajaran.jamKe)]
				});
				uniqueKode = getUniqueSubjectKodes(jadwal);
				hariJadwalCache.set(hariNama, uniqueKode);
			}
			dateSubjectKodesMap.set(tgl, uniqueKode);
		}

		const allKodes = [...new Set(Array.from(dateSubjectKodesMap.values()).flat())];
		if (allKodes.length > 0) {
			const matchingMp = await db.query.tableMataPelajaran.findMany({
				columns: { id: true, kode: true },
				where: and(
					eq(tableMataPelajaran.kelasId, kelasId),
					inArray(tableMataPelajaran.kode, allKodes)
				)
			});
			for (const mp of matchingMp) {
				if (mp.kode) kodeToMpMap.set(mp.kode, mp.id);
			}
		}
	}

	const mpIds = [...kodeToMpMap.values()];

	let allKetidakhadiran: Array<{
		muridId: number;
		tanggal: string;
		keterangan: string | null;
		keteranganPulang: string | null;
		mataPelajaranId: number | null;
	}>;
	let allAbsensi: Array<{ muridId: number; waktu: string; mataPelajaranId?: number | null }>;
	let allNullKetidakhadiran: Array<{
		muridId: number;
		tanggal: string;
		keterangan: string | null;
		keteranganPulang: string | null;
	}> = [];
	let allNullAbsensi: Array<{ muridId: number; waktu: string }> = [];

	if (isTiapMapel) {
		const [kh, abs, nullKh, nullAbs] = await Promise.all([
			mpIds.length > 0
				? queryInChunks(muridIds, (ids) =>
						db.query.tableKetidakhadiranHarian.findMany({
							columns: {
								muridId: true,
								tanggal: true,
								keterangan: true,
								keteranganPulang: true,
								mataPelajaranId: true
							},
							where: and(
								inArray(tableKetidakhadiranHarian.muridId, ids),
								sql`${tableKetidakhadiranHarian.tanggal} >= ${tanggalMulaiRapor}`,
								sql`${tableKetidakhadiranHarian.tanggal} <= ${tanggalAkhirRapor}`,
								inArray(tableKetidakhadiranHarian.mataPelajaranId, mpIds)
							)
						})
					)
				: Promise.resolve([]),
			mpIds.length > 0
				? queryInChunks(muridIds, (ids) =>
						db.query.tableAbsensi.findMany({
							columns: { muridId: true, waktu: true, mataPelajaranId: true },
							where: and(
								inArray(tableAbsensi.muridId, ids),
								sql`${tableAbsensi.waktu} >= ${rangeStartISO}`,
								sql`${tableAbsensi.waktu} <= ${rangeEndISO}`,
								inArray(tableAbsensi.mataPelajaranId, mpIds)
							)
						})
					)
				: Promise.resolve([]),
			queryInChunks(muridIds, (ids) =>
				db.query.tableKetidakhadiranHarian.findMany({
					columns: { muridId: true, tanggal: true, keterangan: true, keteranganPulang: true },
					where: and(
						inArray(tableKetidakhadiranHarian.muridId, ids),
						sql`${tableKetidakhadiranHarian.tanggal} >= ${tanggalMulaiRapor}`,
						sql`${tableKetidakhadiranHarian.tanggal} <= ${tanggalAkhirRapor}`,
						sql`${tableKetidakhadiranHarian.mataPelajaranId} IS NULL`
					)
				})
			),
			queryInChunks(muridIds, (ids) =>
				db.query.tableAbsensi.findMany({
					columns: { muridId: true, waktu: true },
					where: and(
						inArray(tableAbsensi.muridId, ids),
						sql`${tableAbsensi.waktu} >= ${rangeStartISO}`,
						sql`${tableAbsensi.waktu} <= ${rangeEndISO}`,
						sql`${tableAbsensi.mataPelajaranId} IS NULL`
					)
				})
			)
		]);
		allKetidakhadiran = kh;
		allAbsensi = abs;
		allNullKetidakhadiran = nullKh;
		allNullAbsensi = nullAbs;
	} else {
		const [kh, abs] = await Promise.all([
			queryInChunks(muridIds, (ids) =>
				db.query.tableKetidakhadiranHarian.findMany({
					columns: {
						muridId: true,
						tanggal: true,
						keterangan: true,
						keteranganPulang: true,
						mataPelajaranId: true
					},
					where: and(
						inArray(tableKetidakhadiranHarian.muridId, ids),
						sql`${tableKetidakhadiranHarian.tanggal} >= ${tanggalMulaiRapor}`,
						sql`${tableKetidakhadiranHarian.tanggal} <= ${tanggalAkhirRapor}`,
						sql`${tableKetidakhadiranHarian.mataPelajaranId} IS NULL`
					)
				})
			),
			queryInChunks(muridIds, (ids) =>
				db.query.tableAbsensi.findMany({
					columns: { muridId: true, waktu: true, mataPelajaranId: true },
					where: and(
						inArray(tableAbsensi.muridId, ids),
						sql`${tableAbsensi.waktu} >= ${rangeStartISO}`,
						sql`${tableAbsensi.waktu} <= ${rangeEndISO}`,
						sql`${tableAbsensi.mataPelajaranId} IS NULL`
					)
				})
			)
		]);
		allKetidakhadiran = kh;
		allAbsensi = abs;
	}

	const khMap = new Map<string, string | null>();
	const nullKhMap = new Map<string, string | null>();
	for (const kh of allKetidakhadiran) {
		if (isTiapMapel) {
			khMap.set(`${kh.muridId}:${kh.tanggal}:${kh.mataPelajaranId}`, kh.keterangan);
		} else {
			khMap.set(`${kh.muridId}:${kh.tanggal}`, kh.keterangan);
		}
	}
	for (const kh of allNullKetidakhadiran) {
		nullKhMap.set(`${kh.muridId}:${kh.tanggal}`, kh.keterangan);
	}

	const absensiSet = new Set<string>();
	const absensiPerMapel = new Map<string, number>();
	const nullAbsensiSet = new Set<string>();
	for (const a of allAbsensi) {
		if (isTiapMapel) {
			const key = `${a.muridId}:${waktuToLocalDate(a.waktu)}:${a.mataPelajaranId}`;
			absensiPerMapel.set(key, (absensiPerMapel.get(key) ?? 0) + 1);
		} else {
			absensiSet.add(`${a.muridId}:${waktuToLocalDate(a.waktu)}`);
		}
	}
	for (const a of allNullAbsensi) {
		nullAbsensiSet.add(`${a.muridId}:${waktuToLocalDate(a.waktu)}`);
	}

	for (const muridId of muridIds) {
		let hadir = 0;
		let sakit = 0;
		let izin = 0;
		let alfa = 0;

		if (isTiapMapel) {
			for (const tgl of allDates) {
				if (redDaySet.has(tgl)) continue;
				const subjectKodes = dateSubjectKodesMap.get(tgl) ?? [];
				let mpId: number | null = null;
				for (const kode of subjectKodes) {
					const found = kodeToMpMap.get(kode);
					if (found != null) {
						mpId = found;
						break;
					}
				}

				const nullKey = `${muridId}:${tgl}`;
				let keterangan: string | null | undefined;
				if (mpId != null) {
					keterangan = khMap.get(`${muridId}:${tgl}:${mpId}`);
					if (keterangan === undefined && nullKhMap.has(nullKey)) {
						keterangan = nullKhMap.get(nullKey);
					}
				} else {
					keterangan = nullKhMap.get(nullKey);
				}

				if (keterangan !== undefined) {
					if (keterangan === null) hadir++;
					else if (keterangan === 'sakit') sakit++;
					else if (keterangan === 'izin') izin++;
					else alfa++;
				} else {
					const hasAbsensi =
						mpId != null
							? absensiPerMapel.has(`${muridId}:${tgl}:${mpId}`) || nullAbsensiSet.has(nullKey)
							: nullAbsensiSet.has(nullKey);
					if (hasAbsensi) hadir++;
				}
			}
		} else {
			// Handles both wali_kelas_saja masuk_saja and legacy masuk_pulang.
			void isWaliKelasMasukPulang;
			for (const tgl of allDates) {
				if (redDaySet.has(tgl)) continue;
				const keterangan = khMap.get(`${muridId}:${tgl}`);
				if (keterangan !== undefined) {
					if (keterangan === null) hadir++;
					else if (keterangan === 'sakit') sakit++;
					else if (keterangan === 'izin') izin++;
					else alfa++;
				} else if (absensiSet.has(`${muridId}:${tgl}`)) {
					hadir++;
				}
			}
		}

		totalsByMurid.set(muridId, { hadir, sakit, izin, alfa });
	}

	return { totalHariBelajar, totalsByMurid };
}

/**
 * Batch-upserts manual/imported rapor attendance overrides into
 * `ketidakhadiran_rapor` using chunks safe for Cloudflare D1's 100-parameter
 * limit.
 */
export async function upsertManualKetidakhadiranBatch(entries: ManualAttendanceInput[]) {
	if (entries.length === 0) return;
	const now = new Date().toISOString();
	// 6 bound params per row -> 12 rows = 72 bound params (well below D1's 100-param cap).
	for (const part of chunk(entries, 12)) {
		await db
			.insert(tableKetidakhadiranRapor)
			.values(
				part.map((e) => ({
					muridId: e.muridId,
					semesterId: e.semesterId,
					sakit: e.sakit,
					izin: e.izin,
					alfa: e.alfa,
					updatedAt: now
				}))
			)
			.onConflictDoUpdate({
				target: [tableKetidakhadiranRapor.muridId, tableKetidakhadiranRapor.semesterId],
				set: {
					sakit: sql`excluded.sakit`,
					izin: sql`excluded.izin`,
					alfa: sql`excluded.alfa`,
					updatedAt: sql`excluded.updated_at`
				}
			});
	}
}

/**
 * Resolves effective `{ sakit, izin, alfa, hasRecord }` for arbitrary students
 * across readers (`legger`, `statistik-kelas`, `/master-data/kelas/[id]`,
 * dashboard progress). Priority per student:
 * 1) `ketidakhadiran_rapor` manual/import override (matching semester, or sole override)
 * 2) Daily totals if supplied via `dailyTotalsByMurid` or aggregated `ketidakhadiran_harian`
 * 3) Legacy `kehadiran_murid` table
 */
export async function loadKetidakhadiranSummaryForMurids(
	murids: Array<{ id: number; semesterId: number | null }>,
	options?: {
		dailyTotalsByMurid?: Map<number, { hadir: number; sakit: number; izin: number; alfa: number }>;
	}
): Promise<Map<number, { sakit: number; izin: number; alfa: number; hasRecord: boolean }>> {
	const result = new Map<
		number,
		{ sakit: number; izin: number; alfa: number; hasRecord: boolean }
	>();
	if (murids.length === 0) return result;

	const muridIds = [...new Set(murids.map((m) => m.id))];

	const [overrideRows, legacyRows, harianAbsenceRows] = await Promise.all([
		queryInChunks(muridIds, (ids) =>
			db.query.tableKetidakhadiranRapor.findMany({
				columns: { muridId: true, semesterId: true, sakit: true, izin: true, alfa: true },
				where: inArray(tableKetidakhadiranRapor.muridId, ids)
			})
		),
		queryInChunks(muridIds, (ids) =>
			db.query.tableKehadiranMurid.findMany({
				columns: { muridId: true, sakit: true, izin: true, alfa: true },
				where: inArray(tableKehadiranMurid.muridId, ids)
			})
		),
		options?.dailyTotalsByMurid
			? Promise.resolve([])
			: queryInChunks(muridIds, (ids) =>
					db.query.tableKetidakhadiranHarian.findMany({
						columns: { muridId: true, tanggal: true, keterangan: true },
						where: inArray(tableKetidakhadiranHarian.muridId, ids)
					})
				)
	]);

	const overrideByPair = new Map<string, (typeof overrideRows)[number]>();
	const overrideByMuridFallback = new Map<number, (typeof overrideRows)[number]>();
	for (const row of overrideRows) {
		overrideByPair.set(`${row.muridId}:${row.semesterId}`, row);
		if (!overrideByMuridFallback.has(row.muridId)) {
			overrideByMuridFallback.set(row.muridId, row);
		}
	}

	const legacyByMurid = new Map(legacyRows.map((r) => [r.muridId, r]));

	const harianFallbackByMurid = new Map<
		number,
		{ sakit: number; izin: number; alfa: number; hasAny: boolean }
	>();
	if (!options?.dailyTotalsByMurid) {
		// Deduplicate per date if multiple mapel entries exist so multi-mapel days do not inflate school-wide counts.
		const seenPerDay = new Map<string, string | null>();
		for (const row of harianAbsenceRows) {
			const key = `${row.muridId}:${row.tanggal}`;
			if (!seenPerDay.has(key) || (seenPerDay.get(key) === null && row.keterangan !== null)) {
				seenPerDay.set(key, row.keterangan);
			}
		}
		for (const [key, ket] of seenPerDay) {
			const muridId = Number(key.split(':')[0]);
			const agg = harianFallbackByMurid.get(muridId) ?? {
				sakit: 0,
				izin: 0,
				alfa: 0,
				hasAny: false
			};
			agg.hasAny = true;
			if (ket === 'sakit') agg.sakit += 1;
			else if (ket === 'izin') agg.izin += 1;
			else if (ket === 'alfa') agg.alfa += 1;
			harianFallbackByMurid.set(muridId, agg);
		}
	}

	for (const m of murids) {
		const ov =
			(m.semesterId != null ? overrideByPair.get(`${m.id}:${m.semesterId}`) : undefined) ??
			overrideByMuridFallback.get(m.id);
		const hasOv = ov != null && (ov.sakit !== null || ov.izin !== null || ov.alfa !== null);

		const daily = options?.dailyTotalsByMurid?.get(m.id);
		const harianFallback = harianFallbackByMurid.get(m.id);
		const legacy = legacyByMurid.get(m.id);

		const baseSakit =
			daily != null
				? daily.sakit
				: harianFallback?.hasAny
					? harianFallback.sakit
					: (legacy?.sakit ?? 0);
		const baseIzin =
			daily != null
				? daily.izin
				: harianFallback?.hasAny
					? harianFallback.izin
					: (legacy?.izin ?? 0);
		const baseAlfa =
			daily != null
				? daily.alfa
				: harianFallback?.hasAny
					? harianFallback.alfa
					: (legacy?.alfa ?? 0);

		const hasDailyActivity =
			daily != null
				? daily.hadir > 0 || daily.sakit > 0 || daily.izin > 0 || daily.alfa > 0
				: Boolean(harianFallback?.hasAny);

		result.set(m.id, {
			sakit: ov?.sakit ?? baseSakit,
			izin: ov?.izin ?? baseIzin,
			alfa: ov?.alfa ?? baseAlfa,
			hasRecord: hasOv || hasDailyActivity || legacy != null
		});
	}

	return result;
}
