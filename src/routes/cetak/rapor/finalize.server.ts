import { createHash, randomUUID } from 'node:crypto';
import { error, json, type RequestEvent } from '@sveltejs/kit';
import { and, eq } from 'drizzle-orm';
import { catatAudit } from '$lib/admin/audit.server';
import { deleteBlobFile, isBlobEnabled, uploadBlobFile } from '$lib/server/blob-storage';
import db from '$lib/server/db';
import {
	tableKelas,
	tableSemester,
	tableTahunAjaran,
	tableMurid,
	tableArsipRapor as archive,
	tablePortalRaporPdf as reports
} from '$lib/server/db/schema';
import { getPortalTargetMode } from '$lib/server/portal-publish';
import { muridAktifDiKelas } from '$lib/server/route-utils';
import { isAdminUser, isAuthorizedUser } from '../../pengguna/permissions';
import { parseRaporRequest, renderRapor } from './print.server';

export async function finalizeReport(event: RequestEvent, portal: boolean) {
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
			kelasNama: tableKelas.nama,
			semesterNama: tableSemester.nama,
			tahunNama: tableTahunAjaran.nama,
			waliId: tableKelas.waliKelasId
		})
		.from(tableMurid)
		.innerJoin(tableKelas, eq(tableKelas.id, tableMurid.kelasId))
		.leftJoin(tableSemester, eq(tableSemester.id, tableMurid.semesterId))
		.leftJoin(
			tableTahunAjaran,
			and(
				eq(tableTahunAjaran.id, tableSemester.tahunAjaranId),
				eq(tableTahunAjaran.sekolahId, sekolahId)
			)
		)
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
	if ((portal && getPortalTargetMode() !== 'libsql') || !isBlobEnabled('private')) {
		error(503, 'Penyimpanan privat rapor atau koneksi portal belum siap.');
	}
	const { semesterId, kelasId, muridNama, nis, nisn, tanggalLahir } = student;
	if (!locals.activeSemesterId || semesterId !== locals.activeSemesterId)
		error(409, 'Semester berubah. Muat ulang halaman Cetak.');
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
	const record = { sekolahId, muridId, semesterId, periode, ...values } as const;
	try {
		const insertVersion = db.insert(archive).values({
			...record,
			kelasId,
			portal,
			kelasNama: student.kelasNama,
			semesterNama: student.semesterNama,
			tahunNama: student.tahunNama
		});
		if (portal) {
			await db.batch([
				insertVersion,
				db
					.insert(reports)
					.values(record)
					.onConflictDoUpdate({
						target: [reports.sekolahId, reports.muridId, reports.semesterId, reports.periode],
						set: { ...values, updatedAt: publishedAt }
					})
			]);
		} else await insertVersion;
	} catch {
		// A network timeout may occur after commit. Never delete a referenced PDF.
		const existing = await db.query.tableArsipRapor.findFirst({
			columns: { id: true },
			where: eq(archive.blobUrl, blob.url)
		});
		if (!existing) {
			await deleteBlobFile(blob.url, 'private');
			error(503, 'Rapor belum tersimpan. Silakan coba lagi.');
		}
	}
	await catatAudit({
		sekolahId,
		userId: user.id,
		aktor: user.username,
		aksi: 'terbitkan_rapor',
		entitas: 'murid',
		entitasId: muridId,
		ringkasan: `${portal ? 'Terbitkan dan arsipkan' : 'Arsipkan'} ${periode.toUpperCase()} untuk ${muridNama}`,
		detail: { kelasId, semesterId, periode, portal }
	});
	return json({ publishedAt }, { headers: { 'Cache-Control': 'no-store' } });
}
