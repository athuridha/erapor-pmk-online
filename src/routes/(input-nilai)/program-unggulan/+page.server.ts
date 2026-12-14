import { urutanNama } from '$lib/server/urutan-nama';
import { fail, redirect } from '@sveltejs/kit';
import { and, eq } from 'drizzle-orm';
import type { Actions, PageServerLoad } from './$types';
import db from '$lib/server/db';
import { resolveSekolahAcademicContext } from '$lib/server/db/academic';
import { ensureProgramUnggulanSchema } from '$lib/server/db/ensure-program-unggulan';
import { tableAuthUser, tablePegawai, tableProgramUnggulan } from '$lib/server/db/schema';
import {
	DEFAULT_BATAS_A,
	DEFAULT_BATAS_B,
	DEFAULT_TELEPON_PROGRAM_UNGGULAN,
	DEFAULT_YAYASAN_PROGRAM_UNGGULAN
} from '$lib/program-unggulan';
import {
	canManageProgramUnggulan,
	loadAccessibleProgramUnggulan
} from '$lib/server/program-unggulan';
import { isAdminUser } from '../../pengguna/permissions';

function parseOptionalId(raw: FormDataEntryValue | null): number | null {
	const value = Number(raw);
	return Number.isInteger(value) && value > 0 ? value : null;
}

export const load: PageServerLoad = async ({ depends, locals }) => {
	depends('app:program-unggulan');
	if (!locals.user) {
		throw redirect(303, '/login');
	}
	const sekolahId = locals.sekolah?.id ?? null;
	if (!sekolahId) {
		throw redirect(303, '/login');
	}

	await ensureProgramUnggulanSchema();

	const academic = await resolveSekolahAcademicContext(sekolahId);
	const activeSemesterId = locals.activeSemesterId ?? academic.activeSemesterId;
	const isAdmin = isAdminUser(locals.user);

	let semesterLabel = '';
	let tahunAjaranLabel = '';
	if (activeSemesterId) {
		for (const ta of academic.tahunAjaranList) {
			const sem = ta.semester.find((s) => s.id === activeSemesterId);
			if (sem) {
				semesterLabel = sem.nama;
				tahunAjaranLabel = ta.nama;
				break;
			}
		}
	}

	const [programs, daftarPegawai] = await Promise.all([
		activeSemesterId
			? loadAccessibleProgramUnggulan({
					sekolahId,
					semesterId: activeSemesterId,
					user: locals.user
				})
			: Promise.resolve([]),
		isAdmin
			? db.query.tablePegawai.findMany({
					columns: { id: true, nama: true, nip: true },
					where: eq(tablePegawai.sekolahId, sekolahId),
					orderBy: urutanNama(tablePegawai)
				})
			: Promise.resolve([])
	]);

	return {
		meta: { title: 'Program Unggulan' },
		isAdmin,
		activeSemesterId,
		semesterLabel,
		tahunAjaranLabel,
		programs,
		daftarPegawai: daftarPegawai.filter((p) => p.nama.trim().length > 0)
	};
};

