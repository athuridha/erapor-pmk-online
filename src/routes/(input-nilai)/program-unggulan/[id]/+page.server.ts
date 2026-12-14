import { menurutNamaKelas } from '$lib/tingkat';
import { menurutNama } from '$lib/urutan-nama';
import { urutanNama } from '$lib/server/urutan-nama';
import { error, fail, redirect } from '@sveltejs/kit';
import { and, asc, eq, inArray } from 'drizzle-orm';
import type { Actions, PageServerLoad } from './$types';
import db from '$lib/server/db';
import { ensureProgramUnggulanSchema } from '$lib/server/db/ensure-program-unggulan';
import { runInChunks } from '$lib/server/db/chunk';
import {
	tableKelas,
	tableMurid,
	tableProgramUnggulan,
	tableProgramUnggulanMateri,
	tableProgramUnggulanNilai,
	tableProgramUnggulanPeserta
} from '$lib/server/db/schema';
import { managedWaliKelasIdSet } from '$lib/server/kelas-akses';
import { parseNilaiProgramUnggulan } from '$lib/program-unggulan';
import { canManageProgramUnggulan } from '$lib/server/program-unggulan';

function parseId(raw: unknown): number | null {
	const value = Number(raw);
	return Number.isInteger(value) && value > 0 ? value : null;
}

function parseUniqueIds(values: FormDataEntryValue[]): number[] {
	const set = new Set<number>();
	for (const raw of values) {
		const id = parseId(raw);
		if (id) set.add(id);
	}
	return [...set];
}

async function resolveEditableProgram(programId: number, locals: App.Locals) {
	if (!locals.user || !locals.sekolah?.id) {
		return { err: fail(401, { fail: 'Silakan login terlebih dahulu.' }), program: null };
	}
	await ensureProgramUnggulanSchema();
	const program = await db.query.tableProgramUnggulan.findFirst({
		where: and(
			eq(tableProgramUnggulan.id, programId),
			eq(tableProgramUnggulan.sekolahId, locals.sekolah.id)
		)
	});
	if (!program) {
		return { err: fail(404, { fail: 'Program unggulan tidak ditemukan.' }), program: null };
	}
	if (!canManageProgramUnggulan(locals.user, program)) {
		return {
			err: fail(403, { fail: 'Anda tidak memiliki izin mengelola program unggulan ini.' }),
			program: null
		};
	}
	return { err: null, program };
}

