import db from '$lib/server/db';
import { resolveSekolahAcademicContext } from '$lib/server/db/academic';
import {
	tableAsesmenFormatif,
	tableAsesmenSumatif,
	tableKelas,
	tableMataPelajaran,
	tableMurid,
	tableTujuanPembelajaran
} from '$lib/server/db/schema';
import { and, asc, eq, inArray } from 'drizzle-orm';
import { readBufferToAoA, writeAoaToBuffer } from '$lib/utils/excel.js';
import { catatAudit } from '$lib/admin/audit.server';
import { loadKunciNilai } from '$lib/server/nilai-kunci';
import { markRekapKelasStale } from '$lib/server/rekap-nilai';
import {
	canAccessKelas,
	kelasDiampuSet,
	kelasKontenSet,
	managedWaliKelasIdSet
} from '$lib/server/kelas-akses';
import { getAksesMapelUser } from '$lib/server/mapel-access';
import { isAdminUser, isAuthorizedUser } from '../../routes/pengguna/permissions';

export type JenisImpor = 'sumatif' | 'formatif';

export interface OpsiKelasImpor {
	id: number;
	nama: string;
	semesterLabel: string;
}

export interface BarisImpor {
	baris: number;
	muridId: number | null;
	muridNama: string | null;
	nis: string;
	nisn: string;
	/** nilai per mapel (id mapel → nilai) */
	nilai: Map<number, number | boolean>;
	/** daftar pesan error baris ini */
	masalah: string[];
}

export interface HasilImpor {
	ok: boolean;
	jenis: JenisImpor;
	kelasId: number;
	kelasNama: string;
	mapel: Array<{ id: number; nama: string }>;
	baris: BarisImpor[];
	totalNilai: number;
	barisValid: number;
	barisBermasalah: number;
	pesanUmum: string[];
	/** ringkasan per kolom mapel */
	ringkasanMapel: Array<{ mapel: string; terisi: number; rata: number | null }>;
}

function norm(value: unknown) {
	return String(value ?? '')
		.trim()
		.toLowerCase();
}

function parseNilai(raw: unknown): number | null {
	if (raw == null) return null;
	const teks = String(raw).trim();
	if (teks === '') return null;
	const angka = Number(teks.replace(',', '.'));
	if (!Number.isFinite(angka)) return NaN;
	return angka;
}

function parseTuntas(raw: unknown): number | boolean | null {
	if (raw == null) return null;
	const teks = norm(raw);
	if (teks === '') return null;
	if (['y', 'ya', 'true', '1', 'tuntas'].includes(teks)) return true;
	if (['n', 't', 'tidak', 'f', 'false', '0', 'belum'].includes(teks)) return false;
	return NaN;
}

/** Daftar kelas yang bisa diimpor (kelas pada semester aktif). */
export async function daftarKelasImpor(sekolahId: number): Promise<OpsiKelasImpor[]> {
	const { activeSemesterId, tahunAjaranList } = await resolveSekolahAcademicContext(sekolahId);
	if (!activeSemesterId) return [];

	const semesterLabelById = new Map<number, string>();
	for (const ta of tahunAjaranList) {
		for (const sem of ta.semester) {
			semesterLabelById.set(sem.id, `${ta.nama} · ${sem.nama}`);
		}
	}

	const kelas = await db.query.tableKelas.findMany({
		columns: { id: true, nama: true, semesterId: true },
		where: and(eq(tableKelas.sekolahId, sekolahId), eq(tableKelas.semesterId, activeSemesterId)),
		orderBy: asc(tableKelas.nama)
	});
	return kelas.map((row) => ({
		id: row.id,
		nama: row.nama,
		semesterLabel: semesterLabelById.get(row.semesterId) ?? String(row.semesterId ?? '')
	}));
}

async function ambilKelas(sekolahId: number, kelasId: number) {
	const { activeSemesterId } = await resolveSekolahAcademicContext(sekolahId);
	return db.query.tableKelas.findFirst({
		columns: { id: true, nama: true, semesterId: true },
		where: and(
			eq(tableKelas.id, kelasId),
			eq(tableKelas.sekolahId, sekolahId),
			activeSemesterId ? eq(tableKelas.semesterId, activeSemesterId) : undefined
		)
	});
}

