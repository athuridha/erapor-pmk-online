import { getCoverPreviewPayload } from '../cover/preview-data';
import { assertCanPreviewMuridPdf } from '$lib/server/route-utils';
import { generatePDF } from '$lib/server/pdf/generate';
import { buildUrl } from '$lib/server/pdf/request-params';
import { contentDispositionForFilename } from '$lib/server/http';
import type { RequestHandler } from './$types';

async function handle({ locals, url }: { locals: App.Locals; url: URL }) {
	await assertCanPreviewMuridPdf(locals, url);
	const payload = await getCoverPreviewPayload({ locals, url });
	const pdfBuffer = await generatePDF(
		'cover',
		payload.coverData as unknown as Record<string, unknown>,
		undefined,
		{ locals }
	);

	return new Response(new Blob([pdfBuffer as BlobPart], { type: 'application/pdf' }), {
		headers: {
			'Content-Disposition': contentDispositionForFilename(
				`Cover_Rapor_${payload.coverData?.murid?.nama || 'dokumen'}.pdf`
			),
			'Cache-Control': 'no-store, no-cache, must-revalidate'
		}
	});
}

export const GET = (async (event) => handle(event)) satisfies RequestHandler;
export const POST = (async (event) => {
	const url = await buildUrl(event.request, event.url);
	return handle({ locals: event.locals, url });
}) satisfies RequestHandler;
