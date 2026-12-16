import db from '$lib/server/db';
import { ensureRekapSchema } from '$lib/server/db/ensure-rekap';
import { chunk, insertInChunks, queryInChunks } from '$lib/server/db/chunk';
import {
	tableAsesmenSumatif,
	tableAuthUserMataPelajaran,
	tableKehadiranMurid,
	tableKetidakhadiranHarian,
	tableKetidakhadiranRapor,
	tableMataPelajaran,
	tableMurid,
	tableRekapKelas,
	tableRekapMurid
} from '$lib/server/db/schema';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { muridAktifDiKelas } from '$lib/server/route-utils';
import { loadKonfigurasiNilai, nilaiSumatifEfektif } from '$lib/server/nilai-sumatif';
import { isKeluargaAgama, isKeluargaPks, namaVarianUntukMurid } from '$lib/server/mapel-picker';
import { agamaParentName, pksParentName } from '$lib/statics';

/**
 * Rekap nilai & kehadiran tersimpan.
 *
 * Halaman rekap, legger, dan cetak rapor membaca `rekap_murid` (satu baris per
 * murid per semester) alih-alih menyapu `asesmen_sumatif` setiap kali dibuka.
 * Baris dihitung ulang saat nilai/absensi berubah atau saat terbaca `stale`.
 */

export type RekapMuridRow = {
	muridId: number;
	kelasId: number;
	semesterId: number;
	mapelDinilai: number;
	mapelRelevan: number;
	nilaiRataRata: number | null;
	peringkat: number;
	sakit: number;
	izin: number;
	alfa: number;
	hadir: number;
	punyaPresensi: boolean;
};

type MapelRingkas = { id: number; nama: string; kategori: string };

function norm(value: string | null | undefined) {
	return (value ?? '').trim().toLowerCase();
}

function round2(value: number) {
	return Math.round(value * 100) / 100;
}

/** Id mapel warga keluarga (agama/PKS) yang berlaku untuk agama murid tertentu. */
function idKeluarga(rows: MapelRingkas[], baseName: string, agama: string | null): number | null {
	if (rows.length === 0) return null;
	const target = norm(namaVarianUntukMurid(baseName, agama));
	return (
		rows.find((row) => norm(row.nama) === target)?.id ??
		rows.find((row) => norm(row.nama) === norm(baseName))?.id ??
		rows[0]?.id ??
		null
	);
}

/** Mapel yang benar-benar relevan untuk satu murid (varian agama mengikuti agamanya). */
function mapelRelevan(mapel: MapelRingkas[], agama: string | null): MapelRingkas[] {
	const intra = mapel.filter((row) => row.kategori !== 'kokurikuler');
	const agamaRows = intra.filter((row) => isKeluargaAgama(row.nama));
	const pksRows = intra.filter((row) => isKeluargaPks(row.nama));
	const biasa = intra.filter((row) => !isKeluargaAgama(row.nama) && !isKeluargaPks(row.nama));

	const agamaId = idKeluarga(agamaRows, agamaParentName, agama);
	const pksId = idKeluarga(pksRows, pksParentName, agama);
	const hasil = [...biasa];
	const agamaRow = agamaRows.find((row) => row.id === agamaId);
	if (agamaRow) hasil.push(agamaRow);
	const pksRow = pksRows.find((row) => row.id === pksId);
	if (pksRow) hasil.push(pksRow);
	return hasil;
}

/**
 * Hitung ulang rekap satu kelas + semester lalu simpan.
 *
 * Jumlah query tidak bergantung pada jumlah murid: satu query sumatif per
 * potongan id, satu query kehadiran per potongan, sisanya di memori.
 */
