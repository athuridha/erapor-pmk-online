import { buildJurnalCatatanPrompt, parseJurnalCatatanPayload } from '$lib/ai-assist-prompts';
import { getAiSettings } from '$lib/server/ai';
import { formatAiApiError, requestAiJson, resolveSekolahKelasContext } from '$lib/server/ai-assist';
import db from '$lib/server/db';
import { tableMataPelajaran } from '$lib/server/db/schema';
import { canAccessKelas } from '$lib/server/kelas-akses';
import { isAdminUser } from '../../../pengguna/permissions';
import { json } from '@sveltejs/kit';
import { eq } from 'drizzle-orm';

const RESPONSE_SCHEMA = {
	type: 'object',
	properties: {
		catatan: { type: 'string' }
	},
	required: ['catatan']
};

export const POST = async ({ request, locals }) => {
	const user = locals.user;
	const sekolahId = locals.sekolah?.id;
	if (!user || !sekolahId) {
		return json({ message: 'Sesi berakhir. Silakan login kembali.' }, { status: 401 });
	}

	let body: {
		kelasId?: unknown;
		mataPelajaranId?: unknown;
		mapelNama?: unknown;
		lingkupMateri?: unknown;
		tujuanPembelajaran?: unknown;
		tanggal?: unknown;
		suasana?: unknown;
		catatanAwal?: unknown;
	};
	try {
		body = await request.json();
	} catch {
		return json({ message: 'Data permintaan tidak valid.' }, { status: 400 });
	}

	const kelasId = Number(body.kelasId) || null;
	if (kelasId && !isAdminUser(user) && !(await canAccessKelas(user, sekolahId, kelasId))) {
		return json({ message: 'Anda tidak berwenang mengakses kelas ini.' }, { status: 403 });
	}

	const lingkupMateri = typeof body.lingkupMateri === 'string' ? body.lingkupMateri.trim() : '';
	if (!lingkupMateri) {
		return json({ message: 'Pilih lingkup materi terlebih dahulu.' }, { status: 400 });
	}

	const settings = await getAiSettings(user);
	if (!settings) {
		return json(
			{
				message: isAdminUser(user)
					? 'Kunci API AI belum dikonfigurasi. Atur kunci API di menu Pengaturan bagian Integrasi AI.'
					: 'Fitur AI belum diaktifkan oleh admin sekolah. Hubungi admin untuk mengatur kunci API di Pengaturan.'
			},
			{ status: 400 }
		);
	}

	let mapelNama = typeof body.mapelNama === 'string' ? body.mapelNama.trim() : '';
	const mapelId = Number(body.mataPelajaranId) || null;
	if (!mapelNama && mapelId) {
		const mp = await db.query.tableMataPelajaran.findFirst({
			columns: { nama: true },
			where: eq(tableMataPelajaran.id, mapelId)
		});
		mapelNama = mp?.nama ?? '';
	}

	const ctx = await resolveSekolahKelasContext(sekolahId, kelasId);

	try {
		const catatan = await requestAiJson({
			settings,
			prompt: buildJurnalCatatanPrompt({
				mapelNama: mapelNama || 'Mata Pelajaran',
				kelasLabel: ctx.kelasLabel,
				jurusanLabel: ctx.jurusanLabel,
				lingkupMateri,
				tujuanPembelajaran:
					typeof body.tujuanPembelajaran === 'string' ? body.tujuanPembelajaran.trim() : null,
				tanggal: typeof body.tanggal === 'string' ? body.tanggal.trim() : null,
				suasana: typeof body.suasana === 'string' ? body.suasana.trim().slice(0, 120) : null,
				catatanAwal:
					typeof body.catatanAwal === 'string' ? body.catatanAwal.trim().slice(0, 300) : null
			}),
			responseSchema: RESPONSE_SCHEMA,
			parse: (raw) => parseJurnalCatatanPayload(raw)
		});

		return json({ catatan });
	} catch (err) {
		const { status, message } = formatAiApiError(err);
		return json({ message }, { status });
	}
};
