import { loadRiwayatMuridForCetak } from '$lib/server/cetak/riwayat-murid';
import { formatTanggal } from '$lib/server/pdf/preview-utils';
import type { TranskripNilaiPrintData } from '$lib/server/pdf/templates/transkrip-nilai';

function formatTanggalTranskripInput(raw: string | null): string | undefined {
	const cleaned = raw?.trim() ?? '';
	if (!cleaned) return undefined;
	if (/^\d{4}-\d{2}-\d{2}$/.test(cleaned)) {
		return formatTanggal(cleaned);
	}
	return cleaned;
}

export async function getTranskripNilaiPreviewPayload({
	locals,
	url
}: {
	locals: App.Locals;
	url: URL;
}) {
	const base = await loadRiwayatMuridForCetak({ locals, url });
	const modeParam = url.searchParams.get('mode');
	const mode: 'ringkas' | 'rinci' = modeParam === 'rinci' ? 'rinci' : 'ringkas';
	const nomorTranskrip = url.searchParams.get('nomor_transkrip')?.trim() || undefined;
	const tanggalTranskrip = formatTanggalTranskripInput(url.searchParams.get('tanggal_transkrip'));

	const transkripData: TranskripNilaiPrintData = {
		...base,
		mode,
		nomorTranskrip,
		tanggalTranskrip
	};

	return {
		transkripData,
		showBgLogo: base.showBgLogo
	};
}
