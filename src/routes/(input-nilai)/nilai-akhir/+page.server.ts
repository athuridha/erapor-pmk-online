import { menurutNama } from '$lib/urutan-nama';
import { urutanNama } from '$lib/server/urutan-nama';
import { loadNilaiEkstraRingkas } from '$lib/server/penilaian-ekstrakurikuler';
import db from '$lib/server/db';
import { resolveSekolahAcademicContext } from '$lib/server/db/academic';
import { ensureAsesmenSumatifSchema } from '$lib/server/db/ensure-asesmen-sumatif';
import { loadKonfigurasiNilai, nilaiSumatifEfektif } from '$lib/server/nilai-sumatif';
import {
	tableAsesmenSumatif,
	tableKelas,
	tableMataPelajaran,
	tableMurid,
	tableEkstrakurikuler,
	tableKokurikuler,
	tableAsesmenKokurikuler,
	tableAsesmenEkstrakurikuler
} from '$lib/server/db/schema';
import { sanitizeDimensionList } from '$lib/kokurikuler';
import {
	labelVarianUntukMurid,
	muridAgamaKey,
	relevanMapelUntukMurid
} from '$lib/server/mapel-picker';
import { getAksesMapelUser } from '$lib/server/mapel-access';
import { pksMapelOptions } from '$lib/statics';
import { isAdminUser } from '../../pengguna/permissions';
import { muridAktifDiKelas } from '$lib/server/route-utils';
import { redirect } from '@sveltejs/kit';
import { and, asc, eq, inArray, or } from 'drizzle-orm';
import type { PageServerLoad } from './$types';

const PER_PAGE = 20;
const GURU_PER_PAGE = 50;
const PKS_BASE_SUBJECT = 'Pendalaman Kitab Suci';
const PKS_MAPEL_VALUE = 'pks';

function normalizeText(value: string | null | undefined) {
	return value?.trim().toLowerCase() ?? '';
}

function isPksSubject(name: string) {
	return normalizeText(name).startsWith('pendalaman kitab suci');
}

function resolvePksVariantName(agama: string | null | undefined) {
	const key = muridAgamaKey(agama);
	return pksMapelOptions.find((option) => option.key === key)?.name ?? null;
}

function formatScore(value: number | null | undefined) {
	if (value == null || Number.isNaN(value)) return null;
	return Number.parseFloat(value.toFixed(2));
}

type MapelOption = { value: string; nama: string };

type GuruNilaiRow = {
	nilaiUts?: number | null;
	id: number;
	peringkat: number;
	nama: string;
	agamaLabel: string | null;
	naLingkup: number | null;
	sts: number | null;
	sas: number | null;
	nilaiAkhirAsli: number | null;
	nilaiRevisi: number | null;
	nilaiAkhir: number | null;
	tuntas: boolean | null;
	canAccess: boolean;
};

type GuruSummary = {
	totalMurid: number;
	totalDinilai: number;
	rataRata: number | null;
	totalTuntas: number;
	totalBelumTuntas: number;
	tertinggi: number | null;
	terendah: number | null;
	kkm: number;
};

type NilaiAkhirRow = {
	id: number;
	nama: string;
	nilaiRataRata: number | null;
	jumlahMapelDinilai: number;
	totalMapelRelevan: number;
	// kokurikuler fields
	nilaiRataRataKokurikuler: number | null;
	jumlahKokurikulerDinilai: number;
	totalKokurikulerRelevan: number;
	kokDetailHref: string;
	// ekstrakurikuler fields
	nilaiRataRataEkstrakurikuler?: number | null;
	jumlahEkstrakurikulerDinilai?: number;
	totalEkstrakurikulerRelevan?: number;
	eksDetailHref?: string;
	kriteriaEkstrakurikuler?: string | null;
	// kriteria label for kokurikuler (Sangat Baik / Baik / Cukup / Perlu bimbingan)
	kriteriaKokurikuler: string | null;
	detailHref: string;
	peringkat: number;
};

type PageState = {
	search: string | null;
	currentPage: number;
	totalPages: number;
	totalItems: number;
	perPage: number;
};

type Summary = {
	totalMurid: number;
	totalMuridDinilai: number;
	totalMapel: number;
	totalEkstrakurikuler?: number;
	totalKokurikuler?: number;
};

