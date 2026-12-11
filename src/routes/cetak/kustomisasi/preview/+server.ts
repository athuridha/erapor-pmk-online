import { error } from '@sveltejs/kit';
import { normalisasiCustomCetak } from '$lib/server/cetak/customization';
import {
	loadCustomCetakForPrint,
	printDocument,
	requirePrintEditor
} from '$lib/server/cetak/personal-customization';
import { createPrintSample } from '$lib/server/cetak/print-sample';
import { generatePDF } from '$lib/server/pdf/generate';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async ({ request, locals }) => {
	const owner = requirePrintEditor(locals);
	const body = (await request.json().catch(() => null)) as {
		doc?: unknown;
		template?: '1' | '2';
		raporPeriode?: 'ras' | 'rts';
		watermark?: boolean;
		custom?: Record<string, unknown>;
	} | null;
	const doc = printDocument(body?.doc);
	if (!doc) error(400, 'Pilih dokumen untuk pratinjau.');

	const saved = await loadCustomCetakForPrint(locals, doc);
	const draft = body?.custom
		? normalisasiCustomCetak({ ...body.custom, gambar: saved.gambar })
		: saved;
	const template = body?.template === '2' ? '2' : '1';
	const data = await createPrintSample({
		doc,
		sekolah: locals.sekolah!,
		template,
		raporPeriode: body?.raporPeriode === 'rts' ? 'rts' : 'ras',
		showBgLogo: body?.watermark !== false,
		custom: draft
	});
	const bytes = await generatePDF(doc, data, template, {
		custom: draft,
		explicitDraft: !owner && Boolean(body?.custom)
	});

	return new Response(new Blob([bytes as BlobPart]).stream(), {
		headers: {
			'Content-Type': 'application/pdf',
			'Content-Disposition': 'inline',
			'Cache-Control': 'private, no-store'
		}
	});
};
