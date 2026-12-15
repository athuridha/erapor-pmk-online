import { normalizeEmploymentStatus } from '$lib/profile';
import { urutanNama } from '$lib/server/urutan-nama';
import { invalidatePegawaiMasterCache } from '$lib/server/cache';
import {
	deleteBlobFile,
	isBlobUrl,
	readBlobDataUri,
	shouldStoreInBlob,
	uploadBlobFile
} from '$lib/server/blob-storage';
import { error, fail } from '@sveltejs/kit';
import { and, asc, eq } from 'drizzle-orm';
import db from '$lib/server/db';
import {
	tableAuthUser,
	tableEkstrakurikuler,
	tableKelas,
	tableMataPelajaran,
	tablePegawai,
	tableSekolah
} from '$lib/server/db/schema';
import { resolveSekolahAcademicContext } from '$lib/server/db/academic';
import { authority } from '../../../../pengguna/utils.server';
import { isFullAdmin } from '../../../../pengguna/permissions';

const STATUS_AKTIF = ['aktif', 'nonaktif'];
const JENIS_KELAMIN = ['L', 'P'];
const FOTO_MAX_BYTES = 400_000;
const FOTO_MIME = new Set(['image/png', 'image/jpeg', 'image/webp']);

function teks(form: FormData, key: string) {
	return String(form.get(key) ?? '').trim();
}

function nullable(value: string) {
	return value ? value : null;
}

export async function load({ params, locals }) {
	authority('user_detail');
	const activeSekolahId = locals.sekolah?.id;
	if (!activeSekolahId) error(401, 'Sekolah aktif tidak ditemukan');

	const id = Number(params.id);
	if (!Number.isInteger(id) || id <= 0) error(400, 'ID guru tidak valid');

	const pegawai = await db.query.tablePegawai.findFirst({
		where: and(eq(tablePegawai.id, id), eq(tablePegawai.sekolahId, activeSekolahId))
	});
	if (!pegawai) error(404, 'Data guru tidak ditemukan');

	const account = await db.query.tableAuthUser.findFirst({
		where: eq(tableAuthUser.pegawaiId, id)
	});
	if (account && !isFullAdmin(locals.user)) {
		const targetRoles = Array.isArray(account.roles) ? account.roles : [];
		if (
			account.type === 'admin' ||
			account.operatorLevel === 'admin' ||
			targetRoles.includes('admin')
		) {
			error(403, 'Anda tidak berwenang mengakses profil akun admin global.');
		}
	}

	const sekolahId = locals.sekolah?.id ?? pegawai.sekolahId;
	const academic = sekolahId ? await resolveSekolahAcademicContext(sekolahId) : null;
	const activeSemesterId = academic?.activeSemesterId ?? null;
	const activeTahun = academic?.tahunAjaranList.find((t) => t.id === academic.activeTahunAjaranId);
	const activeSemester = activeTahun?.semester.find((s) => s.id === activeSemesterId);

	const [waliKelas, mapelRows, kelasRows, ekskul, kepsek] = await Promise.all([
		db
			.select({ id: tableKelas.id, nama: tableKelas.nama, fase: tableKelas.fase })
			.from(tableKelas)
			.where(
				and(
					eq(tableKelas.sekolahId, activeSekolahId),
					eq(tableKelas.waliKelasId, id),
					activeSemesterId ? eq(tableKelas.semesterId, activeSemesterId) : undefined
				)
			)
			.orderBy(asc(tableKelas.nama)),
		db
			.select({ id: tableMataPelajaran.id, nama: tableMataPelajaran.nama })
			.from(tableMataPelajaran)
			.innerJoin(tableKelas, eq(tableMataPelajaran.kelasId, tableKelas.id))
			.where(
				and(
					eq(tableKelas.sekolahId, activeSekolahId),
					eq(tableMataPelajaran.pengampuId, id),
					activeSemesterId ? eq(tableKelas.semesterId, activeSemesterId) : undefined
				)
			),
		db
			.select({ id: tableKelas.id, nama: tableKelas.nama, fase: tableKelas.fase })
			.from(tableMataPelajaran)
			.innerJoin(tableKelas, eq(tableMataPelajaran.kelasId, tableKelas.id))
			.where(
				and(
					eq(tableKelas.sekolahId, activeSekolahId),
					eq(tableMataPelajaran.pengampuId, id),
					activeSemesterId ? eq(tableKelas.semesterId, activeSemesterId) : undefined
				)
			)
			.orderBy(asc(tableKelas.nama)),
		account
			? db
					.select({ id: tableEkstrakurikuler.id, nama: tableEkstrakurikuler.nama })
					.from(tableEkstrakurikuler)
					.innerJoin(tableKelas, eq(tableEkstrakurikuler.kelasId, tableKelas.id))
					.where(
						and(
							eq(tableKelas.sekolahId, activeSekolahId),
							eq(tableEkstrakurikuler.pembinaUserId, account.id),
							activeSemesterId ? eq(tableKelas.semesterId, activeSemesterId) : undefined
						)
					)
					.orderBy(...urutanNama(tableEkstrakurikuler))
			: Promise.resolve([]),
		db.query.tableSekolah.findFirst({
			columns: { id: true },
			where: eq(tableSekolah.kepalaSekolahId, id)
		})
	]);

	return {
		pegawai: {
			id: pegawai.id,
			nama: pegawai.nama,
			nip: pegawai.nip,
			nik: pegawai.nik,
			nuptk: pegawai.nuptk,
			fotoProfil: isBlobUrl(pegawai.fotoProfil)
				? await readBlobDataUri(pegawai.fotoProfil)
				: pegawai.fotoProfil,
			jenisKelamin: pegawai.jenisKelamin,
			tempatLahir: pegawai.tempatLahir,
			tanggalLahir: pegawai.tanggalLahir,
			alamat: pegawai.alamat,
			noHp: pegawai.noHp,
			email: pegawai.email,
			statusKepegawaian: normalizeEmploymentStatus(pegawai.statusKepegawaian),
			jabatan: pegawai.jabatan,
			pangkatGolongan: pegawai.pangkatGolongan,
			statusAktif: pegawai.statusAktif ?? 'aktif',
			tanggalMulaiTugas: pegawai.tanggalMulaiTugas,
			pendidikanTerakhir: pegawai.pendidikanTerakhir,
			programStudi: pegawai.programStudi,
			hasTtd: !!pegawai.tandaTangan
		},
		account: account
			? {
					id: account.id,
					username: account.username,
					type: account.type,
					roles: [
						...(Array.isArray(account.roles)
							? account.roles.filter(
									(r) => r !== 'guru' && r !== 'wali_kelas' && r !== 'kepala_sekolah'
								)
							: []),
						...(mapelRows.length ? ['guru'] : []),
						...(waliKelas.length ? ['wali_kelas'] : []),
						...(kepsek ? ['kepala_sekolah'] : [])
					],
					permissionsCount: Array.isArray(account.permissions) ? account.permissions.length : 0
				}
			: null,
		sekolahNama: locals.sekolah?.nama ?? null,
		academic: {
			tahunAjaran: activeTahun?.nama ?? null,
			semester: activeSemester?.nama ?? null
		},
		waliKelas,
		mapel: Array.from(new Map(mapelRows.map((m) => [m.nama, m])).values()),
		kelas: Array.from(new Map(kelasRows.map((k) => [k.id, k])).values()),
		ekskul
	};
}

