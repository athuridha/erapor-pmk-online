import db from '$lib/server/db';
import { getAcademicRequestContext, resolveSekolahAcademicContext } from '$lib/server/db/academic';
import { ensureJurusanSchema } from '$lib/server/db/ensure-jurusan';
import { isWaliOfKelas, managedWaliKelasIdSet } from '$lib/server/kelas-akses';
import { tableKelas } from '$lib/server/db/schema';
import { buildKelompokKelasList, resolveSelectedKelompok, type KelompokKelas } from '$lib/tingkat';
import { cookieNames } from '$lib/utils';
import type { Cookies } from '@sveltejs/kit';
import { and, asc, eq } from 'drizzle-orm';
import { isAdminUser } from '../../routes/pengguna/permissions';

export type IntrakurikulerUser =
	| {
			id?: number;
			type?: string;
			pegawaiId?: number | null;
			kelasId?: number | null;
			ownKelasIds?: number[] | null;
	  }
	| null
	| undefined;

export async function canManageKelasMapel(
	user: IntrakurikulerUser,
	kelasId: number | null,
	semesterId?: number | null
): Promise<boolean> {
	if (!user) return false;
	if (isAdminUser(user)) return true;
	if (kelasId == null) return false;
	const reqCtx = getAcademicRequestContext();
	const effectiveSemesterId =
		semesterId != null && semesterId > 0 ? semesterId : (reqCtx?.semesterId ?? null);
	if (await isWaliOfKelas(user, kelasId, effectiveSemesterId)) return true;
	if (user.type === 'wali_kelas' && Number(user.kelasId) === kelasId) {
		if (!effectiveSemesterId) return true;
		const kelasRow = await db.query.tableKelas.findFirst({
			columns: { id: true },
			where: and(eq(tableKelas.id, kelasId), eq(tableKelas.semesterId, effectiveSemesterId))
		});
		return Boolean(kelasRow);
	}
	return false;
}

export async function loadActiveSchoolKelas(sekolahId: number) {
	await ensureJurusanSchema();
	const academic = await resolveSekolahAcademicContext(sekolahId);
	return db.query.tableKelas.findMany({
		columns: { id: true, nama: true, fase: true },
		with: { jurusan: { columns: { id: true, kode: true, nama: true } } },
		where: academic.activeSemesterId
			? and(
					eq(tableKelas.sekolahId, sekolahId),
					eq(tableKelas.semesterId, academic.activeSemesterId)
				)
			: eq(tableKelas.sekolahId, sekolahId),
		orderBy: asc(tableKelas.nama)
	});
}

export async function resolveKelompokByKey(sekolahId: number, groupKey: string | null | undefined) {
	const key = groupKey?.trim();
	if (!key) return null;
	const rows = await loadActiveSchoolKelas(sekolahId);
	const kelompokList = buildKelompokKelasList(rows);
	return kelompokList.find((g) => g.key === key) ?? null;
}

export async function resolveKelompokForKelasId(sekolahId: number, kelasId: number) {
	const rows = await loadActiveSchoolKelas(sekolahId);
	const kelompokList = buildKelompokKelasList(rows);
	return kelompokList.find((g) => g.kelasIds.includes(kelasId)) ?? null;
}

export async function resolveActionTargetKelas(opts: {
	sekolahId: number;
	user: IntrakurikulerUser;
	cookies: Cookies;
	groupKey?: string | null;
	kelasId?: number | null;
}): Promise<{
	selectedGroup: KelompokKelas | null;
	targetKelasIds: number[];
	manageableKelasIds: number[];
}> {
	const academic = await resolveSekolahAcademicContext(opts.sekolahId);
	const activeSemesterId = academic.activeSemesterId;

	const explicitKelasId =
		opts.kelasId && Number.isInteger(opts.kelasId) && opts.kelasId > 0 ? opts.kelasId : null;
	if (explicitKelasId) {
		const ownedKelas = await db.query.tableKelas.findFirst({
			columns: { id: true },
			where: activeSemesterId
				? and(
						eq(tableKelas.id, explicitKelasId),
						eq(tableKelas.sekolahId, opts.sekolahId),
						eq(tableKelas.semesterId, activeSemesterId)
					)
				: and(eq(tableKelas.id, explicitKelasId), eq(tableKelas.sekolahId, opts.sekolahId))
		});
		if (!ownedKelas) {
			return { selectedGroup: null, targetKelasIds: [], manageableKelasIds: [] };
		}
		const allowed = await canManageKelasMapel(opts.user, explicitKelasId, activeSemesterId);
		return {
			selectedGroup: null,
			targetKelasIds: [explicitKelasId],
			manageableKelasIds: allowed ? [explicitKelasId] : []
		};
	}

	const key = opts.groupKey?.trim() || null;
	if (key) {
		const group = await resolveKelompokByKey(opts.sekolahId, key);
		if (!group) {
			return { selectedGroup: null, targetKelasIds: [], manageableKelasIds: [] };
		}
		if (isAdminUser(opts.user)) {
			return {
				selectedGroup: group,
				targetKelasIds: group.kelasIds,
				manageableKelasIds: group.kelasIds
			};
		}
		const managedSet = await managedWaliKelasIdSet(opts.user, opts.sekolahId, activeSemesterId);
		const manageableKelasIds = group.kelasIds.filter(
			(kId) =>
				managedSet.has(kId) ||
				(opts.user?.type === 'wali_kelas' && Number(opts.user.kelasId) === kId)
		);
		return {
			selectedGroup: group,
			targetKelasIds: group.kelasIds,
			manageableKelasIds
		};
	}

	const rawCookie = opts.cookies.get(cookieNames.ACTIVE_KELAS_ID) || null;
	const cookieKelasId = rawCookie && rawCookie !== 'semua' ? Number(rawCookie) : null;
	if (cookieKelasId && Number.isInteger(cookieKelasId) && cookieKelasId > 0) {
		const ownedKelas = await db.query.tableKelas.findFirst({
			columns: { id: true },
			where: activeSemesterId
				? and(
						eq(tableKelas.id, cookieKelasId),
						eq(tableKelas.sekolahId, opts.sekolahId),
						eq(tableKelas.semesterId, activeSemesterId)
					)
				: and(eq(tableKelas.id, cookieKelasId), eq(tableKelas.sekolahId, opts.sekolahId))
		});
		if (!ownedKelas) {
			return { selectedGroup: null, targetKelasIds: [], manageableKelasIds: [] };
		}
		const allowed = await canManageKelasMapel(opts.user, cookieKelasId, activeSemesterId);
		return {
			selectedGroup: null,
			targetKelasIds: [cookieKelasId],
			manageableKelasIds: allowed ? [cookieKelasId] : []
		};
	}

	return { selectedGroup: null, targetKelasIds: [], manageableKelasIds: [] };
}

export function resolvePageKelompok(opts: {
	daftarKelas: Array<{
		id: number;
		nama: string;
		fase?: string | null;
		jurusan?: { id?: number | null; kode?: string | null; nama?: string | null } | null;
	}>;
	requestedKey?: string | null;
	requestedKelasId?: number | null;
	activeKelasId?: number | null;
}) {
	const kelompokList = buildKelompokKelasList(opts.daftarKelas);
	const selectedGroup = resolveSelectedKelompok(kelompokList, {
		requestedKey: opts.requestedKey,
		requestedKelasId: opts.requestedKelasId,
		activeKelasId: opts.activeKelasId
	});
	return { kelompokList, selectedGroup };
}
