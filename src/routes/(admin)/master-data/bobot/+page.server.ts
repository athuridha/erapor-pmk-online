import { bacaBobotRapor } from '$lib/penilaian-merdeka';
import { readStsPlan } from '$lib/penilaian-sts';
import { fail, redirect } from '@sveltejs/kit';
import { isAdminUser } from '../../../pengguna/permissions';
import { aturMapelKosong, pengaturanMerdeka } from '$lib/server/bobot-merdeka';

export async function load({ locals }) {
	if (!locals.user) throw redirect(303, '/login');
	if (!isAdminUser(locals.user)) throw redirect(303, '/forbidden?required=admin');
	if (!locals.sekolah?.id) throw redirect(303, '/');
	return { sekolahNama: locals.sekolah.nama, ...(await pengaturanMerdeka(locals.sekolah.id)) };
}
export const actions = {
	async simpanBobot({ request, locals }) {
		if (!locals.user || !isAdminUser(locals.user))
			return fail(403, { fail: 'Hanya admin yang dapat mengatur bobot sekolah.' });
		const body = await request.formData();
		const plan = readStsPlan(body.get('pengaturanSts'));
		if (plan === undefined || plan?.tpIds != null)
			return fail(400, { fail: 'Gunakan semua TP dan pastikan total bobot setiap periode 100%.' });
		const result = await aturMapelKosong(
			locals,
			Number(body.get('semesterId')),
			plan ? null : bacaBobotRapor(body),
			plan
		);
		return (
			result ??
			fail(400, {
				fail: 'Periksa semester aktif dan pastikan total bobot setiap periode 100%.'
			})
		);
	}
};
