const tutorial: MenuItem = {
	title: 'Video Tutorial',
	icon: 'play',
	path: '/tutorial',
	tags: ['panduan', 'bantuan', 'petunjuk', 'cara', 'video', 'tutorial']
};

export const appMenuItems: MenuItem[] = [
	{
		title: 'Beranda',
		icon: 'home',
		path: '/',
		tags: ['dashboard', 'statistik', 'ringkasan', 'home', 'beranda']
	},
	tutorial,
	{
		title: 'Pusat Impor',
		icon: 'import',
		path: '/impor',
		tags: [
			'import',
			'impor',
			'excel',
			'csv',
			'template',
			'siswa',
			'murid',
			'guru',
			'mapel',
			'kokurikuler',
			'ekstrakurikuler',
			'nilai',
			'presensi',
			'dapodik'
		]
	},
	{
		title: 'Sekolah & Kelas',
		icon: 'school',
		subMenu: [
			{
				title: 'Identitas Sekolah',
				path: '/sekolah',
				tags: ['sekolah', 'dapodik', 'ambil data', 'tarik', 'sinkron']
			},
			{
				title: 'Akademik & Jadwal',
				path: '/akademik',
				tags: ['akademik', 'jadwal', 'bell', 'sound']
			},
			{
				title: 'Tahun Ajaran',
				path: '/master-data/tahun_ajaran',
				tags: ['tahun ajaran', 'kalender', 'referensi']
			},
			{
				title: 'Semester',
				path: '/master-data/semester',
				tags: ['semester', 'ganjil', 'genap', 'referensi']
			},
			{
				title: 'Jurusan',
				path: '/master-data/jurusan',
				tags: [
					'jurusan',
					'kompetensi keahlian',
					'konsentrasi keahlian',
					'smk',
					'rpl',
					'tkr',
					'tsm',
					'mp'
				]
			},
			{
				title: 'Kelas',
				path: '/master-data/kelas',
				tags: ['rekap', 'ringkasan', 'kelas', 'rombel', 'murid', 'pindah', 'kelola']
			},
			{
				title: 'Data Murid',
				path: '/master-data/murid',
				tags: ['murid', 'siswa', 'rombel']
			},
			{
				title: 'Wali Kelas',
				path: '/wali-kelas',
				tags: ['wali kelas', 'homeroom', 'guru', 'penugasan']
			}
		]
	},
	{
		title: 'Kurikulum & Mapel',
		icon: 'book',
		subMenu: [
			{
				title: 'Guru Pengampu',
				path: '/master-data/pengampu',
				tags: ['guru pengampu', 'pengampu', 'pembagian tugas', 'guru mapel', 'plotting']
			},
			{
				title: 'Intrakurikuler',
				path: '/intrakurikuler',
				tags: ['tujuan pembelajaran', 'lingkup materi', 'tp', 'mapel', 'mata pelajaran']
			},
			{
				title: 'Mata Pelajaran',
				path: '/master-data/mata_pelajaran',
				tags: ['mapel', 'mata pelajaran', 'kkm', 'pengampu', 'referensi']
			},
			{
				title: 'Kokurikuler',
				path: '/kokurikuler',
				tags: ['kokurikuler', 'mapel']
			},
			{
				title: 'Ekstrakurikuler',
				path: '/ekstrakurikuler',
				tags: ['ekstrakurikuler', 'ekskul', 'tp', 'anggota', 'peserta']
			},
			{
				title: 'Teknik Penilaian',
				path: '/teknik-penilaian',
				tags: ['teknik', 'penilaian', 'asesmen', 'tes tulis', 'kinerja', 'portofolio', 'metode']
			},
			{
				title: 'Bobot Penilaian',
				path: '/master-data/bobot',
				tags: ['bobot', 'penilaian', 'sumatif', 'sts', 'sas', 'lingkup', 'rts']
			}
		]
	},
	{
		title: 'Input Nilai',
		icon: 'pen',
		subMenu: [
			{
				title: 'Penilaian Mapel',
				path: '/asesmen-sumatif',
				tags: [
					'penilaian',
					'nilai',
					'formatif',
					'sumatif',
					'sts',
					'sas',
					'as',
					'revisi',
					'intrakurikuler'
				]
			},
			{
				title: 'Kokurikuler',
				path: '/asesmen-kokurikuler',
				tags: ['nilai', 'kokurikuler']
			},
			{
				title: 'Ekstrakurikuler',
				path: '/nilai-ekstrakurikuler',
				tags: ['nilai', 'ekstrakurikuler', 'ekskul']
			},
			{
				title: 'P5 (Projek Pancasila)',
				path: '/p5',
				tags: ['p5', 'projek', 'pancasila', 'dimensi', 'pembina', 'rapor']
			},
			{
				title: 'PKL (Prakerin)',
				path: '/prakerin',
				tags: ['pkl', 'prakerin', 'magang', 'perusahaan', 'kelompok', 'pembimbing', 'rapor']
			},
			{
				title: 'Program Unggulan',
				path: '/program-unggulan',
				tags: ['program unggulan', 'penguatan kompetensi', 'desain grafis', 'nilai', 'rapor']
			},
			{
				title: 'Kunci Nilai',
				path: '/kunci-nilai',
				tags: ['nilai', 'kunci', 'terkunci', 'operator']
			}
		]
	},
	{
		title: 'Administrasi & Rapor',
		icon: 'briefcase',
		subMenu: [
			{
				title: 'Presensi Murid',
				path: '/presensi-murid',
				tags: [
					'presensi',
					'absen',
					'kehadiran',
					'murid',
					'manual',
					'sakit',
					'izin',
					'alfa',
					'impor'
				]
			},
			{
				title: 'Jurnal Mengajar',
				path: '/jurnal-mengajar',
				tags: ['jurnal', 'mengajar', 'materi']
			},
			{
				title: 'RPM',
				path: '/rpm',
				tags: ['rpm', 'rencana pembelajaran', 'mendalam', 'deep learning', 'kurikulum merdeka']
			},
			{
				title: 'Catatan Wali Kelas',
				path: '/catatan-wali-kelas',
				tags: ['catatan', 'wali kelas', 'rapor']
			},
			{
				title: 'Rekap Nilai',
				path: '/nilai-akhir',
				tags: ['kirim', 'matev', 'nilai', 'dapodik']
			},
			{
				title: 'Legger',
				path: '/legger',
				tags: ['legger', 'leger', 'nilai akhir', 'rekap', 'excel']
			},
			{
				title: 'Keputusan',
				path: '/keputusan',
				tags: ['kenaikan', 'kelas', 'lulus', 'naik'],
				condition: 'genap'
			},
			{
				title: 'Poin Siswa',
				path: '/poin-siswa',
				tags: ['poin', 'pelanggaran', 'tata tertib', 'siswa', 'riwayat']
			},
			{
				title: 'Jejak Audit',
				path: '/audit',
				tags: ['audit', 'jejak', 'riwayat', 'nilai', 'perubahan']
			}
		]
	},
	{
		title: 'Layanan & Kepegawaian',
		icon: 'users',
		subMenu: [
			{
				title: 'Akun Pengguna',
				path: '/master-data/pengguna',
				tags: [
					'pengguna',
					'akun',
					'guru',
					'operator',
					'admin',
					'kepala sekolah',
					'wali kelas',
					'pembina eskul',
					'user'
				]
			},
			{
				title: 'Tanda Tangan',
				path: '/tanda-tangan',
				tags: ['tanda tangan', 'paraf', 'ttd', 'signature', 'kepala sekolah', 'wali kelas']
			},
			{
				title: 'Dinas Luar (SPPD)',
				path: '/sppd',
				tags: ['sppd', 'dinas', 'luar', 'perjalanan', 'surat', 'perintah']
			},
			{
				title: 'Permohonan Dinas Luar',
				path: '/dinas-luar',
				tags: ['dinas', 'luar', 'perjalanan', 'permohonan', 'undangan']
			},
			{
				title: 'Buku Tamu',
				path: '/buku-tamu',
				tags: ['tamu', 'kunjungan', 'buku']
			},
			{
				title: 'Portal Orang Tua',
				path: '/portal-orang-tua',
				tags: ['portal', 'orang tua', 'wali', 'akun', 'password', 'publikasi']
			},
			{
				title: 'Orang Tua & Wali',
				path: '/master-data/ortu',
				tags: ['orang tua', 'wali', 'ayah', 'ibu', 'referensi']
			}
		]
	},
	{
		title: 'Rapor',
		icon: 'print',
		subMenu: [
			{
				title: 'Cetak Dokumen',
				path: '/cetak',
				tags: [
					'cetak',
					'pdf',
					'rapor',
					'rapor pkl',
					'rapor p5',
					'rapor program unggulan',
					'program unggulan',
					'piagam',
					'biodata',
					'cover',
					'buku induk',
					'transkrip nilai',
					'daftar hadir',
					'pengambilan rapor',
					'jurnal'
				]
			},
			{
				title: 'Urutan Mapel Rapor',
				path: '/cetak/urutan-mapel',
				tags: ['urutan', 'mapel', 'rapor', 'kelompok', 'umum', 'kejuruan', 'mulok']
			},
			{
				title: 'Kustomisasi Cetak',
				path: '/cetak/kustomisasi',
				tags: ['kustomisasi', 'cetak', 'template', 'logo', 'kop', 'watermark', 'layout', 'jarak']
			}
		]
	}
];

