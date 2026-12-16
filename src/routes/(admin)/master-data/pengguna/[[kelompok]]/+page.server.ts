import { menurutNamaKelas } from '$lib/tingkat';
import { nomorNiy } from '$lib/niy';
import { urutanNamaAkun } from '$lib/server/urutan-nama';
import { invalidatePegawaiMasterCache } from '$lib/server/cache';
import { error, fail } from '@sveltejs/kit';
import {
	and,
	asc,
	count,
	eq,
	inArray,
	isNotNull,
	isNull,
	ne,
	or,
	sql,
	type SQLWrapper
} from 'drizzle-orm';
import db from '$lib/server/db';
import { resolveSekolahAcademicContext } from '$lib/server/db/academic';
import { ensureEkstrakurikulerSchema } from '$lib/server/db/ensure-ekstrakurikuler';
import { tableAuthUser, tableKelas, tableMataPelajaran, tablePegawai } from '$lib/server/db/schema';
import { normalisasiBarisPerHalaman } from '$lib/utils/pagination';
import { hapusMasterData } from '$lib/admin/master-data.server';
import {
	deleteSessionsForUser,
	generateTemporaryPassword,
	hashNiyReset,
	hashPassword,
	invalidateSessionCache
} from '$lib/server/auth';
import { validatePasswordStrength } from '$lib/server/password-policy';
import {
	defaultPermissionsByType,
	isAdminUser,
	isFullAdmin
} from '../../../../pengguna/permissions';
import { bacaDaftarGuruDariBuffer } from '$lib/server/guru-import';

const MAKS_UPLOAD_DAFTAR = 2_000_000; // 2 MB

const KELOMPOK = {
	semua: {
		judul: 'Semua',
		deskripsi:
			'Seluruh akun pengguna sekolah: guru, wali kelas, pembina eskul, admin, dan kepala sekolah.',
		types: ['user', 'wali_kelas', 'pembina_eskul', 'admin', 'kepala_sekolah']
	},
	guru: {
		judul: 'Guru',
		deskripsi: 'Akun guru pengajar dan wali kelas (termasuk guru multi-role).',
		types: ['user', 'wali_kelas']
	},
	operator: {
		judul: 'Operator',
		deskripsi: 'Akun operator sekolah: admin dan kepala sekolah (termasuk guru multi-role).',
		types: ['admin', 'kepala_sekolah']
	},
	'pembina-eskul': {
		judul: 'Pembina Eskul',
		deskripsi:
			'Akun pembina ekstrakurikuler eksternal dan pengguna yang ditugaskan membina ekstrakurikuler.',
		types: ['pembina_eskul']
	}
} as const;

const GURU_TYPES = ['user', 'wali_kelas'] as const;

type AkunReset = Pick<
	typeof tableAuthUser.$inferSelect,
	'type' | 'roles' | 'operatorLevel' | 'sekolahId'
> & {
	pegawai: Pick<typeof tablePegawai.$inferSelect, 'nip' | 'sekolahId'> | null;
};

function kebijakanReset(akun: AkunReset, sekolahId: number) {
	// Some older rows contain the JSON string "null" instead of a role array.
	const roles = Array.isArray(akun.roles) ? akun.roles : [];
	if (
		!GURU_TYPES.some((role) => role === akun.type) ||
		akun.operatorLevel ||
		roles.some((role) => ['admin', 'operator', 'kepala_sekolah'].includes(role))
	)
		return { jenis: 'umum' } as const;
	const niy = nomorNiy(akun.pegawai?.nip).replace(/\s+/g, '');
	if (
		akun.sekolahId !== sekolahId ||
		akun.pegawai?.sekolahId !== sekolahId ||
		!/^\d+$/.test(niy) ||
		/^0+$/.test(niy)
	)
		return { jenis: 'tanpa-niy' } as const;
	return { jenis: 'niy', niy } as const;
}

type KunciKelompok = keyof typeof KELOMPOK;

function resolveKelompokKey(raw?: string): KunciKelompok | null {
	const value = (raw ?? '').trim().toLowerCase();
	if (!value || value === 'semua') return 'semua';
	if (value === 'pembina_eskul' || value === 'pembina-eskul') return 'pembina-eskul';
	if (value === 'guru' || value === 'operator') return value;
	return null;
}

function labelRole(role: string): string {
	switch (role) {
		case 'admin':
			return 'Admin';
		case 'kepala_sekolah':
			return 'Kepala Sekolah';
		case 'wali_kelas':
			return 'Wali Kelas';
		case 'pembina_eskul':
			return 'Pembina Eskul';
		case 'operator':
			return 'Operator';
		default:
			return 'Guru';
	}
}

