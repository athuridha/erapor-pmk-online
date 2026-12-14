import { menurutNamaKelas } from '$lib/tingkat';
import { urutanNama, urutanNamaAkun } from '$lib/server/urutan-nama';
import { CACHE_TAGS, invalidateCache, invalidatePegawaiMasterCache } from '$lib/server/cache';
import db from '$lib/server/db';
import {
	activateSchoolSemester,
	activateSchoolTahunAjaran,
	invalidateAcademicCache,
	resolveSekolahAcademicContext
} from '$lib/server/db/academic';
import {
	tableAlamat,
	tableAsesmenFormatif,
	tableAsesmenSumatif,
	tableAuthUser,
	tableEkstrakurikuler,
	tableJurusan,
	tableJurnalMengajar,
	tableKelas,
	tableKunciNilai,
	tableMataPelajaran,
	tableMurid,
	tableMuridEkstrakurikuler,
	tablePegawai,
	tableSekolah,
	tableSemester,
	tableTahunAjaran,
	tableTujuanPembelajaran,
	tableWaliMurid
} from '$lib/server/db/schema';
import { and, asc, count, desc, eq, inArray, isNull, ne, or, sql } from 'drizzle-orm';
import { chunk, insertInChunks, queryInChunks, runInChunks } from '$lib/server/db/chunk';
import { isD1Runtime } from '$lib/server/db';
import { propagateMapelToOtherSemesters } from '$lib/server/semester-roster';
import { ensureEkstrakurikulerSchema } from '$lib/server/db/ensure-ekstrakurikuler';
import { ensureJurusanSchema } from '$lib/server/db/ensure-jurusan';
import { ensureMataPelajaranKategoriSchema } from '$lib/server/db/ensure-mata-pelajaran-kategori';
import { normalizeKelompokRaporInput } from '$lib/rapor-kelompok';
import { MASTER_DATA } from '$lib/admin/master-data';
import { markRekapKelasStale } from '$lib/server/rekap-nilai';
import { normalisasiBarisPerHalaman } from '$lib/utils/pagination';

async function markRekapForKelasIds(sekolahId: number, kelasIds: number[]) {
	const uniqueIds = [...new Set(kelasIds.filter((id) => Number.isInteger(id) && id > 0))];
	if (!uniqueIds.length) return;
	const rows = await queryInChunks(uniqueIds, (ids) =>
		db
			.select({ id: tableKelas.id, semesterId: tableKelas.semesterId })
			.from(tableKelas)
			.where(and(eq(tableKelas.sekolahId, sekolahId), inArray(tableKelas.id, ids)))
	);
	for (const r of rows) {
		if (r.semesterId) await markRekapKelasStale(r.id, r.semesterId);
	}
}

export interface OpsiRelasi {
	value: number;
	label: string;
}

export type PetaRelasi = Partial<
	Record<'kelas' | 'mapel' | 'pegawai' | 'tahun_ajaran' | 'semester' | 'pembina', OpsiRelasi[]>
>;

/** Daftar pilihan relasi yang dipakai form master data. */
export async function loadOpsiRelasi(sekolahId: number): Promise<PetaRelasi> {
	const academic = await resolveSekolahAcademicContext(sekolahId);
	const activeSemesterId = academic.activeSemesterId;
	const [tahunAjaran, semester, kelas, mapel, pegawai, pembinaRows] = await Promise.all([
		db
			.select({ id: tableTahunAjaran.id, nama: tableTahunAjaran.nama })
			.from(tableTahunAjaran)
			.where(eq(tableTahunAjaran.sekolahId, sekolahId))
			.orderBy(desc(tableTahunAjaran.nama)),
		db
			.select({
				id: tableSemester.id,
				nama: tableSemester.nama,
				tahunAjaran: tableSemester.tahunAjaranId
			})
			.from(tableSemester)
			.innerJoin(tableTahunAjaran, eq(tableSemester.tahunAjaranId, tableTahunAjaran.id))
			.where(eq(tableTahunAjaran.sekolahId, sekolahId))
			.orderBy(desc(tableTahunAjaran.nama), asc(tableSemester.tipe)),
		db
			.select({ id: tableKelas.id, nama: tableKelas.nama })
			.from(tableKelas)
			.where(
				activeSemesterId
					? and(eq(tableKelas.sekolahId, sekolahId), eq(tableKelas.semesterId, activeSemesterId))
					: eq(tableKelas.sekolahId, sekolahId)
			),
		db
			.select({ id: tableMataPelajaran.id, nama: tableMataPelajaran.nama })
			.from(tableMataPelajaran)
			.innerJoin(tableKelas, eq(tableMataPelajaran.kelasId, tableKelas.id))
			.where(
				activeSemesterId
					? and(eq(tableKelas.sekolahId, sekolahId), eq(tableKelas.semesterId, activeSemesterId))
					: eq(tableKelas.sekolahId, sekolahId)
			)
			.orderBy(asc(tableMataPelajaran.nama)),
		db
			.select({ id: tablePegawai.id, nama: tablePegawai.nama })
			.from(tablePegawai)
			.where(and(eq(tablePegawai.sekolahId, sekolahId), ne(tablePegawai.nama, '-')))
			.orderBy(...urutanNama(tablePegawai)),
		db
			.select({
				id: tableAuthUser.id,
				username: tableAuthUser.username,
				namaLengkap: tableAuthUser.namaLengkap,
				type: tableAuthUser.type,
				sekolahId: tableAuthUser.sekolahId,
				pegawaiNama: tablePegawai.nama
			})
			.from(tableAuthUser)
			.leftJoin(tablePegawai, eq(tableAuthUser.pegawaiId, tablePegawai.id))
			.where(
				and(
					inArray(tableAuthUser.type, ['pembina_eskul', 'user', 'wali_kelas', 'kepala_sekolah']),
					or(eq(tableAuthUser.sekolahId, sekolahId), sql`${tableAuthUser.sekolahId} IS NULL`)
				)
			)
			.orderBy(asc(tableAuthUser.type), asc(tableAuthUser.username))
	]);

	const pembina = pembinaRows
		.map((u) => {
			const displayName = (u.namaLengkap || u.pegawaiNama || u.username).trim();
			const roleTag =
				u.type === 'pembina_eskul'
					? 'Pembina Eskul Eksternal'
					: u.type === 'wali_kelas'
						? 'Wali Kelas'
						: u.type === 'kepala_sekolah'
							? 'Kepala Sekolah'
							: 'Guru';
			return {
				value: u.id,
				label: `${displayName} (${roleTag})`
			};
		})
		.sort((a, b) => a.label.localeCompare(b.label, 'id'));

	return {
		tahun_ajaran: tahunAjaran.map((row) => ({ value: row.id, label: row.nama })),
		semester: semester.map((row) => ({
			value: row.id,
			label: `${row.nama} (${row.tahunAjaran})`
		})),
		kelas: kelas.sort(menurutNamaKelas).map((row) => ({ value: row.id, label: row.nama })),
		mapel: mapel.map((row) => ({ value: row.id, label: row.nama })),
		pegawai: pegawai.map((row) => ({ value: row.id, label: row.nama })),
		pembina
	};
}

export interface BarisMaster {
	id: number;
	[key: string]: string | number | null;
}

export interface HasilBarisMaster {
	baris: BarisMaster[];
	total: number;
	totalHalaman: number;
	perHalaman: number;
}

/** Baris tabel master data untuk satu entitas (dengan pagination server-side). */
export async function loadBarisMaster(
	sekolahId: number,
	key: string,
	opsi: {
		q?: string | null;
		page?: number;
		perPage?: number;
		kelasIdsFilter?: number[] | null;
	} = {}
): Promise<HasilBarisMaster> {
	const perHalaman = normalisasiBarisPerHalaman(String(opsi.perPage ?? 50), 50);
	const page = Math.max(1, opsi.page ?? 1);
	const q = opsi.q?.trim() ?? '';
	const like = `%${q}%`;

	const semua = await muatSemuaBaris(sekolahId, key, q, like, opsi.kelasIdsFilter ?? null);
	const total = semua.length;
	const totalHalaman = Math.max(1, Math.ceil(total / perHalaman));
	const mulai = (page - 1) * perHalaman;
	return {
		baris: semua.slice(mulai, mulai + perHalaman),
		total,
		totalHalaman,
		perHalaman
	};
}

