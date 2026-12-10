import db, { isD1Runtime } from '$lib/server/db';
import { invalidateAcademicCache, resolveSekolahAcademicContext } from '$lib/server/db/academic';
import { insertInChunks, queryInChunks } from '$lib/server/db/chunk';
import { propagateMapelToOtherSemesters } from '$lib/server/semester-roster';
import { ensureMataPelajaranKategoriSchema } from '$lib/server/db/ensure-mata-pelajaran-kategori';
import { normMapelName, pilihIndukPembelajaran } from '$lib/server/dapodik';
import { isSmkJenjang } from '$lib/rapor-kelompok';
import { compareNamaKelas, parseKelasKelompok } from '$lib/tingkat';
import {
	canManageKelasMapel,
	resolveActionTargetKelas,
	resolvePageKelompok
} from '$lib/server/intrakurikuler-kelompok';
import { canAccessKelas } from '$lib/server/kelas-akses';
import { getAksesMapelUser, needsMapelFilter } from '$lib/server/mapel-access';
import { parseOptionalUrutan, repositionMapelUrutanInKelas } from '$lib/server/mapel-urutan';
import { markRekapKelasStale } from '$lib/server/rekap-nilai';
import {
	tableMataPelajaran,
	tableTujuanPembelajaran,
	tableKelas,
	tableAuthUserMataPelajaran,
	tableDapodikPembelajaran
} from '$lib/server/db/schema';
import { pksVariantNames } from '$lib/statics';
import { and, eq, inArray } from 'drizzle-orm';

type MataPelajaranBase = Omit<MataPelajaran, 'tujuanPembelajaran'>;
type MataPelajaranWithTp = MataPelajaranBase & {
	tpCount: number;
	editTpMapelId?: number;
	/** Keterangan posisi Dapodik: "Mapel Induk" / "Sub-mapel induk: X". Null bila tak ada data Dapodik. */
	keteranganDapodik?: string | null;
	kelasTersediaCount?: number;
};

const PKS_VARIANT_NAME_SET = new Set<string>(pksVariantNames);
const PKS_PARENT_NAME = 'Pendalaman Kitab Suci';

type MapelRow = { id: number; nama: string | null };

/** Kembalikan [induk, ...varian] — induk SELALU elemen pertama (urutan `rows` DB tak tentu). */
function mapelGroupSiblings(
	rows: MapelRow[],
	parentName: string,
	variantSet: Set<string>
): MapelRow[] {
	const parent = rows.find((r) => r.nama === parentName);
	if (!parent) return [];
	const variants = rows.filter(
		(r) => r.nama !== parentName && r.nama !== null && variantSet.has(r.nama)
	);
	return [parent, ...variants];
}

/**
 * Samakan urutan varian tersembunyi (agama & PKS) dengan induknya. Posisi induk
 * dibaca dari `idList` (urutan = index + 1 — yang baru saja dialokasikan),
 * bukan dibaca ulang dari DB di dalam transaksi.
 */
async function assignSiblingUrutan(
	tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
	group: MapelRow[],
	idList: number[]
) {
	if (!group.length) return;
	const parentIdx = idList.indexOf(group[0].id);
	if (parentIdx === -1) return;
	const variantIds = group.slice(1).map((g) => g.id);
	if (variantIds.length) {
		await tx
			.update(tableMataPelajaran)
			.set({ urutan: parentIdx + 1 })
			.where(inArray(tableMataPelajaran.id, variantIds));
	}
}

// Urutan tampil jenis mapel pada tabel gabungan (belum dipetakan paling atas
// agar segera terlihat dan dipetakan admin).
const JENIS_URUTAN = [
	'belum_dipetakan',
	'wajib',
	'pilihan',
	'kejuruan',
	'pemberdayaan',
	'mulok'
] as const;

