import { midScores, weightedSts, readStsPlan } from '$lib/penilaian-sts';
import { isObservasiFormatif } from '$lib/rapor-modes';
import type { Snapshot, PerubahanNilai } from '$lib/riwayat-nilai';
import { tableRiwayatNilai as history } from '$lib/server/db/schema';
import { saveGradeChanges, type GradePatch } from '$lib/server/riwayat-nilai';
import { bacaBobotRapor, kolomBobotMapel, snapshotBobot } from '$lib/penilaian-merdeka';
import { catatAudit } from '$lib/admin/audit.server';
import { getAiSettings } from '$lib/server/ai';
import { formatAiApiError } from '$lib/server/ai-assist';
import { generateDeskripsiSumatif, suggestLingkupWeights } from '$lib/server/ai-sumatif';
import { isAuthorizedUser } from '../../pengguna/permissions';
import db from '$lib/server/db';
import { resolveSekolahAcademicContext } from '$lib/server/db/academic';
import { ensureAsesmenSumatifSchema } from '$lib/server/db/ensure-asesmen-sumatif';
import { markRekapKelasStale } from '$lib/server/rekap-nilai';
import { queryInChunks, chunk } from '$lib/server/db/chunk';
import { muridAktifDiKelas } from '$lib/server/route-utils';
import {
	tableKunciNilai,
	tableAsesmenSumatif,
	tableAsesmenSumatifTujuan,
	tableKelas,
	tableMataPelajaran,
	tableMurid,
	tableTeknikPenilaian,
	tableTujuanPembelajaran
} from '$lib/server/db/schema';
import { fail, isHttpError } from '@sveltejs/kit';
import { urutkanPeserta } from '$lib/nilai-sumatif-peserta';
import { bolehAksesMapel, getAksesMapelUser, needsMapelFilter } from '$lib/server/mapel-access';
import { canAccessKelas, ownedKelasIdSet } from '$lib/server/kelas-akses';
import { labelVarianUntukMurid, muridAgamaKey } from '$lib/server/mapel-picker';
import { pksMapelOptions } from '$lib/statics';
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import { loadKunciNilai } from '$lib/server/nilai-kunci';
import {
	bobotMapelEfektif,
	effectiveColumnBobot,
	hitungNilaiAkhirRts,
	hitungNilaiAkhirSumatif,
	hitungRataBerbobot,
	konfigurasiNilaiDariSekolah,
	nilaiEfektifAkhir,
	recalcMapelSumatifScores,
	type JenisAsesmen
} from '$lib/server/nilai-sumatif';
import {
	computeLingkupWeightedAverage,
	normalizeLingkupKey,
	groupFormatifByLingkup,
	lingkupWeightSnapshot,
	parseLingkupWeights,
	parseTpWeights
} from '$lib/nilai-sumatif-lingkup';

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

function sanitizeScore(raw: unknown): number | null {
	if (raw == null) return null;
	const text = String(raw).trim().replace(',', '.');
	if (!text) return null;
	const num = Number(text);
	if (!Number.isFinite(num)) return null;
	return Math.min(100, Math.max(0, Math.round(num * 100) / 100));
}

function parseJenisAsesmen(raw: unknown): JenisAsesmen {
	if (raw === 'sumatif' || raw === 'as') return raw;
	return 'formatif';
}

async function resolveColumnDescription(
	sekolahId: number,
	jenis: JenisAsesmen,
	teknikId: number | null,
	form: FormData,
	existing?: { deskripsi: string; deskripsiDiRapor: boolean }
) {
	const choice = form.get('deskripsiDiRapor');
	if (choice != null && (jenis !== 'formatif' || (choice !== '0' && choice !== '1'))) {
		return fail(400, { fail: 'Pilihan deskripsi rapor tidak valid.' });
	}
	let deskripsi = String(form.get('deskripsi') ?? existing?.deskripsi ?? '').trim();
	let observasi = false;
	if (teknikId != null) {
		const teknik = await db.query.tableTeknikPenilaian.findFirst({
			columns: { nama: true, singkatan: true },
			where: and(
				eq(tableTeknikPenilaian.id, teknikId),
				eq(tableTeknikPenilaian.sekolahId, sekolahId)
			)
		});
		if (!teknik) return fail(400, { fail: 'Teknik penilaian tidak ditemukan di sekolah ini.' });
		observasi = isObservasiFormatif(jenis, teknik);
	}
	const deskripsiDiRapor =
		choice == null ? (existing?.deskripsiDiRapor ?? !observasi) : choice === '1';
	// A blank observation still needs an internal label for the gradebook and Excel.
	if (!deskripsi && observasi && !deskripsiDiRapor) deskripsi = 'Observasi';
	if (!deskripsi) return fail(400, { fail: 'Deskripsi tujuan pembelajaran wajib diisi.' });
	return { deskripsi, deskripsiDiRapor };
}

async function syncFormatifLingkupBobot(
	mapelId: number,
	lingkupMateri: string,
	bobot: number,
	nowIso: string
) {
	const targetKey = normalizeLingkupKey(lingkupMateri);
	const rows = await db
		.select({
			id: tableTujuanPembelajaran.id,
			lingkupMateri: tableTujuanPembelajaran.lingkupMateri,
			jenisAsesmen: tableTujuanPembelajaran.jenisAsesmen
		})
		.from(tableTujuanPembelajaran)
		.where(eq(tableTujuanPembelajaran.mataPelajaranId, mapelId));

	const matchingIds = rows
		.filter(
			(row) =>
				parseJenisAsesmen(row.jenisAsesmen) === 'formatif' &&
				normalizeLingkupKey(row.lingkupMateri) === targetKey
		)
		.map((row) => row.id);

	if (matchingIds.length > 0) {
		await db
			.update(tableTujuanPembelajaran)
			.set({ bobot, updatedAt: nowIso })
			.where(inArray(tableTujuanPembelajaran.id, matchingIds));
	}
}

type MapelOption = { value: string; nama: string };

type MuridRow = {
	id: number;
	no: number;
	nama: string;
	agamaLabel?: string | null;
	/** mapelId efektif baris ini (varian agama/PKS sudah di-resolve) — dipakai isi massal & simpan. */
	mapelId: number | null;
	nilaiAkhirRts: number | null;
	nilaiUts?: number | null;
	fRts?: number | null;
	sRts?: number | null;
	nilaiAkhirAsli: number | null;
	nilaiRevisi: number | null;
	nilaiAkhir: number | null;
	naLingkup: number | null;
	sts: number | null;
	sas: number | null;
	nilaiHref: string | null;
	canNilai: boolean;
	/** True bila data milik guru lain (murid di luar varian/mapel guru). */
	diisiUserLain?: boolean;
	tpScores: Record<number, number | null>;
};

type ActionLocals = {
	activeSemesterId?: number | null;
	sekolah?: {
		id: number;
		sumatifBobotLingkup?: number | null;
		sumatifBobotSts?: number | null;
		sumatifBobotSas?: number | null;
		sumatifBobotRtsLingkup?: number | null;
		sumatifBobotRtsSts?: number | null;
		raporKriteriaCukup?: number | null;
		raporKriteriaBaik?: number | null;
	} | null;
	user?: App.Locals['user'];
};

async function assertCanEditMapels(locals: ActionLocals, mapelIds: number[], checkLocks = true) {
	const sekolahId = locals.sekolah?.id ?? null;
	if (!sekolahId) return { error: fail(401, { fail: 'Sekolah aktif tidak ditemukan.' }) };

	const user = locals.user ?? null;
	if (!user?.id) return { error: fail(401, { fail: 'Sesi pengguna tidak valid.' }) };

	const activeSemesterId =
		locals.activeSemesterId ?? (await resolveSekolahAcademicContext(sekolahId)).activeSemesterId;

	const uniqueIds = Array.from(new Set(mapelIds.filter((id) => Number.isInteger(id) && id > 0)));
	if (!uniqueIds.length) {
		return { error: fail(400, { fail: 'Mata pelajaran tidak ditemukan.' }) };
	}

	const mapelRows = await queryInChunks(uniqueIds, (ids) =>
		db
			.select({
				id: tableMataPelajaran.id,
				nama: tableMataPelajaran.nama,
				kelasId: tableMataPelajaran.kelasId,
				pengaturanSts: tableMataPelajaran.pengaturanSts,
				bobotSumatifMerdeka: tableMataPelajaran.bobotSumatifMerdeka,
				bobotFormatif: tableMataPelajaran.bobotFormatif,
				bobotSumatif: tableMataPelajaran.bobotSumatif,
				bobotAs: tableMataPelajaran.bobotAs
			})
			.from(tableMataPelajaran)
			.where(inArray(tableMataPelajaran.id, ids))
	);
	if (mapelRows.length !== uniqueIds.length) {
		return { error: fail(404, { fail: 'Sebagian mata pelajaran tidak ditemukan.' }) };
	}

	const kelasIds = Array.from(new Set(mapelRows.map((m) => m.kelasId)));
	const kelasRows = await queryInChunks(kelasIds, (ids) =>
		db
			.select({
				id: tableKelas.id,
				nama: tableKelas.nama,
				fase: tableKelas.fase,
				sekolahId: tableKelas.sekolahId,
				semesterId: tableKelas.semesterId,
				waliKelasId: tableKelas.waliKelasId
			})
			.from(tableKelas)
			.where(inArray(tableKelas.id, ids))
	);
	const kelasById = new Map(kelasRows.map((k) => [k.id, k]));

	for (const mapel of mapelRows) {
		const kelas = kelasById.get(mapel.kelasId);
		if (!kelas || kelas.sekolahId !== sekolahId) {
			return { error: fail(403, { fail: 'Mata pelajaran bukan milik sekolah aktif.' }) };
		}
		if (activeSemesterId && kelas.semesterId !== activeSemesterId) {
			return { error: fail(403, { fail: 'Mata pelajaran tidak berada pada semester aktif.' }) };
		}
	}

	if (user.type !== 'admin' && user.type !== 'kepala_sekolah') {
		const ownKelas =
			user.type === 'user' || user.type === 'wali_kelas'
				? await ownedKelasIdSet(user)
				: new Set<number>();

		for (const mapel of mapelRows) {
			if (!(await canAccessKelas(user, sekolahId, mapel.kelasId))) {
				return {
					error: fail(403, {
						fail: `Anda tidak memiliki akses ke kelas mata pelajaran ${mapel.nama}.`
					})
				};
			}
			const kelas = kelasById.get(mapel.kelasId);
			if (ownKelas.has(mapel.kelasId)) continue;
			if (user.type === 'wali_kelas' && user.pegawaiId && kelas?.waliKelasId === user.pegawaiId) {
				continue;
			}
			const allowed = await bolehAksesMapel(
				{ id: user.id, mataPelajaranId: user.mataPelajaranId ?? null },
				{ id: mapel.id, nama: mapel.nama, kelasId: mapel.kelasId }
			);
			if (!allowed) {
				return {
					error: fail(403, { fail: `Anda tidak memiliki akses ke mata pelajaran ${mapel.nama}.` })
				};
			}
		}
	}

	for (const part of checkLocks ? chunk(uniqueIds, 90) : []) {
		const kunci = await loadKunciNilai(part);
		for (const [lockedId, info] of kunci) {
			const lockedMapel = mapelRows.find((m) => m.id === lockedId);
			return {
				error: fail(403, {
					fail: `Nilai ${lockedMapel?.nama ?? 'mata pelajaran'} sudah dikunci${
						info?.dikunciOleh ? ` oleh ${info.dikunciOleh}` : ''
					}. Hubungi operator untuk membuka kunci.`
				})
			};
		}
	}

	return {
		error: null,
		sekolahId,
		activeSemesterId,
		kelasById,
		mapelRows,
		mapelById: new Map(mapelRows.map((m) => [m.id, m]))
	};
}