async function muatSemuaBaris(
	sekolahId: number,
	key: string,
	q: string,
	like: string,
	kelasIdsFilter: number[] | null = null
): Promise<BarisMaster[]> {
	const academic = await resolveSekolahAcademicContext(sekolahId);
	const activeSemesterId = academic.activeSemesterId;

	switch (key) {
		case 'tahun_ajaran': {
			const rows = await db
				.select({
					id: tableTahunAjaran.id,
					nama: tableTahunAjaran.nama,
					tanggal_mulai: tableTahunAjaran.tanggalMulai,
					tanggal_selesai: tableTahunAjaran.tanggalSelesai,
					is_aktif: tableTahunAjaran.isAktif
				})
				.from(tableTahunAjaran)
				.where(
					q
						? and(eq(tableTahunAjaran.sekolahId, sekolahId), sql`tahun_ajaran.nama like ${like}`)
						: eq(tableTahunAjaran.sekolahId, sekolahId)
				)
				.orderBy(desc(tableTahunAjaran.nama));
			return rows.map((row) => ({ ...row, is_aktif: row.is_aktif ? 'Ya' : 'Tidak' }));
		}
		case 'semester': {
			const rows = await db
				.select({
					id: tableSemester.id,
					tahun_ajaran_id: tableSemester.tahunAjaranId,
					nama: tableSemester.nama,
					tahun_ajaran: sql<string>`(select ta.nama from tahun_ajaran ta where ta.id = semester.tahun_ajaran_id)`,
					tipe: tableSemester.tipe,
					tanggal_mulai: tableSemester.tanggalMulai,
					tanggal_selesai: tableSemester.tanggalSelesai,
					tanggal_bagi_raport: tableSemester.tanggalBagiRaport,
					tanggal_masuk: tableSemester.tanggalMasuk,
					is_aktif: tableSemester.isAktif
				})
				.from(tableSemester)
				.innerJoin(tableTahunAjaran, eq(tableSemester.tahunAjaranId, tableTahunAjaran.id))
				.where(
					q
						? and(
								eq(tableTahunAjaran.sekolahId, sekolahId),
								sql`(${tableSemester.nama} like ${like} or ${tableTahunAjaran.nama} like ${like})`
							)
						: eq(tableTahunAjaran.sekolahId, sekolahId)
				)
				.orderBy(desc(tableTahunAjaran.nama), asc(tableSemester.tipe));
			return rows.map((row) => ({ ...row, is_aktif: row.is_aktif ? 'Ya' : 'Tidak' }));
		}
		case 'jurusan': {
			await ensureJurusanSchema();
			const rows = await db
				.select({
					id: tableJurusan.id,
					kode: tableJurusan.kode,
					nama: tableJurusan.nama,
					jumlah_kelas: activeSemesterId
						? sql<number>`(select count(*) from kelas k where k.jurusan_id = jurusan.id and k.semester_id = ${activeSemesterId})`
						: sql<number>`(select count(*) from kelas k where k.jurusan_id = jurusan.id)`
				})
				.from(tableJurusan)
				.where(
					q
						? and(
								eq(tableJurusan.sekolahId, sekolahId),
								sql`(${tableJurusan.kode} like ${like} or ${tableJurusan.nama} like ${like})`
							)
						: eq(tableJurusan.sekolahId, sekolahId)
				)
				.orderBy(...urutanNama(tableJurusan));
			return rows;
		}
		case 'kelas': {
			const rows = await db
				.select({
					id: tableKelas.id,
					nama: tableKelas.nama,
					fase: tableKelas.fase,
					semester: sql<
						string | null
					>`(select s.nama from semester s where s.id = kelas.semester_id)`,
					wali_kelas: sql<
						string | null
					>`(select p.nama from pegawai p where p.id = kelas.wali_kelas_id)`,
					jumlah_murid: sql<number>`(select count(*) from murid m where m.kelas_id = kelas.id)`
				})
				.from(tableKelas)
				.where(
					and(
						eq(tableKelas.sekolahId, sekolahId),
						activeSemesterId ? eq(tableKelas.semesterId, activeSemesterId) : undefined,
						q ? sql`kelas.nama like ${like}` : undefined
					)
				);
			return rows.sort(menurutNamaKelas);
		}
		case 'mata_pelajaran': {
			await ensureMataPelajaranKategoriSchema();
			const hasFilter = Array.isArray(kelasIdsFilter) && kelasIdsFilter.length > 0;
			const totalKelasSekolah = hasFilter
				? kelasIdsFilter.length
				: ((
						await db
							.select({ count: count() })
							.from(tableKelas)
							.where(
								activeSemesterId
									? and(
											eq(tableKelas.sekolahId, sekolahId),
											eq(tableKelas.semesterId, activeSemesterId)
										)
									: eq(tableKelas.sekolahId, sekolahId)
							)
					)[0]?.count ?? 0);

			const filterConditions = [eq(tableKelas.sekolahId, sekolahId)];
			if (activeSemesterId) {
				filterConditions.push(eq(tableKelas.semesterId, activeSemesterId));
			}
			if (hasFilter) {
				filterConditions.push(inArray(tableMataPelajaran.kelasId, kelasIdsFilter));
			}
			if (q) {
				filterConditions.push(
					sql`(${tableMataPelajaran.nama} like ${like} or coalesce(${tableMataPelajaran.kode}, '') like ${like} or coalesce(${tableMataPelajaran.kelompokRapor}, '') like ${like})`
				);
			}

			const rows = await db
				.select({
					id: sql<number>`min(${tableMataPelajaran.id})`,
					nama: tableMataPelajaran.nama,
					jenis: sql<string>`max(${tableMataPelajaran.jenis})`,
					kategori: sql<string>`max(${tableMataPelajaran.kategori})`,
					kelompok_rapor: sql<string | null>`max(${tableMataPelajaran.kelompokRapor})`,
					kode: sql<string | null>`max(${tableMataPelajaran.kode})`,
					kkm: sql<number>`max(${tableMataPelajaran.kkm})`,
					urutan: sql<number | null>`min(${tableMataPelajaran.urutan})`,
					dapodik_pembelajaran_id: sql<
						string | null
					>`max(${tableMataPelajaran.dapodikPembelajaranId})`,
					dapodik_induk_pembelajaran_id: sql<
						string | null
					>`max(${tableMataPelajaran.dapodikIndukPembelajaranId})`,
					kelas_ids_csv: sql<string>`group_concat(distinct ${tableMataPelajaran.kelasId})`,
					total_kelas: sql<number>`count(distinct ${tableKelas.id})`,
					kelas_names: sql<string | null>`group_concat(distinct ${tableKelas.nama})`,
					pengampu: sql<string | null>`group_concat(distinct ${tablePegawai.nama})`
				})
				.from(tableMataPelajaran)
				.innerJoin(tableKelas, eq(tableMataPelajaran.kelasId, tableKelas.id))
				.leftJoin(tablePegawai, eq(tableMataPelajaran.pengampuId, tablePegawai.id))
				.where(and(...filterConditions))
				.groupBy(tableMataPelajaran.nama)
				.orderBy(
					sql`coalesce(min(${tableMataPelajaran.urutan}), 999)`,
					asc(tableMataPelajaran.nama)
				);

			return rows.map((r) => {
				const totalCount = Number(r.total_kelas ?? 0);
				const kelasLabel =
					totalKelasSekolah > 0 && totalCount >= totalKelasSekolah
						? hasFilter
							? `Semua di kelompok (${totalCount})`
							: `Semua Kelas (${totalCount})`
						: r.kelas_names || '—';
				return {
					...r,
					kode: r.kode ?? '—',
					kelompok_rapor: r.kelompok_rapor ?? null,
					pengampu: r.pengampu || '—',
					kelas: kelasLabel,
					_kelas_ids: JSON.stringify(
						(r.kelas_ids_csv ?? '')
							.split(',')
							.map((v) => Number(v.trim()))
							.filter((v) => Number.isInteger(v) && v > 0)
					)
				};
			});
		}
		case 'pengampu': {
			const rows = await db
				.select({
					id: tableMataPelajaran.id,
					nama: tableMataPelajaran.nama,
					kode: tableMataPelajaran.kode,
					kelas: tableKelas.nama,
					pengampu: tablePegawai.nama
				})
				.from(tableMataPelajaran)
				.innerJoin(tableKelas, eq(tableMataPelajaran.kelasId, tableKelas.id))
				.leftJoin(tablePegawai, eq(tableMataPelajaran.pengampuId, tablePegawai.id))
				.where(
					and(
						eq(tableKelas.sekolahId, sekolahId),
						activeSemesterId ? eq(tableKelas.semesterId, activeSemesterId) : undefined,
						q
							? sql`(${tableMataPelajaran.nama} like ${like} or ${tableKelas.nama} like ${like} or ${tablePegawai.nama} like ${like})`
							: undefined
					)
				)
				.orderBy(
					asc(tableKelas.nama),
					sql`coalesce(${tableMataPelajaran.urutan}, 999)`,
					asc(tableMataPelajaran.nama)
				);

			return rows.map((r) => ({
				...r,
				kode: r.kode ?? '—',
				pengampu: r.pengampu || '—',
				kelas: r.kelas || '—'
			}));
		}
		case 'ekstrakurikuler': {
			await ensureEkstrakurikulerSchema();
			const rows = await db
				.select({
					id: tableEkstrakurikuler.id,
					nama: tableEkstrakurikuler.nama,
					kelas_id: sql<
						string | number
					>`case when ekstrakurikuler.semua_kelas = 1 then '' else ekstrakurikuler.kelas_id end`,
					semua_kelas: tableEkstrakurikuler.semuaKelas,
					pembina_user_id: sql<string | number>`coalesce(ekstrakurikuler.pembina_user_id, '')`,
					pembina_nama: tableEkstrakurikuler.pembinaNama,
					pembina: sql<string>`coalesce(nullif(trim(ekstrakurikuler.pembina_nama), ''), (select coalesce(nullif(trim(u.nama_lengkap), ''), p.nama, u.username) from auth_user u left join pegawai p on p.id = u.pegawai_id where u.id = ekstrakurikuler.pembina_user_id), '')`,
					kelas: sql<
						string | null
					>`case when ekstrakurikuler.semua_kelas = 1 then 'Semua kelas' else (select k.nama from kelas k where k.id = ekstrakurikuler.kelas_id) end`,
					jumlah_anggota: sql<number>`(select count(*) from murid_ekstrakurikuler me where me.ekstrakurikuler_id = ekstrakurikuler.id)`
				})
				.from(tableEkstrakurikuler)
				.innerJoin(tableKelas, eq(tableEkstrakurikuler.kelasId, tableKelas.id))
				.where(
					and(
						eq(tableKelas.sekolahId, sekolahId),
						activeSemesterId ? eq(tableKelas.semesterId, activeSemesterId) : undefined,
						q ? sql`ekstrakurikuler.nama like ${like}` : undefined
					)
				)
				.orderBy(...urutanNama(tableEkstrakurikuler));
			return rows;
		}
		case 'pegawai': {
			const rows = await db
				.select({
					id: tablePegawai.id,
					nama: tablePegawai.nama,
					nip: tablePegawai.nip,
					nik: tablePegawai.nik,
					nuptk: tablePegawai.nuptk,
					dapodik_ptk_id: tablePegawai.dapodikPtkId
				})
				.from(tablePegawai)
				.where(
					q
						? and(eq(tablePegawai.sekolahId, sekolahId), sql`pegawai.nama like ${like}`)
						: eq(tablePegawai.sekolahId, sekolahId)
				)
				.orderBy(...urutanNama(tablePegawai));
			return rows;
		}
		case 'pengguna': {
			const rows = await db
				.select({
					id: tableAuthUser.id,
					username: tableAuthUser.username,
					namaLengkap: tableAuthUser.namaLengkap,
					role: tableAuthUser.type,
					pegawaiNama: tablePegawai.nama,
					nik: tablePegawai.nik,
					kelas: sql<string | null>`(select k.nama from kelas k where k.id = auth_user.kelas_id)`,
					mapel: sql<
						string | null
					>`(select mp.nama from mata_pelajaran mp where mp.id = auth_user.mata_pelajaran_id)`,
					izin: sql<number>`(select count(*) from json_each(auth_user.permissions))`,
					dibuat: tableAuthUser.createdAt
				})
				.from(tableAuthUser)
				.leftJoin(tablePegawai, eq(tableAuthUser.pegawaiId, tablePegawai.id))
				.where(
					q
						? and(
								eq(tableAuthUser.sekolahId, sekolahId),
								sql`(lower(auth_user.username) like ${like} or lower(coalesce(auth_user.nama_lengkap, '')) like ${like})`
							)
						: eq(tableAuthUser.sekolahId, sekolahId)
				)
				.orderBy(...urutanNamaAkun())
				.limit(2000);
			return rows.map((row) => ({
				...row,
				nama: row.namaLengkap ?? row.pegawaiNama ?? row.username,
				role: labelRole(row.role),
				nik_username: row.nik || row.username
			}));
		}
		case 'murid': {
			const rows = await db
				.select({
					id: tableMurid.id,
					nis: tableMurid.nis,
					nisn: tableMurid.nisn,
					nama: tableMurid.nama,
					kelas: tableKelas.nama,
					jk: tableMurid.jenisKelamin,
					agama: tableMurid.agama,
					tempat_lahir: tableMurid.tempatLahir,
					tanggal_lahir: tableMurid.tanggalLahir,
					tanggal_masuk: tableMurid.tanggalMasuk,
					pendidikan_sebelumnya: tableMurid.pendidikanSebelumnya,
					alamat_id: tableMurid.alamatId,
					alamat: tableAlamat.jalan,
					ayahId: tableMurid.ayahId,
					ibuId: tableMurid.ibuId,
					waliId: tableMurid.waliId,
					nik: tableMurid.nik,
					anak_ke: tableMurid.anakKe,
					status: tableMurid.status,
					tanggal_lulus: tableMurid.tanggalLulus
				})
				.from(tableMurid)
				.leftJoin(tableKelas, eq(tableKelas.id, tableMurid.kelasId))
				.leftJoin(tableAlamat, eq(tableAlamat.id, tableMurid.alamatId))
				.where(
					and(
						eq(tableMurid.sekolahId, sekolahId),
						activeSemesterId ? eq(tableMurid.semesterId, activeSemesterId) : undefined,
						q
							? sql`(murid.nama like ${like} or murid.nis like ${like} or murid.nisn like ${like})`
							: undefined
					)
				)
				.orderBy(...urutanNama(tableMurid))
				.limit(2000);

			const waliIds = [
				...new Set(
					rows
						.flatMap((r) => [r.ayahId, r.ibuId, r.waliId])
						.filter((id): id is number => id != null && id > 0)
				)
			];
			const waliRows = waliIds.length
				? await queryInChunks(waliIds, (ids) =>
						db
							.select({ id: tableWaliMurid.id, nama: tableWaliMurid.nama })
							.from(tableWaliMurid)
							.where(inArray(tableWaliMurid.id, ids))
					)
				: [];
			const waliNamaMap = new Map(waliRows.map((w) => [w.id, w.nama]));

			return rows.map((row) => ({
				...row,
				ayah: row.ayahId ? (waliNamaMap.get(row.ayahId) ?? null) : null,
				ibu: row.ibuId ? (waliNamaMap.get(row.ibuId) ?? null) : null,
				wali: row.waliId ? (waliNamaMap.get(row.waliId) ?? null) : null
			}));
		}
		case 'ortu': {
			const scopeSql = sql`not exists (select 1 from murid m where m.sekolah_id != ${sekolahId} and (m.ayah_id = wali_murid.id or m.ibu_id = wali_murid.id or m.wali_id = wali_murid.id))`;
			const rows = await db
				.select({
					id: tableWaliMurid.id,
					nama: tableWaliMurid.nama,
					pekerjaan: tableWaliMurid.pekerjaan,
					kontak: tableWaliMurid.kontak,
					alamat: tableWaliMurid.alamat
				})
				.from(tableWaliMurid)
				.where(q ? and(scopeSql, sql`wali_murid.nama like ${like}`) : scopeSql)
				.orderBy(...urutanNama(tableWaliMurid))
				.limit(2000);
			return rows;
		}
		case 'sekolah': {
			const rows = await db
				.select({
					id: tableSekolah.id,
					nama: tableSekolah.nama,
					npsn: tableSekolah.npsn,
					email: tableSekolah.email,
					website: tableSekolah.website,
					jenjang_pendidikan: tableSekolah.jenjangPendidikan,
					jenjang_variant: tableSekolah.jenjangVariant,
					sumatif_bobot_lingkup: tableSekolah.sumatifBobotLingkup,
					sumatif_bobot_sts: tableSekolah.sumatifBobotSts,
					sumatif_bobot_sas: tableSekolah.sumatifBobotSas,
					sumatif_bobot_rts_lingkup: tableSekolah.sumatifBobotRtsLingkup,
					sumatif_bobot_rts_sts: tableSekolah.sumatifBobotRtsSts,
					rapor_kriteria_cukup: tableSekolah.raporKriteriaCukup,
					rapor_kriteria_baik: tableSekolah.raporKriteriaBaik,
					status_kepala_sekolah: tableSekolah.statusKepalaSekolah
				})
				.from(tableSekolah)
				.where(eq(tableSekolah.id, sekolahId));
			return rows;
		}
		default:
			return [];
	}
}

