import { createHash, randomUUID } from 'node:crypto';
import { error, json } from '@sveltejs/kit';
import { and, eq } from 'drizzle-orm';
import { catatAudit } from '$lib/admin/audit.server';
import { deleteBlobFile, isBlobEnabled, uploadBlobFile } from '$lib/server/blob-storage';
import db from '$lib/server/db';
import { tableKelas, tableMurid, tablePortalRaporPdf as reports } from '$lib/server/db/schema';
import { getPortalTargetMode } from '$lib/server/portal-publish';
import { muridAktifDiKelas } from '$lib/server/route-utils';
import { isAdminUser, isAuthorizedUser } from '../../../pengguna/permissions';
import { parseRaporRequest, renderRapor } from '../print.server';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async (event) => {
	const { locals } = event;
	const { user, sekolah } = locals;
	if (!user || !sekolah || !isAuthorizedUser(['cetak_dokumen'], user)) {
		error(403, 'Anda tidak memiliki akses cetak rapor.');
	}
	const url = await parseRaporRequest(event);
	const periode = url.searchParams.get('rapor_periode');
	if (periode !== 'rts' && periode !== 'ras') error(400, 'Pilih periode rapor.');
	const muridId = Number(url.searchParams.get('murid_id'));
	const sekolahId = sekolah.id;
	const [student] = await db
		.select({
			semesterId: tableMurid.semesterId,
			kelasId: tableMurid.kelasId,
			muridNama: tableMurid.nama,
			nis: tableMurid.nis,
			nisn: tableMurid.nisn,
			tanggalLahir: tableMurid.tanggalLahir,
			waliId: tableKelas.waliKelasId
		})
		.from(tableMurid)
		.innerJoin(tableKelas, eq(tableKelas.id, tableMurid.kelasId))
		.where(
			and(
				eq(tableMurid.id, muridId),
				eq(tableMurid.sekolahId, sekolahId),
				eq(tableKelas.sekolahId, sekolahId),
				eq(tableKelas.semesterId, tableMurid.semesterId),
				muridAktifDiKelas()
			)
		)
		.limit(1);
	if (!student || (!isAdminUser(user) && (!user.pegawaiId || student.waliId !== user.pegawaiId))) {
		error(
			403,
			'Hanya admin, kepala sekolah, atau wali kelas siswa ini yang dapat menerbitkan rapor.'
		);
	}
	if (getPortalTargetMode() !== 'libsql' || !isBlobEnabled('private')) {
		error(503, 'Penerbitan rapor membutuhkan basis data bersama dan penyimpanan privat.');
	}
	const { semesterId, kelasId, muridNama, nis, nisn, tanggalLahir } = student;
	if (url.searchParams.has('kelas_id') && Number(url.searchParams.get('kelas_id')) !== kelasId) {
		error(409, 'Kelas siswa berubah. Muat ulang halaman Cetak.');
	}
	url.searchParams.set('kelas_id', String(kelasId));
	const { pdfBuffer, filename, murid } = await renderRapor(locals, url);
	if (murid.nama !== muridNama || murid.nis !== nis || murid.nisn !== nisn) {
		error(409, 'Data siswa berubah. Muat ulang halaman Cetak.');
	}
	if (Buffer.from(pdfBuffer.subarray(0, 5)).toString() !== '%PDF-') {
		error(502, 'PDF rapor gagal dibuat. Silakan coba lagi.');
	}
	const path = `portal-rapor/sekolah-${sekolahId}/semester-${semesterId}/murid-${muridId}/${periode}-${randomUUID()}.pdf`;
	const blob = await uploadBlobFile(path, pdfBuffer, 'application/pdf', {
		access: 'private',
		allowOverwrite: false,
		addRandomSuffix: false
	});
	const publishedAt = new Date().toISOString();
	const values = {
		muridNama,
		nis,
		nisn,
		tanggalLahir,
		blobUrl: blob.url,
		namaFile: filename,
		ukuran: pdfBuffer.byteLength,
		sha256: createHash('sha256').update(pdfBuffer).digest('hex'),
		publishedBy: user.id,
		publishedAt
	};
	let previousUrl: string | undefined;
	try {
		// Read and replace in the same libSQL transaction, even for concurrent publishers.
		const [previous] = await db.batch([
			db
				.select({ url: reports.blobUrl })
				.from(reports)
				.where(
					and(
						eq(reports.sekolahId, sekolahId),
						eq(reports.muridId, muridId),
						eq(reports.semesterId, semesterId),
						eq(reports.periode, periode)
					)
				),
			db
				.insert(reports)
				.values({ sekolahId, muridId, semesterId, periode, ...values })
				.onConflictDoUpdate({
					target: [reports.sekolahId, reports.muridId, reports.semesterId, reports.periode],
					set: { ...values, updatedAt: publishedAt }
				})
		]);
		previousUrl = previous[0]?.url;
	} catch {
		await deleteBlobFile(blob.url, 'private');
		error(503, 'Rapor belum tersimpan di portal. Silakan coba lagi.');
	}
	await Promise.all([
		previousUrl && deleteBlobFile(previousUrl, 'private'),
		catatAudit({
			sekolahId,
			userId: user.id,
			aktor: user.username,
			aksi: 'terbitkan_rapor',
			entitas: 'murid',
			entitasId: muridId,
			ringkasan: `${previousUrl ? 'Terbitkan ulang' : 'Terbitkan'} ${periode.toUpperCase()} untuk ${muridNama}`,
			detail: { kelasId, semesterId, periode }
		})
	]);
	return json({ publishedAt }, { headers: { 'Cache-Control': 'no-store' } });
};
