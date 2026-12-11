import { error } from '@sveltejs/kit';
import fs from 'node:fs';
import path from 'node:path';
import { and, eq, inArray, or, type SQL } from 'drizzle-orm';
import db from '$lib/server/db';
import { resolveSekolahAcademicContext } from '$lib/server/db/academic';
import { queryInChunks } from '$lib/server/db/chunk';
import { DEFAULT_SMK_JURUSAN_MAP, ensureJurusanSchema } from '$lib/server/db/ensure-jurusan';
import { ensureMataPelajaranKategoriSchema } from '$lib/server/db/ensure-mata-pelajaran-kategori';
import {
	tableAsesmenEkstrakurikuler,
	tableAsesmenSumatif,
	tableMurid,
	tablePklMurid,
	tablePklNilai
} from '$lib/server/db/schema';
import { uploadsDir } from '$lib/server/data-dirs';
import { isBlobUrl, readBlobDataUri } from '$lib/server/blob-storage';
import { canAccessKelas } from '$lib/server/kelas-akses';
import { konfigurasiNilaiDariSekolah, nilaiSumatifEfektif } from '$lib/server/nilai-sumatif';
import { computeRaporAttendance } from '$lib/server/pdf/attendance-utils';
import {
	fallbackTempat,
	formatTanggal,
	getLogoDinasSrc,
	getLogoSrc,
	optionalInteger,
	requireInteger
} from '$lib/server/pdf/preview-utils';
import { loadKelompokRaporConfig } from '$lib/server/rapor-kelompok-config';
import { personSignatureDataUrl } from '$lib/server/ttd';
import { isSmkJenjang, resolveRaporGroupMeta, type KelompokRaporConfig } from '$lib/rapor-kelompok';
import {
	ekstrakurikulerNilaiLabelByValue,
	isEkstrakurikulerNilaiKategori,
	type EkstrakurikulerNilaiKategori
} from '$lib/ekstrakurikuler';
import { loadNilaiEkstraRingkas } from '$lib/server/penilaian-ekstrakurikuler';
import { getKopSuratLines, jenisKelamin } from '$lib/statics';
import {
	isGraduatingFase,
	isGraduatingGrade,
	lastGradeOfFase,
	normalizeKodeJurusan,
	parseKelasKelompok,
	parseTingkat
} from '$lib/tingkat';
import { isAdminUser } from '../../../routes/pengguna/permissions';

const LOCALE_ID = 'id-ID';

export interface SemesterRiwayatMeta {
	nomor: number;
	semesterId: number;
	muridId: number;
	tahunAjaran: string;
	semesterTipe: 'ganjil' | 'genap';
	semesterLabel: string;
	shortLabel: string;
	shortSublabel: string;
	kelasNama: string;
	fase: string;
	jurusanNama: string | null;
	waliKelasNama: string;
	tanggalBagiRaport: string;
}

export interface MapelLintasSemesterRow {
	key: string;
	mataPelajaran: string;
	jenis: 'belum_dipetakan' | 'wajib' | 'pilihan' | 'mulok' | 'kejuruan' | 'pemberdayaan';
	kelompokRapor: string | null;
	urutan: number | null;
	dapodikPembelajaranId: string | null;
	dapodikIndukPembelajaranId: string | null;
	nilaiPerSemester: Record<number, number | null>;
	rataRata: number | null;
}

export interface RiwayatSemesterSummary {
	semesterId: number;
	semesterLabel: string;
	kelasNama: string;
	sakit: number;
	izin: number;
	alfa: number;
	ekstrakurikuler: string[];
	pkl: {
		tempat: string;
		periode: string;
		rataNilai: string;
		catatan: string;
	} | null;
	keputusanLabel: string;
	catatanWali: string;
}

export interface ArsipLampiranStatus {
	kk: boolean;
	akta: boolean;
	ijazahTerakhir: boolean;
	ijazahSekolah: boolean;
}

