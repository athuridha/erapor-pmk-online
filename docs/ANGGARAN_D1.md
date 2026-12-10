# Anggaran Baca Cloudflare D1 — e-Rapor PMK

**Tanggal:** 4 Desember 2026
**Database:** `erapor-pmk-db` (57 MB) — akun Cloudflare `amarathuridhaa@gmail.com`
**Batas gratis:** 5.000.000 baris dibaca per hari per akun
**Target:** rata-rata < 50 baris per query, total harian < 500.000 baris

---

## 1. Diagnosis

Pemakaian 4 Desember 2026:

| Metrik          | Nilai      |
| --------------- | ---------- |
| Ukuran database | 57 MB      |
| Query baca      | 6.491      |
| Baris dibaca    | 5.401.308  |
| Baris ditulis   | 390        |
| Rata-rata/query | ±832 baris |

Batas terlampaui 5,4 juta vs jatah 5 juta. Setelah itu semua pembacaan D1
ditolak dengan `Your account has exceeded D1's free tier daily row read limit`
sampai reset 00:00 UTC (07:00 WIB). Data tidak hilang.

**Sebabnya bukan ukuran database dan bukan semata index yang hilang.** Tabel
asesmen dan absensi sudah punya index dasar. Penyebabnya adalah **pola baca**:
halaman yang menghitung ulang data besar setiap kali dibuka.

Cara D1 menagih: yang dihitung adalah **baris yang di-scan**, bukan baris yang
dikembalikan. Query yang mengembalikan 10 baris dari tabel 50.000 baris tanpa
index yang cocok tetap ditagih 50.000.

---

## 2. Pekerjaan yang sudah diterapkan

Urutan mengikuti dampak: baca mahal dulu, lalu pola query, lalu cache.

### Lapis 1 — Rekap tersimpan (dampak terbesar)

Tabel baru `rekap_murid` (1 baris per murid per semester) dan `rekap_kelas`
(1 baris per kelas per semester). Isinya hasil hitungan siap tampil: mapel
dinilai, rata-rata, peringkat, rekap sakit/izin/alfa, dan punya-presensi.

Pemakai yang dialihkan:

| Halaman / fungsi                                      | Sebelum                              | Sesudah                         |
| ----------------------------------------------------- | ------------------------------------ | ------------------------------- |
| `computeNilaiAkhirRekap` (`/cetak`, piagam)           | sapu seluruh `asesmen_sumatif` kelas | 1 query `rekap_murid`           |
| `getRingkasanKelas` (dashboard, `/master-data/kelas`) | tarik sumatif semua murid sekolah    | 1 query `rekap_kelas`           |
| Dashboard `/` progress akademik & absensi             | hitung ulang pasangan murid×mapel    | baca `rekap_murid`              |
| `/master-data/kelas/[id]`                             | sapu `asesmen_sumatif` kelas         | tetap (perlu rincian per mapel) |

Efek: satu kelas 36 siswa berubah dari puluhan ribu baris ter-scan menjadi
±36 baris per pembukaan halaman.

Berkas: `src/lib/server/rekap-nilai.ts`, `src/lib/server/db/ensure-rekap.ts`,
schema `tableRekapMurid` / `tableRekapKelas`.

### Lapis 2 — Precompute saat menulis

Rekap tidak dihitung ulang saat halaman dibuka, melainkan:

- ditandai `stale` saat nilai/absensi berubah (`markRekapKelasStale`), lalu
- dihitung ulang sekali saat halaman berikutnya membacanya (`loadRekapKelas`).

`recalcMapelSumatifScores` (dipanggil setiap guru menyimpan nilai) sekarang
memanggil `tandaiRekapBasiUntukMapel`. Penulisan tetap murah: hanya flag.

### Lapis 3 — Cache data master

`src/lib/server/cache.ts`: cache ber-TTL + tag.

| Data                                               | Status                   |
| -------------------------------------------------- | ------------------------ |
| `loadKonfigurasiNilai` (bobot & kriteria rapor)    | di-cache 60 detik        |
| `daftarSemester`                                   | di-cache 60 detik        |
| Konteks akademik (`resolveSekolahAcademicContext`) | sudah ada cache 10 detik |

