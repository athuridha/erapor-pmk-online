import { createHash } from 'node:crypto';
import { and, eq, inArray, like, or, lt, desc } from 'drizzle-orm';
import { json, error } from '@sveltejs/kit';
import db from '$lib/server/db';
import { tableArsipRapor as archive } from '$lib/server/db/schema';
import { managedWaliKelasIdSet } from '$lib/server/kelas-akses';
import { isAdminUser, isAuthorizedUser } from '../../../pengguna/permissions';
import { isPrivateBlobUrl, readBlobFile } from '$lib/server/blob-storage';
import { contentDispositionForFilename } from '$lib/server/http';
import { finalizeReport } from '../finalize.server';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = (event) => finalizeReport(event, false);

export const GET: RequestHandler = async ({ url, locals, setHeaders }) => {
	setHeaders({ 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff' });
	const { user, sekolah } = locals;
	if (!user || !sekolah || !isAuthorizedUser(['cetak_dokumen'], user))
		error(403, 'Anda tidak memiliki akses cetak rapor.');
	const admin = isAdminUser(user);
	const allowed = admin
		? []
		: [...(await managedWaliKelasIdSet(user, sekolah.id, locals.activeSemesterId))];
	if (!admin && !allowed.length)
		error(403, 'Hanya wali kelas dan pengelola sekolah yang dapat melihat arsip.');
	const scope = and(
		eq(archive.sekolahId, sekolah.id),
		admin ? undefined : inArray(archive.kelasId, allowed),
		!admin && locals.activeSemesterId ? eq(archive.semesterId, locals.activeSemesterId) : undefined
	);
	const params = url.searchParams;
	if (params.has('id')) {
		const id = Number(params.get('id'));
		if (!Number.isSafeInteger(id) || id < 1) error(400, 'Nomor arsip tidak valid.');
		const report = await db.query.tableArsipRapor.findFirst({
			where: and(scope, eq(archive.id, id))
		});
		if (!report || !isPrivateBlobUrl(report.blobUrl)) error(404, 'Arsip tidak ditemukan.');
		const file = await readBlobFile(report.blobUrl, 'private');
		if (
			!file ||
			file.data.byteLength !== report.ukuran ||
			file.data.subarray(0, 5).toString() !== '%PDF-' ||
			createHash('sha256').update(file.data).digest('hex') !== report.sha256
		)
			error(502, 'Berkas arsip tidak dapat diverifikasi.');
		return new Response(new Uint8Array(file.data), {
			headers: {
				'Content-Type': 'application/pdf',
				'Content-Disposition': contentDispositionForFilename(
					'Arsip-' + id + '-' + report.namaFile,
					'attachment'
				)
			}
		});
	}
	const cursor = Number(params.get('before'));
	const q = params.get('q')?.trim().slice(0, 80);
	const list = await db
		.select({
			id: archive.id,
			nama: archive.muridNama,
			nis: archive.nis,
			periode: archive.periode,
			waktu: archive.publishedAt,
			portal: archive.portal,
			semester: archive.semesterNama,
			tahun: archive.tahunNama,
			kelas: archive.kelasNama
		})
		.from(archive)
		.where(
			and(
				scope,
				cursor > 0 ? lt(archive.id, cursor) : undefined,
				q
					? or(like(archive.muridNama, '%' + q + '%'), eq(archive.nis, q), eq(archive.nisn, q))
					: undefined
			)
		)
		.orderBy(desc(archive.id))
		.limit(31);
	return json({ items: list.slice(0, 30), more: list.length > 30 });
};
