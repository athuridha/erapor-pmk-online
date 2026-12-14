import { error, type RequestEvent } from '@sveltejs/kit';
import { generatePDF } from '$lib/server/pdf/generate';
import { buildUrl } from '$lib/server/pdf/request-params';
import { assertCanPreviewMuridPdf, assertKelasParamAccess } from '$lib/server/route-utils';
import { getRaporPreviewPayload } from './preview-data';

function validOptions(params: URLSearchParams) {
	if (!params.has('murid_id') || params.toString().length > 512) return false;
	for (const [key, value] of params) {
		switch (key) {
			case 'murid_id':
			case 'kelas_id':
				if (!/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(Number(value))) return false;
				break;
			case 'krit_cukup':
			case 'krit_baik':
				if (!/^\d+(\.\d+)?$/.test(value) || Number(value) > 100) return false;
				break;
			case 'show_pkl':
			case 'bg_logo':
				if (value !== '0' && value !== '1') return false;
				break;
			case 'full_tp':
				if (!['desc', 'full-desc', 'compact'].includes(value)) return false;
				break;
			case 'rapor_periode':
				if (value !== 'rts' && value !== 'ras') return false;
				break;
			default:
				return false;
		}
	}
	return true;
}

export async function parseRaporRequest(event: RequestEvent) {
	if (event.url.search) error(400, 'Kirim pengaturan rapor melalui formulir Cetak.');
	const url = await buildUrl(event.request, event.url);
	if (!validOptions(url.searchParams)) error(400, 'Pengaturan cetak rapor tidak valid.');
	await assertKelasParamAccess(event, url.searchParams);
	await assertCanPreviewMuridPdf(event.locals, url);
	return url;
}

export async function renderRapor(locals: App.Locals, url: URL) {
	const payload = await getRaporPreviewPayload({ locals, url });
	const pdfBuffer = await generatePDF(
		'rapor',
		payload.raporData as unknown as Record<string, unknown>,
		undefined,
		{ locals }
	);

	const filename = `Rapor_${payload.raporData?.murid?.nama || 'dokumen'}_${payload.raporData?.periode?.tahunPelajaran || ''}_${payload.raporData?.periode?.semester || ''}.pdf`;
	return { pdfBuffer, filename, murid: payload.raporData.murid };
}
