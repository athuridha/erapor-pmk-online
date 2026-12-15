import { error } from '@sveltejs/kit';
import { generateBulkPDF, type DocumentType } from '$lib/server/pdf/generate';
import { assertCanPreviewMuridPdf } from '$lib/server/route-utils';
import { isAuthorizedUser } from '../../../pengguna/permissions';
import { getRaporPreviewPayload } from '../../../cetak/rapor/preview-data';
import { getCoverPreviewPayload } from '../../../cetak/cover/preview-data';
import { getBiodataPreviewPayload } from '../../../cetak/biodata/preview-data';
import { getPiagamPreviewPayload } from '../../../cetak/piagam/preview-data';
import { getBukuIndukPreviewPayload } from '../../../cetak/buku-induk/preview-data';
import { getTranskripNilaiPreviewPayload } from '../../../cetak/transkrip-nilai/preview-data';

import type { RequestHandler } from './$types';

const MAX_MURID_PER_PDF = 50;

type BulkRequest = {
	docType: DocumentType;
	muridIds: number[];
	kelasId?: number;
	tpMode?: string;
	criteria?: { kritCukup: number; kritBaik: number };
	template?: '1' | '2';
	docLabel?: string;
	kelasLabel?: string;
	bgLogo?: boolean;
	showPkl?: boolean;
	raporPeriode?: string;
	transkripMode?: 'ringkas' | 'rinci';
	nomorTranskrip?: string;
	tanggalTranskrip?: string;
};

async function fetchStudentData(
	locals: App.Locals,
	body: BulkRequest,
	muridId: number,
	origin: string
): Promise<Record<string, unknown>> {
	const url = new URL(origin);
	url.searchParams.set('murid_id', String(muridId));
	if (body.kelasId) url.searchParams.set('kelas_id', String(body.kelasId));
	if (body.tpMode === 'compact') url.searchParams.set('full_tp', 'compact');
	if (body.criteria) {
		url.searchParams.set('krit_cukup', String(body.criteria.kritCukup));
		url.searchParams.set('krit_baik', String(body.criteria.kritBaik));
	}
	if (body.bgLogo) url.searchParams.set('bg_logo', '1');
	if (typeof body.showPkl === 'boolean') {
		url.searchParams.set('show_pkl', body.showPkl ? '1' : '0');
	}
	if (body.raporPeriode) url.searchParams.set('rapor_periode', body.raporPeriode);
	if (body.transkripMode) url.searchParams.set('mode', body.transkripMode);
	if (body.nomorTranskrip) url.searchParams.set('nomor_transkrip', body.nomorTranskrip);
	if (body.tanggalTranskrip) url.searchParams.set('tanggal_transkrip', body.tanggalTranskrip);

	await assertCanPreviewMuridPdf(locals, url);

	switch (body.docType) {
		case 'rapor': {
			const p = await getRaporPreviewPayload({ locals, url });
			return p.raporData as unknown as Record<string, unknown>;
		}
		case 'cover': {
			const p = await getCoverPreviewPayload({ locals, url });
			return p.coverData as unknown as Record<string, unknown>;
		}
		case 'biodata': {
			const p = await getBiodataPreviewPayload({ locals, url });
			return p.biodataData as unknown as Record<string, unknown>;
		}
		case 'piagam': {
			const p = await getPiagamPreviewPayload({ locals, url });
			return p.piagamData as unknown as Record<string, unknown>;
		}
		case 'buku-induk': {
			const p = await getBukuIndukPreviewPayload({ locals, url });
			return p.bukuIndukData as unknown as Record<string, unknown>;
		}
		case 'transkrip-nilai': {
			const p = await getTranskripNilaiPreviewPayload({ locals, url });
			return p.transkripData as unknown as Record<string, unknown>;
		}
		default:
			throw error(400, `Unknown document type: ${body.docType}`);
	}
}

export const POST = (async ({ locals, request, url }) => {
	if (!locals.user) {
		throw error(401, 'Silakan login terlebih dahulu.');
	}
	if (!isAuthorizedUser(['cetak_dokumen'], locals.user)) {
		throw error(403, 'Anda tidak memiliki izin mencetak dokumen.');
	}

	const body: BulkRequest = await request.json();

	if (!body.docType || !Array.isArray(body.muridIds) || body.muridIds.length === 0) {
		throw error(400, 'Parameter docType dan muridIds wajib diisi.');
	}
	if (body.muridIds.length > MAX_MURID_PER_PDF) {
		throw error(
			400,
			`Maksimal ${MAX_MURID_PER_PDF} murid untuk satu file PDF. Pilih satu kelas atau cetak per bagian.`
		);
	}
	if (!body.muridIds.every((id) => Number.isSafeInteger(id) && id > 0)) {
		throw error(400, 'Daftar murid tidak valid.');
	}

	const allData = await Promise.all(
		body.muridIds.map((muridId) => fetchStudentData(locals, body, muridId, url.origin))
	);

	const items = allData.map((data) => ({
		docType: body.docType,
		data,
		template: body.template
	}));

	const pdfBuffer = await generateBulkPDF(items, locals);

	const docLabel = body.docLabel || body.docType;
	const kelasLabel = body.kelasLabel || 'Semua-Kelas';
	const filename = `${docLabel}-${kelasLabel}-${body.muridIds.length}murid.pdf`;

	return new Response(new Blob([pdfBuffer as unknown as BlobPart], { type: 'application/pdf' }), {
		headers: {
			'Content-Disposition': `attachment; filename="${filename}"`,
			'Cache-Control': 'private, no-store'
		}
	});
}) satisfies RequestHandler;