export interface HasilSimpan {
	message?: string;
	fail?: string;
}

function labelRole(role: string): string {
	switch (role) {
		case 'admin':
			return 'Admin';
		case 'kepala_sekolah':
			return 'Kepala Sekolah';
		case 'wali_kelas':
			return 'Wali Kelas';
		case 'pembina_eskul':
			return 'Pembina Eskul';
		default:
			return 'Guru';
	}
}

function teks(formData: FormData, key: string) {
	const nilai = formData.get(key);
	return typeof nilai === 'string' ? nilai.trim() : '';
}

/** D1/SQLite melempar UNIQUE constraint sebagai error mentah; deteksi untuk pesan ramah. */
function isUniqueConstraintError(error: unknown): boolean {
	const message = error instanceof Error ? error.message : String(error ?? '');
	return /unique constraint failed/i.test(message);
}

/** Rangkai daftar relasi yang menghalangi penghapusan. */
function rincianRelasi(daftar: Array<[jumlah: number, label: string]>): string {
	return daftar
		.filter(([jumlah]) => jumlah > 0)
		.map(([jumlah, label]) => `${jumlah} ${label}`)
		.join(', ');
}

function angkaAtau(formData: FormData, key: string, fallback: number | null) {
	const mentah = teks(formData, key);
	if (mentah === '') return fallback;
	const nilai = Number(mentah);
	return Number.isFinite(nilai) ? nilai : fallback;
}

/**
 * Simpan data master data (tambah atau ubah).
 *
 * Validasi wajib dicek di sini; kolom yang tidak ada di form tetap utuh.
 */
