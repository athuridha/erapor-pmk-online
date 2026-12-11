import type { RequestEvent, RequestHandler } from './$types';
import { generatePDF } from '$lib/server/pdf/generate';
import { buildUrl } from '$lib/server/pdf/request-params';
import { loadDaftarHadirRapor } from './preview-data';

async function handle({ locals, url, cookies }: Pick<RequestEvent, 'locals' | 'url' | 'cookies'>) {
	const { data, filename } = await loadDaftarHadirRapor({ locals, url, cookies });
	return pdfResponse(await generatePDF('daftar-hadir-rapor', data as unknown as Record<string, unknown>, undefined, { locals }), filename, url);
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
