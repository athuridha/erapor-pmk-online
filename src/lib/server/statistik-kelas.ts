import { and, eq, inArray } from 'drizzle-orm';

import db from '$lib/server/db';
import { loadRekapKelasAgregat, refreshRekapKelas } from '$lib/server/rekap-nilai';
import { queryInChunks } from '$lib/server/db/chunk';
import { ensureJurusanSchema } from '$lib/server/db/ensure-jurusan';
import { muridAktifDiKelas } from '$lib/server/route-utils';
import {
	tableAuthUser,
	tableAuthUserMataPelajaran,
	tableJurusan,
	tableKelas,
	tableMataPelajaran,
	tableMurid,
	tablePegawai
} from '$lib/server/db/schema';
import { normalizeKodeJurusan, parseKelasKelompok } from '$lib/tingkat';

/**
 * Ringkasan seluruh kelas untuk monitoring admin.
 *
 * Satu sumber data dipakai oleh halaman "Semua Kelas" (/semua-kelas) dan kartu
 * ringkasan di dashboard, supaya angka yang tampil di dua tempat selalu sama.
 */

export interface RingkasanKelasRow {
	id: number;
	nama: string;
	fase: string | null;
	jurusanId: number | null;
	jurusanKode: string | null;
	jurusanNama: string | null;
	waliKelas: string | null;
	waliKelasNip: string | null;
	jumlahMurid: number;
	jumlahLakiLaki: number;
	jumlahPerempuan: number;
	jumlahMapel: number;
	jumlahGuru: number;
	guru: string[];
	nilaiTerisi: number;
	nilaiDiharapkan: number;
	persenNilai: number;
	rataNilai: number | null;
	sakit: number;
	izin: number;
	alfa: number;
	muridDenganPresensi: number;
	perluPerhatian: boolean;
}

export interface RingkasanKelasTotal {
	totalKelas: number;
	totalMurid: number;
	totalLakiLaki: number;
	totalPerempuan: number;
	totalGuru: number;
	persenNilai: number;
	kelasPerluPerhatian: number;
}

export function hitungPersen(completed: number, total: number) {
	return total > 0 ? Math.min(100, Math.round((completed / total) * 100)) : 0;
}

function namaNatural(a: string, b: string) {
	return a.localeCompare(b, 'id', { numeric: true, sensitivity: 'base' });
}

/**
 * Hitung ringkasan per kelas untuk satu semester.
 * `semesterId` kosong/null berarti semua kelas di sekolah.
 */
