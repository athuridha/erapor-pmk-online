import db from '$lib/server/db';
import { resolveSekolahAcademicContext } from '$lib/server/db/academic';
import { canAccessKelas } from '$lib/server/kelas-akses';
import { DEFAULT_SMK_JURUSAN_MAP, ensureJurusanSchema } from '$lib/server/db/ensure-jurusan';
import {
	ensureTeknikPenilaianSchema,
	seedDefaultTeknikPenilaian
} from '$lib/server/db/ensure-teknik-penilaian';
import { tableMataPelajaran, tableTeknikPenilaian } from '$lib/server/db/schema';
import { formatFaseLabel } from '$lib/ai-prompts';
import { isSmkJenjang } from '$lib/rapor-kelompok';
import {
	ADMIN_TYPES,
	generateTujuanPembelajaran,
	getAiSettings,
	withAi429Retry
} from '$lib/server/ai';
import { enqueueAi } from '$lib/server/ai-queue';
import { normalizeKodeJurusan, parseKelasKelompok } from '$lib/tingkat';
import { json } from '@sveltejs/kit';
import { asc, eq } from 'drizzle-orm';

const ALLOWED_USER_TYPES = ['admin', 'kepala_sekolah', 'user', 'wali_kelas'];

const MAX_LINGKUP_MATERI = 20;
const MAX_TUJUAN_PEMBELAJARAN = 20;
const MAX_CAPAIAN_PEMBELAJARAN_LENGTH = 12_000;

