export type Perusahaan = {
	id: number;
	nama: string;
	alamat: string | null;
	bidangUsaha: string | null;
	pembimbing: string | null;
	telepon: string | null;
};

export type Anggota = {
	id: number;
	muridId: number;
	murid: { nama: string; nisn: string | null } | null;
};

export type Kelompok = {
	id: number;
	kelasId: number;
	perusahaanId: number | null;
	pembimbingPegawaiId: number | null;
	nama: string | null;
	skPenugasan: string | null;
	tanggalMulai: string | null;
	tanggalSelesai: string | null;
	lokasi: string | null;
	catatan: string | null;
	kelas: { nama: string; fase: string | null } | null;
	perusahaan: { nama: string } | null;
	pembimbing: { nama: string } | null;
	anggota: Anggota[];
	anggotaDinilaiCount?: number;
	selTerisiCount?: number;
};

export type Tujuan = {
	id: number;
	urutan: number | null;
	deskripsi: string;
};

export type MuridLite = {
	id: number;
	nama: string;
	kelasId: number;
	nisn: string | null;
};

export type PegawaiLite = {
	id: number;
	nama: string;
};

export type KelasLite = {
	id: number;
	nama: string;
	fase: string | null;
};

export type NilaiSel = {
	nilais: string;
	predikat: string | null;
	catatan: string | null;
};