export const actions: Actions = {
	async saveProgram({ request, locals }) {
		if (!locals.user || !locals.sekolah?.id) {
			return fail(401, { fail: 'Silakan login terlebih dahulu.' });
		}
		await ensureProgramUnggulanSchema();

		const sekolahId = locals.sekolah.id;
		const academic = await resolveSekolahAcademicContext(sekolahId);
		const activeSemesterId = locals.activeSemesterId ?? academic.activeSemesterId;
		if (!activeSemesterId) {
			return fail(400, { fail: 'Semester aktif belum diatur.' });
		}

		const admin = isAdminUser(locals.user);
		const formData = await request.formData();
		const programId = parseOptionalId(formData.get('id'));
		const nama = String(formData.get('nama') ?? '').trim();
		const judulInput = String(formData.get('judul') ?? '').trim();
		const standarKompetensi = String(formData.get('standarKompetensi') ?? '').trim();
		const labelKolomMateri =
			String(formData.get('labelKolomMateri') ?? '').trim() || 'Materi Pokok';
		const labelJabatanGuru: string | null = null;
		const namaYayasan = DEFAULT_YAYASAN_PROGRAM_UNGGULAN;
		const telepon = DEFAULT_TELEPON_PROGRAM_UNGGULAN;
		const guruPegawaiIdInput = parseOptionalId(formData.get('guruPegawaiId'));
		const batasA = DEFAULT_BATAS_A;
		const batasB = DEFAULT_BATAS_B;

		if (!nama) {
			return fail(400, { fail: 'Nama program unggulan wajib diisi.' });
		}
		if (!standarKompetensi) {
			return fail(400, { fail: 'Standar kompetensi wajib diisi.' });
		}
		if (nama.length > 150 || judulInput.length > 200 || standarKompetensi.length > 4000) {
			return fail(400, {
				fail: 'Nama maksimal 150 karakter, judul 200 karakter, dan standar kompetensi 4.000 karakter.'
			});
		}

		const judul = judulInput || `PENGUATAN KOMPETENSI ${nama.toUpperCase()}`;
		const now = new Date().toISOString();

		let resolvedGuruPegawaiId: number | null = guruPegawaiIdInput;
		let resolvedGuruUserId: number | null = null;

		if (programId) {
			const existing = await db.query.tableProgramUnggulan.findFirst({
				where: and(
					eq(tableProgramUnggulan.id, programId),
					eq(tableProgramUnggulan.sekolahId, sekolahId)
				)
			});
			if (!existing) {
				return fail(404, { fail: 'Program unggulan tidak ditemukan.' });
			}
			if (!canManageProgramUnggulan(locals.user, existing)) {
				return fail(403, { fail: 'Anda tidak memiliki izin mengubah program unggulan ini.' });
			}

			if (!admin) {
				resolvedGuruPegawaiId = existing.guruPegawaiId;
				resolvedGuruUserId = existing.guruUserId;
			} else if (resolvedGuruPegawaiId) {
				const guruAccount = await db.query.tableAuthUser.findFirst({
					columns: { id: true },
					where: and(
						eq(tableAuthUser.sekolahId, sekolahId),
						eq(tableAuthUser.pegawaiId, resolvedGuruPegawaiId)
					)
				});
				resolvedGuruUserId = guruAccount?.id ?? null;
			}

			await db
				.update(tableProgramUnggulan)
				.set({
					nama,
					judul,
					standarKompetensi,
					labelKolomMateri,
					namaYayasan,
					telepon,
					guruPegawaiId: resolvedGuruPegawaiId,
					guruUserId: resolvedGuruUserId,
					labelJabatanGuru,
					batasA,
					batasB,
					updatedAt: now
				})
				.where(eq(tableProgramUnggulan.id, existing.id));

			return { ok: true, message: 'Program unggulan berhasil diperbarui.' };
		}

		if (!admin) {
			return fail(403, { fail: 'Hanya admin atau kepala sekolah yang dapat menambah program.' });
		}

		if (resolvedGuruPegawaiId) {
			const guruAccount = await db.query.tableAuthUser.findFirst({
				columns: { id: true },
				where: and(
					eq(tableAuthUser.sekolahId, sekolahId),
					eq(tableAuthUser.pegawaiId, resolvedGuruPegawaiId)
				)
			});
			resolvedGuruUserId = guruAccount?.id ?? null;
		}

		const inserted = await db
			.insert(tableProgramUnggulan)
			.values({
				sekolahId,
				semesterId: activeSemesterId,
				nama,
				judul,
				standarKompetensi,
				labelKolomMateri,
				namaYayasan,
				telepon,
				guruPegawaiId: resolvedGuruPegawaiId,
				guruUserId: resolvedGuruUserId,
				labelJabatanGuru,
				batasA,
				batasB,
				createdAt: now,
				updatedAt: now
			})
			.returning({ id: tableProgramUnggulan.id });

		return {
			ok: true,
			id: inserted[0]?.id ?? null,
			message: 'Program unggulan berhasil dibuat.'
		};
	},

	async deleteProgram({ request, locals }) {
		if (!locals.user || !locals.sekolah?.id) {
			return fail(401, { fail: 'Silakan login terlebih dahulu.' });
		}
		if (!isAdminUser(locals.user)) {
			return fail(403, { fail: 'Hanya admin atau kepala sekolah yang dapat menghapus program.' });
		}
		await ensureProgramUnggulanSchema();

		const formData = await request.formData();
		const programId = parseOptionalId(formData.get('id'));
		if (!programId) {
			return fail(400, { fail: 'ID program tidak valid.' });
		}

		await db
			.delete(tableProgramUnggulan)
			.where(
				and(
					eq(tableProgramUnggulan.id, programId),
					eq(tableProgramUnggulan.sekolahId, locals.sekolah.id)
				)
			);

		return { ok: true, message: 'Program unggulan berhasil dihapus.' };
	}
};
