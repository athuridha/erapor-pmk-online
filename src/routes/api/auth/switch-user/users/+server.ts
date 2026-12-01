import { json, error } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import db from '$lib/server/db';
import { tableAuthUser, tablePegawai, tableKelas } from '$lib/server/db/schema';
import { sql, eq, and, ne } from 'drizzle-orm';
import { isAdminUser, isFullAdmin } from '../../../../pengguna/permissions';

export const GET: RequestHandler = async ({ url, locals }) => {
	const currentUser = locals.user;
	const impersonator = locals.impersonator;
	const actor = impersonator ?? currentUser;

	// Hanya boleh diakses bila akun saat ini adalah admin atau sedang dalam mode switch dari admin
	const hasAccess = isAdminUser(currentUser) || (impersonator && isAdminUser(impersonator));
	if (!hasAccess || !actor) {
		throw error(403, 'Hanya admin yang dapat melihat daftar pengguna switch akun.');
	}

	const q = url.searchParams.get('q')?.trim().toLowerCase() || '';

	const u = tableAuthUser;
	const fullAdmin = isFullAdmin(actor);
	const conditions = [];
	if (q) {
		conditions.push(
			sql`lower(${u.username}) like ${'%' + q + '%'} or lower(coalesce(${u.namaLengkap}, ${tablePegawai.nama}, '')) like ${'%' + q + '%'}`
		);
	}
	if (!fullAdmin) {
		if (actor.sekolahId) {
			conditions.push(eq(u.sekolahId, actor.sekolahId));
		} else {
			conditions.push(sql`1 = 0`);
		}
		conditions.push(ne(u.type, 'admin'));
		conditions.push(sql`coalesce(${u.operatorLevel}, '') != 'admin'`);
		conditions.push(
			sql`not exists (select 1 from json_each(coalesce(${u.roles}, '[]')) where value = 'admin')`
		);
	}

	const users = await db
		.select({
			id: u.id,
			username: u.username,
			namaLengkap: u.namaLengkap,
			type: u.type,
			pegawaiId: u.pegawaiId,
			pegawaiName: tablePegawai.nama,
			kelasId: u.kelasId,
			kelasName: tableKelas.nama
		})
		.from(u)
		.leftJoin(tablePegawai, eq(u.pegawaiId, tablePegawai.id))
		.leftJoin(tableKelas, eq(u.kelasId, tableKelas.id))
		.where(conditions.length ? and(...conditions) : undefined)
		.orderBy(u.id)
		.limit(100);

	const roleLabel: Record<string, string> = {
		admin: 'Admin',
		kepala_sekolah: 'Kepala Sekolah',
		wali_kelas: 'Wali Kelas',
		wali_asuh: 'Wali Asuh',
		pembina_eskul: 'Pembina Eskul',
		user: 'Guru'
	};

	return json({
		success: true,
		users: users.map((user) => ({
			id: user.id,
			username: user.username,
			fullName: user.namaLengkap || user.pegawaiName || user.username,
			role: user.type,
			roleLabel: roleLabel[user.type] ?? user.type,
			kelasName: user.kelasName ?? null
		}))
	});
};