export const load: PageServerLoad = async ({ params, depends, locals }) => {
	depends('app:program-unggulan-detail');
	if (!locals.user) {
		throw redirect(303, '/login');
	}
	const sekolahId = locals.sekolah?.id;
	if (!sekolahId) {
		throw redirect(303, '/login');
	}

	const programId = parseId(params.id);
	if (!programId) {
		throw error(400, 'ID Program Unggulan tidak valid.');
	}

	await ensureProgramUnggulanSchema();

	const program = await db.query.tableProgramUnggulan.findFirst({
		where: and(
			eq(tableProgramUnggulan.id, programId),
			eq(tableProgramUnggulan.sekolahId, sekolahId)
		),
		with: {
			guru: { columns: { id: true, nama: true, nip: true } },
			semester: {
				columns: { id: true, nama: true, tipe: true },
				with: { tahunAjaran: { columns: { nama: true } } }
			},
			materi: {
				columns: { id: true, urutan: true, judul: true, subMateri: true },
				orderBy: [asc(tableProgramUnggulanMateri.urutan), asc(tableProgramUnggulanMateri.id)]
			},
			peserta: {
				columns: { id: true, muridId: true, deskripsi: true },
				with: {
					murid: {
						columns: { id: true, nama: true, nis: true, nisn: true, kelasId: true },
						with: { kelas: { columns: { id: true, nama: true } } }
					}
				}
			},
			nilais: {
				columns: { id: true, muridId: true, materiId: true, nilai: true }
			}
		}
	});

	if (!program) {
		throw error(404, 'Program Unggulan tidak ditemukan.');
	}

	const canEdit = canManageProgramUnggulan(locals.user, program);
	const waliSet = canEdit
		? new Set<number>()
		: await managedWaliKelasIdSet(locals.user, sekolahId, program.semesterId);

	const scopedPesertaRaw = program.peserta.filter((p) => {
		if (!p.murid) return false;
		if (canEdit) return true;
		return p.murid.kelasId != null && waliSet.has(p.murid.kelasId);
	});

	if (!canEdit && scopedPesertaRaw.length === 0) {
		throw error(403, 'Anda tidak berwenang mengakses Program Unggulan ini.');
	}

	const nilaiMap = new Map<string, number>();
	for (const n of program.nilais) {
		nilaiMap.set(`${n.muridId}:${n.materiId}`, n.nilai);
	}

	const pesertaList = scopedPesertaRaw
		.map((p) => {
			const murid = p.murid!;
			const scores: Record<number, number | null> = {};
			for (const m of program.materi) {
				const found = nilaiMap.get(`${murid.id}:${m.id}`);
				scores[m.id] = found !== undefined ? found : null;
			}
			return {
				id: p.id,
				muridId: murid.id,
				nama: murid.nama,
				nis: murid.nis ?? '',
				nisn: murid.nisn ?? '',
				kelasId: murid.kelasId ?? null,
				kelasNama: murid.kelas?.nama ?? '-',
				deskripsi: p.deskripsi ?? '',
				scores
			};
		})
		.sort(menurutNama);

	const [daftarKelas, semuaMuridAktif] = canEdit
		? await Promise.all([
				db.query.tableKelas.findMany({
					columns: { id: true, nama: true, fase: true },
					where: and(
						eq(tableKelas.sekolahId, sekolahId),
						eq(tableKelas.semesterId, program.semesterId)
					)
				}),
				db.query.tableMurid.findMany({
					columns: { id: true, nama: true, nis: true, nisn: true, kelasId: true },
					with: { kelas: { columns: { nama: true } } },
					where: and(
						eq(tableMurid.sekolahId, sekolahId),
						eq(tableMurid.semesterId, program.semesterId),
						eq(tableMurid.status, 'aktif'),
						eq(tableMurid.belumAdaKelas, false)
					),
					orderBy: urutanNama(tableMurid)
				})
			])
		: [[], []];

	return {
		meta: { title: `Program Unggulan · ${program.nama}` },
		canEdit,
		program: {
			id: program.id,
			nama: program.nama,
			judul: program.judul,
			standarKompetensi: program.standarKompetensi,
			labelKolomMateri: program.labelKolomMateri || 'Materi Pokok',
			labelJabatanGuru: program.labelJabatanGuru ?? null,
			batasA: program.batasA,
			batasB: program.batasB,
			guruNama: program.guru?.nama ?? null,
			guruNip: program.guru?.nip ?? null,
			semesterNama: program.semester?.nama ?? '',
			tahunAjaranNama: program.semester?.tahunAjaran?.nama ?? ''
		},
		materiList: program.materi,
		pesertaList,
		daftarKelas: daftarKelas.sort(menurutNamaKelas),
		semuaMuridAktif: semuaMuridAktif.map((m) => ({
			id: m.id,
			nama: m.nama,
			nis: m.nis ?? '',
			nisn: m.nisn ?? '',
			kelasId: m.kelasId,
			kelasNama: m.kelas?.nama ?? '-'
		}))
	};
};