export async function simpanMasterData(
	sekolahId: number,
	key: string,
	id: number | null,
	formData: FormData
): Promise<HasilSimpan> {
	const definisi = MASTER_DATA.find((item) => item.key === key);
	if (!definisi) return { fail: 'Jenis master data tidak dikenal.' };

	for (const field of definisi.fields) {
		if (field.wajib && teks(formData, field.key) === '' && field.tipe !== 'toggle') {
			return { fail: `${field.label} wajib diisi.` };
		}
	}

	const now = new Date().toISOString();

	if (definisi.formPengguna) {
		return {
			fail: 'Tambah/ubah akun pengguna dilakukan lewat form (/pengguna/form), bukan form master data.'
		};
	}

	switch (key) {
		case 'tahun_ajaran': {
			const values = {
				nama: teks(formData, 'nama'),
				tanggalMulai: teks(formData, 'tanggal_mulai') || null,
				tanggalSelesai: teks(formData, 'tanggal_selesai') || null,
				isAktif: formData.get('is_aktif') === 'on' || formData.get('is_aktif') === 'true',
				updatedAt: now
			};
			// Nama tahun ajaran unik per sekolah; tampilkan pesan jelas, bukan 500.
			const bentrok = await db
				.select({ id: tableTahunAjaran.id })
				.from(tableTahunAjaran)
				.where(
					and(
						eq(tableTahunAjaran.sekolahId, sekolahId),
						eq(tableTahunAjaran.nama, values.nama),
						id ? ne(tableTahunAjaran.id, id) : undefined
					)
				)
				.limit(1);
			if (bentrok.length) {
				return { fail: `Tahun ajaran "${values.nama}" sudah ada.` };
			}
			try {
				if (id) {
					await db
						.update(tableTahunAjaran)
						.set(values)
						.where(and(eq(tableTahunAjaran.id, id), eq(tableTahunAjaran.sekolahId, sekolahId)));
					if (values.isAktif) {
						await activateSchoolTahunAjaran(sekolahId, id);
					} else {
						invalidateAcademicCache(sekolahId);
					}
					return { message: 'Tahun ajaran diperbarui.' };
				}
				const insertedId = await db.transaction(async (tx) => {
					const [inserted] = await tx
						.insert(tableTahunAjaran)
						.values({ ...values, sekolahId, createdAt: now })
						.returning({ id: tableTahunAjaran.id });
					await tx.insert(tableSemester).values([
						{
							tahunAjaranId: inserted.id,
							tipe: 'ganjil',
							nama: 'Semester Ganjil',
							createdAt: now
						},
						{
							tahunAjaranId: inserted.id,
							tipe: 'genap',
							nama: 'Semester Genap',
							createdAt: now
						}
					]);
					return inserted.id;
				});
				if (values.isAktif) {
					await activateSchoolTahunAjaran(sekolahId, insertedId);
				} else {
					invalidateAcademicCache(sekolahId);
				}
				return { message: 'Tahun ajaran ditambahkan.' };
			} catch (error) {
				if (isUniqueConstraintError(error)) {
					return { fail: `Tahun ajaran "${values.nama}" sudah ada.` };
				}
				return { fail: error instanceof Error ? error.message : 'Gagal menyimpan tahun ajaran.' };
			}
		}
		case 'semester': {
			const tahunAjaranId = Number(teks(formData, 'tahun_ajaran_id'));
			if (!tahunAjaranId) return { fail: 'Tahun ajaran wajib dipilih.' };
			const [tahunAjaran] = await db
				.select({ id: tableTahunAjaran.id, nama: tableTahunAjaran.nama })
				.from(tableTahunAjaran)
				.where(
					and(eq(tableTahunAjaran.id, tahunAjaranId), eq(tableTahunAjaran.sekolahId, sekolahId))
				);
			if (!tahunAjaran) return { fail: 'Tahun ajaran tidak valid.' };

			const tipe = (teks(formData, 'tipe') || 'ganjil') as 'ganjil' | 'genap';
			const nama = teks(formData, 'nama');
			if (!nama) return { fail: 'Nama semester wajib diisi.' };

			// One (tahun ajaran, tipe) pair can only exist once. Tamatkan dengan
			// pesan jelas, bukan error UNIQUE constraint mentah (B3).
			const bentrok = await db
				.select({ id: tableSemester.id, nama: tableSemester.nama })
				.from(tableSemester)
				.where(
					and(
						eq(tableSemester.tahunAjaranId, tahunAjaranId),
						eq(tableSemester.tipe, tipe),
						id ? ne(tableSemester.id, id) : undefined
					)
				)
				.limit(1);
			if (bentrok.length) {
				const tipeLabel = tipe === 'ganjil' ? 'Ganjil' : 'Genap';
				return {
					fail: `Semester ${tipeLabel} untuk tahun ajaran ${tahunAjaran.nama} sudah ada ("${bentrok[0].nama}"). Pilih tipe lain, ubah semester yang sudah ada, atau buat tahun ajaran baru.`
				};
			}

			const values = {
				tahunAjaranId,
				tipe,
				nama,
				tanggalMulai: teks(formData, 'tanggal_mulai') || null,
				tanggalSelesai: teks(formData, 'tanggal_selesai') || null,
				tanggalBagiRaport: teks(formData, 'tanggal_bagi_raport') || null,
				tanggalMasuk: teks(formData, 'tanggal_masuk') || null,
				isAktif: formData.get('is_aktif') === 'on' || formData.get('is_aktif') === 'true',
				updatedAt: now
			};
			try {
				if (id) {
					const tahunAjaranIds = (
						await db
							.select({ id: tableTahunAjaran.id })
							.from(tableTahunAjaran)
							.where(eq(tableTahunAjaran.sekolahId, sekolahId))
					).map((row) => row.id);
					if (!tahunAjaranIds.length) return { fail: 'Data tidak ditemukan di sekolah ini.' };
					await db
						.update(tableSemester)
						.set(values)
						.where(
							and(eq(tableSemester.id, id), inArray(tableSemester.tahunAjaranId, tahunAjaranIds))
						);
					if (values.isAktif) {
						await activateSchoolSemester(sekolahId, id);
					} else {
						invalidateAcademicCache(sekolahId);
					}
					return { message: 'Semester diperbarui.' };
				}
				const [inserted] = await db
					.insert(tableSemester)
					.values({ ...values, createdAt: now })
					.returning({ id: tableSemester.id });
				if (values.isAktif && inserted?.id) {
					await activateSchoolSemester(sekolahId, inserted.id);
				} else {
					invalidateAcademicCache(sekolahId);
				}
				return { message: 'Semester ditambahkan.' };
			} catch (error) {
				if (isUniqueConstraintError(error)) {
					return {
						fail: 'Semester dengan tipe itu sudah ada pada tahun ajaran yang dipilih.'
					};
				}
				return {
					fail: error instanceof Error ? error.message : 'Gagal menyimpan semester.'
				};
			}
		}
		case 'kelas': {
			const tahunAjaranId = Number(teks(formData, 'tahun_ajaran_id'));
			const semesterId = Number(teks(formData, 'semester_id'));
			if (!tahunAjaranId || !semesterId) {
				return { fail: 'Tahun ajaran dan semester wajib dipilih.' };
			}
			const academic = await resolveSekolahAcademicContext(sekolahId);
			const activeSemesterId = academic.activeSemesterId;
			const [tahunAjaran] = await db
				.select({ id: tableTahunAjaran.id })
				.from(tableTahunAjaran)
				.where(
					and(eq(tableTahunAjaran.id, tahunAjaranId), eq(tableTahunAjaran.sekolahId, sekolahId))
				)
				.limit(1);
			if (!tahunAjaran) {
				return { fail: 'Tahun ajaran tidak valid untuk sekolah ini.' };
			}
			const [semester] = await db
				.select({ id: tableSemester.id })
				.from(tableSemester)
				.where(
					and(eq(tableSemester.id, semesterId), eq(tableSemester.tahunAjaranId, tahunAjaranId))
				)
				.limit(1);
			if (!semester) {
				return { fail: 'Semester tidak valid untuk tahun ajaran yang dipilih.' };
			}
			if (activeSemesterId && semester.id !== activeSemesterId) {
				return { fail: 'Kelas hanya dapat dikelola pada semester aktif.' };
			}

			const waliKelasId = Number(teks(formData, 'wali_kelas_id')) || null;
			if (waliKelasId) {
				const wali = await db.query.tablePegawai.findFirst({
					columns: { id: true },
					where: and(eq(tablePegawai.id, waliKelasId), eq(tablePegawai.sekolahId, sekolahId))
				});
				if (!wali) return { fail: 'Wali kelas tidak ditemukan di sekolah ini.' };
			}
			const values = {
				nama: teks(formData, 'nama'),
				tahunAjaranId,
				semesterId,
				fase: teks(formData, 'fase') || null,
				waliKelasId,
				updatedAt: now
			};
			if (id) {
				const existing = await db.query.tableKelas.findFirst({
					columns: { id: true, semesterId: true },
					where: and(eq(tableKelas.id, id), eq(tableKelas.sekolahId, sekolahId))
				});
				if (!existing) {
					return { fail: 'Kelas tidak ditemukan di sekolah ini.' };
				}
				if (activeSemesterId && existing.semesterId !== activeSemesterId) {
					return { fail: 'Kelas bukan bagian dari semester aktif.' };
				}
				await db
					.update(tableKelas)
					.set(values)
					.where(and(eq(tableKelas.id, id), eq(tableKelas.sekolahId, sekolahId)));
				invalidateAcademicCache(sekolahId);
				return { message: 'Kelas diperbarui.' };
			}
			await db.insert(tableKelas).values({ ...values, sekolahId, createdAt: now });
			invalidateAcademicCache(sekolahId);
			return { message: 'Kelas ditambahkan.' };
		}
		case 'mata_pelajaran': {
			await ensureMataPelajaranKategoriSchema();
			const nama = teks(formData, 'nama');
			if (!nama) return { fail: 'Nama mata pelajaran wajib diisi.' };

			const hasPengampu = formData.has('pengampu_id');
			const pengampuId = hasPengampu ? Number(teks(formData, 'pengampu_id')) || null : undefined;
			if (pengampuId) {
				const pengampu = await db.query.tablePegawai.findFirst({
					columns: { id: true },
					where: and(eq(tablePegawai.id, pengampuId), eq(tablePegawai.sekolahId, sekolahId))
				});
				if (!pengampu) return { fail: 'Guru pengampu tidak ditemukan di sekolah ini.' };
			}
			const jenis = (teks(formData, 'jenis') || 'wajib') as
				'belum_dipetakan' | 'wajib' | 'pilihan' | 'mulok' | 'kejuruan' | 'pemberdayaan';
			const kelompokRapor = normalizeKelompokRaporInput(teks(formData, 'kelompok_rapor'));
			const kategori = (teks(formData, 'kategori') || 'intrakurikuler') as
				'intrakurikuler' | 'kokurikuler';
			const kode = teks(formData, 'kode') || null;
			const kkm = angkaAtau(formData, 'kkm', 0) ?? 0;
			const hasUrutan = formData.has('urutan');
			const urutan = hasUrutan ? angkaAtau(formData, 'urutan', null) : undefined;

			const academic = await resolveSekolahAcademicContext(sekolahId);
			const activeSemesterId = academic.activeSemesterId;
			const allSchoolKelasIds = (
				await db
					.select({ id: tableKelas.id })
					.from(tableKelas)
					.where(
						activeSemesterId
							? and(
									eq(tableKelas.sekolahId, sekolahId),
									eq(tableKelas.semesterId, activeSemesterId)
								)
							: eq(tableKelas.sekolahId, sekolahId)
					)
			).map((row) => row.id);

			if (!allSchoolKelasIds.length) {
				return { fail: 'Belum ada kelas terdaftar pada semester aktif sekolah ini.' };
			}

			let scopeKelasIds: number[] = [];
			try {
				const parsedScope = JSON.parse(String(formData.get('scope_kelas_ids') ?? '[]'));
				if (Array.isArray(parsedScope)) {
					scopeKelasIds = parsedScope
						.map(Number)
						.filter((kId) => Number.isInteger(kId) && allSchoolKelasIds.includes(kId));
				}
			} catch {
				scopeKelasIds = [];
			}

			// Form mengirim checkbox `semua_kelas` + daftar `kelas_ids`; field `kelas_id`
			// tidak pernah ada, jadi jangan jadikan ketiadaannya tanda "semua kelas".
			const semuaKelas =
				formData.get('semua_kelas') === '1' || formData.get('semua_kelas') === 'on';

			const rawSelectedIds = formData.getAll('kelas_ids');
			let targetKelasIds: number[] = [];

			if (semuaKelas) {
				targetKelasIds = allSchoolKelasIds;
			} else {
				targetKelasIds = rawSelectedIds
					.map((kId) => Number(kId))
					.filter((kId) => Number.isInteger(kId) && allSchoolKelasIds.includes(kId));
			}

			if (!targetKelasIds.length) {
				if (!id) {
					return { fail: 'Pilih minimal satu kelas tujuan untuk mata pelajaran ini.' };
				}
				const scopeForRelease = scopeKelasIds.length ? scopeKelasIds : allSchoolKelasIds;
				// Mode ubah dengan 0 kelas terpilih = lepaskan mapel dari kelas pada cakupan aktif
				// (B10). Penghapusan memakai pengaman relasi yang sama dengan tombol hapus.
				const [existing] = await db
					.select({ id: tableMataPelajaran.id })
					.from(tableMataPelajaran)
					.where(
						and(
							eq(tableMataPelajaran.nama, nama),
							inArray(tableMataPelajaran.kelasId, scopeForRelease)
						)
					)
					.limit(1);
				if (!existing) {
					return { fail: `Mata pelajaran "${nama}" tidak ditemukan di kelas sekolah ini.` };
				}
				const hasilHapus = await hapusMasterData(
					sekolahId,
					'mata_pelajaran',
					existing.id,
					scopeKelasIds.length ? scopeKelasIds : null
				);
				if (hasilHapus.fail) return { fail: hasilHapus.fail };
				return {
					message: `Mata pelajaran "${nama}" dilepas. ${hasilHapus.message ?? ''}`.trim()
				};
			}

			const existingRows = await queryInChunks(targetKelasIds, (ids) =>
				db
					.select({ id: tableMataPelajaran.id, kelasId: tableMataPelajaran.kelasId })
					.from(tableMataPelajaran)
					.where(and(inArray(tableMataPelajaran.kelasId, ids), eq(tableMataPelajaran.nama, nama)))
			);
			const existingIds = existingRows.map((r) => r.id);
			const existingKelasSet = new Set(existingRows.map((r) => r.kelasId));
			const missingKelasIds = targetKelasIds.filter((kId) => !existingKelasSet.has(kId));

			if (existingIds.length > 0) {
				await runInChunks(existingIds, (ids) =>
					db
						.update(tableMataPelajaran)
						.set({
							jenis,
							kelompokRapor,
							kategori,
							kode,
							kkm,
							...(hasUrutan ? { urutan } : {}),
							...(hasPengampu ? { pengampuId } : {}),
							updatedAt: now
						})
						.where(inArray(tableMataPelajaran.id, ids))
				);
			}

			if (missingKelasIds.length > 0) {
				const insertValues = missingKelasIds.map((kId) => ({
					kelasId: kId,
					nama,
					jenis,
					kelompokRapor,
					kategori,
					kode,
					kkm,
					...(urutan !== undefined ? { urutan } : {}),
					pengampuId: hasPengampu && pengampuId ? pengampuId : null,
					createdAt: now
				}));
				await insertInChunks(insertValues, isD1Runtime() ? 11 : 3, (part) =>
					db.insert(tableMataPelajaran).values(part).onConflictDoNothing()
				);
			}

			await propagateMapelToOtherSemesters(sekolahId, targetKelasIds, [
				{
					nama,
					kode,
					kkm,
					jenis,
					kategori,
					pengampuId: hasPengampu && pengampuId ? pengampuId : null,
					urutan: urutan ?? null,
					kelompokRapor
				}
			]);
			invalidateAcademicCache(sekolahId);

			if (id && !semuaKelas) {
				const scopeForUncheck = scopeKelasIds.length ? scopeKelasIds : allSchoolKelasIds;
				const unselectedKelasIds = scopeForUncheck.filter((kId) => !targetKelasIds.includes(kId));
				if (unselectedKelasIds.length > 0) {
					const orphanedMapels = await db
						.select({ id: tableMataPelajaran.id, kelasId: tableMataPelajaran.kelasId })
						.from(tableMataPelajaran)
						.where(
							and(
								eq(tableMataPelajaran.nama, nama),
								inArray(tableMataPelajaran.kelasId, unselectedKelasIds)
							)
						);
					const orphanIds = orphanedMapels.map((m) => m.id);
					if (orphanIds.length > 0) {
						let nScores = 0;
						await runInChunks(orphanIds, async (ids) => {
							const [{ n }] = await db
								.select({ n: count() })
								.from(tableAsesmenSumatif)
								.where(inArray(tableAsesmenSumatif.mataPelajaranId, ids));
							nScores += n;
						});
						if (nScores === 0) {
							await runInChunks(orphanIds, (ids) =>
								db.delete(tableMataPelajaran).where(inArray(tableMataPelajaran.id, ids))
							);
							await markRekapForKelasIds(
								sekolahId,
								orphanedMapels.map((m) => m.kelasId)
							);
						}
					}
				}
			}

			await markRekapForKelasIds(sekolahId, targetKelasIds);

			const ketKelas =
				targetKelasIds.length === allSchoolKelasIds.length
					? 'semua kelas'
					: `${targetKelasIds.length} kelas terpilih`;
			return { message: `Mata pelajaran "${nama}" berhasil disimpan untuk ${ketKelas}.` };
		}
		case 'ekstrakurikuler': {
			await ensureEkstrakurikulerSchema();
			const kelasRaw = teks(formData, 'kelas_id');
			const semuaKelas = kelasRaw === '' ? 1 : 0;
			const nama = teks(formData, 'nama');
			const pembinaUserRaw = teks(formData, 'pembina_user_id');
			const pembinaNama = teks(formData, 'pembina_nama') || null;
			if (!nama) return { fail: 'Nama ekstrakurikuler wajib diisi.' };

			let pembinaUserId: number | null = null;
			if (pembinaUserRaw !== '') {
				const parsedPembina = Number(pembinaUserRaw);
				if (!Number.isInteger(parsedPembina) || parsedPembina <= 0) {
					return { fail: 'Akun pembina tidak valid.' };
				}
				const foundPembina = await db.query.tableAuthUser.findFirst({
					columns: { id: true },
					where: and(
						eq(tableAuthUser.id, parsedPembina),
						inArray(tableAuthUser.type, ['pembina_eskul', 'user', 'wali_kelas', 'kepala_sekolah']),
						or(eq(tableAuthUser.sekolahId, sekolahId), isNull(tableAuthUser.sekolahId))
					)
				});
				if (!foundPembina) return { fail: 'Akun pembina tidak ditemukan.' };
				pembinaUserId = foundPembina.id;
			}

			const academic = await resolveSekolahAcademicContext(sekolahId);
			const activeSemesterId = academic.activeSemesterId;

			// Kelas acuan: kelas yang dipilih, atau kelas pertama sekolah pada semester aktif.
			let kelasId = Number(kelasRaw) || null;
			if (kelasId) {
				const kelas = await db.query.tableKelas.findFirst({
					columns: { id: true },
					where: activeSemesterId
						? and(
								eq(tableKelas.id, kelasId),
								eq(tableKelas.sekolahId, sekolahId),
								eq(tableKelas.semesterId, activeSemesterId)
							)
						: and(eq(tableKelas.id, kelasId), eq(tableKelas.sekolahId, sekolahId))
				});
				if (!kelas) return { fail: 'Kelas tidak valid untuk semester aktif.' };
			} else {
				const [pertama] = await db
					.select({ id: tableKelas.id })
					.from(tableKelas)
					.where(
						activeSemesterId
							? and(
									eq(tableKelas.sekolahId, sekolahId),
									eq(tableKelas.semesterId, activeSemesterId)
								)
							: eq(tableKelas.sekolahId, sekolahId)
					)
					.orderBy(asc(tableKelas.nama))
					.limit(1);
				if (!pertama) return { fail: 'Belum ada kelas pada semester aktif sekolah ini.' };
				kelasId = pertama.id;
			}

			const bentrok = await db
				.select({ id: tableEkstrakurikuler.id })
				.from(tableEkstrakurikuler)
				.innerJoin(tableKelas, eq(tableEkstrakurikuler.kelasId, tableKelas.id))
				.where(
					and(
						eq(tableKelas.sekolahId, sekolahId),
						activeSemesterId ? eq(tableKelas.semesterId, activeSemesterId) : undefined,
						semuaKelas
							? eq(tableEkstrakurikuler.semuaKelas, 1)
							: and(
									eq(tableEkstrakurikuler.semuaKelas, 0),
									eq(tableEkstrakurikuler.kelasId, kelasId)
								),
						sql`lower(trim(ekstrakurikuler.nama)) = ${nama.toLowerCase()}`,
						id ? sql`ekstrakurikuler.id <> ${id}` : undefined
					)
				)
				.limit(1);
			if (bentrok.length) {
				return {
					fail: semuaKelas
						? 'Nama ekstrakurikuler sudah dipakai ekstrakurikuler umum lain.'
						: 'Nama ekstrakurikuler sudah ada di kelas ini.'
				};
			}

			const values = {
				nama,
				kelasId,
				semuaKelas,
				pembinaUserId,
				pembinaNama,
				updatedAt: now
			};
			if (id) {
				const kelasIds = (
					await db
						.select({ id: tableKelas.id })
						.from(tableKelas)
						.where(
							activeSemesterId
								? and(
										eq(tableKelas.sekolahId, sekolahId),
										eq(tableKelas.semesterId, activeSemesterId)
									)
								: eq(tableKelas.sekolahId, sekolahId)
						)
				).map((row) => row.id);
				if (!kelasIds.length) return { fail: 'Data tidak ditemukan pada semester aktif.' };
				await db
					.update(tableEkstrakurikuler)
					.set(values)
					.where(
						and(eq(tableEkstrakurikuler.id, id), inArray(tableEkstrakurikuler.kelasId, kelasIds))
					);
				return { message: 'Ekstrakurikuler diperbarui.' };
			}
			await db.insert(tableEkstrakurikuler).values({ ...values, createdAt: now });
			return { message: 'Ekstrakurikuler ditambahkan.' };
		}
		case 'pegawai': {
			const values = {
				nama: teks(formData, 'nama'),
				nip: teks(formData, 'nip'),
				nik: teks(formData, 'nik') || null,
				nuptk: teks(formData, 'nuptk') || null,
				dapodikPtkId: teks(formData, 'dapodik_ptk_id') || null,
				updatedAt: now
			};
			if (id) {
				await db
					.update(tablePegawai)
					.set(values)
					.where(and(eq(tablePegawai.id, id), eq(tablePegawai.sekolahId, sekolahId)));
				invalidatePegawaiMasterCache();
				return { message: 'Data pegawai diperbarui.' };
			}
			await db.insert(tablePegawai).values({ ...values, sekolahId, createdAt: now });
			return { message: 'Data pegawai ditambahkan.' };
		}
		case 'murid': {
			const kelasId = Number(teks(formData, 'kelas_id'));
			if (!kelasId) return { fail: 'Kelas wajib dipilih.' };
			const academic = await resolveSekolahAcademicContext(sekolahId);
			const activeSemesterId = academic.activeSemesterId;
			const kelas = await db.query.tableKelas.findFirst({
				columns: { id: true, semesterId: true },
				where: activeSemesterId
					? and(
							eq(tableKelas.id, kelasId),
							eq(tableKelas.sekolahId, sekolahId),
							eq(tableKelas.semesterId, activeSemesterId)
						)
					: and(eq(tableKelas.id, kelasId), eq(tableKelas.sekolahId, sekolahId))
			});
			if (!kelas) return { fail: 'Kelas tidak valid untuk semester aktif.' };

			// Alamat: pakai baris yang sudah ada milik murid sekolah ini, atau buat baru bila diisi.
			const alamatIdLamaRaw = Number(teks(formData, 'alamat_id')) || null;
			let alamatIdLama: number | null = null;
			if (alamatIdLamaRaw) {
				const ownedAlamat = await db
					.select({ id: tableMurid.id })
					.from(tableMurid)
					.where(and(eq(tableMurid.alamatId, alamatIdLamaRaw), eq(tableMurid.sekolahId, sekolahId)))
					.limit(1);
				if (ownedAlamat.length) alamatIdLama = alamatIdLamaRaw;
			}
			const alamatTeks = teks(formData, 'alamat');
			let alamatId = alamatIdLama;
			if (alamatTeks) {
				if (alamatIdLama) {
					await db
						.update(tableAlamat)
						.set({ jalan: alamatTeks, updatedAt: now })
						.where(eq(tableAlamat.id, alamatIdLama));
				} else {
					const [alamatBaru] = await db
						.insert(tableAlamat)
						.values({
							jalan: alamatTeks,
							desa: '-',
							kecamatan: '-',
							kabupaten: '-',
							createdAt: now,
							updatedAt: now
						})
						.returning({ id: tableAlamat.id });
					alamatId = alamatBaru?.id ?? null;
				}
			}

			// Ayah/ibu/wali: pakai baris yang ada dengan nama sama (dan tidak dipakai sekolah lain), atau buat baru.
			const resolusiWali = async (nama: string) => {
				if (!nama) return null;
				const [ada] = await db
					.select({ id: tableWaliMurid.id })
					.from(tableWaliMurid)
					.where(
						and(
							sql`lower(trim(wali_murid.nama)) = ${nama.toLowerCase()}`,
							sql`not exists (select 1 from murid m where m.sekolah_id != ${sekolahId} and (m.ayah_id = wali_murid.id or m.ibu_id = wali_murid.id or m.wali_id = wali_murid.id))`
						)
					)
					.limit(1);
				if (ada) return ada.id;
				const [baru] = await db
					.insert(tableWaliMurid)
					.values({ nama, pekerjaan: '-', createdAt: now, updatedAt: now })
					.returning({ id: tableWaliMurid.id });
				return baru?.id ?? null;
			};
			const ayahId = await resolusiWali(teks(formData, 'ayah_nama'));
			const ibuId = await resolusiWali(teks(formData, 'ibu_nama'));
			const waliId = await resolusiWali(teks(formData, 'wali_nama'));

			const values = {
				nis: teks(formData, 'nis'),
				nisn: teks(formData, 'nisn'),
				nama: teks(formData, 'nama'),
				kelasId,
				semesterId: kelas.semesterId,
				jenisKelamin: (teks(formData, 'jenis_kelamin') || 'L') as 'L' | 'P',
				agama: teks(formData, 'agama') || '-',
				tempatLahir: teks(formData, 'tempat_lahir') || '-',
				tanggalLahir: teks(formData, 'tanggal_lahir'),
				tanggalMasuk: teks(formData, 'tanggal_masuk'),
				pendidikanSebelumnya: teks(formData, 'pendidikan_sebelumnya') || '-',
				alamatId: alamatId ?? alamatIdLama ?? 0,
				ayahId,
				ibuId,
				waliId,
				nik: teks(formData, 'nik') || null,
				anakKe: angkaAtau(formData, 'anak_ke', null),
				status: (teks(formData, 'status') || 'aktif') as 'aktif' | 'lulus' | 'pindah' | 'keluar',
				tanggalLulus: teks(formData, 'tanggal_lulus') || null,
				updatedAt: now
			};

			if (id) {
				const existingMurid = await db.query.tableMurid.findFirst({
					columns: { kelasId: true, semesterId: true, belumAdaKelas: true },
					where: and(
						eq(tableMurid.id, id),
						eq(tableMurid.sekolahId, sekolahId),
						activeSemesterId ? eq(tableMurid.semesterId, activeSemesterId) : undefined
					)
				});
				if (!existingMurid) return { fail: 'Data murid tidak ditemukan pada semester aktif.' };
				await db
					.update(tableMurid)
					.set(values)
					.where(and(eq(tableMurid.id, id), eq(tableMurid.sekolahId, sekolahId)));
				if (!existingMurid.belumAdaKelas && existingMurid.kelasId && existingMurid.semesterId) {
					await markRekapKelasStale(existingMurid.kelasId, existingMurid.semesterId);
				}
				await markRekapKelasStale(kelasId, kelas.semesterId);
				return { message: 'Data murid diperbarui.' };
			}
			await db.insert(tableMurid).values({ ...values, sekolahId, createdAt: now });
			await markRekapKelasStale(kelasId, kelas.semesterId);
			return { message: 'Data murid ditambahkan.' };
		}
		case 'ortu': {
			const values = {
				nama: teks(formData, 'nama'),
				pekerjaan: teks(formData, 'pekerjaan') || '-',
				kontak: teks(formData, 'kontak') || null,
				alamat: teks(formData, 'alamat') || null,
				updatedAt: now
			};
			if (id) {
				const crossTenant = await db
					.select({ id: tableMurid.id })
					.from(tableMurid)
					.where(
						and(
							ne(tableMurid.sekolahId, sekolahId),
							or(eq(tableMurid.ayahId, id), eq(tableMurid.ibuId, id), eq(tableMurid.waliId, id))
						)
					)
					.limit(1);
				if (crossTenant.length) {
					return { fail: 'Data orang tua/wali ini terkait dengan murid sekolah lain.' };
				}
				await db.update(tableWaliMurid).set(values).where(eq(tableWaliMurid.id, id));
				return { message: 'Data orang tua/wali diperbarui.' };
			}
			await db.insert(tableWaliMurid).values({ ...values, createdAt: now });
			return { message: 'Data orang tua/wali ditambahkan.' };
		}
		case 'sekolah': {
			const values = {
				nama: teks(formData, 'nama'),
				npsn: teks(formData, 'npsn'),
				email: teks(formData, 'email') || '-',
				website: teks(formData, 'website') || null,
				jenjangPendidikan: (teks(formData, 'jenjang_pendidikan') || 'sma') as
					'sd' | 'smp' | 'sma' | 'slb' | 'pkbm' | 'srt',
				jenjangVariant: teks(formData, 'jenjang_variant') || null,
				raporKriteriaCukup: angkaAtau(formData, 'rapor_kriteria_cukup', 85) ?? 85,
				raporKriteriaBaik: angkaAtau(formData, 'rapor_kriteria_baik', 95) ?? 95,
				statusKepalaSekolah: (teks(formData, 'status_kepala_sekolah') || 'definitif') as
					'definitif' | 'plt',
				updatedAt: now
			};
			await db.update(tableSekolah).set(values).where(eq(tableSekolah.id, sekolahId));
			invalidateCache(CACHE_TAGS.sekolah);
			return { message: 'Profil & konfigurasi sekolah diperbarui.' };
		}
		default:
			return { fail: 'Jenis master data belum mendukung penyimpanan.' };
	}
}

