import { fail, redirect } from '@sveltejs/kit';
import { loadCustomCetak, simpanCustomCetak } from '$lib/server/cetak/customization';
import { isAdminUser } from '../../pengguna/permissions';

export function load({ url }) {
	const params = new URLSearchParams(url.searchParams);
	params.set('doc', 'rapor-pkl');
	throw redirect(307, `/cetak?${params.toString()}`);
}

export const actions = {
	togglePklDiRapor: async ({ request, locals }) => {
		if (!locals.user || !isAdminUser(locals.user)) {
			return fail(403, {
				fail: 'Hanya admin atau kepala sekolah yang dapat mengubah pengaturan ini.'
			});
		}
		const formData = await request.formData();
		const tampilkanPkl = formData.get('tampilkanPkl') === '1';
		const custom = await loadCustomCetak();
		await simpanCustomCetak({
			...custom,
			teks: {
				...custom.teks,
				tampilkanPkl
			}
		});
		return {
			success: true,
			tampilkanPkl,
			message: tampilkanPkl
				? 'Nilai PKL akan ikut dicetak di rapor reguler.'
				: 'Nilai PKL disembunyikan dari rapor reguler.'
		};
	}
};
