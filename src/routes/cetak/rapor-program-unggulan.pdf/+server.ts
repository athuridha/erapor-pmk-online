import type { RequestEvent, RequestHandler } from './$types';
import { pdfResponse } from '$lib/server/pdf/response';
import { generatePDF } from '$lib/server/pdf/generate';
import { buildUrl } from '$lib/server/pdf/request-params';
import { loadRaporProgramUnggulan } from './preview-data';

async function handle({ locals, url }: Pick<RequestEvent, 'locals' | 'url'>) {
	const { items, filename } = await loadRaporProgramUnggulan({ locals, url });
	const bytes = await generatePDF('rapor-program-unggulan', { items }, undefined, { locals });
	return pdfResponse(
		bytes,
		filename,
		url.searchParams.get('download') === '1' ? 'attachment' : 'inline'
	);
}

export const GET: RequestHandler = handle;
export const POST: RequestHandler = async (event) =>
	handle({
		...event,
		url: await buildUrl(event.request, event.url)
	});
