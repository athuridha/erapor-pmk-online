import {
	buatTemplateNilai,
	resolveAksesImporNilaiKelas,
	type JenisImpor
} from '$lib/admin/impor-nilai.server';
import { resolveSekolahAcademicContext } from '$lib/server/db/academic';
import { safeExcelFilename } from '$lib/server/excel-helpers';
import { error } from '@sveltejs/kit';

export async function GET({ locals, url }) {
	if (!locals.user) {
		throw error(401, 'Silakan login terlebih dahulu.');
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
	const akses = await resolveAksesImporNilaiKelas(
		locals.user,
		sekolahId,
		kelasId,
		activeSemesterId
	);
	if (!akses.ok) {
		throw error(akses.status, akses.message);
	}

	try {
		const { buffer, namaFile } = await buatTemplateNilai(
			sekolahId,
			kelasId,
			jenis,
			akses.allowedMapelIds
		);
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
