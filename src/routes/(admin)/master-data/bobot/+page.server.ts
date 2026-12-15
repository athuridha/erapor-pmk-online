import { bacaBobotRapor } from '$lib/penilaian-merdeka';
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
		const result = await aturMapelKosong(
			locals,
			Number(body.get('semesterId')),
			bacaBobotRapor(body)
		);
		return (
			result ??
			fail(400, {
				fail: 'Periksa semester aktif dan pastikan total bobot F, S, dan AS adalah 100%.'
			})
		);
	}
};
