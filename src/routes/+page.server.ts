import db from '$lib/server/db';
import { resolveSekolahAcademicContext } from '$lib/server/db/academic';
import { getAiSettings } from '$lib/server/ai';
import { ensureAuditLogSchema } from '$lib/server/db/ensure-audit-log';
import { ensureCatatanWaliSchema } from '$lib/server/db/ensure-catatan-wali';
import { ensureEkspansiModulSchema } from '$lib/server/db/ensure-ekspansi-modul';
import { ensureKunciNilaiSchema } from '$lib/server/db/ensure-kunci-nilai';
import {
	tableAsesmenEkstrakurikuler,
	tableAsesmenKokurikuler,
	tableAuthUser,
	tableAuthUserMataPelajaran,
	tableBellSettings,
	tableCatatanWaliKelas,
	tableEkstrakurikuler,
	tableKokurikuler,
	tableKegiatanCustom,
	tableKelas,
	tableKeputusanMurid,
	tableKunciNilai,
	tableJadwalPelajaran,
	tableMataPelajaran,
	tableMurid,
	tableMuridEkstrakurikuler,
	tableP5Nilai,
	tableP5Projek,
	tablePegawai,
	tablePklKelompok,
	tablePklNilai,
	tablePresensiSettings,
	tableUserFavorites
} from '$lib/server/db/schema';
import { and, asc, desc, eq, inArray, isNull, ne, or, sql } from 'drizzle-orm';
import { queryInChunks } from '$lib/server/db/chunk';
import { getRingkasanKelas } from '$lib/server/statistik-kelas';
import { loadRekapKelas } from '$lib/server/rekap-nilai';
import { getBackupConfigOverview, loadStoredBackupStatus } from '$lib/server/db-backup-sync';
import { loadAuditLog } from '$lib/admin/audit.server';
import { muridAktifDiKelas } from '$lib/server/route-utils';
import { pksVariantNames } from '$lib/statics';
import { isFullAdmin } from './pengguna/permissions';

const MAPEL_VARIAN_SET = new Set<string>([...pksVariantNames]);

type MataPelajaranJenis = 'wajib' | 'mulok' | 'pilihan';

type SubjectBucket = {
	jenis: MataPelajaranJenis;
	mapelIds: Set<number>;
};

const normalizeText = (value: string | null | undefined) =>
	(value ?? '')
		.normalize('NFD')
		.replace(/\p{Diacritic}/gu, '')
		.toLowerCase()
		.trim();

const calculatePercentage = (completed: number, total: number) =>
	total > 0 ? Math.min(100, Math.round((completed / total) * 100)) : 0;

