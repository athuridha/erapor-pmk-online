import { buildEkstraTpPrompt, parseEkstraTpPayload } from '$lib/ai-assist-prompts';
import { getAiSettings } from '$lib/server/ai';
import { formatAiApiError, requestAiJson, resolveSekolahKelasContext } from '$lib/server/ai-assist';
import db from '$lib/server/db';
import { resolveSekolahAcademicContext } from '$lib/server/db/academic';
import {
	tableEkstrakurikuler,
	tableEkstrakurikulerTujuan,
	tableKelas
} from '$lib/server/db/schema';
import { canAccessKelas } from '$lib/server/kelas-akses';
import { isAdminUser, isAuthorizedUser } from '../../../pengguna/permissions';
import { json } from '@sveltejs/kit';
import { and, asc, eq } from 'drizzle-orm';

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

	const userType = user.type;
	if (
		userType !== 'admin' &&
		userType !== 'kepala_sekolah' &&
		userType !== 'wali_kelas' &&
		userType !== 'pembina_eskul' &&
		!isAuthorizedUser(['mata_pelajaran_ekstrakurikuler'], user)
	) {
		return json(
			{ message: 'Anda tidak memiliki izin mengelola tujuan ekstrakurikuler.' },
			{ status: 403 }
		);
	}

	let body: { ekstrakurikulerId?: unknown; fokus?: unknown; jumlah?: unknown };
	try {
		body = await request.json();
	} catch {
		return json({ message: 'Data permintaan tidak valid.' }, { status: 400 });
	}

	const ekstrakurikulerId = Number(body.ekstrakurikulerId);
	if (!Number.isInteger(ekstrakurikulerId) || ekstrakurikulerId <= 0) {
		return json({ message: 'Ekstrakurikuler tidak valid.' }, { status: 400 });
	}

	const activeSemesterId =
		locals.activeSemesterId ?? (await resolveSekolahAcademicContext(sekolahId)).activeSemesterId;

	const rows = await db
		.select({
			ekstra: tableEkstrakurikuler,
			kelasNama: tableKelas.nama
		})
		.from(tableEkstrakurikuler)
		.innerJoin(tableKelas, eq(tableEkstrakurikuler.kelasId, tableKelas.id))
		.where(
			and(
				eq(tableEkstrakurikuler.id, ekstrakurikulerId),
				eq(tableKelas.sekolahId, sekolahId),
				activeSemesterId ? eq(tableKelas.semesterId, activeSemesterId) : undefined
			)
		)
		.limit(1);

	const found = rows[0];
	if (!found) {
		return json({ message: 'Ekstrakurikuler tidak ditemukan.' }, { status: 404 });
	}

	if (userType === 'pembina_eskul') {
		if (found.ekstra.pembinaUserId !== user.id) {
			return json({ message: 'Ekstrakurikuler ini bukan binaan Anda.' }, { status: 403 });
		}
	} else if (
		!isAdminUser(user) &&
		!found.ekstra.semuaKelas &&
		!(await canAccessKelas(user, sekolahId, found.ekstra.kelasId))
	) {
		return json(
			{ message: 'Anda tidak berwenang mengakses ekstrakurikuler ini.' },
			{ status: 403 }
		);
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
	const jumlah = Number.isInteger(jumlahRaw) ? Math.min(8, Math.max(1, jumlahRaw)) : 5;
	const fokus = typeof body.fokus === 'string' ? body.fokus.trim().slice(0, 300) : '';

	const [ctx, existingRows] = await Promise.all([
		resolveSekolahKelasContext(sekolahId, found.ekstra.kelasId),
		db.query.tableEkstrakurikulerTujuan
			.findMany({
				columns: { deskripsi: true },
				where: eq(tableEkstrakurikulerTujuan.ekstrakurikulerId, ekstrakurikulerId),
				orderBy: asc(tableEkstrakurikulerTujuan.createdAt)
			})
			.catch(() => [])
	]);

	try {
		const items = await requestAiJson({
			settings,
			prompt: buildEkstraTpPrompt({
				namaEkstra: found.ekstra.nama,
				jenjangLabel: ctx.jenjangLabel,
				kelasLabel: found.kelasNama,
				semuaKelas: Boolean(found.ekstra.semuaKelas),
				fokus,
				jumlah,
				existingTujuan: existingRows.map((r) => r.deskripsi)
			}),
			responseSchema: RESPONSE_SCHEMA,
			parse: (raw) => parseEkstraTpPayload(raw)
		});

		return json({ items });
	} catch (err) {
		const { status, message } = formatAiApiError(err);
		return json({ message }, { status });
	}
};
