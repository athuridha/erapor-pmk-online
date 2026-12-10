import db from '$lib/server/db';
import { resolveSekolahAcademicContext } from '$lib/server/db/academic';
import { tableKelas } from '$lib/server/db/schema';
import { buatTemplateImporMuridBuffer } from '$lib/server/murid-import';
import { error } from '@sveltejs/kit';
import { and, asc, eq } from 'drizzle-orm';
import { isAdminUser } from '../../../../pengguna/permissions';

export async function GET({ locals }) {
	if (!locals.user) {
		throw error(401, 'Silakan login terlebih dahulu.');
	}
	if (!isAdminUser(locals.user)) {
		throw error(
			403,
			'Hanya admin atau operator sekolah yang dapat mengunduh template impor siswa.'
		);
	}
	const sekolahId = locals.sekolah?.id;
	if (!sekolahId) {
		throw error(401, 'Sekolah aktif tidak ditemukan.');
	}

	const academic = await resolveSekolahAcademicContext(sekolahId);
	const activeSemesterId = academic.activeSemesterId;

	const kelasRows = await db
		.select({ nama: tableKelas.nama })
		.from(tableKelas)
		.where(
			activeSemesterId
				? and(eq(tableKelas.sekolahId, sekolahId), eq(tableKelas.semesterId, activeSemesterId))
				: eq(tableKelas.sekolahId, sekolahId)
		)
		.orderBy(asc(tableKelas.nama));

	const buffer = await buatTemplateImporMuridBuffer(kelasRows.map((k) => k.nama));

	return new Response(new Uint8Array(buffer), {
		headers: {
			'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
			'Content-Disposition': 'attachment; filename="Template Impor Siswa.xlsx"',
			'Cache-Control': 'no-store'
		}
	});
}