async function ambilMapelKelas(kelasId: number, allowedMapelIds?: Set<number> | null) {
	const rows = await db.query.tableMataPelajaran.findMany({
		columns: { id: true, nama: true, urutan: true },
		where: and(
			eq(tableMataPelajaran.kelasId, kelasId),
			eq(tableMataPelajaran.kategori, 'intrakurikuler')
		),
		orderBy: asc(tableMataPelajaran.urutan)
	});
	if (allowedMapelIds) {
		return rows.filter((m) => allowedMapelIds.has(m.id));
	}
	return rows;
}

export type HasilAksesImporNilai =
	| { ok: true; allowedMapelIds: Set<number> | null; scope: 'admin' | 'wali_kelas' | 'guru' }
	| { ok: false; status: number; message: string };

/** Resolusi akses impor rekap nilai mapel per kelas sesuai peran akun. */
export async function resolveAksesImporNilaiKelas(
	user: App.Locals['user'] | null | undefined,
	sekolahId: number,
	kelasId: number,
	activeSemesterId?: number | null
): Promise<HasilAksesImporNilai> {
	if (!user) {
		return { ok: false, status: 401, message: 'Silakan login terlebih dahulu.' };
	}
	if (user.type === 'pembina_eskul') {
		return {
			ok: false,
			status: 403,
			message: 'Pembina ekstrakurikuler tidak memiliki akses impor nilai mata pelajaran.'
		};
	}
	if (
		!isAdminUser(user) &&
		!isAuthorizedUser(['input_nilai_asesmen_sumatif', 'administrasi_rekap_nilai'], user)
	) {
		return {
			ok: false,
			status: 403,
			message: 'Anda tidak memiliki izin mengimpor nilai mata pelajaran.'
		};
	}

	const effectiveSemesterId =
		activeSemesterId ?? (await resolveSekolahAcademicContext(sekolahId)).activeSemesterId;
	const kelasOwned = await db.query.tableKelas.findFirst({
		columns: { id: true },
		where: and(
			eq(tableKelas.id, kelasId),
			eq(tableKelas.sekolahId, sekolahId),
			effectiveSemesterId ? eq(tableKelas.semesterId, effectiveSemesterId) : undefined
		)
	});
	if (!kelasOwned) {
		return { ok: false, status: 404, message: 'Kelas tidak ditemukan pada semester aktif.' };
	}

	if (isAdminUser(user)) {
		return { ok: true, allowedMapelIds: null, scope: 'admin' };
	}

	const waliSet = await managedWaliKelasIdSet(user, sekolahId, effectiveSemesterId);
	if (waliSet.has(kelasId)) {
		return { ok: true, allowedMapelIds: null, scope: 'wali_kelas' };
	}

	if (!(await canAccessKelas(user, sekolahId, kelasId, { semesterId: effectiveSemesterId }))) {
		return { ok: false, status: 403, message: 'Anda tidak memiliki akses ke kelas ini.' };
	}

	const [aksesMapel, semuaMapel] = await Promise.all([
		getAksesMapelUser(user, kelasId, { sekolahId, semesterId: effectiveSemesterId }),
		ambilMapelKelas(kelasId)
	]);
	const cocok = semuaMapel.filter(
		(m) => aksesMapel.ids.has(m.id) || aksesMapel.names.has(norm(m.nama))
	);
	if (!cocok.length) {
		return {
			ok: false,
			status: 403,
			message: 'Anda tidak mengampu mata pelajaran pada kelas ini.'
		};
	}
	return { ok: true, allowedMapelIds: new Set(cocok.map((m) => m.id)), scope: 'guru' };
}

