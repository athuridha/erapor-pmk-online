import { getPiagamBgDataUri } from '$lib/components/piagam-bg.server';
import {
	DEFAULT_TELEPON_PROGRAM_UNGGULAN,
	DEFAULT_YAYASAN_PROGRAM_UNGGULAN
} from '$lib/program-unggulan';
import {
	composeAlamat,
	fallbackTempat,
	getLogoDinasSrc,
	getLogoSrc
} from '$lib/server/pdf/preview-utils';
import type { CoverPrintData } from '$lib/server/pdf/templates/cover';
import type { DaftarHadirRaporPrintData } from '$lib/server/pdf/templates/daftar-hadir-rapor';
import type { PiagamPrintData } from '$lib/server/pdf/templates/piagam';
import type { RaporPrintData } from '$lib/server/pdf/templates/rapor';
import type { RaporProgramUnggulanPrintData } from '$lib/server/pdf/templates/rapor-program-unggulan';
import type { TranskripNilaiPrintData } from '$lib/server/pdf/templates/transkrip-nilai';
import { buatQrDataUri } from '$lib/server/rapor-qr';
import { getKopSuratLines } from '$lib/statics';
import type { CustomCetak, DokumenCetak } from './customization';
import type { RiwayatMuridCetakData } from './riwayat-murid';

const murid = { nama: 'Nadia Aksara', nis: '0001', nisn: '0000000000' };
const alamatMurid = {
	jalan: 'Jalan Melati No. 10',
	kelurahan: 'Desa Contoh',
	kecamatan: 'Kecamatan Contoh',
	kabupaten: 'Kabupaten Contoh',
	provinsi: 'Jawa Barat',
	kodePos: '00000'
};
const biodataMurid = {
	...murid,
	id: 0,
	foto: null,
	tempatLahir: 'Karawang',
	tanggalLahir: '14 Mei 2010',
	jenisKelamin: 'Perempuan',
	agama: 'Islam',
	pendidikanSebelumnya: 'SMP Contoh',
	tanggalMasuk: '13 Juli 2026',
	alamat: alamatMurid
};
const orangTua = {
	ayah: { nama: 'Fajar Aksara', pekerjaan: 'Wiraswasta', kontak: '', alamat: alamatMurid.jalan },
	ibu: { nama: 'Ratih Aksara', pekerjaan: 'Guru', kontak: '', alamat: alamatMurid.jalan },
	alamat: alamatMurid
};
const wali = { nama: '', pekerjaan: '', kontak: '', alamat: '' };
const waliKelas = { nama: 'Wali Kelas Contoh', nip: '202001002', tandaTangan: null };
const periode = { tahunPelajaran: '2026/2027', semester: 'Ganjil' };
const rombel = { nama: 'XI RPL 1', fase: 'F', jurusan: 'Rekayasa Perangkat Lunak' };
const catatanWali = 'Terus berlatih menyampaikan pendapat saat berdiskusi.';
const nilaiMapel = [
	{
		nama: 'Bahasa Indonesia',
		nilai: 88,
		deskripsi: 'Mampu menyusun teks argumentasi dengan runtut.'
	},
	{ nama: 'Matematika', nilai: 86, deskripsi: 'Mampu menyelesaikan soal persamaan linear.' }
];

