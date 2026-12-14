import { urutanNama } from '$lib/server/urutan-nama';
import db from '$lib/server/db';
import { resolveSekolahAcademicContext } from '$lib/server/db/academic';
import { ensureKokurikulerSchema } from '$lib/server/db/ensure-kokurikuler';
import { ensureAsesmenKokurikulerSchema } from '$lib/server/db/ensure-asesmen-kokurikuler';
import {
	tableAsesmenKokurikuler,
	tableAuthUser,
	tableKelas,
	tableKokurikuler,
	tableMurid,
	tablePegawai
} from '$lib/server/db/schema';
import {
	buildKokurikulerDeskripsi,
	isNilaiKategori,
	isProfilDimensionKey,
	nilaiKategoriLabelByValue,
	nilaiKategoriOptions,
	sanitizeDimensionList,
	type NilaiKategori
} from '$lib/kokurikuler';
import {
	profilPelajarPancasilaDimensionLabelByKey,
	type DimensiProfilLulusanKey
} from '$lib/statics';
import { unflattenFormData } from '$lib/utils';
import { ownedKelasIdSet } from '$lib/server/kelas-akses';
import { muridAktifDiKelas } from '$lib/server/route-utils';
import { isAdminUser } from '../../pengguna/permissions';
import { fail, redirect } from '@sveltejs/kit';
import { asc, and, eq, inArray, or } from 'drizzle-orm';

const PER_PAGE = 20;

type KokurikulerOption = {
	id: number;
	kode: string;
	tujuan: string;
	kelasId: number;
	kelasNama: string;
	pembinaUserId: number | null;
	pembinaNama: string | null;
	canInput: boolean;
	dimensi: Array<{
		key: DimensiProfilLulusanKey;
		label: string;
	}>;
};

type NilaiRecordMap = Map<
	number,
	Map<DimensiProfilLulusanKey, { kategori: NilaiKategori; timestamp: string | null }>
>;

function mapNilaiRecords(
	records: Array<{
		muridId: number;
		dimensi: string;
		kategori: string;
		dinilaiPada: string | null;
		updatedAt: string | null;
	}>
): NilaiRecordMap {
	const nilaiByMurid: NilaiRecordMap = new Map();
	for (const record of records) {
		if (!isProfilDimensionKey(record.dimensi) || !isNilaiKategori(record.kategori)) {
			continue;
		}
		let muridMap = nilaiByMurid.get(record.muridId);
		if (!muridMap) {
			muridMap = new Map();
			nilaiByMurid.set(record.muridId, muridMap);
		}
		const timestamp = record.dinilaiPada ?? record.updatedAt ?? null;
		muridMap.set(record.dimensi, { kategori: record.kategori, timestamp });
	}
	return nilaiByMurid;
}

function emptyPayload(meta: PageMeta) {
	return {
		meta,
		kokurikulerList: [] satisfies KokurikulerOption[],
		selectedKokurikulerId: null,
		selectedKokurikuler: null,
		canInputSelected: false,
		hasMultiKelas: false,
		daftarMurid: [] as Array<{
			id: number;
			nama: string;
			no: number;
			deskripsi: string | null;
			nilaiByDimensi: Record<DimensiProfilLulusanKey, NilaiKategori | null>;
			hasNilai: boolean;
			lastUpdated: string | null;
		}>,
		summary: null,
		totalMurid: 0,
		muridCount: 0,
		kategoriOptions: nilaiKategoriOptions,
		search: null,
		page: {
			currentPage: 1,
			totalPages: 1,
			totalItems: 0,
			perPage: PER_PAGE,
			search: null
		}
	};
}

