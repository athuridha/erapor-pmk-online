import { and, asc, eq } from 'drizzle-orm';
import db from '$lib/server/db';
import { ensureProgramUnggulanSchema } from '$lib/server/db/ensure-program-unggulan';
import { tableProgramUnggulan, tableProgramUnggulanMateri } from '$lib/server/db/schema';
import { managedWaliKelasIdSet } from '$lib/server/kelas-akses';
import { isAdminUser } from '../../routes/pengguna/permissions';

export type ProgramUnggulanUserLike =
	| {
			id?: number;
			type?: string | null;
			pegawaiId?: number | null;
			operatorLevel?: string | null;
	  }
	| null
	| undefined;

export function isAssignedGuruProgram(
	user: ProgramUnggulanUserLike,
	program: { guruUserId?: number | null; guruPegawaiId?: number | null }
): boolean {
	if (!user) return false;
	if (typeof user.id === 'number' && program.guruUserId != null && program.guruUserId === user.id) {
		return true;
	}
	if (
		typeof user.pegawaiId === 'number' &&
		program.guruPegawaiId != null &&
		program.guruPegawaiId === user.pegawaiId
	) {
		return true;
	}
	return false;
}

export function canManageProgramUnggulan(
	user: ProgramUnggulanUserLike,
	program: { guruUserId?: number | null; guruPegawaiId?: number | null }
): boolean {
	if (!user) return false;
	return isAdminUser(user) || isAssignedGuruProgram(user, program);
}

export interface AccessibleProgramUnggulanItem {
	id: number;
	nama: string;
	judul: string;
	standarKompetensi: string;
	labelKolomMateri: string;
	namaYayasan: string | null;
	telepon: string | null;
	guruPegawaiId: number | null;
	guruUserId: number | null;
	guruNama: string | null;
	guruNip: string | null;
	labelJabatanGuru: string | null;
	batasA: number;
	batasB: number;
	canEdit: boolean;
	jumlahMateri: number;
	jumlahPeserta: number;
	nilaiTerisi: number;
	nilaiDiharapkan: number;
	anggota: Array<{
		muridId: number;
		nama: string;
		nis: string | null;
		nisn: string | null;
		kelasId: number | null;
		kelasNama: string | null;
	}>;
}

/**
 * Load all Program Unggulan entries accessible to the current user in the active semester.
 * - Admin / Kepala Sekolah: all programs and all enrolled students.
 * - Assigned Guru Pengampu: full access to their assigned programs (all enrolled students).
 * - Wali Kelas: read & print access to programs that include students from their homeroom classes.
 */
export async function loadAccessibleProgramUnggulan({
	sekolahId,
	semesterId,
	user,
	kelasFilterId = null
}: {
	sekolahId: number;
	semesterId: number;
	user: App.Locals['user'];
	kelasFilterId?: number | null;
}): Promise<AccessibleProgramUnggulanItem[]> {
	if (!user) return [];
	await ensureProgramUnggulanSchema();

	const admin = isAdminUser(user);
	const waliSet = admin
		? new Set<number>()
		: await managedWaliKelasIdSet(user, sekolahId, semesterId);

	const rows = await db.query.tableProgramUnggulan.findMany({
		where: and(
			eq(tableProgramUnggulan.sekolahId, sekolahId),
			eq(tableProgramUnggulan.semesterId, semesterId)
		),
		with: {
			guru: { columns: { id: true, nama: true, nip: true } },
			materi: {
				columns: { id: true },
				orderBy: [asc(tableProgramUnggulanMateri.urutan), asc(tableProgramUnggulanMateri.id)]
			},
			peserta: {
				columns: { id: true, muridId: true },
				with: {
					murid: {
						columns: { id: true, nama: true, nis: true, nisn: true, kelasId: true },
						with: { kelas: { columns: { id: true, nama: true } } }
					}
				}
			},
			nilais: {
				columns: { muridId: true, materiId: true }
			}
		},
		orderBy: [asc(tableProgramUnggulan.nama), asc(tableProgramUnggulan.id)]
	});

	const items: AccessibleProgramUnggulanItem[] = [];

	for (const row of rows) {
		const assignedGuru = isAssignedGuruProgram(user, row);
		const canEdit = admin || assignedGuru;

		const allAnggota = row.peserta
			.filter((p) => Boolean(p.murid))
			.map((p) => ({
				muridId: p.muridId,
				nama: p.murid!.nama,
				nis: p.murid!.nis ?? null,
				nisn: p.murid!.nisn ?? null,
				kelasId: p.murid!.kelasId ?? null,
				kelasNama: p.murid!.kelas?.nama ?? null
			}));

		// Non-admin non-assigned guru (e.g. wali kelas) only sees students from their homeroom classes.
		let scopedAnggota = canEdit
			? allAnggota
			: allAnggota.filter((a) => a.kelasId != null && waliSet.has(a.kelasId));

		if (!canEdit && scopedAnggota.length === 0) {
			continue;
		}

		if (kelasFilterId != null && !assignedGuru) {
			scopedAnggota = scopedAnggota.filter((a) => a.kelasId === kelasFilterId);
			if (!admin && scopedAnggota.length === 0) {
				continue;
			}
		}

		scopedAnggota.sort((a, b) => {
			const kCmp = (a.kelasNama ?? '').localeCompare(b.kelasNama ?? '', 'id');
			if (kCmp !== 0) return kCmp;
			return a.nama.localeCompare(b.nama, 'id');
		});

		const scopedMuridIds = new Set(scopedAnggota.map((a) => a.muridId));
		const materiIds = new Set(row.materi.map((m) => m.id));
		const nilaiTerisi = row.nilais.filter(
			(n) => scopedMuridIds.has(n.muridId) && materiIds.has(n.materiId)
		).length;

		items.push({
			id: row.id,
			nama: row.nama,
			judul: row.judul,
			standarKompetensi: row.standarKompetensi,
			labelKolomMateri: row.labelKolomMateri || 'Materi Pokok',
			namaYayasan: row.namaYayasan ?? null,
			telepon: row.telepon ?? null,
			guruPegawaiId: row.guruPegawaiId ?? null,
			guruUserId: row.guruUserId ?? null,
			guruNama: row.guru?.nama ?? null,
			guruNip: row.guru?.nip ?? null,
			labelJabatanGuru: row.labelJabatanGuru ?? null,
			batasA: row.batasA,
			batasB: row.batasB,
			canEdit,
			jumlahMateri: row.materi.length,
			jumlahPeserta: scopedAnggota.length,
			nilaiTerisi,
			nilaiDiharapkan: scopedAnggota.length * row.materi.length,
			anggota: scopedAnggota
		});
	}

	return items;
}