/** Daftar kelas semester aktif yang dapat diimpor nilainya oleh user sesuai modul aktif. */
export async function daftarKelasImporUntukUser(
	user: App.Locals['user'] | null | undefined,
	sekolahId: number,
	activeModul?: 'admin' | 'wali_kelas' | 'guru' | 'pembina_eskul'
): Promise<OpsiKelasImpor[]> {
	if (!user || user.type === 'pembina_eskul' || activeModul === 'pembina_eskul') {
		return [];
	}
	const [semua, academic] = await Promise.all([
		daftarKelasImpor(sekolahId),
		resolveSekolahAcademicContext(sekolahId)
	]);
	const activeSemesterId = academic.activeSemesterId;

	if (isAdminUser(user)) {
		if (activeModul === 'wali_kelas') {
			const waliSet = await managedWaliKelasIdSet(user, sekolahId, activeSemesterId);
			return waliSet.size > 0 ? semua.filter((k) => waliSet.has(k.id)) : semua;
		}
		if (activeModul === 'guru') {
			const taughtSet = await kelasDiampuSet(user, sekolahId, activeSemesterId);
			return taughtSet.size > 0 ? semua.filter((k) => taughtSet.has(k.id)) : semua;
		}
		return semua;
	}

	if (activeModul === 'wali_kelas') {
		const waliSet = await managedWaliKelasIdSet(user, sekolahId, activeSemesterId);
		return semua.filter((k) => waliSet.has(k.id));
	}
	if (activeModul === 'guru') {
		const taughtSet = await kelasDiampuSet(user, sekolahId, activeSemesterId);
		return semua.filter((k) => taughtSet.has(k.id));
	}

	const [kontenSet, waliSet] = await Promise.all([
		kelasKontenSet(user, sekolahId, activeSemesterId),
		managedWaliKelasIdSet(user, sekolahId, activeSemesterId)
	]);
	const gabungan = new Set([...kontenSet, ...waliSet]);
	return semua.filter((k) => gabungan.has(k.id));
}

async function ambilMuridKelas(sekolahId: number, kelasId: number, semesterId?: number | null) {
	return db.query.tableMurid.findMany({
		columns: { id: true, nis: true, nisn: true, nama: true },
		where: and(
			eq(tableMurid.sekolahId, sekolahId),
			eq(tableMurid.kelasId, kelasId),
			semesterId ? eq(tableMurid.semesterId, semesterId) : undefined
		),
		orderBy: asc(tableMurid.nama)
	});
}

/** Template Excel: kolom NIS, NISN, Nama, lalu satu kolom per mata pelajaran yang boleh diakses. */
export async function buatTemplateNilai(
	sekolahId: number,
	kelasId: number,
	jenis: JenisImpor,
	allowedMapelIds: Set<number> | null = null
): Promise<{ buffer: Buffer; namaFile: string }> {
	const kelas = await ambilKelas(sekolahId, kelasId);
	if (!kelas) throw new Error('Kelas tidak ditemukan pada semester aktif.');
	const mapel = await ambilMapelKelas(kelasId, allowedMapelIds);
	if (!mapel.length) {
		throw new Error('Tidak ada mata pelajaran yang dapat Anda impor pada kelas ini.');
	}
	const murid = await ambilMuridKelas(sekolahId, kelasId, kelas.semesterId);

	const header = ['NIS', 'NISN', 'Nama', ...mapel.map((m) => m.nama)];
	const baris = murid.map((m) => [m.nis, m.nisn, m.nama, ...mapel.map(() => '')]);

	const buffer = await writeAoaToBuffer([
		[`Impor Nilai ${jenis === 'sumatif' ? 'Sumatif' : 'Formatif'} — ${kelas.nama}`],
		[
			jenis === 'sumatif'
				? 'Isi kolom nilai akhir (0-100). Kosongkan bila belum dinilai.'
				: 'Isi kolom tuntas (Y/N).'
		],
		[],
		header,
		...baris
	]);

	return {
		buffer,
		namaFile: `Template Nilai ${jenis === 'sumatif' ? 'Sumatif' : 'Formatif'} ${kelas.nama}.xlsx`
	};
}

/**
 * Baca berkas Excel dan petakan ke data kelas.
 *
 * Aturan:
 * - Baris pertama yang berisi "NIS" dianggap baris header.
 * - Kolom mapel dicocokkan berdasarkan nama mapel di kelas (case-insensitive).
 * - Murid dicocokkan berdasarkan NIS, lalu NISN, lalu nama.
 */
