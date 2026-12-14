import { parseRaporRequest, renderRapor } from '../rapor/print.server';
import { assertCanPreviewMuridPdf, assertKelasParamAccess } from '$lib/server/route-utils';
import { decryptRaporParams, encryptRaporParams } from '$lib/server/pdf/rapor-token';
import { contentDispositionForFilename } from '$lib/server/http';
import { error } from '@sveltejs/kit';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async (event) => {
	const url = await parseRaporRequest(event);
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

	const { pdfBuffer, filename } = await renderRapor(locals, url);

	return new Response(new Blob([pdfBuffer as BlobPart], { type: 'application/pdf' }), {
		headers: {
			'Content-Disposition': contentDispositionForFilename(filename)
		}
	});
};
