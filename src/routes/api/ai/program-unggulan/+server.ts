import {
	buildProgramUnggulanDeskripsiPrompt,
	buildProgramUnggulanMateriPrompt,
	buildProgramUnggulanStandarPrompt,
	parseProgramUnggulanDeskripsiPayload,
	parseProgramUnggulanMateriPayload,
	parseProgramUnggulanStandarPayload
} from '$lib/ai-assist-prompts';
import { nilaiKePredikat, parseNilaiProgramUnggulan } from '$lib/program-unggulan';
import { getAiSettings } from '$lib/server/ai';
import { formatAiApiError, requestAiJson } from '$lib/server/ai-assist';
import db from '$lib/server/db';
import { ensureProgramUnggulanSchema } from '$lib/server/db/ensure-program-unggulan';
import {
	tableProgramUnggulan,
	tableProgramUnggulanMateri,
	tableSekolah
} from '$lib/server/db/schema';
import { canManageProgramUnggulan } from '$lib/server/program-unggulan';
import { resolveJenjangLabel } from '$lib/statics';
import { isAdminUser } from '../../../pengguna/permissions';
import { json } from '@sveltejs/kit';
import { and, asc, eq } from 'drizzle-orm';

const MATERI_SCHEMA = {
	type: 'object',
	properties: {
		items: {
			type: 'array',
			items: {
				type: 'object',
				properties: {
					judul: { type: 'string' },
					subMateri: { type: 'array', items: { type: 'string' } }
				},
				required: ['judul', 'subMateri']
			}
		}
	},
	required: ['items']
};

const DESKRIPSI_SCHEMA = {
	type: 'object',
	properties: {
		items: {
			type: 'array',
			items: {
				type: 'object',
				properties: {
					muridId: { type: 'integer' },
					deskripsi: { type: 'string' }
				},
				required: ['muridId', 'deskripsi']
			}
		}
	},
	required: ['items']
};

const STANDAR_SCHEMA = {
	type: 'object',
	properties: {
		standarKompetensi: { type: 'string' }
	},
	required: ['standarKompetensi']
};

/** Maksimum siswa per permintaan agar respons AI tetap ringkas dan valid. */
const MAKS_SISWA_PER_REQUEST = 25;

