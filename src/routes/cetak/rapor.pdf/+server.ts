import { getRaporPreviewPayload } from '../rapor/preview-data';
import { assertCanPreviewMuridPdf, assertKelasParamAccess } from '$lib/server/route-utils';
import { generatePDF } from '$lib/server/pdf/generate';
import { buildUrl } from '$lib/server/pdf/request-params';
import { decryptRaporParams, encryptRaporParams } from '$lib/server/pdf/rapor-token';
import { contentDispositionForFilename } from '$lib/server/http';
import { error } from '@sveltejs/kit';
import type { RequestHandler } from './$types';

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

export const POST: RequestHandler = async (event) => {
	if (event.url.search) error(400, 'Kirim pengaturan rapor melalui formulir Cetak.');
	const url = await buildUrl(event.request, event.url);
	if (!validOptions(url.searchParams)) error(400, 'Pengaturan cetak rapor tidak valid.');
	await assertKelasParamAccess(event, url.searchParams);
	await assertCanPreviewMuridPdf(event.locals, url);
	const token = encryptRaporParams(event.locals, url.searchParams);
	return new Response(null, {
		status: 303,
		headers: { Location: `/cetak/rapor.pdf?token=${token}` }
	});
};

export const GET: RequestHandler = async (event) => {
	const { locals } = event;
	const params = event.url.searchParams;
	const query = params.size === 1 ? decryptRaporParams(locals, params.get('token')) : null;
	if (!query) {
		error(400, 'Tautan rapor tidak valid atau sudah kedaluwarsa. Buka kembali melalui menu Cetak.');
	}
	const url = new URL(event.url);
	url.search = query;
	await assertKelasParamAccess(event, url.searchParams);
	await assertCanPreviewMuridPdf(locals, url);

	const payload = await getRaporPreviewPayload({ locals, url });
	const pdfBuffer = await generatePDF(
		'rapor',
		payload.raporData as unknown as Record<string, unknown>,
		undefined,
		{ locals }
	);

	const filename = `Rapor_${payload.raporData?.murid?.nama || 'dokumen'}_${payload.raporData?.periode?.tahunPelajaran || ''}_${payload.raporData?.periode?.semester || ''}.pdf`;

	return new Response(new Blob([pdfBuffer as BlobPart], { type: 'application/pdf' }), {
		headers: {
			'Content-Disposition': contentDispositionForFilename(filename)
		}
	});
};