export async function parseBerkasNilai(
	sekolahId: number,
	kelasId: number,
	jenis: JenisImpor,
	buffer: ArrayBuffer | Buffer,
	allowedMapelIds: Set<number> | null = null
): Promise<HasilImpor> {
	const kelas = await ambilKelas(sekolahId, kelasId);
	const mapel = kelas ? await ambilMapelKelas(kelasId, allowedMapelIds) : [];
	const murid = kelas ? await ambilMuridKelas(sekolahId, kelasId, kelas.semesterId) : [];
	const pesanUmum: string[] = [];

	if (!kelas) {
		return {
			ok: false,
			jenis,
			kelasId,
			kelasNama: '-',
			mapel: [],
			baris: [],
			totalNilai: 0,
			barisValid: 0,
			barisBermasalah: 0,
			pesanUmum: ['Kelas tidak ditemukan.'],
			ringkasanMapel: []
		};
	}
	if (!mapel.length) {
		pesanUmum.push('Kelas ini belum punya mata pelajaran. Tambahkan mapel dulu.');
	}
	if (!murid.length) {
		pesanUmum.push('Kelas ini belum punya murid.');
	}

	let sheet: Array<Array<string | number>> = [];
	try {
		sheet = await readBufferToAoA(buffer, {
			maxRows: 5000,
			maxColumns: 128,
			maxCells: 100_000
		});
	} catch (error) {
		console.warn('[impor-nilai] gagal membaca berkas:', error);
		pesanUmum.push('Berkas tidak bisa dibaca. Pastikan format .xlsx.');
	}

	const headerIndex = sheet.findIndex((row) => row.some((cell) => norm(cell) === 'nis'));
	if (headerIndex < 0) {
		pesanUmum.push('Baris header "NIS" tidak ditemukan. Gunakan template yang diunduh.');
		return {
			ok: false,
			jenis,
			kelasId,
			kelasNama: kelas.nama,
			mapel: mapel.map((m) => ({ id: m.id, nama: m.nama })),
			baris: [],
			totalNilai: 0,
			barisValid: 0,
			barisBermasalah: 0,
			pesanUmum,
			ringkasanMapel: []
		};
	}

	const header = sheet[headerIndex].map((cell) => String(cell ?? '').trim());
	const indexNis = header.findIndex((h) => norm(h) === 'nis');
	const indexNisn = header.findIndex((h) => norm(h) === 'nisn');
	const indexNama = header.findIndex((h) => norm(h) === 'nama');

	// Kolom mapel: cocokkan nama header dengan nama mapel kelas.
	const kolomMapel: Array<{ kolom: number; mapelId: number; nama: string }> = [];
	header.forEach((judul, index) => {
		if (index === indexNis || index === indexNisn || index === indexNama) return;
		const cocok = mapel.find((m) => norm(m.nama) === norm(judul));
		if (cocok) kolomMapel.push({ kolom: index, mapelId: cocok.id, nama: cocok.nama });
	});
	const kolomTakDikenali = header.filter(
		(_, index) =>
			index !== indexNis &&
			index !== indexNisn &&
			index !== indexNama &&
			!kolomMapel.some((k) => k.kolom === index)
	);
	for (const judul of kolomTakDikenali) {
		if (judul) {
			pesanUmum.push(
				allowedMapelIds
					? `Kolom "${judul}" bukan mata pelajaran yang Anda ampu di kelas ini.`
					: `Kolom "${judul}" tidak dikenal sebagai mata pelajaran kelas ini.`
			);
		}
	}
	if (!kolomMapel.length && mapel.length) {
		pesanUmum.push('Tidak ada kolom mata pelajaran yang cocok dengan kelas ini.');
	}

	const muridByNis = new Map<string, { id: number; nama: string }>();
	const muridByNisn = new Map<string, { id: number; nama: string }>();
	const muridByNama = new Map<string, { id: number; nama: string }>();
	for (const m of murid) {
		const nisKey = norm(m.nis);
		if (nisKey) muridByNis.set(nisKey, { id: m.id, nama: m.nama });
		const nisnKey = norm(m.nisn);
		if (nisnKey) muridByNisn.set(nisnKey, { id: m.id, nama: m.nama });
		const namaKey = norm(m.nama);
		if (namaKey) muridByNama.set(namaKey, { id: m.id, nama: m.nama });
	}

	const barisHasil: BarisImpor[] = [];
	for (let i = headerIndex + 1; i < sheet.length; i += 1) {
		const row = sheet[i];
		if (!row || row.every((cell) => String(cell ?? '').trim() === '')) continue;

		const nis = String(row[indexNis] ?? '').trim();
		const nisn = indexNisn >= 0 ? String(row[indexNisn] ?? '').trim() : '';
		const nama = indexNama >= 0 ? String(row[indexNama] ?? '').trim() : '';
		const masalah: string[] = [];

		if (!nis && !nisn && !nama) continue;

		let ditemukan = nis ? muridByNis.get(norm(nis)) : undefined;
		if (!ditemukan && nisn) ditemukan = muridByNisn.get(norm(nisn));
		if (!ditemukan && nama) ditemukan = muridByNama.get(norm(nama));
		if (!ditemukan) {
			masalah.push('Murid tidak ditemukan di kelas ini (periksa NIS/NISN).');
		}

		const nilai = new Map<number, number | boolean>();
		for (const kolom of kolomMapel) {
			const mentah = row[kolom.kolom];
			const parsed = jenis === 'sumatif' ? parseNilai(mentah) : parseTuntas(mentah);
			if (parsed == null) continue;
			if (typeof parsed === 'number' && Number.isNaN(parsed)) {
				masalah.push(
					jenis === 'sumatif'
						? `Nilai "${kolom.nama}" bukan angka.`
						: `Nilai "${kolom.nama}" harus Y/N.`
				);
				continue;
			}
			if (typeof parsed === 'number' && (parsed < 0 || parsed > 100)) {
				masalah.push(`Nilai "${kolom.nama}" di luar rentang 0-100.`);
				continue;
			}
			if (typeof parsed === 'boolean' && parsed === false) {
				// Column 'T' / 'FALSE' tetap disimpan sebagai belum tuntas.
			}
			nilai.set(kolom.mapelId, parsed);
		}

		barisHasil.push({
			baris: i + 1,
			muridId: ditemukan?.id ?? null,
			muridNama: (ditemukan?.nama ?? nama) || null,
			nis,
			nisn,
			nilai,
			masalah
		});
	}

	const totalNilai = barisHasil.reduce((total, baris) => total + baris.nilai.size, 0);
	const barisValid = barisHasil.filter((baris) => !baris.masalah.length).length;

	const ringkasanMapel = kolomMapel.map((kolom) => {
		let terisi = 0;
		let jumlah = 0;
		for (const baris of barisHasil) {
			const nilai = baris.nilai.get(kolom.mapelId);
			if (typeof nilai === 'number') {
				terisi += 1;
				jumlah += nilai;
			}
		}
		return {
			mapel: kolom.nama,
			terisi,
			rata: terisi > 0 ? Math.round((jumlah / terisi) * 100) / 100 : null
		};
	});

	return {
		ok: pesanUmum.length === 0 && barisValid > 0,
		jenis,
		kelasId,
		kelasNama: kelas.nama,
		mapel: mapel.map((m) => ({ id: m.id, nama: m.nama })),
		baris: barisHasil,
		totalNilai,
		barisValid,
		barisBermasalah: barisHasil.length - barisValid,
		pesanUmum,
		ringkasanMapel
	};
}

