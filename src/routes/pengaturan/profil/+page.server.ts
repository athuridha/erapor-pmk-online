import { invalidateSessionCache } from '$lib/server/auth';
import { invalidatePegawaiMasterCache } from '$lib/server/cache';
import db from '$lib/server/db';
import { tableAuthUser, tablePegawai } from '$lib/server/db/schema';
import { normalizeEmploymentStatus, statusKepegawaianOptions } from '$lib/profile';
import { eq } from 'drizzle-orm';
import { fail, redirect } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';

function toNullableString(value: FormDataEntryValue | null) {
	if (value == null) return null;
	const trimmed = String(value).trim();
	return trimmed ? trimmed : null;
}

export const load: PageServerLoad = async ({ locals }) => {
	const user = locals.user;
	if (!user) throw redirect(303, '/login');

	const profile = await db.query.tableAuthUser.findFirst({
		columns: {
			namaLengkap: true,
			tempatLahir: true,
			tanggalLahir: true,
			jenisKelamin: true,
			ijazah: true,
			tahunIjazah: true,
			statusKepegawaian: true
		},
		with: {
			// nama & NIP terintegrasi dengan data pegawai (diset di halaman /pengguna dan /kelas)
			pegawai: { columns: { nama: true, nip: true } }
		},
		where: eq(tableAuthUser.id, user.id)
	});

	return {
		meta: {
			title: 'Profil Saya'
		},
		profile: profile && {
			...profile,
			statusKepegawaian: normalizeEmploymentStatus(profile.statusKepegawaian)
		}
	};
};

export const actions: Actions = {
	save: async ({ request, locals }) => {
		if (!locals.user) throw redirect(303, '/login');

		const formData = await request.formData();

		const namaLengkap = toNullableString(formData.get('namaLengkap'));
		const nip = toNullableString(formData.get('nip'));
		const tempatLahir = toNullableString(formData.get('tempatLahir'));
		const tanggalLahir = toNullableString(formData.get('tanggalLahir'));
		const jenisKelamin = toNullableString(formData.get('jenisKelamin'));
		const ijazah = toNullableString(formData.get('ijazah'));
		const tahunIjazahRaw = toNullableString(formData.get('tahunIjazah'));
		const statusRaw = normalizeEmploymentStatus(
			toNullableString(formData.get('statusKepegawaian'))
		);
		const statusKepegawaian =
			statusKepegawaianOptions.find((status) => status === statusRaw) ?? null;

		if (!namaLengkap) {
			return fail(400, { message: 'Nama lengkap wajib diisi.' });
		}
		const nama = namaLengkap;

		if (jenisKelamin && jenisKelamin !== 'L' && jenisKelamin !== 'P') {
			return fail(400, { message: 'Jenis kelamin tidak valid.' });
		}

		let tahunIjazah: number | null = null;
		if (tahunIjazahRaw) {
			const year = Number(tahunIjazahRaw);
			if (!Number.isInteger(year) || year < 1900 || year > 3000) {
				return fail(400, { message: 'Tahun lulus ijazah tidak valid.' });
			}
			tahunIjazah = year;
		}

		const timestamp = new Date().toISOString();

		// Nama lengkap & NIP terintegrasi dengan tabel pegawai:
		// update/link data pegawai agar konsisten dengan halaman /pengguna dan /kelas.
		try {
			await db.transaction(async (tx) => {
				const current = await tx.query.tableAuthUser.findFirst({
					columns: { id: true, pegawaiId: true },
					where: eq(tableAuthUser.id, locals.user!.id)
				});

				let pegawaiId = current?.pegawaiId ?? null;
				const pegawaiNip = nip ?? '';

				if (!pegawaiId) {
					// A name match is not proof of identity. Create a separate pegawai row
					// until an admin links this account to the correct employee record.
					const [p] = await tx
						.insert(tablePegawai)
						.values({
							nama,
							nip: pegawaiNip,
							sekolahId: locals.sekolah?.id ?? undefined,
							createdAt: timestamp,
							updatedAt: timestamp
						})
						.returning({ id: tablePegawai.id });
					pegawaiId = p?.id ?? null;
				}

				if (pegawaiId) {
					await tx
						.update(tablePegawai)
						.set({
							nama,
							nip: pegawaiNip,
							updatedAt: timestamp
						})
						.where(eq(tablePegawai.id, pegawaiId));
				}

				await tx
					.update(tableAuthUser)
					.set({
						namaLengkap: nama,
						pegawaiId: pegawaiId ?? undefined,
						tempatLahir,
						tanggalLahir,
						jenisKelamin: (jenisKelamin as 'L' | 'P') ?? null,
						ijazah,
						tahunIjazah,
						statusKepegawaian,
						updatedAt: timestamp
					})
					.where(eq(tableAuthUser.id, locals.user!.id));
			});
		} catch (error) {
			console.error('Failed to save profile', error);
			return fail(500, { message: 'Gagal menyimpan profil. Coba lagi.' });
		}

		invalidatePegawaiMasterCache();
		invalidateSessionCache(locals.user.id);
		return { message: 'Profil berhasil diperbarui.' };
	}
};