export interface RiwayatMuridCetakData {
	sekolah: {
		nama: string;
		npsn: string;
		jenjangPendidikan: string | null;
		jenjangVariant: string | null;
		naungan: string | null;
		alamat: {
			jalan: string;
			desa: string;
			kecamatan: string;
			kabupaten: string;
			provinsi: string | null;
			kodePos: string | null;
		};
		website: string | null;
		email: string | null;
		logoSrc: string | null;
		logoDinasUrl: string | null;
		bgLogoSrc: string | null;
		kopLines: string[];
		statusKepalaSekolah: string;
	};
	showBgLogo: boolean;
	murid: {
		id: number;
		foto: string | null;
		nama: string;
		nis: string;
		nisn: string;
		nik: string;
		tempatLahir: string;
		tanggalLahir: string;
		jenisKelamin: string;
		agama: string;
		anakKe: string;
		pendidikanSebelumnya: string;
		tanggalMasuk: string;
		status: string;
		tanggalLulus: string;
		tanggalKeluar: string;
		alasanKeluar: string;
		kelasNama: string;
		fase: string;
		jurusanNama: string | null;
		alamat: {
			jalan: string;
			kelurahan: string;
			kecamatan: string;
			kabupaten: string;
			provinsi: string;
			kodePos: string;
		};
	};
	orangTua: {
		ayah: { nama: string; pekerjaan: string; kontak: string; alamat: string };
		ibu: { nama: string; pekerjaan: string; kontak: string; alamat: string };
	};
	wali: { nama: string; pekerjaan: string; kontak: string; alamat: string };
	arsipLampiran: ArsipLampiranStatus;
	semesters: SemesterRiwayatMeta[];
	nilaiMapel: MapelLintasSemesterRow[];
	rataRataSemester: Record<number, number | null>;
	rataRataKeseluruhan: number | null;
	riwayatSemester: RiwayatSemesterSummary[];
	kelompokRaporConfig: KelompokRaporConfig;
	ttd: {
		tempat: string;
		tanggal: string;
		kepalaSekolah: string;
		nip: string;
		tandaTangan: string | null;
	};
}

export async function readFotoDataUri(filename: string | null | undefined): Promise<string | null> {
	if (!filename) return null;
	if (isBlobUrl(filename)) {
		return readBlobDataUri(filename, 'image/jpeg');
	}
	try {
		const filePath = path.join(uploadsDir(), filename);
		const buffer = fs.readFileSync(filePath);
		const ext = path.extname(filename).toLowerCase();
		const mime = ext === '.png' ? 'image/png' : 'image/jpeg';
		return `data:${mime};base64,${buffer.toString('base64')}`;
	} catch {
		return null;
	}
}

function mapJenisKelamin(value: string | null | undefined): string {
	if (!value) return '';
	return jenisKelamin[value as keyof typeof jenisKelamin] ?? '';
}

function statusMuridLabel(value: string | null | undefined): string {
	const map: Record<string, string> = {
		aktif: 'Aktif',
		lulus: 'Lulus',
		pindah: 'Pindah',
		keluar: 'Keluar'
	};
	return map[value ?? 'aktif'] ?? (value || 'Aktif');
}

function normalizeSubjectKey(value: string): string {
	return value.trim().toLowerCase().replace(/\s+/g, ' ');
}

function normalizeText(value: string | null | undefined): string {
	return value?.trim().toLowerCase() ?? '';
}

const EKSKUL_RANK: Record<EkstrakurikulerNilaiKategori, number> = {
	'sangat-baik': 4,
	baik: 3,
	cukup: 2,
	'perlu-bimbingan': 1
};

const WAJIB_PRIORITY = [
	'pendidikan agama',
	'pendidikan kepercayaan',
	'pendidikan pancasila',
	'bahasa indonesia',
	'matematika'
];

function resolveWajibPriorityOrder(name: string): number {
	const norm = normalizeSubjectKey(name);
	if (norm.startsWith('pendidikan agama') || norm.startsWith('pendidikan kepercayaan')) return 0;
	for (let i = 2; i < WAJIB_PRIORITY.length; i++) {
		if (norm === WAJIB_PRIORITY[i] || norm.includes(WAJIB_PRIORITY[i])) return i - 1;
	}
	return Number.POSITIVE_INFINITY;
}

const MAPEL_JENIS_ORDER: Record<string, number> = {
	belum_dipetakan: 0,
	wajib: 1,
	pilihan: 2,
	kejuruan: 3,
	pemberdayaan: 4,
	mulok: 5
};

function resolveJurusanNama(
	kelas: {
		nama?: string | null;
		jurusan?: { nama?: string | null; kode?: string | null } | null;
	} | null
): string | null {
	if (!kelas) return null;
	if (kelas.jurusan?.nama) return kelas.jurusan.nama;
	const parsed = kelas.nama ? parseKelasKelompok(kelas.nama).jurusan : null;
	if (!parsed) return null;
	return DEFAULT_SMK_JURUSAN_MAP[normalizeKodeJurusan(parsed)] ?? parsed;
}

