import { loadRiwayatMuridForCetak } from '$lib/server/cetak/riwayat-murid';

export async function getBukuIndukPreviewPayload({
	locals,
	url
}: {
	locals: App.Locals;
	url: URL;
}) {
	const data = await loadRiwayatMuridForCetak({ locals, url });
	return {
		bukuIndukData: data,
		showBgLogo: data.showBgLogo
	};
}