export interface KelasDenganMurid {
	id: number;
	nama: string;
	semesterId: number;
	semesterNama: string;
	murid: Array<{ id: number; nama: string; nis: string }>;
}

/** Daftar kelas beserta muridnya (untuk fitur pindah murid antar kelas). */
export async function simpanMasterDataMassal(
	sekolahId: number,
	key: string,
	formData: FormData
): Promise<HasilSimpan> {
	if (key !== 'mata_pelajaran') {
		return { fail: 'Tambah massal baru tersedia untuk mata pelajaran.' };
	}
	const nama = teks(formData, 'nama');
	if (!nama) return { fail: 'Nama mata pelajaran wajib diisi.' };
	const kelasIds = [
		...new Set(
			formData
				.getAll('kelas_ids')
				.map((value) => Number(value))
				.filter((value) => Number.isInteger(value) && value > 0)
		)
	];
	if (!kelasIds.length) return { fail: 'Pilih minimal satu kelas.' };

	const academic = await resolveSekolahAcademicContext(sekolahId);
	const activeSemesterId = academic.activeSemesterId;
	const kelasValid = (
		await db
			.select({ id: tableKelas.id })
			.from(tableKelas)
			.where(
				and(
					eq(tableKelas.sekolahId, sekolahId),
					activeSemesterId ? eq(tableKelas.semesterId, activeSemesterId) : undefined,
					inArray(tableKelas.id, kelasIds)
				)
			)
	).map((row) => row.id);
	if (!kelasValid.length) return { fail: 'Kelas yang dipilih tidak valid.' };

	const sudahAda = new Set(
		(
			await db
				.select({ kelasId: tableMataPelajaran.kelasId })
				.from(tableMataPelajaran)
				.where(
					and(
						inArray(tableMataPelajaran.kelasId, kelasValid),
						sql`lower(mata_pelajaran.nama) = ${nama.toLowerCase()}`
					)
				)
		).map((row) => row.kelasId)
	);

	await ensureMataPelajaranKategoriSchema();
	const now = new Date().toISOString();
	const pengampuId = Number(teks(formData, 'pengampu_id')) || null;
	if (pengampuId) {
		const pengampu = await db.query.tablePegawai.findFirst({
			columns: { id: true },
			where: and(eq(tablePegawai.id, pengampuId), eq(tablePegawai.sekolahId, sekolahId))
		});
		if (!pengampu) return { fail: 'Guru pengampu tidak ditemukan di sekolah ini.' };
	}
	const jenis = (teks(formData, 'jenis') || 'wajib') as
		'belum_dipetakan' | 'wajib' | 'pilihan' | 'mulok' | 'kejuruan' | 'pemberdayaan';
	const kelompokRapor = normalizeKelompokRaporInput(teks(formData, 'kelompok_rapor'));
	const kode = teks(formData, 'kode') || null;
	const kkm = angkaAtau(formData, 'kkm', 0) ?? 0;
	const urutan = angkaAtau(formData, 'urutan', null);

	let dibuat = 0;
	let dilewati = 0;
	const createdKelasIds: number[] = [];
	for (const kelasId of kelasValid) {
		if (sudahAda.has(kelasId)) {
			dilewati += 1;
			continue;
		}
		await db.insert(tableMataPelajaran).values({
			kelasId,
			nama,
			jenis,
			kelompokRapor,
			kode,
			kkm,
			urutan,
			pengampuId,
			createdAt: now,
			updatedAt: now
		});
		dibuat += 1;
		createdKelasIds.push(kelasId);
	}
	if (createdKelasIds.length > 0) {
		await markRekapForKelasIds(sekolahId, createdKelasIds);
	}

	return {
		message: `${dibuat} mata pelajaran ditambahkan${dilewati ? `, ${dilewati} kelas sudah punya mapel ini` : ''}.`
	};
}

