import { and, eq, inArray, or } from 'drizzle-orm';
import db from './db';
import { getAcademicRequestContext, resolveSekolahAcademicContext } from './db/academic';
import {
	tableAuthUserKelas,
	tableAuthUserMataPelajaran,
	tableKelas,
	tableMataPelajaran
} from './db/schema';
import { isAdminUser } from '../../routes/pengguna/permissions';

async function resolveEffectiveSemesterId(
	sekolahId?: number | null,
	semesterId?: number | null
): Promise<number | null> {
	if (semesterId != null && Number.isInteger(semesterId) && semesterId > 0) {
		return semesterId;
	}
	const reqCtx = getAcademicRequestContext();
	if (sekolahId && sekolahId > 0) {
		if (reqCtx && reqCtx.sekolahId === sekolahId && reqCtx.semesterId != null) {
			return reqCtx.semesterId;
		}
		const academic = await resolveSekolahAcademicContext(sekolahId);
		return academic.activeSemesterId;
	}
	return reqCtx?.semesterId ?? null;
}

/**
 * True bila `user` adalah wali kelas dari `kelasId` (lewat relasi waliKelasId).
 * Selalu dibaca dari DB agar tidak bergantung pada kolom `auth_user.kelasId`
 * yang bisa basi saat wali pindah kelas.
 */
export async function isWaliOfKelas(
	user: { type?: string; pegawaiId?: number | null } | null | undefined,
	kelasId: number,
	semesterId?: number | null
): Promise<boolean> {
	if (!user || !user.pegawaiId) return false;
	const effectiveSemesterId = await resolveEffectiveSemesterId(null, semesterId);
	const own = await db.query.tableKelas.findFirst({
		columns: { id: true },
		where: effectiveSemesterId
			? and(
					eq(tableKelas.id, kelasId),
					eq(tableKelas.waliKelasId, user.pegawaiId),
					eq(tableKelas.semesterId, effectiveSemesterId)
				)
			: and(eq(tableKelas.id, kelasId), eq(tableKelas.waliKelasId, user.pegawaiId))
	});
	return !!own;
}

/** Set semua kelas yang diwali seseorang (lewat relasi waliKelasId). */
export async function ownedKelasIdSet(
	user: { pegawaiId?: number | null } | null | undefined,
	sekolahId?: number,
	semesterId?: number | null
): Promise<Set<number>> {
	if (!user?.pegawaiId) return new Set();
	const reqCtx = getAcademicRequestContext();
	const effectiveSekolahId =
		sekolahId && sekolahId > 0
			? sekolahId
			: reqCtx && reqCtx.sekolahId > 0
				? reqCtx.sekolahId
				: null;
	const effectiveSemesterId = await resolveEffectiveSemesterId(effectiveSekolahId, semesterId);
	const conditions = [eq(tableKelas.waliKelasId, user.pegawaiId)];
	if (effectiveSekolahId) conditions.push(eq(tableKelas.sekolahId, effectiveSekolahId));
	if (effectiveSemesterId) conditions.push(eq(tableKelas.semesterId, effectiveSemesterId));
	const rows = await db.query.tableKelas.findMany({
		columns: { id: true },
		where: and(...conditions)
	});
	return new Set(rows.map((r) => r.id));
}

/**
 * Set kelas perwalian milik akun pada sekolah & semester aktif (mencakup relasi
 * `kelas.waliKelasId` maupun fallback `auth_user.kelasId` untuk akun `wali_kelas`).
 */
export async function managedWaliKelasIdSet(
	user:
		| {
				type?: string | null;
				pegawaiId?: number | null;
				kelasId?: number | null;
		  }
		| null
		| undefined,
	sekolahId: number,
	semesterId?: number | null
): Promise<Set<number>> {
	if (!user || sekolahId <= 0) return new Set();
	const effectiveSemesterId = await resolveEffectiveSemesterId(sekolahId, semesterId);
	const ids = new Set<number>();
	if (user.pegawaiId) {
		const rows = await db.query.tableKelas.findMany({
			columns: { id: true },
			where: effectiveSemesterId
				? and(
						eq(tableKelas.sekolahId, sekolahId),
						eq(tableKelas.semesterId, effectiveSemesterId),
						eq(tableKelas.waliKelasId, user.pegawaiId)
					)
				: and(eq(tableKelas.sekolahId, sekolahId), eq(tableKelas.waliKelasId, user.pegawaiId))
		});
		for (const r of rows) ids.add(r.id);
	}
	if (ids.size === 0 && user.type === 'wali_kelas' && user.kelasId) {
		const fallback = await db.query.tableKelas.findFirst({
			columns: { id: true },
			where: effectiveSemesterId
				? and(
						eq(tableKelas.id, Number(user.kelasId)),
						eq(tableKelas.sekolahId, sekolahId),
						eq(tableKelas.semesterId, effectiveSemesterId)
					)
				: and(eq(tableKelas.id, Number(user.kelasId)), eq(tableKelas.sekolahId, sekolahId))
		});
		if (fallback) ids.add(fallback.id);
	}
	return ids;
}