export const load = async ({ params, locals, url }) => {
	const key = resolveKelompokKey(params.kelompok);
	if (!key) {
		throw error(404, 'Kelompok pengguna tidak ditemukan');
	}
	const kelompok = KELOMPOK[key];

	const sekolahId = locals.sekolah?.id ?? null;
	if (!sekolahId) {
		throw error(401, 'Sekolah aktif tidak ditemukan');
	}
	const user = locals.user;
	if (!user || !isAdminUser(user)) {
		throw error(403, 'Data pengguna hanya bisa dikelola admin dan kepala sekolah.');
	}

	await ensureEkstrakurikulerSchema();
	const academic = await resolveSekolahAcademicContext(sekolahId);
	const activeSemesterId = academic.activeSemesterId;

	const q = url.searchParams.get('q')?.trim() || null;
	const like = `%${q ?? ''}%`;
	const perHalaman = normalisasiBarisPerHalaman(url.searchParams.get('per_page'), 50);
	const page = Math.max(1, Number(url.searchParams.get('page')) || 1);

	const rolesAda = (role: string) =>
		sql`exists (select 1 from json_each(coalesce(${tableAuthUser.roles}, '[]')) where value = ${role})`;
	const kondisiOperatorGuru = and(
		isNotNull(tableAuthUser.operatorLevel),
		inArray(tableAuthUser.type, [...GURU_TYPES])
	);
	const kondisi: (SQLWrapper | undefined)[] = [];
	if (!isFullAdmin(user)) {
		kondisi.push(eq(tableAuthUser.sekolahId, sekolahId));
		kondisi.push(ne(tableAuthUser.type, 'admin'));
		kondisi.push(sql`coalesce(auth_user.operator_level, '') != 'admin'`);
		kondisi.push(
			sql`not exists (select 1 from json_each(coalesce(auth_user.roles, '[]')) where value = 'admin')`
		);
	}
	if (key === 'operator') {
		kondisi.push(
			or(
				inArray(tableAuthUser.type, [...kelompok.types]),
				kondisiOperatorGuru,
				rolesAda('operator'),
				rolesAda('kepala_sekolah')
			)
		);
	} else if (key === 'guru') {
		kondisi.push(or(inArray(tableAuthUser.type, [...kelompok.types]), rolesAda('guru')));
	} else if (key === 'pembina-eskul') {
		kondisi.push(
			or(
				eq(tableAuthUser.type, 'pembina_eskul'),
				activeSemesterId
					? sql`exists (select 1 from ekstrakurikuler e inner join kelas ke on ke.id = e.kelas_id where e.pembina_user_id = auth_user.id and ke.sekolah_id = ${sekolahId} and ke.semester_id = ${activeSemesterId})`
					: sql`exists (select 1 from ekstrakurikuler e inner join kelas ke on ke.id = e.kelas_id where e.pembina_user_id = auth_user.id and ke.sekolah_id = ${sekolahId})`
			)
		);
	}
	if (q) {
		kondisi.push(
			sql`(lower(auth_user.username) like ${like} or lower(coalesce(auth_user.nama_lengkap, '')) like ${like} or lower(coalesce(pegawai.nama, '')) like ${like} or lower(coalesce(pegawai.nik, '')) like ${like} or lower(coalesce(pegawai.nip, '')) like ${like})`
		);
	}

	const whereClause = kondisi.length ? and(...kondisi) : undefined;

	const [{ total }] = await db
		.select({ total: count() })
		.from(tableAuthUser)
		.leftJoin(tablePegawai, eq(tableAuthUser.pegawaiId, tablePegawai.id))
		.where(whereClause);

	const totalHalaman = Math.max(1, Math.ceil(total / perHalaman));
	const halamanSekarang = Math.min(page, totalHalaman);
	const offset = (halamanSekarang - 1) * perHalaman;

	const rows = await db
		.select({
			id: tableAuthUser.id,
			username: tableAuthUser.username,
			namaLengkap: tableAuthUser.namaLengkap,
			role: tableAuthUser.type,
			operatorLevel: tableAuthUser.operatorLevel,
			roles: tableAuthUser.roles,
			pegawaiId: tableAuthUser.pegawaiId,
			guruAktif: activeSemesterId
				? sql<number>`exists(select 1 from mata_pelajaran mp3 inner join kelas k3 on k3.id = mp3.kelas_id where mp3.pengampu_id = auth_user.pegawai_id and k3.sekolah_id = ${sekolahId} and k3.semester_id = ${activeSemesterId})`
				: sql<number>`exists(select 1 from mata_pelajaran mp3 inner join kelas k3 on k3.id = mp3.kelas_id where mp3.pengampu_id = auth_user.pegawai_id and k3.sekolah_id = ${sekolahId})`,
			waliAktif: activeSemesterId
				? sql<number>`exists(select 1 from kelas k3 where k3.wali_kelas_id = auth_user.pegawai_id and k3.sekolah_id = ${sekolahId} and k3.semester_id = ${activeSemesterId})`
				: sql<number>`exists(select 1 from kelas k3 where k3.wali_kelas_id = auth_user.pegawai_id and k3.sekolah_id = ${sekolahId})`,
			kepsekAktif: sql<number>`exists(select 1 from sekolah s3 where s3.kepala_sekolah_id = auth_user.pegawai_id and s3.id = ${sekolahId})`,
			pegawaiNama: tablePegawai.nama,
			sekolahId: tableAuthUser.sekolahId,
			pegawai: { sekolahId: tablePegawai.sekolahId, nip: tablePegawai.nip },
			nik: tablePegawai.nik,
			// Kelas ampu pada semester aktif.
			kelasDiampu: activeSemesterId
				? sql<
						string | null
					>`(select group_concat(distinct k.nama) from mata_pelajaran mp inner join kelas k on k.id = mp.kelas_id where mp.pengampu_id = auth_user.pegawai_id and k.sekolah_id = ${sekolahId} and k.semester_id = ${activeSemesterId})`
				: sql<
						string | null
					>`(select group_concat(distinct k.nama) from mata_pelajaran mp inner join kelas k on k.id = mp.kelas_id where mp.pengampu_id = auth_user.pegawai_id and k.sekolah_id = ${sekolahId})`,
			// Wali kelas = relasi wali_kelas_id pada tabel kelas pada semester aktif.
			waliKelas: activeSemesterId
				? sql<
						string | null
					>`(select group_concat(k2.nama, ', ') from kelas k2 where k2.wali_kelas_id = auth_user.pegawai_id and k2.sekolah_id = ${sekolahId} and k2.semester_id = ${activeSemesterId})`
				: sql<
						string | null
					>`(select group_concat(k2.nama, ', ') from kelas k2 where k2.wali_kelas_id = auth_user.pegawai_id and k2.sekolah_id = ${sekolahId})`,
			mapel: activeSemesterId
				? sql<
						string | null
					>`(select group_concat(distinct mp.nama) from mata_pelajaran mp inner join kelas k on k.id = mp.kelas_id where mp.pengampu_id = auth_user.pegawai_id and k.sekolah_id = ${sekolahId} and k.semester_id = ${activeSemesterId})`
				: sql<
						string | null
					>`(select group_concat(distinct mp.nama) from mata_pelajaran mp inner join kelas k on k.id = mp.kelas_id where mp.pengampu_id = auth_user.pegawai_id and k.sekolah_id = ${sekolahId})`,
			ekskulDibina: activeSemesterId
				? sql<
						string | null
					>`(select group_concat(e.nama, ', ') from ekstrakurikuler e inner join kelas ke on ke.id = e.kelas_id where e.pembina_user_id = auth_user.id and ke.sekolah_id = ${sekolahId} and ke.semester_id = ${activeSemesterId})`
				: sql<
						string | null
					>`(select group_concat(e.nama, ', ') from ekstrakurikuler e inner join kelas ke on ke.id = e.kelas_id where e.pembina_user_id = auth_user.id and ke.sekolah_id = ${sekolahId})`,
			izin: sql<number>`(select count(*) from json_each(auth_user.permissions))`,
			dibuat: tableAuthUser.createdAt
		})
		.from(tableAuthUser)
		.leftJoin(tablePegawai, eq(tableAuthUser.pegawaiId, tablePegawai.id))
		.where(whereClause)
		.orderBy(...urutanNamaAkun())
		.limit(perHalaman)
		.offset(offset);

	const baris = rows.map((row) => {
		// Role gabungan dari daftar roles tersimpan (mis. Guru + Admin).
		const savedRoles = (
			Array.isArray(row.roles) ? row.roles.filter((r) => typeof r === 'string') : []
		).filter((r) => r !== 'guru' && r !== 'wali_kelas' && r !== 'kepala_sekolah');
		const derivedRoles: string[] = [];
		if (row.guruAktif) derivedRoles.push('Guru');
		if (row.waliAktif) derivedRoles.push('Wali Kelas');
		if (row.kepsekAktif) derivedRoles.push('Kepala Sekolah');
		const manualRoles = savedRoles.map((r) => labelRole(r) ?? r);
		const roleLabel = [...manualRoles, ...derivedRoles].join(' + ') || 'Belum ada peran';
		return {
			id: row.id,
			nama: row.namaLengkap ?? row.pegawaiNama ?? row.username,
			role: roleLabel,
			rawType: row.role,
			operatorLevel: row.operatorLevel,
			username: row.username,
			pegawaiId: row.pegawaiId,
			bisaHapus: row.id !== 1 && row.username.trim().toLowerCase() !== 'admin',
			bisaReset: row.id !== user.id,
			jenisReset: kebijakanReset({ ...row, type: row.role }, sekolahId).jenis,
			nik: row.nik,
			nik_username: row.nik || row.username,
			kelasDiampu: row.kelasDiampu,
			waliKelas: row.waliKelas,
			mapel: row.mapel,
			ekskulDibina: row.ekskulDibina,
			izin: row.izin,
			dibuat: row.dibuat
		};
	});

	const [daftarKelas, daftarMapel] = await Promise.all([
		db
			.select({ id: tableKelas.id, nama: tableKelas.nama, fase: tableKelas.fase })
			.from(tableKelas)
			.where(
				activeSemesterId
					? and(eq(tableKelas.sekolahId, sekolahId), eq(tableKelas.semesterId, activeSemesterId))
					: eq(tableKelas.sekolahId, sekolahId)
			),
		db
			.select({
				id: tableMataPelajaran.id,
				nama: tableMataPelajaran.nama,
				kelasId: tableMataPelajaran.kelasId
			})
			.from(tableMataPelajaran)
			.innerJoin(tableKelas, eq(tableMataPelajaran.kelasId, tableKelas.id))
			.where(
				activeSemesterId
					? and(eq(tableKelas.sekolahId, sekolahId), eq(tableKelas.semesterId, activeSemesterId))
					: eq(tableKelas.sekolahId, sekolahId)
			)
			.orderBy(asc(tableMataPelajaran.nama))
	]);

	return {
		meta: {
			title: key === 'semua' ? 'Akun Pengguna' : `Akun Pengguna — ${kelompok.judul}`
		},
		kelompok: { key, judul: kelompok.judul, deskripsi: kelompok.deskripsi },
		baris,
		total,
		totalHalaman,
		perHalaman,
		daftarKelas: daftarKelas.sort(menurutNamaKelas),
		daftarMapel,
		filter: { q, page: halamanSekarang, perHalaman }
	};
};