export const actions: Actions = {
	async saveMateri({ params, request, locals }) {
		const programId = parseId(params.id);
		if (!programId) return fail(400, { fail: 'ID program tidak valid.' });
		const { err, program } = await resolveEditableProgram(programId, locals);
		if (err || !program) return err;

		const formData = await request.formData();
		const materiId = parseId(formData.get('materiId'));
		const judul = String(formData.get('judul') ?? '').trim();
		const subMateri = String(formData.get('subMateri') ?? '').trim();

		if (!judul) {
			return fail(400, { fail: 'Judul materi pokok wajib diisi.' });
		}
		if (judul.length > 150 || subMateri.length > 2000) {
			return fail(400, {
				fail: 'Judul materi maksimal 150 karakter dan submateri maksimal 2.000 karakter.'
			});
		}

		const now = new Date().toISOString();
		if (materiId) {
			await db
				.update(tableProgramUnggulanMateri)
				.set({ judul, subMateri, updatedAt: now })
				.where(
					and(
						eq(tableProgramUnggulanMateri.id, materiId),
						eq(tableProgramUnggulanMateri.programId, program.id)
					)
				);
			return { ok: true, message: 'Materi pokok berhasil diperbarui.' };
		}

		const existingMateri = await db.query.tableProgramUnggulanMateri.findMany({
			columns: { urutan: true },
			where: eq(tableProgramUnggulanMateri.programId, program.id)
		});
		const maxUrutan = existingMateri.reduce((acc, m) => Math.max(acc, m.urutan), 0);

		await db.insert(tableProgramUnggulanMateri).values({
			programId: program.id,
			urutan: maxUrutan + 1,
			judul,
			subMateri,
			createdAt: now,
			updatedAt: now
		});

		return { ok: true, message: 'Materi pokok berhasil ditambahkan.' };
	},

	async saveMateriBatch({ params, request, locals }) {
		const programId = parseId(params.id);
		if (!programId) return fail(400, { fail: 'ID program tidak valid.' });
		const { err, program } = await resolveEditableProgram(programId, locals);
		if (err || !program) return err;

		const formData = await request.formData();
		let items: Array<{ judul?: unknown; subMateri?: unknown }>;
		try {
			const parsed = JSON.parse(String(formData.get('payload') ?? '[]'));
			if (!Array.isArray(parsed)) throw new Error('bukan array');
			items = parsed;
		} catch {
			return fail(400, { fail: 'Data materi tidak valid.' });
		}
		if (items.length > 100) {
			return fail(400, { fail: 'Simpan maksimal 100 materi dalam satu permintaan.' });
		}

		const clean = items
			.map((it) => ({
				judul: String(it.judul ?? '')
					.trim()
					.slice(0, 150),
				subMateri: String(it.subMateri ?? '')
					.trim()
					.slice(0, 2000)
			}))
			.filter((it) => it.judul);
		if (!clean.length) {
			return fail(400, { fail: 'Tidak ada materi yang dapat disimpan.' });
		}

		const existingMateri = await db.query.tableProgramUnggulanMateri.findMany({
			columns: { urutan: true },
			where: eq(tableProgramUnggulanMateri.programId, program.id)
		});
		let urutan = existingMateri.reduce((acc, m) => Math.max(acc, m.urutan), 0);
		const now = new Date().toISOString();

		await db.insert(tableProgramUnggulanMateri).values(
			clean.map((it) => {
				urutan += 1;
				return {
					programId: program.id,
					urutan,
					judul: it.judul,
					subMateri: it.subMateri,
					createdAt: now,
					updatedAt: now
				};
			})
		);

		return { ok: true, message: `${clean.length} materi pokok berhasil ditambahkan.` };
	},

	async deleteMateri({ params, request, locals }) {
		const programId = parseId(params.id);
		if (!programId) return fail(400, { fail: 'ID program tidak valid.' });
		const { err, program } = await resolveEditableProgram(programId, locals);
		if (err || !program) return err;

		const formData = await request.formData();
		const materiId = parseId(formData.get('materiId'));
		if (!materiId) return fail(400, { fail: 'ID materi tidak valid.' });

		await db
			.delete(tableProgramUnggulanMateri)
			.where(
				and(
					eq(tableProgramUnggulanMateri.id, materiId),
					eq(tableProgramUnggulanMateri.programId, program.id)
				)
			);

		return { ok: true, message: 'Materi pokok berhasil dihapus.' };
	},

	async moveMateri({ params, request, locals }) {
		const programId = parseId(params.id);
		if (!programId) return fail(400, { fail: 'ID program tidak valid.' });
		const { err, program } = await resolveEditableProgram(programId, locals);
		if (err || !program) return err;

		const formData = await request.formData();
		const materiId = parseId(formData.get('materiId'));
		const direction = String(formData.get('direction') ?? '');
		if (!materiId || (direction !== 'up' && direction !== 'down')) {
			return fail(400, { fail: 'Permintaan urutan tidak valid.' });
		}

		const list = await db.query.tableProgramUnggulanMateri.findMany({
			columns: { id: true, urutan: true },
			where: eq(tableProgramUnggulanMateri.programId, program.id),
			orderBy: [asc(tableProgramUnggulanMateri.urutan), asc(tableProgramUnggulanMateri.id)]
		});
		const idx = list.findIndex((m) => m.id === materiId);
		const swapIdx = direction === 'up' ? idx - 1 : idx + 1;
		if (idx < 0 || swapIdx < 0 || swapIdx >= list.length) {
			return { ok: true };
		}

		const reordered = [...list];
		const temp = reordered[idx];
		reordered[idx] = reordered[swapIdx];
		reordered[swapIdx] = temp;

		const now = new Date().toISOString();
		await db.transaction(async (tx) => {
			for (let i = 0; i < reordered.length; i += 1) {
				await tx
					.update(tableProgramUnggulanMateri)
					.set({ urutan: i + 1, updatedAt: now })
					.where(eq(tableProgramUnggulanMateri.id, reordered[i].id));
			}
		});

		return { ok: true };
	},

	async addPesertaByKelas({ params, request, locals }) {
		const programId = parseId(params.id);
		if (!programId) return fail(400, { fail: 'ID program tidak valid.' });
		const { err, program } = await resolveEditableProgram(programId, locals);
		if (err || !program) return err;

		const formData = await request.formData();
		const kelasIds = parseUniqueIds(formData.getAll('kelasIds'));
		if (!kelasIds.length) {
			return fail(400, { fail: 'Pilih minimal satu kelas.' });
		}

		const muridRows = await db.query.tableMurid.findMany({
			columns: { id: true },
			where: and(
				eq(tableMurid.sekolahId, program.sekolahId),
				eq(tableMurid.semesterId, program.semesterId),
				eq(tableMurid.status, 'aktif'),
				eq(tableMurid.belumAdaKelas, false),
				inArray(tableMurid.kelasId, kelasIds)
			)
		});

		if (!muridRows.length) {
			return fail(400, { fail: 'Tidak ditemukan siswa aktif pada kelas yang dipilih.' });
		}

		const now = new Date().toISOString();
		const payload = muridRows.map((m) => ({
			sekolahId: program.sekolahId,
			programId: program.id,
			muridId: m.id,
			createdAt: now,
			updatedAt: now
		}));

		await runInChunks(payload, (chunk) =>
			db.insert(tableProgramUnggulanPeserta).values(chunk).onConflictDoNothing()
		);

		return {
			ok: true,
			message: `Siswa dari ${kelasIds.length} kelas berhasil ditambahkan sebagai peserta.`
		};
	},

	async addPesertaManual({ params, request, locals }) {
		const programId = parseId(params.id);
		if (!programId) return fail(400, { fail: 'ID program tidak valid.' });
		const { err, program } = await resolveEditableProgram(programId, locals);
		if (err || !program) return err;

		const formData = await request.formData();
		const muridIds = parseUniqueIds(formData.getAll('muridIds'));
		if (!muridIds.length) {
			return fail(400, { fail: 'Pilih minimal satu siswa.' });
		}

		const validMurids = await db
			.select({ id: tableMurid.id })
			.from(tableMurid)
			.innerJoin(tableKelas, eq(tableMurid.kelasId, tableKelas.id))
			.where(
				and(
					eq(tableMurid.sekolahId, program.sekolahId),
					eq(tableMurid.semesterId, program.semesterId),
					eq(tableMurid.status, 'aktif'),
					eq(tableMurid.belumAdaKelas, false),
					eq(tableKelas.sekolahId, program.sekolahId),
					eq(tableKelas.semesterId, program.semesterId),
					inArray(tableMurid.id, muridIds)
				)
			);

		if (validMurids.length !== muridIds.length) {
			return fail(400, {
				fail: 'Semua siswa harus aktif, memiliki kelas, dan berasal dari semester program.'
			});
		}

		const now = new Date().toISOString();
		const payload = validMurids.map((m) => ({
			sekolahId: program.sekolahId,
			programId: program.id,
			muridId: m.id,
			createdAt: now,
			updatedAt: now
		}));

		await runInChunks(payload, (chunk) =>
			db.insert(tableProgramUnggulanPeserta).values(chunk).onConflictDoNothing()
		);

		return { ok: true, message: `${validMurids.length} siswa berhasil ditambahkan.` };
	},

	async removePeserta({ params, request, locals }) {
		const programId = parseId(params.id);
		if (!programId) return fail(400, { fail: 'ID program tidak valid.' });
		const { err, program } = await resolveEditableProgram(programId, locals);
		if (err || !program) return err;

		const formData = await request.formData();
		const muridIds = parseUniqueIds(formData.getAll('muridIds'));
		if (!muridIds.length) {
			return fail(400, { fail: 'Pilih minimal satu peserta untuk dihapus.' });
		}

		await runInChunks(muridIds, async (chunk) => {
			await db
				.delete(tableProgramUnggulanNilai)
				.where(
					and(
						eq(tableProgramUnggulanNilai.programId, program.id),
						inArray(tableProgramUnggulanNilai.muridId, chunk)
					)
				);
			await db
				.delete(tableProgramUnggulanPeserta)
				.where(
					and(
						eq(tableProgramUnggulanPeserta.programId, program.id),
						inArray(tableProgramUnggulanPeserta.muridId, chunk)
					)
				);
		});

		return { ok: true, message: `${muridIds.length} peserta berhasil dihapus dari program.` };
	},

	async saveNilaiBatch({ params, request, locals }) {
		const programId = parseId(params.id);
		if (!programId) return fail(400, { fail: 'ID program tidak valid.' });
		const { err, program } = await resolveEditableProgram(programId, locals);
		if (err || !program) return err;

		const formData = await request.formData();
		const rawPayload = String(formData.get('payload') ?? '');
		if (!rawPayload) {
			return fail(400, { fail: 'Data nilai kosong.' });
		}

		let entries: Array<{
			muridId: number;
			deskripsi?: string | null;
			scores?: Record<string, string | number | null | undefined>;
		}>;
		try {
			const parsed = JSON.parse(rawPayload);
			if (!Array.isArray(parsed)) {
				return fail(400, { fail: 'Format data nilai tidak valid.' });
			}
			entries = parsed;
		} catch {
			return fail(400, { fail: 'Gagal membaca data nilai.' });
		}

		const [validPesertaRows, validMateriRows] = await Promise.all([
			db.query.tableProgramUnggulanPeserta.findMany({
				columns: { muridId: true },
				where: eq(tableProgramUnggulanPeserta.programId, program.id)
			}),
			db.query.tableProgramUnggulanMateri.findMany({
				columns: { id: true },
				where: eq(tableProgramUnggulanMateri.programId, program.id)
			})
		]);

		const validMuridSet = new Set(validPesertaRows.map((p) => p.muridId));
		const validMateriSet = new Set(validMateriRows.map((m) => m.id));
		const now = new Date().toISOString();

		for (const entry of entries) {
			if (!validMuridSet.has(entry.muridId)) continue;
			for (const [mIdStr, rawVal] of Object.entries(entry.scores ?? {})) {
				const materiId = Number(mIdStr);
				if (!validMateriSet.has(materiId)) continue;
				if (rawVal === '' || rawVal == null) continue;
				if (parseNilaiProgramUnggulan(rawVal) === null) {
					return fail(400, { fail: 'Isi nilai materi dengan angka antara 0 dan 100.' });
				}
			}
		}

		await db.transaction(async (tx) => {
			for (const entry of entries) {
				if (!validMuridSet.has(entry.muridId)) continue;
				const deskripsiClean = (entry.deskripsi ?? '').trim() || null;
				await tx
					.update(tableProgramUnggulanPeserta)
					.set({ deskripsi: deskripsiClean, updatedAt: now })
					.where(
						and(
							eq(tableProgramUnggulanPeserta.programId, program.id),
							eq(tableProgramUnggulanPeserta.muridId, entry.muridId)
						)
					);

				for (const [mIdStr, rawVal] of Object.entries(entry.scores ?? {})) {
					const materiId = Number(mIdStr);
					if (!validMateriSet.has(materiId)) continue;
					if (rawVal === '' || rawVal == null) {
						await tx
							.delete(tableProgramUnggulanNilai)
							.where(
								and(
									eq(tableProgramUnggulanNilai.programId, program.id),
									eq(tableProgramUnggulanNilai.muridId, entry.muridId),
									eq(tableProgramUnggulanNilai.materiId, materiId)
								)
							);
					} else {
						const num = parseNilaiProgramUnggulan(rawVal);
						if (num === null) continue;
						await tx
							.insert(tableProgramUnggulanNilai)
							.values({
								sekolahId: program.sekolahId,
								programId: program.id,
								muridId: entry.muridId,
								materiId,
								nilai: num,
								createdAt: now,
								updatedAt: now
							})
							.onConflictDoUpdate({
								target: [
									tableProgramUnggulanNilai.programId,
									tableProgramUnggulanNilai.muridId,
									tableProgramUnggulanNilai.materiId
								],
								set: { nilai: num, updatedAt: now }
							});
					}
				}
			}
		});

		return { ok: true, message: 'Nilai Program Unggulan disimpan.' };
	}
};
