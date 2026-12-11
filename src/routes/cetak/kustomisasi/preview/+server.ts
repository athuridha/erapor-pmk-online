import { error } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import {
	DOKUMEN_CETAK,
	normalisasiCustomCetak,
	type DokumenCetak
} from '$lib/server/cetak/customization';
import { loadCustomCetakForPrint, requirePrintEditor } from '$lib/server/cetak/personal-customization';
import { generatePDF } from '$lib/server/pdf/generate';
import { assertCanPreviewMuridPdf } from '$lib/server/route-utils';
import { getBiodataPreviewPayload } from '../../biodata/preview-data';
import { getCoverPreviewPayload } from '../../cover/preview-data';
import { getPiagamPreviewPayload } from '../../piagam/preview-data';
import { getRaporPreviewPayload } from '../../rapor/preview-data';
import { getBukuIndukPreviewPayload } from '../../buku-induk/preview-data';
import { getTranskripNilaiPreviewPayload } from '../../transkrip-nilai/preview-data';
import { loadRaporProgramUnggulan } from '../../rapor-program-unggulan.pdf/preview-data';
import { loadDaftarHadirRapor } from '../../daftar-hadir-rapor.pdf/preview-data';

type PreviewContext = { locals: App.Locals; url: URL };

const loadDocument = {
	cover: async (context: PreviewContext) => (await getCoverPreviewPayload(context)).coverData,
	biodata: async (context: PreviewContext) => (await getBiodataPreviewPayload(context)).biodataData,
	rapor: async (context: PreviewContext) => (await getRaporPreviewPayload(context)).raporData,
	piagam: async (context: PreviewContext) => (await getPiagamPreviewPayload(context)).piagamData,
	'buku-induk': async (context: PreviewContext) =>
		(await getBukuIndukPreviewPayload(context)).bukuIndukData,
	'transkrip-nilai': async (context: PreviewContext) =>
		(await getTranskripNilaiPreviewPayload(context)).transkripData,
	'daftar-hadir-rapor': async (context: PreviewContext) =>
		(await loadDaftarHadirRapor(context)).data,
	'rapor-program-unggulan': async (context: PreviewContext) => ({
		items: (await loadRaporProgramUnggulan({ ...context, previewOne: true })).items
	})
};

export const POST: RequestHandler = async ({ request, locals, url }) => {
	const owner = requirePrintEditor(locals);

	const body = (await request.json().catch(() => null)) as {
		doc?: DokumenCetak;
		muridId?: number;
		programId?: number;
		kelasId?: number;
		template?: '1' | '2';
		raporPeriode?: 'ras' | 'rts';
		watermark?: boolean;
		custom?: Record<string, unknown>;
	} | null;
	const doc = body?.doc;
	if (!doc || !DOKUMEN_CETAK.includes(doc)) error(400, 'Pilih dokumen untuk pratinjau.');
	const previewUrl = new URL(url.origin);
	previewUrl.searchParams.set('bg_logo', body?.watermark === false ? '0' : '1');
	previewUrl.searchParams.set('rapor_periode', body?.raporPeriode === 'rts' ? 'rts' : 'ras');
	if (doc === 'rapor-program-unggulan') {
		const id = body?.programId;
		if (!id || !Number.isInteger(id) || id < 0) error(400, 'Pilih program untuk pratinjau.');
		previewUrl.searchParams.set('program', String(id));
	} else if (doc === 'daftar-hadir-rapor') {
		const id = body?.kelasId;
		if (!id || !Number.isInteger(id) || id < 0) error(400, 'Pilih kelas untuk pratinjau.');
		previewUrl.searchParams.set('kelas_id', String(id));
		previewUrl.searchParams.set('periode', body?.raporPeriode === 'rts' ? 'rts' : 'ras');
	} else {
		const id = body?.muridId;
		if (!id || !Number.isInteger(id) || id < 0) error(400, 'Pilih murid untuk pratinjau.');
		previewUrl.searchParams.set('murid_id', String(id));
		await assertCanPreviewMuridPdf(locals, previewUrl);
	}

	const [data, saved] = await Promise.all([
		loadDocument[doc]({ locals, url: previewUrl }),
		loadCustomCetakForPrint(locals, doc)
	]);
	const draft = body?.custom
		? normalisasiCustomCetak({ ...body.custom, gambar: saved.gambar })
		: saved;
	const template = body?.template === '2' ? '2' : '1';
	const bytes = await generatePDF(
		doc,
		data as unknown as Record<string, unknown>,
		template,
		{ custom: draft, explicitDraft: !owner && Boolean(body?.custom) }
	);

	return new Response(new Blob([bytes as BlobPart]).stream(), {
		headers: {
			'Content-Type': 'application/pdf',
			'Content-Disposition': 'inline',
			'Cache-Control': 'private, no-store'
		}
	});
};
