import { error, json } from '@sveltejs/kit';
import { and, asc, eq } from 'drizzle-orm';
import type { RequestHandler } from './$types';
import db from '$lib/server/db';
import { resolveSekolahAcademicContext } from '$lib/server/db/academic';
import { tableMurid } from '$lib/server/db/schema';
import { canAccessKelas } from '$lib/server/kelas-akses';
import { renderHTMLWithCustom } from '$lib/server/pdf/generate';
import { renderPaginatedHTML } from '$lib/server/pdf/pagedpdf';
import {
	loadCustomCetak,
	normalisasiCustomCetak,
	type CustomCetak
} from '$lib/server/cetak/customization';
import { getBiodataPreviewPayload } from '../../biodata/preview-data';
import { getCoverPreviewPayload } from '../../cover/preview-data';
import { getPiagamPreviewPayload } from '../../piagam/preview-data';
import { getRaporPreviewPayload } from '../../rapor/preview-data';
import { getBukuIndukPreviewPayload } from '../../buku-induk/preview-data';
import { getTranskripNilaiPreviewPayload } from '../../transkrip-nilai/preview-data';
import { isAdminUser } from '../../../pengguna/permissions';

type Dokumen = 'cover' | 'biodata' | 'rapor' | 'piagam' | 'buku-induk' | 'transkrip-nilai';

function pastikanAdmin(loci: App.Locals) {
	const user = loci.user as { type?: string } | null;
	if (!user || !isAdminUser(user)) {
		throw error(403, 'Kustomisasi cetak hanya bisa diubah admin dan kepala sekolah.');
	}
}

/**
 * Preview langsung (HTML) dari dokumen cetak dengan pengaturan kustom yang
 * belum disimpan. Dipakai halaman Kustomisasi untuk live preview.
 */
export const POST = (async ({ request, locals, url }) => {
	pastikanAdmin(locals);

	const sekolahId = locals.sekolah?.id;
	if (!sekolahId) {
		throw error(404, 'Sekolah tidak ditemukan.');
	}

	const body = (await request.json().catch(() => ({}))) as {
		doc?: string;
		muridId?: number;
		template?: '1' | '2';
		custom?: CustomCetak;
	};

	const doc = (body.doc ?? 'rapor') as Dokumen;
	if (!['cover', 'biodata', 'rapor', 'piagam', 'buku-induk', 'transkrip-nilai'].includes(doc)) {
		throw error(400, 'Dokumen tidak dikenal.');
	}

	const [academicContext, storedCustom] = await Promise.all([
		resolveSekolahAcademicContext(sekolahId),
		loadCustomCetak()
	]);
	const activeSemesterId = locals.activeSemesterId ?? academicContext.activeSemesterId;

	let muridId: number;
	if (body.muridId == null) {
		const sampleMurid = await db.query.tableMurid.findFirst({
			columns: { id: true },
			where: activeSemesterId
				? and(eq(tableMurid.sekolahId, sekolahId), eq(tableMurid.semesterId, activeSemesterId))
				: eq(tableMurid.sekolahId, sekolahId),
			orderBy: asc(tableMurid.nama)
		});
		if (!sampleMurid) {
			throw error(400, 'Pilih satu murid untuk preview.');
		}
		muridId = sampleMurid.id;
	} else {
		muridId = Number(body.muridId);
		if (!Number.isInteger(muridId) || muridId <= 0) {
			throw error(400, 'Pilih satu murid untuk preview.');
		}
	}

	const murid = await db.query.tableMurid.findFirst({
		columns: { id: true, kelasId: true, semesterId: true },
		where: and(eq(tableMurid.id, muridId), eq(tableMurid.sekolahId, sekolahId))
	});
	if (!murid) {
		throw error(404, 'Data murid tidak ditemukan.');
	}
	if (activeSemesterId && murid.semesterId !== activeSemesterId) {
		throw error(403, 'Murid tidak berada pada semester aktif.');
	}
	if (!isAdminUser(locals.user) && !(await canAccessKelas(locals.user, sekolahId, murid.kelasId))) {
		throw error(403, 'Anda tidak berwenang mengakses preview murid ini.');
	}

	const custom = normalisasiCustomCetak({
		...(body.custom ?? {}),
		gambar: storedCustom.gambar
	});
	const previewUrl = new URL(url.origin);
	previewUrl.searchParams.set('murid_id', String(muridId));
	previewUrl.searchParams.set('bg_logo', '1');

	let html: string;
	const previewOpts = { explicitDraft: true };
	if (doc === 'cover') {
		const payload = await getCoverPreviewPayload({ locals, url: previewUrl });
		html = renderHTMLWithCustom(
			'cover',
			payload.coverData as never,
			undefined,
			custom,
			previewOpts
		);
	} else if (doc === 'biodata') {
		const payload = await getBiodataPreviewPayload({ locals, url: previewUrl });
		html = renderHTMLWithCustom(
			'biodata',
			payload.biodataData as never,
			undefined,
			custom,
			previewOpts
		);
	} else if (doc === 'piagam') {
		const payload = await getPiagamPreviewPayload({ locals, url: previewUrl });
		html = renderHTMLWithCustom(
			'piagam',
			payload.piagamData as never,
			body.template ?? '1',
			custom,
			previewOpts
		);
	} else if (doc === 'buku-induk') {
		const payload = await getBukuIndukPreviewPayload({ locals, url: previewUrl });
		html = renderHTMLWithCustom(
			'buku-induk',
			payload.bukuIndukData as never,
			undefined,
			custom,
			previewOpts
		);
	} else if (doc === 'transkrip-nilai') {
		const payload = await getTranskripNilaiPreviewPayload({ locals, url: previewUrl });
		html = renderHTMLWithCustom(
			'transkrip-nilai',
			payload.transkripData as never,
			undefined,
			custom,
			previewOpts
		);
	} else {
		const payload = await getRaporPreviewPayload({ locals, url: previewUrl });
		html = renderHTMLWithCustom(
			'rapor',
			payload.raporData as never,
			undefined,
			custom,
			previewOpts
		);
	}

	// Pakai pipeline yang sama dengan PDF (PagedJS + print media) agar preview
	// benar-benar sama dengan hasil cetak, bukan perkiraan.
	return json({ html: await renderPaginatedHTML(html) });
}) satisfies RequestHandler;