/** Hapus data master data dengan pengaman terhadap data yang masih dipakai. */
export async function hapusMasterData(
	sekolahId: number,
	key: string,
	id: number,
	scopeKelasIds: number[] | null = null
): Promise<HasilSimpan> {
	switch (key) {
		case 'tahun_ajaran': {
			const [{ n } = { n: 0 }] = await db
				.select({ n: count() })
				.from(tableKelas)
				.where(eq(tableKelas.tahunAjaranId, id));
			if (n > 0) {
				return { fail: `Tahun ajaran masih dipakai ${n} kelas. Hapus kelasnya lebih dulu.` };
			}
			await db
				.delete(tableTahunAjaran)
				.where(and(eq(tableTahunAjaran.id, id), eq(tableTahunAjaran.sekolahId, sekolahId)));
			invalidateAcademicCache(sekolahId);
			return { message: 'Tahun ajaran dihapus.' };
		}
		case 'semester': {
			const owned = await db
				.select({ id: tableSemester.id })
				.from(tableSemester)
				.innerJoin(tableTahunAjaran, eq(tableSemester.tahunAjaranId, tableTahunAjaran.id))
				.where(and(eq(tableSemester.id, id), eq(tableTahunAjaran.sekolahId, sekolahId)))
				.limit(1);
			if (!owned.length) return { fail: 'Semester tidak ditemukan di sekolah ini.' };
			const [{ n } = { n: 0 }] = await db
				.select({ n: count() })
				.from(tableKelas)
				.where(eq(tableKelas.semesterId, id));
			if (n > 0) {
				return { fail: `Semester masih dipakai ${n} kelas. Hapus kelasnya lebih dulu.` };
			}
			await db.delete(tableSemester).where(eq(tableSemester.id, id));
			invalidateAcademicCache(sekolahId);
			return { message: 'Semester dihapus.' };
		}
		case 'kelas': {
			const targetKelas = await db.query.tableKelas.findFirst({
				columns: { id: true, semesterId: true },
				where: and(eq(tableKelas.id, id), eq(tableKelas.sekolahId, sekolahId))
			});
			if (!targetKelas) return { fail: 'Kelas tidak ditemukan di sekolah ini.' };

			const [{ n } = { n: 0 }] = await db
				.select({ n: count() })
				.from(tableMurid)
				.where(and(eq(tableMurid.kelasId, id), eq(tableMurid.belumAdaKelas, false)));
			if (n > 0) {
				return { fail: `Kelas masih memiliki ${n} murid. Pindahkan muridnya lebih dulu.` };
			}
			const [{ n: nBelumAdaKelas } = { n: 0 }] = await db
				.select({ n: count() })
				.from(tableMurid)
				.where(and(eq(tableMurid.kelasId, id), eq(tableMurid.belumAdaKelas, true)));
			if (nBelumAdaKelas > 0) {
				const [penggantiMurid] = await db
					.select({ id: tableKelas.id })
					.from(tableKelas)
					.where(
						and(
							eq(tableKelas.sekolahId, sekolahId),
							eq(tableKelas.semesterId, targetKelas.semesterId),
							ne(tableKelas.id, id)
						)
					)
					.orderBy(asc(tableKelas.nama))
					.limit(1);
				if (!penggantiMurid) {
					return {
						fail: 'Kelas tidak bisa dihapus karena masih menjadi acuan siswa yang belum memiliki kelas.'
					};
				}
				await db
					.update(tableMurid)
					.set({ kelasId: penggantiMurid.id })
					.where(and(eq(tableMurid.kelasId, id), eq(tableMurid.belumAdaKelas, true)));
			}
			const [{ n: nMapel } = { n: 0 }] = await db
				.select({ n: count() })
				.from(tableMataPelajaran)
				.where(eq(tableMataPelajaran.kelasId, id));
			if (nMapel > 0) {
				return {
					fail: `Kelas masih memiliki ${nMapel} mata pelajaran. Hapus mapelnya lebih dulu.`
				};
			}
			// Ekstrakurikuler khusus kelas diblokir; ekstrakurikuler umum dipindah ke kelas lain pada semester yang sama.
			const [{ n: nEkstraKhusus } = { n: 0 }] = await db
				.select({ n: count() })
				.from(tableEkstrakurikuler)
				.where(and(eq(tableEkstrakurikuler.kelasId, id), eq(tableEkstrakurikuler.semuaKelas, 0)));
			if (nEkstraKhusus > 0) {
				return {
					fail: `Kelas masih memiliki ${nEkstraKhusus} ekstrakurikuler. Hapus ekstrakurikulernya lebih dulu.`
				};
			}
			const [{ n: nEkstraUmum } = { n: 0 }] = await db
				.select({ n: count() })
				.from(tableEkstrakurikuler)
				.where(and(eq(tableEkstrakurikuler.kelasId, id), eq(tableEkstrakurikuler.semuaKelas, 1)));
			if (nEkstraUmum > 0) {
				const [pengganti] = await db
					.select({ id: tableKelas.id })
					.from(tableKelas)
					.where(
						and(
							eq(tableKelas.sekolahId, sekolahId),
							eq(tableKelas.semesterId, targetKelas.semesterId),
							ne(tableKelas.id, id)
						)
					)
					.orderBy(asc(tableKelas.nama))
					.limit(1);
				if (!pengganti) {
					return { fail: 'Kelas tidak bisa dihapus karena dipakai ekstrakurikuler umum.' };
				}
				await db
					.update(tableEkstrakurikuler)
					.set({ kelasId: pengganti.id })
					.where(and(eq(tableEkstrakurikuler.kelasId, id), eq(tableEkstrakurikuler.semuaKelas, 1)));
			}
			// Clear the legacy account link only after every class-delete guard passed.
			await db
				.update(tableAuthUser)
				.set({ kelasId: null, updatedAt: new Date().toISOString() })
				.where(and(eq(tableAuthUser.sekolahId, sekolahId), eq(tableAuthUser.kelasId, id)));
			await db
				.delete(tableKelas)
				.where(and(eq(tableKelas.id, id), eq(tableKelas.sekolahId, sekolahId)));
			invalidateAcademicCache(sekolahId);
			return { message: 'Kelas dihapus.' };
		}
		case 'mata_pelajaran': {
			const target = await db.query.tableMataPelajaran.findFirst({
				where: eq(tableMataPelajaran.id, id),
				columns: { id: true, nama: true }
			});
			if (!target) return { fail: 'Mata pelajaran tidak ditemukan.' };

			const academic = await resolveSekolahAcademicContext(sekolahId);
			const activeSemesterId = academic.activeSemesterId;
			const schoolKelasIds = (
				await db
					.select({ id: tableKelas.id })
					.from(tableKelas)
					.where(
						activeSemesterId
							? and(
									eq(tableKelas.sekolahId, sekolahId),
									eq(tableKelas.semesterId, activeSemesterId)
								)
							: eq(tableKelas.sekolahId, sekolahId)
					)
			).map((r) => r.id);
			const kelasIds =
				Array.isArray(scopeKelasIds) && scopeKelasIds.length > 0
					? schoolKelasIds.filter((kId) => scopeKelasIds.includes(kId))
					: schoolKelasIds;
			if (!kelasIds.length) return { fail: 'Belum ada kelas pada cakupan ini.' };

			const matchingMapels = await db
				.select({ id: tableMataPelajaran.id, kelasId: tableMataPelajaran.kelasId })
				.from(tableMataPelajaran)
				.where(
					and(
						eq(tableMataPelajaran.nama, target.nama),
						inArray(tableMataPelajaran.kelasId, kelasIds)
					)
				);
			const matchingIds = matchingMapels.map((m) => m.id);
			if (!matchingIds.length) return { fail: 'Mata pelajaran tidak ditemukan di sekolah ini.' };

			// Samakan perilaku dengan hapus Kelas: tolak dengan rincian relasi,
			// jangan biarkan FK constraint gagal diam-diam (B5/B6).
			let nilaiSumatif = 0;
			let nilaiFormatif = 0;
			let jumlahTp = 0;
			let jumlahJurnal = 0;
			let jumlahAkun = 0;
			let jumlahKunci = 0;
			await runInChunks(matchingIds, async (ids) => {
				const [[sumatif], [formatif], [tp], [jurnal], [akun], [kunci]] = await Promise.all([
					db
						.select({ n: count() })
						.from(tableAsesmenSumatif)
						.where(inArray(tableAsesmenSumatif.mataPelajaranId, ids)),
					db
						.select({ n: count() })
						.from(tableAsesmenFormatif)
						.where(inArray(tableAsesmenFormatif.mataPelajaranId, ids)),
					db
						.select({ n: count() })
						.from(tableTujuanPembelajaran)
						.where(inArray(tableTujuanPembelajaran.mataPelajaranId, ids)),
					db
						.select({ n: count() })
						.from(tableJurnalMengajar)
						.where(inArray(tableJurnalMengajar.mataPelajaranId, ids)),
					db
						.select({ n: count() })
						.from(tableAuthUser)
						.where(inArray(tableAuthUser.mataPelajaranId, ids)),
					db
						.select({ n: count() })
						.from(tableKunciNilai)
						.where(inArray(tableKunciNilai.mataPelajaranId, ids))
				]);
				nilaiSumatif += sumatif?.n ?? 0;
				nilaiFormatif += formatif?.n ?? 0;
				jumlahTp += tp?.n ?? 0;
				jumlahJurnal += jurnal?.n ?? 0;
				jumlahAkun += akun?.n ?? 0;
				jumlahKunci += kunci?.n ?? 0;
			});

			const rincian = rincianRelasi([
				[nilaiSumatif, 'nilai sumatif'],
				[nilaiFormatif, 'nilai formatif'],
				[jumlahTp, 'tujuan pembelajaran'],
				[jumlahJurnal, 'jurnal mengajar'],
				[jumlahAkun, 'akun guru'],
				[jumlahKunci, 'kunci nilai']
			]);
			if (rincian) {
				return {
					fail: `Mata pelajaran "${target.nama}" masih dipakai: ${rincian}. Lepaskan relasinya lebih dulu, lalu hapus lagi.`
				};
			}

			try {
				await runInChunks(matchingIds, (ids) =>
					db.delete(tableMataPelajaran).where(inArray(tableMataPelajaran.id, ids))
				);
			} catch (error) {
				return {
					fail: `Mata pelajaran "${target.nama}" gagal dihapus: ${
						error instanceof Error ? error.message : 'masih berelasi'
					}.`
				};
			}
			await markRekapForKelasIds(
				sekolahId,
				matchingMapels.map((m) => m.kelasId)
			);
			return { message: `Mata pelajaran "${target.nama}" berhasil dihapus.` };
		}
		case 'ekstrakurikuler': {
			const academic = await resolveSekolahAcademicContext(sekolahId);
			const activeSemesterId = academic.activeSemesterId;
			const ekstra = await db
				.select({ id: tableEkstrakurikuler.id })
				.from(tableEkstrakurikuler)
				.innerJoin(tableKelas, eq(tableEkstrakurikuler.kelasId, tableKelas.id))
				.where(
					and(
						eq(tableEkstrakurikuler.id, id),
						eq(tableKelas.sekolahId, sekolahId),
						activeSemesterId ? eq(tableKelas.semesterId, activeSemesterId) : undefined
					)
				)
				.limit(1);
			if (!ekstra.length) return { fail: 'Ekstrakurikuler tidak ditemukan.' };
			await db.delete(tableEkstrakurikuler).where(eq(tableEkstrakurikuler.id, id));
			return { message: 'Ekstrakurikuler dihapus.' };
		}
		case 'pengguna': {
			const akun = await db.query.tableAuthUser.findFirst({
				columns: {
					id: true,
					username: true,
					type: true,
					operatorLevel: true,
					pegawaiId: true,
					sekolahId: true
				},
				where: eq(tableAuthUser.id, id)
			});
			if (!akun) return { fail: 'Akun pengguna tidak ditemukan.' };
			if (akun.id === 1 || akun.username.trim().toLowerCase() === 'admin') {
				return { fail: 'Akun Admin utama tidak dapat dihapus.' };
			}
			if (!akun.sekolahId || akun.sekolahId !== sekolahId) {
				return { fail: 'Akun pengguna bukan milik sekolah ini.' };
			}
			if (akun.pegawaiId) {
				const kepalaSekolah = await db
					.select({ id: tableSekolah.id })
					.from(tableSekolah)
					.where(
						and(eq(tableSekolah.id, sekolahId), eq(tableSekolah.kepalaSekolahId, akun.pegawaiId))
					)
					.limit(1);
				if (kepalaSekolah.length) {
					return {
						fail: 'Akun ini adalah kepala sekolah. Ganti kepala sekolahnya lebih dulu.'
					};
				}
				const waliKelas = await db
					.select({ id: tableKelas.id })
					.from(tableKelas)
					.where(
						and(eq(tableKelas.sekolahId, sekolahId), eq(tableKelas.waliKelasId, akun.pegawaiId))
					)
					.limit(1);
				if (waliKelas.length) {
					return {
						fail: 'Akun masih menjadi wali kelas. Ganti wali kelasnya lebih dulu.'
					};
				}
				const [{ n: nPengampu } = { n: 0 }] = await db
					.select({ n: count() })
					.from(tableMataPelajaran)
					.innerJoin(tableKelas, eq(tableMataPelajaran.kelasId, tableKelas.id))
					.where(
						and(
							eq(tableKelas.sekolahId, sekolahId),
							eq(tableMataPelajaran.pengampuId, akun.pegawaiId)
						)
					);
				if (nPengampu > 0) {
					return {
						fail: `Akun masih mengampu ${nPengampu} mata pelajaran. Ganti pengampunya lebih dulu.`
					};
				}
			}

			const [{ n: nKunci } = { n: 0 }] = await db
				.select({ n: count() })
				.from(tableKunciNilai)
				.where(eq(tableKunciNilai.dikunciOleh, id));
			if (nKunci > 0) {
				return {
					fail: `Akun ini masih mengunci ${nKunci} mata pelajaran. Buka kuncinya lebih dulu.`
				};
			}

			try {
				await db.delete(tableAuthUser).where(eq(tableAuthUser.id, id));
			} catch (error) {
				return {
					fail: `Akun ${akun.username} gagal dihapus: ${
						error instanceof Error ? error.message : 'masih berelasi'
					}.`
				};
			}
			return { message: `Akun ${akun.username} dihapus.` };
		}
		case 'pegawai': {
			const dipakaiKepala = await db
				.select({ id: tableSekolah.id })
				.from(tableSekolah)
				.where(and(eq(tableSekolah.id, sekolahId), eq(tableSekolah.kepalaSekolahId, id)))
				.limit(1);
			if (dipakaiKepala.length) {
				return { fail: 'Guru ini adalah kepala sekolah. Ganti kepala sekolahnya lebih dulu.' };
			}
			const dipakaiKelas = await db
				.select({ id: tableKelas.id })
				.from(tableKelas)
				.where(and(eq(tableKelas.sekolahId, sekolahId), eq(tableKelas.waliKelasId, id)))
				.limit(1);
			if (dipakaiKelas.length) {
				return { fail: 'Guru masih menjadi wali kelas. Ganti wali kelasnya lebih dulu.' };
			}
			const dipakaiMapel = await db
				.select({ id: tableMataPelajaran.id })
				.from(tableMataPelajaran)
				.innerJoin(tableKelas, eq(tableMataPelajaran.kelasId, tableKelas.id))
				.where(and(eq(tableKelas.sekolahId, sekolahId), eq(tableMataPelajaran.pengampuId, id)))
				.limit(1);
			if (dipakaiMapel.length) {
				return { fail: 'Guru masih mengampu mata pelajaran. Ganti pengampunya lebih dulu.' };
			}
			const dipakaiAkun = await db
				.select({ id: tableAuthUser.id })
				.from(tableAuthUser)
				.where(and(eq(tableAuthUser.sekolahId, sekolahId), eq(tableAuthUser.pegawaiId, id)))
				.limit(1);
			if (dipakaiAkun.length) {
				return { fail: 'Guru ini punya akun pengguna. Hapus atau ganti akunnya lebih dulu.' };
			}
			await db
				.delete(tablePegawai)
				.where(and(eq(tablePegawai.id, id), eq(tablePegawai.sekolahId, sekolahId)));
			invalidatePegawaiMasterCache();
			return { message: 'Data pegawai dihapus.' };
		}
		case 'murid': {
			const academic = await resolveSekolahAcademicContext(sekolahId);
			const activeSemesterId = academic.activeSemesterId;
			const deletedRows = await db
				.delete(tableMurid)
				.where(
					and(
						eq(tableMurid.id, id),
						eq(tableMurid.sekolahId, sekolahId),
						activeSemesterId ? eq(tableMurid.semesterId, activeSemesterId) : undefined
					)
				)
				.returning({
					kelasId: tableMurid.kelasId,
					semesterId: tableMurid.semesterId,
					belumAdaKelas: tableMurid.belumAdaKelas
				});
			for (const row of deletedRows) {
				if (!row.belumAdaKelas && row.kelasId && row.semesterId) {
					await markRekapKelasStale(row.kelasId, row.semesterId);
				}
			}
			return { message: 'Data murid dihapus (nilai & absensinya ikut terhapus).' };
		}
		case 'ortu': {
			const dipakai = await db
				.select({ id: tableMurid.id })
				.from(tableMurid)
				.where(or(eq(tableMurid.ayahId, id), eq(tableMurid.ibuId, id), eq(tableMurid.waliId, id)))
				.limit(1);
			if (dipakai.length) {
				return { fail: 'Data ini masih dipakai murid. Ganti orang tuanya lebih dulu.' };
			}
			await db.delete(tableWaliMurid).where(eq(tableWaliMurid.id, id));
			return { message: 'Data orang tua/wali dihapus.' };
		}
		case 'sekolah':
			return { fail: 'Data sekolah tidak bisa dihapus dari sini.' };
		default:
			return { fail: 'Jenis master data ini belum mendukung penghapusan.' };
	}
}