export const POST = async ({ request, locals }) => {
	const user = locals.user;
	const sekolahId = locals.sekolah?.id;
	if (!user || !sekolahId) {
		return json({ message: 'Sesi berakhir. Silakan login kembali.' }, { status: 401 });
	}

	let body: {
		mode?: unknown;
		programId?: unknown;
		nama?: unknown;
		judul?: unknown;
		labelKolomMateri?: unknown;
		jumlah?: unknown;
		topik?: unknown;
		entries?: unknown;
	};
	try {
		body = await request.json();
	} catch {
		return json({ message: 'Data permintaan tidak valid.' }, { status: 400 });
	}

	const mode =
		body.mode === 'standar'
			? 'standar'
			: body.mode === 'deskripsi'
				? 'deskripsi'
				: body.mode === 'materi'
					? 'materi'
					: null;
	if (!mode) {
		return json({ message: 'Mode AI tidak dikenali.' }, { status: 400 });
	}
	if (mode === 'standar' && !isAdminUser(user)) {
		return json(
			{ message: 'Hanya admin atau kepala sekolah yang dapat menyiapkan standar program baru.' },
			{ status: 403 }
		);
	}

	if (mode === 'standar') {
		const nama = typeof body.nama === 'string' ? body.nama.trim() : '';
		if (!nama) {
			return json({ message: 'Isi Nama Program terlebih dahulu.' }, { status: 400 });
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
		const sekolahRow = await db.query.tableSekolah.findFirst({
			columns: { jenjangPendidikan: true, jenjangVariant: true },
			where: eq(tableSekolah.id, sekolahId)
		});
		const jenjangLabel =
			resolveJenjangLabel(sekolahRow?.jenjangPendidikan, sekolahRow?.jenjangVariant) || 'SMK';
		try {
			const standarKompetensi = await requestAiJson({
				settings,
				prompt: buildProgramUnggulanStandarPrompt({
					namaProgram: nama,
					judul: typeof body.judul === 'string' ? body.judul : null,
					labelKolomMateri:
						typeof body.labelKolomMateri === 'string' ? body.labelKolomMateri : null,
					jenjangLabel
				}),
				responseSchema: STANDAR_SCHEMA,
				parse: parseProgramUnggulanStandarPayload
			});
			return json({ standarKompetensi });
		} catch (err) {
			const { status, message } = formatAiApiError(err);
			return json({ message }, { status });
		}
	}

	const programId = Number(body.programId);
	if (!Number.isInteger(programId) || programId <= 0) {
		return json({ message: 'Program unggulan tidak valid.' }, { status: 400 });
	}

	await ensureProgramUnggulanSchema();
	const program = await db.query.tableProgramUnggulan.findFirst({
		where: and(
			eq(tableProgramUnggulan.id, programId),
			eq(tableProgramUnggulan.sekolahId, sekolahId)
		),
		with: {
			materi: {
				columns: { id: true, judul: true },
				orderBy: [asc(tableProgramUnggulanMateri.urutan), asc(tableProgramUnggulanMateri.id)]
			}
		}
	});
	if (!program) {
		return json({ message: 'Program unggulan tidak ditemukan.' }, { status: 404 });
	}
	if (!canManageProgramUnggulan(user, program)) {
		return json(
			{ message: 'Anda tidak memiliki izin memakai AI untuk program unggulan ini.' },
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

	const sekolahRow = await db.query.tableSekolah.findFirst({
		columns: { jenjangPendidikan: true, jenjangVariant: true },
		where: eq(tableSekolah.id, sekolahId)
	});
	const jenjangLabel =
		resolveJenjangLabel(sekolahRow?.jenjangPendidikan, sekolahRow?.jenjangVariant) || 'SMK';

	try {
		if (mode === 'materi') {
			const jumlahRaw = Number(body.jumlah);
			const jumlah = Number.isInteger(jumlahRaw) ? Math.min(8, Math.max(1, jumlahRaw)) : 4;
			const topik = typeof body.topik === 'string' ? body.topik.trim().slice(0, 300) : '';

			const items = await requestAiJson({
				settings,
				prompt: buildProgramUnggulanMateriPrompt({
					namaProgram: program.nama,
					judul: program.judul,
					standarKompetensi: program.standarKompetensi,
					labelKolomMateri: program.labelKolomMateri,
					jenjangLabel,
					jumlah,
					topik,
					existingJudul: program.materi.map((m) => m.judul)
				}),
				responseSchema: MATERI_SCHEMA,
				parse: parseProgramUnggulanMateriPayload
			});
			return json({ items });
		}

		// mode === 'deskripsi'
		const rawEntries = Array.isArray(body.entries) ? body.entries : [];
		const materiById = new Map(program.materi.map((m) => [m.id, m.judul]));
		const siswa: Array<{
			muridId: number;
			nama: string;
			predikatAkhir: string;
			materi: Array<{ judul: string; predikat: string }>;
		}> = [];

		for (const raw of rawEntries.slice(0, MAKS_SISWA_PER_REQUEST)) {
			if (!raw || typeof raw !== 'object') continue;
			const entry = raw as {
				muridId?: unknown;
				nama?: unknown;
				scores?: Record<string, unknown>;
			};
			const muridId = Number(entry.muridId);
			if (!Number.isInteger(muridId) || muridId <= 0) continue;
			const materi: Array<{ judul: string; predikat: string }> = [];
			const angka: number[] = [];
			for (const [mIdStr, rawPred] of Object.entries(entry.scores ?? {})) {
				const judul = materiById.get(Number(mIdStr));
				if (!judul) continue;
				const nilai = parseNilaiProgramUnggulan(rawPred);
				if (nilai === null) continue;
				const predikat = nilaiKePredikat(nilai, program.batasA, program.batasB);
				if (!predikat) continue;
				materi.push({ judul, predikat });
				angka.push(nilai);
			}
			if (materi.length === 0) continue;
			const rata = angka.reduce((a, b) => a + b, 0) / angka.length;
			siswa.push({
				muridId,
				nama: typeof entry.nama === 'string' ? entry.nama.slice(0, 80) : `Siswa ${muridId}`,
				predikatAkhir: nilaiKePredikat(rata, program.batasA, program.batasB) ?? '-',
				materi
			});
		}

		if (siswa.length === 0) {
			return json(
				{ message: 'Isi predikat materi minimal satu siswa sebelum membuat deskripsi dengan AI.' },
				{ status: 400 }
			);
		}

		const items = await requestAiJson({
			settings,
			prompt: buildProgramUnggulanDeskripsiPrompt({
				namaProgram: program.nama,
				standarKompetensi: program.standarKompetensi,
				jenjangLabel,
				siswa
			}),
			responseSchema: DESKRIPSI_SCHEMA,
			timeoutMs: 60_000,
			parse: (raw) =>
				parseProgramUnggulanDeskripsiPayload(
					raw,
					siswa.map((s) => s.muridId)
				)
		});
		return json({ items });
	} catch (err) {
		const { status, message } = formatAiApiError(err);
		return json({ message }, { status });
	}
};