function lingkupQuery(mapelId: number) {
	return {
		columns: {
			id: true,
			jenisAsesmen: true,
			lingkupMateri: true,
			deskripsi: true,
			bobot: true,
			bobotTp: true
		} as const,
		where: eq(tableTujuanPembelajaran.mataPelajaranId, mapelId),
		orderBy: asc(tableTujuanPembelajaran.id)
	};
}

const staleLingkup = () =>
	fail(409, { fail: 'TP atau bobot sudah berubah. Muat ulang halaman lalu tinjau kembali.' });

export async function load({ parent, url, depends, locals }) {
	depends('app:asesmen-sumatif');
	await ensureAsesmenSumatifSchema();

	const { kelasAktif, kelasKonten, user } = await parent();
	const kelasKontenAktif = kelasKonten ?? kelasAktif;
	const meta: PageMeta = { title: 'Penilaian' };

	if (!kelasKontenAktif?.id) {
		return {
			meta,
			kelasKontenAktif: null,
			mapelList: [] as MapelOption[],
			selectedMapelValue: null as string | null,
			selectedMapel: null as { id: number | null; nama: string } | null,
			relevantMapelIds: [] as number[],
			daftarMurid: [] as MuridRow[],
			tujuanList: [],
			teknikList: []
		};
	}

	let mapelRecords = await db.query.tableMataPelajaran.findMany({
		columns: {
			id: true,
			nama: true,
			namaLokal: true,
			kkm: true,
			pengaturanSts: true,
			bobotSumatifMerdeka: true,
			bobotFormatif: true,
			bobotSumatif: true,
			bobotAs: true
		},
		where: eq(tableMataPelajaran.kelasId, kelasKontenAktif.id),
		orderBy: asc(tableMataPelajaran.nama)
	});

	const maybeUser = user as unknown as
		{ id?: number; type?: string; mataPelajaranId?: number; pegawaiId?: number | null } | undefined;
	const guruOwnKelasIds =
		maybeUser?.type === 'user' ? Array.from(await ownedKelasIdSet(maybeUser)) : null;
	const assignedMapelIds = new Set<number>();
	let userAkses: Awaited<ReturnType<typeof getAksesMapelUser>> | null = null;

	if (
		needsMapelFilter(
			{ ...maybeUser, ownKelasIds: guruOwnKelasIds },
			kelasKontenAktif?.id ?? null
		) &&
		maybeUser?.id
	) {
		try {
			userAkses = await getAksesMapelUser(
				{
					id: maybeUser.id,
					mataPelajaranId: maybeUser.mataPelajaranId
				},
				kelasKontenAktif?.id ?? null
			);
			mapelRecords = mapelRecords.filter(
				(r) => userAkses!.ids.has(r.id) || userAkses!.names.has(normalizeText(r.nama))
			);
			for (const id of userAkses.ids) {
				assignedMapelIds.add(id);
			}
		} catch {
			// Silently handle error
		}
	}

	const mapelByName = new Map(mapelRecords.map((record) => [normalizeText(record.nama), record]));
	const mapelById = new Map(mapelRecords.map((record) => [record.id, record]));

	let assignedLocalMapelId: number | null = null;
	let assignedIsAgamaVariant = false;
	if (
		needsMapelFilter(
			{ ...maybeUser, ownKelasIds: guruOwnKelasIds },
			kelasKontenAktif?.id ?? null
		) &&
		maybeUser?.id
	) {
		if (assignedMapelIds.size > 0) {
			const firstAssignedId = Array.from(assignedMapelIds)[0];
			const found = mapelRecords.find((r) => r.id === firstAssignedId);
			if (found) {
				assignedLocalMapelId = found.id;
				const norm = normalizeText(found.nama);
				assignedIsAgamaVariant =
					norm.startsWith('pendalaman kitab suci') && norm !== normalizeText(PKS_BASE_SUBJECT);
			}
		} else if (maybeUser.mataPelajaranId) {
			try {
				const assigned = await db.query.tableMataPelajaran.findFirst({
					columns: { id: true, nama: true },
					where: eq(tableMataPelajaran.id, Number(maybeUser.mataPelajaranId))
				});
				if (assigned && assigned.nama) {
					const norm = normalizeText(assigned.nama);
					assignedIsAgamaVariant =
						norm.startsWith('pendalaman kitab suci') && norm !== normalizeText(PKS_BASE_SUBJECT);
					const found = mapelRecords.find((r) => normalizeText(r.nama) === norm);
					if (found) assignedLocalMapelId = found.id;
				} else {
					const foundById = mapelRecords.find((r) => r.id === Number(maybeUser.mataPelajaranId));
					if (foundById) assignedLocalMapelId = foundById.id;
				}
			} catch {
				// Silently handle error
			}
		}
	}

	const allowedAgamaVariants = new Set<string>();
	if (userAkses) {
		for (const option of pksMapelOptions) {
			if (option.key !== 'umum' && userAkses.names.has(normalizeText(option.name))) {
				allowedAgamaVariants.add(option.label);
			}
		}
	}

	const allowedAgamaForUser: string[] = Array.from(allowedAgamaVariants);

	let pksBaseMapel: (typeof mapelRecords)[number] | null = null;
	const pksVariantRecords: typeof mapelRecords = [];
	const regularOptions: MapelOption[] = [];

	for (const record of mapelRecords) {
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
		const exists = mapelOptions.some(
			(option) => normalizeText(option.nama) === normalizeText(PKS_BASE_SUBJECT)
		);
		if (!exists) {
			mapelOptions.unshift({ value: PKS_MAPEL_VALUE, nama: PKS_BASE_SUBJECT });
		}
	}

	const requestedValue = url.searchParams.get('mapel_id');
	let selectedMapelValue = requestedValue ?? null;

	if (selectedMapelValue) {
		const requestedId = Number(selectedMapelValue);
		if (Number.isInteger(requestedId) && requestedId > 0) {
			const requestedRecord = mapelRecords.find((r) => r.id === requestedId);
			if (requestedRecord && isPksSubject(requestedRecord.nama)) {
				selectedMapelValue = PKS_MAPEL_VALUE;
			}
		}
	}

	if (!selectedMapelValue && assignedLocalMapelId) {
		selectedMapelValue = String(assignedLocalMapelId);
	}
	if (selectedMapelValue && !mapelOptions.some((option) => option.value === selectedMapelValue)) {
		selectedMapelValue = null;
	}
	if (!selectedMapelValue && mapelOptions.length) {
		selectedMapelValue = mapelOptions[0].value;
	}

	const isPksSelected = selectedMapelValue === PKS_MAPEL_VALUE;
	const selectedMapelRecord =
		!isPksSelected && selectedMapelValue
			? (mapelRecords.find((record) => String(record.id) === selectedMapelValue) ?? null)
			: null;

	const selectedMapel = isPksSelected
		? pksBaseMapel
			? { id: pksBaseMapel.id, nama: pksBaseMapel.nama }
			: { id: null, nama: PKS_BASE_SUBJECT }
		: selectedMapelRecord
			? {
					id: selectedMapelRecord.id,
					nama: selectedMapelRecord.namaLokal?.trim() || selectedMapelRecord.nama
				}
			: null;

	const activeSemesterId = locals.sekolah?.id
		? (locals.activeSemesterId ??
			(await resolveSekolahAcademicContext(locals.sekolah.id)).activeSemesterId)
		: null;

	// Both views sort the full roster before the summary is split into pages.
	const muridRecords = urutkanPeserta(
		await db.query.tableMurid.findMany({
			columns: { id: true, nama: true, agama: true },
			where: and(
				eq(tableMurid.kelasId, kelasKontenAktif.id),
				activeSemesterId ? eq(tableMurid.semesterId, activeSemesterId) : undefined,
				muridAktifDiKelas()
			)
		})
	);

	const baseList: MuridRow[] = muridRecords.map((murid, index) => ({
		id: murid.id,
		no: index + 1,
		nama: murid.nama,
		agamaLabel: null,
		mapelId: null,
		nilaiAkhirRts: null,
		nilaiAkhirAsli: null,
		nilaiRevisi: null,
		nilaiAkhir: null,
		naLingkup: null,
		sts: null,
		sas: null,
		nilaiHref: null,
		canNilai: true,
		tpScores: {}
	}));

	const teknikList = locals.sekolah?.id
		? await db.query.tableTeknikPenilaian.findMany({
				columns: { id: true, nama: true, singkatan: true },
				where: eq(tableTeknikPenilaian.sekolahId, locals.sekolah.id),
				orderBy: [asc(tableTeknikPenilaian.urutan), asc(tableTeknikPenilaian.nama)]
			})
		: [];

	if (!selectedMapelValue) {
		return {
			meta,
			kelasKontenAktif,
			mapelList: mapelOptions,
			selectedMapelValue,
			selectedMapel,
			relevantMapelIds: [] as number[],
			daftarMurid: baseList,
			tujuanList: [],
			teknikList
		};
	}

	const pksMapelIds = [
		...pksVariantRecords.map((record) => record.id),
		...(pksBaseMapel ? [pksBaseMapel.id] : [])
	];
	const relevantMapelIds = isPksSelected
		? Array.from(new Set(pksMapelIds))
		: selectedMapelRecord
			? [selectedMapelRecord.id]
			: [];

	const muridIds = muridRecords.map((murid) => murid.id);

	const sumatifRecords =
		relevantMapelIds.length && muridIds.length
			? await queryInChunks(muridIds, (ids) =>
					db.query.tableAsesmenSumatif.findMany({
						columns: {
							muridId: true,
							mataPelajaranId: true,
							naLingkup: true,
							nilaiUts: true,
							sts: true,
							sas: true,
							nilaiAkhirAsli: true,
							nilaiRevisi: true,
							nilaiAkhir: true,
							nilaiAkhirRts: true
						},
						where: and(
							inArray(tableAsesmenSumatif.mataPelajaranId, relevantMapelIds),
							inArray(tableAsesmenSumatif.muridId, ids)
						)
					})
				)
			: [];

	const sumatifByMurid = new Map<number, Map<number, (typeof sumatifRecords)[number]>>();
	for (const record of sumatifRecords) {
		let map = sumatifByMurid.get(record.muridId);
		if (!map) {
			map = new Map();
			sumatifByMurid.set(record.muridId, map);
		}
		map.set(record.mataPelajaranId, record);
	}

	const tujuanRecords = relevantMapelIds.length
		? await db.query.tableTujuanPembelajaran.findMany({
				where: inArray(tableTujuanPembelajaran.mataPelajaranId, relevantMapelIds),
				with: {
					teknikPenilaian: true
				},
				orderBy: [asc(tableTujuanPembelajaran.id)]
			})
		: [];

	const sumatifTujuanRecords =
		relevantMapelIds.length && muridIds.length
			? await queryInChunks(muridIds, (ids) =>
					db.query.tableAsesmenSumatifTujuan.findMany({
						where: and(
							inArray(tableAsesmenSumatifTujuan.mataPelajaranId, relevantMapelIds),
							inArray(tableAsesmenSumatifTujuan.muridId, ids)
						)
					})
				)
			: [];

	const tpScoresByMurid = new Map<number, Record<number, number | null>>();
	for (const st of sumatifTujuanRecords) {
		let m = tpScoresByMurid.get(st.muridId);
		if (!m) {
			m = {};
			tpScoresByMurid.set(st.muridId, m);
		}
		m[st.tujuanPembelajaranId] = st.nilai != null ? Number(st.nilai) : null;
	}

	const tujuanList = tujuanRecords.map((t, idx) => {
		const jenisAsesmen = parseJenisAsesmen(t.jenisAsesmen);
		return {
			id: t.id,
			no: idx + 1,
			mataPelajaranId: t.mataPelajaranId,
			mapelNama: isPksSelected ? mapelById.get(t.mataPelajaranId)?.nama : undefined,
			deskripsi: t.deskripsi,
			deskripsiDiRapor: t.deskripsiDiRapor,
			lingkupMateri: t.lingkupMateri,
			// Formatif preserves raw DB bobot (0 = auto-distributed out of 100% per Lingkup Materi, matching tp-rl).
			bobotTp: t.bobotTp,
			bobot: jenisAsesmen === 'formatif' ? Number(t.bobot ?? 0) : effectiveColumnBobot(t.bobot),
			jenisAsesmen,
			teknikPenilaianId: t.teknikPenilaianId,
			teknikNama: t.teknikPenilaian?.nama ?? null,
			teknikSingkatan: t.teknikPenilaian?.singkatan ?? null
		};
	});

	const kunciNilai = relevantMapelIds.length ? await loadKunciNilai(relevantMapelIds) : new Map();
	const isTerkunci = selectedMapelRecord
		? kunciNilai.has(selectedMapelRecord.id)
		: relevantMapelIds.some((id) => kunciNilai.has(id));

	const konfigurasiSekolah = konfigurasiNilaiDariSekolah(locals.sekolah ?? null);
	const primaryMapel =
		selectedMapelRecord ?? (relevantMapelIds.length ? mapelById.get(relevantMapelIds[0]) : null);
	const primaryBobot = bobotMapelEfektif(primaryMapel, konfigurasiSekolah);

	const pickMapelIdForMurid = (muridAgama: string | null | undefined): number | null => {
		if (isPksSelected) {
			const variantName = resolvePksVariantName(muridAgama);
			if (variantName) {
				const variantRecord = mapelByName.get(normalizeText(variantName));
				if (variantRecord) {
					return variantRecord.id;
				}
			}
			return pksBaseMapel?.id ?? null;
		}
		return selectedMapelRecord?.id ?? null;
	};

	const tujuanColsByMapel = new Map<
		number,
		{
			formatif: Array<{ id: number; lingkupMateri: string; bobot: number; bobotTp: number }>;
			sumatif: Array<{ id: number; bobot: number }>;
			as: Array<{ id: number; bobot: number }>;
		}
	>();
	for (const t of tujuanList) {
		let bucket = tujuanColsByMapel.get(t.mataPelajaranId);
		if (!bucket) {
			bucket = { formatif: [], sumatif: [], as: [] };
			tujuanColsByMapel.set(t.mataPelajaranId, bucket);
		}
		if (t.jenisAsesmen === 'formatif') {
			bucket.formatif.push({
				id: t.id,
				lingkupMateri: t.lingkupMateri,
				bobot: t.bobot,
				bobotTp: t.bobotTp
			});
		} else {
			bucket[t.jenisAsesmen].push({ id: t.id, bobot: t.bobot });
		}
	}

	let needsDbRecalc = false;

	const daftarMurid: MuridRow[] = muridRecords.map((murid, index) => {
		const targetMapelId = pickMapelIdForMurid(murid.agama);
		const agamaLabel = isPksSelected
			? labelVarianUntukMurid(selectedMapel?.nama ?? '', murid.agama)
			: null;
		const sumatif = targetMapelId
			? (sumatifByMurid.get(murid.id)?.get(targetMapelId) ?? null)
			: null;

		const canAccess = (() => {
			if (!maybeUser || maybeUser.type !== 'user') return true;
			if (kelasKontenAktif?.id != null && guruOwnKelasIds?.includes(kelasKontenAktif.id))
				return true;

			if (isPksSelected && allowedAgamaVariants.size > 0) {
				const label = labelVarianUntukMurid(selectedMapel?.nama ?? '', murid.agama);
				return !!label && allowedAgamaVariants.has(label);
			}

			if (!assignedIsAgamaVariant) return true;
			if (!assignedLocalMapelId) return false;
			return targetMapelId === assignedLocalMapelId;
		})();

		if (!canAccess) {
			return {
				id: murid.id,
				no: index + 1,
				nama: murid.nama,
				agamaLabel,
				mapelId: targetMapelId,
				nilaiAkhirRts: null,
				nilaiAkhirAsli: null,
				nilaiRevisi: null,
				nilaiAkhir: null,
				naLingkup: null,
				sts: null,
				sas: null,
				nilaiHref: null,
				canNilai: false,
				diisiUserLain: true,
				tpScores: {}
			};
		}

		const muridTpScores = tpScoresByMurid.get(murid.id) ?? {};
		const mapelCols = targetMapelId
			? (tujuanColsByMapel.get(targetMapelId) ?? { formatif: [], sumatif: [], as: [] })
			: { formatif: [], sumatif: [], as: [] };

		const effectiveNaLingkup =
			mapelCols.formatif.length > 0
				? computeLingkupWeightedAverage(mapelCols.formatif, (tpId) => muridTpScores[tpId])
				: (sumatif?.naLingkup ?? null);
		const effectiveSts =
			mapelCols.sumatif.length > 0
				? hitungRataBerbobot(
						mapelCols.sumatif.map((c) => ({ nilai: muridTpScores[c.id], bobot: c.bobot }))
					)
				: (sumatif?.sts ?? null);
		const effectiveSas =
			mapelCols.as.length > 0
				? hitungRataBerbobot(
						mapelCols.as.map((c) => ({ nilai: muridTpScores[c.id], bobot: c.bobot }))
					)
				: (sumatif?.sas ?? null);

		if (
			sumatif &&
			((sumatif.naLingkup ?? null) !== effectiveNaLingkup ||
				(sumatif.sts ?? null) !== effectiveSts ||
				(sumatif.sas ?? null) !== effectiveSas)
		) {
			needsDbRecalc = true;
		}

		const studentMapel = targetMapelId ? mapelById.get(targetMapelId) : primaryMapel;
		const studentBobot = bobotMapelEfektif(studentMapel, konfigurasiSekolah);
		const nilaiUts = sumatif?.nilaiUts ?? null;
		const plan = studentBobot.bobotAkhir.pengaturanSts;
		const computedAsli = hitungNilaiAkhirSumatif(
			{ nilaiUts, naLingkup: effectiveNaLingkup, sts: effectiveSts, sas: effectiveSas },
			studentBobot.bobotAkhir
		);
		const revisi = sumatif?.nilaiRevisi ?? null;
		const efektifAkhir = nilaiEfektifAkhir(computedAsli, revisi);
		const raw = { naLingkup: effectiveNaLingkup, sts: effectiveSts, nilaiUts };
		const mid = plan ? midScores(plan, raw, mapelCols, (id) => muridTpScores[id]) : raw;
		const computedRts = plan
			? weightedSts(mid, plan.tengah)
			: hitungNilaiAkhirRts(raw, studentBobot.bobotRts);
		return {
			id: murid.id,
			no: index + 1,
			nama: murid.nama,
			agamaLabel,
			mapelId: targetMapelId,
			nilaiUts,
			fRts: mid.naLingkup ?? null,
			sRts: mid.sts ?? null,
			nilaiAkhirRts: formatScore(computedRts),
			nilaiAkhirAsli: formatScore(computedAsli),
			nilaiRevisi: formatScore(revisi),
			nilaiAkhir: formatScore(efektifAkhir),
			naLingkup: formatScore(effectiveNaLingkup),
			sts: formatScore(effectiveSts),
			sas: formatScore(effectiveSas),
			nilaiHref:
				targetMapelId && canAccess
					? `/asesmen-sumatif/formulir-asesmen?kelas=${kelasKontenAktif.id}&murid_id=${murid.id}&mapel_id=${targetMapelId}`
					: null,
			canNilai: Boolean(canAccess),
			tpScores: muridTpScores
		};
	});

	// Opening the login reminder must not trigger grade changes.
	if (
		needsDbRecalc &&
		relevantMapelIds.length > 0 &&
		!isTerkunci &&
		url.searchParams.get('fokus') !== 'sumatif'
	) {
		await recalcMapelSumatifScores(relevantMapelIds, locals.sekolah ?? null);
	}

	return {
		meta,
		kelasKontenAktif,
		mapelList: mapelOptions,
		selectedMapelValue,
		selectedMapel,
		relevantMapelIds,
		daftarMurid,
		tujuanList,
		teknikList,
		kkm: selectedMapelRecord?.kkm ?? 75,
		isTerkunci,
		draftKey:
			locals.user && !locals.impersonator && locals.sekolah && activeSemesterId
				? `erapor:sumatif-draft:v1:${locals.user.id}:${locals.sekolah.id}:${activeSemesterId}:${kelasKontenAktif.id}:${selectedMapelValue}`
				: null,
		bobotPerMapel: Object.fromEntries(
			relevantMapelIds.map((id) => [
				id,
				{
					...bobotMapelEfektif(mapelById.get(id), konfigurasiSekolah).bobotAkhir,
					legacy: bobotMapelEfektif(
						{ ...mapelById.get(id), pengaturanSts: null },
						konfigurasiSekolah
					).bobotAkhir
				}
			])
		),
		sumatifWeights: {
			pengaturanSts: primaryBobot.bobotAkhir.pengaturanSts,
			uts: primaryBobot.bobotAkhir.uts,
			merdeka: primaryBobot.bobotAkhir.merdeka,
			lingkup: primaryBobot.bobotAkhir.lingkup,
			sts: primaryBobot.bobotAkhir.sts,
			sas: primaryBobot.bobotAkhir.sas,
			isCustom: primaryBobot.isCustom,
			sekolahDefault: konfigurasiSekolah.bobotAkhir,
			rts: primaryBobot.bobotRts
		},
		allowedAgamaForUser
	};
}