/**
 * True bila akun berperan sebagai wali kelas: tipe legacy 'wali_kelas', atau
 * guru (type 'user') yang memang wali dari minimal satu kelas (relasi
 * waliKelasId). Dipakai untuk memutuskan kapan aturan kepemilikan wali berlaku
 * — akun guru yang TIDAK merangkap wali tidak menjalankan cek ini.
 */
export async function isWaliKelasAccount(
	user: { type?: string; pegawaiId?: number | null } | null | undefined,
	sekolahId?: number,
	semesterId?: number | null
): Promise<boolean> {
	if (!user) return false;
	if (user.type === 'wali_kelas') return true;
	if (user.type === 'user' && user.pegawaiId) {
		return (await ownedKelasIdSet(user, sekolahId, semesterId)).size > 0;
	}
	return false;
}

/**
 * Whether `user` may access `kelasId` in the active `sekolahId` and active semester.
 * Mirrors the per-role class scoping in src/routes/+layout.server.ts so API handlers
 * cannot cross school or semester boundaries via stale kelas_id cookies/params.
 */
export async function canAccessKelas(
	user: NonNullable<App.Locals['user']> | null | undefined,
	sekolahId: number,
	kelasId: number,
	opts?: { semesterId?: number | null; allowAnySemester?: boolean }
): Promise<boolean> {
	if (!user) return false;

	const kelasInSekolah = await db.query.tableKelas.findFirst({
		columns: { id: true, semesterId: true, waliKelasId: true },
		where: and(eq(tableKelas.id, kelasId), eq(tableKelas.sekolahId, sekolahId))
	});
	if (!kelasInSekolah) return false;

	let effectiveSemesterId: number | null = kelasInSekolah.semesterId;
	if (!opts?.allowAnySemester) {
		effectiveSemesterId = await resolveEffectiveSemesterId(sekolahId, opts?.semesterId);
		if (effectiveSemesterId && kelasInSekolah.semesterId !== effectiveSemesterId) {
			return false;
		}
	}

	if (isAdminUser(user)) return true;

	if (user.type === 'wali_kelas') {
		// Own class, fallback to user.kelasId (only when user.kelasId belongs to this class & semester).
		if (user.pegawaiId) {
			if (kelasInSekolah.waliKelasId === user.pegawaiId) return true;
		} else if (user.kelasId && user.kelasId === kelasId) {
			return true;
		}
		// Wali kelas yang juga mengampu mata pelajaran di kelas lain boleh mengakses kelas ampuannya.
		const taught = await kelasDiampuSet(user, sekolahId, effectiveSemesterId);
		if (taught.has(kelasId)) return true;
		// Kelas lintas only with kelas_pindah permission (mirror verifyWaliKelasAccess
		// in +layout.server.ts: cookie-selected kelas is nulled for wali_kelas otherwise).
		const hasPindah = Array.isArray(user.permissions) && user.permissions.includes('kelas_pindah');
		if (!hasPindah) return false;
		return !!(await db.query.tableAuthUserKelas.findFirst({
			columns: { id: true },
			where: and(
				eq(tableAuthUserKelas.authUserId, user.id),
				eq(tableAuthUserKelas.kelasId, kelasId)
			)
		}));
	}

	if (user.type === 'user') {
		// 0. Status wali kelas via relasi waliKelasId (guru merangkap wali kelas).
		if (user.pegawaiId && kelasInSekolah.waliKelasId === user.pegawaiId) {
			return true;
		}
		// 1. Cek langsung di auth_user_kelas (kelasInSekolah already verified for sekolah + semester).
		const hasExplicit = await db.query.tableAuthUserKelas.findFirst({
			columns: { id: true },
			where: and(
				eq(tableAuthUserKelas.authUserId, user.id),
				eq(tableAuthUserKelas.kelasId, kelasId)
			)
		});
		if (hasExplicit) return true;

		// 2. Cek kolom legacy kelasId pada auth_user (kelasInSekolah already verified for sekolah + semester).
		if (user.kelasId && user.kelasId === kelasId) return true;

		// 3. Fallback ke kelas dari mata pelajaran yang diampu guru pada sekolah & semester ini.
		const taught = await kelasDiampuSet(user, sekolahId, effectiveSemesterId);
		return taught.has(kelasId);
	}

	return false;
}

export function filterMapelDiampu(user: {
	id?: number;
	pegawaiId?: number | null;
	mataPelajaranId?: number | null;
}) {
	const orConditions = [];
	if (user.pegawaiId) orConditions.push(eq(tableMataPelajaran.pengampuId, user.pegawaiId));
	if (user.mataPelajaranId) orConditions.push(eq(tableMataPelajaran.id, user.mataPelajaranId));
	if (user.id) {
		const assignedMapel = db
			.select({ id: tableAuthUserMataPelajaran.mataPelajaranId })
			.from(tableAuthUserMataPelajaran)
			.where(eq(tableAuthUserMataPelajaran.authUserId, user.id));
		orConditions.push(inArray(tableMataPelajaran.id, assignedMapel));
	}
	return or(...orConditions);
}

