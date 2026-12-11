// See https://svelte.dev/docs/kit/types#app.d.ts
// for information about these interfaces
declare global {
	namespace App {
		type DashboardStatistik = {
			rombel: {
				total: number;
				perFase: Array<{ fase: string | null; label: string; jumlah: number }>;
			};
			murid: {
				total: number;
			};
		};
		// interface Error {}
		interface Locals {
			sekolah?: SekolahProfile;
			sekolahDirty?: boolean;
			activeSemesterId?: number | null;
			activeTahunAjaranId?: number | null;
			missingProfileFields?: string[];
			user?: Pick<
				AuthUser,
				| 'id'
				| 'username'
				| 'namaLengkap'
				| 'permissions'
				| 'type'
				| 'operatorLevel'
				| 'kelasId'
				| 'pegawaiId'
				| 'mataPelajaranId'
				| 'sekolahId'
				| 'mustChangePassword'
			>;
			impersonator?: {
				id: number;
				username: string;
				type: string;
				operatorLevel?: string | null;
				pegawaiId?: number | null;
				sekolahId?: number | null;
			};
			session?: (Pick<AuthSession, 'id' | 'expiresAt'> & { tokenHash?: string }) | undefined;
			requestIsSecure?: boolean;
		}
		type PiagamRankingOption = {
			muridId: number;
			peringkat: number;
			nama: string;
			nilaiRataRata: number | null;
		};
		interface PageData {
			meta: PageMeta;
			sekolah?: SekolahProfile;
			daftarKelas?: Array<
				Pick<Kelas, 'id' | 'nama' | 'fase'> & { waliKelas?: Pick<Pegawai, 'id' | 'nama'> | null }
			>;
			kelasAktif?:
				| (Pick<Kelas, 'id' | 'nama' | 'fase'> & {
						waliKelas?: Pick<Pegawai, 'id' | 'nama'> | null;
				  })
				| null;
			statistikDashboard?: DashboardStatistik;
			coverData?: CoverPrintData;
			biodataData?: BiodataPrintData;
			raporData?: RaporPrintData;
			piagamData?: PiagamPrintData;
			piagamRankingOptions?: PiagamRankingOption[];
			user?: Pick<
				AuthUser,
				| 'id'
				| 'username'
				| 'namaLengkap'
				| 'permissions'
				| 'type'
				| 'operatorLevel'
				| 'kelasId'
				| 'pegawaiId'
				| 'mataPelajaranId'
				| 'sekolahId'
				| 'mustChangePassword'
			>;
			activeSemesterId?: number | null;
			activeTahunAjaranId?: number | null;
			activeSemesterTipe?: 'ganjil' | 'genap' | null;
			activeSemesterNama?: string | null;
			academicContext?: import('$lib/server/db/academic').AcademicContext | null;
			setupNeeded?: boolean;
		}
		interface PageState {
			modal: {
				// eslint-disable-next-line @typescript-eslint/no-explicit-any
				data: any;
				name: string;
			};
		}
		// interface Platform {}
	}
}

export {};