export const load: PageServerLoad = async ({ parent, locals, url, depends }) => {
	depends('app:nilai-akhir');

	const meta: PageMeta = { title: 'Rekap Nilai' };
	const { kelasAktif, activeModul, user } = await parent();
	const isGuruMode = activeModul === 'guru';
	const sekolahId = locals.sekolah?.id ?? null;

	const searchParam = url.searchParams.get('q');
	const searchTrimmed = searchParam ? searchParam.trim() : '';
	const search = searchTrimmed.length ? searchTrimmed : null;
	const requestedPage = Number(url.searchParams.get('page')) || 1;
	const pageNumber =
		Number.isFinite(requestedPage) && requestedPage > 0 ? Math.floor(requestedPage) : 1;

	const defaultState: PageState = {
		search,
		currentPage: 1,
		totalPages: 1,
		totalItems: 0,
		perPage: isGuruMode ? GURU_PER_PAGE : PER_PAGE
	};

	const emptyGuruSummary: GuruSummary = {
		totalMurid: 0,
		totalDinilai: 0,
		rataRata: null,
		totalTuntas: 0,
		totalBelumTuntas: 0,
		tertinggi: null,
		terendah: null,
		kkm: 75
	};

	if (!sekolahId || !kelasAktif?.id) {
		return {
			meta,
			isGuruMode,
			mapelList: [] as MapelOption[],
			selectedMapelValue: null as string | null,
			selectedMapel: null as { id: number | null; nama: string } | null,
			guruNilaiList: [] as GuruNilaiRow[],
			guruSummary: emptyGuruSummary,
			daftarNilai: [] as NilaiAkhirRow[],
			page: defaultState,
			summary: {
				totalMurid: 0,
				totalMuridDinilai: 0,
				totalMapel: 0
			} satisfies Summary
		};
	}

	const activeSemesterId =
		locals.activeSemesterId ?? (await resolveSekolahAcademicContext(sekolahId)).activeSemesterId;

	const muridRecords = await db.query.tableMurid.findMany({
		columns: { id: true, nama: true, agama: true },
		where: and(
			eq(tableMurid.sekolahId, sekolahId),
			eq(tableMurid.kelasId, kelasAktif.id),
			activeSemesterId ? eq(tableMurid.semesterId, activeSemesterId) : undefined,
			muridAktifDiKelas()
		),
		orderBy: urutanNama(tableMurid)
	});

	const muridIds = muridRecords.map((murid) => murid.id);

	const rawMapelRecords = await db.query.tableMataPelajaran.findMany({
		columns: {
			id: true,
			nama: true,
			namaLokal: true,
			kkm: true,
			urutan: true,
			pengaturanSts: true,
			bobotSumatifMerdeka: true,
			bobotFormatif: true,
			bobotSumatif: true,
			bobotAs: true
		},
		where: and(
			eq(tableMataPelajaran.kelasId, kelasAktif.id),
			eq(tableMataPelajaran.kategori, 'intrakurikuler')
		),
		orderBy: [asc(tableMataPelajaran.urutan), asc(tableMataPelajaran.nama)]
	});
	const mapelById = new Map(rawMapelRecords.map((m) => [m.id, m]));
	const konfigurasiSekolah = await loadKonfigurasiNilai(sekolahId);

	await ensureAsesmenSumatifSchema();

	// ---- Modul Guru: hanya nilai akhir mapel yang diampu, dengan pemilih kelas & mapel ----
	if (isGuruMode) {
		let allowedMapels = rawMapelRecords;
		const allowedAgamaVariants = new Set<string>();
		const maybeUser = user as
			| { id?: number; type?: string; operatorLevel?: string | null; mataPelajaranId?: number }
			| null
			| undefined;

		if (!isAdminUser(maybeUser) && maybeUser?.id) {
			const userAkses = await getAksesMapelUser(
				{ id: maybeUser.id, mataPelajaranId: maybeUser.mataPelajaranId },
				kelasAktif.id
			);
			allowedMapels = rawMapelRecords.filter(
				(r) => userAkses.ids.has(r.id) || userAkses.names.has(normalizeText(r.nama))
			);
			for (const option of pksMapelOptions) {
				if (option.key !== 'umum' && userAkses.names.has(normalizeText(option.name))) {
					allowedAgamaVariants.add(option.label);
				}
			}
		}

		const allowedByName = new Map(allowedMapels.map((r) => [normalizeText(r.nama), r]));

		let pksBaseMapel: (typeof allowedMapels)[number] | null = null;
		const pksVariantRecords: typeof allowedMapels = [];
		const regularOptions: MapelOption[] = [];

		for (const record of allowedMapels) {
			if (isPksSubject(record.nama)) {
				if (normalizeText(record.nama) === normalizeText(PKS_BASE_SUBJECT)) {
					pksBaseMapel = record;
				} else {
					pksVariantRecords.push(record);
				}
			} else {
				regularOptions.push({
					value: String(record.id),
					nama: record.namaLokal?.trim() || record.nama
				});
			}
		}

		regularOptions.sort((a, b) => a.nama.localeCompare(b.nama, 'id'));
		const mapelOptions: MapelOption[] = [...regularOptions];
		if (pksBaseMapel || pksVariantRecords.length) {
			mapelOptions.unshift({ value: PKS_MAPEL_VALUE, nama: PKS_BASE_SUBJECT });
		}

		const requestedValue = url.searchParams.get('mapel_id');
		let selectedMapelValue = requestedValue ?? null;
		if (selectedMapelValue) {
			const reqId = Number(selectedMapelValue);
			if (Number.isInteger(reqId) && reqId > 0) {
				const found = allowedMapels.find((r) => r.id === reqId);
				if (found && isPksSubject(found.nama)) {
					selectedMapelValue = PKS_MAPEL_VALUE;
				}
			}
		}
		if (selectedMapelValue && !mapelOptions.some((o) => o.value === selectedMapelValue)) {
			selectedMapelValue = null;
		}
		if (!selectedMapelValue && mapelOptions.length > 0) {
			selectedMapelValue = mapelOptions[0].value;
		}

		const isPksSelected = selectedMapelValue === PKS_MAPEL_VALUE;
		const selectedMapelRecord =
			!isPksSelected && selectedMapelValue
				? (allowedMapels.find((r) => String(r.id) === selectedMapelValue) ?? null)
				: null;

		const selectedMapel = isPksSelected
			? { id: pksBaseMapel?.id ?? null, nama: pksBaseMapel?.nama ?? PKS_BASE_SUBJECT }
			: selectedMapelRecord
				? {
						id: selectedMapelRecord.id,
						nama: selectedMapelRecord.namaLokal?.trim() || selectedMapelRecord.nama
					}
				: null;

		const relevantMapelIds = isPksSelected
			? Array.from(
					new Set([
						...pksVariantRecords.map((r) => r.id),
						...(pksBaseMapel ? [pksBaseMapel.id] : [])
					])
				)
			: selectedMapelRecord
				? [selectedMapelRecord.id]
				: [];

		const kkm = selectedMapelRecord?.kkm ?? pksBaseMapel?.kkm ?? pksVariantRecords[0]?.kkm ?? 75;

		const sumatifRows =
			muridIds.length && relevantMapelIds.length
				? await db.query.tableAsesmenSumatif.findMany({
						columns: {
							muridId: true,
							mataPelajaranId: true,
							naLingkup: true,
							nilaiUts: true,
							sts: true,
							sas: true,
							nilaiAkhir: true,
							nilaiRevisi: true
						},
						where: and(
							inArray(tableAsesmenSumatif.muridId, muridIds),
							inArray(tableAsesmenSumatif.mataPelajaranId, relevantMapelIds)
						)
					})
				: [];

		const sumatifByKey = new Map<string, (typeof sumatifRows)[number]>();
		for (const rec of sumatifRows) {
			sumatifByKey.set(`${rec.muridId}|${rec.mataPelajaranId}`, rec);
		}

		const pickMapelIdForMurid = (muridAgama: string | null | undefined): number | null => {
			if (isPksSelected) {
				const variantName = resolvePksVariantName(muridAgama);
				if (variantName) {
					const found = allowedByName.get(normalizeText(variantName));
					if (found) return found.id;
				}
				return pksBaseMapel?.id ?? null;
			}
			return selectedMapelRecord?.id ?? null;
		};

		const rawGuruRows = muridRecords.map((murid) => {
			const agamaLabel = isPksSelected
				? labelVarianUntukMurid(selectedMapel?.nama ?? '', murid.agama)
				: null;
			const targetMapelId = pickMapelIdForMurid(murid.agama);
			const canAccess = (() => {
				if (isAdminUser(maybeUser)) return true;
				if (isPksSelected && allowedAgamaVariants.size > 0) {
					return !!agamaLabel && allowedAgamaVariants.has(agamaLabel);
				}
				return targetMapelId != null;
			})();

			if (!canAccess || !targetMapelId) {
				return {
					id: murid.id,
					nama: murid.nama,
					agamaLabel,
					naLingkup: null,
					sts: null,
					sas: null,
					nilaiAkhirAsli: null,
					nilaiRevisi: null,
					nilaiAkhir: null,
					tuntas: null,
					canAccess
				};
			}

			const rec = sumatifByKey.get(`${murid.id}|${targetMapelId}`) ?? null;
			const mapelRec = mapelById.get(targetMapelId);
			const eff = rec
				? nilaiSumatifEfektif(rec, mapelRec, konfigurasiSekolah)
				: { nilaiAkhirAsli: null, nilaiAkhir: null, nilaiAkhirRts: null };
			const nilaiAkhir = formatScore(eff.nilaiAkhir);
			return {
				id: murid.id,
				nama: murid.nama,
				agamaLabel,
				naLingkup: formatScore(rec?.naLingkup),
				sts: formatScore(rec?.sts),
				nilaiUts: mapelRec?.pengaturanSts ? formatScore(rec?.nilaiUts) : undefined,
				sas: formatScore(rec?.sas),
				nilaiAkhirAsli: formatScore(eff.nilaiAkhirAsli),
				nilaiRevisi: formatScore(rec?.nilaiRevisi),
				nilaiAkhir,
				tuntas: nilaiAkhir != null ? nilaiAkhir >= kkm : null,
				canAccess: true
			};
		});

		const accessibleRows = rawGuruRows.filter((r) => r.canAccess);
		const gradedScores = accessibleRows
			.map((r) => r.nilaiAkhir)
			.filter((v): v is number => v != null);

		const guruSummary: GuruSummary = {
			totalMurid: accessibleRows.length,
			totalDinilai: gradedScores.length,
			rataRata: gradedScores.length
				? formatScore(gradedScores.reduce((sum, v) => sum + v, 0) / gradedScores.length)
				: null,
			totalTuntas: accessibleRows.filter((r) => r.tuntas === true).length,
			totalBelumTuntas: accessibleRows.filter((r) => r.tuntas === false).length,
			tertinggi: gradedScores.length ? Math.max(...gradedScores) : null,
			terendah: gradedScores.length ? Math.min(...gradedScores) : null,
			kkm
		};

		const sortedRows = [...accessibleRows].sort((a, b) => {
			if (a.nilaiAkhir == null && b.nilaiAkhir == null) {
				return a.nama.localeCompare(b.nama, 'id');
			}
			if (a.nilaiAkhir == null) return 1;
			if (b.nilaiAkhir == null) return -1;
			const diff = b.nilaiAkhir - a.nilaiAkhir;
			if (Math.abs(diff) > 0.0001) return diff;
			return a.nama.localeCompare(b.nama, 'id');
		});

		let lastScore: number | null = null;
		let lastRank = 0;
		const rankedGuruRows: GuruNilaiRow[] = sortedRows.map((row, idx) => {
			let peringkat = idx + 1;
			if (row.nilaiAkhir != null) {
				if (lastScore != null && Math.abs(lastScore - row.nilaiAkhir) <= 0.0001) {
					peringkat = lastRank;
				} else {
					lastScore = row.nilaiAkhir;
					lastRank = peringkat;
				}
			} else {
				lastScore = null;
				lastRank = peringkat;
			}
			return { ...row, peringkat };
		});

		rankedGuruRows.sort(menurutNama);
		const lowerSearch = search ? search.toLowerCase() : null;
		const filteredGuruRows = lowerSearch
			? rankedGuruRows.filter((r) => r.nama.toLowerCase().includes(lowerSearch))
			: rankedGuruRows;

		const totalItems = filteredGuruRows.length;
		const totalPages = Math.max(1, Math.ceil(totalItems / GURU_PER_PAGE));
		const currentPage = Math.min(Math.max(pageNumber, 1), totalPages);
		const offset = (currentPage - 1) * GURU_PER_PAGE;

		if (pageNumber !== currentPage) {
			const params = new URLSearchParams(url.searchParams);
			if (currentPage <= 1) params.delete('page');
			else params.set('page', String(currentPage));
			throw redirect(303, `${url.pathname}${params.size ? `?${params}` : ''}`);
		}

		return {
			meta,
			isGuruMode: true,
			mapelList: mapelOptions,
			selectedMapelValue,
			selectedMapel,
			guruNilaiList: filteredGuruRows.slice(offset, offset + GURU_PER_PAGE),
			guruSummary,
			daftarNilai: [] as NilaiAkhirRow[],
			page: {
				search,
				currentPage,
				totalPages,
				totalItems,
				perPage: GURU_PER_PAGE
			} satisfies PageState,
			summary: {
				totalMurid: accessibleRows.length,
				totalMuridDinilai: gradedScores.length,
				totalMapel: mapelOptions.length
			} satisfies Summary
		};
	}

	const mapelIds = rawMapelRecords.map((mapel) => mapel.id);

	const sumatifRecords =
		muridIds.length && mapelIds.length
			? await db.query.tableAsesmenSumatif.findMany({
					columns: {
						muridId: true,
						mataPelajaranId: true,
						naLingkup: true,
						nilaiUts: true,
						sts: true,
						sas: true,
						nilaiAkhir: true,
						nilaiRevisi: true
					},
					where: and(
						inArray(tableAsesmenSumatif.muridId, muridIds),
						inArray(tableAsesmenSumatif.mataPelajaranId, mapelIds)
					)
				})
			: [];

	const sumatifByMurid = new Map<number, Map<number, number | null>>();
	for (const record of sumatifRecords) {
		let map = sumatifByMurid.get(record.muridId);
		if (!map) {
			map = new Map();
			sumatifByMurid.set(record.muridId, map);
		}
		const efektif = nilaiSumatifEfektif(
			record,
			mapelById.get(record.mataPelajaranId),
			konfigurasiSekolah
		).nilaiAkhir;
		map.set(record.mataPelajaranId, efektif);
	}

	const rows = muridRecords.map((murid) => {
		const relevantMapel = relevanMapelUntukMurid(rawMapelRecords, murid.agama);
		let total = 0;
		let countDinilai = 0;

		for (const mapel of relevantMapel) {
			const nilai = sumatifByMurid.get(murid.id)?.get(mapel.id) ?? null;
			if (nilai != null) {
				total += nilai;
				countDinilai += 1;
			} else {
				total += 0;
			}
		}

		const rataRata = relevantMapel.length ? formatScore(total / relevantMapel.length) : null;

		return {
			id: murid.id,
			nama: murid.nama,
			nilaiRataRata: rataRata,
			jumlahMapelDinilai: countDinilai,
			totalMapelRelevan: relevantMapel.length,
			detailHref: `/nilai-akhir/daftar-nilai?murid_id=${murid.id}`,
			// default kokurikuler values; will be filled below if kokurikuler exists
			nilaiRataRataKokurikuler: null,
			jumlahKokurikulerDinilai: 0,
			totalKokurikulerRelevan: 0,
			kokDetailHref: `/nilai-akhir/nilai-kokurikuler?murid_id=${murid.id}`,
			kriteriaKokurikuler: null,
			// default ekstrakurikuler values; will be filled below if ekstrakurikuler exists
			nilaiRataRataEkstrakurikuler: null,
			jumlahEkstrakurikulerDinilai: 0,
			totalEkstrakurikulerRelevan: 0,
			eksDetailHref: `/nilai-akhir/nilai-ekstra?murid_id=${murid.id}`,
			kriteriaEkstrakurikuler: null
		};
	});

	rows.sort((a, b) => {
		const aScore = a.nilaiRataRata;
		const bScore = b.nilaiRataRata;
		if (aScore == null && bScore == null) {
			return a.nama.localeCompare(b.nama, 'id');
		}
		if (aScore == null) return 1;
		if (bScore == null) return -1;
		const diff = bScore - aScore;
		if (Math.abs(diff) > 0.0001) return diff;
		return a.nama.localeCompare(b.nama, 'id');
	});

	let lastRankScore: number | null = null;
	let lastRank = 0;

	const rankedRows = rows.map((row, index) => {
		const score = row.nilaiRataRata;
		let peringkat = index + 1;
		if (score != null) {
			if (lastRankScore != null && Math.abs(lastRankScore - score) <= 0.0001) {
				peringkat = lastRank;
			} else {
				lastRankScore = score;
				lastRank = peringkat;
			}
		} else {
			lastRankScore = null;
			lastRank = peringkat;
		}
		return { ...row, peringkat } satisfies NilaiAkhirRow;
	});

	rankedRows.sort(menurutNama);
	const lowerSearch = search ? search.toLowerCase() : null;
	const filteredRows = lowerSearch
		? rankedRows.filter((row) => row.nama.toLowerCase().includes(lowerSearch))
		: rankedRows;

	const totalItems = filteredRows.length;
	const totalPages = Math.max(1, Math.ceil(totalItems / PER_PAGE));
	const currentPage = Math.min(Math.max(pageNumber, 1), totalPages);
	const offset = (currentPage - 1) * PER_PAGE;

	if (pageNumber !== currentPage) {
		const params = new URLSearchParams(url.searchParams);
		if (currentPage <= 1) {
			params.delete('page');
		} else {
			params.set('page', String(currentPage));
		}
		throw redirect(303, `${url.pathname}${params.size ? `?${params}` : ''}`);
	}

	const daftarNilai: NilaiAkhirRow[] = filteredRows.slice(offset, offset + PER_PAGE);
	const page: PageState = {
		search,
		currentPage,
		totalPages,
		totalItems,
		perPage: PER_PAGE
	};

	const uniqueMapelCount = new Set(rawMapelRecords.map((mapel) => mapel.nama)).size;

	// compute ekstrakurikuler / kokurikuler counts for the active class + semester
	let allowedEkstraIds: number[];
	let ekstrakCount: number;
	try {
		const allowedEkstraRows = await db
			.select({ id: tableEkstrakurikuler.id })
			.from(tableEkstrakurikuler)
			.innerJoin(tableKelas, eq(tableEkstrakurikuler.kelasId, tableKelas.id))
			.where(
				and(
					eq(tableKelas.sekolahId, sekolahId),
					activeSemesterId ? eq(tableKelas.semesterId, activeSemesterId) : undefined,
					or(
						eq(tableEkstrakurikuler.kelasId, kelasAktif.id),
						eq(tableEkstrakurikuler.semuaKelas, 1)
					)
				)
			);
		allowedEkstraIds = allowedEkstraRows.map((r) => r.id);
		ekstrakCount = allowedEkstraIds.length;
	} catch {
		// ignore — table might not exist in older installations
		allowedEkstraIds = [];
		ekstrakCount = 0;
	}

	let kokurikulerCount: number;
	try {
		const kokuriRows = await db.query.tableKokurikuler.findMany({
			columns: { id: true },
			where: eq(tableKokurikuler.kelasId, kelasAktif.id)
		});
		kokurikulerCount = kokuriRows.length;
	} catch {
		kokurikulerCount = 0;
	}

	const summary: Summary = {
		totalMurid: rankedRows.length,
		totalMuridDinilai: rankedRows.filter((row) => row.jumlahMapelDinilai > 0).length,
		totalMapel: uniqueMapelCount,
		totalEkstrakurikuler: ekstrakCount,
		totalKokurikuler: kokurikulerCount
	};

	// If kokurikuler exist for the class, compute per-murid kokurikuler averages
	if (kokurikulerCount > 0) {
		try {
			// fetch kokurikuler rows for the class with their dimensi
			const kokRows = await db.query.tableKokurikuler.findMany({
				columns: { id: true, dimensi: true },
				where: eq(tableKokurikuler.kelasId, kelasAktif.id),
				orderBy: asc(tableKokurikuler.createdAt)
			});

			const kokIds = kokRows.map((k) => k.id);
			// guard: if no kok rows, skip
			if (kokIds.length > 0 && muridIds.length > 0) {
				// try to ensure schema exists (older installs may not have the table)
				try {
					// dynamic import of ensure function to avoid hard dependency when table missing
					const { ensureAsesmenKokurikulerSchema } =
						await import('$lib/server/db/ensure-asesmen-kokurikuler');
					await ensureAsesmenKokurikulerSchema();
				} catch {
					// ignore if ensure not available
				}

				// fetch asesmen records for all murids and kok ids
				const asesmenRecords = await db.query.tableAsesmenKokurikuler.findMany({
					columns: { muridId: true, kokurikulerId: true, dimensi: true, kategori: true },
					where: and(
						inArray(tableAsesmenKokurikuler.muridId, muridIds),
						inArray(tableAsesmenKokurikuler.kokurikulerId, kokIds)
					)
				});

				// build map: muridId -> kokId -> map(dimensi -> kategori)
				const asesmenByMurid = new Map<number, Map<number, Map<string, string>>>();
				for (const r of asesmenRecords) {
					let murMap = asesmenByMurid.get(r.muridId);
					if (!murMap) {
						murMap = new Map();
						asesmenByMurid.set(r.muridId, murMap);
					}
					let kokMap = murMap.get(r.kokurikulerId);
					if (!kokMap) {
						kokMap = new Map();
						murMap.set(r.kokurikulerId, kokMap);
					}
					kokMap.set(r.dimensi, r.kategori);
				}

				const kategoriToNumber: Record<string, number> = {
					'perlu-bimbingan': 1,
					cukup: 2,
					baik: 3,
					'sangat-baik': 4
				};

				// for each murid, compute kokurikuler average across kok rows
				for (const row of daftarNilai) {
					const muridId = row.id;
					const murMap = asesmenByMurid.get(muridId) ?? new Map();

					const kokValues: number[] = [];
					let countedKok = 0;

					for (const k of kokRows) {
						const dims = sanitizeDimensionList(k.dimensi);
						const kokMap = murMap.get(k.id) ?? new Map();

						const vals: number[] = [];
						for (const dim of dims) {
							const kategori = kokMap.get(dim);
							const num = kategori ? (kategoriToNumber[kategori] ?? null) : null;
							if (num != null && Number.isFinite(num)) vals.push(num);
						}

						if (vals.length > 0) {
							const sum = vals.reduce((a, b) => a + b, 0);
							const nilaiAkhir = Number.parseFloat((sum / vals.length).toFixed(2));
							kokValues.push(nilaiAkhir);
							countedKok += 1;
						}
					}

					if (kokValues.length > 0) {
						const avg = kokValues.reduce((a, b) => a + b, 0) / kokValues.length;
						const avgFixed = Number.parseFloat(avg.toFixed(2));
						row.nilaiRataRataKokurikuler = avgFixed;
						// map to kriteria label
						if (avgFixed >= 3.51) row.kriteriaKokurikuler = 'Sangat Baik';
						else if (avgFixed >= 2.51) row.kriteriaKokurikuler = 'Baik';
						else if (avgFixed >= 1.51) row.kriteriaKokurikuler = 'Cukup';
						else row.kriteriaKokurikuler = 'Perlu bimbingan';
					} else {
						row.nilaiRataRataKokurikuler = null;
						row.kriteriaKokurikuler = null;
					}
					row.jumlahKokurikulerDinilai = countedKok;
					row.totalKokurikulerRelevan = kokRows.length;
					// also add kok detail href
					// keep same domain path as other detail pages
					row.kokDetailHref = `/nilai-akhir/nilai-kokurikuler?murid_id=${muridId}`;
				}
			}
		} catch {
			// ignore kokurikuler errors — keep defaults
			// console.debug('kokurikuler aggregation skipped', err);
		}
	}

	// compute ekstrakurikuler per-murid averages (if ekstrak rows exist)
	if (ekstrakCount > 0 && allowedEkstraIds.length > 0) {
		try {
			const ekstrakRows = await db.query.tableEkstrakurikuler.findMany({
				where: inArray(tableEkstrakurikuler.id, allowedEkstraIds),
				orderBy: urutanNama(tableEkstrakurikuler),
				with: { tujuan: { columns: { id: true } } }
			});

			const ekstrIds = ekstrakRows.map((e) => e.id);
			if (ekstrIds.length > 0 && muridIds.length > 0) {
				try {
					const { ensureAsesmenEkstrakurikulerSchema } =
						await import('$lib/server/db/ensure-asesmen-ekstrakurikuler');
					await ensureAsesmenEkstrakurikulerSchema();
				} catch {
					// ignore
				}

				const [nilaiRingkas, asesmenRecords] = await Promise.all([
					loadNilaiEkstraRingkas(muridIds),
					db.query.tableAsesmenEkstrakurikuler.findMany({
						columns: { ekstrakurikulerId: true, tujuanId: true, muridId: true, kategori: true },
						where: and(
							inArray(tableAsesmenEkstrakurikuler.muridId, muridIds),
							inArray(tableAsesmenEkstrakurikuler.ekstrakurikulerId, ekstrIds)
						)
					})
				]);
				const ringkasByKey = new Map(
					nilaiRingkas.map((n) => [`${n.muridId}:${n.ekstrakurikulerId}`, n.kategori])
				);

				const asesmenByMurid = new Map<number, Map<number, Map<number, string>>>();
				for (const r of asesmenRecords) {
					let murMap = asesmenByMurid.get(r.muridId);
					if (!murMap) {
						murMap = new Map();
						asesmenByMurid.set(r.muridId, murMap);
					}
					let eksMap = murMap.get(r.ekstrakurikulerId);
					if (!eksMap) {
						eksMap = new Map();
						murMap.set(r.ekstrakurikulerId, eksMap);
					}
					eksMap.set(r.tujuanId, r.kategori);
				}

				const kategoriToNumber: Record<string, number> = {
					'perlu-bimbingan': 1,
					cukup: 2,
					baik: 3,
					'sangat-baik': 4
				};

				for (const row of daftarNilai) {
					const muridId = row.id;
					const murMap = asesmenByMurid.get(muridId) ?? new Map();

					const ekstrValues: number[] = [];
					let countedEks = 0;

					for (const e of ekstrakRows) {
						const kategoriRingkas = ringkasByKey.get(`${muridId}:${e.id}`);
						if (kategoriRingkas) {
							ekstrValues.push(kategoriToNumber[kategoriRingkas]);
							countedEks += 1;
							continue;
						}
						const tujuanIds = (e.tujuan ?? []).map((t: { id: number }) => t.id);
						const eksMap = murMap.get(e.id) ?? new Map<number, string>();

						const vals: number[] = [];
						for (const tId of tujuanIds) {
							const kategori = eksMap.get(tId);
							const num = kategori ? (kategoriToNumber[kategori] ?? null) : null;
							if (num != null && Number.isFinite(num)) vals.push(num);
						}

						if (vals.length > 0) {
							const sum = vals.reduce((a, b) => a + b, 0);
							const nilaiAkhir = Number.parseFloat((sum / vals.length).toFixed(2));
							ekstrValues.push(nilaiAkhir);
							countedEks += 1;
						}
					}

					if (ekstrValues.length > 0) {
						const avg = ekstrValues.reduce((a, b) => a + b, 0) / ekstrValues.length;
						const avgFixed = Number.parseFloat(avg.toFixed(2));
						row.nilaiRataRataEkstrakurikuler = avgFixed;
						// map to kriteria label (same ranges as kokurikuler)
						if (avgFixed >= 3.51) row.kriteriaEkstrakurikuler = 'Sangat Baik';
						else if (avgFixed >= 2.51) row.kriteriaEkstrakurikuler = 'Baik';
						else if (avgFixed >= 1.51) row.kriteriaEkstrakurikuler = 'Cukup';
						else row.kriteriaEkstrakurikuler = 'Kurang';
					} else {
						row.nilaiRataRataEkstrakurikuler = null;
						row.kriteriaEkstrakurikuler = null;
					}
					row.jumlahEkstrakurikulerDinilai = countedEks;
					row.totalEkstrakurikulerRelevan = ekstrakRows.length;
					row.eksDetailHref = `/nilai-akhir/nilai-ekstra?murid_id=${muridId}`;
				}
			}
		} catch {
			// ignore ekstrak errors — keep defaults
		}
	}

	return {
		meta,
		isGuruMode: false,
		mapelList: [] as MapelOption[],
		selectedMapelValue: null as string | null,
		selectedMapel: null as { id: number | null; nama: string } | null,
		guruNilaiList: [] as GuruNilaiRow[],
		guruSummary: emptyGuruSummary,
		daftarNilai,
		page,
		summary
	};
};
