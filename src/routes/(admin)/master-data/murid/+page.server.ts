import { menurutNamaKelas } from '$lib/tingkat';
import { menurutNama } from '$lib/urutan-nama';
import { urutanNama } from '$lib/server/urutan-nama';
import db from '$lib/server/db/index.js';
import { invalidateAcademicCache, resolveSekolahAcademicContext } from '$lib/server/db/academic';
import { ensureJurusanSchema } from '$lib/server/db/ensure-jurusan';
import { propagateExpulsionToSiblingGenap } from '$lib/server/semester-roster';
import { tableJurusan, tableKelas, tableMurid } from '$lib/server/db/schema.js';
import { fail, redirect } from '@sveltejs/kit';
import { and, asc, eq, inArray, or, sql } from 'drizzle-orm';
import { buildKelasContext } from '$lib/server/route-utils';
import { managedWaliKelasIdSet } from '$lib/server/kelas-akses';
import { pindahkanMuridKelas } from '$lib/server/murid-pindah-kelas';
import { markRekapKelasStale } from '$lib/server/rekap-nilai';
import { isAdminUser } from '../../../pengguna/permissions';
import { normalisasiBarisPerHalaman } from '$lib/utils/pagination';
import { queryInChunks, runInChunks } from '$lib/server/db/chunk';
import { loadMuridProgressionSummaries, type MuridProgresSummary } from '$lib/server/murid-riwayat';
import { deleteMuridFiles } from '$lib/server/murid-files';

/** ID unik dari form (hindari duplikat & nilai tidak valid). */
function parseMuridIds(formData: FormData, key = 'muridIds'): number[] {
	return [
		...new Set(
			formData
				.getAll(key)
				.map((id) => Number(id))
				.filter((id) => Number.isInteger(id) && id > 0)
		)
	];
}

async function markRekapForPairs(
	pairs: Array<{
		kelasId: number | null | undefined;
		semesterId: number | null | undefined;
		belumAdaKelas?: boolean | null;
	}>
) {
	const seen = new Set<string>();
	for (const p of pairs) {
		if (p.belumAdaKelas || !p.kelasId || !p.semesterId) continue;
		const key = `${p.kelasId}:${p.semesterId}`;
		if (seen.has(key)) continue;
		seen.add(key);
		await markRekapKelasStale(p.kelasId, p.semesterId);
	}
}

/** Urutan fase untuk validasi kenaikan kelas (E → F). */
function faseKeAngka(fase: string | null | undefined): number | null {
	const huruf = (fase ?? '')
		.trim()
		.replace(/^fase\s+/i, '')
		.toUpperCase();
	if (!/^[A-Z]$/.test(huruf)) return null;
	return huruf.charCodeAt(0) - 'A'.charCodeAt(0);
}

function normalizeAlumniIdentityKey(row: { id: number; nis: string; nisn: string }): string {
	const nisn = (row.nisn ?? '').trim();
	if (nisn.length >= 6 && nisn !== '-' && !/^0+$/.test(nisn)) {
		return `nisn:${nisn}`;
	}
	const nis = (row.nis ?? '').trim();
	if (nis && nis !== '-' && !/^0+$/.test(nis)) {
		return `nis:${nis}`;
	}
	return `id:${row.id}`;
}

async function loadCrossYearAlumni(sekolahId: number) {
	const rows = await db.query.tableMurid.findMany({
		where: and(eq(tableMurid.sekolahId, sekolahId), eq(tableMurid.status, 'lulus')),
		columns: {
			id: true,
			nama: true,
			nis: true,
			nisn: true,
			jenisKelamin: true,
			agama: true,
			tempatLahir: true,
			tanggalLahir: true,
			status: true,
			belumAdaKelas: true,
			tanggalKeluar: true,
			alasanKeluar: true,
			tanggalLulus: true,
			semesterId: true
		},
		with: {
			kelas: {
				columns: { id: true, nama: true, fase: true },
				with: { jurusan: { columns: { id: true, kode: true, nama: true } } }
			},
			semester: {
				columns: { id: true, tipe: true },
				with: { tahunAjaran: { columns: { nama: true } } }
			},
			ayah: { columns: { nama: true } }
		}
	});

	const byIdentity = new Map<string, (typeof rows)[number]>();
	for (const row of rows) {
		const key = normalizeAlumniIdentityKey(row);
		const existing = byIdentity.get(key);
		if (!existing) {
			byIdentity.set(key, row);
			continue;
		}
		const taA = existing.semester?.tahunAjaran?.nama ?? '';
		const taB = row.semester?.tahunAjaran?.nama ?? '';
		const cmpTa = taB.localeCompare(taA, 'id', { numeric: true });
		if (cmpTa > 0) {
			byIdentity.set(key, row);
			continue;
		}
		if (cmpTa === 0) {
			const tipeScore = (t: string | null | undefined) =>
				t === 'genap' ? 2 : t === 'ganjil' ? 1 : 0;
			const cmpTipe = tipeScore(row.semester?.tipe) - tipeScore(existing.semester?.tipe);
			if (cmpTipe > 0 || (cmpTipe === 0 && row.id > existing.id)) {
				byIdentity.set(key, row);
			}
		}
	}

	const allAlumni = [...byIdentity.values()].map((row) => ({
		...row,
		tahunLulus: (row.semester?.tahunAjaran?.nama ?? null) as string | null
	}));

	const tahunSet = new Set<string>();
	for (const a of allAlumni) {
		if (a.tahunLulus) tahunSet.add(a.tahunLulus);
	}
	const daftarTahunLulus = [...tahunSet].sort((a, b) =>
		b.localeCompare(a, 'id', { numeric: true })
	);

	return { allAlumni, daftarTahunLulus };
}

