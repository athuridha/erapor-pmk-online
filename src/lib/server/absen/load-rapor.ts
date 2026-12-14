import { urutanNama } from '$lib/server/urutan-nama';
import db from '$lib/server/db';
import { muridAktifDiKelas } from '$lib/server/route-utils';
import {
	tableKehadiranMurid,
	tableKetidakhadiranRapor,
	tableMurid,
	tableSemester
} from '$lib/server/db/schema';
import { eq, inArray, and, sql } from 'drizzle-orm';
import { queryInChunks } from '$lib/server/db/chunk';
import { isValidDate } from './utils';
import { computePagination } from './pagination';
import { calculateDailyRaporTotals } from './rapor-ketidakhadiran';
import type { RaporRow, AbsenLoadData } from './types';
import type { PresensiCheckResult } from './presensi';
import type { AcademicContext } from '$lib/server/db/academic';

const MANUAL_RAPOR_PER_PAGE = 100;

export async function loadRapor(params: {
	sekolahId: number;
	kelasId: number;
	search: string | null;
	pageNumber: number;
	academicContext: AcademicContext | null;
	presensiSettings: PresensiCheckResult['presensiSettings'];
	simHari: string | null;
	simJam: string | null;
	url: URL;
	tahunAjaranId: number | null;
	semesterId: number | null;
}): Promise<AbsenLoadData> {
	const {
		sekolahId,
		kelasId,
		search,
		pageNumber,
		academicContext,
		presensiSettings,
		simHari,
		simJam,
		url,
		tahunAjaranId,
		semesterId: kelasSemesterId
	} = params;

	const jenisPresensi = presensiSettings?.jenisPresensi ?? 'wali_kelas_saja';
	const tipePresensi = presensiSettings?.tipePresensi ?? '';
	const defaultData: AbsenLoadData = {
		meta: { title: 'Kehadiran Murid' },
		tableReady: true,
		page: {
			search,
			currentPage: 1,
			totalPages: 1,
			totalItems: 0,
			perPage: MANUAL_RAPOR_PER_PAGE
		},
		daftarMurid: [],
		semuaMurid: [],
		totalMurid: 0,
		muridCount: 0,
		tanggal: '',
		mode: 'rapor',
		bulan: 0,
		tahun: 0,
		daysInMonth: 0,
		totalHariBelajar: 0,
		totalPertemuan: 0,
		bulananRows: [],
		raporRows: [],
		persentaseBulananRows: [],
		persentaseSemesterRows: [],
		redDays: [],
		tanggalMulaiRapor: '',
		tanggalAkhirRapor: '',
		presensiReady: true,
		presensiWarningMessage: '',
		jenisPresensi,
		tipePresensi,
		persentaseHarianSubjects: [],
		persentaseHarianRows: [],
		jadwalSaatIni: null,
		harianMapelId: null,
		guruMapelSubject: null,
		isMapelOnJadwal: false,
		simulasiHari: simHari,
		simulasiJam: simJam,
		isLibur: false
	};

	const activeTa = tahunAjaranId
		? academicContext?.tahunAjaranList.find((ta) => ta.id === tahunAjaranId)
		: academicContext?.tahunAjaranList.find((ta) => ta.id === academicContext?.activeTahunAjaranId);
	const semesterId = kelasSemesterId ?? academicContext?.activeSemesterId ?? null;
	const activeSem = semesterId ? activeTa?.semester.find((s) => s.id === semesterId) : undefined;
	let tanggalMulaiRapor = activeSem?.tanggalMasuk ?? activeSem?.tanggalMulai ?? null;
	let tanggalAkhirRapor = activeSem?.tanggalBagiRaport ?? activeSem?.tanggalSelesai ?? null;

	if ((!tanggalMulaiRapor || !tanggalAkhirRapor) && semesterId) {
		const semesterDb = await db.query.tableSemester.findFirst({
			where: eq(tableSemester.id, semesterId),
			columns: {
				tanggalMasuk: true,
				tanggalBagiRaport: true,
				tanggalMulai: true,
				tanggalSelesai: true
			}
		});
		if (semesterDb) {
			tanggalMulaiRapor =
				tanggalMulaiRapor ?? semesterDb.tanggalMasuk ?? semesterDb.tanggalMulai ?? null;
			tanggalAkhirRapor =
				tanggalAkhirRapor ?? semesterDb.tanggalBagiRaport ?? semesterDb.tanggalSelesai ?? null;
		}
	}

	const hasValidDateRange =
		!!tanggalMulaiRapor &&
		!!tanggalAkhirRapor &&
		isValidDate(tanggalMulaiRapor) &&
		isValidDate(tanggalAkhirRapor);

	// Do not block manual input / Excel import when semester dates are incomplete;
	// surface a non-blocking warning while still loading students and overrides.
	let nonBlockingWarning = '';
	if (!semesterId) {
		nonBlockingWarning =
			'Kelas belum terhubung ke semester. Atur di halaman /akademik agar isian manual tersimpan.';
	} else if (!tanggalMulaiRapor || !tanggalAkhirRapor) {
		nonBlockingWarning =
			'Rentang tanggal semester belum diatur di /akademik. Rekap harian otomatis dilewati, tetapi Anda tetap bisa mengisi manual atau mengimpor Excel.';
	} else if (!hasValidDateRange) {
		nonBlockingWarning =
			'Format tanggal masuk atau tanggal bagi rapor tidak valid. Rekap harian otomatis dilewati, namun isian manual & impor tetap bisa digunakan.';
	}

	const baseFilter = and(
		eq(tableMurid.sekolahId, sekolahId),
		eq(tableMurid.kelasId, kelasId),
		muridAktifDiKelas()
	);
	const searchFilter = search
		? and(baseFilter, sql`${tableMurid.nama} LIKE ${'%' + search + '%'} COLLATE NOCASE`)
		: baseFilter;

	const pagination = await computePagination(searchFilter, pageNumber, url, MANUAL_RAPOR_PER_PAGE);

	const [{ muridCount }] = await db
		.select({ muridCount: sql<number>`count(*)` })
		.from(tableMurid)
		.where(baseFilter);

	const semuaMurid = await db.query.tableMurid.findMany({
		columns: { id: true, nama: true },
		where: searchFilter,
		orderBy: urutanNama(tableMurid),
		limit: pagination.perPage,
		offset: pagination.offset
	});

	const muridIds = semuaMurid.map((m) => m.id);
	if (muridIds.length === 0) {
		return {
			...defaultData,
			page: {
				search,
				currentPage: pagination.currentPage,
				totalPages: pagination.totalPages,
				totalItems: pagination.total,
				perPage: pagination.perPage
			},
			totalMurid: pagination.total,
			muridCount: muridCount ?? 0,
			tanggalMulaiRapor: hasValidDateRange && tanggalMulaiRapor ? tanggalMulaiRapor : '',
			tanggalAkhirRapor: hasValidDateRange && tanggalAkhirRapor ? tanggalAkhirRapor : '',
			presensiWarningMessage: nonBlockingWarning
		};
	}

	const [dailyResult, allOverrides, legacyRows] = await Promise.all([
		hasValidDateRange && tanggalMulaiRapor && tanggalAkhirRapor
			? calculateDailyRaporTotals({
					sekolahId,
					kelasId,
					muridIds,
					presensiSettings,
					tanggalMulaiRapor,
					tanggalAkhirRapor
				})
			: Promise.resolve({
					totalHariBelajar: 0,
					totalsByMurid: new Map<
						number,
						{ hadir: number; sakit: number; izin: number; alfa: number }
					>()
				}),
		semesterId
			? queryInChunks(muridIds, (ids) =>
					db.query.tableKetidakhadiranRapor.findMany({
						columns: { muridId: true, sakit: true, izin: true, alfa: true },
						where: and(
							inArray(tableKetidakhadiranRapor.muridId, ids),
							eq(tableKetidakhadiranRapor.semesterId, semesterId)
						)
					})
				)
			: Promise.resolve([]),
		queryInChunks(muridIds, (ids) =>
			db.query.tableKehadiranMurid.findMany({
				columns: { muridId: true, sakit: true, izin: true, alfa: true },
				where: inArray(tableKehadiranMurid.muridId, ids)
			})
		)
	]);

	const overrideMap = new Map<
		number,
		{ sakit: number | null; izin: number | null; alfa: number | null }
	>();
	for (const o of allOverrides) {
		overrideMap.set(o.muridId, { sakit: o.sakit, izin: o.izin, alfa: o.alfa });
	}
	const legacyMap = new Map(legacyRows.map((r) => [r.muridId, r]));

	const raporRows: RaporRow[] = semuaMurid.map((murid, index) => {
		const daily = dailyResult.totalsByMurid.get(murid.id) ?? {
			hadir: 0,
			sakit: 0,
			izin: 0,
			alfa: 0
		};
		const hasDaily = daily.hadir > 0 || daily.sakit > 0 || daily.izin > 0 || daily.alfa > 0;
		const legacy = legacyMap.get(murid.id);
		const override = overrideMap.get(murid.id);
		const overridden =
			override != null &&
			(override.sakit !== null || override.izin !== null || override.alfa !== null);

		return {
			id: murid.id,
			no: pagination.offset + index + 1,
			nama: murid.nama,
			hadir: daily.hadir,
			sakit: override?.sakit ?? (hasDaily ? daily.sakit : (legacy?.sakit ?? 0)),
			izin: override?.izin ?? (hasDaily ? daily.izin : (legacy?.izin ?? 0)),
			alfa: override?.alfa ?? (hasDaily ? daily.alfa : (legacy?.alfa ?? 0)),
			overridden
		};
	});

	return {
		...defaultData,
		page: {
			search,
			currentPage: pagination.currentPage,
			totalPages: pagination.totalPages,
			totalItems: pagination.total,
			perPage: pagination.perPage
		},
		totalMurid: pagination.total,
		muridCount: muridCount ?? 0,
		tanggalMulaiRapor: hasValidDateRange && tanggalMulaiRapor ? tanggalMulaiRapor : '',
		tanggalAkhirRapor: hasValidDateRange && tanggalAkhirRapor ? tanggalAkhirRapor : '',
		presensiWarningMessage: nonBlockingWarning,
		totalHariBelajar: dailyResult.totalHariBelajar,
		raporRows
	};
}
