import {
	buildKokurikulerPrompt,
	parseKokurikulerPayload,
	resolveDimensiKeys
} from '$lib/ai-assist-prompts';
import { getAiSettings } from '$lib/server/ai';
import { formatAiApiError, requestAiJson, resolveSekolahKelasContext } from '$lib/server/ai-assist';
import db from '$lib/server/db';
import { resolveSekolahAcademicContext } from '$lib/server/db/academic';
import { tableKelas, tableKokurikuler } from '$lib/server/db/schema';
import { kelasKontenSet } from '$lib/server/kelas-akses';
import { isAdminUser } from '../../../pengguna/permissions';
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
					kode: { type: 'string' },
					dimensi: { type: 'array', items: { type: 'string' } },
					tujuan: { type: 'string' }
				},
				required: ['kode', 'dimensi', 'tujuan']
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

	let body: {
		kelasId?: unknown;
		topik?: unknown;
		jumlah?: unknown;
		dimensiPrioritas?: unknown;
	};
	try {
		body = await request.json();
	} catch {
		return json({ message: 'Data permintaan tidak valid.' }, { status: 400 });
	}

	const kelasId = Number(body.kelasId);
	if (!Number.isInteger(kelasId) || kelasId <= 0) {
		return json({ message: 'Pilih kelas tujuan terlebih dahulu.' }, { status: 400 });
	}

	const activeSemesterId =
		locals.activeSemesterId ?? (await resolveSekolahAcademicContext(sekolahId)).activeSemesterId;

	const kelasRow = await db.query.tableKelas.findFirst({
		columns: { id: true, nama: true, fase: true },
		where: and(
			eq(tableKelas.id, kelasId),
			eq(tableKelas.sekolahId, sekolahId),
			activeSemesterId ? eq(tableKelas.semesterId, activeSemesterId) : undefined
		)
	});
	if (!kelasRow) {
		return json({ message: 'Kelas tidak ditemukan pada semester aktif.' }, { status: 404 });
	}

	if (!isAdminUser(user)) {
		const bolehSet = await kelasKontenSet(user, sekolahId, activeSemesterId);
		if (!bolehSet.has(kelasId)) {
			return json(
				{ message: 'Anda tidak memiliki izin membuat kokurikuler untuk kelas ini.' },
				{ status: 403 }
			);
		}
	}

	const settings = await getAiSettings(user);
	if (!settings) {
		const isAdmin = isAdminUser(user);
		return json(
			{
				message: isAdmin
					? 'Kunci API AI belum dikonfigurasi. Atur kunci API di menu Pengaturan bagian Integrasi AI.'
					: 'Fitur AI belum diaktifkan oleh admin sekolah. Hubungi admin untuk mengatur kunci API di Pengaturan.'
			},
			{ status: 400 }
		);
	}

	const jumlahRaw = Number(body.jumlah);
	const jumlah = Number.isInteger(jumlahRaw) ? Math.min(8, Math.max(1, jumlahRaw)) : 4;
	const topik = typeof body.topik === 'string' ? body.topik.trim().slice(0, 300) : '';
	const dimensiPrioritas = resolveDimensiKeys(body.dimensiPrioritas);

	const [ctx, existingRows] = await Promise.all([
		resolveSekolahKelasContext(sekolahId, kelasId),
		db.query.tableKokurikuler
			.findMany({
				columns: { kode: true, tujuan: true },
				where: eq(tableKokurikuler.kelasId, kelasId)
			})
			.catch(() => [])
	]);

	const existingKodes = existingRows.map((r) => r.kode);
	const existingTujuan = existingRows.map((r) => r.tujuan);

	try {
		const items = await requestAiJson({
			settings,
			prompt: buildKokurikulerPrompt({
				kelasLabel: ctx.kelasLabel ?? kelasRow.nama,
				fase: ctx.fase ?? kelasRow.fase,
				jurusanKode: ctx.jurusanKode,
				jurusanNama: ctx.jurusanNama,
				jenjangLabel: ctx.jenjangLabel,
				topik,
				jumlah,
				dimensiPrioritas,
				existingKodes,
				existingTujuan
			}),
			responseSchema: RESPONSE_SCHEMA,
			parse: (raw) => parseKokurikulerPayload(raw, existingKodes)
		});

		return json({ items });
	} catch (err) {
		const { status, message } = formatAiApiError(err);
		return json({ message }, { status });
	}
};