type MuridPageItem = Omit<
	Awaited<ReturnType<typeof loadCrossYearAlumni>>['allAlumni'][number],
	'jenisKelamin' | 'semesterId' | 'semester'
> & {
	progres: MuridProgresSummary | null;
};

export async function load({ locals, url, depends, parent }) {
	depends('app:murid');
	await ensureJurusanSchema();
	const search = url.searchParams.get('q');
	const parentData = await parent();
	const { sekolahId, kelasId, kelasIds, academicContext } = await buildKelasContext(
		locals,
		parentData,
		url
	);

	const activeSemesterId = academicContext?.activeSemesterId ?? null;

	// Target classes for bulk move/promote, strictly scoped to activeSemesterId.
	const [kelasTujuan, daftarJurusan] = sekolahId
		? await Promise.all([
				db.query.tableKelas
					.findMany({
						columns: { id: true, nama: true, fase: true, semesterId: true, jurusanId: true },
						with: {
							jurusan: { columns: { id: true, kode: true, nama: true } },
							semester: {
								columns: { id: true, nama: true },
								with: { tahunAjaran: { columns: { nama: true } } }
							}
						},
						where: activeSemesterId
							? and(
									eq(tableKelas.sekolahId, sekolahId),
									eq(tableKelas.semesterId, activeSemesterId)
								)
							: eq(tableKelas.sekolahId, sekolahId)
					})
					.then((rows) =>
						rows.map((kelas) => ({
							id: kelas.id,
							nama: kelas.nama,
							fase: kelas.fase,
							jurusanId: kelas.jurusanId ?? null,
							jurusan: kelas.jurusan ?? null,
							semesterId: kelas.semesterId,
							semesterNama: kelas.semester?.nama ?? '',
							tahunAjaranNama: kelas.semester?.tahunAjaran?.nama ?? ''
						}))
					),
				db.query.tableJurusan.findMany({
					columns: { id: true, kode: true, nama: true },
					where: eq(tableJurusan.sekolahId, sekolahId),
					orderBy: asc(tableJurusan.kode)
				})
			])
		: [[], []];
	const perPage = normalisasiBarisPerHalaman(url.searchParams.get('per_page'), 50);
	const requestedPage = Number(url.searchParams.get('page')) || 1;
	const pageNumber =
		Number.isFinite(requestedPage) && requestedPage > 0 ? Math.floor(requestedPage) : 1;

	const jkParam = url.searchParams.get('jk');
	const jkFilterValue = jkParam === 'L' || jkParam === 'P' ? jkParam : null;
	const jurusanParamRaw = Number(url.searchParams.get('jurusan_id'));
	const jurusanFilterId =
		Number.isInteger(jurusanParamRaw) && jurusanParamRaw > 0 ? jurusanParamRaw : null;
	const statusParam = url.searchParams.get('status') || 'aktif';
	const statusFilter =
		statusParam === 'belum_kelas'
			? eq(tableMurid.belumAdaKelas, true)
			: statusParam && statusParam !== 'semua'
				? eq(tableMurid.status, statusParam as 'aktif' | 'lulus' | 'pindah' | 'keluar')
				: undefined;

	const adminMode = isAdminUser(locals.user ?? undefined);
	const kelasParamRaw = url.searchParams.get('kelas_id');
	const pilihBelumKelas = adminMode && (kelasParamRaw === 'belum' || statusParam === 'belum_kelas');
	const effectiveKelasId = kelasParamRaw === 'belum' && adminMode ? 'belum' : kelasId;
	const waliSet =
		sekolahId && !adminMode
			? await managedWaliKelasIdSet(locals.user, sekolahId, activeSemesterId)
			: new Set<number>();
	kelasTujuan.sort((a, b) => b.semesterId - a.semesterId || menurutNamaKelas(a, b));
	const kelasKelolaMasuk = adminMode
		? kelasTujuan.filter((k) => !activeSemesterId || k.semesterId === activeSemesterId)
		: kelasTujuan.filter((k) => waliSet.has(k.id));
	const waliKelasIds = [...waliSet];
	const tahunLulusParam = url.searchParams.get('tahun_lulus')?.trim() || null;
	const isAlumniCrossYearMode = Boolean(
		sekolahId && adminMode && statusParam === 'lulus' && !kelasId
	);
	const realActiveSemesterId =
		academicContext?.tahunAjaranList?.flatMap((ta) => ta.semester).find((sem) => sem.isAktif)?.id ??
		activeSemesterId;
	const crossYearAlumni =
		adminMode && sekolahId && !kelasId ? await loadCrossYearAlumni(sekolahId) : null;

	if (!sekolahId || (!kelasIds.length && !pilihBelumKelas && !isAlumniCrossYearMode)) {
		return {
			daftarMurid: [] as MuridPageItem[],
			daftarJurusan,
			daftarTahunLulus: crossYearAlumni?.daftarTahunLulus ?? ([] as string[]),
			isAlumniMode: false,
			academicContext,
			kelasTujuan,
			kelasKelolaMasuk,
			waliKelasIds,
			statusCounts: {
				aktif: 0,
				belum_kelas: 0,
				keluar: 0,
				pindah: 0,
				lulus: crossYearAlumni?.allAlumni.length ?? 0,
				semua: 0
			},
			page: {
				kelasId: effectiveKelasId,
				jurusanId: jurusanFilterId,
				tahunLulus: null as string | null,
				search,
				status: statusParam,
				jk: null,
				currentPage: 1,
				totalPages: 1,
				totalItems: 0,
				perPage
			}
		};
	}

	const jurusanMatchingKelasIds =
		jurusanFilterId && !kelasId && !pilihBelumKelas
			? kelasTujuan
					.filter((k) => k.jurusanId === jurusanFilterId && kelasIds.includes(k.id))
					.map((k) => k.id)
			: kelasIds;

	const scopedKelasCond =
		jurusanMatchingKelasIds.length > 0
			? inArray(tableMurid.kelasId, jurusanMatchingKelasIds)
			: sql`1 = 0`;

	const baseClassFilter = pilihBelumKelas
		? and(
				eq(tableMurid.sekolahId, sekolahId),
				activeSemesterId ? eq(tableMurid.semesterId, activeSemesterId) : undefined,
				eq(tableMurid.belumAdaKelas, true)
			)
		: kelasId
			? and(
					eq(tableMurid.sekolahId, sekolahId),
					eq(tableMurid.kelasId, +kelasId),
					eq(tableMurid.belumAdaKelas, false)
				)
			: adminMode
				? jurusanFilterId
					? and(
							eq(tableMurid.sekolahId, sekolahId),
							scopedKelasCond,
							eq(tableMurid.belumAdaKelas, false)
						)
					: and(
							eq(tableMurid.sekolahId, sekolahId),
							or(
								and(scopedKelasCond, eq(tableMurid.belumAdaKelas, false)),
								and(
									activeSemesterId ? eq(tableMurid.semesterId, activeSemesterId) : undefined,
									eq(tableMurid.belumAdaKelas, true)
								)
							)
						)
				: and(
						eq(tableMurid.sekolahId, sekolahId),
						scopedKelasCond,
						eq(tableMurid.belumAdaKelas, false)
					);

	const filter = and(
		baseClassFilter,
		search ? sql`${tableMurid.nama} LIKE ${'%' + search + '%'} COLLATE NOCASE` : undefined,
		statusFilter,
		jkFilterValue ? eq(tableMurid.jenisKelamin, jkFilterValue) : undefined
	);

	const [statusCountsRaw, belumKelasCountRows, [{ totalItems }]] = await Promise.all([
		db
			.select({ status: tableMurid.status, count: sql<number>`count(*)` })
			.from(tableMurid)
			.where(baseClassFilter)
			.groupBy(tableMurid.status),
		adminMode
			? db
					.select({ count: sql<number>`count(*)` })
					.from(tableMurid)
					.where(
						and(
							eq(tableMurid.sekolahId, sekolahId),
							activeSemesterId ? eq(tableMurid.semesterId, activeSemesterId) : undefined,
							eq(tableMurid.belumAdaKelas, true)
						)
					)
			: Promise.resolve([{ count: 0 }]),
		db
			.select({ totalItems: sql<number>`count(*)` })
			.from(tableMurid)
			.where(filter)
	]);

	const countsMap: Record<string, number> = {
		aktif: 0,
		belum_kelas: belumKelasCountRows[0]?.count ?? 0,
		keluar: 0,
		pindah: 0,
		lulus: 0
	};
	let totalSemua = 0;
	for (const row of statusCountsRaw) {
		const s = row.status ?? 'aktif';
		countsMap[s] = row.count;
		totalSemua += row.count;
	}
	countsMap.semua = totalSemua;
	if (crossYearAlumni) {
		countsMap.lulus = crossYearAlumni.allAlumni.length;
	}

	if (isAlumniCrossYearMode && crossYearAlumni) {
		const searchLower = search?.trim().toLowerCase() ?? '';
		const filteredAlumni = crossYearAlumni.allAlumni
			.filter((row) => {
				if (tahunLulusParam && row.tahunLulus !== tahunLulusParam) return false;
				if (jurusanFilterId && row.kelas?.jurusan?.id !== jurusanFilterId) return false;
				if (jkFilterValue && row.jenisKelamin !== jkFilterValue) return false;
				if (searchLower) {
					const inNama = row.nama.toLowerCase().includes(searchLower);
					const inNis = (row.nis ?? '').toLowerCase().includes(searchLower);
					const inNisn = (row.nisn ?? '').toLowerCase().includes(searchLower);
					if (!inNama && !inNis && !inNisn) return false;
				}
				return true;
			})
			.sort(menurutNama);

		const total = filteredAlumni.length;
		const totalPages = Math.max(1, Math.ceil(total / perPage));
		const currentPage = Math.min(Math.max(pageNumber, 1), totalPages);
		const offset = (currentPage - 1) * perPage;

		if (pageNumber !== currentPage) {
			const params = new URLSearchParams(url.searchParams);
			if (currentPage <= 1) {
				params.delete('page');
			} else {
				params.set('page', String(currentPage));
			}
			throw redirect(303, `${url.pathname}${params.size ? `?${params}` : ''}`);
		}

		const pageRows = filteredAlumni.slice(offset, offset + perPage);
		const progresMap =
			pageRows.length > 0
				? await loadMuridProgressionSummaries(
						sekolahId,
						pageRows.map((m) => ({
							id: m.id,
							nis: m.nis,
							nisn: m.nisn,
							kelasNama: m.belumAdaKelas ? null : (m.kelas?.nama ?? null),
							status: m.status
						})),
						null,
						realActiveSemesterId
					)
				: new Map<number, MuridProgresSummary>();

		const daftarMuridAlumni: MuridPageItem[] = pageRows.map((m) => ({
			id: m.id,
			nama: m.nama,
			nis: m.nis,
			nisn: m.nisn,
			agama: m.agama,
			tempatLahir: m.tempatLahir,
			tanggalLahir: m.tanggalLahir,
			status: m.status,
			belumAdaKelas: m.belumAdaKelas,
			tanggalKeluar: m.tanggalKeluar,
			alasanKeluar: m.alasanKeluar,
			tanggalLulus: m.tanggalLulus,
			kelas: m.kelas,
			ayah: m.ayah,
			tahunLulus: m.tahunLulus,
			progres: progresMap.get(m.id) ?? null
		}));

		return {
			daftarMurid: daftarMuridAlumni,
			daftarJurusan,
			daftarTahunLulus: crossYearAlumni.daftarTahunLulus,
			isAlumniMode: true,
			academicContext,
			kelasTujuan,
			kelasKelolaMasuk,
			waliKelasIds,
			statusCounts: countsMap,
			page: {
				kelasId: null,
				jurusanId: jurusanFilterId,
				tahunLulus: tahunLulusParam,
				search,
				status: statusParam,
				jk: jkFilterValue,
				currentPage,
				totalPages,
				totalItems: total,
				perPage
			}
		};
	}

	const total = totalItems ?? 0;
	const totalPages = Math.max(1, Math.ceil(total / perPage));
	const currentPage = Math.min(Math.max(pageNumber, 1), totalPages);
	const offset = (currentPage - 1) * perPage;

	const daftarMurid = await db.query.tableMurid.findMany({
		where: filter,
		columns: {
			id: true,
			nama: true,
			nis: true,
			nisn: true,
			agama: true,
			tempatLahir: true,
			tanggalLahir: true,
			status: true,
			belumAdaKelas: true,
			tanggalKeluar: true,
			alasanKeluar: true,
			tanggalLulus: true
		},
		// Kolom identitas (kelas & nama ayah) ikut dimuat supaya halaman ini bisa
		// menjadi satu-satunya daftar murid: identitas lengkap + aksi lengkap.
		with: {
			kelas: {
				columns: { id: true, nama: true, fase: true },
				with: { jurusan: { columns: { id: true, kode: true, nama: true } } }
			},
			ayah: { columns: { nama: true } }
		},
		orderBy: urutanNama(tableMurid),
		limit: perPage,
		offset
	});

	const progresMap =
		sekolahId && daftarMurid.length > 0
			? await loadMuridProgressionSummaries(
					sekolahId,
					daftarMurid.map((m) => ({
						id: m.id,
						nis: m.nis,
						nisn: m.nisn,
						kelasNama: m.belumAdaKelas ? null : (m.kelas?.nama ?? null),
						status: m.status
					})),
					activeSemesterId,
					realActiveSemesterId
				)
			: new Map<number, MuridProgresSummary>();

	const daftarMuridDenganProgres: MuridPageItem[] = daftarMurid.map((m) => ({
		...m,
		tahunLulus: null as string | null,
		progres: progresMap.get(m.id) ?? null
	}));

	if (pageNumber !== currentPage) {
		const params = new URLSearchParams(url.searchParams);
		if (currentPage <= 1) {
			params.delete('page');
		} else {
			params.set('page', String(currentPage));
		}
		throw redirect(303, `${url.pathname}${params.size ? `?${params}` : ''}`);
	}

	return {
		daftarMurid: daftarMuridDenganProgres,
		daftarJurusan,
		daftarTahunLulus: crossYearAlumni?.daftarTahunLulus ?? ([] as string[]),
		isAlumniMode: false,
		academicContext,
		kelasTujuan,
		kelasKelolaMasuk,
		waliKelasIds,
		statusCounts: countsMap,
		page: {
			kelasId: effectiveKelasId,
			jurusanId: jurusanFilterId,
			tahunLulus: null as string | null,
			search,
			status: statusParam,
			jk: jkFilterValue,
			currentPage,
			totalPages,
			totalItems: total,
			perPage
		}
	};
}