export const menuModulGuru: MenuItem[] = [
	{
		title: 'Beranda',
		icon: 'home',
		path: '/',
		tags: ['dashboard', 'home', 'beranda']
	},
	tutorial,
	{
		title: 'Pusat Impor',
		icon: 'import',
		path: '/impor',
		tags: ['import', 'impor', 'excel', 'template', 'mapel', 'nilai', 'rpm']
	},
	{
		title: 'Perencanaan & Mapel',
		icon: 'book',
		subMenu: [
			{
				title: 'Capaian Kompetensi & TP',
				path: '/intrakurikuler',
				tags: ['tujuan pembelajaran', 'lingkup materi', 'tp', 'mapel', 'mata pelajaran']
			},
			{
				title: 'Teknik Penilaian',
				path: '/teknik-penilaian',
				tags: ['teknik', 'penilaian', 'asesmen', 'metode']
			},
			{
				title: 'Rencana Pembelajaran (RPM)',
				path: '/rpm',
				tags: ['rpm', 'rencana pembelajaran', 'deep learning']
			}
		]
	},
	{
		title: 'Penilaian Mapel',
		icon: 'pen',
		subMenu: [
			{
				title: 'Input Nilai Mapel',
				path: '/asesmen-sumatif',
				tags: ['penilaian', 'formatif', 'sumatif', 'sts', 'sas', 'as', 'revisi', 'ulangan', 'nilai']
			},
			{
				title: 'Nilai Akhir Mapel',
				path: '/nilai-akhir',
				tags: ['nilai akhir', 'deskripsi', 'rapor', 'rekap']
			},
			{
				title: 'Input Nilai Kokurikuler',
				path: '/asesmen-kokurikuler',
				tags: ['kokurikuler', 'pembina', 'input nilai']
			},
			{
				title: 'Program Unggulan',
				path: '/program-unggulan',
				tags: ['program unggulan', 'penguatan kompetensi', 'nilai', 'rapor']
			}
		]
	},
	{
		title: 'Ekstrakurikuler Binaan',
		icon: 'users',
		subMenu: [
			{
				title: 'Anggota Ekstrakurikuler',
				path: '/ekstrakurikuler',
				tags: ['ekstrakurikuler', 'ekskul', 'anggota', 'pembina']
			},
			{
				title: 'Nilai Ekstrakurikuler',
				path: '/nilai-ekstrakurikuler',
				tags: ['ekstrakurikuler', 'ekskul', 'nilai', 'pembina']
			}
		]
	},
	{
		title: 'Pengajaran & Kehadiran',
		icon: 'check',
		subMenu: [
			{
				title: 'Jurnal Mengajar',
				path: '/jurnal-mengajar',
				tags: ['jurnal', 'materi', 'pertemuan']
			},
			{
				title: 'Poin Siswa',
				path: '/poin-siswa',
				tags: ['poin', 'pelanggaran', 'prestasi', 'tata tertib']
			}
		]
	},
	{
		title: 'Cetak',
		icon: 'print',
		subMenu: [
			{
				title: 'Cetak Dokumen',
				path: '/cetak',
				tags: ['cetak', 'jurnal mengajar', 'program unggulan', 'rapor program unggulan', 'pdf']
			},
			{
				title: 'Kustomisasi Cetak',
				path: '/cetak/kustomisasi',
				tags: ['cetak', 'pengaturan pribadi', 'logo', 'watermark']
			},
			{
				title: 'Tanda Tangan',
				path: '/tanda-tangan',
				tags: ['tanda tangan', 'paraf', 'ttd', 'program unggulan']
			}
		]
	},
	{
		title: 'Kepegawaian',
		icon: 'briefcase',
		subMenu: [
			{
				title: 'Permohonan Dinas Luar',
				path: '/dinas-luar',
				tags: ['dinas luar', 'tugas', 'permohonan']
			}
		]
	}
];