export async function refreshRekapKelas(params: {
	sekolahId: number;
	kelasId: number;
	semesterId: number;
}): Promise<void> {
	const { sekolahId, kelasId, semesterId } = params;
	await ensureRekapSchema();

	const [muridRows, mapelRows, konfigurasi] = await Promise.all([
		db.query.tableMurid.findMany({
			columns: { id: true, nama: true, agama: true, jenisKelamin: true },
			where: and(
				eq(tableMurid.sekolahId, sekolahId),
				eq(tableMurid.kelasId, kelasId),
				muridAktifDiKelas()
			),
			orderBy: asc(tableMurid.nama)
		}),
		db.query.tableMataPelajaran.findMany({
			columns: {
				id: true,
				nama: true,
				kategori: true,
				pengaturanSts: true,
				bobotSumatifMerdeka: true,
				bobotFormatif: true,
				bobotSumatif: true,
				bobotAs: true
			},
			where: eq(tableMataPelajaran.kelasId, kelasId)
		}),
		loadKonfigurasiNilai(sekolahId)
	]);

	const muridIds = muridRows.map((row) => row.id);
	const mapelIds = mapelRows.map((row) => row.id);
	const mapelById = new Map(mapelRows.map((row) => [row.id, row]));

	if (muridIds.length === 0) {
		await db
			.delete(tableRekapMurid)
			.where(and(eq(tableRekapMurid.kelasId, kelasId), eq(tableRekapMurid.semesterId, semesterId)));
		await db
			.delete(tableRekapKelas)
			.where(and(eq(tableRekapKelas.kelasId, kelasId), eq(tableRekapKelas.semesterId, semesterId)));
		return;
	}

	// Nilai sumatif satu kelas: dipotong per 90 murid, lalu disaring per mapel di memori.
	const sumatifRows = await queryInChunks(muridIds, (ids) =>
		db
			.select({
				muridId: tableAsesmenSumatif.muridId,
				mataPelajaranId: tableAsesmenSumatif.mataPelajaranId,
				naLingkup: tableAsesmenSumatif.naLingkup,
				nilaiUts: tableAsesmenSumatif.nilaiUts,
				sts: tableAsesmenSumatif.sts,
				sas: tableAsesmenSumatif.sas,
				nilaiAkhir: tableAsesmenSumatif.nilaiAkhir,
				nilaiRevisi: tableAsesmenSumatif.nilaiRevisi
			})
			.from(tableAsesmenSumatif)
			.where(inArray(tableAsesmenSumatif.muridId, ids))
	);

	const nilaiMap = new Map<string, number | null>();
	for (const row of sumatifRows) {
		if (!mapelById.has(row.mataPelajaranId)) continue;
		nilaiMap.set(
			`${row.muridId}|${row.mataPelajaranId}`,
			nilaiSumatifEfektif(row, mapelById.get(row.mataPelajaranId), konfigurasi).nilaiAkhir
		);
	}

	// Kehadiran: isian manual menang, lalu agregat harian, lalu tabel lama.
	const [overrideRows, legacyRows, harianRows] = await Promise.all([
		queryInChunks(muridIds, (ids) =>
			db
				.select({
					muridId: tableKetidakhadiranRapor.muridId,
					sakit: tableKetidakhadiranRapor.sakit,
					izin: tableKetidakhadiranRapor.izin,
					alfa: tableKetidakhadiranRapor.alfa
				})
				.from(tableKetidakhadiranRapor)
				.where(
					and(
						inArray(tableKetidakhadiranRapor.muridId, ids),
						eq(tableKetidakhadiranRapor.semesterId, semesterId)
					)
				)
		),
		queryInChunks(muridIds, (ids) =>
			db
				.select({
					muridId: tableKehadiranMurid.muridId,
					sakit: tableKehadiranMurid.sakit,
					izin: tableKehadiranMurid.izin,
					alfa: tableKehadiranMurid.alfa
				})
				.from(tableKehadiranMurid)
				.where(inArray(tableKehadiranMurid.muridId, ids))
		),
		queryInChunks(muridIds, (ids) =>
			db
				.select({
					muridId: tableKetidakhadiranHarian.muridId,
					tanggal: tableKetidakhadiranHarian.tanggal,
					keterangan: tableKetidakhadiranHarian.keterangan
				})
				.from(tableKetidakhadiranHarian)
				.where(inArray(tableKetidakhadiranHarian.muridId, ids))
		)
	]);

	// Satu tanggal = satu hitungan; beberapa mapel di hari yang sama tidak digandakan.
	const harianPerHari = new Map<string, string | null>();
	for (const row of harianRows) {
		const key = `${row.muridId}|${row.tanggal}`;
		if (!harianPerHari.has(key) || (harianPerHari.get(key) === null && row.keterangan !== null)) {
			harianPerHari.set(key, row.keterangan);
		}
	}
	const harianTotals = new Map<
		number,
		{ sakit: number; izin: number; alfa: number; ada: boolean }
	>();
	for (const [key, ket] of harianPerHari) {
		const muridId = Number(key.split('|')[0]);
		const agg = harianTotals.get(muridId) ?? { sakit: 0, izin: 0, alfa: 0, ada: false };
		agg.ada = true;
		if (ket === 'sakit') agg.sakit += 1;
		else if (ket === 'izin') agg.izin += 1;
		else if (ket === 'alfa') agg.alfa += 1;
		harianTotals.set(muridId, agg);
	}

	const overrideMap = new Map(overrideRows.map((row) => [row.muridId, row]));
	const legacyMap = new Map(legacyRows.map((row) => [row.muridId, row]));

	const hasil = muridRows.map((murid) => {
		const relevan = mapelRelevan(mapelRows, murid.agama);
		let total = 0;
		let dinilai = 0;
		for (const mapel of relevan) {
			const nilai = nilaiMap.get(`${murid.id}|${mapel.id}`) ?? null;
			if (nilai != null) {
				total += nilai;
				dinilai += 1;
			}
		}
		const rataRata = dinilai > 0 ? round2(total / relevan.length) : null;

		const override = overrideMap.get(murid.id);
		const punyaOverride =
			override != null &&
			(override.sakit !== null || override.izin !== null || override.alfa !== null);
		const harian = harianTotals.get(murid.id);
		const legacy = legacyMap.get(murid.id);

		return {
			muridId: murid.id,
			jenisKelamin: murid.jenisKelamin,
			mapelDinilai: dinilai,
			mapelRelevan: relevan.length,
			nilaiRataRata: rataRata,
			sakit: override?.sakit ?? (harian?.ada ? harian.sakit : (legacy?.sakit ?? 0)),
			izin: override?.izin ?? (harian?.ada ? harian.izin : (legacy?.izin ?? 0)),
			alfa: override?.alfa ?? (harian?.ada ? harian.alfa : (legacy?.alfa ?? 0)),
			punyaPresensi: punyaOverride || (harian?.ada ?? false) || legacy != null
		};
	});

	// Peringkat: rata-rata turun; nilai sama berbagi peringkat.
	const berperingkat = [...hasil].sort((a, b) => {
		if (a.nilaiRataRata == null && b.nilaiRataRata == null) return 0;
		if (a.nilaiRataRata == null) return 1;
		if (b.nilaiRataRata == null) return -1;
		return b.nilaiRataRata - a.nilaiRataRata;
	});
	const peringkatById = new Map<number, number>();
	let lastScore: number | null = null;
	let lastRank = 0;
	berperingkat.forEach((row, index) => {
		const score = row.nilaiRataRata;
		let peringkat = index + 1;
		if (score != null) {
			if (lastScore != null && Math.abs(lastScore - score) <= 0.0001) {
				peringkat = lastRank;
			} else {
				lastScore = score;
				lastRank = peringkat;
			}
		} else {
			lastScore = null;
			lastRank = peringkat;
		}
		peringkatById.set(row.muridId, peringkat);
	});

	const nowIso = new Date().toISOString();
	const barisRekap = hasil.map((row) => ({
		sekolahId,
		muridId: row.muridId,
		kelasId,
		semesterId,
		mapelDinilai: row.mapelDinilai,
		mapelRelevan: row.mapelRelevan,
		nilaiRataRata: row.nilaiRataRata,
		peringkat: peringkatById.get(row.muridId) ?? 0,
		sakit: row.sakit,
		izin: row.izin,
		alfa: row.alfa,
		hadir: 0,
		punyaPresensi: row.punyaPresensi,
		totalHariBelajar: 0,
		stale: false,
		dihitungPada: nowIso,
		updatedAt: nowIso
	}));

	await insertInChunks(barisRekap, 17, (part) =>
		db
			.insert(tableRekapMurid)
			.values(part)
			.onConflictDoUpdate({
				target: [tableRekapMurid.muridId, tableRekapMurid.semesterId],
				set: {
					kelasId: sql`excluded.kelas_id`,
					mapelDinilai: sql`excluded.mapel_dinilai`,
					mapelRelevan: sql`excluded.mapel_relevan`,
					nilaiRataRata: sql`excluded.nilai_rata_rata`,
					peringkat: sql`excluded.peringkat`,
					sakit: sql`excluded.sakit`,
					izin: sql`excluded.izin`,
					alfa: sql`excluded.alfa`,
					hadir: sql`excluded.hadir`,
					punyaPresensi: sql`excluded.punya_presensi`,
					stale: sql`excluded.stale`,
					dihitungPada: sql`excluded.dihitung_pada`,
					updatedAt: sql`excluded.updated_at`
				}
			})
	);

	// Agregat kelas dihitung dari hasil yang sama (tanpa query tambahan).
	const jumlahMurid = hasil.length;
	const jumlahLakiLaki = hasil.filter((row) => row.jenisKelamin === 'L').length;
	const nilaiTerisi = hasil.reduce((total, row) => total + row.mapelDinilai, 0);
	const nilaiDiharapkan = hasil.reduce((total, row) => total + row.mapelRelevan, 0);
	const jumlahNilai = hasil.reduce((total, row) => total + (row.nilaiRataRata ?? 0), 0);
	const adaNilai = hasil.filter((row) => row.nilaiRataRata != null).length;

	const guruId = mapelIds.length
		? await queryInChunks(mapelIds, (ids) =>
				db
					.select({ authUserId: tableAuthUserMataPelajaran.authUserId })
					.from(tableAuthUserMataPelajaran)
					.where(inArray(tableAuthUserMataPelajaran.mataPelajaranId, ids))
			)
		: [];

	await db
		.insert(tableRekapKelas)
		.values({
			sekolahId,
			kelasId,
			semesterId,
			jumlahMurid,
			jumlahLakiLaki,
			jumlahPerempuan: jumlahMurid - jumlahLakiLaki,
			jumlahMapel: mapelRows.filter((row) => row.kategori === 'intrakurikuler').length,
			jumlahGuru: new Set(guruId.map((row) => row.authUserId)).size,
			nilaiTerisi,
			nilaiDiharapkan,
			jumlahNilai,
			adaNilai,
			sakit: hasil.reduce((total, row) => total + row.sakit, 0),
			izin: hasil.reduce((total, row) => total + row.izin, 0),
			alfa: hasil.reduce((total, row) => total + row.alfa, 0),
			muridDenganPresensi: hasil.filter((row) => row.punyaPresensi).length,
			stale: false,
			dihitungPada: nowIso,
			updatedAt: nowIso
		})
		.onConflictDoUpdate({
			target: [tableRekapKelas.kelasId, tableRekapKelas.semesterId],
			set: {
				jumlahMurid: sql`excluded.jumlah_murid`,
				jumlahLakiLaki: sql`excluded.jumlah_laki_laki`,
				jumlahPerempuan: sql`excluded.jumlah_perempuan`,
				jumlahMapel: sql`excluded.jumlah_mapel`,
				jumlahGuru: sql`excluded.jumlah_guru`,
				nilaiTerisi: sql`excluded.nilai_terisi`,
				nilaiDiharapkan: sql`excluded.nilai_diharapkan`,
				jumlahNilai: sql`excluded.jumlah_nilai`,
				adaNilai: sql`excluded.ada_nilai`,
				sakit: sql`excluded.sakit`,
				izin: sql`excluded.izin`,
				alfa: sql`excluded.alfa`,
				muridDenganPresensi: sql`excluded.murid_dengan_presensi`,
				stale: sql`excluded.stale`,
				dihitungPada: sql`excluded.dihitung_pada`,
				updatedAt: sql`excluded.updated_at`
			}
		});
}