Catatan deployment: cache ini di memori proses. Di Vercel function yang dingin
cache hilang — memang disengaja, fungsinya menyerap pembacaan berulang dalam
satu instance. Setiap perubahan data master wajib memanggil
`invalidateCache(tag)`.

### Lapis 4 — Pola query (N+1 dan index)

N+1 yang diperbaiki:

| Lokasi                          | Sebelum                          | Sesudah                                   |
| ------------------------------- | -------------------------------- | ----------------------------------------- |
| `handleSimpanMassal`            | 1 `INSERT` per murid             | 1 `INSERT` multi-baris per potongan       |
| `handleIsiSekaligus` (pulang)   | 1 insert per murid               | 1 insert multi-baris                      |
| `handleIsiSekaligus` (absensi)  | `findFirst` + `insert` per murid | 1 pembacaan himpunan + 1 insert batch     |
| `handleIsiSekaligus` (selected) | insert per murid                 | insert multi-baris                        |
| `recalcMapelSumatifScores`      | `UPDATE` per baris nilai         | `batchUpdateById` (CASE … WHERE id IN)    |
| `getFirstMapelForDay`           | 1 query per kode jadwal          | 1 query semua kode                        |
| `muatSumatifKelas` (legger)     | loop murid × mapel               | loop murid saja, mapel disaring di memori |

Helper baru: `src/lib/server/db/batch.ts` (`batchUpdateById`).

Index komposit baru (`src/lib/server/db/ensure-performa-index.ts`), mengikuti
pola filter nyata:

- `murid (kelas_id, status, belum_ada_kelas)` — daftar murid satu kelas
- `murid (sekolah_id, kelas_id)`
- `kelas (sekolah_id, semester_id)`
- `asesmen_sumatif (murid_id, mata_pelajaran_id)`
- `absensi (murid_id, mata_pelajaran_id, waktu)`
- `ketidakhadiran_harian (murid_id, tanggal)`
- `mata_pelajaran (kelas_id, kategori)`
- `asesmen_formatif (murid_id, mata_pelajaran_id)`
- `asesmen_ekstrakurikuler (murid_id, ekstrakurikuler_id)`
- `asesmen_kokurikuler (murid_id, kokurikuler_id)`
- `jadwal_pelajaran (kelas_id, hari)`
- `jurnal_mengajar (kelas_id, tanggal)`
- `auth_user_mata_pelajaran (mata_pelajaran_id, auth_user_id)`

### Lapis 5 — Frekuensi baca

Tidak ada polling atau auto-refresh berkala di klien; satu-satunya timer adalah
debounce pencarian 350 ms. Endpoint dashboard sekarang membaca tabel rekap,
bukan data mentah.

---

## 3. Audit (dijalankan setelah reset 07:00 WIB)

Alat siap pakai:

```sh
node scripts/audit-d1.mjs
node scripts/audit-d1.mjs --sql "SELECT ... FROM ..."   # EXPLAIN satu query
```

Yang dikeluarkan:

1. jumlah baris per tabel (urut terbesar dulu),
2. daftar index terpasang per tabel,
3. `EXPLAIN QUERY PLAN` untuk 8 query halaman berat, dengan penanda
   `SCAN` (menyapu tabel) vs `SEARCH ... USING INDEX`,
4. ringkasan berapa query masih menyapu tabel.

Skrip ini **hanya membaca**; `--sql` dijalankan sebagai `EXPLAIN`, bukan
eksekusi. Bila jatah masih habis, skrip berhenti dengan pesan jelas dan kode
keluar 2.

Catatan jujur: saat dokumen ini ditulis, audit penuh belum bisa dijalankan
karena jatah baca hari itu sudah habis (pembacaan ditolak). Yang sudah
diverifikasi hanya bahwa skrip berjalan dan mendeteksi kondisi blokir dengan
benar.

---

## 4. Urutan pengerjaan

1. ✅ Lapis 1 + 2 — rekap tersimpan dan precompute saat menulis.
2. ✅ Lapis 3 — cache data master.
3. ✅ Lapis 4 (N+1) — batch insert/update, hilangkan loop query per murid.
4. ⏳ Lapis 4 (index) — dijalankan otomatis saat start; verifikasi `SCAN` vs
   `SEARCH` menunggu audit besok.