export const menuModulWaliKelas: MenuItem[] = [
	{
		title: 'Beranda',
		icon: 'home',
		path: '/',
		tags: ['dashboard', 'home', 'beranda']
	},
	tutorial,
	{
		title: 'Pusat Impor',
		icon: 'import',
		path: '/impor',
		tags: [
			'import',
			'impor',
			'excel',
			'template',
			'kokurikuler',
			'ekstrakurikuler',
			'nilai',
			'presensi'
		]
	},
	{
		title: 'Manajemen Kelas',
		icon: 'users',
		subMenu: [
			{
				title: 'Data Murid',
				path: '/master-data/murid',
				tags: ['murid', 'siswa', 'data induk', 'kelas']
			},
			{
				title: 'Presensi Murid',
				path: '/presensi-murid',
				tags: [
					'presensi',
					'absen',
					'kehadiran',
					'harian',
					'bulanan',
					'rapor',
					'manual',
					'sakit',
					'izin',
					'alfa',
					'impor'
				]
			},
			{
				title: 'Poin Siswa',
				path: '/poin-siswa',
				tags: ['poin', 'pelanggaran', 'prestasi', 'tata tertib']
			},
			{
				title: 'Catatan Wali Kelas',
				path: '/catatan-wali-kelas',
				tags: ['catatan', 'wali kelas', 'motivasi', 'rapor']
			},
			{
				title: 'Prakerin (PKL)',
				path: '/prakerin',
				tags: ['pkl', 'prakerin', 'magang']
			},
			{
				title: 'Keputusan Naik / Lulus',
				path: '/keputusan',
				tags: ['keputusan', 'kenaikan', 'lulus', 'naik kelas'],
				condition: 'genap'
			}
		]
	},
	{
		title: 'Nilai & Kokurikuler',
		icon: 'chart',
		subMenu: [
			{
				title: 'Rekap Nilai Kelas',
				path: '/nilai-akhir',
				tags: ['rekap', 'nilai akhir', 'rapor']
			},
			{
				title: 'Legger',
				path: '/legger',
				tags: ['legger', 'leger', 'nilai akhir', 'rekap', 'siswa']
			},
			{
				title: 'Kokurikuler',
				path: '/kokurikuler',
				tags: ['kokurikuler', 'kegiatan']
			},
			{
				title: 'Input Nilai Kokurikuler',
				path: '/asesmen-kokurikuler',
				tags: ['input nilai', 'nilai kokurikuler', 'asesmen', 'kokurikuler', 'nilai']
			},
			{
				title: 'Projek P5',
				path: '/p5',
				tags: ['p5', 'projek', 'pancasila']
			},
			{
				title: 'Ekstrakurikuler',
				path: '/ekstrakurikuler',
				tags: ['ekstrakurikuler', 'ekskul']
			},
			{
				title: 'Nilai Ekstrakurikuler',
				path: '/nilai-ekstrakurikuler',
				tags: ['ekstrakurikuler', 'ekskul', 'nilai']
			},
			{
				title: 'Program Unggulan',
				path: '/program-unggulan',
				tags: ['program unggulan', 'penguatan kompetensi', 'nilai', 'rapor']
			}
		]
	},
	{
		title: 'Rapor & Cetak',
		icon: 'print',
		subMenu: [
			{
				title: 'Daftar & Cetak Dokumen',
				path: '/cetak',
				tags: [
					'cetak',
					'rapor',
					'rapor pkl',
					'rapor p5',
					'rapor program unggulan',
					'program unggulan',
					'pdf',
					'piagam',
					'biodata',
					'cover',
					'buku induk',
					'transkrip nilai',
					'daftar hadir',
					'pengambilan rapor'
				]
			},
			{
				title: 'Kustomisasi Cetak',
				path: '/cetak/kustomisasi',
				tags: ['cetak', 'pengaturan pribadi', 'logo', 'watermark']
			},
			{
				title: 'Tanda Tangan',
				path: '/tanda-tangan',
				tags: ['tanda tangan', 'paraf', 'ttd']
			}
		]
	},
	{
		title: 'Kepegawaian',
		icon: 'briefcase',
		subMenu: [
			{
				title: 'Permohonan Dinas Luar',
				path: '/dinas-luar',
				tags: ['dinas luar', 'tugas', 'permohonan']
			}
		]
	}
];

export const menuModulPembinaEskul: MenuItem[] = [
	{
		title: 'Beranda',
		icon: 'home',
		path: '/',
		tags: ['dashboard', 'home', 'beranda']
	},
	tutorial,
	{
		title: 'Pusat Impor',
		icon: 'import',
		path: '/impor',
		tags: ['import', 'impor', 'excel', 'template', 'ekstrakurikuler', 'kokurikuler', 'nilai']
	},
	{
		title: 'Pembinaan Ekstrakurikuler',
		icon: 'layers',
		subMenu: [
			{
				title: 'Ekstrakurikuler & TP',
				path: '/ekstrakurikuler',
				tags: ['ekstrakurikuler', 'eskul', 'tujuan pembelajaran', 'tp']
			},
			{
				title: 'Input Nilai Ekstrakurikuler',
				path: '/nilai-ekstrakurikuler',
				tags: ['nilai', 'ekstrakurikuler', 'eskul', 'asesmen']
			},
			{
				title: 'Input Nilai Kokurikuler',
				path: '/asesmen-kokurikuler',
				tags: ['kokurikuler', 'pembina', 'input nilai']
			}
		]
	}
];