export async function load({ depends, url, parent }) {
	depends('app:mapel');
	await ensureMataPelajaranKategoriSchema();
	const { kelasAktif, daftarKelas, user, sekolah } = await parent();
	const daftarKelasEntries = [
		...((daftarKelas as
			| Array<{
					id: number;
					nama: string;
					fase?: string | null;
					jurusan?: { id?: number | null; kode?: string | null; nama?: string | null } | null;
			  }>
			| undefined) ?? [])
	].sort((a, b) => compareNamaKelas(a.nama, b.nama));

	const requestedKey = url.searchParams.get('kelompok')?.trim() || null;
	const fromQuery = url.searchParams.get('kelas_id');
	const requestedKelasId =
		fromQuery && Number.isInteger(Number(fromQuery)) && Number(fromQuery) > 0
			? Number(fromQuery)
			: null;

	const { kelompokList, selectedGroup } = resolvePageKelompok({
		daftarKelas: daftarKelasEntries,
		requestedKey,
		requestedKelasId,
		activeKelasId: kelasAktif?.id ?? null
	});

	const selectedKelas =
		(requestedKelasId ? daftarKelasEntries.find((k) => k.id === requestedKelasId) : null) ??
		(requestedKey && selectedGroup
			? daftarKelasEntries.find((k) => k.id === selectedGroup.kelasIds[0])
			: null) ??
		(kelasAktif?.id ? daftarKelasEntries.find((k) => k.id === kelasAktif.id) : null) ??
		daftarKelasEntries[0] ??
		null;

	const kelasId = selectedKelas?.id ?? null;
	const activeGroup = selectedKelas
		? (kelompokList.find((g) => g.kelasIds.includes(selectedKelas.id)) ?? selectedGroup)
		: selectedGroup;

	let mapel = kelasId
		? await db.query.tableMataPelajaran.findMany({
				where: and(
					eq(tableMataPelajaran.kelasId, kelasId),
					eq(tableMataPelajaran.kategori, 'intrakurikuler')
				)
			})
		: [];

	// Filter hanya menampilkan mata pelajaran yang diampu oleh guru yang login
	const u = user as unknown as {
		id?: number;
		type?: string;
		pegawaiId?: number | null;
		mataPelajaranId?: number;
		kelasId?: number | null;
	};
	if (needsMapelFilter(u, kelasId)) {
		if (u.id) {
			try {
				const akses = await getAksesMapelUser(
					{
						id: u.id,
						pegawaiId: u.pegawaiId,
						mataPelajaranId: u.mataPelajaranId
					},
					kelasId
				);
				mapel = mapel.filter(
					(m) =>
						akses.ids.has(m.id) ||
						akses.names.has(normMapelName(m.nama)) ||
						(m.pengampuId != null && u.pegawaiId != null && m.pengampuId === u.pegawaiId)
				);
			} catch (err) {
				// on error, don't block page — fallback to existing mapel list
				console.warn('[intrakurikuler] Failed to resolve assigned mapel', err);
			}
		}
	}

	const tpCountByMapelId = new Map<number, number>();
	if (mapel.length > 0) {
		const mapelIds = mapel.map((item) => item.id);
		const tujuanList = await db.query.tableTujuanPembelajaran.findMany({
			columns: { mataPelajaranId: true },
			where: inArray(tableTujuanPembelajaran.mataPelajaranId, mapelIds)
		});
		for (const entry of tujuanList) {
			const current = tpCountByMapelId.get(entry.mataPelajaranId) ?? 0;
			tpCountByMapelId.set(entry.mataPelajaranId, current + 1);
		}
	}

	const repMapel = mapel.filter((item) => !PKS_VARIANT_NAME_SET.has(item.nama));

	// Build PKS parent-to-variant map anchored on the representative class.
	const pksParentToVariantMap = new Map<number, number>();
	const pksParentInGroup = repMapel.find(
		(item) => item.nama?.trim().toLowerCase() === PKS_PARENT_NAME.toLowerCase()
	);
	const pksVariantsInRepKelas = pksParentInGroup
		? mapel.filter(
				(item) => item.kelasId === pksParentInGroup.kelasId && PKS_VARIANT_NAME_SET.has(item.nama)
			)
		: [];

	const userObj = user as unknown as { id?: number; type?: string } | null | undefined;
	const needsUserVariants =
		userObj?.type === 'user' &&
		Boolean(userObj.id) &&
		Boolean(pksParentInGroup && pksVariantsInRepKelas.length > 0);

	let assignedMapelRecords: Array<{ id: number; nama: string }> = [];
	if (needsUserVariants && userObj?.id) {
		try {
			const assignedLinks = await db.query.tableAuthUserMataPelajaran.findMany({
				columns: { mataPelajaranId: true },
				where: eq(tableAuthUserMataPelajaran.authUserId, userObj.id)
			});
			const assignedIds = assignedLinks.map((m) => m.mataPelajaranId);
			if (assignedIds.length > 0) {
				assignedMapelRecords = await queryInChunks(assignedIds, (part) =>
					db.query.tableMataPelajaran.findMany({
						columns: { id: true, nama: true },
						where: inArray(tableMataPelajaran.id, part)
					})
				);
			}
		} catch (err) {
			console.warn('[intrakurikuler] Failed to resolve assigned user mapel variants', err);
		}
	}

	if (pksParentInGroup && pksVariantsInRepKelas.length > 0) {
		let targetVariantId = pksVariantsInRepKelas[0].id;
		for (const record of assignedMapelRecords) {
			const norm = (record.nama || '').trim().toLowerCase();
			if (
				norm.startsWith('pendalaman kitab suci') &&
				!norm.includes(PKS_PARENT_NAME.toLowerCase())
			) {
				const foundInKelas = pksVariantsInRepKelas.find((v) => v.id === record.id);
				if (foundInKelas) {
					targetVariantId = foundInKelas.id;
					break;
				}
			}
		}
		pksParentToVariantMap.set(pksParentInGroup.id, targetVariantId);
	}

	const mapelWithIndicator: MataPelajaranWithTp[] = repMapel.map((item) => {
		const editTpMapelId = pksParentToVariantMap.has(item.id)
			? pksParentToVariantMap.get(item.id)
			: item.id;
		return {
			...item,
			tpCount: tpCountByMapelId.get(editTpMapelId ?? item.id) ?? 0,
			editTpMapelId
		};
	});

	// Keterangan posisi Dapodik per mapel based on representative class rows.
	const repKelasIdsToLoad = [...new Set(mapelWithIndicator.map((m) => m.kelasId))];
	const indukMirrorRows = repKelasIdsToLoad.length
		? await db
				.select({
					kelasId: tableDapodikPembelajaran.kelasId,
					nama: tableDapodikPembelajaran.nama,
					pembelajaranId: tableDapodikPembelajaran.pembelajaranId
				})
				.from(tableDapodikPembelajaran)
				.where(inArray(tableDapodikPembelajaran.kelasId, repKelasIdsToLoad))
		: [];
	for (const item of mapelWithIndicator) {
		const mirrorsForClass = indukMirrorRows.filter((r) => r.kelasId === item.kelasId);
		if (mirrorsForClass.length === 0) {
			item.keteranganDapodik = null;
			continue;
		}
		const terdaftar = mirrorsForClass.some(
			(r) => r.nama === item.nama || normMapelName(r.nama) === normMapelName(item.nama)
		);
		if (terdaftar) {
			item.keteranganDapodik = 'Mapel Induk';
			continue;
		}
		const eksplisitNama = item.dapodikIndukPembelajaranId
			? mirrorsForClass.find((r) => r.pembelajaranId === item.dapodikIndukPembelajaranId)?.nama
			: null;
		const defaultIndukNama = pilihIndukPembelajaran(mirrorsForClass)?.nama ?? null;
		const indukNama = eksplisitNama ?? defaultIndukNama;
		item.keteranganDapodik = indukNama ? `Sub - ${indukNama}` : null;
	}

	const jenisIndex = (jenis: string | null | undefined) => {
		const idx = JENIS_URUTAN.indexOf((jenis ?? 'wajib') as (typeof JENIS_URUTAN)[number]);
		return idx === -1 ? JENIS_URUTAN.length : idx;
	};
	const daftarMapel = [...mapelWithIndicator].sort((a, b) => {
		const ua = a.urutan ?? Number.POSITIVE_INFINITY;
		const ub = b.urutan ?? Number.POSITIVE_INFINITY;
		if (ua !== ub) return ua - ub;
		return (
			jenisIndex(a.jenis) - jenisIndex(b.jenis) || (a.nama ?? '').localeCompare(b.nama ?? '', 'id')
		);
	});

	const canManageGroup =
		isAdminUser(u) || (kelasId ? await canManageKelasMapel(u, kelasId) : false);

	const [referensiDapodik, pembelajaranDapodik] = await Promise.all([
		db.query.tableDapodikMataPelajaran.findFirst({ columns: { mataPelajaranId: true } }),
		db.query.tableDapodikPembelajaran.findFirst({ columns: { id: true } })
	]);
	const adaDataDapodik = Boolean(referensiDapodik || pembelajaranDapodik);

	const selectedKelasInfo = selectedKelas
		? (() => {
				const parsed = parseKelasKelompok(selectedKelas.nama);
				return {
					...parsed,
					jurusan: selectedKelas.jurusan?.kode ?? parsed.jurusan,
					jurusanNama: selectedKelas.jurusan?.nama ?? parsed.jurusanNama
				};
			})()
		: null;

	return {
		kelasId,
		daftarKelas: daftarKelasEntries,
		selectedKelas,
		selectedKelasInfo,
		mapel: { daftarMapel },
		adaDataDapodik,
		kelompokList,
		selectedGroupKey: activeGroup?.key ?? null,
		selectedGroup: activeGroup,
		canManageGroup,
		isSmk: isSmkJenjang(
			(sekolah as { jenjangVariant?: string | null } | null)?.jenjangVariant,
			(sekolah as { jenjangPendidikan?: string | null } | null)?.jenjangPendidikan
		)
	};
}