export type KelasLite = { id: number; nama: string; fase: string | null };

/**
 * Set kelas yang DIAMPU guru (bukan kelas wali): kelas dari mapel yang
 * di-assign ke akun (auth_user_mata_pelajaran + legacy kolom) dan mapel yang
 * diampu pegawai (mata_pelajaran.pengampu_id), dibatasi sekolah dan semester.
 * Kelas wali TIDAK ikut di sini — gabungkan sendiri dengan ownedKelasIdSet bila perlu.
 */
export async function kelasDiampuSet(
	user:
		| {
				id?: number;
				type?: string;
				pegawaiId?: number | null;
				mataPelajaranId?: number | null;
		  }
		| null
		| undefined,
	sekolahId: number,
	semesterId: number | null = null
): Promise<Set<number>> {
	if (!user || sekolahId <= 0) return new Set();
	const effectiveSemesterId = await resolveEffectiveSemesterId(sekolahId, semesterId);

	const kelasSekolahFilter = effectiveSemesterId
		? and(eq(tableKelas.sekolahId, sekolahId), eq(tableKelas.semesterId, effectiveSemesterId))
		: eq(tableKelas.sekolahId, sekolahId);
	const assignment = filterMapelDiampu(user);
	if (!assignment) return new Set();

	const rows = await db
		.selectDistinct({ kelasId: tableMataPelajaran.kelasId })
		.from(tableMataPelajaran)
		.innerJoin(tableKelas, eq(tableKelas.id, tableMataPelajaran.kelasId))
		.where(and(kelasSekolahFilter, assignment));
	return new Set(rows.map(({ kelasId }) => kelasId));
}

/**
 * Gabungan kelas wali + kelas yang diampu. Dipakai pemilih kelas per halaman:
 * guru mapel tidak perlu "pindah kelas" global hanya untuk menilai kelas lain.
 */
export async function kelasKontenSet(
	user:
		| {
				id?: number;
				type?: string;
				pegawaiId?: number | null;
				mataPelajaranId?: number | null;
		  }
		| null
		| undefined,
	sekolahId: number,
	semesterId: number | null = null
): Promise<Set<number>> {
	const effectiveSemesterId = await resolveEffectiveSemesterId(sekolahId, semesterId);
	const hasil = await kelasDiampuSet(user, sekolahId, effectiveSemesterId);
	if (user?.pegawaiId) {
		const ownFilter = effectiveSemesterId
			? and(
					eq(tableKelas.sekolahId, sekolahId),
					eq(tableKelas.semesterId, effectiveSemesterId),
					eq(tableKelas.waliKelasId, user.pegawaiId)
				)
			: and(eq(tableKelas.sekolahId, sekolahId), eq(tableKelas.waliKelasId, user.pegawaiId));
		const ownRows = await db.query.tableKelas.findMany({
			columns: { id: true },
			where: ownFilter
		});
		for (const row of ownRows) hasil.add(row.id);
	}
	return hasil;
}

/**
 * Resolusi "kelas konten" per halaman via `?kelas=` query param, TANPA
 * menyentuh kelasAktif global (cookie). Aturan:
 * - Tanpa param valid → kelasAktif (perilaku lama).
 * - Admin/kepala sekolah → kelas mana pun dalam sekolah & semester aktif.
 * - Guru ('user'/'wali_kelas') → hanya kelas wali ∪ kelas diampu di semester aktif.
 */
export async function resolveKelasKonten(
	user: NonNullable<App.Locals['user']> | null | undefined,
	sekolahId: number,
	kelasParam: number | null,
	kelasAktif: KelasLite | null,
	semesterId: number | null = null
): Promise<KelasLite | null> {
	if (!kelasParam || !Number.isInteger(kelasParam) || kelasParam <= 0) return kelasAktif;
	if (kelasAktif?.id === kelasParam) return kelasAktif;

	const effectiveSemesterId = await resolveEffectiveSemesterId(sekolahId, semesterId);
	const kelasFilter = effectiveSemesterId
		? and(
				eq(tableKelas.id, kelasParam),
				eq(tableKelas.sekolahId, sekolahId),
				eq(tableKelas.semesterId, effectiveSemesterId)
			)
		: and(eq(tableKelas.id, kelasParam), eq(tableKelas.sekolahId, sekolahId));
	const kelas = await db.query.tableKelas.findFirst({
		columns: { id: true, nama: true, fase: true },
		where: kelasFilter
	});
	if (!kelas) return kelasAktif ?? null;

	if (isAdminUser(user)) return kelas;
	if (!user) return kelasAktif ?? null;

	if (user.type !== 'user' && user.type !== 'wali_kelas') return kelasAktif ?? null;

	const diizinkan = await kelasKontenSet(user, sekolahId, effectiveSemesterId);
	if (diizinkan.has(kelas.id)) return kelas;

	return kelasAktif ?? null;
}