export const actions = {
	save: async ({ params, request, locals }) => {
		authority('user_set_permissions');
		const activeSekolahId = locals.sekolah?.id;
		if (!activeSekolahId) return fail(401, { message: 'Sekolah aktif tidak ditemukan' });

		const id = Number(params.id);
		if (!Number.isInteger(id) || id <= 0) return fail(400, { message: 'ID guru tidak valid' });

		const existing = await db.query.tablePegawai.findFirst({
			columns: { id: true, sekolahId: true, fotoProfil: true },
			where: and(eq(tablePegawai.id, id), eq(tablePegawai.sekolahId, activeSekolahId))
		});
		if (!existing) return fail(404, { message: 'Data guru tidak ditemukan di sekolah aktif' });

		if (!isFullAdmin(locals.user)) {
			const linkedAccount = await db.query.tableAuthUser.findFirst({
				columns: { type: true, operatorLevel: true, roles: true },
				where: eq(tableAuthUser.pegawaiId, id)
			});
			const targetRoles = Array.isArray(linkedAccount?.roles) ? linkedAccount.roles : [];
			if (
				linkedAccount &&
				(linkedAccount.type === 'admin' ||
					linkedAccount.operatorLevel === 'admin' ||
					targetRoles.includes('admin'))
			) {
				return fail(403, { message: 'Anda tidak berwenang mengubah profil akun admin global.' });
			}
		}

		const form = await request.formData();
		const nama = teks(form, 'nama');
		const nip = teks(form, 'nip');
		const nik = teks(form, 'nik');
		const nuptk = teks(form, 'nuptk');
		const jenisKelamin = teks(form, 'jenisKelamin');
		const tanggalLahir = teks(form, 'tanggalLahir');
		const tanggalMulaiTugas = teks(form, 'tanggalMulaiTugas');
		const email = teks(form, 'email');
		const noHp = teks(form, 'noHp');
		const statusAktif = teks(form, 'statusAktif') || 'aktif';

		if (!nama) return fail(400, { message: 'Nama wajib diisi.' });
		if (nik && !/^\d{16}$/.test(nik)) return fail(400, { message: 'NIK harus 16 digit angka.' });
		if (nip && !/^\d{8,18}$/.test(nip)) {
			return fail(400, { message: 'NIY harus berisi 8-18 digit angka.' });
		}
		if (nuptk && !/^\d{16}$/.test(nuptk)) {
			return fail(400, { message: 'NUPTK harus 16 digit angka.' });
		}
		if (jenisKelamin && !JENIS_KELAMIN.includes(jenisKelamin)) {
			return fail(400, { message: 'Jenis kelamin tidak valid.' });
		}
		if (!STATUS_AKTIF.includes(statusAktif)) {
			return fail(400, { message: 'Status keaktifan tidak valid.' });
		}
		if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
			return fail(400, { message: 'Format email tidak valid.' });
		}
		if (noHp && !/^[+0-9][0-9\s-]{7,19}$/.test(noHp)) {
			return fail(400, { message: 'Nomor HP tidak valid.' });
		}
		for (const [label, tanggal] of [
			['tanggal lahir', tanggalLahir],
			['tanggal mulai bertugas', tanggalMulaiTugas]
		] as const) {
			if (tanggal && !/^\d{4}-\d{2}-\d{2}$/.test(tanggal)) {
				return fail(400, { message: `Format ${label} tidak valid.` });
			}
		}

		const foto = form.get('foto');
		let fotoProfil: string | null | undefined;
		if (foto instanceof File && foto.size > 0) {
			if (!FOTO_MIME.has(foto.type)) {
				return fail(400, { message: 'Foto harus berupa PNG, JPG, atau WEBP.' });
			}
			if (foto.size > FOTO_MAX_BYTES) {
				return fail(400, { message: 'Ukuran foto maksimal 400 KB.' });
			}
			const buffer = Buffer.from(await foto.arrayBuffer());
			const isPng =
				buffer.length >= 8 &&
				buffer[0] === 0x89 &&
				buffer[1] === 0x50 &&
				buffer[2] === 0x4e &&
				buffer[3] === 0x47;
			const isJpg =
				buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
			const isWebp =
				buffer.length >= 12 &&
				buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
				buffer.subarray(8, 12).toString('ascii') === 'WEBP';
			if (!isPng && !isJpg && !isWebp) {
				return fail(400, { message: 'Isi file foto tidak valid (harus PNG, JPG, atau WEBP).' });
			}
			const safeMime = isPng ? 'image/png' : isJpg ? 'image/jpeg' : 'image/webp';
			if (shouldStoreInBlob('private')) {
				const ext = isPng ? 'png' : isJpg ? 'jpg' : 'webp';
				try {
					fotoProfil = (
						await uploadBlobFile(`pegawai-photo/${id}.${ext}`, buffer, safeMime, {
							access: 'private'
						})
					).url;
				} catch (cause) {
					console.error('[pegawai] profile photo upload failed', cause);
					return fail(502, { message: 'Foto gagal disimpan. Coba unggah lagi.' });
				}
			} else {
				fotoProfil = `data:${safeMime};base64,${buffer.toString('base64')}`;
			}
		} else if (teks(form, 'hapusFoto') === '1') {
			fotoProfil = null;
		}

		await db
			.update(tablePegawai)
			.set({
				...(fotoProfil !== undefined ? { fotoProfil } : {}),
				nama,
				nip,
				nik: nullable(nik),
				nuptk: nullable(nuptk),
				jenisKelamin: (jenisKelamin || null) as 'L' | 'P' | null,
				tempatLahir: nullable(teks(form, 'tempatLahir')),
				tanggalLahir: nullable(tanggalLahir),
				alamat: nullable(teks(form, 'alamat')),
				noHp: nullable(noHp),
				email: nullable(email),
				statusKepegawaian: normalizeEmploymentStatus(teks(form, 'statusKepegawaian')),
				jabatan: nullable(teks(form, 'jabatan')),
				pangkatGolongan: nullable(teks(form, 'pangkatGolongan')),
				statusAktif,
				tanggalMulaiTugas: nullable(tanggalMulaiTugas),
				pendidikanTerakhir: nullable(teks(form, 'pendidikanTerakhir')),
				programStudi: nullable(teks(form, 'programStudi')),
				updatedAt: new Date().toISOString()
			})
			.where(and(eq(tablePegawai.id, id), eq(tablePegawai.sekolahId, activeSekolahId)))
			.catch(async (cause) => {
				if (isBlobUrl(fotoProfil)) await deleteBlobFile(fotoProfil);
				throw cause;
			});

		if (
			fotoProfil !== undefined &&
			fotoProfil !== existing.fotoProfil &&
			isBlobUrl(existing.fotoProfil)
		) {
			await deleteBlobFile(existing.fotoProfil);
		}

		invalidatePegawaiMasterCache();
		return { success: true, message: 'Profil guru diperbarui' };
	}
};