export const actions = {
	async deleteSelected({ request, locals }) {
		const sekolahId = locals.sekolah?.id;
		if (!sekolahId) {
			return fail(401, { fail: 'Sekolah tidak ditemukan' });
		}
		if (!isAdminUser(locals.user ?? undefined)) {
			return fail(403, { fail: 'Anda tidak memiliki izin menghapus murid' });
		}

		const formData = await request.formData();
		const muridIds = parseMuridIds(formData);
		if (!muridIds.length) {
			return fail(400, { fail: 'Pilih minimal satu murid untuk dihapus' });
		}

		const academic = await resolveSekolahAcademicContext(sekolahId);
		const activeSemesterId = academic.activeSemesterId;
		const studentsToDelete = await queryInChunks(muridIds, (ids) =>
			db.query.tableMurid.findMany({
				columns: { id: true, foto: true },
				where: and(
					eq(tableMurid.sekolahId, sekolahId),
					activeSemesterId ? eq(tableMurid.semesterId, activeSemesterId) : undefined,
					inArray(tableMurid.id, ids)
				)
			})
		);
		try {
			await deleteMuridFiles(studentsToDelete);
		} catch (cause) {
			console.error('[murid] gagal menghapus berkas fisik murid massal', cause);
			return fail(502, { fail: 'Berkas murid belum dapat dihapus. Data murid tetap disimpan.' });
		}
		let terhapus = 0;
		const affectedPairs: Array<{ kelasId: number; semesterId: number; belumAdaKelas: boolean }> =
			[];
		await runInChunks(muridIds, async (ids) => {
			const rows = await db
				.delete(tableMurid)
				.where(
					and(
						eq(tableMurid.sekolahId, sekolahId),
						activeSemesterId ? eq(tableMurid.semesterId, activeSemesterId) : undefined,
						inArray(tableMurid.id, ids)
					)
				)
				.returning({
					id: tableMurid.id,
					kelasId: tableMurid.kelasId,
					semesterId: tableMurid.semesterId,
					belumAdaKelas: tableMurid.belumAdaKelas
				});
			terhapus += rows.length;
			affectedPairs.push(...rows);
		});
		await markRekapForPairs(affectedPairs);
		invalidateAcademicCache(sekolahId);

		if (!terhapus) {
			return fail(400, { fail: 'Tidak ada murid milik sekolah ini yang terhapus.' });
		}
		const dilewati = muridIds.length - terhapus;
		return {
			message: `${terhapus} murid dihapus${
				dilewati ? `, ${dilewati} dilewati (tidak ditemukan)` : ''
			}.`
		};
	},

	async pindahMurid({ request, locals }) {
		const sekolahId = locals.sekolah?.id;
		if (!sekolahId) {
			return fail(401, { fail: 'Sekolah tidak ditemukan' });
		}
		if (!isAdminUser(locals.user ?? undefined)) {
			return fail(403, { fail: 'Anda tidak memiliki izin memindahkan murid' });
		}

		const formData = await request.formData();
		const muridIds = parseMuridIds(formData);
		const kelasId = Number(formData.get('kelasId'));
		const academic = await resolveSekolahAcademicContext(sekolahId);
		const activeSemesterId = academic.activeSemesterId;

		if (!Number.isInteger(kelasId) || kelasId <= 0) {
			return fail(400, { fail: 'Pilih kelas tujuan' });
		}
		const kelasTujuan = await db.query.tableKelas.findFirst({
			columns: { id: true, semesterId: true },
			where: and(eq(tableKelas.id, kelasId), eq(tableKelas.sekolahId, sekolahId))
		});
		if (!kelasTujuan) {
			return fail(404, { fail: 'Kelas tujuan tidak ditemukan di sekolah ini' });
		}
		if (activeSemesterId && kelasTujuan.semesterId !== activeSemesterId) {
			return fail(403, { fail: 'Kelas tujuan bukan bagian dari semester aktif.' });
		}

		const sourceMurids = muridIds.length
			? await queryInChunks(muridIds, (ids) =>
					db.query.tableMurid.findMany({
						columns: { kelasId: true, semesterId: true, belumAdaKelas: true },
						where: and(eq(tableMurid.sekolahId, sekolahId), inArray(tableMurid.id, ids))
					})
				)
			: [];

		const hasil = await pindahkanMuridKelas({ sekolahId, muridIds, kelasId });
		if (!hasil.fail) {
			await markRekapForPairs([
				...sourceMurids,
				{ kelasId: kelasTujuan.id, semesterId: kelasTujuan.semesterId }
			]);
			return { message: hasil.message };
		}

		// Sebagian data bisa gagal (mis. murid beda semester). Coba per murid
		// agar yang valid tetap pindah, lalu laporkan jumlah berhasil/gagal.
		let berhasil = 0;
		const gagal: Array<{ id: number; alasan: string }> = [];
		for (const id of muridIds) {
			const satu = await pindahkanMuridKelas({ sekolahId, muridIds: [id], kelasId });
			if (satu.fail) gagal.push({ id, alasan: satu.fail });
			else berhasil += 1;
		}
		if (!berhasil) {
			return fail(400, {
				fail: `${hasil.fail} (${gagal.length} murid gagal dipindahkan)`
			});
		}
		await markRekapForPairs([
			...sourceMurids,
			{ kelasId: kelasTujuan.id, semesterId: kelasTujuan.semesterId }
		]);
		return {
			message: `${berhasil} murid dipindahkan, ${gagal.length} gagal${
				gagal.length ? ` (contoh: ${gagal[0].alasan})` : ''
			}.`
		};
	},

	/**
	 * Naik kelas massal: pindahkan murid terpilih ke kelas tujuan yang fasenya
	 * lebih tinggi (mis. Fase E → Fase F). Tiap murid divalidasi sendiri supaya
	 * satu kegagalan tidak membatalkan seluruh proses; hasil dilaporkan jumlah.
	 */
	async naikKelas({ request, locals }) {
		const sekolahId = locals.sekolah?.id;
		if (!sekolahId) return fail(401, { fail: 'Sekolah tidak ditemukan' });
		if (!isAdminUser(locals.user ?? undefined)) {
			return fail(403, { fail: 'Anda tidak memiliki izin memindahkan murid' });
		}

		const formData = await request.formData();
		const muridIds = parseMuridIds(formData);
		const kelasId = Number(formData.get('kelasId'));
		if (!muridIds.length) return fail(400, { fail: 'Pilih minimal satu murid.' });
		if (!Number.isInteger(kelasId) || kelasId <= 0) {
			return fail(400, { fail: 'Pilih kelas tujuan kenaikan kelas.' });
		}

		const academic = await resolveSekolahAcademicContext(sekolahId);
		const activeSemesterId = academic.activeSemesterId;

		const kelasTujuan = await db.query.tableKelas.findFirst({
			columns: { id: true, nama: true, fase: true, semesterId: true },
			where: and(
				eq(tableKelas.id, kelasId),
				eq(tableKelas.sekolahId, sekolahId),
				activeSemesterId ? eq(tableKelas.semesterId, activeSemesterId) : undefined
			)
		});
		if (!kelasTujuan) {
			return fail(400, { fail: 'Kelas tujuan tidak ditemukan pada semester aktif.' });
		}

		const muridRows = await queryInChunks(muridIds, async (ids) =>
			db
				.select({
					id: tableMurid.id,
					nama: tableMurid.nama,
					kelasId: tableMurid.kelasId,
					belumAdaKelas: tableMurid.belumAdaKelas,
					semesterId: tableMurid.semesterId
				})
				.from(tableMurid)
				.where(and(eq(tableMurid.sekolahId, sekolahId), inArray(tableMurid.id, ids)))
		);

		const kelasAsalIds = [
			...new Set(
				muridRows
					.filter((row) => !row.belumAdaKelas)
					.map((row) => row.kelasId)
					.filter(Boolean)
			)
		];
		const kelasAsal = kelasAsalIds.length
			? await queryInChunks(kelasAsalIds as number[], async (ids) =>
					db
						.select({ id: tableKelas.id, fase: tableKelas.fase })
						.from(tableKelas)
						.where(and(eq(tableKelas.sekolahId, sekolahId), inArray(tableKelas.id, ids)))
				)
			: [];
		const faseAsalMap = new Map(kelasAsal.map((row) => [row.id, row.fase]));
		const faseTujuan = faseKeAngka(kelasTujuan.fase);

		let berhasil = 0;
		const validIds: number[] = [];
		const gagal: Array<{ nama: string; alasan: string }> = [];
		const now = new Date().toISOString();

		for (const murid of muridRows) {
			const faseAsal = murid.belumAdaKelas ? null : faseKeAngka(faseAsalMap.get(murid.kelasId));
			if (!murid.belumAdaKelas && murid.kelasId === kelasTujuan.id) {
				gagal.push({ nama: murid.nama, alasan: 'sudah di kelas tujuan' });
				continue;
			}
			if (faseAsal != null && faseTujuan != null && faseTujuan <= faseAsal) {
				gagal.push({
					nama: murid.nama,
					alasan: `fase tujuan (${kelasTujuan.fase}) bukan fase berikutnya`
				});
				continue;
			}
			validIds.push(murid.id);
		}

		if (validIds.length > 0) {
			await runInChunks(validIds, async (ids) => {
				const rows = await db
					.update(tableMurid)
					.set({
						kelasId: kelasTujuan.id,
						semesterId: kelasTujuan.semesterId,
						belumAdaKelas: false,
						updatedAt: now
					})
					.where(and(eq(tableMurid.sekolahId, sekolahId), inArray(tableMurid.id, ids)))
					.returning({ id: tableMurid.id });
				berhasil += rows.length;
			});
		}

		if (berhasil > 0) {
			await markRekapForPairs([
				...muridRows,
				{ kelasId: kelasTujuan.id, semesterId: kelasTujuan.semesterId }
			]);
		}

		const takDitemukan = muridIds.length - muridRows.length;
		const sisaPesan = [
			gagal.length ? `${gagal.length} gagal (contoh: ${gagal[0].nama}, ${gagal[0].alasan})` : '',
			takDitemukan ? `${takDitemukan} tidak ditemukan` : ''
		]
			.filter(Boolean)
			.join(', ');

		if (!berhasil) {
			return fail(400, {
				fail: `Kenaikan kelas gagal${sisaPesan ? `: ${sisaPesan}` : ''}.`
			});
		}
		return {
			message: `${berhasil} murid naik ke kelas ${kelasTujuan.nama}${
				sisaPesan ? `, ${sisaPesan}` : ''
			}.`
		};
	},

	async keluarkanMurid({ request, locals }) {
		const sekolahId = locals.sekolah?.id;
		if (!sekolahId) return fail(401, { fail: 'Sekolah tidak ditemukan' });
		const adminMode = isAdminUser(locals.user ?? undefined);
		const waliSet = adminMode
			? new Set<number>()
			: await managedWaliKelasIdSet(locals.user, sekolahId);
		if (!adminMode && waliSet.size === 0) {
			return fail(403, { fail: 'Anda tidak memiliki izin mengelola murid' });
		}

		const formData = await request.formData();
		const muridId = Number(formData.get('muridId'));
		const modeKeluarkan =
			formData.get('modeKeluarkan')?.toString() === 'keluar_sekolah'
				? 'keluar_sekolah'
				: 'lepas_kelas';
		const tanggalKeluar =
			formData.get('tanggalKeluar')?.toString() || new Date().toISOString().split('T')[0];
		const alasanKeluar =
			formData.get('alasanKeluar')?.toString()?.trim() || 'Dikeluarkan oleh pihak sekolah';

		if (!Number.isInteger(muridId) || muridId <= 0) {
			return fail(400, { fail: 'Data murid tidak valid' });
		}

		const academic = await resolveSekolahAcademicContext(sekolahId);
		const activeSemesterId = academic.activeSemesterId;

		const targetMurid = await db.query.tableMurid.findFirst({
			columns: { id: true, kelasId: true, semesterId: true, belumAdaKelas: true, nis: true },
			where: and(
				eq(tableMurid.id, muridId),
				eq(tableMurid.sekolahId, sekolahId),
				activeSemesterId ? eq(tableMurid.semesterId, activeSemesterId) : undefined
			)
		});
		if (!targetMurid) {
			return fail(404, { fail: 'Data murid tidak ditemukan' });
		}
		if (!adminMode && (targetMurid.belumAdaKelas || !waliSet.has(targetMurid.kelasId))) {
			return fail(403, { fail: 'Anda hanya dapat mengeluarkan murid di kelas perwalian Anda' });
		}

		const now = new Date().toISOString();
		if (modeKeluarkan === 'lepas_kelas') {
			await db
				.update(tableMurid)
				.set({
					belumAdaKelas: true,
					status: 'aktif',
					tanggalKeluar: null,
					alasanKeluar: null,
					updatedAt: now
				})
				.where(and(eq(tableMurid.id, muridId), eq(tableMurid.sekolahId, sekolahId)));
			await markRekapForPairs([targetMurid]);

			return { message: 'Murid berhasil dikeluarkan dari kelas ini.' };
		}

		await db
			.update(tableMurid)
			.set({
				status: 'keluar',
				tanggalKeluar,
				alasanKeluar,
				updatedAt: now
			})
			.where(and(eq(tableMurid.id, muridId), eq(tableMurid.sekolahId, sekolahId)));
		await markRekapForPairs([targetMurid]);
		await propagateExpulsionToSiblingGenap(sekolahId, targetMurid.semesterId, [targetMurid.nis], {
			tanggalKeluar,
			alasanKeluar
		});

		return { message: 'Murid berhasil dikeluarkan dari sekolah.' };
	},

	async aktifkanMurid({ request, locals }) {
		const sekolahId = locals.sekolah?.id;
		if (!sekolahId) return fail(401, { fail: 'Sekolah tidak ditemukan' });
		const adminMode = isAdminUser(locals.user ?? undefined);
		const waliSet = adminMode
			? new Set<number>()
			: await managedWaliKelasIdSet(locals.user, sekolahId);
		if (!adminMode && waliSet.size === 0) {
			return fail(403, { fail: 'Anda tidak memiliki izin mengelola murid' });
		}

		const formData = await request.formData();
		const muridId = Number(formData.get('muridId'));
		if (!Number.isInteger(muridId) || muridId <= 0) {
			return fail(400, { fail: 'Data murid tidak valid' });
		}

		const academic = await resolveSekolahAcademicContext(sekolahId);
		const activeSemesterId = academic.activeSemesterId;

		const targetMurid = await db.query.tableMurid.findFirst({
			columns: { id: true, kelasId: true, semesterId: true, belumAdaKelas: true, nis: true },
			where: and(
				eq(tableMurid.id, muridId),
				eq(tableMurid.sekolahId, sekolahId),
				activeSemesterId ? eq(tableMurid.semesterId, activeSemesterId) : undefined
			)
		});
		if (!targetMurid) {
			return fail(404, { fail: 'Data murid tidak ditemukan' });
		}
		if (!adminMode && (targetMurid.belumAdaKelas || !waliSet.has(targetMurid.kelasId))) {
			return fail(403, { fail: 'Anda hanya dapat mengaktifkan murid di kelas perwalian Anda' });
		}

		await db
			.update(tableMurid)
			.set({
				status: 'aktif',
				tanggalKeluar: null,
				alasanKeluar: null,
				updatedAt: new Date().toISOString()
			})
			.where(and(eq(tableMurid.id, muridId), eq(tableMurid.sekolahId, sekolahId)));
		await markRekapForPairs([targetMurid]);
		invalidateAcademicCache(sekolahId);

		return { message: 'Status murid berhasil diaktifkan kembali.' };
	},

	async keluarkanBulk({ request, locals }) {
		const sekolahId = locals.sekolah?.id;
		if (!sekolahId) return fail(401, { fail: 'Sekolah tidak ditemukan' });
		const adminMode = isAdminUser(locals.user ?? undefined);
		const waliSet = adminMode
			? new Set<number>()
			: await managedWaliKelasIdSet(locals.user, sekolahId);
		if (!adminMode && waliSet.size === 0) {
			return fail(403, { fail: 'Anda tidak memiliki izin mengelola murid' });
		}

		const formData = await request.formData();
		const muridIds = parseMuridIds(formData);
		if (!muridIds.length) {
			return fail(400, { fail: 'Pilih minimal satu murid' });
		}

		const modeKeluarkan =
			formData.get('modeKeluarkan')?.toString() === 'keluar_sekolah'
				? 'keluar_sekolah'
				: 'lepas_kelas';
		const tanggalKeluar =
			formData.get('tanggalKeluar')?.toString() || new Date().toISOString().split('T')[0];
		const alasanKeluar =
			formData.get('alasanKeluar')?.toString()?.trim() || 'Dikeluarkan oleh pihak sekolah';

		const academic = await resolveSekolahAcademicContext(sekolahId);
		const activeSemesterId = academic.activeSemesterId;
		const waliIdsArr = [...waliSet];
		const now = new Date().toISOString();
		let diubah = 0;
		const affectedPairs: Array<{ kelasId: number; semesterId: number; nis: string }> = [];
		await runInChunks(muridIds, async (ids) => {
			const rows = await db
				.update(tableMurid)
				.set(
					modeKeluarkan === 'lepas_kelas'
						? {
								belumAdaKelas: true,
								status: 'aktif',
								tanggalKeluar: null,
								alasanKeluar: null,
								updatedAt: now
							}
						: {
								status: 'keluar',
								tanggalKeluar,
								alasanKeluar,
								updatedAt: now
							}
				)
				.where(
					and(
						eq(tableMurid.sekolahId, sekolahId),
						activeSemesterId ? eq(tableMurid.semesterId, activeSemesterId) : undefined,
						inArray(tableMurid.id, ids),
						!adminMode
							? and(inArray(tableMurid.kelasId, waliIdsArr), eq(tableMurid.belumAdaKelas, false))
							: undefined
					)
				)
				.returning({
					id: tableMurid.id,
					kelasId: tableMurid.kelasId,
					semesterId: tableMurid.semesterId,
					nis: tableMurid.nis
				});
			diubah += rows.length;
			affectedPairs.push(...rows);
		});
		await markRekapForPairs(affectedPairs);
		if (modeKeluarkan === 'keluar_sekolah' && affectedPairs.length > 0 && activeSemesterId) {
			await propagateExpulsionToSiblingGenap(
				sekolahId,
				activeSemesterId,
				affectedPairs.map((r) => r.nis),
				{ tanggalKeluar, alasanKeluar }
			);
		}

		if (!diubah) return fail(400, { fail: 'Tidak ada murid yang dapat dikeluarkan.' });
		const dilewati = muridIds.length - diubah;
		const sasaranLabel = modeKeluarkan === 'lepas_kelas' ? 'dari kelas' : 'dari sekolah';
		return {
			message: `${diubah} murid berhasil dikeluarkan ${sasaranLabel}${dilewati ? `, ${dilewati} dilewati` : ''}.`
		};
	},

	async masukkanMurid({ request, locals }) {
		const sekolahId = locals.sekolah?.id;
		if (!sekolahId) return fail(401, { fail: 'Sekolah tidak ditemukan' });
		const adminMode = isAdminUser(locals.user ?? undefined);
		const waliSet = adminMode
			? new Set<number>()
			: await managedWaliKelasIdSet(locals.user, sekolahId);
		if (!adminMode && waliSet.size === 0) {
			return fail(403, { fail: 'Anda tidak memiliki izin memasukkan murid ke kelas' });
		}

		const formData = await request.formData();
		const muridIds = parseMuridIds(formData);
		const kelasId = Number(formData.get('kelasId'));
		if (!muridIds.length) {
			return fail(400, { fail: 'Pilih minimal satu murid untuk dimasukkan ke kelas.' });
		}
		if (!Number.isInteger(kelasId) || kelasId <= 0) {
			return fail(400, { fail: 'Pilih kelas tujuan terlebih dahulu.' });
		}
		if (!adminMode && !waliSet.has(kelasId)) {
			return fail(403, { fail: 'Anda hanya dapat memasukkan murid ke kelas perwalian Anda.' });
		}

		const academic = await resolveSekolahAcademicContext(sekolahId);
		const activeSemesterId = academic.activeSemesterId;

		const kelasTujuan = await db.query.tableKelas.findFirst({
			columns: { id: true, nama: true, semesterId: true },
			where: and(
				eq(tableKelas.id, kelasId),
				eq(tableKelas.sekolahId, sekolahId),
				activeSemesterId ? eq(tableKelas.semesterId, activeSemesterId) : undefined
			)
		});
		if (!kelasTujuan) {
			return fail(404, { fail: 'Kelas tujuan tidak ditemukan pada semester aktif.' });
		}

		const kandidatRows = await queryInChunks(muridIds, (ids) =>
			db.query.tableMurid.findMany({
				columns: {
					id: true,
					semesterId: true,
					kelasId: true,
					belumAdaKelas: true,
					status: true
				},
				where: and(eq(tableMurid.sekolahId, sekolahId), inArray(tableMurid.id, ids))
			})
		);
		const validIds = kandidatRows
			.filter(
				(r) =>
					r.semesterId === kelasTujuan.semesterId &&
					(adminMode ||
						(r.status === 'aktif' &&
							(r.belumAdaKelas || (r.kelasId != null && waliSet.has(r.kelasId)))))
			)
			.map((r) => r.id);

		if (!validIds.length) {
			return fail(400, {
				fail: 'Murid yang dipilih tidak berada pada semester yang sama dengan kelas tujuan.'
			});
		}

		const now = new Date().toISOString();
		let dimasukkan = 0;
		await runInChunks(validIds, async (ids) => {
			const rows = await db
				.update(tableMurid)
				.set({
					kelasId: kelasTujuan.id,
					belumAdaKelas: false,
					status: 'aktif',
					tanggalKeluar: null,
					alasanKeluar: null,
					updatedAt: now
				})
				.where(and(eq(tableMurid.sekolahId, sekolahId), inArray(tableMurid.id, ids)))
				.returning({ id: tableMurid.id });
			dimasukkan += rows.length;
		});

		if (dimasukkan > 0) {
			await markRekapForPairs([{ kelasId: kelasTujuan.id, semesterId: kelasTujuan.semesterId }]);
		}

		const dilewati = muridIds.length - dimasukkan;
		return {
			message: `${dimasukkan} murid berhasil dimasukkan ke kelas ${kelasTujuan.nama}${
				dilewati ? `, ${dilewati} dilewati` : ''
			}.`
		};
	}
};
