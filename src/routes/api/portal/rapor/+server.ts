import { createHash } from 'node:crypto';
import { error } from '@sveltejs/kit';
import { and, eq, inArray, isNull, or } from 'drizzle-orm';
import { samePortalStudent } from '$lib/portal-student-identity';
import { isPrivateBlobUrl, readBlobFile } from '$lib/server/blob-storage';
import db from '$lib/server/db';
import {
	tablePortalOrangtua as accounts,
	tablePortalOrangtuaMurid as links,
	tablePortalSesi as sessions,
	tablePortalRaporPdf as reports,
	tableMurid as students
} from '$lib/server/db/schema';
import { contentDispositionForFilename } from '$lib/server/http';
import { getPortalTargetMode } from '$lib/server/portal-publish';
import type { RequestHandler } from './$types';

const identity = {
	id: students.id,
	nama: students.nama,
	nis: students.nis,
	nisn: students.nisn,
	tanggal_lahir: students.tanggalLahir,
	semesterId: students.semesterId
};

async function ownsEnrollment(
	accountId: number,
	schoolId: number,
	studentId: number,
	semesterId: number
) {
	const children = await db
		.select(identity)
		.from(links)
		.innerJoin(students, eq(students.id, links.muridId))
		.where(and(eq(links.orangtuaId, accountId), eq(students.sekolahId, schoolId)));
	if (children.some((child) => child.id === studentId && child.semesterId === semesterId))
		return true;
	const otherTerms = children.filter((child) => child.semesterId !== semesterId);
	if (!otherTerms.length) return false;

	// Historical enrollments can have another ID. Never guess between two matches.
	const candidates = await db
		.select(identity)
		.from(students)
		.where(
			and(
				eq(students.sekolahId, schoolId),
				eq(students.semesterId, semesterId),
				or(
					inArray(students.nis, otherTerms.map((child) => child.nis).filter(Boolean)),
					inArray(students.nisn, otherTerms.map((child) => child.nisn).filter(Boolean))
				)
			)
		);
	return otherTerms.some((child) => {
		const matches = candidates.filter((candidate) => samePortalStudent(child, candidate));
		return matches.length === 1 && matches[0].id === studentId;
	});
}

export const GET: RequestHandler = async ({ request, url, setHeaders }) => {
	setHeaders({ 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff' });
	const token = /^Bearer ([a-f0-9]{64}(?:\.[a-f0-9]{64})?)$/.exec(
		request.headers.get('authorization') ?? ''
	)?.[1];
	if (!token || getPortalTargetMode() !== 'libsql') error(401, 'Silakan masuk ke portal.');
	const muridId = Number(url.searchParams.get('murid'));
	const semesterId = Number(url.searchParams.get('semester'));
	const periode = url.searchParams.get('periode');
	if (
		![muridId, semesterId].every((id) => Number.isSafeInteger(id) && id > 0) ||
		(periode !== 'ras' && periode !== 'rts')
	)
		error(400, 'Pilihan rapor tidak valid.');

	const [account] = await db
		.select({
			id: accounts.id,
			schoolId: accounts.sekolahId,
			expiresAt: sessions.expiresAt
		})
		.from(sessions)
		.innerJoin(accounts, eq(sessions.orangtuaId, accounts.id))
		.where(
			and(
				eq(sessions.id, createHash('sha256').update(token).digest('hex')),
				eq(accounts.isActive, true),
				isNull(accounts.deletedAt),
				eq(accounts.mustChangePassword, false)
			)
		)
		.limit(1);
	if (!account || !(Date.parse(account.expiresAt) > Date.now()))
		error(401, 'Silakan masuk kembali.');
	if (!(await ownsEnrollment(account.id, account.schoolId, muridId, semesterId))) {
		error(404, 'Rapor tidak tersedia.');
	}

	// Refuse an archived PDF if the enrollment now belongs to a different student.
	const [report] = await db
		.select({
			url: reports.blobUrl,
			filename: reports.namaFile,
			size: reports.ukuran,
			digest: reports.sha256
		})
		.from(reports)
		.innerJoin(
			students,
			and(
				eq(students.id, reports.muridId),
				eq(students.sekolahId, reports.sekolahId),
				eq(students.semesterId, reports.semesterId),
				eq(students.nis, reports.nis),
				eq(students.nisn, reports.nisn),
				eq(students.tanggalLahir, reports.tanggalLahir)
			)
		)
		.where(
			and(
				eq(reports.sekolahId, account.schoolId),
				eq(reports.muridId, muridId),
				eq(reports.semesterId, semesterId),
				eq(reports.periode, periode)
			)
		)
		.limit(1);

	if (!report || !isPrivateBlobUrl(report.url)) error(404, 'Rapor tidak tersedia.');
	const file = await readBlobFile(report.url, 'private');
	if (
		!file ||
		file.data.byteLength !== report.size ||
		file.data.subarray(0, 5).toString() !== '%PDF-' ||
		createHash('sha256').update(file.data).digest('hex') !== report.digest
	) {
		error(502, 'Berkas rapor belum dapat diunduh.');
	}
	return new Response(new Uint8Array(file.data), {
		headers: {
			'Content-Type': 'application/pdf',
			'Content-Disposition': contentDispositionForFilename(report.filename, 'attachment')
		}
	});
};