import { readBufferToAoA, writeAoaToBuffer } from '$lib/utils/excel.js';
import { fail } from '@sveltejs/kit';
import { asc } from 'drizzle-orm';
import { cookieNames } from '$lib/utils';
import { isAdminUser } from '../../pengguna/permissions';

const MAX_IMPORT_FILE_SIZE_MAPEL = 2 * 1024 * 1024; // 2MB

function normalizeCell(value: unknown) {
	if (value == null) return '';
	if (typeof value === 'string') return value.trim();
	if (typeof value === 'number') return value.toString().trim();
	return String(value).trim();
}

function isXlsxMime(type: string | null | undefined) {
	if (!type) return false;
	return type === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
}

async function markRekapForKelasIds(sekolahId: number, kelasIds: number[]) {
	const uniqueIds = [...new Set(kelasIds.filter((id) => Number.isInteger(id) && id > 0))];
	if (!uniqueIds.length) return;
	const rows = await db
		.select({ id: tableKelas.id, semesterId: tableKelas.semesterId })
		.from(tableKelas)
		.where(and(eq(tableKelas.sekolahId, sekolahId), inArray(tableKelas.id, uniqueIds)));
	for (const r of rows) {
		if (r.semesterId) await markRekapKelasStale(r.id, r.semesterId);
	}
}