function pastikanBolehKelola(locals: App.Locals): number {
	const sekolahId = locals.sekolah?.id;
	if (!sekolahId) throw error(401, 'Sekolah aktif tidak ditemukan');
	const user = locals.user;
	if (!user || !isAdminUser(user)) {
		throw error(403, 'Data pengguna hanya bisa dikelola admin dan kepala sekolah.');
	}
	return sekolahId;
}

export const actions = {
	async imporGuru({ request, locals, params }) {
		const sekolahId = pastikanBolehKelola(locals);
		const key = resolveKelompokKey(params.kelompok);

		if (key !== 'semua' && key !== 'guru') {
			return fail(400, { fail: 'Impor daftar hanya tersedia pada tab Semua atau Guru.' });
		}

		const formData = await request.formData();
		const file = formData.get('file');
		if (!(file instanceof File) || file.size === 0) {
			return fail(400, { fail: 'Pilih file daftar guru (.xlsx atau .csv).' });
		}
		if (file.size > MAKS_UPLOAD_DAFTAR) {
			return fail(400, { fail: 'Ukuran file maksimal 2 MB.' });
		}

		const pakaiSandiUsername = formData.get('sandi') !== 'tetap';
		const sandiTetap = String(formData.get('sandi_tetap') ?? '').trim();
		const perbaruiNama = formData.get('perbarui_nama') === 'ya';

		if (!pakaiSandiUsername) {
			if (!sandiTetap) return fail(400, { fail: 'Kata sandi tetap wajib diisi.' });
			const passwordError = validatePasswordStrength(sandiTetap);
			if (passwordError) return fail(400, { fail: passwordError });
		}

		let hasilBaca;
		try {
			const buffer = Buffer.from(await file.arrayBuffer());
			hasilBaca = await bacaDaftarGuruDariBuffer(buffer, file.name, file.type);
		} catch (err) {
			console.error('[master-data-pengguna] gagal membaca file daftar guru:', err);
			return fail(400, { fail: 'File tidak bisa dibaca. Pastikan format .xlsx atau .csv.' });
		}
		if (hasilBaca.error) {
			return fail(400, { fail: hasilBaca.error });
		}
		if (!hasilBaca.rows.length) {
			return fail(400, { fail: 'File tidak memiliki baris data guru.' });
		}

		let dibuat = 0;
		let diperbarui = 0;
		const dilewati: string[] = [];
		const kredensialSementara: Array<{ username: string; password: string }> = [];

		for (const row of hasilBaca.rows) {
			const { username, nama } = row;
			if (!username) {
				dilewati.push(`Baris ${row.barisNo} (${nama || 'tanpa nama'}): username/NIK/NIY kosong`);
				continue;
			}
			if (!nama) {
				dilewati.push(`Baris ${row.barisNo} (${username}): nama lengkap kosong`);
				continue;
			}
			if (row.nik && !/^\d{16}$/.test(row.nik)) {
				dilewati.push(`Baris ${row.barisNo} (${nama}): NIK harus 16 digit angka`);
				continue;
			}

			const profilPatch: Partial<typeof tablePegawai.$inferInsert> = {
				nama,
				sekolahId,
				updatedAt: new Date().toISOString()
			};
			if (row.nip) profilPatch.nip = row.nip;
			if (row.nik) profilPatch.nik = row.nik;
			if (row.nuptk) profilPatch.nuptk = row.nuptk;
			if (row.jenisKelamin) profilPatch.jenisKelamin = row.jenisKelamin;
			if (row.tempatLahir) profilPatch.tempatLahir = row.tempatLahir;
			if (row.tanggalLahir) profilPatch.tanggalLahir = row.tanggalLahir;
			if (row.alamat) profilPatch.alamat = row.alamat;
			if (row.noHp) profilPatch.noHp = row.noHp;
			if (row.email) profilPatch.email = row.email;
			if (row.statusKepegawaian) profilPatch.statusKepegawaian = row.statusKepegawaian;
			if (row.jabatan) profilPatch.jabatan = row.jabatan;
			if (row.pangkatGolongan) profilPatch.pangkatGolongan = row.pangkatGolongan;
			if (row.statusAktif) profilPatch.statusAktif = row.statusAktif;
			if (row.tanggalMulaiTugas) profilPatch.tanggalMulaiTugas = row.tanggalMulaiTugas;
			if (row.pendidikanTerakhir) profilPatch.pendidikanTerakhir = row.pendidikanTerakhir;
			if (row.programStudi) profilPatch.programStudi = row.programStudi;

			const normalized = username.toLowerCase();
			const [ada] = await db
				.select({
					id: tableAuthUser.id,
					pegawaiId: tableAuthUser.pegawaiId,
					sekolahId: tableAuthUser.sekolahId
				})
				.from(tableAuthUser)
				.where(eq(tableAuthUser.usernameNormalized, normalized))
				.limit(1);

			if (ada) {
				if (ada.sekolahId !== null && ada.sekolahId !== sekolahId) {
					dilewati.push(`${username}: username sudah dipakai di sekolah lain`);
					continue;
				}
				const [pegawai] = ada.pegawaiId
					? await db
							.select({ id: tablePegawai.id })
							.from(tablePegawai)
							.where(
								and(
									eq(tablePegawai.id, ada.pegawaiId),
									or(eq(tablePegawai.sekolahId, sekolahId), isNull(tablePegawai.sekolahId))
								)
							)
							.limit(1)
					: [];
				if (perbaruiNama && pegawai) {
					await db.update(tablePegawai).set(profilPatch).where(eq(tablePegawai.id, pegawai.id));
					invalidatePegawaiMasterCache();
					diperbarui += 1;
				} else if (perbaruiNama && !ada.pegawaiId && ada.sekolahId === sekolahId) {
					await db
						.update(tableAuthUser)
						.set({ namaLengkap: nama, updatedAt: new Date().toISOString() })
						.where(eq(tableAuthUser.id, ada.id));
					diperbarui += 1;
				} else {
					dilewati.push(`${username}: akun sudah ada`);
				}
				continue;
			}

			const isPembinaEksternal = row.role === 'pembina_eskul';
			let orang: { id: number; sekolahId: number | null } | undefined;
			if (!isPembinaEksternal) {
				const schoolScope = or(
					eq(tablePegawai.sekolahId, sekolahId),
					isNull(tablePegawai.sekolahId)
				);
				const priorityClauses: SQLWrapper[] = [];
				if (row.nik) priorityClauses.push(eq(tablePegawai.nik, row.nik));
				if (row.nip) priorityClauses.push(eq(tablePegawai.nip, row.nip));
				priorityClauses.push(eq(tablePegawai.nama, nama));

				for (const clause of priorityClauses) {
					const [matched] = await db
						.select({ id: tablePegawai.id, sekolahId: tablePegawai.sekolahId })
						.from(tablePegawai)
						.where(and(clause, schoolScope))
						.limit(1);
					if (matched) {
						orang = matched;
						break;
					}
				}

				if (orang) {
					const [terpakai] = await db
						.select({ id: tableAuthUser.id })
						.from(tableAuthUser)
						.where(eq(tableAuthUser.pegawaiId, orang.id))
						.limit(1);
					if (terpakai) {
						if (perbaruiNama) {
							await db.update(tablePegawai).set(profilPatch).where(eq(tablePegawai.id, orang.id));
							invalidatePegawaiMasterCache();
							diperbarui += 1;
						} else {
							dilewati.push(`${username}: ${nama} sudah punya akun`);
						}
						continue;
					}
					await db.update(tablePegawai).set(profilPatch).where(eq(tablePegawai.id, orang.id));
					invalidatePegawaiMasterCache();
				}
			}

			const sandi =
				row.kataSandi || (pakaiSandiUsername ? generateTemporaryPassword() : sandiTetap);
			if (row.kataSandi) {
				const errSandi = validatePasswordStrength(row.kataSandi);
				if (errSandi) {
					dilewati.push(`Baris ${row.barisNo} (${username}): ${errSandi}`);
					continue;
				}
				if (row.kataSandi.toLowerCase() === username.toLowerCase()) {
					dilewati.push(
						`Baris ${row.barisNo} (${username}): kata sandi tidak boleh sama dengan username`
					);
					continue;
				}
			}
			const { hash, salt } = hashPassword(sandi);
			const timestamp = new Date().toISOString();

			let pegawaiId = orang?.id ?? null;
			if (!isPembinaEksternal && !pegawaiId) {
				const [pegawai] = await db
					.insert(tablePegawai)
					.values({
						nama,
						nip: row.nip ?? '',
						nik: row.nik,
						nuptk: row.nuptk,
						jenisKelamin: row.jenisKelamin,
						tempatLahir: row.tempatLahir,
						tanggalLahir: row.tanggalLahir,
						alamat: row.alamat,
						noHp: row.noHp,
						email: row.email,
						statusKepegawaian: row.statusKepegawaian,
						jabatan: row.jabatan,
						pangkatGolongan: row.pangkatGolongan,
						statusAktif: row.statusAktif ?? 'aktif',
						tanggalMulaiTugas: row.tanggalMulaiTugas,
						pendidikanTerakhir: row.pendidikanTerakhir,
						programStudi: row.programStudi,
						sekolahId
					})
					.returning({ id: tablePegawai.id });
				pegawaiId = pegawai?.id ?? null;
			}

			await db.insert(tableAuthUser).values({
				username,
				usernameNormalized: normalized,
				namaLengkap: isPembinaEksternal ? nama : undefined,
				passwordHash: hash,
				passwordSalt: salt,
				mustChangePassword: true,
				permissions: defaultPermissionsByType[row.role] ?? defaultPermissionsByType.user,
				type: row.role,
				sekolahId,
				pegawaiId: pegawaiId ?? undefined,
				createdAt: timestamp,
				updatedAt: timestamp
			});
			if (!row.kataSandi && pakaiSandiUsername) {
				kredensialSementara.push({ username, password: sandi });
			}
			dibuat += 1;
		}

		const bagian = [`${dibuat} akun guru dibuat`];
		if (diperbarui) bagian.push(`${diperbarui} data guru diperbarui`);
		if (dilewati.length) bagian.push(`${dilewati.length} dilewati`);
		const pesan =
			bagian.join(', ') +
			(dilewati.length ? `. Contoh dilewati: ${dilewati.slice(0, 3).join('; ')}` : '.');

		return {
			message: pesan,
			dibuat,
			diperbarui,
			dilewati: dilewati.length,
			kredensialSementara
		};
	},

	async tambah({ request, locals, params }) {
		const sekolahId = pastikanBolehKelola(locals);

		const key = resolveKelompokKey(params.kelompok);
		if (!key) return fail(404, { fail: 'Kelompok pengguna tidak ditemukan.' });

		const formData = await request.formData();
		const username = String(formData.get('username') ?? '').trim();
		const password = String(formData.get('password') ?? '').trim();
		const nama = String(formData.get('nama') ?? '').trim();
		const nik = String(formData.get('nik') ?? '').trim();
		const role = String(
			formData.get('type') ??
				(key === 'operator' ? 'admin' : key === 'pembina-eskul' ? 'pembina_eskul' : 'user')
		);
		const rawKelasId = Number(formData.get('kelas_id') ?? 0) || null;
		const rawMapelId = Number(formData.get('mata_pelajaran_id') ?? 0) || null;
		const academic = await resolveSekolahAcademicContext(sekolahId);
		const activeSemesterId = academic.activeSemesterId;
		let kelasId: number | null = null;
		if (rawKelasId) {
			const validKelas = await db.query.tableKelas.findFirst({
				columns: { id: true },
				where: activeSemesterId
					? and(
							eq(tableKelas.id, rawKelasId),
							eq(tableKelas.sekolahId, sekolahId),
							eq(tableKelas.semesterId, activeSemesterId)
						)
					: and(eq(tableKelas.id, rawKelasId), eq(tableKelas.sekolahId, sekolahId))
			});
			if (!validKelas) {
				return fail(400, { fail: 'Kelas tidak valid untuk semester aktif.' });
			}
			kelasId = validKelas.id;
		}
		let mapelId: number | null = null;
		if (rawMapelId) {
			const [validMapel] = await db
				.select({ id: tableMataPelajaran.id })
				.from(tableMataPelajaran)
				.innerJoin(tableKelas, eq(tableMataPelajaran.kelasId, tableKelas.id))
				.where(
					and(
						eq(tableMataPelajaran.id, rawMapelId),
						eq(tableKelas.sekolahId, sekolahId),
						activeSemesterId ? eq(tableKelas.semesterId, activeSemesterId) : undefined
					)
				)
				.limit(1);
			if (!validMapel) {
				return fail(400, { fail: 'Mata pelajaran tidak valid untuk semester aktif.' });
			}
			mapelId = validMapel.id;
		}

		if (!username) return fail(400, { fail: 'Nama pengguna wajib diisi.' });
		if (!nama) return fail(400, { fail: 'Nama lengkap wajib diisi.' });
		if (!password) return fail(400, { fail: 'Kata sandi wajib diisi.' });

		const passwordError = validatePasswordStrength(password);
		if (passwordError) return fail(400, { fail: passwordError });
		const fullAdmin = isFullAdmin(locals.user);
		// Role harus sesuai kelompok halaman.
		const roleBoleh =
			key === 'semua'
				? fullAdmin
					? ['user', 'wali_kelas', 'pembina_eskul', 'admin', 'kepala_sekolah']
					: ['user', 'wali_kelas', 'pembina_eskul']
				: key === 'operator'
					? fullAdmin
						? ['admin', 'kepala_sekolah']
						: []
					: key === 'pembina-eskul'
						? ['pembina_eskul']
						: ['user', 'wali_kelas', 'pembina_eskul'];
		if (!roleBoleh.includes(role)) {
			return fail(400, { fail: 'Role tidak sesuai kelompok pengguna ini.' });
		}

		const isPembinaEksternal = role === 'pembina_eskul';
		const isEducatorRole = role === 'user' || role === 'wali_kelas';
		if (!isPembinaEksternal && nik && !/^\d{16}$/.test(nik)) {
			return fail(400, { fail: 'NIK harus 16 digit angka.' });
		}

		// Level operator opsional (multi-role guru): hanya untuk guru/wali kelas.
		const opsiLevel = fullAdmin ? ['', 'admin', 'kepala_sekolah'] : [''];
		const opLevelRaw = String(formData.get('operator_level') ?? '');
		const operatorLevel =
			isEducatorRole && opsiLevel.includes(opLevelRaw) && opLevelRaw
				? (opLevelRaw as 'admin' | 'kepala_sekolah')
				: null;
		const permissionsAwal = operatorLevel
			? Array.from(
					new Set([
						...(defaultPermissionsByType[role as keyof typeof defaultPermissionsByType] ?? []),
						...(defaultPermissionsByType[operatorLevel] ?? [])
					])
				)
			: (defaultPermissionsByType[role as keyof typeof defaultPermissionsByType] ?? []);

		const [bentrok] = await db
			.select({ id: tableAuthUser.id })
			.from(tableAuthUser)
			.where(eq(tableAuthUser.usernameNormalized, username.toLowerCase()))
			.limit(1);
		if (bentrok) {
			return fail(400, { fail: 'Nama pengguna sudah dipakai.' });
		}

		try {
			const { hash, salt } = hashPassword(password);
			const timestamp = new Date().toISOString();

			// Pembina eskul eksternal tidak masuk daftar pegawai sekolah / presensi guru.
			let pegawaiId: number | undefined;
			if (!isPembinaEksternal) {
				const [pegawai] = await db
					.insert(tablePegawai)
					.values({ nama, nip: '', nik: nik || null, sekolahId })
					.returning({ id: tablePegawai.id });
				pegawaiId = pegawai?.id;
			}

			await db.insert(tableAuthUser).values({
				username,
				usernameNormalized: username.toLowerCase(),
				namaLengkap: isPembinaEksternal ? nama : undefined,
				passwordHash: hash,
				passwordSalt: salt,
				passwordUpdatedAt: timestamp,
				mustChangePassword: true,
				permissions: permissionsAwal,
				type: role as 'admin' | 'kepala_sekolah' | 'wali_kelas' | 'pembina_eskul' | 'user',
				operatorLevel,
				mataPelajaranId: isEducatorRole ? (mapelId ?? undefined) : undefined,
				kelasId: isEducatorRole ? (kelasId ?? undefined) : undefined,
				sekolahId,
				pegawaiId,
				createdAt: timestamp,
				updatedAt: timestamp
			});
		} catch (error) {
			console.error('[master-data-pengguna] gagal menambah akun:', error);
			return fail(500, { fail: 'Gagal membuat akun pengguna.' });
		}

		return { message: `Akun ${nama} berhasil dibuat.` };
	},

	async hapus({ request, locals }) {
		const sekolahId = pastikanBolehKelola(locals);
		const formData = await request.formData();
		const id = Number(formData.get('id') ?? 0);
		if (!Number.isInteger(id) || id <= 0) {
			return fail(400, { fail: 'Akun pengguna tidak valid.' });
		}
		if (id === locals.user?.id) {
			return fail(400, { fail: 'Anda tidak dapat menghapus akun yang sedang dipakai login.' });
		}
		if (!isFullAdmin(locals.user)) {
			const target = await db.query.tableAuthUser.findFirst({
				columns: { id: true, type: true, operatorLevel: true, roles: true, sekolahId: true },
				where: eq(tableAuthUser.id, id)
			});
			const targetRoles = Array.isArray(target?.roles) ? target.roles : [];
			if (
				target &&
				(target.type === 'admin' ||
					target.operatorLevel === 'admin' ||
					targetRoles.includes('admin'))
			) {
				return fail(403, { fail: 'Hanya Admin global yang dapat menghapus akun Admin.' });
			}
			if (
				target &&
				(target.type === 'kepala_sekolah' ||
					target.operatorLevel === 'kepala_sekolah' ||
					targetRoles.includes('kepala_sekolah'))
			) {
				return fail(403, { fail: 'Hanya Admin global yang dapat menghapus akun kepala sekolah.' });
			}
			if (target && target.sekolahId !== sekolahId) {
				return fail(403, { fail: 'Anda tidak berwenang menghapus akun sekolah lain.' });
			}
		}
		const hasil = await hapusMasterData(sekolahId, 'pengguna', id);
		if (hasil.fail) return fail(400, { fail: hasil.fail });
		await deleteSessionsForUser(id);
		return { message: hasil.message };
	},

	async hapusMassal({ request, locals }) {
		const sekolahId = pastikanBolehKelola(locals);
		const fullAdmin = isFullAdmin(locals.user);
		const formData = await request.formData();
		let ids: number[] = [];
		try {
			const parsed = JSON.parse(String(formData.get('ids') ?? '[]'));
			if (Array.isArray(parsed)) {
				ids = parsed
					.map((value) => Number(value))
					.filter((value) => Number.isInteger(value) && value > 0);
			}
		} catch {
			return fail(400, { fail: 'Data pilihan tidak valid.' });
		}
		if (!ids.length) {
			return fail(400, { fail: 'Tidak ada akun yang dipilih.' });
		}
		if (ids.length > 100)
			return fail(400, { fail: 'Hapus massal dibatasi 100 akun per permintaan.' });

		let terhapus = 0;
		const gagal: string[] = [];
		for (const id of ids) {
			if (id === locals.user?.id) {
				gagal.push('Akun yang sedang dipakai login tidak dapat dihapus.');
				continue;
			}
			if (!fullAdmin) {
				const target = await db.query.tableAuthUser.findFirst({
					columns: { id: true, type: true, operatorLevel: true, roles: true, sekolahId: true },
					where: eq(tableAuthUser.id, id)
				});
				const targetRoles = Array.isArray(target?.roles) ? target.roles : [];
				if (
					target &&
					(target.type === 'admin' ||
						target.operatorLevel === 'admin' ||
						targetRoles.includes('admin'))
				) {
					gagal.push('Hanya Admin global yang dapat menghapus akun Admin.');
					continue;
				}
				if (
					target &&
					(target.type === 'kepala_sekolah' ||
						target.operatorLevel === 'kepala_sekolah' ||
						targetRoles.includes('kepala_sekolah'))
				) {
					gagal.push('Hanya Admin global yang dapat menghapus akun kepala sekolah.');
					continue;
				}
				if (target && target.sekolahId !== sekolahId) {
					gagal.push('Akun berasal dari sekolah lain.');
					continue;
				}
			}
			const hasil = await hapusMasterData(sekolahId, 'pengguna', id);
			if (hasil.fail) gagal.push(hasil.fail);
			else {
				await deleteSessionsForUser(id);
				terhapus += 1;
			}
		}
		return {
			message: `${terhapus} akun dihapus${gagal.length ? `, ${gagal.length} gagal: ${gagal[0]}` : ''}.`
		};
	},

	async resetAkun({ request, locals }) {
		const sekolahId = pastikanBolehKelola(locals);
		const fullAdmin = isFullAdmin(locals.user);
		const formData = await request.formData();

		const id = Number(formData.get('id') ?? 0);
		if (!Number.isInteger(id) || id <= 0) {
			return fail(400, { fail: 'Akun pengguna tidak valid.' });
		}
		if (id === locals.user?.id) {
			return fail(400, { fail: 'Anda tidak dapat mereset akun yang sedang dipakai login.' });
		}

		const target = await db.query.tableAuthUser.findFirst({
			columns: {
				id: true,
				username: true,
				namaLengkap: true,
				type: true,
				operatorLevel: true,
				roles: true,
				sekolahId: true,
				pegawaiId: true
			},
			with: { pegawai: { columns: { nip: true, sekolahId: true } } },
			where: eq(tableAuthUser.id, id)
		});
		if (!target) {
			return fail(404, { fail: 'Akun pengguna tidak ditemukan.' });
		}

		const targetRoles = Array.isArray(target.roles) ? target.roles : [];
		if (!fullAdmin) {
			if (
				target.type === 'admin' ||
				target.operatorLevel === 'admin' ||
				targetRoles.includes('admin')
			) {
				return fail(403, { fail: 'Hanya Admin global yang dapat mereset akun Admin.' });
			}
			if (
				target.type === 'kepala_sekolah' ||
				target.operatorLevel === 'kepala_sekolah' ||
				targetRoles.includes('kepala_sekolah')
			) {
				return fail(403, { fail: 'Hanya Admin global yang dapat mereset akun kepala sekolah.' });
			}
			if (target.sekolahId !== sekolahId) {
				return fail(403, { fail: 'Anda tidak berwenang mereset akun sekolah lain.' });
			}
		}

		const policy = kebijakanReset(target, sekolahId);
		if (policy.jenis === 'tanpa-niy') {
			return fail(400, { fail: 'Lengkapi NIY di profil guru sebelum mereset kata sandi.' });
		}
		const mode = String(formData.get('mode') ?? (policy.jenis === 'niy' ? 'niy' : 'random'));
		if (policy.jenis === 'niy' ? mode !== 'niy' : !['random', 'custom'].includes(mode)) {
			return fail(400, {
				fail: 'Cara reset tidak sesuai dengan akun. Muat ulang daftar pengguna.'
			});
		}
		const passwordBaru = String(formData.get('password_baru') ?? '').trim();
		const resetIzin = policy.jenis === 'umum' && formData.get('reset_izin') === 'ya';

		let sandiSementara: string;
		if (policy.jenis === 'niy') {
			sandiSementara = policy.niy;
		} else if (mode === 'custom') {
			if (!passwordBaru) {
				return fail(400, { fail: 'Kata sandi baru wajib diisi.' });
			}
			const passwordError = validatePasswordStrength(passwordBaru);
			if (passwordError) return fail(400, { fail: passwordError });
			if (passwordBaru.toLowerCase() === target.username.toLowerCase()) {
				return fail(400, { fail: 'Kata sandi tidak boleh sama dengan username.' });
			}
			sandiSementara = passwordBaru;
		} else {
			sandiSementara = generateTemporaryPassword();
		}

		const { hash, salt } =
			mode === 'niy' ? hashNiyReset(sandiSementara) : hashPassword(sandiSementara);
		const nowIso = new Date().toISOString();

		const patch: Partial<typeof tableAuthUser.$inferInsert> = {
			passwordHash: hash,
			passwordSalt: salt,
			passwordUpdatedAt: nowIso,
			mustChangePassword: true,
			updatedAt: nowIso
		};

		if (resetIzin) {
			const basePerms =
				defaultPermissionsByType[target.type as keyof typeof defaultPermissionsByType] ?? [];
			const opPerms = target.operatorLevel
				? (defaultPermissionsByType[
						target.operatorLevel as keyof typeof defaultPermissionsByType
					] ?? [])
				: [];
			patch.permissions = Array.from(new Set([...basePerms, ...opPerms]));
		}

		await db.update(tableAuthUser).set(patch).where(eq(tableAuthUser.id, target.id));
		await deleteSessionsForUser(target.id);
		invalidateSessionCache(target.id);

		const namaLabel = target.namaLengkap || target.username;
		if (mode === 'niy') {
			return {
				message: `Akun ${namaLabel} direset. Gunakan NIY untuk masuk sekali, lalu buat kata sandi baru.`
			};
		}
		return {
			message: `Akun ${namaLabel} (@${target.username}) berhasil direset. Kata sandi sementara ditampilkan sekali pada daftar ini; pengguna wajib menggantinya saat login.${resetIzin ? ' Hak akses dikembalikan ke bawaan.' : ''}`,
			kredensialSementara: [{ username: target.username, password: sandiSementara }]
		};
	},

	async resetMassal({ request, locals }) {
		const sekolahId = pastikanBolehKelola(locals);
		const fullAdmin = isFullAdmin(locals.user);
		const formData = await request.formData();

		let ids: number[] = [];
		try {
			const parsed = JSON.parse(String(formData.get('ids') ?? '[]'));
			if (Array.isArray(parsed)) {
				ids = Array.from(
					new Set(parsed.map(Number).filter((value) => Number.isInteger(value) && value > 0))
				);
			}
		} catch {
			return fail(400, { fail: 'Data pilihan tidak valid.' });
		}
		if (!ids.length) {
			return fail(400, { fail: 'Tidak ada akun yang dipilih.' });
		}

		const resetIzin = formData.get('reset_izin') === 'ya';
		const nowIso = new Date().toISOString();

		const targets = await db.query.tableAuthUser.findMany({
			columns: {
				id: true,
				username: true,
				type: true,
				operatorLevel: true,
				roles: true,
				sekolahId: true
			},
			with: { pegawai: { columns: { nip: true, sekolahId: true } } },
			where: inArray(tableAuthUser.id, ids)
		});

		let direset = 0;
		let jumlahNiy = 0;
		const gagal: string[] = [];
		const kredensialSementara: Array<{ username: string; password: string }> = [];

		for (const target of targets) {
			if (target.id === locals.user?.id) {
				gagal.push(`@${target.username}: akun sedang dipakai login`);
				continue;
			}
			const targetRoles = Array.isArray(target.roles) ? target.roles : [];
			if (!fullAdmin) {
				if (
					target.type === 'admin' ||
					target.operatorLevel === 'admin' ||
					targetRoles.includes('admin')
				) {
					gagal.push(`@${target.username}: hanya Admin global yang dapat mereset Admin`);
					continue;
				}
				if (
					target.type === 'kepala_sekolah' ||
					target.operatorLevel === 'kepala_sekolah' ||
					targetRoles.includes('kepala_sekolah')
				) {
					gagal.push(`@${target.username}: hanya Admin global yang dapat mereset kepala sekolah`);
					continue;
				}
				if (target.sekolahId !== sekolahId) {
					gagal.push(`@${target.username}: milik sekolah lain`);
					continue;
				}
			}

			const policy = kebijakanReset(target, sekolahId);
			if (policy.jenis === 'tanpa-niy') {
				gagal.push(`@${target.username} belum memiliki NIY yang valid di sekolah ini`);
				continue;
			}
			const passwordSementara = policy.jenis === 'niy' ? policy.niy : generateTemporaryPassword();
			const { hash, salt } =
				policy.jenis === 'niy' ? hashNiyReset(passwordSementara) : hashPassword(passwordSementara);
			const patch: Partial<typeof tableAuthUser.$inferInsert> = {
				passwordHash: hash,
				passwordSalt: salt,
				passwordUpdatedAt: nowIso,
				mustChangePassword: true,
				updatedAt: nowIso
			};
			if (resetIzin && policy.jenis === 'umum') {
				const basePerms =
					defaultPermissionsByType[target.type as keyof typeof defaultPermissionsByType] ?? [];
				const opPerms = target.operatorLevel
					? (defaultPermissionsByType[
							target.operatorLevel as keyof typeof defaultPermissionsByType
						] ?? [])
					: [];
				patch.permissions = Array.from(new Set([...basePerms, ...opPerms]));
			}

			await db.update(tableAuthUser).set(patch).where(eq(tableAuthUser.id, target.id));
			await deleteSessionsForUser(target.id);
			invalidateSessionCache(target.id);
			if (policy.jenis === 'niy') jumlahNiy += 1;
			else kredensialSementara.push({ username: target.username, password: passwordSementara });
			direset += 1;
		}

		if (direset === 0) {
			return fail(400, { fail: gagal[0] ?? 'Tidak ada akun yang berhasil direset.' });
		}

		const pesan = [`${direset} akun direset. Kata sandi wajib diganti saat masuk.`];
		if (jumlahNiy) pesan.push(`${jumlahNiy} guru bisa masuk sekali dengan NIY masing-masing.`);
		if (kredensialSementara.length) pesan.push('Sandi acak akun lain ditampilkan sekali.');
		if (gagal.length) pesan.push(`${gagal.length} akun dilewati. ${gagal[0]}.`);
		return {
			message: pesan.join(' '),
			kredensialSementara
		};
	}
};
