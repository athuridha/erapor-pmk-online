import type { RequestEvent, RequestHandler } from './$types';
import { generatePDF } from '$lib/server/pdf/generate';
import { buildUrl } from '$lib/server/pdf/request-params';
import { loadRaporProgramUnggulan } from './preview-data';

async function handle({ locals, url }: Pick<RequestEvent, 'locals' | 'url'>) {
	const { items, filename } = await loadRaporProgramUnggulan({ locals, url });
	return pdfResponse(await generatePDF('rapor-program-unggulan', { items }, undefined, { locals }), filename, url);
}

function pdfResponse(bytes: Uint8Array, filename: string, url: URL) {
	const disposition = url.searchParams.get('download') === '1' ? 'attachment' : 'inline';
	return new Response(new Blob([bytes as BlobPart], { type: 'application/pdf' }), {
		headers: {
			'Content-Type': 'application/pdf',
			'Content-Disposition': disposition + '; filename="' + filename + '"',
			'Cache-Control': 'no-store, no-cache, must-revalidate'
		}
	});
}

export const GET: RequestHandler = handle;
export const POST: RequestHandler = async (event) => handle({
	...event,
	url: await buildUrl(event.request, event.url)
});
