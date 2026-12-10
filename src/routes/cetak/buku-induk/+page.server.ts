import { redirect } from '@sveltejs/kit';
import { loadCustomCetak } from '$lib/server/cetak/customization';
import { buildKelasContext, fetchMuridList } from '$lib/server/route-utils';
import { isAdminUser, isAuthorizedUser } from '../../pengguna/permissions';

export async function load({ locals, url, depends, parent }) {
	depends('app:cetak');

	if (!locals.user) throw redirect(303, '/login');

	const parentData = await parent();
	const meta = { title: 'Buku Induk Peserta Didik' } satisfies PageMeta;
	const activeModul = (parentData as { activeModul?: string }).activeModul;
	const authorized =
		(isAdminUser(locals.user) || isAuthorizedUser(['cetak_dokumen'], locals.user)) &&
		activeModul !== 'guru';

	const [{ sekolahId, kelasId, kelasIds, academicContext }, customCetak] = await Promise.all([
		buildKelasContext(locals, parentData, url),
		loadCustomCetak()
	]);

	const kelasAktifLabel =
		kelasId != null
			? ((parentData as { kelasAktif?: { nama?: string | null } | null }).kelasAktif?.nama ?? null)
			: null;

	if (!authorized || !sekolahId || !kelasIds.length) {
		return {
			meta,
			authorized,
			academicContext,
			kelasId,
			kelasAktifLabel,
			daftarMurid: [],
			defaultShowWatermark: customCetak.teks.tampilkanWatermark
		};
	}

	const daftarMurid = await fetchMuridList(sekolahId, kelasId, kelasIds);

	return {
		meta,
		authorized,
		academicContext,
		kelasId,
		kelasAktifLabel,
		daftarMurid,
		defaultShowWatermark: customCetak.teks.tampilkanWatermark
	};
}