export async function createPrintSample({
	doc,
	sekolah,
	template,
	raporPeriode,
	showBgLogo,
	custom
}: {
	doc: DokumenCetak;
	sekolah: SekolahProfile;
	template: '1' | '2';
	raporPeriode: 'ras' | 'rts';
	showBgLogo: boolean;
	custom: CustomCetak;
}): Promise<Record<string, unknown>> {
	const [logoSrc, logoDinasUrl, piagamBg] = await Promise.all([
		getLogoSrc(sekolah.id),
		['piagam', 'daftar-hadir-rapor', 'buku-induk', 'transkrip-nilai'].includes(doc)
			? getLogoDinasSrc(sekolah.id)
			: null,
		doc === 'piagam' && custom.teks.piagamTampilkanBg && !custom.gambar.piagamBg?.[template]
			? getPiagamBgDataUri(sekolah.id, template)
			: null
	]);
	const { nama, npsn, jenjangPendidikan, jenjangVariant, naungan, website, email } = sekolah;
	const statusKepalaSekolah = sekolah.statusKepalaSekolah ?? 'definitif';
	const kepalaSekolah = {
		nama: 'Kepala Sekolah Contoh',
		nip: '202001001',
		tandaTangan: null,
		statusKepalaSekolah
	};
	const alamat = {
		jalan: sekolah.alamat?.jalan ?? '',
		desa: sekolah.alamat?.desa ?? '',
		kecamatan: sekolah.alamat?.kecamatan ?? '',
		kabupaten: sekolah.alamat?.kabupaten ?? '',
		provinsi: sekolah.alamat?.provinsi ?? null,
		kodePos: sekolah.alamat?.kodePos ?? null
	};
	const profil = {
		nama,
		npsn,
		jenjangPendidikan,
		jenjangVariant,
		naungan,
		website,
		email,
		alamat,
		logoSrc,
		logoDinasUrl,
		bgLogoSrc: logoSrc,
		statusKepalaSekolah,
		kopLines: getKopSuratLines({ jenjangVariant, naungan, ...alamat })
	};
	const alamatRingkas = composeAlamat(sekolah);
	const isRTS = ['rapor', 'daftar-hadir-rapor'].includes(doc) && raporPeriode === 'rts';
	const ttd = {
		tempat: fallbackTempat(sekolah),
		tanggal: isRTS ? '7 Oktober 2026' : '23 Desember 2026'
	};
	const ttdBiodata = {
		...ttd,
		kepalaSekolah: kepalaSekolah.nama,
		nip: kepalaSekolah.nip,
		tandaTangan: null
	};
	const sekolahDenganJenjang = { ...profil, jenjang: jenjangPendidikan };

	switch (doc) {
		case 'cover':
			return { sekolah: sekolahDenganJenjang, murid, showBgLogo } satisfies CoverPrintData;
		case 'biodata':
			return {
				sekolah: profil,
				murid: biodataMurid,
				orangTua,
				wali,
				ttd: ttdBiodata,
				showBgLogo
			} satisfies BiodataPrintData;
		case 'rapor':
			return {
				sekolah: { ...profil, alamat: alamatRingkas },
				murid,
				rombel,
				periode,
				waliKelas,
				kepalaSekolah,
				raporPeriode,
				showBgLogo,
				ttd,
				nilaiIntrakurikuler: nilaiMapel.map((mapel) => ({
					mataPelajaran: mapel.nama,
					nilaiAkhir: String(mapel.nilai),
					deskripsi: mapel.deskripsi,
					jenis: 'wajib'
				})),
				kokurikuler: 'Bekerja sama dalam proyek kebersihan kelas.',
				hasKokurikuler: true,
				ekstrakurikuler: [
					{ nama: 'Pramuka', nilai: 'Baik', deskripsi: 'Aktif dalam kegiatan regu.' }
				],
				ketidakhadiran: { sakit: 1, izin: 0, tanpaKeterangan: 0 },
				catatanWali,
				tanggapanOrangTua: '',
				naik: true,
				qrCode: { image: await buatQrDataUri('Contoh pratinjau rapor'), url: '' }
			} satisfies RaporPrintData;
		case 'piagam':
			return {
				sekolah: {
					...sekolahDenganJenjang,
					logoUrl: logoSrc,
					customBg1DataUri: template === '1' ? piagamBg : null,
					customBg2DataUri: template === '2' ? piagamBg : null
				},
				murid,
				showBgLogo,
				penghargaan: {
					rataRata: 87,
					rataRataFormatted: '87,00',
					ranking: 1,
					rankingLabel: 'Peringkat 1',
					judul: 'Piagam Penghargaan',
					subjudul: 'Prestasi Akademik',
					motivasi: 'Pertahankan semangat belajarmu.'
				},
				periode: {
					semester: periode.semester,
					tahunAjaran: periode.tahunPelajaran,
					namaKelas: rombel.nama
				},
				ttd: { ...ttd, kepalaSekolah, waliKelas }
			} satisfies PiagamPrintData;
		case 'daftar-hadir-rapor':
			return {
				sekolah: { ...profil, alamatRingkas, tempat: ttd.tempat, kepalaSekolah },
				periode: raporPeriode,
				hariTanggal: `Rabu, ${ttd.tanggal}`,
				tanggalTtd: ttd.tanggal,
				isiNamaOrangTua: true,
				showBgLogo,
				sheets: [
					{
						kelasId: 0,
						kelasNama: rombel.nama,
						jurusanNama: rombel.jurusan,
						semesterNama: periode.semester,
						tahunAjaranNama: periode.tahunPelajaran,
						waliKelas,
						murid: [{ ...murid, no: 1, namaOrangTua: orangTua.ayah.nama }]
					}
				]
			} satisfies DaftarHadirRaporPrintData;
		case 'rapor-program-unggulan':
			return {
				items: [
					{
						sekolah: {
							...profil,
							alamat: alamatRingkas,
							namaYayasan: DEFAULT_YAYASAN_PROGRAM_UNGGULAN,
							telepon: DEFAULT_TELEPON_PROGRAM_UNGGULAN
						},
						showBgLogo,
						periode,
						ttd,
						kepalaSekolah,
						guru: { nama: 'Guru Program Contoh', nip: '202001003' },
						murid: { ...murid, kelas: rombel.nama },
						program: {
							nama: 'Desain Grafis',
							judul: 'Penguatan Kompetensi Desain Grafis',
							standarKompetensi: 'Menerapkan dasar komposisi visual.',
							labelKolomMateri: 'Materi Pokok'
						},
						materi: [
							{ judul: 'Komposisi visual', subMateri: 'Bentuk\nWarna', nilai: 90, predikat: 'A' },
							{
								judul: 'Proyek poster',
								subMateri: 'Tipografi\nTata letak',
								nilai: 84,
								predikat: 'B'
							}
						],
						nilaiKompetensi: {
							nilai: 87,
							predikat: 'B',
							deskripsi: 'Mampu merancang poster dengan komposisi yang seimbang.'
						}
					}
				] satisfies RaporProgramUnggulanPrintData[]
			};
		case 'buku-induk':
		case 'transkrip-nilai': {
			const riwayat = {
				sekolah: profil,
				orangTua,
				wali,
				ttd: ttdBiodata,
				showBgLogo,
				murid: {
					...biodataMurid,
					nik: '0000000000000000',
					anakKe: '1',
					status: 'Aktif',
					tanggalLulus: '',
					tanggalKeluar: '',
					alasanKeluar: '',
					kelasNama: rombel.nama,
					fase: rombel.fase,
					jurusanNama: rombel.jurusan
				},
				arsipLampiran: { kk: false, akta: false, ijazahTerakhir: false, ijazahSekolah: false },
				semesters: [
					{
						nomor: 1,
						semesterId: 1,
						muridId: biodataMurid.id,
						tahunAjaran: periode.tahunPelajaran,
						semesterTipe: 'ganjil',
						semesterLabel: periode.semester,
						shortLabel: 'Ganjil',
						shortSublabel: periode.tahunPelajaran,
						kelasNama: rombel.nama,
						fase: rombel.fase,
						jurusanNama: rombel.jurusan,
						waliKelasNama: waliKelas.nama,
						tanggalBagiRaport: '2026-12-23'
					}
				],
				nilaiMapel: nilaiMapel.map((mapel) => ({
					key: mapel.nama,
					mataPelajaran: mapel.nama,
					jenis: 'wajib',
					kelompokRapor: null,
					urutan: null,
					dapodikPembelajaranId: null,
					dapodikIndukPembelajaranId: null,
					nilaiPerSemester: { 1: mapel.nilai },
					rataRata: mapel.nilai
				})),
				rataRataSemester: { 1: 87 },
				rataRataKeseluruhan: 87,
				riwayatSemester: [
					{
						semesterId: 1,
						semesterLabel: periode.semester,
						kelasNama: rombel.nama,
						sakit: 1,
						izin: 0,
						alfa: 0,
						ekstrakurikuler: ['Pramuka'],
						pkl: null,
						keputusanLabel: '',
						catatanWali
					}
				],
				kelompokRaporConfig: { entries: [], hidden: [] }
			} satisfies RiwayatMuridCetakData;
			if (doc === 'buku-induk') return riwayat;
			return { ...riwayat, mode: 'ringkas' } satisfies TranskripNilaiPrintData;
		}
	}
}