/** Tandai rekap basi — murah, dipanggil langsung setelah nilai/absensi berubah. */
export async function markRekapKelasStale(kelasId: number, semesterId: number): Promise<void> {
	if (!kelasId || !semesterId) return;
	await ensureRekapSchema();
	await db
		.update(tableRekapMurid)
		.set({ stale: true })
		.where(and(eq(tableRekapMurid.kelasId, kelasId), eq(tableRekapMurid.semesterId, semesterId)));
	await db
		.update(tableRekapKelas)
		.set({ stale: true })
		.where(and(eq(tableRekapKelas.kelasId, kelasId), eq(tableRekapKelas.semesterId, semesterId)));
}

function toRow(row: typeof tableRekapMurid.$inferSelect): RekapMuridRow {
	return {
		muridId: row.muridId,
		kelasId: row.kelasId,
		semesterId: row.semesterId,
		mapelDinilai: row.mapelDinilai,
		mapelRelevan: row.mapelRelevan,
		nilaiRataRata: row.nilaiRataRata,
		peringkat: row.peringkat,
		sakit: row.sakit,
		izin: row.izin,
		alfa: row.alfa,
		hadir: row.hadir,
		punyaPresensi: row.punyaPresensi
	};
}

/**
 * Baca rekap satu kelas. Bila belum ada atau basi, hitung sekali lalu baca lagi.
 * Jalan normal: satu query yang mengembalikan tepat satu baris per murid.
 */
