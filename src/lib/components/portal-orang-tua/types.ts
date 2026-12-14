export type PortalStudent = {
	id: number;
	nama: string;
	nis: string;
	kelas: string;
	jurusanKode?: string | null;
	jurusanNama?: string | null;
};

export type PortalClass = {
	id: number;
	nama: string;
	jurusanKode?: string | null;
	jurusanNama?: string | null;
};

export type ParentAccount = {
	id: number;
	nama: string;
	telepon: string;
	isActive: boolean;
	mustChangePassword: boolean;
	lastPublishedAt: string | null;
	createdAt: string;
	children: Array<{
		muridId: number;
		nama: string;
		nis: string;
		kelas: string;
		jurusanKode?: string | null;
		jurusanNama?: string | null;
		hubungan: string;
	}>;
};