export async function getRingkasanKelas(
	sekolahId: number,
	semesterId: number | null
): Promise<{ daftarKelas: RingkasanKelasRow[]; ringkasan: RingkasanKelasTotal }> {
	await ensureJurusanSchema();

	const kelasWhere = semesterId
		? and(eq(tableKelas.sekolahId, sekolahId), eq(tableKelas.semesterId, semesterId))
		: eq(tableKelas.sekolahId, sekolahId);

	const [kelasRows, jurusanRows] = await Promise.all([
		db.query.tableKelas.findMany({
			where: kelasWhere,
			columns: { id: true, nama: true, fase: true, jurusanId: true, waliKelasId: true }
		}),
		db.query.tableJurusan.findMany({
			where: eq(tableJurusan.sekolahId, sekolahId),
			columns: { id: true, kode: true, nama: true }
		})
	]);
	const jurusanById = new Map(jurusanRows.map((item) => [item.id, item]));
	const jurusanByKode = new Map(jurusanRows.map((item) => [normalizeKodeJurusan(item.kode), item]));

	const ringkasan: RingkasanKelasTotal = {
		totalKelas: 0,
		totalMurid: 0,
		totalLakiLaki: 0,
		totalPerempuan: 0,
		totalGuru: 0,
		persenNilai: 0,
		kelasPerluPerhatian: 0
	};

	if (kelasRows.length === 0) {
		return { daftarKelas: [], ringkasan };
	}

	const kelasIds = kelasRows.map((kelas) => kelas.id);

	// Tidak perlu membaca mapel hanya untuk mengambil id-nya: JOIN guru di bawah
	// memakai `kelasId` langsung, jadi 460 baris mapel tidak ikut tersapu tiap load.

	// Rekap tersimpan per kelas: satu baris per kelas berisi agregat nilai &
	// kehadiran. Sebelumnya di sini seluruh `asesmen_sumatif` semua murid
	// sekolah ditarik lalu dijumlah per kelas — ribuan baris per page load.
	let rekapKelasRows = semesterId
		? await loadRekapKelasAgregat(sekolahId, semesterId)
		: await loadRekapKelasAgregat(sekolahId, null);
	let rekapKelasByKelas = new Map(rekapKelasRows.map((row) => [row.kelasId, row]));

	if (semesterId != null) {
		const missingRekapIds = kelasIds.filter((id) => !rekapKelasByKelas.has(id));
		if (missingRekapIds.length > 0) {
			const muridDiMissing = await queryInChunks(missingRekapIds, (ids) =>
				db
					.select({ kelasId: tableMurid.kelasId })
					.from(tableMurid)
					.where(
						and(
							eq(tableMurid.sekolahId, sekolahId),
							eq(tableMurid.semesterId, semesterId),
							inArray(tableMurid.kelasId, ids),
							muridAktifDiKelas()
						)
					)
					.groupBy(tableMurid.kelasId)
			);
			const kelasToRefresh = muridDiMissing.map((row) => row.kelasId);
			if (kelasToRefresh.length > 0) {
				for (const kelasId of kelasToRefresh) {
					await refreshRekapKelas({ sekolahId, kelasId, semesterId });
				}
				rekapKelasRows = await loadRekapKelasAgregat(sekolahId, semesterId);
				rekapKelasByKelas = new Map(rekapKelasRows.map((row) => [row.kelasId, row]));
			}
		}
	}

	// Nama guru per kelas lewat satu JOIN, bukan tiga pembacaan terpisah
	// (mapel 460 baris + auth_user 33 + pegawai 33 hanya untuk melabeli guru).
	const guruRows = await queryInChunks(kelasIds, (ids) =>
		db
			.select({
				kelasId: tableMataPelajaran.kelasId,
				pegawaiNama: tablePegawai.nama,
				namaLengkap: tableAuthUser.namaLengkap,
				username: tableAuthUser.username
			})
			.from(tableAuthUserMataPelajaran)
			.innerJoin(
				tableMataPelajaran,
				eq(tableAuthUserMataPelajaran.mataPelajaranId, tableMataPelajaran.id)
			)
			.innerJoin(tableAuthUser, eq(tableAuthUserMataPelajaran.authUserId, tableAuthUser.id))
			.leftJoin(tablePegawai, eq(tableAuthUser.pegawaiId, tablePegawai.id))
			.where(inArray(tableMataPelajaran.kelasId, ids))
	);

	const guruPerKelas = new Map<number, Set<string>>();
	for (const row of guruRows) {
		const nama = row.pegawaiNama || row.namaLengkap || row.username;
		if (!nama) continue;
		const set = guruPerKelas.get(row.kelasId) ?? new Set<string>();
		set.add(nama);
		guruPerKelas.set(row.kelasId, set);
	}

	// Nama wali kelas: satu query untuk seluruh kelas (bukan per kelas).
	const waliIds = [
		...new Set(kelasRows.map((kelas) => kelas.waliKelasId).filter((id): id is number => id != null))
	];
	const waliRows = waliIds.length
		? await db.query.tablePegawai.findMany({
				where: inArray(tablePegawai.id, waliIds),
				columns: { id: true, nama: true, nip: true }
			})
		: [];
	const pegawaiMap = new Map(waliRows.map((pegawai) => [pegawai.id, pegawai]));

	// Agregat nilai & kehadiran per kelas diambil dari `rekap_kelas`
	// (hasil tersimpan), sisanya dihitung dari peta kecil di atas.
	const nilaiPerKelas = new Map<
		number,
		{ terisi: number; jumlahNilai: number; adaNilai: number }
	>();
	const kehadiranPerKelas = new Map<
		number,
		{ sakit: number; izin: number; alfa: number; murid: number }
	>();
	for (const [kelasId, rekap] of rekapKelasByKelas) {
		nilaiPerKelas.set(kelasId, {
			terisi: rekap.nilaiTerisi,
			jumlahNilai: rekap.jumlahNilai,
			adaNilai: rekap.adaNilai
		});
		kehadiranPerKelas.set(kelasId, {
			sakit: rekap.sakit,
			izin: rekap.izin,
			alfa: rekap.alfa,
			murid: rekap.muridDenganPresensi
		});
	}

	const daftarKelas = kelasRows
		.map((kelas) => {
			const rekap = rekapKelasByKelas.get(kelas.id);
			const murid = {
				total: rekap?.jumlahMurid ?? 0,
				lakiLaki: rekap?.jumlahLakiLaki ?? 0,
				perempuan: rekap?.jumlahPerempuan ?? 0
			};
			const jumlahMapel = rekap?.jumlahMapel ?? 0;
			const guru = [...(guruPerKelas.get(kelas.id) ?? new Set<string>())].sort(namaNatural);
			const nilai = nilaiPerKelas.get(kelas.id) ?? { terisi: 0, jumlahNilai: 0, adaNilai: 0 };
			const kehadiran = kehadiranPerKelas.get(kelas.id) ?? {
				sakit: 0,
				izin: 0,
				alfa: 0,
				murid: 0
			};

			const expected = rekap?.nilaiDiharapkan || murid.total * jumlahMapel;
			const persenNilai = hitungPersen(nilai.terisi, expected);
			const rataNilai = nilai.adaNilai > 0 ? nilai.jumlahNilai / nilai.adaNilai : null;

			const waliRow = kelas.waliKelasId ? pegawaiMap.get(kelas.waliKelasId) : undefined;
			const fallbackKode = parseKelasKelompok(kelas.nama).jurusan;
			const jurusanRow =
				(kelas.jurusanId != null ? jurusanById.get(kelas.jurusanId) : undefined) ??
				(fallbackKode ? jurusanByKode.get(normalizeKodeJurusan(fallbackKode)) : undefined);
			return {
				id: kelas.id,
				nama: kelas.nama,
				fase: kelas.fase,
				jurusanId: jurusanRow?.id ?? kelas.jurusanId ?? null,
				jurusanKode: jurusanRow?.kode ?? fallbackKode ?? null,
				jurusanNama: jurusanRow?.nama ?? null,
				waliKelas: waliRow?.nama ?? null,
				waliKelasNip: waliRow?.nip || null,
				jumlahMurid: murid.total,
				jumlahLakiLaki: murid.lakiLaki,
				jumlahPerempuan: murid.perempuan,
				jumlahMapel,
				jumlahGuru: guru.length,
				guru,
				nilaiTerisi: nilai.terisi,
				nilaiDiharapkan: expected,
				persenNilai,
				rataNilai: rataNilai == null ? null : Math.round(rataNilai * 10) / 10,
				sakit: kehadiran.sakit,
				izin: kehadiran.izin,
				alfa: kehadiran.alfa,
				muridDenganPresensi: kehadiran.murid,
				perluPerhatian: murid.total > 0 && persenNilai < 50
			} satisfies RingkasanKelasRow;
		})
		.sort((a, b) => namaNatural(a.nama, b.nama));

	const totalNilaiTerisi = daftarKelas.reduce((sum, kelas) => sum + kelas.nilaiTerisi, 0);
	const totalNilaiDiharapkan = daftarKelas.reduce((sum, kelas) => sum + kelas.nilaiDiharapkan, 0);
	const semuaGuru = new Set(daftarKelas.flatMap((kelas) => kelas.guru));

	ringkasan.totalKelas = daftarKelas.length;
	ringkasan.totalMurid = daftarKelas.reduce((sum, kelas) => sum + kelas.jumlahMurid, 0);
	ringkasan.totalLakiLaki = daftarKelas.reduce((sum, kelas) => sum + kelas.jumlahLakiLaki, 0);
	ringkasan.totalPerempuan = daftarKelas.reduce((sum, kelas) => sum + kelas.jumlahPerempuan, 0);
	ringkasan.totalGuru = semuaGuru.size;
	ringkasan.persenNilai = hitungPersen(totalNilaiTerisi, totalNilaiDiharapkan);
	ringkasan.kelasPerluPerhatian = daftarKelas.filter((kelas) => kelas.perluPerhatian).length;

	return { daftarKelas, ringkasan };
}