export async function loadRekapKelas(params: {
	sekolahId: number;
	kelasId: number;
	semesterId: number;
}): Promise<RekapMuridRow[]> {
	const { sekolahId, kelasId, semesterId } = params;
	await ensureRekapSchema();

	const baca = () =>
		db.query.tableRekapMurid.findMany({
			where: and(
				eq(tableRekapMurid.kelasId, kelasId),
				eq(tableRekapMurid.semesterId, semesterId),
				eq(tableRekapMurid.sekolahId, sekolahId)
			)
		});

	let rows = await baca();
	if (rows.length === 0 || rows.some((row) => row.stale)) {
		await refreshRekapKelas({ sekolahId, kelasId, semesterId });
		rows = await baca();
	}
	return rows.map(toRow);
}

/** Rekap kelas (agregat) untuk dashboard — satu baris per kelas. */
export async function loadRekapKelasAgregat(sekolahId: number, semesterId: number | null) {
	await ensureRekapSchema();
	const where = semesterId
		? and(eq(tableRekapKelas.sekolahId, sekolahId), eq(tableRekapKelas.semesterId, semesterId))
		: eq(tableRekapKelas.sekolahId, sekolahId);

	let rows = await db.query.tableRekapKelas.findMany({ where });

	// Baris basi harus dihitung ulang di sini juga. Tanpa ini, nilai yang
	// berubah lewat jalur yang tidak membaca `rekap_murid` (mis. halaman yang
	// hanya memakai agregat) membiarkan penanda `stale` menyala selamanya,
	// sehingga dashboard menampilkan angka lama.
	const stale = rows.filter((row) => row.stale);
	if (stale.length > 0) {
		for (const row of stale) {
			await refreshRekapKelas({
				sekolahId: row.sekolahId,
				kelasId: row.kelasId,
				semesterId: row.semesterId
			});
		}
		rows = await db.query.tableRekapKelas.findMany({ where });
	}

	return rows;
}

export { chunk, round2 };