/**
 * Simpan hasil import ke tabel nilai.
 * Hanya baris tanpa masalah yang disimpan; sisanya dilewati.
 */
export async function simpanImporNilai(
	sekolahId: number,
	kelasId: number,
	jenis: JenisImpor,
	hasil: HasilImpor,
	aktor: { userId?: number | null; nama?: string | null },
	allowedMapelIds: Set<number> | null = null
): Promise<{ tersimpan: number; dilewati: number }> {
	const kelas = await ambilKelas(sekolahId, kelasId);
	if (!kelas) {
		return { tersimpan: 0, dilewati: hasil.totalNilai };
	}
	const now = new Date().toISOString();
	let tersimpan = 0;
	let dilewati = 0;
	const kunciMapel = hasil.mapel.length
		? await loadKunciNilai(hasil.mapel.map((m) => m.id))
		: new Map();

	const tujuanPerMapel = new Map<number, number[]>();
	if (jenis === 'formatif') {
		const tujuan = await db.query.tableTujuanPembelajaran.findMany({
			columns: { id: true, mataPelajaranId: true },
			where: inArray(
				tableTujuanPembelajaran.mataPelajaranId,
				hasil.mapel.map((m) => m.id)
			)
		});
		for (const t of tujuan) {
			const list = tujuanPerMapel.get(t.mataPelajaranId) ?? [];
			list.push(t.id);
			tujuanPerMapel.set(t.mataPelajaranId, list);
		}
	}

	for (const baris of hasil.baris) {
		if (baris.masalah.length || !baris.muridId) {
			dilewati += baris.nilai.size;
			continue;
		}

		if (jenis === 'sumatif') {
			for (const [mapelId, nilai] of baris.nilai) {
				if (typeof nilai !== 'number') continue;
				if (allowedMapelIds && !allowedMapelIds.has(mapelId)) {
					dilewati += 1;
					continue;
				}
				if (kunciMapel.has(mapelId)) {
					dilewati += 1;
					continue;
				}
				const sebelumnya = await db.query.tableAsesmenSumatif.findFirst({
					columns: { id: true, nilaiAkhir: true },
					where: and(
						eq(tableAsesmenSumatif.muridId, baris.muridId),
						eq(tableAsesmenSumatif.mataPelajaranId, mapelId)
					)
				});
				await db
					.insert(tableAsesmenSumatif)
					.values({
						muridId: baris.muridId,
						mataPelajaranId: mapelId,
						naLingkup: null,
						sts: null,
						sas: null,
						nilaiAkhirAsli: nilai,
						nilaiRevisi: null,
						nilaiAkhir: nilai,
						nilaiAkhirRts: null,
						updatedAt: now
					})
					.onConflictDoUpdate({
						target: [tableAsesmenSumatif.muridId, tableAsesmenSumatif.mataPelajaranId],
						set: {
							naLingkup: null,
							sts: null,
							sas: null,
							nilaiAkhirAsli: nilai,
							nilaiRevisi: null,
							nilaiAkhir: nilai,
							nilaiAkhirRts: null,
							updatedAt: now
						}
					});
				tersimpan += 1;
				if (sebelumnya && sebelumnya.nilaiAkhir !== nilai) {
					await catatAudit({
						sekolahId,
						userId: aktor.userId ?? null,
						aktor: aktor.nama ?? null,
						aksi: 'import_nilai',
						entitas: 'asesmen_sumatif',
						entitasId: mapelId,
						ringkasan: `Nilai akhir ${hasil.kelasNama} - ${
							hasil.mapel.find((m) => m.id === mapelId)?.nama ?? 'mapel'
						} (${baris.muridNama || baris.nis})`,
						detail: {
							muridId: baris.muridId,
							nilaiLama: sebelumnya?.nilaiAkhir ?? null,
							nilaiBaru: nilai,
							sumber: 'excel'
						}
					});
				}
			}
		} else {
			for (const [mapelId, nilai] of baris.nilai) {
				if (typeof nilai !== 'boolean') continue;
				if (allowedMapelIds && !allowedMapelIds.has(mapelId)) {
					dilewati += 1;
					continue;
				}
				if (kunciMapel.has(mapelId)) {
					dilewati += 1;
					continue;
				}
				const tujuanIds = tujuanPerMapel.get(mapelId) ?? [];
				for (const tujuanId of tujuanIds) {
					await db
						.insert(tableAsesmenFormatif)
						.values({
							muridId: baris.muridId,
							mataPelajaranId: mapelId,
							tujuanPembelajaranId: tujuanId,
							tuntas: nilai,
							updatedAt: now
						})
						.onConflictDoUpdate({
							target: [tableAsesmenFormatif.muridId, tableAsesmenFormatif.tujuanPembelajaranId],
							set: { tuntas: nilai, updatedAt: now }
						});
					tersimpan += 1;
				}
			}
		}
	}

	if (jenis === 'sumatif' && tersimpan > 0) {
		await markRekapKelasStale(kelasId, kelas.semesterId);
	}

	await catatAudit({
		sekolahId,
		userId: aktor.userId ?? null,
		aktor: aktor.nama ?? null,
		aksi: 'import_nilai',
		entitas: jenis,
		entitasId: kelasId,
		ringkasan: `Impor ${jenis === 'sumatif' ? 'nilai sumatif' : 'nilai formatif'} ${hasil.kelasNama}: ${tersimpan} nilai tersimpan, ${dilewati} dilewati`,
		detail: { tersimpan, dilewati, totalNilai: hasil.totalNilai }
	});

	return { tersimpan, dilewati };
}