export async function load(event) {
	const parentData = await event.parent();
	const sekolahId = event.locals.sekolah?.id ?? null;

	const statistikDashboard = {
		rombel: {
			total: 0,
			perFase: [] as Array<{ fase: string | null; label: string; jumlah: number }>
		},
		murid: {
			total: 0
		},
		mapel: {
			total: 0,
			/** Jumlah baris mapel kelas aktif (termasuk varian agama). */
			baris: 0,
			wajib: 0,
			mulok: 0,
			kokurikuler: 0,
			lainnya: 0
		},
		ekstrakurikuler: {
			total: 0
		},
		progress: {
			akademik: { percentage: 0, completed: 0, total: 0 },
			absensi: { percentage: 0, completed: 0, total: 0 },
			ekstrakurikuler: { percentage: 0, completed: 0, total: 0 },
			kokurikuler: { percentage: 0, completed: 0, total: 0 }
		}
	};

	const dashboardExtras = {
		tanggalBagiRaport: null as string | null,
		tanggalMasuk: null as string | null,
		aiConfigured: false,
		totalPegawaiAktif: 0,
		mapelDiampu: [] as Array<{
			id: number;
			nama: string;
			kode: string | null;
			jenis: string | null;
			kelasId: number;
			kelasNama: string;
			fase: string | null;
		}>,
		eskulBinaan: [] as Array<{
			id: number;
			nama: string;
			semuaKelas: number;
			jumlahAnggota: number;
		}>
	};

	if (!sekolahId) {
		return {
			...parentData,
			statistikDashboard,
			dashboardExtras
		};
	}

	const academicContext =
		parentData.academicContext ?? (await resolveSekolahAcademicContext(sekolahId));
	const activeSemesterId = academicContext?.activeSemesterId ?? null;
	const activeTahunAjaranId = academicContext?.activeTahunAjaranId ?? null;
	const activeModul = parentData.activeModul ?? 'guru';

	const semTipe = academicContext?.activeSemesterTipe ?? null;
	dashboardExtras.tanggalBagiRaport =
		semTipe === 'ganjil'
			? (academicContext?.tanggalBagiRaport?.ganjil ?? null)
			: semTipe === 'genap'
				? (academicContext?.tanggalBagiRaport?.genap ?? null)
				: null;
	dashboardExtras.tanggalMasuk =
		semTipe === 'ganjil'
			? (academicContext?.tanggalMasuk?.ganjil ?? null)
			: semTipe === 'genap'
				? (academicContext?.tanggalMasuk?.genap ?? null)
				: null;

	let daftarKelas: Array<{ id: number; fase: string | null }> = [];
	if (activeModul === 'pembina_eskul' && event.locals.user?.id) {
		const eskulBinaan = activeSemesterId
			? await db
					.select({
						id: tableEkstrakurikuler.id,
						nama: tableEkstrakurikuler.nama,
						kelasId: tableEkstrakurikuler.kelasId,
						semuaKelas: tableEkstrakurikuler.semuaKelas
					})
					.from(tableEkstrakurikuler)
					.innerJoin(tableKelas, eq(tableEkstrakurikuler.kelasId, tableKelas.id))
					.where(
						and(
							eq(tableKelas.sekolahId, sekolahId),
							eq(tableKelas.semesterId, activeSemesterId),
							eq(tableEkstrakurikuler.pembinaUserId, event.locals.user.id)
						)
					)
			: [];
		statistikDashboard.ekstrakurikuler.total = eskulBinaan.length;
		statistikDashboard.rombel.total = eskulBinaan.length;
		const umumCount = eskulBinaan.filter((e) => e.semuaKelas === 1).length;
		const kelasCount = eskulBinaan.length - umumCount;
		statistikDashboard.rombel.perFase = [
			...(umumCount > 0 ? [{ fase: 'Umum', label: 'Lintas Kelas', jumlah: umumCount }] : []),
			...(kelasCount > 0 ? [{ fase: 'Kelas', label: 'Per Kelas', jumlah: kelasCount }] : [])
		];

		const anggotaCountByEskul = new Map<number, number>();
		const eskulIds = eskulBinaan.map((e) => e.id);
		if (eskulIds.length > 0) {
			const anggotaRows = await queryInChunks(eskulIds, (ids) =>
				db
					.select({
						muridId: tableMuridEkstrakurikuler.muridId,
						ekstrakurikulerId: tableMuridEkstrakurikuler.ekstrakurikulerId
					})
					.from(tableMuridEkstrakurikuler)
					.where(inArray(tableMuridEkstrakurikuler.ekstrakurikulerId, ids))
			);
			for (const row of anggotaRows) {
				anggotaCountByEskul.set(
					row.ekstrakurikulerId,
					(anggotaCountByEskul.get(row.ekstrakurikulerId) ?? 0) + 1
				);
			}
			const uniqueMuridIds = new Set(anggotaRows.map((a) => a.muridId));
			// Fallback for class-scoped eskul without explicit member rows.
			const extraIdsWithMembers = new Set(anggotaRows.map((a) => a.ekstrakurikulerId));
			const fallbackKelasIds = [
				...new Set(
					eskulBinaan
						.filter((e) => e.semuaKelas !== 1 && !extraIdsWithMembers.has(e.id))
						.map((e) => e.kelasId)
				)
			];
			if (fallbackKelasIds.length > 0) {
				const fallbackMurid = await queryInChunks(fallbackKelasIds, (ids) =>
					db.query.tableMurid.findMany({
						columns: { id: true, kelasId: true },
						where: and(eq(tableMurid.sekolahId, sekolahId), inArray(tableMurid.kelasId, ids))
					})
				);
				const fallbackByKelas = new Map<number, number>();
				for (const m of fallbackMurid) {
					uniqueMuridIds.add(m.id);
					if (m.kelasId != null) {
						fallbackByKelas.set(m.kelasId, (fallbackByKelas.get(m.kelasId) ?? 0) + 1);
					}
				}
				for (const e of eskulBinaan) {
					if (e.semuaKelas !== 1 && !extraIdsWithMembers.has(e.id)) {
						anggotaCountByEskul.set(e.id, fallbackByKelas.get(e.kelasId) ?? 0);
					}
				}
			}

			const memberIdList = [...uniqueMuridIds];
			statistikDashboard.murid.total = memberIdList.length;

			if (memberIdList.length > 0) {
				const dinilaiRows = await queryInChunks(memberIdList, (ids) =>
					db
						.select({ muridId: tableAsesmenEkstrakurikuler.muridId })
						.from(tableAsesmenEkstrakurikuler)
						.where(
							and(
								inArray(tableAsesmenEkstrakurikuler.ekstrakurikulerId, eskulIds),
								inArray(tableAsesmenEkstrakurikuler.muridId, ids)
							)
						)
				);
				const dinilaiCount = new Set(dinilaiRows.map((r) => r.muridId)).size;
				statistikDashboard.progress.ekstrakurikuler = {
					completed: dinilaiCount,
					total: memberIdList.length,
					percentage: calculatePercentage(dinilaiCount, memberIdList.length)
				};
			}
		}

		dashboardExtras.eskulBinaan = eskulBinaan.map((e) => ({
			id: e.id,
			nama: e.nama,
			semuaKelas: e.semuaKelas,
			jumlahAnggota: anggotaCountByEskul.get(e.id) ?? 0
		}));
	} else {
		if (activeModul === 'admin') {
			const kelasFilter = activeSemesterId
				? and(eq(tableKelas.sekolahId, sekolahId), eq(tableKelas.semesterId, activeSemesterId))
				: eq(tableKelas.sekolahId, sekolahId);

			daftarKelas = await db.query.tableKelas.findMany({
				columns: { id: true, fase: true },
				where: kelasFilter
			});
		} else {
			daftarKelas = (parentData.daftarKelas ?? []).map((kelas) => ({
				id: kelas.id,
				fase: kelas.fase ?? null
			}));
		}

		statistikDashboard.rombel.total = daftarKelas.length;

		const perFaseMap = new Map<string | null, number>();
		for (const kelas of daftarKelas) {
			const key = kelas.fase ?? null;
			perFaseMap.set(key, (perFaseMap.get(key) ?? 0) + 1);
		}

		statistikDashboard.rombel.perFase = Array.from(perFaseMap.entries())
			.map(([fase, jumlah]) => ({
				fase,
				label: fase ?? 'Belum diatur',
				jumlah
			}))
			.sort((a, b) => a.label.localeCompare(b.label, 'id'));

		if (activeModul === 'admin') {
			const muridFilter = activeSemesterId
				? and(eq(tableMurid.sekolahId, sekolahId), eq(tableMurid.semesterId, activeSemesterId))
				: eq(tableMurid.sekolahId, sekolahId);

			const muridCountRows = await db
				.select({ totalMurid: sql<number>`count(*)` })
				.from(tableMurid)
				.where(muridFilter);

			statistikDashboard.murid.total = muridCountRows[0]?.totalMurid ?? 0;
		} else {
			const scopedKelasIds = daftarKelas.map((k) => k.id);
			if (scopedKelasIds.length > 0) {
				const scopedMuridRows = await queryInChunks(scopedKelasIds, (ids) =>
					db.query.tableMurid.findMany({
						columns: { id: true },
						where: and(eq(tableMurid.sekolahId, sekolahId), inArray(tableMurid.kelasId, ids))
					})
				);
				statistikDashboard.murid.total = scopedMuridRows.length;
			} else {
				statistikDashboard.murid.total = 0;
			}
		}
	}

	const kelasAktifId = (parentData.kelasAktif ?? null)?.id ?? null;

	if (kelasAktifId) {
		const mataPelajaranRows = await db.query.tableMataPelajaran.findMany({
			columns: { id: true, nama: true, jenis: true },
			where: and(
				eq(tableMataPelajaran.kelasId, kelasAktifId),
				eq(tableMataPelajaran.kategori, 'intrakurikuler')
			)
		});

		const uniqueSubjects = new Map<string, SubjectBucket>();

		for (const mapel of mataPelajaranRows) {
			const trimmedName = mapel.nama?.trim() ?? '';
			const key = trimmedName || `Mata Pelajaran ${mapel.id}`;
			const jenis = (mapel.jenis ?? 'wajib') as MataPelajaranJenis;
			let bucket = uniqueSubjects.get(key);
			if (!bucket) {
				bucket = { jenis, mapelIds: new Set<number>([mapel.id]) };
				uniqueSubjects.set(key, bucket);
			} else {
				if (bucket.jenis !== 'mulok' && jenis === 'mulok') {
					bucket.jenis = 'mulok';
				}
				bucket.mapelIds.add(mapel.id);
			}
		}

		const uniqueSubjectValues = Array.from(uniqueSubjects.values());
		statistikDashboard.mapel.total = uniqueSubjectValues.length;
		// Jumlah baris mapel (tanpa menggabungkan varian agama) — angka yang sama
		// dengan tabel "Mapel" per kelas di /master-data/kelas dan /master-data/kelas/[id].
		statistikDashboard.mapel.baris = mataPelajaranRows.length;
		statistikDashboard.mapel.wajib = uniqueSubjectValues.filter(
			(item) => item.jenis === 'wajib'
		).length;
		statistikDashboard.mapel.mulok = uniqueSubjectValues.filter(
			(item) => item.jenis === 'mulok'
		).length;
		statistikDashboard.mapel.lainnya = uniqueSubjectValues.filter(
			(item) => item.jenis === 'pilihan'
		).length;

		const ekstrakurikulerRows = await db
			.select({ id: tableEkstrakurikuler.id })
			.from(tableEkstrakurikuler)
			.innerJoin(tableKelas, eq(tableEkstrakurikuler.kelasId, tableKelas.id))
			.where(
				and(
					eq(tableKelas.sekolahId, sekolahId),
					...(activeSemesterId ? [eq(tableKelas.semesterId, activeSemesterId)] : []),
					or(eq(tableEkstrakurikuler.kelasId, kelasAktifId), eq(tableEkstrakurikuler.semuaKelas, 1))
				)
			);
		statistikDashboard.ekstrakurikuler.total = ekstrakurikulerRows.length;

		// kokurikuler (separate table) — tampilkan jumlahnya di bagian Intrakurikuler
		const kokurikulerRows = await db.query.tableKokurikuler.findMany({
			columns: { id: true },
			where: eq(tableKokurikuler.kelasId, kelasAktifId)
		});
		statistikDashboard.mapel.kokurikuler = kokurikulerRows.length;

		// debug: show kokurikuler count for active class in server logs to help troubleshooting
		console.info(
			'[dashboard] kelasAktifId=%s kokurikuler=%d mapel=%o',
			kelasAktifId,
			kokurikulerRows.length,
			{
				total: statistikDashboard.mapel.total,
				wajib: statistikDashboard.mapel.wajib,
				mulok: statistikDashboard.mapel.mulok,
				kokurikuler: statistikDashboard.mapel.kokurikuler,
				lainnya: statistikDashboard.mapel.lainnya
			}
		);

		const muridRows = await db.query.tableMurid.findMany({
			columns: { id: true, semesterId: true },
			where: activeSemesterId
				? and(eq(tableMurid.kelasId, kelasAktifId), eq(tableMurid.semesterId, activeSemesterId))
				: eq(tableMurid.kelasId, kelasAktifId)
		});
		const muridIds = muridRows.map((murid) => murid.id);
		const totalStudents = muridIds.length;
		const totalMapelBaris = mataPelajaranRows.length;

		// Angka akademik & absensi dibaca dari rekap tersimpan (1 baris per murid),
		// bukan menghitung ulang seluruh `asesmen_sumatif` tiap dashboard dibuka.
		const rekapMuridRows = muridIds.length
			? await loadRekapKelas({
					sekolahId,
					kelasId: kelasAktifId,
					semesterId: activeSemesterId ?? muridRows[0]?.semesterId ?? 0
				})
			: [];
		const akademikCompleted = rekapMuridRows.reduce((total, row) => total + row.mapelDinilai, 0);
		const absensiCompleted = rekapMuridRows.filter((row) => row.punyaPresensi).length;
		// Denominator mengikuti jumlah baris mapel (sama dengan /master-data/kelas/[id]:
		// murid × baris mapel), bukan jumlah mapel unik hasil penggabungan varian
		// agama — supaya persentase tidak bertentangan dengan kartu/daftar mapel.
		const expectedAcademic = rekapMuridRows.reduce(
			(total, row) => total + row.mapelRelevan,
			totalStudents * totalMapelBaris
		);

		// Ekstrakurikuler & kokurikuler: cukup jumlah murid yang punya nilai.
		// Query sebelumnya menarik satu baris per nilai lalu menyaring duplikat.
		const [ekstrakCount, kokurCount] = await Promise.all([
			muridIds.length
				? queryInChunks(muridIds, (part) =>
						db
							.select({ muridId: tableAsesmenEkstrakurikuler.muridId })
							.from(tableAsesmenEkstrakurikuler)
							.where(inArray(tableAsesmenEkstrakurikuler.muridId, part))
							.groupBy(tableAsesmenEkstrakurikuler.muridId)
					)
				: Promise.resolve([]),
			muridIds.length
				? queryInChunks(muridIds, (part) =>
						db
							.select({ muridId: tableAsesmenKokurikuler.muridId })
							.from(tableAsesmenKokurikuler)
							.where(inArray(tableAsesmenKokurikuler.muridId, part))
							.groupBy(tableAsesmenKokurikuler.muridId)
					)
				: Promise.resolve([])
		]);
		const ekstrakCompleted = new Set(ekstrakCount.map((row) => row.muridId)).size;
		const kokurCompleted = new Set(kokurCount.map((row) => row.muridId)).size;

		statistikDashboard.progress = {
			akademik: {
				completed: akademikCompleted,
				total: expectedAcademic,
				percentage: calculatePercentage(akademikCompleted, expectedAcademic)
			},
			absensi: {
				completed: absensiCompleted,
				total: totalStudents,
				percentage: calculatePercentage(absensiCompleted, totalStudents)
			},
			ekstrakurikuler: {
				completed: ekstrakCompleted,
				total: totalStudents,
				percentage: calculatePercentage(ekstrakCompleted, totalStudents)
			},
			kokurikuler: {
				completed: kokurCompleted,
				total: totalStudents,
				percentage: calculatePercentage(kokurCompleted, totalStudents)
			}
		};
	} else if (sekolahId && activeModul !== 'pembina_eskul') {
		// Mode "Semua Kelas" (admin/kepala sekolah di luar kelas): statistik mapel
		// dihitung lintas rombel semester aktif agar kartu tidak lagi menulis 0
		// padahal tabel per kelas berisi mapel.
		const kelasIds = daftarKelas.map((kelas) => kelas.id);
		if (kelasIds.length > 0) {
			// Statistik mapel dihitung di SQL. Sebelumnya seluruh 460 baris mapel
			// ditarik hanya untuk menghitung jumlah, memakai GROUP BY nama.
			// Baris yang perlu dihitung saja yang kembali (puluhan, bukan ratusan).
			const mapelRingkas = await queryInChunks(kelasIds, (part) =>
				db
					.select({
						nama: tableMataPelajaran.nama,
						jenis: tableMataPelajaran.jenis,
						jumlah: sql<number>`count(*)`
					})
					.from(tableMataPelajaran)
					.where(
						and(
							inArray(tableMataPelajaran.kelasId, part),
							eq(tableMataPelajaran.kategori, 'intrakurikuler')
						)
					)
					.groupBy(tableMataPelajaran.nama, tableMataPelajaran.jenis)
			);
			const namaUnik = new Map<string, MataPelajaranJenis>();
			let totalBarisMapel = 0;
			for (const mapel of mapelRingkas) {
				const jumlah = Number(mapel.jumlah);
				totalBarisMapel += jumlah;
				const trimmedName = mapel.nama?.trim() ?? '';
				const key = trimmedName || 'Mata Pelajaran tanpa nama';
				const jenis = (mapel.jenis ?? 'wajib') as MataPelajaranJenis;
				const ada = namaUnik.get(key);
				if (!ada) namaUnik.set(key, jenis);
				else if (ada !== 'mulok' && jenis === 'mulok') namaUnik.set(key, 'mulok');
			}
			const jenisUnik = [...namaUnik.values()];
			statistikDashboard.mapel.total = namaUnik.size;
			statistikDashboard.mapel.baris = totalBarisMapel;
			statistikDashboard.mapel.wajib = jenisUnik.filter((jenis) => jenis === 'wajib').length;
			statistikDashboard.mapel.mulok = jenisUnik.filter((jenis) => jenis === 'mulok').length;
			statistikDashboard.mapel.lainnya = jenisUnik.filter((jenis) => jenis === 'pilihan').length;
		}

		const [ekstraRows, kokurRows] = await Promise.all([
			activeSemesterId
				? db
						.select({ id: tableEkstrakurikuler.id })
						.from(tableEkstrakurikuler)
						.innerJoin(tableKelas, eq(tableEkstrakurikuler.kelasId, tableKelas.id))
						.where(
							and(eq(tableKelas.sekolahId, sekolahId), eq(tableKelas.semesterId, activeSemesterId))
						)
				: Promise.resolve([]),
			kelasIds.length
				? queryInChunks(kelasIds, (part) =>
						db.query.tableKokurikuler.findMany({
							columns: { id: true },
							where: inArray(tableKokurikuler.kelasId, part)
						})
					)
				: Promise.resolve([])
		]);
		statistikDashboard.ekstrakurikuler.total = ekstraRows.length;
		statistikDashboard.mapel.kokurikuler = kokurRows.length;
	}

	const activeSemesterKelasIds =
		sekolahId && activeSemesterId
			? activeModul === 'admin'
				? daftarKelas.map((k) => k.id)
				: (
						await db.query.tableKelas.findMany({
							columns: { id: true },
							where: and(
								eq(tableKelas.sekolahId, sekolahId),
								eq(tableKelas.semesterId, activeSemesterId)
							)
						})
					).map((k) => k.id)
			: [];

	const [bellRow, presensiRow, kegiatanCustom, jadwalPelajaran] = await Promise.all([
		sekolahId
			? db.query.tableBellSettings.findFirst({
					where: eq(tableBellSettings.sekolahId, sekolahId)
				})
			: Promise.resolve(null),
		sekolahId
			? db.query.tablePresensiSettings.findFirst({
					columns: {
						hariSekolah: true,
						hariSekolahCustom: true,
						jamPulang: true,
						liburNasional: true,
						liburSemester: true
					},
					where: activeTahunAjaranId
						? and(
								eq(tablePresensiSettings.sekolahId, sekolahId),
								eq(tablePresensiSettings.tahunAjaranId, activeTahunAjaranId)
							)
						: eq(tablePresensiSettings.sekolahId, sekolahId),
					orderBy: [desc(tablePresensiSettings.id)]
				})
			: Promise.resolve(null),
		sekolahId
			? db.query.tableKegiatanCustom.findMany({
					where: eq(tableKegiatanCustom.sekolahId, sekolahId),
					columns: { kode: true, nama: true, durasi: true }
				})
			: Promise.resolve([]),
		sekolahId && activeSemesterKelasIds.length > 0
			? queryInChunks(activeSemesterKelasIds, (ids) =>
					db.query.tableJadwalPelajaran.findMany({
						where: and(
							eq(tableJadwalPelajaran.sekolahId, sekolahId),
							inArray(tableJadwalPelajaran.kelasId, ids)
						),
						columns: { hari: true, jamKe: true, kelasId: true, kodeKegiatan: true }
					})
				)
			: Promise.resolve([])
	]);

	let daftarKodeMapel: string[] = [];
	if (sekolahId && daftarKelas.length > 0) {
		// Hanya kode unik yang dibutuhkan, jadi GROUP BY di SQL — bukan menarik
		// seluruh baris mapel lalu membuang duplikatnya di memori.
		const kodeRows = await queryInChunks(
			daftarKelas.map((k) => k.id),
			(part) =>
				db
					.select({ kode: tableMataPelajaran.kode })
					.from(tableMataPelajaran)
					.where(inArray(tableMataPelajaran.kelasId, part))
					.groupBy(tableMataPelajaran.kode)
		);
		daftarKodeMapel = [...new Set(kodeRows.map((r) => r.kode).filter(Boolean))] as string[];
	}

	const hariSekolah = presensiRow?.hariSekolah ?? 6;
	const hariSekolahCustom = presensiRow?.hariSekolahCustom ?? null;

	let liburNasional: string[] = [];
	let liburSemester: Array<{ start: string; end: string }> = [];
	if (presensiRow) {
		try {
			const parsed = JSON.parse(presensiRow.liburNasional || '[]');
			if (Array.isArray(parsed)) liburNasional = parsed;
		} catch {
			// ignore
		}
		try {
			const parsed = JSON.parse(presensiRow.liburSemester || '[]');
			if (Array.isArray(parsed)) liburSemester = parsed;
		} catch {
			// ignore
		}
	}

	const userId = event.locals.user?.id;
	const favorites = userId
		? await db.query.tableUserFavorites.findMany({
				where: eq(tableUserFavorites.userId, userId),
				orderBy: (fav, { asc }) => [asc(fav.createdAt)]
			})
		: [];

	// Ringkasan seluruh kelas hanya tampil pada Mode Admin / Operator.
	const userType = event.locals.user?.type;
	const canSeeRingkasanKelas =
		(userType === 'admin' || userType === 'kepala_sekolah') && activeModul === 'admin';
	let ringkasanKelas: {
		ringkasan: Awaited<ReturnType<typeof getRingkasanKelas>>['ringkasan'];
		daftarKelas: Awaited<ReturnType<typeof getRingkasanKelas>>['daftarKelas'];
	} | null = null;

	let adminDashboard: {
		jumlahJurusan: number;
		penugasanMapelTotal: number;
		mapelTanpaPengampu: number;
		kelasTanpaWali: number;
		akun: {
			total: number;
			belumGantiSandi: number;
			perPeran: {
				operator: number;
				waliKelas: number;
				guru: number;
				pembinaEskul: number;
			};
		};
		kunciNilai: {
			terkunci: number;
			totalMapel: number;
		};
		kesiapan: {
			catatanWali: { percentage: number; completed: number; total: number };
			keputusan: { percentage: number; completed: number; total: number } | null;
			p5: { projek: number; muridDinilai: number };
			pkl: { kelompok: number; muridDinilai: number };
		};
		cloudBackup: {
			config: ReturnType<typeof getBackupConfigOverview>;
			status: Awaited<ReturnType<typeof loadStoredBackupStatus>>;
		};
		auditTerbaru: Awaited<ReturnType<typeof loadAuditLog>>;
	} | null = null;

	if (canSeeRingkasanKelas && sekolahId) {
		await Promise.all(
			[
				ensureKunciNilaiSchema(),
				ensureAuditLogSchema(),
				ensureCatatanWaliSchema(),
				ensureEkspansiModulSchema()
			].map((p) => p.catch(() => {}))
		);

		const hasil = await getRingkasanKelas(sekolahId, activeSemesterId);
		ringkasanKelas = { ringkasan: hasil.ringkasan, daftarKelas: hasil.daftarKelas };
		// Satu sumber hitungan: progress nilai akademik memakai angka yang sama
		// dengan kartu "Ringkasan Semua Kelas" / halaman /master-data/kelas, supaya
		// dashboard tidak menampilkan persentase yang berbeda untuk data yang sama.
		const nilaiTerisi = ringkasanKelas.daftarKelas.reduce(
			(total, kelas) => total + kelas.nilaiTerisi,
			0
		);
		const nilaiDiharapkan = ringkasanKelas.daftarKelas.reduce(
			(total, kelas) => total + kelas.nilaiDiharapkan,
			0
		);
		statistikDashboard.progress.akademik = {
			completed: nilaiTerisi,
			total: nilaiDiharapkan,
			percentage: calculatePercentage(nilaiTerisi, nilaiDiharapkan)
		};

		const totalMuridAktif = ringkasanKelas.ringkasan.totalMurid;
		const muridAktifScope = activeSemesterId
			? and(
					eq(tableMurid.sekolahId, sekolahId),
					eq(tableMurid.semesterId, activeSemesterId),
					muridAktifDiKelas()
				)
			: and(eq(tableMurid.sekolahId, sekolahId), muridAktifDiKelas());
		const kelasScope = activeSemesterId
			? and(eq(tableKelas.sekolahId, sekolahId), eq(tableKelas.semesterId, activeSemesterId))
			: eq(tableKelas.sekolahId, sekolahId);
		const adminViewerIsFull = isFullAdmin(event.locals.user);

		const [
			catatanWaliCountRows,
			kokurCompletedRows,
			ekskulCompletedRows,
			keputusanCountRows,
			mapelPengampuRows,
			allMapelCountRows,
			lockedMapelCountRows,
			authUserRows,
			p5ProjekCountRows,
			p5MuridCountRows,
			pklKelompokCountRows,
			pklMuridCountRows,
			cloudBackupStatus,
			auditTerbaru
		] = await Promise.all([
			db
				.select({ total: sql<number>`count(distinct ${tableCatatanWaliKelas.muridId})` })
				.from(tableCatatanWaliKelas)
				.innerJoin(tableMurid, eq(tableCatatanWaliKelas.muridId, tableMurid.id))
				.where(
					and(
						muridAktifScope,
						sql`length(trim(coalesce(${tableCatatanWaliKelas.catatan}, ''))) > 0`
					)
				)
				.catch(() => [{ total: 0 }]),
			db
				.select({ total: sql<number>`count(distinct ${tableAsesmenKokurikuler.muridId})` })
				.from(tableAsesmenKokurikuler)
				.innerJoin(tableMurid, eq(tableAsesmenKokurikuler.muridId, tableMurid.id))
				.where(muridAktifScope)
				.catch(() => [{ total: 0 }]),
			db
				.select({ total: sql<number>`count(distinct ${tableAsesmenEkstrakurikuler.muridId})` })
				.from(tableAsesmenEkstrakurikuler)
				.innerJoin(tableMurid, eq(tableAsesmenEkstrakurikuler.muridId, tableMurid.id))
				.where(muridAktifScope)
				.catch(() => [{ total: 0 }]),
			semTipe === 'genap'
				? db
						.select({ total: sql<number>`count(distinct ${tableKeputusanMurid.muridId})` })
						.from(tableKeputusanMurid)
						.innerJoin(tableMurid, eq(tableKeputusanMurid.muridId, tableMurid.id))
						.where(muridAktifScope)
						.catch(() => [{ total: 0 }])
				: Promise.resolve([]),
			db
				.select({
					id: tableMataPelajaran.id,
					nama: tableMataPelajaran.nama,
					pengampuId: tableMataPelajaran.pengampuId
				})
				.from(tableMataPelajaran)
				.innerJoin(tableKelas, eq(tableMataPelajaran.kelasId, tableKelas.id))
				.where(and(kelasScope, eq(tableMataPelajaran.kategori, 'intrakurikuler')))
				.catch(() => []),
			db
				.select({ total: sql<number>`count(*)` })
				.from(tableMataPelajaran)
				.innerJoin(tableKelas, eq(tableMataPelajaran.kelasId, tableKelas.id))
				.where(kelasScope)
				.catch(() => [{ total: 0 }]),
			db
				.select({ total: sql<number>`count(distinct ${tableKunciNilai.mataPelajaranId})` })
				.from(tableKunciNilai)
				.innerJoin(tableMataPelajaran, eq(tableKunciNilai.mataPelajaranId, tableMataPelajaran.id))
				.innerJoin(tableKelas, eq(tableMataPelajaran.kelasId, tableKelas.id))
				.where(kelasScope)
				.catch(() => [{ total: 0 }]),
			db
				.select({
					id: tableAuthUser.id,
					type: tableAuthUser.type,
					mustChangePassword: tableAuthUser.mustChangePassword
				})
				.from(tableAuthUser)
				.where(
					adminViewerIsFull
						? or(eq(tableAuthUser.sekolahId, sekolahId), isNull(tableAuthUser.sekolahId))
						: and(eq(tableAuthUser.sekolahId, sekolahId), ne(tableAuthUser.type, 'admin'))
				)
				.catch(() => []),
			db
				.select({ total: sql<number>`count(*)` })
				.from(tableP5Projek)
				.innerJoin(tableKelas, eq(tableP5Projek.kelasId, tableKelas.id))
				.where(kelasScope)
				.catch(() => [{ total: 0 }]),
			db
				.select({ total: sql<number>`count(distinct ${tableP5Nilai.muridId})` })
				.from(tableP5Nilai)
				.innerJoin(tableMurid, eq(tableP5Nilai.muridId, tableMurid.id))
				.where(muridAktifScope)
				.catch(() => [{ total: 0 }]),
			db
				.select({ total: sql<number>`count(*)` })
				.from(tablePklKelompok)
				.innerJoin(tableKelas, eq(tablePklKelompok.kelasId, tableKelas.id))
				.where(kelasScope)
				.catch(() => [{ total: 0 }]),
			db
				.select({ total: sql<number>`count(distinct ${tablePklNilai.muridId})` })
				.from(tablePklNilai)
				.innerJoin(tableMurid, eq(tablePklNilai.muridId, tableMurid.id))
				.where(muridAktifScope)
				.catch(() => [{ total: 0 }]),
			loadStoredBackupStatus(),
			loadAuditLog(sekolahId, { limit: 5 }).catch(() => [])
		]);

		const presensiCompleted = ringkasanKelas.daftarKelas.reduce(
			(total, kelas) => total + kelas.muridDenganPresensi,
			0
		);
		const kokurCompleted = Number(kokurCompletedRows[0]?.total ?? 0);
		const ekskulCompleted = Number(ekskulCompletedRows[0]?.total ?? 0);
		const catatanWaliCompleted = Number(catatanWaliCountRows[0]?.total ?? 0);
		const keputusanCompleted = Number(keputusanCountRows[0]?.total ?? 0);

		statistikDashboard.progress.absensi = {
			completed: presensiCompleted,
			total: totalMuridAktif,
			percentage: calculatePercentage(presensiCompleted, totalMuridAktif)
		};
		statistikDashboard.progress.kokurikuler = {
			completed: kokurCompleted,
			total: totalMuridAktif,
			percentage: calculatePercentage(kokurCompleted, totalMuridAktif)
		};
		statistikDashboard.progress.ekstrakurikuler = {
			completed: ekskulCompleted,
			total: totalMuridAktif,
			percentage: calculatePercentage(ekskulCompleted, totalMuridAktif)
		};

		const penugasanMapelRows = mapelPengampuRows.filter(
			(row) => !MAPEL_VARIAN_SET.has(row.nama.trim())
		);
		const mapelTanpaPengampu = penugasanMapelRows.filter((row) => row.pengampuId == null).length;

		const operatorCount = authUserRows.filter(
			(u) => u.type === 'admin' || u.type === 'kepala_sekolah'
		).length;
		const waliKelasCount = authUserRows.filter((u) => u.type === 'wali_kelas').length;
		const guruCount = authUserRows.filter((u) => u.type === 'user').length;
		const pembinaEskulCount = authUserRows.filter((u) => u.type === 'pembina_eskul').length;

		adminDashboard = {
			jumlahJurusan: new Set(
				ringkasanKelas.daftarKelas.map((kelas) => kelas.jurusanKode).filter(Boolean)
			).size,
			penugasanMapelTotal: penugasanMapelRows.length,
			mapelTanpaPengampu,
			kelasTanpaWali: ringkasanKelas.daftarKelas.filter((kelas) => !kelas.waliKelas).length,
			akun: {
				total: authUserRows.length,
				belumGantiSandi: authUserRows.filter((u) => u.mustChangePassword).length,
				perPeran: {
					operator: operatorCount,
					waliKelas: waliKelasCount,
					guru: guruCount,
					pembinaEskul: pembinaEskulCount
				}
			},
			kunciNilai: {
				terkunci: Number(lockedMapelCountRows[0]?.total ?? 0),
				totalMapel: Number(allMapelCountRows[0]?.total ?? 0)
			},
			kesiapan: {
				catatanWali: {
					completed: catatanWaliCompleted,
					total: totalMuridAktif,
					percentage: calculatePercentage(catatanWaliCompleted, totalMuridAktif)
				},
				keputusan:
					semTipe === 'genap'
						? {
								completed: keputusanCompleted,
								total: totalMuridAktif,
								percentage: calculatePercentage(keputusanCompleted, totalMuridAktif)
							}
						: null,
				p5: {
					projek: Number(p5ProjekCountRows[0]?.total ?? 0),
					muridDinilai: Number(p5MuridCountRows[0]?.total ?? 0)
				},
				pkl: {
					kelompok: Number(pklKelompokCountRows[0]?.total ?? 0),
					muridDinilai: Number(pklMuridCountRows[0]?.total ?? 0)
				}
			},
			cloudBackup: {
				config: getBackupConfigOverview(),
				status: cloudBackupStatus
			},
			auditTerbaru
		};
	}

	const [aiSettings, pegawaiAktifRows, mapelDiampuRows] = await Promise.all([
		getAiSettings().catch(() => null),
		activeModul === 'admin' && sekolahId
			? db
					.select({ total: sql<number>`count(*)` })
					.from(tablePegawai)
					.where(and(eq(tablePegawai.sekolahId, sekolahId), eq(tablePegawai.statusAktif, 'aktif')))
			: Promise.resolve([]),
		(activeModul === 'guru' || activeModul === 'wali_kelas') && sekolahId && event.locals.user
			? (async () => {
					const u = event.locals.user as {
						id?: number;
						pegawaiId?: number | null;
						mataPelajaranId?: number | null;
					};
					const assignedMapelIds = new Set<number>();
					if (u.mataPelajaranId) assignedMapelIds.add(u.mataPelajaranId);
					if (u.id) {
						const links = await db.query.tableAuthUserMataPelajaran.findMany({
							columns: { mataPelajaranId: true },
							where: eq(tableAuthUserMataPelajaran.authUserId, u.id)
						});
						for (const l of links) assignedMapelIds.add(l.mataPelajaranId);
					}
					const conds = [];
					if (u.pegawaiId) conds.push(eq(tableMataPelajaran.pengampuId, u.pegawaiId));
					if (assignedMapelIds.size > 0) {
						conds.push(inArray(tableMataPelajaran.id, [...assignedMapelIds]));
					}
					if (conds.length === 0) return [];
					return db
						.select({
							id: tableMataPelajaran.id,
							nama: tableMataPelajaran.nama,
							kode: tableMataPelajaran.kode,
							jenis: tableMataPelajaran.jenis,
							kelasId: tableKelas.id,
							kelasNama: tableKelas.nama,
							fase: tableKelas.fase
						})
						.from(tableMataPelajaran)
						.innerJoin(tableKelas, eq(tableKelas.id, tableMataPelajaran.kelasId))
						.where(
							and(
								eq(tableKelas.sekolahId, sekolahId),
								...(activeSemesterId ? [eq(tableKelas.semesterId, activeSemesterId)] : []),
								eq(tableMataPelajaran.kategori, 'intrakurikuler'),
								or(...conds)
							)
						)
						.orderBy(asc(tableKelas.nama), asc(tableMataPelajaran.nama))
						.limit(12);
				})()
			: Promise.resolve([])
	]);

	dashboardExtras.aiConfigured = Boolean(aiSettings?.apiKey);
	dashboardExtras.totalPegawaiAktif = Number(pegawaiAktifRows[0]?.total ?? 0);
	dashboardExtras.mapelDiampu = mapelDiampuRows;

	return {
		...parentData,
		favorites,
		statistikDashboard,
		dashboardExtras,
		ringkasanKelas,
		adminDashboard,
		bellActive: bellRow?.isActive === 1,
		hariSekolah,
		hariSekolahCustom,
		liburNasional,
		liburSemester,
		bellSettings: bellRow
			? {
					jamMulai: bellRow.jamMulai,
					jamPelajaranMenit: bellRow.jamPelajaranMenit,
					durasiIstirahat: bellRow.durasiIstirahat,
					durasiUpacara: bellRow.durasiUpacara
				}
			: null,
		kegiatanCustom,
		jadwalPelajaran,
		daftarKodeMapel
	};
}