export const POST = async ({ request, locals }) => {
	// One deadline covers queueing, retries and the response body within the 60s deployment budget.
	const signal = AbortSignal.any([request.signal, AbortSignal.timeout(50_000)]);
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
	const maxLingkupMateri = Number(body.maxLingkupMateri);
	const maxTujuanPembelajaran = Number(body.maxTujuanPembelajaran);
	if (capaianPembelajaran.length > MAX_CAPAIAN_PEMBELAJARAN_LENGTH) {
		return json(
			{ message: `Capaian pembelajaran maksimal ${MAX_CAPAIAN_PEMBELAJARAN_LENGTH} karakter.` },
			{ status: 400 }
		);
	}

	if (!Number.isFinite(mapelId)) {
		return json({ message: 'Mata pelajaran tidak valid.' }, { status: 400 });
	}
	if (
		!Number.isInteger(maxLingkupMateri) ||
		maxLingkupMateri < 1 ||
		maxLingkupMateri > MAX_LINGKUP_MATERI
	) {
		return json(
			{ message: `Maksimal Lingkup Materi harus antara 1–${MAX_LINGKUP_MATERI}.` },
			{ status: 400 }
		);
	}
	if (
		!Number.isInteger(maxTujuanPembelajaran) ||
		maxTujuanPembelajaran < 1 ||
		maxTujuanPembelajaran > MAX_TUJUAN_PEMBELAJARAN
	) {
		return json(
			{ message: `Maksimal Tujuan Pembelajaran harus antara 1–${MAX_TUJUAN_PEMBELAJARAN}.` },
			{ status: 400 }
		);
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

	await Promise.all([ensureJurusanSchema(), ensureTeknikPenilaianSchema()]);

	const mapel = await db.query.tableMataPelajaran.findFirst({
		where: eq(tableMataPelajaran.id, mapelId),
		with: { kelas: { with: { semester: true, jurusan: true } } }
	});
	if (!mapel) {
		return json({ message: 'Mata pelajaran tidak ditemukan.' }, { status: 404 });
	}
	if (locals.sekolah?.id && mapel.kelas.sekolahId !== locals.sekolah.id) {
		return json({ message: 'Mata pelajaran tidak ditemukan.' }, { status: 404 });
	}
	if (locals.sekolah?.id) {
		const academic = await resolveSekolahAcademicContext(locals.sekolah.id);
		if (academic.activeSemesterId && mapel.kelas.semesterId !== academic.activeSemesterId) {
			return json(
				{ message: 'Mata pelajaran tidak ditemukan pada semester aktif.' },
				{ status: 404 }
			);
		}
		if (!(await canAccessKelas(user, locals.sekolah.id, mapel.kelasId))) {
			return json(
				{ message: 'Anda tidak memiliki akses ke kelas mata pelajaran ini.' },
				{ status: 403 }
			);
		}
	}

	let teknikRows = await db.query.tableTeknikPenilaian.findMany({
		columns: { id: true, nama: true, singkatan: true, keterangan: true },
		where: eq(tableTeknikPenilaian.sekolahId, mapel.kelas.sekolahId),
		orderBy: [asc(tableTeknikPenilaian.urutan), asc(tableTeknikPenilaian.nama)]
	});
	if (teknikRows.length === 0) {
		await seedDefaultTeknikPenilaian(mapel.kelas.sekolahId);
		teknikRows = await db.query.tableTeknikPenilaian.findMany({
			columns: { id: true, nama: true, singkatan: true, keterangan: true },
			where: eq(tableTeknikPenilaian.sekolahId, mapel.kelas.sekolahId),
			orderBy: [asc(tableTeknikPenilaian.urutan), asc(tableTeknikPenilaian.nama)]
		});
	}

	const kelas = mapel.kelas;
	const parsedKelompok = parseKelasKelompok(kelas.nama);
	const jurusanKode =
		kelas.jurusan?.kode ??
		(parsedKelompok.jurusan ? normalizeKodeJurusan(parsedKelompok.jurusan) : null);
	const jurusanNama =
		kelas.jurusan?.nama ?? (jurusanKode ? (DEFAULT_SMK_JURUSAN_MAP[jurusanKode] ?? null) : null);
	const faseClean = formatFaseLabel(kelas.fase) || null;
	const jenjangLabel = isSmkJenjang(
		locals.sekolah?.jenjangVariant,
		locals.sekolah?.jenjangPendidikan
	)
		? 'SMK'
		: locals.sekolah?.jenjangPendidikan?.toUpperCase() || null;
	const kelasLabel = `Kelas ${kelas.nama}${faseClean ? ` (${faseClean})` : ''}`;
	const semesterAktif = kelas.semester?.nama?.trim() || '';

	try {
		// Serialize per API key with spacing so shared school-key traffic stays
		// under the provider's rate limit; personal keys get their own lane.
		const { groups, warning } = await enqueueAi(
			settings.apiKey,
			() =>
				withAi429Retry(
					() =>
						generateTujuanPembelajaran(
							{
								apiKey: settings.apiKey,
								model: settings.model,
								baseUrl: settings.baseUrl,
								capaianPembelajaran,
								mapelNama: mapel.nama,
								kelasLabel,
								semesterAktif,
								maxLingkupMateri,
								maxTujuanPembelajaran,
								tingkatLabel: parsedKelompok.tingkatLabel,
								fase: faseClean,
								jurusanKode,
								jurusanNama,
								jenjangLabel,
								sertakanSumatif: body.sertakanSumatif === true,
								sumatifPerTp: body.sertakanSumatif === true && body.sumatifPerTp === true,
								teknikPenilaianOptions: teknikRows
							},
							signal
						),
					signal
				),
			signal
		);
		return json({
			data: { groups, warning, teknikPenilaianList: teknikRows },
			message: 'Tujuan pembelajaran dan teknik penilaian berhasil digenerate.'
		});
	} catch (err) {
		if (signal.aborted)
			return json(
				{
					message:
						'Waktu tunggu AI habis. Coba lagi dengan lebih sedikit lingkup atau TP per lingkup.'
				},
				{ status: 504 }
			);
		const message = (err as Error).message || 'Gagal menyusun tujuan pembelajaran.';
		return json({ message }, { status: 500 });
	}
};
