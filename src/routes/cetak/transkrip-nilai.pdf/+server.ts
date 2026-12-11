import type { RequestHandler } from './$types';
import { generatePDF } from '$lib/server/pdf/generate';
import { getTranskripNilaiPreviewPayload } from '../transkrip-nilai/preview-data';
import { assertCanPreviewMuridPdf } from '$lib/server/route-utils';
import { buildUrl } from '$lib/server/pdf/request-params';

async function handle({ locals, url }: { locals: App.Locals; url: URL }) {
	await assertCanPreviewMuridPdf(locals, url);
	const payload = await getTranskripNilaiPreviewPayload({ locals, url });
	const pdfBuffer = await generatePDF(
		'transkrip-nilai',
		payload.transkripData as unknown as Record<string, unknown>,
		undefined,
		{ locals }
	);
	const safeName =
		(payload.transkripData?.murid?.nama || 'murid').trim().replace(/[^a-zA-Z0-9._-]+/g, '_') ||
		'murid';
	const filename = `Transkrip_Nilai_${safeName}.pdf`;

	return new Response(new Blob([pdfBuffer as BlobPart], { type: 'application/pdf' }), {
		headers: {
			'Content-Disposition': `inline; filename="${filename}"`,
			'Cache-Control': 'no-store, no-cache, must-revalidate'
		}
	});
}

export const GET = (async (event) => handle(event)) satisfies RequestHandler;

export const POST = (async (event) => {
	const url = await buildUrl(event.request, event.url);
	return handle({ locals: event.locals, url });
}) satisfies RequestHandler;