export async function load({ parent, url, depends, locals }) {
	depends('app:asesmen-kokurikuler');
	await ensureKokurikulerSchema();

	const { kelasAktif } = await parent();
	const meta: PageMeta = { title: 'Input Nilai Kokurikuler' };
	const user = locals.user;
	const sekolahId = locals.sekolah?.id ?? null;
	const activeSemesterId = sekolahId
		? (locals.activeSemesterId ?? (await resolveSekolahAcademicContext(sekolahId)).activeSemesterId)
		: null;

	if (!user || !sekolahId) {
		return emptyPayload(meta);
	}

	const requestedPageRaw = url.searchParams.get('page');
	let requestedPage = requestedPageRaw ? Number(requestedPageRaw) : 1;
	if (!Number.isInteger(requestedPage) || requestedPage < 1) {
		requestedPage = 1;
	}

	const schoolKelasRows = await db
		.select({ id: tableKelas.id, nama: tableKelas.nama })
		.from(tableKelas)
		.where(
			activeSemesterId
				? and(eq(tableKelas.sekolahId, sekolahId), eq(tableKelas.semesterId, activeSemesterId))
				: eq(tableKelas.sekolahId, sekolahId)
		)
		.orderBy(asc(tableKelas.nama));

	if (schoolKelasRows.length === 0) {
		return emptyPayload(meta);
	}

	const schoolKelasIds = schoolKelasRows.map((k) => k.id);
	const kelasNamaById = new Map(schoolKelasRows.map((k) => [k.id, k.nama]));
	const isAdmin = isAdminUser(user);
	const ownKelasIds = isAdmin
		? new Set<number>()
		: await ownedKelasIdSet(user, sekolahId, activeSemesterId);

	const activeKelasId = kelasAktif?.id && kelasNamaById.has(kelasAktif.id) ? kelasAktif.id : null;

	let whereCondition;
	if (isAdmin) {
		whereCondition = activeKelasId
			? and(
					inArray(tableKokurikuler.kelasId, schoolKelasIds),
					or(
						eq(tableKokurikuler.kelasId, activeKelasId),
						eq(tableKokurikuler.pembinaUserId, user.id)
					)
				)
			: inArray(tableKokurikuler.kelasId, schoolKelasIds);
	} else if (activeKelasId && ownKelasIds.has(activeKelasId)) {
		whereCondition = and(
			inArray(tableKokurikuler.kelasId, schoolKelasIds),
			or(eq(tableKokurikuler.kelasId, activeKelasId), eq(tableKokurikuler.pembinaUserId, user.id))
		);
	} else {
		whereCondition = and(
			inArray(tableKokurikuler.kelasId, schoolKelasIds),
			eq(tableKokurikuler.pembinaUserId, user.id)
		);
	}

	const kokurikulerRaw = await db.query.tableKokurikuler.findMany({
		where: whereCondition,
		orderBy: [
			asc(tableKokurikuler.kelasId),
			asc(tableKokurikuler.createdAt),
			asc(tableKokurikuler.id)
		]
	});

	const pembinaUserIds = [
		...new Set(kokurikulerRaw.map((k) => k.pembinaUserId).filter((v): v is number => v != null))
	];
	const pembinaUsers = pembinaUserIds.length
		? await db
				.select({
					id: tableAuthUser.id,
					username: tableAuthUser.username,
					namaLengkap: tableAuthUser.namaLengkap,
					pegawaiNama: tablePegawai.nama
				})
				.from(tableAuthUser)
				.leftJoin(tablePegawai, eq(tableAuthUser.pegawaiId, tablePegawai.id))
				.where(inArray(tableAuthUser.id, pembinaUserIds))
		: [];
	const pembinaNamaById = new Map(
		pembinaUsers.map((u) => [u.id, (u.namaLengkap || u.pegawaiNama || u.username).trim()])
	);

	const kokurikulerList: KokurikulerOption[] = kokurikulerRaw
		.map((item) => {
			const dimensi = sanitizeDimensionList(item.dimensi);
			const kelasNama = kelasNamaById.get(item.kelasId) ?? '-';
			return {
				id: item.id,
				kode: item.kode,
				tujuan: item.tujuan,
				kelasId: item.kelasId,
				kelasNama,
				pembinaUserId: item.pembinaUserId ?? null,
				pembinaNama: item.pembinaUserId ? (pembinaNamaById.get(item.pembinaUserId) ?? null) : null,
				canInput: item.pembinaUserId != null && item.pembinaUserId === user.id,
				dimensi: dimensi.map((key) => ({
					key,
					label: profilPelajarPancasilaDimensionLabelByKey[key] ?? key
				}))
			};
		})
		.sort(
			(a, b) => a.kelasNama.localeCompare(b.kelasNama, 'id') || a.kode.localeCompare(b.kode, 'id')
		);

	const hasMultiKelas = new Set(kokurikulerList.map((k) => k.kelasId)).size > 1;

	const requestedIdRaw = url.searchParams.get('kokurikuler_id');
	let requestedId = requestedIdRaw ? Number(requestedIdRaw) : null;
	if (requestedId != null && (!Number.isInteger(requestedId) || requestedId <= 0)) {
		requestedId = null;
	}

	const availableIds = new Set(kokurikulerList.map((item) => item.id));
	let selectedKokurikulerId = requestedId && availableIds.has(requestedId) ? requestedId : null;
	if (!selectedKokurikulerId && kokurikulerList.length === 1) {
		selectedKokurikulerId = kokurikulerList[0].id;
	}

	const selectedKokurikuler = selectedKokurikulerId
		? (kokurikulerList.find((item) => item.id === selectedKokurikulerId) ?? null)
		: null;

	const muridRaw = selectedKokurikuler
		? await db.query.tableMurid.findMany({
				columns: { id: true, nama: true },
				where: and(
					eq(tableMurid.kelasId, selectedKokurikuler.kelasId),
					activeSemesterId ? eq(tableMurid.semesterId, activeSemesterId) : undefined,
					muridAktifDiKelas()
				),
				orderBy: urutanNama(tableMurid)
			})
		: [];

	const rawSearch = url.searchParams.get('q')?.trim() ?? '';
	const searchTerm = rawSearch ? rawSearch : null;
	const searchLower = searchTerm ? searchTerm.toLowerCase() : null;
	const filteredMurid = searchLower
		? muridRaw.filter((murid) => murid.nama.toLowerCase().includes(searchLower))
		: muridRaw;

	const totalMurid = filteredMurid.length;
	const totalPages = Math.max(1, Math.ceil(totalMurid / PER_PAGE));
	const currentPage = Math.min(Math.max(requestedPage, 1), totalPages);
	const offset = (currentPage - 1) * PER_PAGE;
	const paginatedMurid = filteredMurid.slice(offset, offset + PER_PAGE);

	if (requestedPage !== currentPage) {
		const params = new URLSearchParams(url.searchParams);
		if (currentPage <= 1) {
			params.delete('page');
		} else {
			params.set('page', String(currentPage));
		}
		throw redirect(303, `${url.pathname}${params.size ? `?${params}` : ''}`);
	}

	let nilaiRecords: Array<{
		muridId: number;
		dimensi: string;
		kategori: string;
		dinilaiPada: string | null;
		updatedAt: string | null;
	}> = [];

	if (selectedKokurikulerId) {
		await ensureAsesmenKokurikulerSchema();
		nilaiRecords = await db.query.tableAsesmenKokurikuler.findMany({
			columns: {
				muridId: true,
				dimensi: true,
				kategori: true,
				dinilaiPada: true,
				updatedAt: true
			},
			where: eq(tableAsesmenKokurikuler.kokurikulerId, selectedKokurikulerId)
		});
	}

	const nilaiByMurid = mapNilaiRecords(nilaiRecords);

	const daftarMurid = paginatedMurid.map((murid, index) => {
		const nilaiMap = nilaiByMurid.get(murid.id) ?? new Map();
		const nilaiByDimensi = Object.create(null) as Record<
			DimensiProfilLulusanKey,
			NilaiKategori | null
		>;
		const parts: Array<{ kategori: NilaiKategori; dimensi: DimensiProfilLulusanKey }> = [];
		let lastUpdated: string | null = null;

		if (selectedKokurikuler) {
			for (const dim of selectedKokurikuler.dimensi) {
				const nilai = nilaiMap.get(dim.key);
				if (nilai) {
					nilaiByDimensi[dim.key] = nilai.kategori;
					parts.push({ kategori: nilai.kategori, dimensi: dim.key });
					if (nilai.timestamp && (!lastUpdated || nilai.timestamp > lastUpdated)) {
						lastUpdated = nilai.timestamp;
					}
				} else {
					nilaiByDimensi[dim.key] = null;
				}
			}
		}

		const deskripsi = parts.length ? buildKokurikulerDeskripsi(parts) : null;

		return {
			id: murid.id,
			nama: murid.nama,
			no: offset + index + 1,
			deskripsi,
			nilaiByDimensi,
			hasNilai: parts.length > 0,
			lastUpdated
		};
	});

	return {
		meta,
		kokurikulerList,
		selectedKokurikulerId,
		selectedKokurikuler,
		canInputSelected: Boolean(selectedKokurikuler?.canInput),
		hasMultiKelas,
		kategoriOptions: nilaiKategoriOptions,
		daftarMurid,
		search: searchTerm,
		totalMurid,
		muridCount: muridRaw.length,
		summary: selectedKokurikuler
			? {
					dimensiCount: selectedKokurikuler.dimensi.length,
					deskripsi: selectedKokurikuler.tujuan
				}
			: null,
		page: {
			currentPage,
			totalPages,
			totalItems: totalMurid,
			perPage: PER_PAGE,
			search: searchTerm
		}
	};
}