export interface DataAnggotaEkstrakurikuler {
	murid: Array<{ id: number; nama: string; nis: string; kelasId: number; kelasNama: string }>;
	kelas: Array<{ id: number; nama: string }>;
	anggota: Record<number, number[]>;
}

/** Data pendukung modal anggota ekstrakurikuler: murid, kelas, dan peta anggota. */
export async function loadAnggotaEkstrakurikuler(
	sekolahId: number
): Promise<DataAnggotaEkstrakurikuler> {
	const academic = await resolveSekolahAcademicContext(sekolahId);
	const activeSemesterId = academic.activeSemesterId;
	const [muridRows, kelasRows, ekstraRows] = await Promise.all([
		db
			.select({
				id: tableMurid.id,
				nama: tableMurid.nama,
				nis: tableMurid.nis,
				kelasId: tableMurid.kelasId,
				kelasNama: tableKelas.nama
			})
			.from(tableMurid)
			.innerJoin(tableKelas, eq(tableMurid.kelasId, tableKelas.id))
			.where(
				activeSemesterId
					? and(eq(tableMurid.sekolahId, sekolahId), eq(tableMurid.semesterId, activeSemesterId))
					: eq(tableMurid.sekolahId, sekolahId)
			)
			.orderBy(...urutanNama(tableMurid)),
		db
			.select({ id: tableKelas.id, nama: tableKelas.nama })
			.from(tableKelas)
			.where(
				activeSemesterId
					? and(eq(tableKelas.sekolahId, sekolahId), eq(tableKelas.semesterId, activeSemesterId))
					: eq(tableKelas.sekolahId, sekolahId)
			)
			.orderBy(asc(tableKelas.nama)),
		db
			.select({ id: tableEkstrakurikuler.id })
			.from(tableEkstrakurikuler)
			.innerJoin(tableKelas, eq(tableEkstrakurikuler.kelasId, tableKelas.id))
			.where(
				activeSemesterId
					? and(eq(tableKelas.sekolahId, sekolahId), eq(tableKelas.semesterId, activeSemesterId))
					: eq(tableKelas.sekolahId, sekolahId)
			)
	]);

	const ekstraIds = ekstraRows.map((row) => row.id);
	const anggotaRows = ekstraIds.length
		? await db
				.select({
					muridId: tableMuridEkstrakurikuler.muridId,
					ekstrakurikulerId: tableMuridEkstrakurikuler.ekstrakurikulerId
				})
				.from(tableMuridEkstrakurikuler)
				.where(inArray(tableMuridEkstrakurikuler.ekstrakurikulerId, ekstraIds))
		: [];

	const anggota: Record<number, number[]> = {};
	for (const ekstraId of ekstraIds) anggota[ekstraId] = [];
	for (const row of anggotaRows) anggota[row.ekstrakurikulerId]?.push(row.muridId);

	return { murid: muridRows, kelas: kelasRows, anggota };
}

