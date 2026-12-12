import { buildJurnalCatatanPrompt, parseJurnalCatatanPayload } from '$lib/ai-assist-prompts';
import { getAiSettings } from '$lib/server/ai';
import { formatAiApiError, requestAiJson, resolveSekolahKelasContext } from '$lib/server/ai-assist';
import db from '$lib/server/db';
import { resolveSekolahAcademicContext } from '$lib/server/db/academic';
import { tableKelas, tableMataPelajaran } from '$lib/server/db/schema';
import { canAccessKelas } from '$lib/server/kelas-akses';
import { bolehAksesMapel } from '$lib/server/mapel-access';
import { isAdminUser } from '../../../pengguna/permissions';
import { json } from '@sveltejs/kit';
import { and, eq } from 'drizzle-orm';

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

	const kelasId = Number(body.kelasId);
	const mapelId = Number(body.mataPelajaranId);
	if (!Number.isInteger(kelasId) || kelasId <= 0) {
		return json({ message: 'Pilih kelas yang valid terlebih dahulu.' }, { status: 400 });
	}
	if (!Number.isInteger(mapelId) || mapelId <= 0) {
		return json({ message: 'Pilih mata pelajaran yang valid terlebih dahulu.' }, { status: 400 });
	}

	const academic = await resolveSekolahAcademicContext(sekolahId);
	const activeSemesterId = academic.activeSemesterId;
	const kelas = await db.query.tableKelas.findFirst({
		columns: { id: true },
		where: and(
			eq(tableKelas.id, kelasId),
			eq(tableKelas.sekolahId, sekolahId),
			activeSemesterId ? eq(tableKelas.semesterId, activeSemesterId) : undefined
		)
	});
	if (!kelas) {
		return json({ message: 'Kelas tidak ditemukan pada semester aktif.' }, { status: 404 });
	}

	if (
		!isAdminUser(user) &&
		!(await canAccessKelas(user, sekolahId, kelasId, { semesterId: activeSemesterId }))
	) {
		return json({ message: 'Anda tidak berwenang mengakses kelas ini.' }, { status: 403 });
	}

	const mapel = await db.query.tableMataPelajaran.findFirst({
		columns: { id: true, nama: true, kelasId: true },
		where: and(eq(tableMataPelajaran.id, mapelId), eq(tableMataPelajaran.kelasId, kelasId))
	});
	if (!mapel) {
		return json({ message: 'Mata pelajaran tidak ditemukan di kelas ini.' }, { status: 404 });
	}
	if (
		user.type === 'user' &&
		!(await bolehAksesMapel(user, mapel, { sekolahId, semesterId: activeSemesterId }))
	) {
		return json({ message: 'Anda tidak berwenang mengakses mata pelajaran ini.' }, { status: 403 });
	}

	const lingkupMateri = typeof body.lingkupMateri === 'string' ? body.lingkupMateri.trim() : '';
	if (!lingkupMateri) {
		return json({ message: 'Pilih lingkup materi terlebih dahulu.' }, { status: 400 });
	}
	if (lingkupMateri.length > 1000) {
		return json({ message: 'Lingkup materi maksimal 1.000 karakter.' }, { status: 400 });
	}
	const tujuanPembelajaran =
		typeof body.tujuanPembelajaran === 'string' ? body.tujuanPembelajaran.trim() : '';
	if (tujuanPembelajaran.length > 2000) {
		return json({ message: 'Tujuan pembelajaran maksimal 2.000 karakter.' }, { status: 400 });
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

	const mapelNama = mapel.nama;

	const ctx = await resolveSekolahKelasContext(sekolahId, kelasId);

	try {
		const catatan = await requestAiJson({
			settings,
			prompt: buildJurnalCatatanPrompt({
				mapelNama: mapelNama || 'Mata Pelajaran',
				kelasLabel: ctx.kelasLabel,
				jurusanLabel: ctx.jurusanLabel,
				lingkupMateri,
				tujuanPembelajaran: tujuanPembelajaran || null,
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
