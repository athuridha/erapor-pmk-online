import { ensureDinasLuarSchema } from '$lib/server/db/ensure-dinas-luar';
import { tableSppd, tableSppdPegawai } from '$lib/server/db/schema';
import db from '$lib/server/db';
import { readBuktiFile } from '$lib/server/dinas-luar';
import { isAdminUser, isFullAdmin } from '../../../../pengguna/permissions';
import { error } from '@sveltejs/kit';
import { and, eq } from 'drizzle-orm';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ locals, params }) => {
	if (!locals.user) {
		throw error(401, { message: 'Harus login terlebih dahulu' });
	}

	await ensureDinasLuarSchema();

	const rel = params.path ?? '';
	// Stored bukti paths are always <dir>/<sppdId>/<file> (sppd/, <akun>/, or
	// the legacy bukti/ layout), so the middle segment identifies the SPPD.
	const segments = rel.split('/');
	if (segments.length !== 3) throw error(404, { message: 'File tidak ditemukan' });
	const sppdId = Number(segments[1]);
	if (!Number.isInteger(sppdId) || sppdId <= 0) {
		throw error(404, { message: 'File tidak ditemukan' });
	}

	// Resolve the SPPD first: matching the active school alone is not enough to
	// grant every logged-in user access to private travel evidence.
	const sppd = await db.query.tableSppd.findFirst({
		where: eq(tableSppd.id, sppdId),
		columns: { id: true, sekolahId: true }
	});
	if (!sppd) throw error(404, { message: 'File tidak ditemukan' });

	const fullAdmin = isFullAdmin(locals.user);
	const sameSchool = Boolean(locals.sekolah?.id && sppd.sekolahId === locals.sekolah.id);
	if (!fullAdmin && !sameSchool) {
		throw error(403, { message: 'Tidak dapat mengakses bukti sekolah lain' });
	}
	if (!isAdminUser(locals.user) && !fullAdmin) {
		const participant = await db.query.tableSppdPegawai.findFirst({
			columns: { id: true },
			where: and(
				eq(tableSppdPegawai.sppdId, sppd.id),
				eq(tableSppdPegawai.authUserId, locals.user.id)
			)
		});
		if (!participant) throw error(403, { message: 'Anda bukan pelaksana perjalanan dinas ini' });
	}

	const buf = await readBuktiFile(rel);
	if (!buf) throw error(404, { message: 'File tidak ditemukan' });

	const filename = segments[2];
	const contentType = filename.toLowerCase().endsWith('.pdf')
		? 'application/pdf'
		: filename.toLowerCase().endsWith('.png')
			? 'image/png'
			: filename.toLowerCase().endsWith('.webp')
				? 'image/webp'
				: 'image/jpeg';

	return new Response(new Uint8Array(buf), {
		headers: {
			'Content-Type': contentType,
			'Cache-Control': 'private, no-store',
			'X-Content-Type-Options': 'nosniff'
		}
	});
};
