import { createHash } from 'node:crypto';
import {
	daftarKelasImporUntukUser,
	parseBerkasNilai,
	resolveAksesImporNilaiKelas,
	simpanImporNilai,
	type JenisImpor
} from '$lib/admin/impor-nilai.server';
import { resolveSekolahAcademicContext } from '$lib/server/db/academic';
import { fail, isHttpError } from '@sveltejs/kit';
import { isAdminUser, isAuthorizedUser } from '../../../pengguna/permissions';

const MAX_GRADE_WORKBOOK_BYTES = 2 * 1024 * 1024;

export const load = async ({ locals, url, parent }) => {
	const meta: PageMeta = { title: 'Impor Nilai dari Excel' };
	const sekolahId = locals.sekolah?.id ?? null;
	const user = locals.user;

	if (!sekolahId || !user) {
		return { meta, daftarKelas: [], jenis: 'sumatif' as JenisImpor, preview: null };
	}
	const boleh =
		isAdminUser(user) ||
		(user.type !== 'pembina_eskul' &&
			isAuthorizedUser(['input_nilai_asesmen_sumatif', 'administrasi_rekap_nilai'], user));
	if (!boleh) {
		return { meta, daftarKelas: [], jenis: 'sumatif' as JenisImpor, preview: null };
	}

	const { activeModul } = (await parent()) as {
		activeModul?: 'admin' | 'wali_kelas' | 'guru' | 'pembina_eskul';
	};
	const jenis = (
		url.searchParams.get('jenis') === 'formatif' ? 'formatif' : 'sumatif'
	) as JenisImpor;
	const daftarKelas = await daftarKelasImporUntukUser(user, sekolahId, activeModul);

	return { meta, daftarKelas, jenis, preview: null };
};

export const actions = {
	async preview({ request, locals }) {
		const sekolahId = locals.sekolah?.id;
		if (!sekolahId) return fail(401, { fail: 'Sekolah tidak ditemukan.' });
		const formData = await request.formData();
		const kelasId = Number(formData.get('kelasId') ?? 0);
		const jenis =
			String(formData.get('jenis') ?? 'sumatif') === 'formatif' ? 'formatif' : 'sumatif';
		const berkas = formData.get('berkas');
		if (!kelasId) return fail(400, { fail: 'Pilih kelas terlebih dahulu.' });
		const activeSemesterId =
			locals.activeSemesterId ?? (await resolveSekolahAcademicContext(sekolahId)).activeSemesterId;
		const akses = await resolveAksesImporNilaiKelas(
			locals.user,
			sekolahId,
			kelasId,
			activeSemesterId
		);
		if (!akses.ok) return fail(akses.status, { fail: akses.message });
		if (!(berkas instanceof File) || berkas.size === 0) {
			return fail(400, { fail: 'Pilih berkas .xlsx yang berisi nilai.' });
		}
		if (berkas.size > MAX_GRADE_WORKBOOK_BYTES) {
			return fail(413, { fail: 'Ukuran berkas maksimal 2 MB.' });
		}

		const buffer = Buffer.from(await berkas.arrayBuffer());
		try {
			const hasil = await parseBerkasNilai(
				sekolahId,
				kelasId,
				jenis,
				buffer,
				akses.allowedMapelIds
			);
			const review =
				hasil.ok && locals.user
					? await simpanImporNilai(
							sekolahId,
							kelasId,
							jenis,
							hasil,
							{ userId: locals.user.id, nama: locals.user.username },
							akses.allowedMapelIds,
							{ preview: true, fileHash: createHash('sha256').update(buffer).digest('hex') }
						)
					: null;
			return { preview: { ...hasil, comparison: review?.comparison }, kelasId, jenis };
		} catch (error) {
			if (isHttpError(error)) return fail(error.status, { fail: error.body.message });
			console.warn('[impor-nilai] parse gagal:', error);
			return fail(400, { fail: 'Berkas tidak bisa dibaca. Pastikan format .xlsx.' });
		}
	},

	async simpan({ request, locals }) {
		const sekolahId = locals.sekolah?.id;
		if (!sekolahId) return fail(401, { fail: 'Sekolah tidak ditemukan.' });
		const user = locals.user;
		if (!user) return fail(401, { fail: 'Silakan login terlebih dahulu.' });
		const formData = await request.formData();
		const kelasId = Number(formData.get('kelasId') ?? 0);
		const jenis =
			String(formData.get('jenis') ?? 'sumatif') === 'formatif' ? 'formatif' : 'sumatif';
		const berkas = formData.get('berkas');
		if (!kelasId) return fail(400, { fail: 'Pilih kelas terlebih dahulu.' });
		const activeSemesterId =
			locals.activeSemesterId ?? (await resolveSekolahAcademicContext(sekolahId)).activeSemesterId;
		const akses = await resolveAksesImporNilaiKelas(user, sekolahId, kelasId, activeSemesterId);
		if (!akses.ok) return fail(akses.status, { fail: akses.message });
		if (!(berkas instanceof File) || berkas.size === 0) {
			return fail(400, { fail: 'Pilih berkas .xlsx yang berisi nilai.' });
		}
		if (berkas.size > MAX_GRADE_WORKBOOK_BYTES) {
			return fail(413, { fail: 'Ukuran berkas maksimal 2 MB.' });
		}

		const buffer = Buffer.from(await berkas.arrayBuffer());
		const hasil = await parseBerkasNilai(sekolahId, kelasId, jenis, buffer, akses.allowedMapelIds);
		if (!hasil.ok) {
			return fail(400, {
				fail: hasil.pesanUmum[0] ?? 'Berkas tidak valid. Periksa kembali isiannya.'
			});
		}

		try {
			const { tersimpan, dilewati } = await simpanImporNilai(
				sekolahId,
				kelasId,
				jenis,
				hasil,
				{
					userId: user.id,
					nama: user.username
				},
				akses.allowedMapelIds,
				{
					preview: false,
					token: String(formData.get('konfirmasi') ?? ''),
					fileHash: createHash('sha256').update(buffer).digest('hex')
				}
			);

			return {
				message: `Impor selesai. ${tersimpan} nilai tersimpan${dilewati ? `, ${dilewati} dilewati` : ''}.`
			};
		} catch (e) {
			if (isHttpError(e)) return fail(e.status, { fail: e.body.message });
			throw e;
		}
	}
};
