import db from '$lib/server/db/index.js';
import { tableAuthUser } from '$lib/server/db/schema';
import { error } from '@sveltejs/kit';
import { eq } from 'drizzle-orm';
import { invalidateSessionCache } from '$lib/server/auth';
import { authority } from '../utils.server.js';
import { defaultPermissionsByType, isFullAdmin, userPermissions } from '../permissions';

const u = tableAuthUser;
const VALID_PERMISSION_KEYS = new Set<string>(userPermissions);

function assertCanManageTargetUser(
	actor: App.Locals['user'] | undefined,
	target: {
		type: string;
		operatorLevel?: string | null;
		roles?: unknown;
		sekolahId?: number | null;
	}
) {
	if (isFullAdmin(actor)) return;
	const targetRoles = Array.isArray(target.roles) ? target.roles : [];
	if (
		target.type === 'admin' ||
		target.operatorLevel === 'admin' ||
		targetRoles.includes('admin')
	) {
		error(403, 'Anda tidak berwenang mengelola akun admin global.');
	}
	if (!actor?.sekolahId || target.sekolahId !== actor.sekolahId) {
		error(403, 'Anda tidak berwenang mengelola pengguna sekolah lain.');
	}
}

export async function load({ params, locals }) {
	authority('user_detail');

	const targetId = +params.id;
	if (!Number.isInteger(targetId) || targetId <= 0) error(400, 'ID pengguna tidak valid');

	const [userDetail] = await db
		.select({
			id: u.id,
			username: u.username,
			type: u.type,
			operatorLevel: u.operatorLevel,
			roles: u.roles,
			sekolahId: u.sekolahId,
			permissions: u.permissions,
			createdAt: u.createdAt
		})
		.from(u)
		.where(eq(u.id, targetId));
	if (!userDetail) error(404, `Data pengguna tidak ditemukan`);
	assertCanManageTargetUser(locals.user, userDetail);

	return { meta: { title: 'Pengaturan Izin Pengguna' }, userDetail };
}

export const actions = {
	set_permissions: async ({ params, request, locals }) => {
		authority('user_set_permissions');

		const targetId = +params.id;
		if (!Number.isInteger(targetId) || targetId <= 0) error(400, 'ID pengguna tidak valid');

		const [target] = await db
			.select({
				id: u.id,
				type: u.type,
				operatorLevel: u.operatorLevel,
				roles: u.roles,
				sekolahId: u.sekolahId
			})
			.from(u)
			.where(eq(u.id, targetId));
		if (!target) error(404, `Data pengguna tidak ditemukan`);
		assertCanManageTargetUser(locals.user, target);

		const permissions = <UserPermission[]>(
			Array.from((await request.formData()).keys()).filter((key) =>
				VALID_PERMISSION_KEYS.has(key)
			)
		);
		await db.update(u).set({ permissions }).where(eq(u.id, targetId));
		invalidateSessionCache(targetId);
		// Return the updated permissions so the client can update UI without a full reload
		return { message: `Izin pengguna berhasil diperbarui`, permissions };
	},
	reset_permissions: async ({ params, locals }) => {
		authority('user_set_permissions');

		const targetId = +params.id;
		if (!Number.isInteger(targetId) || targetId <= 0) error(400, 'ID pengguna tidak valid');

		const [target] = await db
			.select({
				id: u.id,
				type: u.type,
				operatorLevel: u.operatorLevel,
				roles: u.roles,
				sekolahId: u.sekolahId
			})
			.from(u)
			.where(eq(u.id, targetId));
		if (!target) error(404, `Data pengguna tidak ditemukan`);
		assertCanManageTargetUser(locals.user, target);

		// Admin tidak punya default — izinnya tidak relevan (selalu full akses).
		// Untuk non-admin, kembalikan ke set default sesuai tipe akun.
		const permissions = defaultPermissionsByType[target.type] ?? [];
		await db.update(u).set({ permissions }).where(eq(u.id, target.id));
		invalidateSessionCache(target.id);
		return {
			message: `Izin pengguna direset ke default (${target.type})`,
			permissions
		};
	}
};