5. ⏳ Ukur ulang 3 hari: bandingkan baris dibaca/hari dan rata-rata per query
   dengan angka dasar di Bagian 1.

---

## 5. Soal upgrade berbayar ($5)

Workers Paid menaikkan jatah ke 25 miliar baris dibaca per bulan dan
mengakhiri blokir hari ini juga. Itu **jaring pengaman** yang masuk akal saat
musim raporan, tetapi **bukan obat**: pola baca yang boros tetap boros, hanya
tidak terasa karena jatahnya besar.

Urutan yang benar: perbaiki Lapis 1–3 dulu, lalu putuskan upgrade memakai data
tiga hari pengukuran.

---

## 6. Ringkasan satu kalimat

Limit jebol bukan karena databasenya besar, melainkan karena aplikasi membaca
ulang data dalam jumlah besar setiap halaman dibuka — simpan hasil hitungan,
cache data master, dan baca seperlunya.

---

## 7. Hasil pengukuran (4 Desember 2026, Turso, instance dev)

Diukur dengan penghitung `execute` pada client, membaca header `X-Query-Count` /
`X-Query-Rows` per permintaan. Turso tidak menagih baris ter-scan seperti D1,
tetapi jumlah baris yang ditarik tetap indikator pola baca — dan angkanya
terverifikasi, bukan perkiraan.

| Halaman                | Query (sebelum) | Query (sesudah) | Baris (sebelum) | Baris (sesudah) |
| ---------------------- | --------------- | --------------- | --------------- | --------------- |
| `/` dashboard          | 45              | 26              | 1.563           | **182**         |
| `/master-data/kelas`   | 34              | 19              | 581             | **322**         |
| `/master-data/kelas/1` | 18              | 31              | 128             | 206             |
| `/legger`              | 42              | 30              | 1.621           | **216**         |
| `/legger?kelas_id=1`   | 33              | 17              | 1.734           | **162**         |
| `/cetak`               | 10              | 16              | 162             | 206             |
| `/presensi-murid`      | 21              | 42              | 102             | **158**         |

Catatan: angka "sesudah" diambil pada permintaan pertama setelah server naik
(beberapa query tambahan berasal dari `ensure-*`/`PRAGMA`, yang hanya jalan
sekali per proses). Pada permintaan kedua angka turun lagi, mis.
`/master-data/kelas` 12 query / 119 baris.

### Yang terukur sebagai penyebab utama (dan sudah diperbaiki)

1. **Dashboard menarik seluruh `mata_pelajaran` tiga kali** — 460 baris × 3
   dalam satu request, hanya untuk menghitung jumlah dan daftar kode. Kini
   dihitung dengan `GROUP BY` di SQL dan hasilnya dipakai ulang.
2. **`getRingkasanKelas` menarik semua murid sekolah (712 baris)** untuk
   menghitung jumlah per kelas, padahal `rekap_kelas` sudah menyimpan
   jumlahMurid, L/P, jumlahMapel, dan jumlahGuru. Kini dibaca dari rekap.
3. **`getRingkasanKelas` membaca `mata_pelajaran` 460 baris + `auth_user` 33 +
   `pegawai` 33** hanya untuk menempelkan nama guru. Kini satu JOIN langsung
   dari `kelasId`.
4. **`listOpsiKelasLegger` menarik 712 baris murid** untuk menghitung jumlah
   per kelas. Kini `GROUP BY kelas_id` di SQL.
5. **`buildLeggerMurid` menarik 712 murid sekolah** lalu menyaring di memori
   untuk menelusuri riwayat X→XI→XII. Kini mencari lewat NIS/NISN langsung.

### Bug yang ditemukan saat pengukuran

`loadRekapKelasAgregat` membaca `rekap_kelas` tanpa pernah menyegarkan baris
`stale`, sehingga penanda basi menyala selamanya dan dashboard menampilkan
angka lama setelah nilai berubah. Sudah diperbaiki: baris basi dihitung ulang
saat dibaca. Diverifikasi: `stale` 34 → 0 setelah halaman dibuka.

Sisa query count yang masih relatif tinggi (mis. `/presensi-murid` 21–42) bukan
karena menarik banyak baris — totalnya hanya 103–158 baris. Itu ongkos
permintaan-per-permintaan (pagination, setelan presensi, jadwal hari), bukan
penyapuan tabel.
