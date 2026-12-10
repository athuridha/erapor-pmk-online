import { buildPklTujuanPrompt, parsePklTujuanPayload } from '$lib/ai-assist-prompts';
import { getAiSettings } from '$lib/server/ai';
import { formatAiApiError, requestAiJson, resolveSekolahKelasContext } from '$lib/server/ai-assist';
import db from '$lib/server/db';
import { tablePklPerusahaan, tablePklTujuan } from '$lib/server/db/schema';
import { isAdminUser, isAuthorizedUser } from '../../../pengguna/permissions';
import { json } from '@sveltejs/kit';
import { asc, eq } from 'drizzle-orm';

const RESPONSE_SCHEMA = {
	type: 'object',
	properties: {
		items: {
			type: 'array',
			items: { type: 'string' }
		}
	},
	required: ['items']
};

export const POST = async ({ request, locals }) => {
	const user = locals.user;
	const sekolahId = locals.sekolah?.id;
	if (!user || !sekolahId) {
		return json({ message: 'Sesi berakhir. Silakan login kembali.' }, { status: 401 });
	}
	if (!isAuthorizedUser(['input_nilai_pkl'], user)) {
		return json({ message: 'Anda tidak memiliki izin mengelola PKL.' }, { status: 403 });
	}

	let body: { fokus?: unknown; jumlah?: unknown };
	try {
		body = await request.json();
	} catch {
		return json({ message: 'Data permintaan tidak valid.' }, { status: 400 });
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

	const jumlahRaw = Number(body.jumlah);
	const jumlah = Number.isInteger(jumlahRaw) ? Math.min(10, Math.max(2, jumlahRaw)) : 5;
	const fokus = typeof body.fokus === 'string' ? body.fokus.trim().slice(0, 300) : '';

	const [ctx, perusahaanRows, existingTujuan] = await Promise.all([
		resolveSekolahKelasContext(sekolahId),
		db.query.tablePklPerusahaan
			.findMany({
				columns: { bidangUsaha: true },
				where: eq(tablePklPerusahaan.sekolahId, sekolahId)
			})
			.catch(() => []),
		db.query.tablePklTujuan
			.findMany({
				columns: { deskripsi: true },
				where: eq(tablePklTujuan.sekolahId, sekolahId),
				orderBy: asc(tablePklTujuan.urutan)
			})
			.catch(() => [])
	]);

	const bidangUsahaList = Array.from(
		new Set(perusahaanRows.map((p) => (p.bidangUsaha ?? '').trim()).filter((b) => b.length > 0))
	).slice(0, 12);

	try {
		const items = await requestAiJson({
			settings,
			prompt: buildPklTujuanPrompt({
				jenjangLabel: ctx.jenjangLabel,
				jurusanList: ctx.jurusanList,
				bidangUsahaList,
				fokus,
				jumlah,
				existingTujuan: existingTujuan.map((t) => t.deskripsi)
			}),
			responseSchema: RESPONSE_SCHEMA,
			parse: (raw) => parsePklTujuanPayload(raw)
		});

		return json({ items });
	} catch (err) {
		const { status, message } = formatAiApiError(err);
		return json({ message }, { status });
	}
};
