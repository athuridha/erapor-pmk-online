import { buildP5IdePrompt, parseP5IdePayload } from '$lib/ai-assist-prompts';
import { getAiSettings } from '$lib/server/ai';
import { formatAiApiError, requestAiJson, resolveSekolahKelasContext } from '$lib/server/ai-assist';
import db from '$lib/server/db';
import { P5_TEMA, tableP5Projek } from '$lib/server/db/schema';
import { isAdminUser, isAuthorizedUser } from '../../../pengguna/permissions';
import { json } from '@sveltejs/kit';
import { and, eq } from 'drizzle-orm';

const RESPONSE_SCHEMA = {
	type: 'object',
	properties: {
		items: {
			type: 'array',
			items: {
				type: 'object',
				properties: {
					judul: { type: 'string' },
					catatan: { type: 'string' }
				},
				required: ['judul', 'catatan']
			}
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
	if (!isAuthorizedUser(['input_nilai_p5'], user)) {
		return json({ message: 'Anda tidak memiliki izin mengelola projek P5.' }, { status: 403 });
	}

	let body: { kelasId?: unknown; tema?: unknown; fokus?: unknown };
	try {
		body = await request.json();
	} catch {
		return json({ message: 'Data permintaan tidak valid.' }, { status: 400 });
	}

	const tema = typeof body.tema === 'string' ? body.tema.trim() : '';
	if (!tema || !(P5_TEMA as readonly string[]).includes(tema)) {
		return json({ message: 'Pilih tema P5 terlebih dahulu.' }, { status: 400 });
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

	const kelasId = Number(body.kelasId) || null;
	const fokus = typeof body.fokus === 'string' ? body.fokus.trim().slice(0, 240) : '';

	const [ctx, existingRows] = await Promise.all([
		resolveSekolahKelasContext(sekolahId, kelasId),
		kelasId
			? db.query.tableP5Projek
					.findMany({
						columns: { judul: true },
						where: and(eq(tableP5Projek.sekolahId, sekolahId), eq(tableP5Projek.kelasId, kelasId))
					})
					.catch(() => [])
			: Promise.resolve([])
	]);

	try {
		const items = await requestAiJson({
			settings,
			prompt: buildP5IdePrompt({
				tema,
				kelasLabel: ctx.kelasLabel,
				fase: ctx.fase,
				jurusanKode: ctx.jurusanKode,
				jurusanNama: ctx.jurusanNama,
				jenjangLabel: ctx.jenjangLabel,
				fokus,
				existingJudul: existingRows.map((r) => r.judul)
			}),
			responseSchema: RESPONSE_SCHEMA,
			parse: (raw) => parseP5IdePayload(raw)
		});

		return json({ items });
	} catch (err) {
		const { status, message } = formatAiApiError(err);
		return json({ message }, { status });
	}
};
