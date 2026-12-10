import {
	buildPklCatatanPrompt,
	parsePklCatatanPayload,
	type PklCatatanStudentInput
} from '$lib/ai-assist-prompts';
import { getAiSettings } from '$lib/server/ai';
import { formatAiApiError, requestAiJson, resolveSekolahKelasContext } from '$lib/server/ai-assist';
import db from '$lib/server/db';
import { resolveSekolahAcademicContext } from '$lib/server/db/academic';
import { tablePklKelompok, tablePklTujuan } from '$lib/server/db/schema';
import { canAccessKelas } from '$lib/server/kelas-akses';
import { isAdminUser, isAuthorizedUser } from '../../../pengguna/permissions';
import { json } from '@sveltejs/kit';
import { and, asc, eq } from 'drizzle-orm';

const MAX_STUDENTS_PER_CALL = 10;

const RESPONSE_SCHEMA = {
	type: 'object',
	properties: {
		items: {
			type: 'array',
			items: {
				type: 'object',
				properties: {
					muridId: { type: 'integer' },
					aspek: {
						type: 'array',
						items: {
							type: 'object',
							properties: {
								tujuanId: { type: 'integer' },
								deskripsi: { type: 'string' }
							},
							required: ['tujuanId', 'deskripsi']
						}
					},
					catatanUmum: { type: 'string' }
				},
				required: ['muridId', 'aspek', 'catatanUmum']
			}
		}
	},
	required: ['items']
};

function predikatFromScore(n: number): string {
	if (n >= 90) return 'Sangat Baik';
	if (n >= 80) return 'Baik';
	if (n >= 70) return 'Cukup';
	return 'Perlu Bimbingan';
}

export const POST = async ({ request, locals }) => {
	const user = locals.user;
	const sekolahId = locals.sekolah?.id;
	if (!user || !sekolahId) {
		return json({ message: 'Sesi berakhir. Silakan login kembali.' }, { status: 401 });
	}
	if (!isAuthorizedUser(['input_nilai_pkl'], user)) {
		return json({ message: 'Anda tidak memiliki izin mengelola nilai PKL.' }, { status: 403 });
	}

	let body: {
		kelompokId?: unknown;
		students?: Array<{
			muridId?: unknown;
			nama?: unknown;
			scores?: Array<{ tujuanId?: unknown; skor?: unknown }>;
		}>;
	};
	try {
		body = await request.json();
	} catch {
		return json({ message: 'Data permintaan tidak valid.' }, { status: 400 });
	}

	const kelompokId = Number(body.kelompokId);
	if (!Number.isInteger(kelompokId) || kelompokId <= 0) {
		return json({ message: 'Kelompok PKL tidak valid.' }, { status: 400 });
	}

	const activeSemesterId =
		locals.activeSemesterId ?? (await resolveSekolahAcademicContext(sekolahId)).activeSemesterId;

	const kelompok = await db.query.tablePklKelompok.findFirst({
		columns: { id: true, kelasId: true, nama: true },
		with: {
			kelas: { columns: { nama: true, fase: true, semesterId: true } },
			perusahaan: { columns: { nama: true, bidangUsaha: true } },
			anggota: {
				columns: { muridId: true },
				with: { murid: { columns: { nama: true } } }
			}
		},
		where: and(eq(tablePklKelompok.id, kelompokId), eq(tablePklKelompok.sekolahId, sekolahId))
	});

	if (!kelompok || (activeSemesterId && kelompok.kelas?.semesterId !== activeSemesterId)) {
		return json({ message: 'Kelompok PKL tidak ditemukan pada semester aktif.' }, { status: 404 });
	}
	if (!isAdminUser(user) && !(await canAccessKelas(user, sekolahId, kelompok.kelasId))) {
		return json({ message: 'Anda tidak berwenang mengakses kelompok PKL ini.' }, { status: 403 });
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

	const memberNameById = new Map(
		kelompok.anggota.map((a) => [a.muridId, a.murid?.nama ?? `Murid #${a.muridId}`])
	);

	const rawStudents = Array.isArray(body.students) ? body.students : [];
	if (rawStudents.length === 0) {
		return json({ message: 'Pilih minimal satu murid yang sudah memiliki skor.' }, { status: 400 });
	}
	if (rawStudents.length > MAX_STUDENTS_PER_CALL) {
		return json(
			{ message: `Maksimal ${MAX_STUDENTS_PER_CALL} murid per permintaan AI.` },
			{ status: 400 }
		);
	}

	const [tujuanList, ctx] = await Promise.all([
		db.query.tablePklTujuan.findMany({
			columns: { id: true, deskripsi: true },
			where: eq(tablePklTujuan.sekolahId, sekolahId),
			orderBy: [asc(tablePklTujuan.urutan), asc(tablePklTujuan.id)]
		}),
		resolveSekolahKelasContext(sekolahId, kelompok.kelasId)
	]);

	if (tujuanList.length === 0) {
		return json({ message: 'Belum ada tujuan pembelajaran PKL.' }, { status: 400 });
	}

	const tujuanIdSet = new Set(tujuanList.map((t) => t.id));
	const students: PklCatatanStudentInput[] = [];

	for (const s of rawStudents) {
		const muridId = Number(s?.muridId);
		if (!Number.isInteger(muridId) || !memberNameById.has(muridId)) continue;
		const scores: PklCatatanStudentInput['scores'] = [];
		for (const sc of Array.isArray(s.scores) ? s.scores : []) {
			const tId = Number(sc?.tujuanId);
			if (!Number.isInteger(tId) || !tujuanIdSet.has(tId)) continue;
			const rawVal = sc?.skor;
			const num =
				typeof rawVal === 'number'
					? rawVal
					: typeof rawVal === 'string' && rawVal.trim() !== ''
						? Number(rawVal.trim().replace(',', '.'))
						: NaN;
			const validScore = Number.isFinite(num) && num >= 0 && num <= 100 ? num : null;
			scores.push({
				tujuanId: tId,
				skor: validScore,
				predikat: validScore != null ? predikatFromScore(validScore) : null
			});
		}
		if (scores.some((sc) => sc.skor != null)) {
			students.push({
				muridId,
				nama: memberNameById.get(muridId)!,
				scores
			});
		}
	}

	if (students.length === 0) {
		return json(
			{
				message:
					'Isi minimal satu skor nilai (0 sampai 100) terlebih dahulu agar AI dapat menyusun deskripsi.'
			},
			{ status: 400 }
		);
	}

	try {
		const items = await requestAiJson({
			settings,
			prompt: buildPklCatatanPrompt({
				perusahaanNama: kelompok.perusahaan?.nama ?? kelompok.nama,
				bidangUsaha: kelompok.perusahaan?.bidangUsaha ?? null,
				kelasLabel: ctx.kelasLabel ?? kelompok.kelas?.nama ?? null,
				jurusanLabel: ctx.jurusanLabel,
				tujuanList,
				students
			}),
			responseSchema: RESPONSE_SCHEMA,
			parse: (raw) =>
				parsePklCatatanPayload(
					raw,
					students.map((s) => s.muridId),
					tujuanList.map((t) => t.id)
				)
		});

		return json({ items });
	} catch (err) {
		const { status, message } = formatAiApiError(err);
		return json({ message }, { status });
	}
};