export const actions = {
	nilai: async ({ request, locals }) => {
		await ensureKokurikulerSchema();
		const sekolahId = locals.sekolah?.id;
		if (!locals.user || !sekolahId) {
			return fail(401, { fail: 'Sesi atau sekolah aktif tidak ditemukan' });
		}

		const formData = await request.formData();
		const muridIdRaw = formData.get('muridId');
		const kokurikulerIdRaw = formData.get('kokurikulerId');

		if (!muridIdRaw || !kokurikulerIdRaw) {
			return fail(400, { fail: 'Data murid atau kokurikuler tidak lengkap' });
		}

		const muridId = Number(muridIdRaw);
		const kokurikulerId = Number(kokurikulerIdRaw);
		if (!Number.isInteger(muridId) || muridId <= 0) {
			return fail(400, { fail: 'Murid tidak valid' });
		}
		if (!Number.isInteger(kokurikulerId) || kokurikulerId <= 0) {
			return fail(400, { fail: 'Kokurikuler tidak valid' });
		}

		const activeSemesterId =
			locals.activeSemesterId ?? (await resolveSekolahAcademicContext(sekolahId)).activeSemesterId;

		const [kokurikulerRow] = await db
			.select({
				id: tableKokurikuler.id,
				kelasId: tableKokurikuler.kelasId,
				dimensi: tableKokurikuler.dimensi,
				pembinaUserId: tableKokurikuler.pembinaUserId,
				sekolahId: tableKelas.sekolahId,
				semesterId: tableKelas.semesterId
			})
			.from(tableKokurikuler)
			.innerJoin(tableKelas, eq(tableKokurikuler.kelasId, tableKelas.id))
			.where(
				and(
					eq(tableKokurikuler.id, kokurikulerId),
					eq(tableKelas.sekolahId, sekolahId),
					activeSemesterId ? eq(tableKelas.semesterId, activeSemesterId) : undefined
				)
			)
			.limit(1);

		if (!kokurikulerRow) {
			return fail(404, { fail: 'Data kokurikuler tidak ditemukan pada semester aktif' });
		}

		if (!kokurikulerRow.pembinaUserId) {
			return fail(403, {
				fail: 'Pembina kokurikuler belum ditentukan. Tetapkan pembina di menu Kokurikuler terlebih dahulu.'
			});
		}

		if (kokurikulerRow.pembinaUserId !== locals.user.id) {
			return fail(403, {
				fail: 'Hanya pembina kokurikuler yang dipilih yang dapat menginput nilai kegiatan ini.'
			});
		}

		const muridRecord = await db.query.tableMurid.findFirst({
			columns: { id: true, kelasId: true },
			where: and(
				eq(tableMurid.id, muridId),
				eq(tableMurid.sekolahId, sekolahId),
				activeSemesterId ? eq(tableMurid.semesterId, activeSemesterId) : undefined,
				muridAktifDiKelas()
			)
		});
		if (!muridRecord) {
			return fail(404, { fail: 'Data murid tidak ditemukan' });
		}

		if (muridRecord.kelasId !== kokurikulerRow.kelasId) {
			return fail(400, { fail: 'Murid dan kokurikuler tidak berada pada kelas yang sama' });
		}

		const dimensiList = sanitizeDimensionList(kokurikulerRow.dimensi);
		const dimensiSet = new Set(dimensiList);

		const payload = unflattenFormData<{ nilai?: Record<string, FormDataEntryValue> }>(
			formData,
			false
		);
		const nilaiEntries = payload.nilai ?? {};

		const sanitizedEntries: Array<{
			dimensi: DimensiProfilLulusanKey;
			kategori: NilaiKategori;
		}> = [];

		for (const [dimKey, rawValue] of Object.entries(nilaiEntries)) {
			if (!isProfilDimensionKey(dimKey)) continue;
			if (!dimensiSet.has(dimKey)) continue;
			const value = typeof rawValue === 'string' ? rawValue : String(rawValue ?? '');
			if (!value) continue;
			if (!isNilaiKategori(value)) continue;
			sanitizedEntries.push({ dimensi: dimKey, kategori: value });
		}

		await ensureAsesmenKokurikulerSchema();

		await db.transaction(async (tx) => {
			await tx
				.delete(tableAsesmenKokurikuler)
				.where(
					and(
						eq(tableAsesmenKokurikuler.muridId, muridId),
						eq(tableAsesmenKokurikuler.kokurikulerId, kokurikulerId)
					)
				);

			if (sanitizedEntries.length) {
				const now = new Date().toISOString();
				await tx.insert(tableAsesmenKokurikuler).values(
					sanitizedEntries.map((entry) => ({
						muridId,
						kokurikulerId,
						dimensi: entry.dimensi,
						kategori: entry.kategori,
						dinilaiPada: now,
						updatedAt: now
					}))
				);
			}
		});

		const message = sanitizedEntries.length
			? 'Nilai kokurikuler berhasil disimpan'
			: 'Nilai kokurikuler dibersihkan';

		return {
			message,
			updated: sanitizedEntries.map((entry) => ({
				dimensi: entry.dimensi,
				kategori: entry.kategori,
				kategoriLabel: nilaiKategoriLabelByValue[entry.kategori]
			}))
		};
	}
};
