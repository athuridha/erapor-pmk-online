import db from '$lib/server/db';
import { resolveSekolahAcademicContext } from '$lib/server/db/academic';
import { canAccessKelas } from '$lib/server/kelas-akses';
import { DEFAULT_SMK_JURUSAN_MAP, ensureJurusanSchema } from '$lib/server/db/ensure-jurusan';
import { tableMataPelajaran, tableTujuanPembelajaran } from '$lib/server/db/schema';
import { isSmkJenjang } from '$lib/rapor-kelompok';
import { ADMIN_TYPES, getAiSettings, withAi429Retry } from '$lib/server/ai';
import { generateRpm } from '$lib/server/ai-rpm';
import { enqueueAi } from '$lib/server/ai-queue';
import { normalizeKodeJurusan, parseKelasKelompok } from '$lib/tingkat';
import { json } from '@sveltejs/kit';
import { and, eq, inArray } from 'drizzle-orm';

const ALLOWED_USER_TYPES = ['admin', 'kepala_sekolah', 'user', 'wali_kelas'];
const MAX_PROMPT_FIELD_LENGTH = 3000;
const MAX_TUJUAN_IDS = 100;
const MAX_PROFIL_LULUSAN = 24;

export const POST = async ({ request, locals }) => {
	const user = locals.user;
	if (!user) {
		return json({ message: 'Sesi berakhir. Silakan login kembali.' }, { status: 401 });
	}
	if (!ALLOWED_USER_TYPES.includes(user.type)) {
		return json({ message: 'Anda tidak berhak menggunakan fitur ini.' }, { status: 403 });
	}

	let payload: unknown;
	try {
		payload = await request.json();
	} catch {
		return json({ message: 'Payload tidak valid.' }, { status: 400 });
	}

	const body = (payload ?? {}) as Record<string, unknown>;
	const mapelId = Number(body.mapelId);
	const capaianPembelajaran =
		typeof body.capaianPembelajaran === 'string' ? body.capaianPembelajaran.trim() : '';
	const lingkupMateri = typeof body.lingkupMateri === 'string' ? body.lingkupMateri.trim() : '';
	const tujuanPembelajaranIds = Array.isArray(body.tujuanPembelajaranIds)
		? body.tujuanPembelajaranIds.map(Number).filter(Number.isFinite)
		: [];
	const inputCustom = typeof body.inputCustom === 'string' ? body.inputCustom.trim() : '';
	const karakteristik = typeof body.karakteristik === 'string' ? body.karakteristik.trim() : '';
	const profilLulusan = Array.isArray(body.profilLulusan)
		? body.profilLulusan.map(String).filter(Boolean)
		: [];
	const promptFields = [
		capaianPembelajaran,
		lingkupMateri,
		inputCustom,
		karakteristik,
		...profilLulusan
	];
	if (
		promptFields.some((field) => Array.from(field).length > MAX_PROMPT_FIELD_LENGTH) ||
		tujuanPembelajaranIds.length > MAX_TUJUAN_IDS ||
		profilLulusan.length > MAX_PROFIL_LULUSAN
	) {
		return json({ message: 'Isi prompt RPM melebihi batas yang diizinkan.' }, { status: 400 });
	}

	if (!Number.isFinite(mapelId)) {
		return json({ message: 'Mata pelajaran tidak valid.' }, { status: 400 });
	}
	if (!lingkupMateri) {
		return json({ message: 'Lingkup materi wajib dipilih.' }, { status: 400 });
	}

	const settings = await getAiSettings(user);
	if (!settings) {
		return json(
			{
				message: ADMIN_TYPES.includes(user.type)
					? 'Fitur AI belum aktif. Setel kunci API di halaman Pengaturan.'
					: 'Fitur AI belum aktif. Setel kunci API pribadi Anda di halaman Pengaturan.'
			},
			{ status: 400 }
		);
	}

	await ensureJurusanSchema();

	const mapel = await db.query.tableMataPelajaran.findFirst({
		where: eq(tableMataPelajaran.id, mapelId),
		with: { kelas: { with: { semester: true, jurusan: true } } }
	});
	if (!mapel) {
		return json({ message: 'Mata pelajaran tidak ditemukan.' }, { status: 404 });
	}

	const kelas = mapel.kelas as {
		id: number;
		nama: string;
		fase: string | null;
		sekolahId: number;
		semesterId: number;
		jurusan?: { kode: string; nama: string } | null;
	};
	const kelasLabel = `Kelas ${kelas.nama}`;

	if (locals.sekolah?.id && kelas.sekolahId !== locals.sekolah.id) {
		return json({ message: 'Mata pelajaran tidak ditemukan.' }, { status: 404 });
	}
	if (locals.sekolah?.id) {
		const academic = await resolveSekolahAcademicContext(locals.sekolah.id);
		if (academic.activeSemesterId && kelas.semesterId !== academic.activeSemesterId) {
			return json(
				{ message: 'Mata pelajaran tidak ditemukan pada semester aktif.' },
				{ status: 404 }
			);
		}
		if (!(await canAccessKelas(user, locals.sekolah.id, kelas.id))) {
			return json(
				{ message: 'Anda tidak memiliki akses ke kelas mata pelajaran ini.' },
				{ status: 403 }
			);
		}
	}

	const parsedKelompok = parseKelasKelompok(kelas.nama);
	const jurusanKode =
		kelas.jurusan?.kode ??
		(parsedKelompok.jurusan ? normalizeKodeJurusan(parsedKelompok.jurusan) : null);
	const jurusanNama =
		kelas.jurusan?.nama ?? (jurusanKode ? (DEFAULT_SMK_JURUSAN_MAP[jurusanKode] ?? null) : null);
	const jenjangLabel = isSmkJenjang(
		locals.sekolah?.jenjangVariant,
		locals.sekolah?.jenjangPendidikan
	)
		? 'SMK'
		: locals.sekolah?.jenjangPendidikan?.toUpperCase() || null;

	const tujuanPembelajaran =
		tujuanPembelajaranIds.length > 0
			? await db
					.select({ deskripsi: tableTujuanPembelajaran.deskripsi })
					.from(tableTujuanPembelajaran)
					.where(
						and(
							eq(tableTujuanPembelajaran.mataPelajaranId, mapelId),
							inArray(tableTujuanPembelajaran.id, tujuanPembelajaranIds)
						)
					)
					.then((rows) => rows.map((r) => r.deskripsi))
			: [];

	try {
		const generated = await enqueueAi(settings.apiKey, () =>
			withAi429Retry(() =>
				generateRpm({
					apiKey: settings.apiKey,
					model: settings.model,
					baseUrl: settings.baseUrl,
					mapelNama: mapel.nama,
					kelasLabel,
					fase: kelas.fase,
					capaianPembelajaran,
					lingkupMateri,
					tujuanPembelajaran,
					inputCustom,
					karakteristik: karakteristik || undefined,
					profilLulusan,
					jurusanKode,
					jurusanNama,
					jenjangLabel
				})
			)
		);
		return json({ data: { generated }, message: 'RPM berhasil digenerate.' });
	} catch (err) {
		const message = (err as Error).message || 'Gagal generate RPM.';
		return json({ message }, { status: 500 });
	}
};