export const actions = {
	async import_mapel({ request, cookies, locals }) {
		const user = locals.user as { type?: string; pegawaiId?: number | null } | null;
		const sekolahId = locals.sekolah?.id;
		if (!sekolahId) return fail(400, { fail: 'Pilih sekolah aktif terlebih dahulu.' });

		const formData = await request.formData();
		const formKelasId = Number(formData.get('kelasId') ?? '') || null;
		const groupKey = String(formData.get('groupKey') ?? '').trim() || null;
		const { selectedGroup, targetKelasIds, manageableKelasIds } = await resolveActionTargetKelas({
			sekolahId,
			user,
			cookies,
			groupKey,
			kelasId: formKelasId
		});
		if (!targetKelasIds.length) {
			return fail(400, { fail: 'Pilih kelompok kelas atau kelas aktif terlebih dahulu.' });
		}
		if (!manageableKelasIds.length) {
			return fail(403, { fail: 'Anda tidak memiliki akses untuk mengimpor mata pelajaran.' });
		}

		const file = formData.get('file');
		if (!(file instanceof File) || file.size === 0) {
			return fail(400, { fail: 'File Excel belum dipilih.' });
		}

		if (file.size > MAX_IMPORT_FILE_SIZE_MAPEL) {
			return fail(400, { fail: 'Ukuran file melebihi 2MB.' });
		}

		const filename = (file.name ?? '').toLowerCase();
		if (!filename.endsWith('.xlsx') && !isXlsxMime(file.type)) {
			return fail(400, { fail: 'Format file harus .xlsx.' });
		}

		let rawRows;
		try {
			const buffer = Buffer.from(await file.arrayBuffer());
			rawRows = await readBufferToAoA(buffer);
		} catch (error) {
			console.error('Gagal membaca file Excel', error);
			return fail(400, { fail: 'Gagal membaca file Excel. Pastikan format sesuai.' });
		}

		if (!Array.isArray(rawRows) || rawRows.length === 0) {
			return fail(400, { fail: 'File Excel tidak berisi data.' });
		}

		// Identify header columns by name (robust against different column orders)
		// find header row index first (row that contains Mata Pelajaran, Lingkup, Tujuan)
		const headerIndex = rawRows.findIndex((row) => {
			const cols = (row ?? []).map((c) => normalizeCell(c).toLowerCase());
			return (
				cols.some((c) => c.includes('mata pelajaran') || c === 'mapel' || c === 'mata pelajaran') &&
				cols.some((c) => c.includes('lingkup')) &&
				cols.some((c) => c.includes('tujuan'))
			);
		});

		const headerRow = rawRows[headerIndex] ?? [];
		const normalizedHeaderCols = (headerRow ?? []).map((c) => normalizeCell(c).toLowerCase());

		const findColIndex = (names: string[]) =>
			normalizedHeaderCols.findIndex((h) => names.some((n) => h.includes(n)));

		const idxMapel = findColIndex(['mata pelajaran', 'mapel']);
		const idxKode = findColIndex(['kode']);
		const idxJenis = findColIndex(['jenis']);
		const idxKkm = findColIndex(['kkm']);
		const idxLingkup = findColIndex(['lingkup']);
		const idxTujuan = findColIndex(['tujuan']);

		if (idxMapel === -1 || idxLingkup === -1 || idxTujuan === -1) {
			return fail(400, {
				fail: 'Template tidak valid. Pastikan kolom Mata Pelajaran, Lingkup Materi, dan Tujuan Pembelajaran tersedia.'
			});
		}

		const dataRows = rawRows.slice(headerIndex + 1).filter(Boolean);
		if (!dataRows.length) return fail(400, { fail: 'Tidak ada data pada file.' });

		type ParsedEntry = { lingkup: string; deskripsi: string };
		type ParsedMapel = {
			kode?: string;
			jenis?: string;
			kkm?: number | null;
			entries: ParsedEntry[];
		};

		const validJenisSet = new Set<MataPelajaran['jenis']>([
			'wajib',
			'pilihan',
			'mulok',
			'kejuruan'
		]);
		const normalizeJenis = (raw: string): MataPelajaran['jenis'] | undefined => {
			const lower = raw.trim().toLowerCase();
			return validJenisSet.has(lower as MataPelajaran['jenis'])
				? (lower as MataPelajaran['jenis'])
				: undefined;
		};

		const parsed = new Map<string, ParsedMapel>();
		let currentMapel = '';
		let currentKode = '';
		let currentJenis = '';
		let currentKkmRaw = '';
		let currentLingkup = '';

		for (const row of dataRows as (string | number | null | undefined)[][]) {
			const get = (i: number) => normalizeCell(row?.[i] ?? '');

			const colMapel = get(idxMapel);
			const colKode = idxKode >= 0 ? get(idxKode) : '';
			const colJenis = idxJenis >= 0 ? get(idxJenis) : '';
			const colKkm = idxKkm >= 0 ? get(idxKkm) : '';
			const colLingkup = get(idxLingkup);
			const colTujuan = get(idxTujuan);

			if (colMapel) {
				currentMapel = colMapel;
				currentKode = '';
				currentJenis = '';
				currentKkmRaw = '';
				currentLingkup = '';
			}
			if (!currentMapel) continue; // skip until first mapel

			if (colKode) currentKode = colKode;
			if (colJenis) currentJenis = colJenis;
			if (colKkm) currentKkmRaw = colKkm;
			if (colLingkup) currentLingkup = colLingkup;

			const key = currentMapel;
			const parsedJenis = normalizeJenis(currentJenis);
			let entry = parsed.get(key);
			if (!entry) {
				const parsedKkm = currentKkmRaw
					? Number.isFinite(Number(currentKkmRaw))
						? Number(currentKkmRaw)
						: null
					: undefined;
				entry = {
					kode: currentKode || undefined,
					jenis: parsedJenis,
					kkm: parsedKkm ?? undefined,
					entries: []
				};
				parsed.set(key, entry);
			} else {
				if (currentKode) entry.kode = currentKode;
				if (parsedJenis) entry.jenis = parsedJenis;
				if (currentKkmRaw) {
					const parsedKkm = Number.isFinite(Number(currentKkmRaw)) ? Number(currentKkmRaw) : null;
					if (parsedKkm !== null) entry.kkm = parsedKkm;
				}
			}

			if (colTujuan) {
				entry.entries.push({ lingkup: currentLingkup, deskripsi: colTujuan });
			}
		}

		if (parsed.size === 0)
			return fail(400, { fail: 'Tidak ada data mata pelajaran yang valid ditemukan.' });

		await ensureMataPelajaranKategoriSchema();

		// Persist into DB: create new mapel when not found, otherwise insert tujuan pembelajaran
		// for existing mapel. Avoid duplicate TP entries. Also update existing mapel's jenis/kkm if provided.
		let insertedMapel = 0;
		let updatedMapel = 0;
		let insertedTp = 0;
		let skippedTp = 0;

		await db.transaction(async (tx) => {
			for (const targetKelasId of manageableKelasIds) {
				// fetch existing mapel for kelas (case-insensitive matching will be done in JS)
				const existingMapel = await tx.query.tableMataPelajaran.findMany({
					where: and(
						eq(tableMataPelajaran.kelasId, targetKelasId),
						eq(tableMataPelajaran.kategori, 'intrakurikuler')
					)
				});

				const mapelByName = new Map<string, number>();
				for (const m of existingMapel) {
					const nameLower = (m.nama ?? '').toLowerCase();
					if (mapelByName.has(nameLower)) {
						const existingId = mapelByName.get(nameLower)!;
						console.warn(
							`[DUPLIKAT] Mata pelajaran "${m.nama}" memiliki lebih dari satu ID di kelas ${targetKelasId}: ID ${existingId} dan ID ${m.id}. Menggunakan ID ${existingId}.`
						);
						continue;
					}
					mapelByName.set(nameLower, m.id);
				}

				// Mapel baru selalu diletakkan di nomor urut paling bawah.
				let nextUrutan = Math.max(0, ...existingMapel.map((m) => m.urutan ?? 0)) + 1;

				for (const [mapelName, meta] of parsed.entries()) {
					const lower = mapelName.toLowerCase();
					let mapelId = mapelByName.get(lower) ?? null;
					if (!mapelId) {
						const insertValues = {
							nama: mapelName,
							kategori: 'intrakurikuler' as const,
							jenis: (meta.jenis as MataPelajaran['jenis']) ?? 'wajib',
							kkm: typeof meta.kkm === 'number' ? meta.kkm : 0,
							kelasId: targetKelasId,
							urutan: nextUrutan++,
							kode: meta.kode ?? null
						};
						const insertRes = await tx
							.insert(tableMataPelajaran)
							.values(insertValues)
							.returning({ id: tableMataPelajaran.id });
						mapelId = insertRes?.[0]?.id ?? null;
						if (mapelId) {
							insertedMapel += 1;
							mapelByName.set(lower, mapelId);
						}
					} else {
						const updates: Record<string, unknown> = {};
						if (meta.jenis && meta.jenis !== undefined) updates.jenis = meta.jenis;
						if (typeof meta.kkm === 'number') updates.kkm = meta.kkm;
						if (meta.kode && meta.kode !== undefined) updates.kode = meta.kode;
						if (Object.keys(updates).length > 0) {
							await tx
								.update(tableMataPelajaran)
								.set(updates)
								.where(eq(tableMataPelajaran.id, mapelId));
							updatedMapel += 1;
						}
					}
					if (!mapelId) continue;

					const existingTp = await tx.query.tableTujuanPembelajaran.findMany({
						columns: { lingkupMateri: true, deskripsi: true },
						where: eq(tableTujuanPembelajaran.mataPelajaranId, mapelId)
					});
					const existingKeys = new Set(
						existingTp.map(
							(t) =>
								`${normalizeCell(t.lingkupMateri).toLowerCase()}::${normalizeCell(t.deskripsi).toLowerCase()}`
						)
					);

					const toInsertTp: Array<{
						lingkupMateri: string;
						deskripsi: string;
						mataPelajaranId: number;
					}> = [];
					for (const entry of meta.entries) {
						const key = `${normalizeCell(entry.lingkup).toLowerCase()}::${normalizeCell(entry.deskripsi).toLowerCase()}`;
						if (existingKeys.has(key)) {
							skippedTp += 1;
							continue;
						}
						existingKeys.add(key);
						toInsertTp.push({
							lingkupMateri: entry.lingkup,
							deskripsi: entry.deskripsi,
							mataPelajaranId: mapelId
						});
					}

					if (toInsertTp.length) {
						await insertInChunks(toInsertTp, 3, (part) =>
							tx.insert(tableTujuanPembelajaran).values(part)
						);
						insertedTp += toInsertTp.length;
					}
				}
			}
		});

		if (insertedMapel > 0 || updatedMapel > 0 || insertedTp > 0) {
			await markRekapForKelasIds(sekolahId, manageableKelasIds);
		}

		const groupScope = selectedGroup ? ` (${selectedGroup.label})` : '';
		const parts = [
			`Impor selesai${groupScope}: ${insertedMapel} mapel baru, ${updatedMapel} mapel diperbarui, ${insertedTp} tujuan pembelajaran ditambahkan.`
		];
		if (skippedTp > 0) parts.push(`${skippedTp} entri diabaikan karena sudah ada.`);
		return { message: parts.join(' ') };
	},

	async export_mapel({ cookies, locals }) {
		const sekolahId = locals.sekolah?.id;
		if (!sekolahId || !locals.user) {
			return fail(401, { fail: 'Pilih sekolah aktif terlebih dahulu.' });
		}
		const kelasIdCookie = cookies.get(cookieNames.ACTIVE_KELAS_ID) || null;
		const kelasId = kelasIdCookie && kelasIdCookie !== 'semua' ? Number(kelasIdCookie) : null;
		if (!kelasId || !Number.isInteger(kelasId) || kelasId <= 0) {
			return fail(400, { fail: 'Pilih kelas aktif terlebih dahulu.' });
		}
		const academic = await resolveSekolahAcademicContext(sekolahId);
		const kelasRow = await db.query.tableKelas.findFirst({
			columns: { id: true, nama: true },
			where: academic.activeSemesterId
				? and(
						eq(tableKelas.id, kelasId),
						eq(tableKelas.sekolahId, sekolahId),
						eq(tableKelas.semesterId, academic.activeSemesterId)
					)
				: and(eq(tableKelas.id, kelasId), eq(tableKelas.sekolahId, sekolahId))
		});
		if (!kelasRow) {
			return fail(404, { fail: 'Kelas tidak ditemukan pada semester aktif.' });
		}
		if (!isAdminUser(locals.user) && !(await canAccessKelas(locals.user, sekolahId, kelasId))) {
			return fail(403, { fail: 'Anda tidak memiliki akses untuk mengekspor kelas ini.' });
		}

		// fetch mapel and their tujuan (hanya intrakurikuler; kokurikuler dikelola terpisah)
		const mapelRows = await db.query.tableMataPelajaran.findMany({
			where: and(
				eq(tableMataPelajaran.kelasId, kelasId),
				eq(tableMataPelajaran.kategori, 'intrakurikuler')
			),
			orderBy: [asc(tableMataPelajaran.jenis), asc(tableMataPelajaran.nama)]
		});

		const tpRows = mapelRows.length
			? await db.query.tableTujuanPembelajaran.findMany({
					where: inArray(
						tableTujuanPembelajaran.mataPelajaranId,
						mapelRows.map((m) => m.id)
					),
					orderBy: [asc(tableTujuanPembelajaran.mataPelajaranId), asc(tableTujuanPembelajaran.id)]
				})
			: [];

		// Build workbook with one sheet grouped by Mata Pelajaran -> Kode -> Jenis -> KKM -> Lingkup -> Tujuan
		const header = [
			'Mata Pelajaran',
			'Kode',
			'Jenis',
			'KKM',
			'Lingkup Materi',
			'Tujuan Pembelajaran'
		];

		// group tujuan by mapel and lingkup preserving order
		const mapelOrder = mapelRows.map((m) => ({
			id: m.id,
			nama: m.nama,
			kode: m.kode ?? '',
			jenis: m.jenis ?? '',
			kkm: typeof m.kkm === 'number' ? String(m.kkm) : ''
		}));
		const tpByMapel = new Map<number, Array<{ lingkup: string; deskripsi: string }>>();
		for (const tp of tpRows) {
			const list = tpByMapel.get(tp.mataPelajaranId) ?? [];
			list.push({ lingkup: tp.lingkupMateri ?? '', deskripsi: tp.deskripsi ?? '' });
			tpByMapel.set(tp.mataPelajaranId, list);
		}

		const rows: Array<Array<string>> = [header];
		for (const m of mapelOrder) {
			const entries = tpByMapel.get(m.id) ?? [];
			if (entries.length === 0) {
				rows.push([m.nama, m.kode || '', m.jenis || '', m.kkm || '', '', '']);
				continue;
			}
			// First entry includes mapel name + meta
			let first = true;
			let lastLingkup = '';
			for (const e of entries) {
				if (first) {
					rows.push([
						m.nama,
						m.kode || '',
						m.jenis || '',
						m.kkm || '',
						e.lingkup || '',
						e.deskripsi || ''
					]);
					first = false;
					lastLingkup = e.lingkup || '';
					continue;
				}
				// Subsequent rows: blank mapel/meta cells, include lingkup only if different
				const mapelCell = '';
				const kodeCell = '';
				const jenisCell = '';
				const kkmCell = '';
				const lingkupCell = e.lingkup && e.lingkup !== lastLingkup ? e.lingkup : '';
				rows.push([mapelCell, kodeCell, jenisCell, kkmCell, lingkupCell, e.deskripsi || '']);
				lastLingkup = e.lingkup || lastLingkup;
			}
		}

		const buffer = await writeAoaToBuffer(rows);

		// try to include kelas name in filename (sanitize whitespace and dangerous chars)
		let kelasLabel = `kelas-${kelasId}`;
		try {
			const kelasRow = await db.query.tableKelas.findFirst({
				columns: { nama: true },
				where: eq(tableKelas.id, kelasId)
			});
			if (kelasRow?.nama) kelasLabel = kelasRow.nama;
		} catch {
			// ignore and fallback to kelasId
		}
		// compact label: remove dangerous chars and remove spaces so filename becomes mapel-KelasV.xlsx
		const safeLabel = kelasLabel
			.replace(/[\\/:*?"<>|]+/g, '')
			.replace(/\s+/g, '')
			.trim();
		const filename = `mapel-${safeLabel}.xlsx`;

		return new Response(Buffer.from(buffer), {
			status: 200,
			headers: {
				'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
				'Content-Disposition': `attachment; filename="${filename}"`
			}
		});
	},

	async simpan_urutan({ request, cookies, locals }) {
		const user = locals.user as { type?: string; pegawaiId?: number | null } | null;

		if (!isAdminUser(user ?? undefined)) {
			return fail(403, { fail: 'Hanya admin yang dapat mengubah urutan mata pelajaran.' });
		}

		const formData = await request.formData();
		const formKelasId = Number(formData.get('kelasId') ?? '');
		const kelasIdCookie = cookies.get(cookieNames.ACTIVE_KELAS_ID) || null;
		const cookieKelasId = kelasIdCookie && kelasIdCookie !== 'semua' ? Number(kelasIdCookie) : null;
		const kelasId = Number.isInteger(formKelasId) && formKelasId > 0 ? formKelasId : cookieKelasId;
		if (!kelasId || !Number.isFinite(kelasId)) {
			return fail(400, { fail: 'Pilih kelas aktif terlebih dahulu.' });
		}

		const sekolahId = locals.sekolah?.id;
		if (!sekolahId) return fail(400, { fail: 'Pilih sekolah aktif terlebih dahulu.' });

		let ids: unknown;
		try {
			ids = JSON.parse(String(formData.get('urutan') ?? ''));
		} catch {
			return fail(400, { fail: 'Data urutan tidak valid.' });
		}
		if (!Array.isArray(ids) || !ids.every((id) => Number.isFinite(Number(id)))) {
			return fail(400, { fail: 'Data urutan tidak valid.' });
		}

		// Pastikan kelas milik sekolah & semester aktif (cookie bisa dimanipulasi klien).
		const academic = await resolveSekolahAcademicContext(sekolahId);
		const kelas = await db.query.tableKelas.findFirst({
			columns: { id: true },
			where: academic.activeSemesterId
				? and(
						eq(tableKelas.id, kelasId),
						eq(tableKelas.sekolahId, sekolahId),
						eq(tableKelas.semesterId, academic.activeSemesterId)
					)
				: and(eq(tableKelas.id, kelasId), eq(tableKelas.sekolahId, sekolahId))
		});
		if (!kelas) return fail(404, { fail: 'Kelas tidak ditemukan pada semester aktif.' });

		const existing = await db.query.tableMataPelajaran.findMany({
			columns: { id: true, nama: true },
			where: eq(tableMataPelajaran.kelasId, kelasId)
		});
		const knownIds = new Set(existing.map((m) => m.id));
		// Buang ID asing di luar kelas ini; mapel yang tidak ikut di-drag tetap diberi urutan di belakang.
		const idList = [...new Set(ids.map(Number))].filter((id) => knownIds.has(id));
		for (const m of existing) if (!idList.includes(m.id)) idList.push(m.id);

		const pksGroup = mapelGroupSiblings(existing, PKS_PARENT_NAME, PKS_VARIANT_NAME_SET);

		await db.transaction(async (tx) => {
			for (let i = 0; i < idList.length; i++) {
				await tx
					.update(tableMataPelajaran)
					.set({ urutan: i + 1 })
					.where(eq(tableMataPelajaran.id, idList[i]));
			}

			// Varian PKS tersembunyi ikut nomor urut induknya.
			await assignSiblingUrutan(tx, pksGroup, idList);
		});

		return { success: 'Urutan mata pelajaran berhasil disimpan.' };
	},

	async pindah_urutan({ request, locals }) {
		if (!locals.user) {
			return fail(401, { fail: 'Silakan login terlebih dahulu.' });
		}
		const sekolahId = locals.sekolah?.id;
		if (!sekolahId) {
			return fail(400, { fail: 'Pilih sekolah aktif terlebih dahulu.' });
		}

		const formData = await request.formData();
		const mapelId = Number(formData.get('mapelId') ?? '');
		const targetPos = parseOptionalUrutan(formData.get('targetPos'));
		const sectionKey = String(formData.get('sectionKey') ?? '').trim() || null;

		if (!Number.isInteger(mapelId) || mapelId <= 0 || targetPos == null) {
			return fail(400, { fail: 'Nomor urut tidak valid.' });
		}

		const [academic, mapel] = await Promise.all([
			resolveSekolahAcademicContext(sekolahId),
			db.query.tableMataPelajaran.findFirst({
				columns: { id: true, kelasId: true },
				where: eq(tableMataPelajaran.id, mapelId),
				with: { kelas: { columns: { sekolahId: true, semesterId: true } } }
			})
		]);

		if (
			!mapel ||
			mapel.kelas.sekolahId !== sekolahId ||
			(academic.activeSemesterId && mapel.kelas.semesterId !== academic.activeSemesterId)
		) {
			return fail(404, { fail: 'Mata pelajaran tidak ditemukan pada semester aktif.' });
		}

		if (!(await canManageKelasMapel(locals.user, mapel.kelasId, academic.activeSemesterId))) {
			return fail(403, { fail: 'Anda tidak memiliki izin mengubah urutan mata pelajaran.' });
		}

		const isSmk = isSmkJenjang(locals.sekolah?.jenjangVariant, locals.sekolah?.jenjangPendidikan);
		await repositionMapelUrutanInKelas(db, mapel.kelasId, mapelId, targetPos, {
			scopeGroupKey: sectionKey,
			isSmk
		});
		if (mapel.kelas.semesterId) {
			await markRekapKelasStale(mapel.kelasId, mapel.kelas.semesterId);
		}
		invalidateAcademicCache(sekolahId);

		return { success: 'Nomor urut mata pelajaran berhasil diperbarui.' };
	},

	async tambah_pks({ request, cookies, locals }) {
		const user = locals.user as { type?: string; pegawaiId?: number | null } | null;
		const sekolahId = locals.sekolah?.id;
		if (!sekolahId) return fail(400, { fail: 'Pilih sekolah aktif terlebih dahulu.' });

		const formData = await request.formData();
		const formKelasId = Number(formData.get('kelasId') ?? '') || null;
		const groupKey = String(formData.get('groupKey') ?? '').trim() || null;
		const { selectedGroup, targetKelasIds, manageableKelasIds } = await resolveActionTargetKelas({
			sekolahId,
			user,
			cookies,
			groupKey,
			kelasId: formKelasId
		});
		if (!targetKelasIds.length) {
			return fail(400, { fail: 'Pilih kelompok kelas atau kelas aktif terlebih dahulu.' });
		}
		if (!manageableKelasIds.length) {
			return fail(403, { fail: 'Anda tidak memiliki akses untuk menambahkan PKS.' });
		}

		const { addPksParentToClasses } = await import('$lib/server/mapel-pks.js');
		const wasAdded = await addPksParentToClasses(manageableKelasIds);
		await propagateMapelToOtherSemesters(sekolahId, manageableKelasIds, [
			{ nama: PKS_PARENT_NAME, kode: 'PKS', kkm: 0, jenis: 'wajib' }
		]);

		if (wasAdded) {
			await markRekapForKelasIds(sekolahId, manageableKelasIds);
			invalidateAcademicCache(sekolahId);
			return {
				success: selectedGroup
					? `Mata pelajaran PKS berhasil ditambahkan ke ${selectedGroup.label}.`
					: 'Mata pelajaran PKS berhasil ditambahkan ke kelas.'
			};
		} else {
			return { success: 'Mapel PKS sudah ada' };
		}
	},

	async tambah_mapel_umum({ request, cookies, locals }) {
		const user = locals.user as { type?: string; pegawaiId?: number | null } | null;
		const sekolahId = locals.sekolah?.id;
		if (!sekolahId) return fail(400, { fail: 'Pilih sekolah aktif terlebih dahulu.' });

		const formData = await request.formData();
		const formKelasId = Number(formData.get('kelasId') ?? '') || null;
		const groupKey = String(formData.get('groupKey') ?? '').trim() || null;

		let targetKelasIds: number[];
		let selectedLabel: string | null = null;
		if (formKelasId || groupKey) {
			const resolved = await resolveActionTargetKelas({
				sekolahId,
				user,
				cookies,
				groupKey,
				kelasId: formKelasId
			});
			if (!resolved.targetKelasIds.length) {
				return fail(400, { fail: 'Kelompok kelas tidak ditemukan.' });
			}
			if (!resolved.manageableKelasIds.length) {
				return fail(403, {
					fail: 'Anda tidak memiliki hak akses untuk mengelola mata pelajaran pada kelompok ini.'
				});
			}
			targetKelasIds = resolved.manageableKelasIds;
			selectedLabel = resolved.selectedGroup?.label ?? null;
		} else {
			const academic = await resolveSekolahAcademicContext(sekolahId);
			const activeSemesterId = academic.activeSemesterId;
			const kelasIdCookie = cookies.get(cookieNames.ACTIVE_KELAS_ID) || null;
			const kelasId = kelasIdCookie && kelasIdCookie !== 'semua' ? Number(kelasIdCookie) : null;
			if (kelasId && Number.isFinite(kelasId)) {
				const cookieKelas = await db.query.tableKelas.findFirst({
					columns: { id: true },
					where: activeSemesterId
						? and(
								eq(tableKelas.id, kelasId),
								eq(tableKelas.sekolahId, sekolahId),
								eq(tableKelas.semesterId, activeSemesterId)
							)
						: and(eq(tableKelas.id, kelasId), eq(tableKelas.sekolahId, sekolahId))
				});
				if (!cookieKelas) {
					return fail(404, { fail: 'Kelas tidak ditemukan pada semester aktif.' });
				}
				if (!(await canManageKelasMapel(user, kelasId, activeSemesterId))) {
					return fail(403, {
						fail: 'Anda tidak memiliki hak akses untuk mengelola mata pelajaran.'
					});
				}
				targetKelasIds = [kelasId];
			} else {
				if (!isAdminUser(user ?? undefined)) {
					return fail(403, {
						fail: 'Hanya admin yang dapat menerapkan mapel umum ke semua kelas.'
					});
				}
				const kelasRows = await db
					.select({ id: tableKelas.id })
					.from(tableKelas)
					.where(
						activeSemesterId
							? and(
									eq(tableKelas.sekolahId, sekolahId),
									eq(tableKelas.semesterId, activeSemesterId)
								)
							: eq(tableKelas.sekolahId, sekolahId)
					);
				targetKelasIds = kelasRows.map((k) => k.id);
			}
		}

		if (!targetKelasIds.length) {
			return fail(400, { fail: 'Belum ada kelas yang terdaftar.' });
		}

		const MAPEL_UMUM = [
			{
				nama: 'Pendidikan Agama Islam dan Budi Pekerti',
				kode: 'PAI',
				jenis: 'wajib' as const,
				urutan: 1
			},
			{ nama: 'Pendidikan Pancasila', kode: 'PPKn', jenis: 'wajib' as const, urutan: 2 },
			{ nama: 'Bahasa Indonesia', kode: 'BIN', jenis: 'wajib' as const, urutan: 3 },
			{ nama: 'Matematika', kode: 'MTK', jenis: 'wajib' as const, urutan: 4 },
			{ nama: 'Ilmu Pengetahuan Alam (IPA)', kode: 'IPA', jenis: 'wajib' as const, urutan: 5 },
			{ nama: 'Ilmu Pengetahuan Sosial (IPS)', kode: 'IPS', jenis: 'wajib' as const, urutan: 6 },
			{ nama: 'Bahasa Inggris', kode: 'BIG', jenis: 'wajib' as const, urutan: 7 },
			{
				nama: 'Pendidikan Jasmani, Olahraga, dan Kesehatan (PJOK)',
				kode: 'PJOK',
				jenis: 'wajib' as const,
				urutan: 8
			},
			{ nama: 'Informatika', kode: 'INF', jenis: 'wajib' as const, urutan: 9 },
			{ nama: 'Seni dan Budaya', kode: 'SBU', jenis: 'wajib' as const, urutan: 10 },
			{
				nama: 'Prakarya dan Kewirausahaan',
				kode: 'PKWU',
				jenis: 'wajib' as const,
				urutan: 11
			},
			{ nama: 'Muatan Lokal', kode: 'MLOK', jenis: 'mulok' as const, urutan: 12 },
			{ nama: 'Mata Pelajaran Pilihan', kode: 'PIL', jenis: 'pilihan' as const, urutan: 13 }
		];

		const now = new Date().toISOString();
		let added = 0;

		const existingRows = await queryInChunks(targetKelasIds, (ids) =>
			db
				.select({ kelasId: tableMataPelajaran.kelasId, nama: tableMataPelajaran.nama })
				.from(tableMataPelajaran)
				.where(inArray(tableMataPelajaran.kelasId, ids))
		);
		const existingKeys = new Set(
			existingRows.map((r) => `${r.kelasId}:${r.nama.trim().toLowerCase()}`)
		);

		const toInsert: Array<typeof tableMataPelajaran.$inferInsert> = [];
		for (const idKelas of targetKelasIds) {
			for (const m of MAPEL_UMUM) {
				const key = `${idKelas}:${m.nama.trim().toLowerCase()}`;
				if (!existingKeys.has(key)) {
					existingKeys.add(key);
					toInsert.push({
						kelasId: idKelas,
						nama: m.nama,
						kode: m.kode,
						kkm: 75,
						jenis: m.jenis,
						urutan: m.urutan,
						createdAt: now
					});
				}
			}
		}

		if (toInsert.length > 0) {
			await db.transaction(async (tx) => {
				await insertInChunks(toInsert, isD1Runtime() ? 10 : 3, (part) =>
					tx.insert(tableMataPelajaran).values(part).onConflictDoNothing()
				);
			});
			added = toInsert.length;
		}

		await propagateMapelToOtherSemesters(
			sekolahId,
			targetKelasIds,
			MAPEL_UMUM.map((m) => ({
				nama: m.nama,
				kode: m.kode,
				kkm: 75,
				jenis: m.jenis,
				urutan: m.urutan
			}))
		);

		if (added > 0) {
			await markRekapForKelasIds(sekolahId, targetKelasIds);
			invalidateAcademicCache(sekolahId);
		}

		const targetKet = selectedLabel
			? `${selectedLabel} (${targetKelasIds.length} kelas)`
			: targetKelasIds.length > 1
				? `semua kelas (${targetKelasIds.length} kelas)`
				: 'kelas';
		return {
			success: `Mata pelajaran umum berhasil diterapkan ke ${targetKet} (${added} mapel baru ditambahkan).`
		};
	}
};