type BulkNilaiItem = { muridId: number; mapelId: number };

function parseBulkItems(raw: FormDataEntryValue | null): BulkNilaiItem[] {
	let parsed: unknown;
	try {
		parsed = JSON.parse(String(raw ?? '[]'));
	} catch {
		return [];
	}
	if (!Array.isArray(parsed)) return [];
	const seen = new Set<string>();
	const items: BulkNilaiItem[] = [];
	for (const entry of parsed) {
		const record = entry as { muridId?: unknown; mapelId?: unknown } | null;
		const muridId = Number(record?.muridId);
		const mapelId = Number(record?.mapelId);
		if (!Number.isInteger(muridId) || muridId <= 0) continue;
		if (!Number.isInteger(mapelId) || mapelId <= 0) continue;
		const key = `${muridId}|${mapelId}`;
		if (seen.has(key)) continue;
		seen.add(key);
		items.push({ muridId, mapelId });
	}
	return items;
}

const BULK_KOMPONEN_LABEL: Record<'lingkup' | 'sts' | 'uts' | 'sas', string> = {
	lingkup: 'Formatif (F)',
	sts: 'Sumatif (S)',
	uts: 'Sumatif Tengah Semester (STS)',
	sas: 'Sumatif AS (AS)'
};

export const actions = {
	riwayatNilai: async ({ request, locals }) => {
		if (!locals.user || !isAuthorizedUser(['input_nilai_asesmen_sumatif'], locals.user))
			return fail(403, { fail: 'Akses penilaian diperlukan.' });
		const form = await request.formData();
		const mapelIds = form.getAll('mapelId').map(Number);
		const auth = await assertCanEditMapels(locals, mapelIds, false);
		if (auth.error) return auth.error;
		if (!auth.activeSemesterId) return fail(400, { fail: 'Semester belum dipilih.' });
		const scope = and(
			eq(history.sekolahId, auth.sekolahId),
			eq(history.semesterId, auth.activeSemesterId),
			inArray(
				history.mapelId,
				auth.mapelRows.map((m) => m.id)
			),
			inArray(history.kelasId, [...auth.kelasById.keys()])
		);
		const group = String(form.get('kelompok') ?? '');
		if (!group) {
			const cursor = Number(form.get('sebelum'));
			const id = sql<number>`max(${history.id})`;
			const list = await db
				.select({
					id,
					kelompok: history.kelompok,
					sumber: history.sumber,
					aktor: history.aktor,
					waktu: history.createdAt,
					jumlah: sql<number>`count(*)`
				})
				.from(history)
				.where(scope)
				.groupBy(history.kelompok)
				.having(cursor > 0 ? sql`${id} < ${cursor}` : undefined)
				.orderBy(desc(id))
				.limit(15);
			return { list };
		}
		const entries = await db
			.select({ item: history, nama: tableMurid.nama })
			.from(history)
			.innerJoin(
				tableMurid,
				and(
					eq(tableMurid.id, history.muridId),
					eq(tableMurid.sekolahId, history.sekolahId),
					eq(tableMurid.semesterId, history.semesterId),
					eq(tableMurid.kelasId, history.kelasId)
				)
			)
			.where(and(scope, eq(history.kelompok, group)))
			.orderBy(tableMurid.nama);
		return {
			rows: entries.map(({ item, nama }) => ({
				id: item.id,
				nama,
				mapel: auth.mapelById.get(item.mapelId)!.nama,
				lama: (JSON.parse(item.sebelum) as Snapshot).nilai?.nilaiAkhir ?? null,
				baru: (JSON.parse(item.sesudah) as Snapshot).nilai?.nilaiAkhir ?? null,
				rincian: JSON.parse(item.rincian) as PerubahanNilai['rincian']
			}))
		};
	},
	pulihkanNilai: async ({ request, locals }) => {
		if (!locals.user || !isAuthorizedUser(['input_nilai_asesmen_sumatif'], locals.user))
			return fail(403, { fail: 'Akses penilaian diperlukan.' });
		const form = await request.formData();
		const group = String(form.get('kelompok') ?? '');
		const ids = [...new Set(form.getAll('id').map(Number))];
		if (
			!group ||
			!ids.length ||
			ids.length > 500 ||
			ids.some((i) => !Number.isSafeInteger(i) || i <= 0)
		)
			return fail(400, { fail: 'Pilih 1–500 perubahan.' });
		const auth = await assertCanEditMapels(locals, form.getAll('mapelId').map(Number));
		if (auth.error) return auth.error;
		if (!auth.activeSemesterId) return fail(400, { fail: 'Pilih semester.' });
		const entries = await db
			.select()
			.from(history)
			.where(
				and(
					eq(history.sekolahId, auth.sekolahId),
					eq(history.semesterId, auth.activeSemesterId),
					eq(history.kelompok, group),
					inArray(history.id, ids),
					inArray(
						history.mapelId,
						auth.mapelRows.map((m) => m.id)
					)
				)
			);
		if (
			entries.length !== ids.length ||
			entries.some((e) => auth.mapelById.get(e.mapelId)?.kelasId !== e.kelasId)
		)
			return fail(409, { fail: 'Riwayat tidak cocok dengan kelas ini.' });
		try {
			await saveGradeChanges({
				sekolahId: auth.sekolahId,
				semesterId: auth.activeSemesterId,
				user: locals.user,
				sumber: 'pulihkan',
				patches: entries.map((e) => ({
					muridId: e.muridId,
					mapelId: e.mapelId,
					nilai: null,
					restore: { expected: e.sesudah, target: JSON.parse(e.sebelum) }
				}))
			});
		} catch (e) {
			if (isHttpError(e)) return fail(e.status, { fail: e.body.message });
			throw e;
		}
		await Promise.all(
			[...new Set(entries.map((e) => e.kelasId))].map((id) =>
				markRekapKelasStale(id, auth.activeSemesterId!)
			)
		);
		await catatAudit({
			sekolahId: auth.sekolahId,
			userId: locals.user.id,
			aktor: locals.user.username,
			aksi: 'update_nilai',
			entitas: 'asesmen_sumatif',
			ringkasan: 'Pulihkan ' + entries.length + ' baris nilai',
			detail: { kelompok: group, riwayat: ids }
		});
		return { message: 'Berhasil memulihkan ' + entries.length + ' baris nilai.' };
	},
	generateSumatif: async ({ request, locals }) => {
		if (!locals.user || !isAuthorizedUser(['input_nilai_asesmen_sumatif'], locals.user))
			return fail(403, { fail: 'Anda tidak memiliki akses ke penilaian.' });
		const form = await request.formData();
		const mapelId = Number(form.get('mapelId'));
		const tpIds = [
			...new Set(
				form
					.getAll('tpId')
					.map(Number)
					.filter((id) => id !== 0)
			)
		];
		const teknikId = Number(form.get('teknikId') || 0);
		const lingkup = String(form.get('lingkup') ?? '').trim();
		const fokus = String(form.get('fokus') ?? '').trim();
		if (
			!Number.isSafeInteger(teknikId) ||
			teknikId < 0 ||
			tpIds.some((n) => !Number.isSafeInteger(n) || n <= 0) ||
			tpIds.length > 400 ||
			!Number.isSafeInteger(mapelId) ||
			mapelId <= 0 ||
			lingkup.length > 250 ||
			fokus.length > 1500
		)
			return fail(400, { fail: 'Periksa kembali mata pelajaran, lingkup, dan acuan asesmen.' });
		const auth = await assertCanEditMapels(locals as ActionLocals, [mapelId]);
		if (auth.error) return auth.error;
		const [mapel] = auth.mapelRows;
		const [settings, tujuan, teknik] = await Promise.all([
			getAiSettings(locals.user),
			db.query.tableTujuanPembelajaran.findMany({
				columns: { deskripsi: true, lingkupMateri: true },
				where: and(
					eq(tableTujuanPembelajaran.mataPelajaranId, mapelId),
					eq(tableTujuanPembelajaran.jenisAsesmen, 'formatif'),
					tpIds.length ? inArray(tableTujuanPembelajaran.id, tpIds) : undefined
				),
				orderBy: asc(tableTujuanPembelajaran.id)
			}),
			db.query.tableTeknikPenilaian.findMany({
				columns: { id: true, nama: true, singkatan: true },
				where: and(
					eq(tableTeknikPenilaian.sekolahId, auth.sekolahId),
					teknikId ? eq(tableTeknikPenilaian.id, teknikId) : undefined
				),
				orderBy: asc(tableTeknikPenilaian.urutan)
			})
		]);
		if ((tpIds.length && tujuan.length !== tpIds.length) || (teknikId && !teknik.length))
			return fail(400, {
				fail: 'TP atau teknik penilaian tidak tersedia untuk mata pelajaran ini.'
			});
		if (!settings)
			return fail(400, { fail: 'AI belum aktif. Minta admin mengatur kunci API di Pengaturan.' });
		if (!tujuan.length && !fokus)
			return fail(400, { fail: 'Tulis materi yang ingin dinilai sebagai acuan AI.' });
		const acuan = tujuan.map((t) => [t.lingkupMateri, t.deskripsi].filter(Boolean).join(' — '));
		if (acuan.join('\n').length > 12000)
			return fail(400, { fail: 'Daftar TP terlalu panjang. Pilih lebih sedikit TP acuan.' });
		try {
			const saran = await generateDeskripsiSumatif(settings, {
				mapel: mapel.nama,
				fase: auth.kelasById.get(mapel.kelasId)?.fase ?? null,
				kelas: auth.kelasById.get(mapel.kelasId)?.nama ?? null,
				lingkup,
				teknik,
				tujuan: acuan,
				fokus
			});
			if (!saran.length)
				return fail(502, {
					fail: 'AI belum menghasilkan deskripsi yang sesuai. Perjelas materi lalu coba lagi.'
				});
			return { saran };
		} catch (err) {
			const { status } = formatAiApiError(err);
			return fail(status, {
				fail:
					status === 429
						? 'AI sedang sibuk. Coba lagi dalam beberapa saat.'
						: 'Gagal membuat deskripsi. Coba lagi atau isi deskripsi secara manual.'
			});
		}
	},
	/**
	 * Simpan seluruh nilai matriks terpadu satu kelas (Formatif F, Sumatif S,
	 * Sumatif AS, dan kolom Revisi).
	 */
	simpanMatriks: async ({ request, locals }) => {
		await ensureAsesmenSumatifSchema();

		const formData = await request.formData();
		const payloadRaw = formData.get('payload');
		if (!payloadRaw) return fail(400, { fail: 'Data nilai kosong.' });

		let rows: Array<{
			muridId: number;
			mapelId: number;
			tpScores?: Record<string, number | null>;
			nilaiUts?: number | null;
			legacySts?: number | null;
			legacySas?: number | null;
			sts?: number | null;
			sas?: number | null;
			nilaiRevisi?: number | null;
		}>;
		try {
			rows = JSON.parse(String(payloadRaw));
		} catch {
			return fail(400, { fail: 'Format data matriks tidak valid.' });
		}

		if (!Array.isArray(rows) || !rows.length) {
			return fail(400, { fail: 'Pilih minimal satu murid untuk disimpan.' });
		}
		if (rows.length > 300) {
			return fail(400, { fail: 'Simpan matriks dibatasi 300 baris per permintaan.' });
		}

		const uniqueMapelIds = [...new Set(rows.map((r) => r.mapelId).filter(Boolean))];
		const auth = await assertCanEditMapels(locals as ActionLocals, uniqueMapelIds);
		if (auth.error) return auth.error;

		const konfigurasiSekolah = konfigurasiNilaiDariSekolah(locals.sekolah ?? null);

		const tujuanRows = await queryInChunks(uniqueMapelIds, (ids) =>
			db
				.select({
					id: tableTujuanPembelajaran.id,
					mataPelajaranId: tableTujuanPembelajaran.mataPelajaranId,
					lingkupMateri: tableTujuanPembelajaran.lingkupMateri,
					jenisAsesmen: tableTujuanPembelajaran.jenisAsesmen,
					bobot: tableTujuanPembelajaran.bobot,
					bobotTp: tableTujuanPembelajaran.bobotTp
				})
				.from(tableTujuanPembelajaran)
				.where(inArray(tableTujuanPembelajaran.mataPelajaranId, ids))
				.orderBy(asc(tableTujuanPembelajaran.id))
		);

		const tujuanByMapel = new Map<
			number,
			{
				allIds: Set<number>;
				formatif: Array<{ id: number; lingkupMateri: string; bobot: number; bobotTp: number }>;
				sumatif: Array<{ id: number; bobot: number }>;
				as: Array<{ id: number; bobot: number }>;
			}
		>();
		for (const t of tujuanRows) {
			let bucket = tujuanByMapel.get(t.mataPelajaranId);
			if (!bucket) {
				bucket = { allIds: new Set(), formatif: [], sumatif: [], as: [] };
				tujuanByMapel.set(t.mataPelajaranId, bucket);
			}
			bucket.allIds.add(t.id);
			const jenis = parseJenisAsesmen(t.jenisAsesmen);
			if (jenis === 'formatif') {
				bucket.formatif.push({
					id: t.id,
					lingkupMateri: t.lingkupMateri ?? '',
					bobot: t.bobot ?? 0,
					bobotTp: t.bobotTp
				});
			} else {
				bucket[jenis].push({ id: t.id, bobot: t.bobot ?? 0 });
			}
		}

		const uniqueMuridIds = [...new Set(rows.map((r) => r.muridId).filter(Boolean))];
		const validMuridRows = uniqueMuridIds.length
			? await queryInChunks(uniqueMuridIds, (mIds) =>
					db
						.select({ id: tableMurid.id, kelasId: tableMurid.kelasId })
						.from(tableMurid)
						.where(
							and(
								eq(tableMurid.sekolahId, auth.sekolahId),
								auth.activeSemesterId
									? eq(tableMurid.semesterId, auth.activeSemesterId)
									: undefined,
								inArray(tableMurid.id, mIds)
							)
						)
				)
			: [];
		const muridKelasById = new Map(validMuridRows.map((m) => [m.id, m.kelasId]));

		const touchedKelasIds = new Set<number>();
		const patches: GradePatch[] = [];
		for (const row of rows) {
			const muridId = Number(row.muridId);
			const mapelId = Number(row.mapelId);
			if (
				!Number.isInteger(muridId) ||
				!Number.isInteger(mapelId) ||
				muridId <= 0 ||
				mapelId <= 0
			) {
				continue;
			}

			const mapel = auth.mapelById.get(mapelId);
			if (!mapel) continue;
			if (muridKelasById.get(muridId) !== mapel.kelasId) continue;
			touchedKelasIds.add(mapel.kelasId);

			const cols = tujuanByMapel.get(mapelId) ?? {
				allIds: new Set<number>(),
				formatif: [],
				sumatif: [],
				as: []
			};
			const parsedScores = new Map<number, number>();
			const tp: Record<number, number | null> = {};
			for (const [tpIdStr, scoreRaw] of Object.entries(row.tpScores ?? {})) {
				const tpId = Number(tpIdStr);
				if (!Number.isInteger(tpId) || !cols.allIds.has(tpId)) continue;
				const score = sanitizeScore(scoreRaw);
				tp[tpId] = score;
				if (score != null) parsedScores.set(tpId, score);
			}

			const naLingkup =
				cols.formatif.length > 0
					? computeLingkupWeightedAverage(cols.formatif, (tpId) => parsedScores.get(tpId))
					: null;

			const sts =
				cols.sumatif.length > 0
					? hitungRataBerbobot(
							cols.sumatif.map((c) => ({ nilai: parsedScores.get(c.id), bobot: c.bobot }))
						)
					: sanitizeScore(row.legacySts !== undefined ? row.legacySts : row.sts);

			const sas =
				cols.as.length > 0
					? hitungRataBerbobot(
							cols.as.map((c) => ({ nilai: parsedScores.get(c.id), bobot: c.bobot }))
						)
					: sanitizeScore(row.legacySas !== undefined ? row.legacySas : row.sas);

			const stsEnabled = !!mapel.pengaturanSts;
			if (stsEnabled !== (row.nilaiUts !== undefined))
				return fail(409, { fail: 'Pengaturan STS berubah. Muat ulang halaman sebelum menyimpan.' });
			if (
				row.nilaiUts != null &&
				(typeof row.nilaiUts !== 'number' ||
					!Number.isFinite(row.nilaiUts) ||
					row.nilaiUts < 0 ||
					row.nilaiUts > 100)
			)
				return fail(400, { fail: 'Nilai STS harus 0 sampai 100.' });
			const mapelBobot = bobotMapelEfektif(mapel, konfigurasiSekolah);
			const nilaiAkhirAsli = hitungNilaiAkhirSumatif(
				{ naLingkup, sts, sas },
				mapelBobot.bobotAkhir
			);
			const nilaiRevisi = sanitizeScore(row.nilaiRevisi);
			const nilaiAkhir = nilaiEfektifAkhir(nilaiAkhirAsli, nilaiRevisi);
			const nilaiAkhirRts = hitungNilaiAkhirRts({ naLingkup, sts }, mapelBobot.bobotRts);

			patches.push({
				muridId,
				mapelId,
				tp,
				nilai: {
					...(stsEnabled ? { nilaiUts: sanitizeScore(row.nilaiUts) } : {}),
					naLingkup,
					sts,
					sas,
					nilaiAkhirAsli,
					nilaiRevisi,
					nilaiAkhir,
					nilaiAkhirRts
				}
			});
		}
		const tersimpan = patches.length;
		if (tersimpan > 0) {
			await saveGradeChanges({
				sekolahId: auth.sekolahId,
				semesterId: auth.activeSemesterId,
				user: locals.user!,
				sumber: 'manual',
				patches
			});
			await catatAudit({
				sekolahId: auth.sekolahId,
				userId: locals.user?.id,
				aktor: locals.user?.username,
				aksi: 'update_nilai',
				entitas: 'asesmen_sumatif',
				ringkasan: 'Simpan nilai dari tabel Asesmen Sumatif',
				detail: { tersimpan }
			});
		}

		for (const kId of touchedKelasIds) {
			const kelas = auth.kelasById.get(kId);
			if (kelas?.semesterId) {
				await markRekapKelasStale(kId, kelas.semesterId);
			}
		}

		return {
			success: true,
			tersimpan,
			message: `Berhasil menyimpan ${tersimpan} nilai.`
		};
	},

	/**
	 * Tambah kolom asesmen baru pada kelompok Formatif (F), Sumatif (S), atau Sumatif AS (AS).
	 * Jika kelompok S/AS baru pertama kali punya kolom dinamis namun sebelumnya sudah ada nilai
	 * legacy `sts`/`sas`, nilai lama otomatis dipindahkan agar tidak hilang.
	 */
	tambahKolom: async ({ request, locals }) => {
		await ensureAsesmenSumatifSchema();
		const formData = await request.formData();

		const mapelId = Number(formData.get('mapelId'));
		const jenisAsesmen = parseJenisAsesmen(formData.get('jenisAsesmen'));
		const lingkupMateri = String(formData.get('lingkupMateri') ?? '').trim();
		const bobotEntry = formData.get('bobot');
		const bobotText = bobotEntry != null ? String(bobotEntry).trim().replace(',', '.') : '';
		const bobotRaw =
			jenisAsesmen === 'formatif'
				? bobotText === ''
					? 0
					: Number(bobotText)
				: Number(bobotText || '1');
		const teknikRaw = formData.get('teknikPenilaianId');
		const teknikPenilaianId =
			teknikRaw && Number.isInteger(Number(teknikRaw)) && Number(teknikRaw) > 0
				? Number(teknikRaw)
				: null;
		const materializeLegacy = String(formData.get('materializeLegacy') ?? '') === '1';

		if (!Number.isInteger(mapelId) || mapelId <= 0) {
			return fail(400, { fail: 'Pilih mata pelajaran terlebih dahulu.' });
		}
		if (jenisAsesmen === 'formatif') {
			if (!Number.isFinite(bobotRaw) || bobotRaw < 0 || bobotRaw > 100) {
				return fail(400, { fail: 'Bobot lingkup materi harus antara 0 sampai 100%.' });
			}
		} else if (!Number.isFinite(bobotRaw) || bobotRaw <= 0 || bobotRaw > 100) {
			return fail(400, { fail: 'Bobot kolom harus lebih dari 0 (maksimal 100).' });
		}

		const auth = await assertCanEditMapels(locals as ActionLocals, [mapelId]);
		if (auth.error) return auth.error;
		const description = await resolveColumnDescription(
			locals.sekolah!.id,
			jenisAsesmen,
			teknikPenilaianId,
			formData
		);
		if (!('deskripsi' in description)) return description;
		const { deskripsi, deskripsiDiRapor } = description;

		const defaultLabel =
			jenisAsesmen === 'sumatif' ? 'Sumatif' : jenisAsesmen === 'as' ? 'AS' : 'Formatif';
		const finalLabel = lingkupMateri || defaultLabel;
		const nowIso = new Date().toISOString();

		let bobot = Math.round(bobotRaw * 100) / 100;
		if (jenisAsesmen === 'formatif' && bobotText === '') {
			const existingRows = await db
				.select({
					lingkupMateri: tableTujuanPembelajaran.lingkupMateri,
					bobot: tableTujuanPembelajaran.bobot,
					jenisAsesmen: tableTujuanPembelajaran.jenisAsesmen
				})
				.from(tableTujuanPembelajaran)
				.where(eq(tableTujuanPembelajaran.mataPelajaranId, mapelId));
			const targetKey = normalizeLingkupKey(finalLabel);
			const sibling = existingRows.find(
				(row) =>
					parseJenisAsesmen(row.jenisAsesmen) === 'formatif' &&
					normalizeLingkupKey(row.lingkupMateri) === targetKey
			);
			bobot = sibling ? Number(sibling.bobot ?? 0) : 0;
		}

		// Cek migrasi nilai legacy STS / SAS bila kolom S / AS masih 0 di tujuan_pembelajaran.
		if (jenisAsesmen === 'sumatif' || jenisAsesmen === 'as') {
			const existingGroupCols = await db
				.select({ id: tableTujuanPembelajaran.id })
				.from(tableTujuanPembelajaran)
				.where(
					and(
						eq(tableTujuanPembelajaran.mataPelajaranId, mapelId),
						eq(tableTujuanPembelajaran.jenisAsesmen, jenisAsesmen)
					)
				);

			if (existingGroupCols.length === 0) {
				const legacyRows = await db
					.select({
						muridId: tableAsesmenSumatif.muridId,
						sts: tableAsesmenSumatif.sts,
						sas: tableAsesmenSumatif.sas
					})
					.from(tableAsesmenSumatif)
					.where(eq(tableAsesmenSumatif.mataPelajaranId, mapelId));

				const populatedLegacy = legacyRows
					.map((r) => ({
						muridId: r.muridId,
						score: jenisAsesmen === 'sumatif' ? r.sts : r.sas
					}))
					.filter((r): r is { muridId: number; score: number } => r.score != null);

				if (materializeLegacy) {
					const [inserted] = await db
						.insert(tableTujuanPembelajaran)
						.values({
							mataPelajaranId: mapelId,
							lingkupMateri: finalLabel,
							deskripsi,
							bobot,
							jenisAsesmen,
							teknikPenilaianId,
							createdAt: nowIso,
							updatedAt: nowIso
						})
						.returning({ id: tableTujuanPembelajaran.id });

					if (inserted && populatedLegacy.length > 0) {
						for (const item of populatedLegacy) {
							await db
								.insert(tableAsesmenSumatifTujuan)
								.values({
									muridId: item.muridId,
									mataPelajaranId: mapelId,
									tujuanPembelajaranId: inserted.id,
									nilai: item.score,
									createdAt: nowIso,
									updatedAt: nowIso
								})
								.onConflictDoUpdate({
									target: [
										tableAsesmenSumatifTujuan.muridId,
										tableAsesmenSumatifTujuan.tujuanPembelajaranId
									],
									set: { nilai: item.score, updatedAt: nowIso }
								});
						}
					}

					await recalcMapelSumatifScores([mapelId], locals.sekolah ?? null);
					return {
						success: true,
						id: inserted?.id ?? null,
						message: 'Kolom penilaian berhasil diperbarui.'
					};
				}

				// Tambah kolom baru ketika sudah ada nilai legacy: amankan nilai legacy di kolom 1 dulu.
				if (populatedLegacy.length > 0) {
					const [preserved] = await db
						.insert(tableTujuanPembelajaran)
						.values({
							mataPelajaranId: mapelId,
							lingkupMateri: jenisAsesmen === 'sumatif' ? 'Sumatif 1' : 'AS 1',
							deskripsi:
								jenisAsesmen === 'sumatif' ? 'Sumatif lingkup materi' : 'Sumatif Akhir Semester',
							bobot: 1,
							jenisAsesmen,
							createdAt: nowIso,
							updatedAt: nowIso
						})
						.returning({ id: tableTujuanPembelajaran.id });

					if (preserved) {
						for (const item of populatedLegacy) {
							await db.insert(tableAsesmenSumatifTujuan).values({
								muridId: item.muridId,
								mataPelajaranId: mapelId,
								tujuanPembelajaranId: preserved.id,
								nilai: item.score,
								createdAt: nowIso,
								updatedAt: nowIso
							});
						}
					}
				}
			}
		}

		const [created] = await db
			.insert(tableTujuanPembelajaran)
			.values({
				mataPelajaranId: mapelId,
				lingkupMateri: finalLabel,
				deskripsi,
				deskripsiDiRapor,
				bobot,
				jenisAsesmen,
				teknikPenilaianId,
				createdAt: nowIso,
				updatedAt: nowIso
			})
			.returning({ id: tableTujuanPembelajaran.id });

		if (jenisAsesmen === 'formatif' && bobotText !== '') {
			await syncFormatifLingkupBobot(mapelId, finalLabel, bobot, nowIso);
		}

		await recalcMapelSumatifScores([mapelId], locals.sekolah ?? null);

		return {
			success: true,
			id: created?.id ?? null,
			message: 'Kolom penilaian berhasil ditambahkan.'
		};
	},

	/**
	 * Ubah detail atau bobot satu kolom penilaian langsung dari header matriks.
	 */
	ubahKolom: async ({ request, locals }) => {
		await ensureAsesmenSumatifSchema();
		const formData = await request.formData();

		const id = Number(formData.get('id'));
		if (!Number.isInteger(id) || id <= 0) {
			return fail(400, { fail: 'Kolom penilaian tidak valid.' });
		}

		const existing = await db.query.tableTujuanPembelajaran.findFirst({
			where: eq(tableTujuanPembelajaran.id, id)
		});
		if (!existing) {
			return fail(404, { fail: 'Kolom penilaian tidak ditemukan.' });
		}

		const auth = await assertCanEditMapels(locals as ActionLocals, [existing.mataPelajaranId]);
		if (auth.error) return auth.error;

		const existingJenis = parseJenisAsesmen(existing.jenisAsesmen);
		const bobotEntry = formData.get('bobot');
		const hasExplicitBobot = bobotEntry !== null && String(bobotEntry).trim() !== '';

		let roundedBobot = Number(existing.bobot ?? 0);
		if (existingJenis === 'formatif') {
			if (hasExplicitBobot) {
				const bobotRaw = Number(String(bobotEntry).trim().replace(',', '.'));
				if (!Number.isFinite(bobotRaw) || bobotRaw < 0 || bobotRaw > 100) {
					return fail(400, { fail: 'Bobot lingkup materi harus antara 0 sampai 100%.' });
				}
				roundedBobot = Math.round(bobotRaw * 100) / 100;
			}
		} else {
			const bobotRaw = Number(
				String(bobotEntry ?? effectiveColumnBobot(existing.bobot)).replace(',', '.')
			);
			if (!Number.isFinite(bobotRaw) || bobotRaw <= 0 || bobotRaw > 100) {
				return fail(400, { fail: 'Bobot kolom harus lebih dari 0 (maksimal 100).' });
			}
			roundedBobot = Math.round(bobotRaw * 100) / 100;
		}

		const lingkupRaw = formData.get('lingkupMateri');
		const teknikRaw = formData.get('teknikPenilaianId');

		const lingkupMateri =
			lingkupRaw != null
				? String(lingkupRaw).trim() || existing.lingkupMateri
				: existing.lingkupMateri;

		const teknikPenilaianId =
			teknikRaw !== null
				? Number.isInteger(Number(teknikRaw)) && Number(teknikRaw) > 0
					? Number(teknikRaw)
					: null
				: existing.teknikPenilaianId;
		const description = await resolveColumnDescription(
			locals.sekolah!.id,
			existingJenis,
			teknikPenilaianId,
			formData,
			existing
		);
		if (!('deskripsi' in description)) return description;

		const nowIso = new Date().toISOString();

		await db
			.update(tableTujuanPembelajaran)
			.set({
				lingkupMateri,
				...description,
				bobot: roundedBobot,
				teknikPenilaianId,
				updatedAt: nowIso
			})
			.where(eq(tableTujuanPembelajaran.id, id));

		if (existingJenis === 'formatif' && hasExplicitBobot) {
			await syncFormatifLingkupBobot(existing.mataPelajaranId, lingkupMateri, roundedBobot, nowIso);
		}

		// Narrative-only edits must not rewrite grades or their revision history.
		if (
			hasExplicitBobot ||
			lingkupMateri !== existing.lingkupMateri ||
			roundedBobot !== existing.bobot
		) {
			await recalcMapelSumatifScores([existing.mataPelajaranId], locals.sekolah ?? null);
		}

		return {
			success: true,
			message: 'Kolom penilaian berhasil diperbarui.'
		};
	},

	ubahBobotTp: async ({ request, locals }) => {
		await ensureAsesmenSumatifSchema();
		const form = await request.formData();
		const mapelId = Number(form.get('mapelId'));
		const targetId = Number(form.get('tpId'));
		if (
			!Number.isSafeInteger(mapelId) ||
			mapelId <= 0 ||
			!Number.isSafeInteger(targetId) ||
			targetId <= 0
		) {
			return fail(400, { fail: 'Mata pelajaran atau TP tidak valid.' });
		}
		const auth = await assertCanEditMapels(locals as ActionLocals, [mapelId]);
		if (auth.error) return auth.error;

		const inputs = [];
		for (const [key, value] of form) {
			if (!key.startsWith('tp.')) continue;
			if (typeof value !== 'string') return fail(400, { fail: 'Bobot TP tidak valid.' });
			inputs.push({ id: Number(key.slice(3)), value });
		}
		const result = parseTpWeights(inputs);
		if (result.error !== null) return fail(400, { fail: result.error });
		const { weights } = result;

		const saved = await db.transaction(async (tx) => {
			const rows = await tx.query.tableTujuanPembelajaran.findMany({
				columns: { id: true, lingkupMateri: true, jenisAsesmen: true, bobotTp: true },
				where: eq(tableTujuanPembelajaran.mataPelajaranId, mapelId)
			});
			const formatif = rows.filter((row) => parseJenisAsesmen(row.jenisAsesmen) === 'formatif');
			const target = formatif.find((row) => row.id === targetId);
			if (!target) return false;
			const key = normalizeLingkupKey(target.lingkupMateri);
			const group = formatif.filter((row) => normalizeLingkupKey(row.lingkupMateri) === key);
			if (group.length !== weights.size || group.some((row) => !weights.has(row.id))) return false;

			const changes = new Map<number, number[]>();
			for (const row of group) {
				const weight = weights.get(row.id)!;
				if (weight === row.bobotTp) continue;
				const ids = changes.get(weight) ?? [];
				ids.push(row.id);
				changes.set(weight, ids);
			}
			const updatedAt = new Date().toISOString();
			for (const [bobotTp, ids] of changes) {
				await tx
					.update(tableTujuanPembelajaran)
					.set({ bobotTp, updatedAt })
					.where(inArray(tableTujuanPembelajaran.id, ids));
			}
			return true;
		});
		if (!saved)
			return fail(409, { fail: 'Daftar TP berubah. Muat ulang halaman dan periksa bobotnya.' });

		await recalcMapelSumatifScores([mapelId], locals.sekolah ?? null);
		await catatAudit({
			sekolahId: auth.sekolahId,
			userId: locals.user?.id,
			aktor: locals.user?.username,
			aksi: 'update_nilai',
			entitas: 'asesmen_sumatif',
			ringkasan: 'Ubah bobot TP formatif',
			detail: { mapelId, bobotTp: Object.fromEntries(weights) }
		});
		return { success: true };
	},

	saranBobotLingkup: async ({ request, locals }) => {
		if (!locals.user || !isAuthorizedUser(['input_nilai_asesmen_sumatif'], locals.user))
			return fail(403, { fail: 'Anda tidak memiliki akses ke penilaian.' });
		const form = await request.formData();
		const mapelId = Number(form.get('mapelId'));
		const auth = await assertCanEditMapels(locals as ActionLocals, [mapelId]);
		if (auth.error) return auth.error;
		const [settings, rows] = await Promise.all([
			getAiSettings(locals.user),
			db.query.tableTujuanPembelajaran.findMany(lingkupQuery(mapelId))
		]);
		if (!settings)
			return fail(400, {
				fail: 'AI belum aktif. Minta admin mengatur kunci API atau pilih Bagi rata.'
			});
		const formatif = rows.filter((row) => parseJenisAsesmen(row.jenisAsesmen) === 'formatif');
		if (form.get('snapshot') !== lingkupWeightSnapshot(formatif)) return staleLingkup();
		const groups = groupFormatifByLingkup(formatif);
		const lingkup = groups.map((group, i) => ({
			nomor: i + 1,
			materi: group.lingkupMateri,
			tujuan: group.cols.map((col) => col.deskripsi)
		}));
		if (lingkup.length < 2 || lingkup.length > 100 || JSON.stringify(lingkup).length > 12000)
			return fail(400, {
				fail: 'Saran AI membutuhkan 2–100 lingkup dengan maksimal 12.000 karakter materi dan TP. Gunakan Bagi rata atau Manual.'
			});
		try {
			const suggestions = await suggestLingkupWeights(settings, auth.mapelRows[0].nama, lingkup);
			if (!suggestions)
				return fail(502, {
					fail: 'AI belum memberi bobot lengkap dengan total 100%. Coba lagi atau pilih Bagi rata.'
				});
			return { saran: suggestions.map((item, i) => ({ ...item, tpId: groups[i].tpIds[0] })) };
		} catch (err) {
			const { status } = formatAiApiError(err);
			return fail(status, {
				fail:
					status === 429
						? 'AI sedang sibuk. Coba lagi nanti.'
						: 'Saran AI belum tersedia. Coba lagi atau pilih Bagi rata.'
			});
		}
	},

	ubahBobotLingkup: async ({ request, locals }) => {
		if (!isAuthorizedUser(['input_nilai_asesmen_sumatif'], locals.user))
			return fail(403, { fail: 'Anda tidak memiliki akses ke penilaian.' });
		await ensureAsesmenSumatifSchema();
		const form = await request.formData();
		const mapelId = Number(form.get('mapelId'));
		const auth = await assertCanEditMapels(locals as ActionLocals, [mapelId]);
		if (auth.error) return auth.error;
		const reset = form.get('reset') === '1';

		const result = await db.transaction(async (tx) => {
			const rows = await tx.query.tableTujuanPembelajaran.findMany(lingkupQuery(mapelId));
			const formatif = rows.filter((row) => parseJenisAsesmen(row.jenisAsesmen) === 'formatif');
			if (!formatif.length || form.get('snapshot') !== lingkupWeightSnapshot(formatif))
				return { error: staleLingkup() };
			const locked = await tx.query.tableKunciNilai.findFirst({
				columns: { mataPelajaranId: true },
				where: eq(tableKunciNilai.mataPelajaranId, mapelId)
			});
			if (locked) return { error: fail(403, { fail: 'Nilai mata pelajaran ini sudah dikunci.' }) };

			const groups = groupFormatifByLingkup(formatif);
			const fields = Array.from(form.keys()).filter((key) => key.startsWith('bobot.'));
			if (fields.length !== (reset ? 0 : groups.length))
				return { error: fail(400, { fail: 'Daftar bobot lingkup tidak lengkap atau ganda.' }) };
			const parsed = reset
				? { error: null, weights: groups.map(() => 0) }
				: parseLingkupWeights(
						groups.map((group) => String(form.get('bobot.' + group.tpIds[0]) ?? ''))
					);
			if (parsed.error !== null) return { error: fail(400, { fail: parsed.error }) };

			const changes = new Map<number, number[]>();
			for (const [i, group] of groups.entries()) {
				const weight = parsed.weights[i];
				for (const col of group.cols) {
					if (col.bobot === weight) continue;
					const ids = changes.get(weight) ?? [];
					ids.push(col.id);
					changes.set(weight, ids);
				}
			}
			const updatedAt = new Date().toISOString();
			for (const [bobot, ids] of changes) {
				await tx
					.update(tableTujuanPembelajaran)
					.set({ bobot, updatedAt })
					.where(inArray(tableTujuanPembelajaran.id, ids));
			}
			return {
				error: null,
				weights: groups.map((g, i) => ({
					tpIds: g.tpIds,
					before: g.rawBobot,
					after: parsed.weights[i]
				}))
			};
		});
		if (result.error) return result.error;
		await recalcMapelSumatifScores([mapelId], locals.sekolah ?? null);
		await catatAudit({
			sekolahId: auth.sekolahId,
			userId: locals.user?.id,
			aktor: locals.user?.username,
			aksi: 'update_nilai',
			entitas: 'asesmen_sumatif',
			ringkasan: reset ? 'Bagi rata bobot lingkup formatif' : 'Ubah bobot lingkup formatif',
			detail: { mapelId, otomatis: reset, lingkup: result.weights }
		});
		return { success: true };
	},

	/**
	 * Hapus satu kolom penilaian beserta seluruh nilainya, lalu hitung ulang NA dan AKHIR.
	 */
	hapusKolom: async ({ request, locals }) => {
		await ensureAsesmenSumatifSchema();
		const formData = await request.formData();

		const id = Number(formData.get('id'));
		if (!Number.isInteger(id) || id <= 0) {
			return fail(400, { fail: 'Kolom penilaian tidak valid.' });
		}

		const existing = await db.query.tableTujuanPembelajaran.findFirst({
			where: eq(tableTujuanPembelajaran.id, id)
		});
		if (!existing) {
			return fail(404, { fail: 'Kolom penilaian tidak ditemukan.' });
		}

		const auth = await assertCanEditMapels(locals as ActionLocals, [existing.mataPelajaranId]);
		if (auth.error) return auth.error;

		const jenis = parseJenisAsesmen(existing.jenisAsesmen);

		await db
			.delete(tableAsesmenSumatifTujuan)
			.where(eq(tableAsesmenSumatifTujuan.tujuanPembelajaranId, id));
		await db.delete(tableTujuanPembelajaran).where(eq(tableTujuanPembelajaran.id, id));

		// Jika kolom terakhir di kelompok ini baru dihapus, bersihkan agregat kelompoknya.
		const remaining = await db
			.select({ id: tableTujuanPembelajaran.id })
			.from(tableTujuanPembelajaran)
			.where(
				and(
					eq(tableTujuanPembelajaran.mataPelajaranId, existing.mataPelajaranId),
					eq(tableTujuanPembelajaran.jenisAsesmen, jenis)
				)
			);

		if (remaining.length === 0) {
			const resetPatch =
				jenis === 'sumatif' ? { sts: null } : jenis === 'as' ? { sas: null } : { naLingkup: null };
			await db
				.update(tableAsesmenSumatif)
				.set(resetPatch)
				.where(eq(tableAsesmenSumatif.mataPelajaranId, existing.mataPelajaranId));
		}

		await recalcMapelSumatifScores([existing.mataPelajaranId], locals.sekolah ?? null);

		return {
			success: true,
			message: 'Kolom penilaian berhasil dihapus.'
		};
	},

	// Only the calculated report columns change. The original components and revisions stay intact.
	simpanBobotMapel: async ({ request, locals }) => {
		await ensureAsesmenSumatifSchema();
		const form = await request.formData();
		const plan = readStsPlan(form.get('pengaturanSts'));
		if (plan === undefined)
			return fail(400, {
				fail: 'Periksa pilihan TP dan pastikan bobot setiap periode berjumlah 100%.'
			});
		const bobot = plan?.akhir ?? bacaBobotRapor(form);
		if (form.get('konfirmasi') !== '1' || !bobot) {
			return fail(400, { fail: 'Isi dan konfirmasi bobot F, S, dan AS dengan total 100%.' });
		}
		const mapelId = Number(form.get('mapelId'));
		const auth = await assertCanEditMapels(locals as ActionLocals, [mapelId]);
		if (auth.error) return auth.error;
		const mapel = auth.mapelRows[0];
		const kelas = auth.kelasById.get(mapel.kelasId);
		if (!auth.activeSemesterId || kelas?.semesterId !== auth.activeSemesterId) {
			return fail(403, { fail: 'Pilih mapel pada semester aktif.' });
		}
		const snapshot = String(form.get('snapshot') ?? '');
		const sekarang = new Date().toISOString();
		const konfigurasi = konfigurasiNilaiDariSekolah(locals.sekolah ?? null);
		const result = await db.transaction(async (tx) => {
			const [current] = await tx
				.select()
				.from(tableMataPelajaran)
				.where(eq(tableMataPelajaran.id, mapelId));
			const [lock] = await tx
				.select({ id: tableKunciNilai.id })
				.from(tableKunciNilai)
				.where(eq(tableKunciNilai.mataPelajaranId, mapelId));
			if (!current || lock || current.kelasId !== mapel.kelasId) return null;
			const t = tableAsesmenSumatif;
			const peserta = tx
				.select({ id: tableMurid.id })
				.from(tableMurid)
				.where(
					and(
						eq(tableMurid.sekolahId, auth.sekolahId),
						eq(tableMurid.kelasId, current.kelasId),
						eq(tableMurid.semesterId, kelas.semesterId!),
						muridAktifDiKelas()
					)
				);
			const grades = await tx
				.select()
				.from(t)
				.where(and(eq(t.mataPelajaranId, mapelId), inArray(t.muridId, peserta)));
			const old = bobotMapelEfektif(current, konfigurasi).bobotAkhir;
			const rows = grades.map((g) => ({ ...g, id: g.muridId }));
			if (snapshot !== snapshotBobot(rows, old)) return null;
			// Keep a school-level fallback on deactivation unless the teacher also changed those weights.
			const legacy = bobotMapelEfektif({ ...current, pengaturanSts: null }, konfigurasi).bobotAkhir;
			const resume =
				!!current.pengaturanSts &&
				bobot.lingkup === legacy.lingkup &&
				bobot.sts === legacy.sts &&
				bobot.sas === legacy.sas;
			const fields =
				plan || resume
					? { pengaturanSts: plan }
					: { ...kolomBobotMapel(bobot), pengaturanSts: null };
			const goals = tableTujuanPembelajaran,
				points = tableAsesmenSumatifTujuan;
			const goalsList = plan?.tpIds
				? await tx
						.select()
						.from(goals)
						.where(eq(goals.mataPelajaranId, mapelId))
						.orderBy(asc(goals.id))
				: [];
			const cols = {
				formatif: goalsList.filter((t) => parseJenisAsesmen(t.jenisAsesmen) === 'formatif'),
				sumatif: goalsList.filter((t) => t.jenisAsesmen === 'sumatif')
			};
			const eligible = [...cols.formatif, ...cols.sumatif];
			if (
				plan?.tpIds &&
				(plan.tpIds.some((id) => !eligible.some((t) => t.id === id)) ||
					(['formatif', 'sumatif'] as const).some(
						(k) =>
							plan.tengah[k === 'formatif' ? 'lingkup' : 'sts'] > 0 &&
							cols[k].length &&
							!cols[k].some((t) => plan.tpIds?.includes(t.id))
					))
			)
				return null;
			const pointsList = plan?.tpIds
				? await tx
						.select({
							student: points.muridId,
							tp: points.tujuanPembelajaranId,
							value: points.nilai
						})
						.from(points)
						.where(and(eq(points.mataPelajaranId, mapelId), inArray(points.muridId, peserta)))
				: [];
			const byTp = new Map(pointsList.map((r) => [r.student + '-' + r.tp, r.value]));

			const next = bobotMapelEfektif({ ...current, ...fields }, konfigurasi);
			// Keep historical marks imported as final-only values intact.
			const updates = grades
				.filter((g) => g.naLingkup != null || g.sts != null || g.sas != null || g.nilaiUts != null)
				.map((g) => {
					const asli = hitungNilaiAkhirSumatif(g, next.bobotAkhir);
					const rts = plan
						? weightedSts(
								midScores(plan, g, cols, (id) => byTp.get(g.muridId + '-' + id)),
								plan.tengah
							)
						: hitungNilaiAkhirRts(g, next.bobotRts);
					return { id: g.id, asli, akhir: nilaiEfektifAkhir(asli, g.nilaiRevisi), rts };
				});
			await tx
				.update(tableMataPelajaran)
				.set({ ...fields, updatedAt: sekarang })
				.where(eq(tableMataPelajaran.id, mapelId));
			for (const part of chunk(updates, 12)) {
				const scores = (key: 'asli' | 'akhir' | 'rts') =>
					sql<number | null>`case ${t.id} ${sql.join(
						part.map((g) => sql`when ${g.id} then ${g[key]}`),
						sql` `
					)} end`;
				await tx
					.update(t)
					.set({
						nilaiAkhirAsli: scores('asli'),
						nilaiAkhir: scores('akhir'),
						nilaiAkhirRts: scores('rts'),
						updatedAt: sekarang
					})
					.where(
						and(
							eq(t.mataPelajaranId, mapelId),
							inArray(
								t.id,
								part.map((g) => g.id)
							)
						)
					);
			}
			return { old, count: updates.length };
		});
		if (!result)
			return fail(409, {
				fail: 'Data nilai, bobot, atau kunci mapel berubah. Muat ulang halaman dan periksa bobot lagi.'
			});
		await markRekapKelasStale(mapel.kelasId, auth.activeSemesterId);
		await catatAudit({
			sekolahId: auth.sekolahId,
			userId: locals.user?.id,
			aktor: locals.user?.username,
			aksi: 'update_nilai',
			entitas: 'asesmen_sumatif',
			ringkasan: plan
				? 'Atur STS untuk ' +
					mapel.nama +
					' · tengah ' +
					plan.tengah.uts +
					'%, akhir ' +
					plan.akhir.uts +
					'%'
				: `Ubah bobot rapor ${mapel.nama} ke F ${bobot.lingkup}%, S ${bobot.sts}%, AS ${bobot.sas}%`,
			detail: { mapelId, sebelumnya: result.old, bobot, pengaturanSts: plan, jumlah: result.count }
		});
		return { success: true, message: 'Bobot rapor disimpan.' };
	},

	/**
	 * Isi satu komponen nilai untuk banyak murid sekaligus ("Isi Sekaligus").
	 */
	simpanMassal: async ({ request, locals }) => {
		await ensureAsesmenSumatifSchema();

		const formData = await request.formData();
		const items = parseBulkItems(formData.get('items'));
		if (!items.length) return fail(400, { fail: 'Pilih minimal satu murid.' });
		if (items.length > 300) {
			return fail(400, { fail: 'Maksimal 300 murid per sekali simpan.' });
		}

		const komponenRaw = String(formData.get('komponen') ?? '');
		if (
			komponenRaw !== 'lingkup' &&
			komponenRaw !== 'sts' &&
			komponenRaw !== 'uts' &&
			komponenRaw !== 'sas'
		) {
			return fail(400, { fail: 'Komponen nilai tidak valid.' });
		}
		const komponen = komponenRaw;

		const nilaiRaw = String(formData.get('nilai') ?? '').trim();
		if (!nilaiRaw) return fail(400, { fail: 'Nilai wajib diisi.' });
		const normalized = nilaiRaw.replace(',', '.');
		if (!/^(?:100(?:\.0{1,2})?|\d{1,2}(?:\.\d{1,2})?)$/.test(normalized)) {
			return fail(400, { fail: 'Nilai harus 0-100 dengan maksimal 2 desimal.' });
		}
		const nilai = Math.round(Number.parseFloat(normalized) * 100) / 100;

		const muridIds = [...new Set(items.map((item) => item.muridId))];
		const mapelIds = [...new Set(items.map((item) => item.mapelId))];

		const auth = await assertCanEditMapels(locals as ActionLocals, mapelIds);
		if (auth.error) return auth.error;

		const muridRows = await queryInChunks(muridIds, (ids) =>
			db
				.select({ id: tableMurid.id, kelasId: tableMurid.kelasId })
				.from(tableMurid)
				.where(
					and(
						eq(tableMurid.sekolahId, auth.sekolahId),
						auth.activeSemesterId ? eq(tableMurid.semesterId, auth.activeSemesterId) : undefined,
						inArray(tableMurid.id, ids)
					)
				)
		);
		const muridKelas = new Map(muridRows.map((row) => [row.id, row.kelasId]));

		const valid = items.filter((item) => {
			const kelasId = muridKelas.get(item.muridId);
			const mapel = auth.mapelById.get(item.mapelId);
			return kelasId != null && mapel != null && mapel.kelasId === kelasId;
		});
		if (!valid.length) {
			return fail(400, { fail: 'Tidak ada pasangan murid dan mata pelajaran yang valid.' });
		}

		if (
			komponen === 'uts' &&
			valid.some((item) => !auth.mapelById.get(item.mapelId)?.pengaturanSts)
		)
			return fail(409, { fail: 'STS belum aktif untuk semua mapel yang dipilih.' });
		const uniqueMapelIds = [...new Set(valid.map((item) => item.mapelId))];
		const nilaiLama = new Map<
			string,
			{
				naLingkup: number | null;
				sts: number | null;
				sas: number | null;
				nilaiRevisi: number | null;
			}
		>();
		for (const mapelId of uniqueMapelIds) {
			const ids = valid.filter((item) => item.mapelId === mapelId).map((item) => item.muridId);
			await queryInChunks(ids, async (part) => {
				const rows = await db.query.tableAsesmenSumatif.findMany({
					columns: {
						muridId: true,
						naLingkup: true,
						sts: true,
						sas: true,
						nilaiRevisi: true
					},
					where: and(
						eq(tableAsesmenSumatif.mataPelajaranId, mapelId),
						inArray(tableAsesmenSumatif.muridId, part)
					)
				});
				for (const row of rows) {
					nilaiLama.set(`${row.muridId}|${mapelId}`, {
						naLingkup: row.naLingkup,
						sts: row.sts,
						sas: row.sas,
						nilaiRevisi: row.nilaiRevisi
					});
				}
				return rows;
			});
		}

		const konfigurasi = konfigurasiNilaiDariSekolah(locals.sekolah ?? null);
		const now = new Date().toISOString();
		const values = valid.map((item) => {
			const lama = nilaiLama.get(`${item.muridId}|${item.mapelId}`);
			const mapel = auth.mapelById.get(item.mapelId);
			const mapelBobot = bobotMapelEfektif(mapel, konfigurasi);
			const naLingkup = komponen === 'lingkup' ? nilai : (lama?.naLingkup ?? null);
			const sts = komponen === 'sts' ? nilai : (lama?.sts ?? null);
			const sas = komponen === 'sas' ? nilai : (lama?.sas ?? null);
			const nilaiAkhirAsli = hitungNilaiAkhirSumatif(
				{ naLingkup, sts, sas },
				mapelBobot.bobotAkhir
			);
			const nilaiRevisi = lama?.nilaiRevisi ?? null;
			return {
				muridId: item.muridId,
				mataPelajaranId: item.mapelId,
				naLingkup,
				sts,
				sas,
				nilaiAkhirAsli,
				nilaiRevisi,
				nilaiAkhir: nilaiEfektifAkhir(nilaiAkhirAsli, nilaiRevisi),
				nilaiAkhirRts: hitungNilaiAkhirRts({ naLingkup, sts }, mapelBobot.bobotRts),
				updatedAt: now
			};
		});

		await saveGradeChanges({
			sekolahId: auth.sekolahId,
			semesterId: auth.activeSemesterId,
			user: locals.user!,
			sumber: 'massal',
			patches: values.map(
				({
					muridId,
					mataPelajaranId,
					naLingkup,
					sts,
					sas,
					nilaiAkhirAsli,
					nilaiRevisi,
					nilaiAkhir,
					nilaiAkhirRts
				}) => ({
					muridId,
					mapelId: mataPelajaranId,
					nilai:
						komponen === 'uts'
							? { nilaiUts: nilai }
							: { naLingkup, sts, sas, nilaiAkhirAsli, nilaiRevisi, nilaiAkhir, nilaiAkhirRts }
				})
			)
		});
		await catatAudit({
			sekolahId: auth.sekolahId,
			userId: locals.user?.id,
			aktor: locals.user?.username,
			aksi: 'update_nilai',
			entitas: 'asesmen_sumatif',
			ringkasan: `Isi sekaligus ${BULK_KOMPONEN_LABEL[komponen]}`,
			detail: { tersimpan: values.length, nilai }
		});

		const touchedKelasIds = new Set<number>();
		for (const mId of uniqueMapelIds) {
			const m = auth.mapelById.get(mId);
			if (m) touchedKelasIds.add(m.kelasId);
		}
		for (const kId of touchedKelasIds) {
			const kelas = auth.kelasById.get(kId);
			if (kelas?.semesterId) {
				await markRekapKelasStale(kId, kelas.semesterId);
			}
		}

		return {
			message: `${values.length} murid diperbarui: ${BULK_KOMPONEN_LABEL[komponen]} = ${nilai}.`
		};
	}
};
