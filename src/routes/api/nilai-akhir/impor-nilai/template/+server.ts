import { buatTemplateNilai, type JenisImpor } from '$lib/admin/impor-nilai.server';
import db from '$lib/server/db';
import { resolveSekolahAcademicContext } from '$lib/server/db/academic';
import { tableKelas } from '$lib/server/db/schema';
import { safeExcelFilename } from '$lib/server/excel-helpers';
import { error } from '@sveltejs/kit';
import { and, eq } from 'drizzle-orm';
import { isAdminUser } from '../../../../pengguna/permissions';

export async function GET({ locals, url }) {
	if (!locals.user) {
		throw error(401, 'Silakan login terlebih dahulu.');
	}
	if (!isAdminUser(locals.user)) {
		throw error(403, 'Hanya admin atau kepala sekolah yang dapat mengunduh template impor nilai.');
	}
	const sekolahId = locals.sekolah?.id;
	if (!sekolahId) {
		throw error(401, 'Sekolah tidak ditemukan.');
	}
	const kelasId = Number(url.searchParams.get('kelas_id') ?? 0);
	const jenis = (
		url.searchParams.get('jenis') === 'formatif' ? 'formatif' : 'sumatif'
	) as JenisImpor;
	if (!kelasId) {
		throw error(400, 'Pilih kelas terlebih dahulu.');
	}
	const activeSemesterId =
		locals.activeSemesterId ?? (await resolveSekolahAcademicContext(sekolahId)).activeSemesterId;
	const kelasOwned = await db.query.tableKelas.findFirst({
		columns: { id: true },
		where: and(
			eq(tableKelas.id, kelasId),
			eq(tableKelas.sekolahId, sekolahId),
			activeSemesterId ? eq(tableKelas.semesterId, activeSemesterId) : undefined
		)
	});
	if (!kelasOwned) {
		throw error(404, 'Kelas tidak ditemukan pada semester aktif.');
	}

	try {
		const { buffer, namaFile } = await buatTemplateNilai(sekolahId, kelasId, jenis);
		return new Response(new Uint8Array(buffer), {
			headers: {
				'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
				'Content-Disposition': `attachment; filename="${safeExcelFilename(namaFile)}"`,
				'Cache-Control': 'no-store'
			}
		});
	} catch (gagal) {
		throw error(400, gagal instanceof Error ? gagal.message : 'Gagal membuat template nilai.');
	}
}