/** Ganti daftar anggota satu ekstrakurikuler. Murid harus dari sekolah & semester yang sama. */
export async function simpanAnggotaEkstrakurikuler(
	sekolahId: number,
	ekstrakurikulerId: number,
	muridIds: number[]
): Promise<HasilSimpan> {
	const academic = await resolveSekolahAcademicContext(sekolahId);
	const activeSemesterId = academic.activeSemesterId;
	const ekstra = await db
		.select({
			id: tableEkstrakurikuler.id,
			nama: tableEkstrakurikuler.nama,
			semesterId: tableKelas.semesterId
		})
		.from(tableEkstrakurikuler)
		.innerJoin(tableKelas, eq(tableEkstrakurikuler.kelasId, tableKelas.id))
		.where(
			and(
				eq(tableEkstrakurikuler.id, ekstrakurikulerId),
				eq(tableKelas.sekolahId, sekolahId),
				activeSemesterId ? eq(tableKelas.semesterId, activeSemesterId) : undefined
			)
		)
		.limit(1);
	if (!ekstra.length) return { fail: 'Ekstrakurikuler tidak ditemukan pada semester aktif.' };

	const validIds = muridIds.length
		? (
				await queryInChunks(muridIds, (ids) =>
					db
						.select({ id: tableMurid.id })
						.from(tableMurid)
						.where(
							and(
								eq(tableMurid.sekolahId, sekolahId),
								eq(tableMurid.semesterId, ekstra[0].semesterId),
								inArray(tableMurid.id, ids)
							)
						)
				)
			).map((row) => row.id)
		: [];

	try {
		await db.transaction(async (tx) => {
			const lama = await tx
				.select({ muridId: tableMuridEkstrakurikuler.muridId })
				.from(tableMuridEkstrakurikuler)
				.where(eq(tableMuridEkstrakurikuler.ekstrakurikulerId, ekstrakurikulerId));
			const lamaSet = new Set(lama.map((row) => row.muridId));
			const baruSet = new Set(validIds);
			const hapus = [...lamaSet].filter((muridId) => !baruSet.has(muridId));
			const tambah = validIds.filter((muridId) => !lamaSet.has(muridId));

			if (hapus.length) {
				await runInChunks(hapus, (muridChunk) =>
					tx
						.delete(tableMuridEkstrakurikuler)
						.where(
							and(
								eq(tableMuridEkstrakurikuler.ekstrakurikulerId, ekstrakurikulerId),
								inArray(tableMuridEkstrakurikuler.muridId, muridChunk)
							)
						)
				);
			}
			if (tambah.length) {
				for (const muridChunk of chunk(tambah, 40)) {
					await tx
						.insert(tableMuridEkstrakurikuler)
						.values(muridChunk.map((muridId) => ({ muridId, ekstrakurikulerId })));
				}
			}
		});
	} catch (error) {
		return { fail: error instanceof Error ? error.message : 'Gagal menyimpan anggota.' };
	}

	return { message: `Anggota ${ekstra[0].nama} disimpan (${validIds.length} murid).` };
}
