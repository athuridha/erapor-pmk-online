import { fail } from '@sveltejs/kit';
import db from '$lib/server/db';
import { resolveSekolahAcademicContext } from '$lib/server/db/academic';
import { tableKelas } from '$lib/server/db/schema';
import { getDapodikSettings, runDapodikKirim, type DapodikKirimMode } from '$lib/server/dapodik';
import { and, eq } from 'drizzle-orm';
import { adminOnly } from '../../../pengguna/utils.server';

export async function load({ locals, parent }) {
	adminOnly();

	const sekolahId = locals.sekolah?.id ?? null;
	const storedSettings = sekolahId ? await getDapodikSettings(sekolahId) : null;
	const settings = storedSettings
		? {
				url: storedSettings.url,
				npsn: storedSettings.npsn,
				lastSyncAt: storedSettings.lastSyncAt,
				tokenConfigured: Boolean(storedSettings.token)
			}
		: null;
	const { kelasAktif } = await parent();

	return {
		meta: { title: 'Kirim Nilai ke Dapodik' },
		settings,
		npsn: settings?.npsn || locals.sekolah?.npsn || '',
		kelasId: kelasAktif?.id ?? null,
		kelasNama: kelasAktif?.nama ?? null
	};
}

const MODES: DapodikKirimMode[] = ['tes-koneksi', 'kirim-matev', 'kirim-nilai'];

export const actions = {
	async kirim({ request, locals }) {
		adminOnly();

		const formData = await request.formData();
		const mode = ((formData.get('mode') as string | null) ?? '').trim();
		if (!MODES.includes(mode as DapodikKirimMode)) {
			return fail(400, { fail: 'Pilih salah satu mode pengiriman.' });
		}
		const sekolahId = locals.sekolah?.id ?? null;
		const kelasIdInput = Number(formData.get('kelas_id')) || null;
		if (mode !== 'tes-koneksi' && !kelasIdInput) {
			return fail(400, { fail: 'Pilih kelas aktif terlebih dahulu.' });
		}
		if (mode !== 'tes-koneksi' && sekolahId && kelasIdInput) {
			const activeSemesterId =
				locals.activeSemesterId ??
				(await resolveSekolahAcademicContext(sekolahId)).activeSemesterId;
			const kelasOwned = await db.query.tableKelas.findFirst({
				columns: { id: true },
				where: and(
					eq(tableKelas.id, kelasIdInput),
					eq(tableKelas.sekolahId, sekolahId),
					activeSemesterId ? eq(tableKelas.semesterId, activeSemesterId) : undefined
				)
			});
			if (!kelasOwned) {
				return fail(404, { fail: 'Kelas aktif tidak ditemukan pada semester aktif.' });
			}
		}

		try {
			const result = await runDapodikKirim({
				sekolahId,
				mode: mode as DapodikKirimMode,
				urlInput: ((formData.get('url') as string | null) ?? '').trim() || null,
				tokenInput: ((formData.get('token') as string | null) ?? '').trim() || null,
				npsn:
					((formData.get('npsn') as string | null) ?? '').trim() ||
					locals.sekolah?.npsn?.trim() ||
					null,
				kelasId: kelasIdInput,
				updaterCandidates: [locals.sekolah?.email ?? '', locals.user?.username ?? '']
			});
			return { message: result.message, sections: result.sections };
		} catch (e) {
			console.error('[dapodik] kirim nilai gagal:', e);
			return fail(502, { fail: (e as Error).message || 'Kirim nilai ke Dapodik gagal.' });
		}
	}
};
