import { ensureDinasLuarSchema } from '$lib/server/db/ensure-dinas-luar';
import { tableDinasLuarPermohonan, tableSppd, tableSppdPegawai } from '$lib/server/db/schema';
import db from '$lib/server/db';
import { readUndanganFile } from '$lib/server/dinas-luar';
import { isAdminUser, isFullAdmin } from '../../../../pengguna/permissions';
import { error } from '@sveltejs/kit';
import { and, eq } from 'drizzle-orm';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ locals, params }) => {
	if (!locals.user) {
		throw error(401, { message: 'Harus login terlebih dahulu' });
	}

	await ensureDinasLuarSchema();

	const rel = `undangan/${params.path ?? ''}`;

	// Resolve the owner or approved trip before serving a private invitation.
	const permohonan = await db.query.tableDinasLuarPermohonan.findFirst({
		where: eq(tableDinasLuarPermohonan.undanganFile, rel),
		columns: { id: true, sekolahId: true, authUserId: true }
	});
	const sppd = await db.query.tableSppd.findFirst({
		where: eq(tableSppd.undanganFile, rel),
		columns: { id: true, sekolahId: true }
	});

	const sekolahId = permohonan?.sekolahId ?? sppd?.sekolahId;
	if (!sekolahId) throw error(404, { message: 'File tidak ditemukan' });

	const fullAdmin = isFullAdmin(locals.user);
	const recordSekolahIds = [permohonan?.sekolahId, sppd?.sekolahId].filter(
		(value): value is number => value != null
	);
	const sameSchool = Boolean(
		locals.sekolah?.id && recordSekolahIds.every((id) => id === locals.sekolah?.id)
	);
	if (!fullAdmin && !sameSchool) {
		throw error(403, { message: 'Tidak dapat mengakses file sekolah lain' });
	}

	if (!isAdminUser(locals.user) && !fullAdmin) {
		const ownsRequest =
			permohonan?.sekolahId === locals.sekolah?.id && permohonan?.authUserId === locals.user.id;
		let isParticipant = false;
		if (sppd && sppd.sekolahId === locals.sekolah?.id) {
			isParticipant = Boolean(
				await db.query.tableSppdPegawai.findFirst({
					columns: { id: true },
					where: and(
						eq(tableSppdPegawai.sppdId, sppd.id),
						eq(tableSppdPegawai.authUserId, locals.user.id)
					)
				})
			);
		}
		if (!ownsRequest && !isParticipant) {
			throw error(403, { message: 'Anda tidak berwenang mengakses undangan ini' });
		}
	}

	const buf = await readUndanganFile(rel);
	if (!buf) throw error(404, { message: 'File tidak ditemukan' });

	return new Response(new Uint8Array(buf), {
		headers: {
			'Content-Type': 'application/pdf',
			'Cache-Control': 'private, no-store',
			'X-Content-Type-Options': 'nosniff'
		}
	});
};