export async function loadRiwayatMuridForCetak({
	locals,
	url
}: {
	locals: App.Locals;
	url: URL;
}): Promise<RiwayatMuridCetakData> {
	if (!locals.user) {
		throw error(401, 'Silakan login terlebih dahulu.');
	}
	await Promise.all([ensureMataPelajaranKategoriSchema(), ensureJurusanSchema()]);

	const sekolah = locals.sekolah;
	if (!sekolah?.id) {
		throw error(404, 'Sekolah tidak ditemukan.');
	}

	const academicContext = await resolveSekolahAcademicContext(sekolah.id);
	const activeSemesterId = locals.activeSemesterId ?? academicContext.activeSemesterId;

	const muridId = requireInteger('murid_id', url.searchParams.get('murid_id'));
	const kelasId = optionalInteger('kelas_id', url.searchParams.get('kelas_id'));

	const anchorMurid = await db.query.tableMurid.findFirst({
		where: and(
			eq(tableMurid.id, muridId),
			eq(tableMurid.sekolahId, sekolah.id),
			kelasId ? eq(tableMurid.kelasId, kelasId) : undefined
		),
		with: {
			alamat: true,
			ayah: true,
			ibu: true,
			wali: true,
			kelas: {
				with: {
					jurusan: { columns: { id: true, kode: true, nama: true } },
					tahunAjaran: true,
					semester: true,
					waliKelas: { columns: { id: true, nama: true } }
				}
			},
			semester: { with: { tahunAjaran: true } },
			lampiran: true
		}
	});

	if (!anchorMurid) {
		throw error(404, 'Data murid tidak ditemukan.');
	}
	if (
		activeSemesterId &&
		anchorMurid.semesterId !== activeSemesterId &&
		!(isAdminUser(locals.user) && anchorMurid.status === 'lulus')
	) {
		throw error(403, 'Murid tidak berada pada semester aktif.');
	}
	if (kelasId && anchorMurid.kelasId !== kelasId) {
		throw error(400, 'Murid tidak terdaftar pada kelas yang diminta.');
	}
	if (
		!isAdminUser(locals.user) &&
		!(await canAccessKelas(locals.user, sekolah.id, anchorMurid.kelasId))
	) {
		throw error(403, 'Anda tidak berwenang mengakses dokumen murid ini.');
	}

	// Collect all semester rows for the same student across the school.
	const matchOrs: SQL[] = [eq(tableMurid.id, anchorMurid.id)];
	const trimmedNis = anchorMurid.nis?.trim() ?? '';
	if (trimmedNis && trimmedNis !== '-' && !/^0+$/.test(trimmedNis)) {
		matchOrs.push(eq(tableMurid.nis, trimmedNis));
	}
	const trimmedNisn = anchorMurid.nisn?.trim() ?? '';
	if (trimmedNisn.length >= 6 && trimmedNisn !== '-' && !/^0+$/.test(trimmedNisn)) {
		matchOrs.push(eq(tableMurid.nisn, trimmedNisn));
	}
	const trimmedDapodik = anchorMurid.dapodikPesertaDidikId?.trim() ?? '';
	if (trimmedDapodik) {
		matchOrs.push(eq(tableMurid.dapodikPesertaDidikId, trimmedDapodik));
	}

	const candidateMuridRows = await db.query.tableMurid.findMany({
		where: and(eq(tableMurid.sekolahId, sekolah.id), or(...matchOrs)),
		with: {
			kelas: {
				with: {
					jurusan: { columns: { id: true, kode: true, nama: true } },
					tahunAjaran: true,
					semester: true,
					waliKelas: { columns: { id: true, nama: true } }
				}
			},
			semester: { with: { tahunAjaran: true } },
			catatanWali: true,
			keputusan: { columns: { naik: true } }
		}
	});

	// Deduplicate per semesterId (prefer anchorMurid or latest record id).
	const bySemester = new Map<number, (typeof candidateMuridRows)[number]>();
	for (const row of candidateMuridRows) {
		const existing = bySemester.get(row.semesterId);
		if (
			!existing ||
			row.id === anchorMurid.id ||
			(existing.id !== anchorMurid.id && row.id > existing.id)
		) {
			bySemester.set(row.semesterId, row);
		}
	}

	const sortedSemesterRows = [...bySemester.values()].sort((a, b) => {
		const taA = a.semester?.tahunAjaran?.nama ?? a.kelas?.tahunAjaran?.nama ?? '';
		const taB = b.semester?.tahunAjaran?.nama ?? b.kelas?.tahunAjaran?.nama ?? '';
		const cmpTa = taA.localeCompare(taB, LOCALE_ID, { numeric: true });
		if (cmpTa !== 0) return cmpTa;
		const taIdA = a.semester?.tahunAjaranId ?? a.kelas?.tahunAjaranId ?? 0;
		const taIdB = b.semester?.tahunAjaranId ?? b.kelas?.tahunAjaranId ?? 0;
		if (taIdA !== taIdB) return taIdA - taIdB;
		const semOrderA = (a.semester?.tipe ?? a.kelas?.semester?.tipe) === 'genap' ? 2 : 1;
		const semOrderB = (b.semester?.tipe ?? b.kelas?.semester?.tipe) === 'genap' ? 2 : 1;
		if (semOrderA !== semOrderB) return semOrderA - semOrderB;
		return a.semesterId - b.semesterId;
	});

	const semesters: SemesterRiwayatMeta[] = sortedSemesterRows.map((row, idx) => {
		const sem = row.kelas?.semester ?? row.semester;
		const ta = row.kelas?.tahunAjaran ?? row.semester?.tahunAjaran;
		const semTipe: 'ganjil' | 'genap' = sem?.tipe === 'genap' ? 'genap' : 'ganjil';
		const semTitle = semTipe === 'genap' ? 'Genap' : 'Ganjil';
		const tahunNama = ta?.nama ?? sem?.nama ?? '-';
		const kelasNama = row.kelas?.nama ?? '-';
		const tingkat = kelasNama !== '-' ? parseTingkat(kelasNama) : null;
		const tingkatText =
			tingkat === 10 ? 'X' : tingkat === 11 ? 'XI' : tingkat === 12 ? 'XII' : kelasNama;
		return {
			nomor: idx + 1,
			semesterId: row.semesterId,
			muridId: row.id,
			tahunAjaran: tahunNama,
			semesterTipe: semTipe,
			semesterLabel: `${semTitle} ${tahunNama}`,
			shortLabel: `Smt ${idx + 1}`,
			shortSublabel: `${tingkatText} ${semTipe === 'genap' ? 'Gnp' : 'Gjl'}`,
			kelasNama,
			fase: row.kelas?.fase ?? '',
			jurusanNama: resolveJurusanNama(row.kelas ?? null),
			waliKelasNama: row.kelas?.waliKelas?.nama ?? '',
			tanggalBagiRaport: formatTanggal(sem?.tanggalBagiRaport)
		};
	});

	const allMuridIds = sortedSemesterRows.map((row) => row.id);
	const muridIdToSemesterId = new Map<number, number>(
		sortedSemesterRows.map((row) => [row.id, row.semesterId])
	);
	const semesterOrderIndex = new Map<number, number>(
		semesters.map((s, idx) => [s.semesterId, idx])
	);

	const [nilaiEkskulRingkas, sumatifRows, ekskulRows, pklMuridRows, pklNilaiRows] = await Promise.all([
		loadNilaiEkstraRingkas(allMuridIds),
		allMuridIds.length
			? queryInChunks(allMuridIds, (ids) =>
					db.query.tableAsesmenSumatif.findMany({
						where: inArray(tableAsesmenSumatif.muridId, ids),
						with: { mataPelajaran: true }
					})
				)
			: Promise.resolve([]),
		allMuridIds.length
			? queryInChunks(allMuridIds, (ids) =>
					db.query.tableAsesmenEkstrakurikuler.findMany({
						where: inArray(tableAsesmenEkstrakurikuler.muridId, ids),
						with: { ekstrakurikuler: true }
					})
				)
			: Promise.resolve([]),
		allMuridIds.length
			? queryInChunks(allMuridIds, (ids) =>
					db.query.tablePklMurid.findMany({
						where: and(
							inArray(tablePklMurid.muridId, ids),
							eq(tablePklMurid.sekolahId, sekolah.id)
						),
						with: {
							kelompok: {
								with: { perusahaan: { columns: { nama: true } } }
							}
						}
					})
				)
			: Promise.resolve([]),
		allMuridIds.length
			? queryInChunks(allMuridIds, (ids) =>
					db.query.tablePklNilai.findMany({
						columns: { muridId: true, nilais: true, catatan: true },
						where: and(inArray(tablePklNilai.muridId, ids), eq(tablePklNilai.sekolahId, sekolah.id))
					})
				)
			: Promise.resolve([])
	]);

	const konfigurasiSekolah = konfigurasiNilaiDariSekolah(sekolah);
	const isSmk = isSmkJenjang(sekolah.jenjangVariant, sekolah.jenjangPendidikan);

	type MapelAgg = {
		key: string;
		mataPelajaran: string;
		jenis: MapelLintasSemesterRow['jenis'];
		kelompokRapor: string | null;
		urutan: number | null;
		dapodikPembelajaranId: string | null;
		dapodikIndukPembelajaranId: string | null;
		latestSemesterIdx: number;
		nilaiPerSemester: Record<number, number | null>;
	};

	const mapelAggMap = new Map<string, MapelAgg>();
	const gradedCountBySemester = new Map<number, number>();

	for (const item of sumatifRows) {
		const mapel = item.mataPelajaran;
		if (!mapel || mapel.kategori === 'kokurikuler') continue;
		const semesterId = muridIdToSemesterId.get(item.muridId);
		if (semesterId == null) continue;

		const efektif = nilaiSumatifEfektif(item, mapel, konfigurasiSekolah);
		if (efektif.nilaiAkhir == null || Number.isNaN(efektif.nilaiAkhir)) continue;

		const scoreRounded = Math.round(efektif.nilaiAkhir);
		const displayName = (mapel.namaLokal || mapel.nama).trim();
		const key = normalizeSubjectKey(displayName);
		const semIdx = semesterOrderIndex.get(semesterId) ?? 0;

		let agg = mapelAggMap.get(key);
		if (!agg) {
			agg = {
				key,
				mataPelajaran: displayName,
				jenis: mapel.jenis as MapelLintasSemesterRow['jenis'],
				kelompokRapor: mapel.kelompokRapor ?? null,
				urutan: mapel.urutan ?? null,
				dapodikPembelajaranId: mapel.dapodikPembelajaranId ?? null,
				dapodikIndukPembelajaranId: mapel.dapodikIndukPembelajaranId ?? null,
				latestSemesterIdx: semIdx,
				nilaiPerSemester: {}
			};
			mapelAggMap.set(key, agg);
		} else if (semIdx >= agg.latestSemesterIdx) {
			agg.latestSemesterIdx = semIdx;
			agg.mataPelajaran = displayName;
			agg.jenis = mapel.jenis as MapelLintasSemesterRow['jenis'];
			agg.kelompokRapor = mapel.kelompokRapor ?? null;
			agg.urutan = mapel.urutan ?? agg.urutan;
			agg.dapodikPembelajaranId = mapel.dapodikPembelajaranId ?? null;
			agg.dapodikIndukPembelajaranId = mapel.dapodikIndukPembelajaranId ?? null;
		}

		agg.nilaiPerSemester[semesterId] = scoreRounded;
		gradedCountBySemester.set(semesterId, (gradedCountBySemester.get(semesterId) ?? 0) + 1);
	}

	const nilaiMapel: MapelLintasSemesterRow[] = [...mapelAggMap.values()]
		.filter((agg) => Object.values(agg.nilaiPerSemester).some((v) => v != null))
		.map((agg) => {
			const values = semesters
				.map((s) => agg.nilaiPerSemester[s.semesterId] ?? null)
				.filter((v): v is number => v != null);
			const avg =
				values.length > 0
					? Number((values.reduce((sum, v) => sum + v, 0) / values.length).toFixed(2))
					: null;
			return {
				key: agg.key,
				mataPelajaran: agg.mataPelajaran,
				jenis: agg.jenis,
				kelompokRapor: agg.kelompokRapor,
				urutan: agg.urutan,
				dapodikPembelajaranId: agg.dapodikPembelajaranId,
				dapodikIndukPembelajaranId: agg.dapodikIndukPembelajaranId,
				nilaiPerSemester: agg.nilaiPerSemester,
				rataRata: avg
			};
		})
		.sort((a, b) => {
			const ga = resolveRaporGroupMeta(a, isSmk).order;
			const gb = resolveRaporGroupMeta(b, isSmk).order;
			if (ga !== gb) return ga - gb;
			const ua = a.urutan ?? Number.POSITIVE_INFINITY;
			const ub = b.urutan ?? Number.POSITIVE_INFINITY;
			if (ua !== ub) return ua - ub;
			const ja = MAPEL_JENIS_ORDER[a.jenis] ?? Number.POSITIVE_INFINITY;
			const jb = MAPEL_JENIS_ORDER[b.jenis] ?? Number.POSITIVE_INFINITY;
			if (ja !== jb) return ja - jb;
			if (a.jenis === 'wajib' && b.jenis === 'wajib') {
				const pa = resolveWajibPriorityOrder(a.mataPelajaran);
				const pb = resolveWajibPriorityOrder(b.mataPelajaran);
				if (pa !== pb) return pa - pb;
			}
			return a.mataPelajaran.localeCompare(b.mataPelajaran, LOCALE_ID);
		});

	const rataRataSemester: Record<number, number | null> = {};
	for (const sem of semesters) {
		const scores = nilaiMapel
			.map((row) => row.nilaiPerSemester[sem.semesterId] ?? null)
			.filter((v): v is number => v != null);
		rataRataSemester[sem.semesterId] = scores.length
			? Number((scores.reduce((sum, v) => sum + v, 0) / scores.length).toFixed(2))
			: null;
	}

	const subjectAverages = nilaiMapel
		.map((row) => row.rataRata)
		.filter((v): v is number => v != null);
	const rataRataKeseluruhan = subjectAverages.length
		? Number((subjectAverages.reduce((sum, v) => sum + v, 0) / subjectAverages.length).toFixed(2))
		: null;

	// Group ekskul per semesterId.
	const ekskulBySemester = new Map<
		number,
		Map<string, { nama: string; bestRank: number; bestKategori: EkstrakurikulerNilaiKategori }>
	>();
	const dinilaiLangsung = new Set(nilaiEkskulRingkas.map((item) => `${item.muridId}:${item.ekstrakurikulerId}`));
	for (const item of ekskulRows) {
		if (dinilaiLangsung.has(`${item.muridId}:${item.ekstrakurikulerId}`)) continue;
		const semesterId = muridIdToSemesterId.get(item.muridId);
		const nama = item.ekstrakurikuler?.nama?.trim();
		if (semesterId == null || !nama || !isEkstrakurikulerNilaiKategori(item.kategori)) continue;
		let map = ekskulBySemester.get(semesterId);
		if (!map) {
			map = new Map();
			ekskulBySemester.set(semesterId, map);
		}
		const key = normalizeText(nama);
		const rank = EKSKUL_RANK[item.kategori];
		const existing = map.get(key);
		if (!existing || rank > existing.bestRank) {
			map.set(key, { nama, bestRank: rank, bestKategori: item.kategori });
		}
	}
	for (const item of nilaiEkskulRingkas) {
		const semesterId = muridIdToSemesterId.get(item.muridId);
		const nama = item.nama.trim();
		if (!semesterId || !nama) continue;
		const map = ekskulBySemester.get(semesterId) ?? new Map();
		map.set(normalizeText(nama), { nama, bestRank: EKSKUL_RANK[item.kategori], bestKategori: item.kategori });
		ekskulBySemester.set(semesterId, map);
	}

	// Group PKL per muridId -> semesterId.
	const pklAnggotaByMurid = new Map(pklMuridRows.map((p) => [p.muridId, p]));
	const pklNilaiByMurid = new Map<number, typeof pklNilaiRows>();
	for (const row of pklNilaiRows) {
		const arr = pklNilaiByMurid.get(row.muridId) ?? [];
		arr.push(row);
		pklNilaiByMurid.set(row.muridId, arr);
	}

	const attendanceBySemester = new Map<number, { sakit: number; izin: number; alfa: number }>();
	await Promise.all(
		sortedSemesterRows.map(async (row) => {
			const semData = row.kelas?.semester ?? row.semester;
			const taData = row.kelas?.tahunAjaran ?? row.semester?.tahunAjaran;
			const att =
				semData?.id && taData?.id
					? await computeRaporAttendance(sekolah.id, taData.id, row.id, semData)
					: { sakit: 0, izin: 0, alfa: 0 };
			attendanceBySemester.set(row.semesterId, att);
		})
	);

	const riwayatSemester: RiwayatSemesterSummary[] = sortedSemesterRows.map((row, idx) => {
		const meta = semesters[idx];
		const att = attendanceBySemester.get(row.semesterId) ?? { sakit: 0, izin: 0, alfa: 0 };
		const ekskulMap = ekskulBySemester.get(row.semesterId);
		const ekstrakurikuler = ekskulMap
			? [...ekskulMap.values()]
					.sort((a, b) => a.nama.localeCompare(b.nama, LOCALE_ID))
					.map((e) => `${e.nama} (${ekstrakurikulerNilaiLabelByValue[e.bestKategori]})`)
			: [];

		const pklMember = pklAnggotaByMurid.get(row.id);
		let pkl: RiwayatSemesterSummary['pkl'] = null;
		if (pklMember?.kelompok) {
			const scores = (pklNilaiByMurid.get(row.id) ?? [])
				.map((s) => Number(String(s.nilais ?? '').replace(',', '.')))
				.filter((n) => Number.isFinite(n));
			const rataNilai = scores.length
				? (scores.reduce((sum, n) => sum + n, 0) / scores.length).toFixed(2).replace('.', ',')
				: '-';
			const mulai = formatTanggal(pklMember.kelompok.tanggalMulai);
			const selesai = formatTanggal(pklMember.kelompok.tanggalSelesai);
			const periode = mulai && selesai ? `${mulai} s.d. ${selesai}` : mulai || selesai || '-';
			pkl = {
				tempat:
					pklMember.kelompok.perusahaan?.nama ??
					pklMember.kelompok.lokasi ??
					pklMember.kelompok.nama ??
					'-',
				periode,
				rataNilai,
				catatan:
					pklNilaiByMurid.get(row.id)?.find((n) => n.catatan)?.catatan ?? pklMember.catatan ?? ''
			};
		}

		let keputusanLabel = '-';
		if (meta.semesterTipe === 'genap') {
			const hasDecisionOrData =
				row.keputusan != null || (gradedCountBySemester.get(row.semesterId) ?? 0) > 0;
			if (hasDecisionOrData) {
				const tingkat = parseTingkat(meta.kelasNama);
				const graduating =
					isGraduatingGrade(tingkat) ||
					(isGraduatingFase(meta.fase) &&
						(tingkat === null ? true : lastGradeOfFase[meta.fase] === tingkat));
				const naik = row.keputusan?.naik ?? true;
				if (graduating) {
					keputusanLabel = naik ? 'Lulus' : 'Tidak Lulus';
				} else {
					keputusanLabel = naik ? 'Naik Kelas' : 'Tinggal Kelas';
				}
			}
		}

		return {
			semesterId: row.semesterId,
			semesterLabel: meta.semesterLabel,
			kelasNama: meta.kelasNama,
			sakit: att.sakit,
			izin: att.izin,
			alfa: att.alfa,
			ekstrakurikuler,
			pkl,
			keputusanLabel,
			catatanWali: row.catatanWali?.catatan?.trim() ?? ''
		};
	});

	const lampiranKinds = new Set((anchorMurid.lampiran ?? []).map((l) => l.jenis));
	const arsipLampiran: ArsipLampiranStatus = {
		kk: lampiranKinds.has('kk'),
		akta: lampiranKinds.has('akta'),
		ijazahTerakhir: lampiranKinds.has('ijazah_terakhir'),
		ijazahSekolah: lampiranKinds.has('ijazah_sekolah')
	};

	const showBgLogo = url.searchParams.get('bg_logo') === '1';
	const [logoSrc, logoDinasUrl, fotoDataUri, tandaTanganKepsek, kelompokRaporConfig] =
		await Promise.all([
			getLogoSrc(sekolah.id),
			getLogoDinasSrc(sekolah.id),
			readFotoDataUri(anchorMurid.foto),
			personSignatureDataUrl(sekolah.kepalaSekolah?.id ?? null),
			loadKelompokRaporConfig(sekolah.id)
		]);

	const bgLogoSrc = showBgLogo ? logoSrc : null;
	const latestSemesterMeta = semesters[semesters.length - 1];
	const anchorSemesterObj = anchorMurid.kelas?.semester ?? anchorMurid.semester;
	const defaultTtdTanggal =
		formatTanggal(
			anchorMurid.tanggalLulus ??
				anchorSemesterObj?.tanggalBagiRaport ??
				new Date().toISOString().slice(0, 10)
		) || formatTanggal(new Date());

	const kopLines = getKopSuratLines({
		jenjangVariant: sekolah.jenjangVariant ?? null,
		naungan: sekolah.naungan ?? null,
		kabupaten: sekolah.alamat?.kabupaten ?? '',
		provinsi: sekolah.alamat?.provinsi ?? null
	});

	return {
		sekolah: {
			nama: sekolah.nama,
			npsn: sekolah.npsn,
			jenjangPendidikan: sekolah.jenjangPendidikan ?? null,
			jenjangVariant: sekolah.jenjangVariant ?? null,
			naungan: sekolah.naungan ?? null,
			alamat: {
				jalan: sekolah.alamat?.jalan ?? '',
				desa: sekolah.alamat?.desa ?? '',
				kecamatan: sekolah.alamat?.kecamatan ?? '',
				kabupaten: sekolah.alamat?.kabupaten ?? '',
				provinsi: sekolah.alamat?.provinsi ?? null,
				kodePos: sekolah.alamat?.kodePos ?? null
			},
			website: sekolah.website ?? null,
			email: sekolah.email ?? null,
			logoSrc,
			logoDinasUrl,
			bgLogoSrc,
			kopLines,
			statusKepalaSekolah: sekolah.statusKepalaSekolah ?? 'definitif'
		},
		showBgLogo,
		murid: {
			id: anchorMurid.id,
			foto: fotoDataUri,
			nama: anchorMurid.nama,
			nis: anchorMurid.nis,
			nisn: anchorMurid.nisn,
			nik: anchorMurid.nik ?? '',
			tempatLahir: anchorMurid.tempatLahir,
			tanggalLahir: formatTanggal(anchorMurid.tanggalLahir),
			jenisKelamin: mapJenisKelamin(anchorMurid.jenisKelamin),
			agama: anchorMurid.agama,
			anakKe: anchorMurid.anakKe != null ? String(anchorMurid.anakKe) : '',
			pendidikanSebelumnya: anchorMurid.pendidikanSebelumnya,
			tanggalMasuk: formatTanggal(anchorMurid.tanggalMasuk),
			status: statusMuridLabel(anchorMurid.status),
			tanggalLulus: formatTanggal(anchorMurid.tanggalLulus),
			tanggalKeluar: formatTanggal(anchorMurid.tanggalKeluar),
			alasanKeluar: anchorMurid.alasanKeluar ?? '',
			kelasNama: latestSemesterMeta?.kelasNama ?? anchorMurid.kelas?.nama ?? '',
			fase: latestSemesterMeta?.fase ?? anchorMurid.kelas?.fase ?? '',
			jurusanNama: latestSemesterMeta?.jurusanNama ?? resolveJurusanNama(anchorMurid.kelas ?? null),
			alamat: {
				jalan: anchorMurid.alamat?.jalan ?? '',
				kelurahan: anchorMurid.alamat?.desa ?? '',
				kecamatan: anchorMurid.alamat?.kecamatan ?? '',
				kabupaten: anchorMurid.alamat?.kabupaten ?? '',
				provinsi: anchorMurid.alamat?.provinsi ?? '',
				kodePos: anchorMurid.alamat?.kodePos ?? ''
			}
		},
		orangTua: {
			ayah: {
				nama: anchorMurid.ayah?.nama ?? '',
				pekerjaan: anchorMurid.ayah?.pekerjaan ?? '',
				kontak: anchorMurid.ayah?.kontak ?? '',
				alamat: anchorMurid.ayah?.alamat ?? ''
			},
			ibu: {
				nama: anchorMurid.ibu?.nama ?? '',
				pekerjaan: anchorMurid.ibu?.pekerjaan ?? '',
				kontak: anchorMurid.ibu?.kontak ?? '',
				alamat: anchorMurid.ibu?.alamat ?? ''
			}
		},
		wali: {
			nama: anchorMurid.wali?.nama ?? '',
			pekerjaan: anchorMurid.wali?.pekerjaan ?? '',
			kontak: anchorMurid.wali?.kontak ?? '',
			alamat: anchorMurid.wali?.alamat ?? ''
		},
		arsipLampiran,
		semesters,
		nilaiMapel,
		rataRataSemester,
		rataRataKeseluruhan,
		riwayatSemester,
		kelompokRaporConfig,
		ttd: {
			tempat: fallbackTempat(sekolah),
			tanggal: defaultTtdTanggal,
			kepalaSekolah: sekolah.kepalaSekolah?.nama ?? '',
			nip: sekolah.kepalaSekolah?.nip ?? '',
			tandaTangan: tandaTanganKepsek
		}
	};
}
