import { urutanNama } from '$lib/server/urutan-nama';
import db from '$lib/server/db';
import { resolveSekolahAcademicContext } from '$lib/server/db/academic';
import { insertInChunks } from '$lib/server/db/chunk';
import { ensureEkstrakurikulerSchema } from '$lib/server/db/ensure-ekstrakurikuler';
import {
	getEkstrakurikulerMemberCounts,
	canManageEkstrakurikuler,
	listEkstrakurikulerBinaan,
	saveEkstrakurikulerAnggota
} from '$lib/server/ekstrakurikuler-anggota';
import { canAccessKelas } from '$lib/server/kelas-akses';
import {
	tableAuthUser,
	tableEkstrakurikuler,
	tableEkstrakurikulerTujuan,
	tableKelas,
	tablePegawai
} from '$lib/server/db/schema';
import { fail } from '@sveltejs/kit';
import { and, asc, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import { readBufferToAoA } from '$lib/utils/excel.js';
import { cookieNames } from '$lib/utils';
import { isAdminUser, isAuthorizedUser } from '../../pengguna/permissions';

const TABLE_MISSING_MESSAGE =
	'Tabel ekstrakurikuler belum tersedia. Jalankan "pnpm db:push" untuk menerapkan migrasi terbaru.';
const EXTRA_IMPORT_WORKBOOK_LIMITS = {
	maxRows: 5000,
	maxColumns: 50,
	maxCells: 100_000,
	maxUncompressedBytes: 24 * 1024 * 1024
};

function parseNullableId(value: FormDataEntryValue | null): number | null | undefined {
	const raw = String(value ?? '').trim();
	if (!raw || raw === '0') return null;
	const id = Number(raw);
	return Number.isInteger(id) && id > 0 ? id : undefined;
}

async function isPembinaForSchool(sekolahId: number, userId: number): Promise<boolean> {
	const user = await db.query.tableAuthUser.findFirst({
		columns: { id: true },
		where: and(
			eq(tableAuthUser.id, userId),
			inArray(tableAuthUser.type, ['pembina_eskul', 'user', 'wali_kelas', 'kepala_sekolah']),
			or(eq(tableAuthUser.sekolahId, sekolahId), isNull(tableAuthUser.sekolahId))
		)
	});
	return Boolean(user);
}

function isDuplicateNameError(error: unknown) {
	return (
		error instanceof Error &&
		error.message.includes('UNIQUE constraint failed') &&
		error.message.includes('ekstrakurikuler') &&
		error.message.includes('kelas_id')
	);
}

function isTableMissingError(error: unknown) {
	return (
		error instanceof Error &&
		error.message.includes('no such table') &&
		error.message.includes('ekstrakurikuler')
	);
}

/**
 * Baca cookie kelas aktif dengan fallback nilai `semua`: pada mode Semua Kelas
 * cookie bernilai `semua` (bukan angka) sehingga dianggap null oleh Number().
 */
function kelasIdDariCookie(nilai: string | undefined | null) {
	if (!nilai || nilai === 'semua') return null;
	const parsed = Number(nilai);
	return Number.isFinite(parsed) && Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

export async function load({ depends, parent, locals }) {
	depends('app:ekstrakurikuler');
	await ensureEkstrakurikulerSchema();
	const { kelasAktif } = await parent();
	const kelasId = kelasAktif?.id ?? null;
	const user = locals.user;
	const sekolahId = locals.sekolah?.id ?? null;
	const activeSemesterId = sekolahId
		? (locals.activeSemesterId ?? (await resolveSekolahAcademicContext(sekolahId)).activeSemesterId)
		: null;
	const assigned =
		user && !isAdminUser(user) ? await listEkstrakurikulerBinaan(locals, undefined, true) : [];
	const pembinaMode = user?.type === 'pembina_eskul' || assigned.length > 0;

	// Mode "Semua Kelas" (admin/kepala sekolah): kelola ekstrakurikuler umum
	// yang berlaku untuk semua kelas tanpa memilih kelas tertentu.
	const umumMode = !kelasId && isAdminUser(user ?? undefined);

	let ekstrakurikulerRaw: Awaited<ReturnType<typeof db.query.tableEkstrakurikuler.findMany>> = [];
	let tableReady = true;

	if (pembinaMode) {
		ekstrakurikulerRaw = assigned;
	} else if (kelasId && sekolahId && activeSemesterId) {
		try {
			const rows = await db
				.select({ ekstra: tableEkstrakurikuler })
				.from(tableEkstrakurikuler)
				.innerJoin(tableKelas, eq(tableEkstrakurikuler.kelasId, tableKelas.id))
				.where(
					and(
						eq(tableKelas.sekolahId, sekolahId),
						eq(tableKelas.semesterId, activeSemesterId),
						or(eq(tableEkstrakurikuler.kelasId, kelasId), eq(tableEkstrakurikuler.semuaKelas, 1))
					)
				)
				.orderBy(...urutanNama(tableEkstrakurikuler));
			ekstrakurikulerRaw = rows.map((r) => r.ekstra);
		} catch (error) {
			if (isTableMissingError(error)) {
				tableReady = false;
				ekstrakurikulerRaw = [];
			} else {
				throw error;
			}
		}
	} else if (umumMode) {
		if (sekolahId && activeSemesterId) {
			try {
				const kelasIds = (
					await db
						.select({ id: tableKelas.id })
						.from(tableKelas)
						.where(
							and(eq(tableKelas.sekolahId, sekolahId), eq(tableKelas.semesterId, activeSemesterId))
						)
				).map((row) => row.id);
				if (kelasIds.length) {
					ekstrakurikulerRaw = await db.query.tableEkstrakurikuler.findMany({
						where: and(
							inArray(tableEkstrakurikuler.kelasId, kelasIds),
							eq(tableEkstrakurikuler.semuaKelas, 1)
						),
						orderBy: urutanNama(tableEkstrakurikuler)
					});
				}
			} catch (error) {
				if (isTableMissingError(error)) {
					tableReady = false;
					ekstrakurikulerRaw = [];
				} else {
					throw error;
				}
			}
		}
	}

	const pembinaOptions =
		sekolahId && !pembinaMode
			? (
					await db
						.select({
							id: tableAuthUser.id,
							username: tableAuthUser.username,
							namaLengkap: tableAuthUser.namaLengkap,
							type: tableAuthUser.type,
							pegawaiNama: tablePegawai.nama
						})
						.from(tableAuthUser)
						.leftJoin(tablePegawai, eq(tableAuthUser.pegawaiId, tablePegawai.id))
						.where(
							and(
								inArray(tableAuthUser.type, [
									'pembina_eskul',
									'user',
									'wali_kelas',
									'kepala_sekolah'
								]),
								or(eq(tableAuthUser.sekolahId, sekolahId), sql`${tableAuthUser.sekolahId} IS NULL`)
							)
						)
				)
					.map((u) => {
						const name = (u.namaLengkap || u.pegawaiNama || u.username).trim();
						const tag =
							u.type === 'pembina_eskul'
								? 'Pembina Eskul Eksternal'
								: u.type === 'wali_kelas'
									? 'Wali Kelas'
									: u.type === 'kepala_sekolah'
										? 'Kepala Sekolah'
										: 'Guru';
						return { id: u.id, label: `${name} (${tag})`, name };
					})
					.sort((a, b) => a.label.localeCompare(b.label, 'id'))
			: [];

	const pembinaNameById = new Map(pembinaOptions.map((p) => [p.id, p.name]));
	if (pembinaMode && user) {
		pembinaNameById.set(
			user.id,
			((user as { namaLengkap?: string | null }).namaLengkap || user.username).trim()
		);
	}

	const memberCounts = await getEkstrakurikulerMemberCounts(ekstrakurikulerRaw.map((r) => r.id));
	// Managers open a dialog covering the activity's full scope. Other users
	// only see the participant count for their currently selected class.
	const classMemberCounts = kelasId
		? await getEkstrakurikulerMemberCounts(
				ekstrakurikulerRaw
					.filter((row) => !canManageEkstrakurikuler(user, row))
					.map((row) => row.id),
				kelasId
			)
		: memberCounts;

	const ekstrakurikuler = ekstrakurikulerRaw.map((row) => ({
		...row,
		anggotaCount:
			(canManageEkstrakurikuler(user, row) ? memberCounts : classMemberCounts).get(row.id) ?? 0,
		canManagePeserta: canManageEkstrakurikuler(user, row),
		pembinaLabel:
			row.pembinaNama?.trim() ||
			(row.pembinaUserId ? (pembinaNameById.get(row.pembinaUserId) ?? null) : null)
	}));

	return {
		kelasId,
		tableReady,
		lingkupUmum: umumMode,
		pembinaMode,
		pembinaOptions: pembinaOptions.map(({ id, label }) => ({ id, label })),
		ekstrakurikuler
	};
}

export const actions = {
	add: async ({ request, locals }) => {
		if (!locals.user || locals.user.type === 'pembina_eskul') {
			return fail(403, { fail: 'Pembina eskul eksternal tidak dapat menambah ekstrakurikuler.' });
		}
		if (
			!isAdminUser(locals.user) &&
			locals.user.type !== 'wali_kelas' &&
			!isAuthorizedUser(['mata_pelajaran_ekstrakurikuler'], locals.user)
		) {
			return fail(403, { fail: 'Anda tidak memiliki izin.' });
		}
		await ensureEkstrakurikulerSchema();
		const formData = await request.formData();
		const kelasIdRaw = formData.get('kelasId');
		const lingkupUmum = formData.get('lingkup')?.toString() === 'umum';
		const nama = formData.get('nama')?.toString().trim() ?? '';
		const pembinaUserIdRaw = parseNullableId(formData.get('pembinaUserId'));
		const pembinaNama = formData.get('pembinaNama')?.toString().trim() || null;
		if (pembinaUserIdRaw === undefined) {
			return fail(400, { fail: 'Akun pembina tidak valid.' });
		}
		if ((pembinaUserIdRaw || pembinaNama) && !isAdminUser(locals.user)) {
			return fail(403, { fail: 'Hubungi admin atau kepala sekolah untuk menetapkan pembina.' });
		}

		if (!nama) {
			return fail(400, { fail: 'Nama ekstrakurikuler wajib diisi' });
		}
		const sekolahId = locals.sekolah?.id;
		if (!sekolahId) {
			return fail(401, { fail: 'Sekolah aktif tidak ditemukan' });
		}
		if (pembinaUserIdRaw != null && !(await isPembinaForSchool(sekolahId, pembinaUserIdRaw))) {
			return fail(404, { fail: 'Akun pembina tidak ditemukan di sekolah ini.' });
		}

		// Lingkup umum: berlaku untuk semua kelas, hanya admin/kepala sekolah.
		if (lingkupUmum) {
			if (!isAdminUser(locals.user ?? undefined)) {
				return fail(403, {
					fail: 'Hanya admin/kepala sekolah yang bisa menambah ekstrakurikuler umum.'
				});
			}
			const activeSemesterId =
				locals.activeSemesterId ??
				(await resolveSekolahAcademicContext(sekolahId)).activeSemesterId;
			if (!activeSemesterId) {
				return fail(400, { fail: 'Semester aktif tidak ditemukan' });
			}
			try {
				const bentrok = await db
					.select({ id: tableEkstrakurikuler.id })
					.from(tableEkstrakurikuler)
					.innerJoin(tableKelas, eq(tableEkstrakurikuler.kelasId, tableKelas.id))
					.where(
						and(
							eq(tableKelas.sekolahId, sekolahId),
							eq(tableKelas.semesterId, activeSemesterId),
							eq(tableEkstrakurikuler.semuaKelas, 1),
							sql`lower(trim(${tableEkstrakurikuler.nama})) = ${nama.toLowerCase()}`
						)
					)
					.limit(1);
				if (bentrok.length) {
					return fail(400, { fail: 'Ekstrakurikuler umum dengan nama itu sudah ada.' });
				}
				// Kelas acuan: kelas pertama semester aktif (ekskul umum tetap butuh kelas_id).
				const [pertama] = await db
					.select({ id: tableKelas.id })
					.from(tableKelas)
					.where(
						and(eq(tableKelas.sekolahId, sekolahId), eq(tableKelas.semesterId, activeSemesterId))
					)
					.orderBy(asc(tableKelas.nama))
					.limit(1);
				if (!pertama) {
					return fail(400, { fail: 'Belum ada kelas pada semester aktif.' });
				}
				await db.insert(tableEkstrakurikuler).values({
					kelasId: pertama.id,
					nama,
					semuaKelas: 1,
					pembinaUserId: pembinaUserIdRaw,
					pembinaNama
				});
				return { message: 'Ekstrakurikuler umum ditambahkan (berlaku untuk semua kelas)' };
			} catch (error) {
				if (isTableMissingError(error)) {
					return fail(500, { fail: TABLE_MISSING_MESSAGE });
				}
				if (isDuplicateNameError(error)) {
					return fail(400, { fail: 'Nama ekstrakurikuler sudah digunakan' });
				}
				throw error;
			}
		}

		if (!kelasIdRaw) {
			return fail(400, { fail: 'Kelas aktif tidak ditemukan' });
		}

		const kelasId = Number(kelasIdRaw);
		if (!Number.isInteger(kelasId)) {
			return fail(400, { fail: 'Kelas tidak valid' });
		}

		const activeSemesterId =
			locals.activeSemesterId ?? (await resolveSekolahAcademicContext(sekolahId)).activeSemesterId;
		const kelasOwned = await db.query.tableKelas.findFirst({
			columns: { id: true },
			where: and(
				eq(tableKelas.id, kelasId),
				eq(tableKelas.sekolahId, sekolahId),
				activeSemesterId ? eq(tableKelas.semesterId, activeSemesterId) : undefined
			)
		});
		if (!kelasOwned) {
			return fail(404, { fail: 'Kelas tidak ditemukan pada semester aktif' });
		}

		// Server-side permission: non-admin hanya boleh menambah di kelas yang diampu/diwali
		if (!isAdminUser(locals.user) && !(await canAccessKelas(locals.user, sekolahId, kelasId))) {
			return fail(403, {
				fail: 'Anda tidak memiliki izin untuk menambah ekstrakurikuler di kelas ini.'
			});
		}

		try {
			const bentrok = await db
				.select({ id: tableEkstrakurikuler.id })
				.from(tableEkstrakurikuler)
				.where(
					and(
						eq(tableEkstrakurikuler.kelasId, kelasId),
						eq(tableEkstrakurikuler.semuaKelas, 0),
						sql`lower(trim(${tableEkstrakurikuler.nama})) = ${nama.toLowerCase()}`
					)
				)
				.limit(1);
			if (bentrok.length) {
				return fail(400, { fail: 'Nama ekstrakurikuler sudah digunakan di kelas ini' });
			}
			await db.insert(tableEkstrakurikuler).values({
				kelasId,
				nama,
				semuaKelas: 0,
				pembinaUserId: pembinaUserIdRaw,
				pembinaNama
			});
			return { message: 'Ekstrakurikuler berhasil ditambahkan' };
		} catch (error) {
			if (isTableMissingError(error)) {
				return fail(500, { fail: TABLE_MISSING_MESSAGE });
			}
			if (isDuplicateNameError(error)) {
				return fail(400, { fail: 'Nama ekstrakurikuler sudah digunakan di kelas ini' });
			}
			throw error;
		}
	},

	update: async ({ request, locals }) => {
		if (!locals.user || locals.user.type === 'pembina_eskul') {
			return fail(403, { fail: 'Pembina eskul hanya mengelola tujuan dan nilai binaan.' });
		}
		await ensureEkstrakurikulerSchema();
		const formData = await request.formData();
		const idRaw = formData.get('id');
		const kelasIdRaw = formData.get('kelasId');
		const nama = formData.get('nama')?.toString().trim() ?? '';
		const hasPembinaUser = formData.has('pembinaUserId');
		const pembinaUserIdRaw = hasPembinaUser
			? parseNullableId(formData.get('pembinaUserId'))
			: undefined;
		if (hasPembinaUser && pembinaUserIdRaw === undefined) {
			return fail(400, { fail: 'Akun pembina tidak valid.' });
		}
		const hasPembinaNama = formData.has('pembinaNama');
		if ((hasPembinaUser || hasPembinaNama) && !isAdminUser(locals.user)) {
			return fail(403, { fail: 'Hubungi admin atau kepala sekolah untuk menetapkan pembina.' });
		}
		const pembinaNama = hasPembinaNama
			? formData.get('pembinaNama')?.toString().trim() || null
			: undefined;

		if (!idRaw) {
			return fail(400, { fail: 'ID ekstrakurikuler tidak ditemukan' });
		}

		const id = Number(idRaw);
		if (!Number.isInteger(id) || id <= 0) {
			return fail(400, { fail: 'ID ekstrakurikuler tidak valid' });
		}

		const updatePatch = {
			nama,
			updatedAt: new Date().toISOString(),
			...(pembinaUserIdRaw !== undefined ? { pembinaUserId: pembinaUserIdRaw } : {}),
			...(pembinaNama !== undefined ? { pembinaNama } : {})
		};

		const sekolahId = locals.sekolah?.id;
		if (!sekolahId) {
			return fail(401, { fail: 'Sekolah aktif tidak ditemukan' });
		}
		const activeSemesterId =
			locals.activeSemesterId ?? (await resolveSekolahAcademicContext(sekolahId)).activeSemesterId;
		if (pembinaUserIdRaw != null && !(await isPembinaForSchool(sekolahId, pembinaUserIdRaw))) {
			return fail(404, { fail: 'Akun pembina tidak ditemukan di sekolah ini.' });
		}

		// Tanpa kelasId (mode Semua Kelas): hanya admin/kepala sekolah, dan hanya
		// baris ekstrakurikuler umum milik sekolah + semester aktif yang boleh diubah.
		if (!kelasIdRaw) {
			if (!isAdminUser(locals.user ?? undefined)) {
				return fail(403, { fail: 'Pilih kelas terlebih dahulu.' });
			}
			if (!nama) {
				return fail(400, { fail: 'Nama ekstrakurikuler wajib diisi' });
			}
			try {
				const ownedUmum = await db
					.select({ id: tableEkstrakurikuler.id })
					.from(tableEkstrakurikuler)
					.innerJoin(tableKelas, eq(tableEkstrakurikuler.kelasId, tableKelas.id))
					.where(
						and(
							eq(tableEkstrakurikuler.id, id),
							eq(tableEkstrakurikuler.semuaKelas, 1),
							eq(tableKelas.sekolahId, sekolahId),
							activeSemesterId ? eq(tableKelas.semesterId, activeSemesterId) : undefined
						)
					)
					.limit(1);
				if (!ownedUmum.length) {
					return fail(404, { fail: 'Ekstrakurikuler tidak ditemukan atau sudah dihapus' });
				}
				const updated = await db
					.update(tableEkstrakurikuler)
					.set(updatePatch)
					.where(and(eq(tableEkstrakurikuler.id, id), eq(tableEkstrakurikuler.semuaKelas, 1)))
					.returning({ id: tableEkstrakurikuler.id });
				if (!updated.length) {
					return fail(404, { fail: 'Ekstrakurikuler tidak ditemukan atau sudah dihapus' });
				}
				return { message: 'Ekstrakurikuler berhasil diperbarui', id: updated[0].id };
			} catch (error) {
				if (isTableMissingError(error)) {
					return fail(500, { fail: TABLE_MISSING_MESSAGE });
				}
				if (isDuplicateNameError(error)) {
					return fail(400, { fail: 'Nama ekstrakurikuler sudah digunakan' });
				}
				throw error;
			}
		}

		const kelasId = Number(kelasIdRaw);
		if (!Number.isInteger(kelasId)) {
			return fail(400, { fail: 'Kelas tidak valid' });
		}
		const kelasOwned = await db.query.tableKelas.findFirst({
			columns: { id: true },
			where: and(
				eq(tableKelas.id, kelasId),
				eq(tableKelas.sekolahId, sekolahId),
				activeSemesterId ? eq(tableKelas.semesterId, activeSemesterId) : undefined
			)
		});
		if (!kelasOwned) {
			return fail(404, { fail: 'Kelas tidak ditemukan pada semester aktif' });
		}

		const adminUpdate = isAdminUser(locals.user ?? undefined);
		if (!adminUpdate && !(await canAccessKelas(locals.user, sekolahId, kelasId))) {
			return fail(403, { fail: 'Anda tidak memiliki izin untuk mengubah di kelas ini.' });
		}
		if (!adminUpdate) {
			const current = await db.query.tableEkstrakurikuler.findFirst({
				columns: { nama: true },
				where: and(eq(tableEkstrakurikuler.id, id), eq(tableEkstrakurikuler.kelasId, kelasId))
			});
			if (!current || current.nama !== nama) {
				return fail(403, {
					fail: 'Hanya admin/kepala sekolah yang dapat mengganti nama ekstrakurikuler.'
				});
			}
		}

		if (!nama) {
			return fail(400, { fail: 'Nama ekstrakurikuler wajib diisi' });
		}

		try {
			const schoolKelasIds = (
				await db
					.select({ id: tableKelas.id })
					.from(tableKelas)
					.where(
						and(
							eq(tableKelas.sekolahId, sekolahId),
							activeSemesterId ? eq(tableKelas.semesterId, activeSemesterId) : undefined
						)
					)
			).map((k) => k.id);
			const updated = await db
				.update(tableEkstrakurikuler)
				.set(updatePatch)
				.where(
					adminUpdate && schoolKelasIds.length
						? or(
								and(eq(tableEkstrakurikuler.id, id), eq(tableEkstrakurikuler.kelasId, kelasId)),
								and(
									eq(tableEkstrakurikuler.id, id),
									eq(tableEkstrakurikuler.semuaKelas, 1),
									inArray(tableEkstrakurikuler.kelasId, schoolKelasIds)
								)
							)
						: and(eq(tableEkstrakurikuler.id, id), eq(tableEkstrakurikuler.kelasId, kelasId))
				)
				.returning({ id: tableEkstrakurikuler.id });

			if (!updated.length) {
				return fail(404, { fail: 'Ekstrakurikuler tidak ditemukan atau sudah dihapus' });
			}

			return { message: 'Ekstrakurikuler berhasil diperbarui', id: updated[0].id };
		} catch (error) {
			if (isTableMissingError(error)) {
				return fail(500, { fail: TABLE_MISSING_MESSAGE });
			}
			if (isDuplicateNameError(error)) {
				return fail(400, { fail: 'Nama ekstrakurikuler sudah digunakan di kelas ini' });
			}
			throw error;
		}
	},

	delete: async ({ request, locals }) => {
		if (!locals.user || locals.user.type === 'pembina_eskul') {
			return fail(403, { fail: 'Pembina eskul tidak dapat menghapus ekstrakurikuler.' });
		}
		const formData = await request.formData();
		const rawIds = formData.getAll('ids');
		const fallbackId = formData.get('id');

		const ids = Array.from(
			new Set(
				[
					...rawIds
						.map((value) => Number(value))
						.filter((id): id is number => Number.isInteger(id) && id > 0),
					...(fallbackId ? [Number(fallbackId)] : [])
				].filter((id): id is number => Number.isInteger(id) && id > 0)
			)
		);

		if (!ids.length) {
			return fail(400, { fail: 'Pilih data ekstrakurikuler yang akan dihapus' });
		}

		try {
			const rows = await db.query.tableEkstrakurikuler.findMany({
				columns: { id: true, kelasId: true, semuaKelas: true, pembinaUserId: true },
				where: inArray(tableEkstrakurikuler.id, ids)
			});

			// Scope sekolah + semester: semua baris harus milik kelas di semester aktif.
			const sekolahId = locals.sekolah?.id;
			const activeSemesterId = sekolahId
				? (locals.activeSemesterId ??
					(await resolveSekolahAcademicContext(sekolahId)).activeSemesterId)
				: null;
			const kelasSekolah =
				sekolahId && activeSemesterId
					? await db
							.select({ id: tableKelas.id })
							.from(tableKelas)
							.where(
								and(
									eq(tableKelas.sekolahId, sekolahId),
									eq(tableKelas.semesterId, activeSemesterId)
								)
							)
					: [];
			const kelasSekolahIds = new Set(kelasSekolah.map((row) => row.id));

			const admin = isAdminUser(locals.user ?? undefined);
			// Ekstrakurikuler umum hanya bisa dihapus admin/kepala sekolah;
			// ekstrakurikuler khusus kelas tetap boleh lewat sini.
			const bolehHapus = rows
				.filter((row) => (row.semuaKelas ? admin : true))
				.filter((row) => kelasSekolahIds.has(row.kelasId))
				.map((row) => row.id);
			const dilewati = rows.length - bolehHapus.length;
			if (!bolehHapus.length) {
				return fail(400, {
					fail: admin
						? 'Data tidak ditemukan di sekolah ini.'
						: 'Ekstrakurikuler umum hanya bisa dihapus admin/kepala sekolah.'
				});
			}

			// Non-admin hanya boleh menghapus data di kelas yang diampu/diwali
			if (!admin) {
				const rowsOwned = rows.filter((row) => bolehHapus.includes(row.id));
				for (const r of rowsOwned) {
					if (r.pembinaUserId != null) {
						return fail(403, {
							fail: 'Hubungi admin atau kepala sekolah untuk menghapus kegiatan yang sudah memiliki pembina.'
						});
					}
					if (!sekolahId || !(await canAccessKelas(locals.user, sekolahId, r.kelasId))) {
						return fail(403, {
							fail: 'Anda tidak memiliki izin untuk menghapus di kelas ini.'
						});
					}
				}
			}
			await db.delete(tableEkstrakurikuler).where(inArray(tableEkstrakurikuler.id, bolehHapus));
			return {
				message: `${bolehHapus.length} ekstrakurikuler berhasil dihapus${dilewati ? `, ${dilewati} dilewati karena tidak berhak` : ''}`
			};
		} catch (error) {
			if (isTableMissingError(error)) {
				return fail(500, { fail: TABLE_MISSING_MESSAGE });
			}
			throw error;
		}
	},

	import_ekstra: async ({ request, cookies, locals }) => {
		const formData = await request.formData();
		const rawFormKelasId = formData.get('kelasId')?.toString().trim();
		// Mode Semua Kelas: `semua` dianggap tanpa kelas (admin/kepala sekolah mengimpor ekstra umum).
		const kelasId =
			rawFormKelasId === 'semua'
				? null
				: rawFormKelasId && Number.isInteger(Number(rawFormKelasId)) && Number(rawFormKelasId) > 0
					? Number(rawFormKelasId)
					: kelasIdDariCookie(cookies.get(cookieNames.ACTIVE_KELAS_ID));
		const importUser = locals.user as { type?: string; pegawaiId?: number | null } | null;
		const admin = isAdminUser(importUser);
		// Mode Semua Kelas (tanpa kelas aktif): hanya admin/kepala sekolah; hasil
		// impor menjadi ekstrakurikuler umum.
		const lingkupUmum = !kelasId;
		if (lingkupUmum && !admin) {
			return fail(400, { fail: 'Pilih kelas aktif terlebih dahulu.' });
		}
		const sekolahId = locals.sekolah?.id ?? null;
		if (!sekolahId) {
			return fail(400, { fail: 'Sekolah aktif tidak ditemukan' });
		}
		if (!locals.user || locals.user.type === 'pembina_eskul') {
			return fail(403, { fail: 'Pembina eskul eksternal tidak dapat mengimpor ekstrakurikuler.' });
		}
		const activeSemesterId =
			locals.activeSemesterId ?? (await resolveSekolahAcademicContext(sekolahId)).activeSemesterId;
		if (!activeSemesterId) {
			return fail(400, { fail: 'Semester aktif tidak ditemukan.' });
		}
		if (kelasId) {
			const kelasOwned = await db.query.tableKelas.findFirst({
				columns: { id: true },
				where: and(
					eq(tableKelas.id, kelasId),
					eq(tableKelas.sekolahId, sekolahId),
					eq(tableKelas.semesterId, activeSemesterId)
				)
			});
			if (!kelasOwned) {
				return fail(404, { fail: 'Kelas tidak ditemukan pada semester aktif.' });
			}
			if (!admin && !(await canAccessKelas(locals.user, sekolahId, kelasId))) {
				return fail(403, { fail: 'Anda tidak memiliki izin untuk mengimpor di kelas ini.' });
			}
		}

		const MAX_IMPORT_FILE_SIZE = 2 * 1024 * 1024; // 2MB

		function normalizeCell(value: unknown) {
			if (value == null) return '';
			if (typeof value === 'string') return value.trim();
			if (typeof value === 'number') return value.toString().trim();
			return String(value).trim();
		}

		function isXlsxMime(type: string | null | undefined) {
			if (!type) return false;
			return type === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
		}

		const file = formData.get('file');
		if (!(file instanceof File) || file.size === 0) {
			return fail(400, { fail: 'File Excel belum dipilih.' });
		}

		if (file.size > MAX_IMPORT_FILE_SIZE) {
			return fail(400, { fail: 'Ukuran file melebihi 2MB.' });
		}

		const filename = (file.name ?? '').toLowerCase();
		if (!filename.endsWith('.xlsx') && !isXlsxMime(file.type)) {
			return fail(400, { fail: 'Format file harus .xlsx.' });
		}

		let rawRows;
		try {
			const buffer = Buffer.from(await file.arrayBuffer());
			rawRows = await readBufferToAoA(buffer, EXTRA_IMPORT_WORKBOOK_LIMITS);
		} catch (error) {
			if (error instanceof Error && error.name === 'WorkbookLimitError') {
				return fail(400, {
					fail: `File maksimal ${EXTRA_IMPORT_WORKBOOK_LIMITS.maxRows} baris, ${EXTRA_IMPORT_WORKBOOK_LIMITS.maxColumns} kolom, dan ${EXTRA_IMPORT_WORKBOOK_LIMITS.maxCells.toLocaleString('id-ID')} sel.`
				});
			}
			console.error('Gagal membaca file Excel', error);
			return fail(400, { fail: 'Gagal membaca file Excel. Pastikan format sesuai.' });
		}

		if (!Array.isArray(rawRows) || rawRows.length === 0) {
			return fail(400, { fail: 'File Excel tidak berisi data.' });
		}

		// Expect header row containing: Ekstrakurikuler, Tujuan
		const headerIndex = rawRows.findIndex((row) => {
			const cols = (row ?? []).map((c) => normalizeCell(c).toLowerCase());
			return (
				cols.some((c) => c.includes('ekstrakurikuler') || c === 'ekstrakurikuler') &&
				cols.some((c) => c.includes('tujuan'))
			);
		});

		if (headerIndex === -1) {
			return fail(400, {
				fail: 'Template tidak valid. Pastikan kolom Ekstrakurikuler dan Tujuan tersedia.'
			});
		}

		const headerCols = (rawRows[headerIndex] ?? []).map((c) => normalizeCell(c).toLowerCase());
		const idxEkstra = headerCols.findIndex((h) => h.includes('ekstrakurikuler'));
		const idxTujuan = headerCols.findIndex((h) => h.includes('tujuan'));

		const dataRows = rawRows.slice(headerIndex + 1).filter(Boolean);
		if (!dataRows.length) return fail(400, { fail: 'Tidak ada data pada file.' });

		// Parse rows into ekstrakurikuler -> array of tujuan
		type ParsedEntry = { deskripsi: string };
		const parsed = new Map<string, ParsedEntry[]>();
		let currentEkstra = '';

		for (const row of dataRows as (string | number | null | undefined)[][]) {
			const col0 = normalizeCell(row?.[idxEkstra >= 0 ? idxEkstra : 0] ?? ''); // Ekstrakurikuler
			const col1 = normalizeCell(row?.[idxTujuan >= 0 ? idxTujuan : 1] ?? ''); // Tujuan

			if (col0) {
				currentEkstra = col0;
			}
			if (!currentEkstra) {
				// skip rows before first ekstrakurikuler name
				continue;
			}

			const key = currentEkstra;
			let entries = parsed.get(key);
			if (!entries) {
				entries = [];
				parsed.set(key, entries);
			}

			if (col1) {
				entries.push({ deskripsi: col1 });
			}
		}

		if (parsed.size === 0) return fail(400, { fail: 'Tidak ada ekstrakurikuler yang ditemukan.' });

		await ensureEkstrakurikulerSchema();

		// Persist into DB: create new ekstrakurikuler when not found, otherwise insert tujuan
		// for existing ekstrakurikuler. Avoid duplicate tujuan entries.
		let insertedEkstra = 0;
		let insertedTujuan = 0;
		let skippedTujuan = 0;

		// Kelas milik semester aktif: kandidat ekstra umum untuk cek duplikat.
		const kelasSekolahIds = lingkupUmum
			? (
					await db
						.select({ id: tableKelas.id })
						.from(tableKelas)
						.where(
							and(eq(tableKelas.sekolahId, sekolahId), eq(tableKelas.semesterId, activeSemesterId))
						)
						.orderBy(asc(tableKelas.nama))
				).map((row) => row.id)
			: [];
		// Kelas acuan penyimpanan: ekstra umum memakai kelas pertama semester aktif
		// (semuaKelas=1 tetap butuh kelas_id), lingkup kelas memakai kelas aktif.
		const kelasAcuan = lingkupUmum ? (kelasSekolahIds[0] ?? null) : kelasId;
		if (kelasAcuan == null) {
			return fail(400, { fail: 'Belum ada kelas pada semester aktif.' });
		}

		try {
			await db.transaction(async (tx) => {
				// Kandidat ekstra yang sudah ada: lingkup umum mencakup seluruh ekstra
				// umum sekolah, lingkup kelas hanya ekstra kelas aktif.
				const existingEkstra = await tx.query.tableEkstrakurikuler.findMany({
					where: lingkupUmum
						? and(
								inArray(tableEkstrakurikuler.kelasId, kelasSekolahIds),
								eq(tableEkstrakurikuler.semuaKelas, 1)
							)
						: and(
								eq(tableEkstrakurikuler.kelasId, kelasAcuan),
								eq(tableEkstrakurikuler.semuaKelas, 0)
							),
					columns: { id: true, nama: true }
				});

				const ekstraByName = new Map<string, number>();
				for (const e of existingEkstra) ekstraByName.set((e.nama ?? '').toLowerCase(), e.id);

				for (const [ekstraName, tujuanEntries] of parsed.entries()) {
					const lower = ekstraName.toLowerCase();
					let ekstraId = ekstraByName.get(lower) ?? null;
					if (!ekstraId) {
						// create the ekstrakurikuler automatically
						const insertRes = await tx
							.insert(tableEkstrakurikuler)
							.values({
								nama: ekstraName,
								kelasId: kelasAcuan,
								semuaKelas: lingkupUmum ? 1 : 0
							})
							.returning({ id: tableEkstrakurikuler.id });
						ekstraId = insertRes?.[0]?.id ?? null;
						if (ekstraId) {
							insertedEkstra += 1;
							ekstraByName.set(lower, ekstraId);
						}
					}
					if (!ekstraId) continue; // defensive

					// fetch existing tujuan for this ekstrakurikuler
					const existingTujuan = await tx.query.tableEkstrakurikulerTujuan.findMany({
						columns: { deskripsi: true },
						where: eq(tableEkstrakurikulerTujuan.ekstrakurikulerId, ekstraId)
					});
					const existingKeys = new Set(
						existingTujuan.map((t) => normalizeCell(t.deskripsi).toLowerCase())
					);

					const toInsertTujuan: Array<{
						deskripsi: string;
						ekstrakurikulerId: number;
					}> = [];
					for (const entry of tujuanEntries) {
						const key = normalizeCell(entry.deskripsi).toLowerCase();
						if (existingKeys.has(key)) {
							skippedTujuan += 1;
							continue;
						}
						existingKeys.add(key);
						toInsertTujuan.push({
							deskripsi: entry.deskripsi,
							ekstrakurikulerId: ekstraId
						});
					}

					if (toInsertTujuan.length) {
						await insertInChunks(toInsertTujuan, 2, (part) =>
							tx.insert(tableEkstrakurikulerTujuan).values(part)
						);
						insertedTujuan += toInsertTujuan.length;
					}
				}
			});
		} catch (error) {
			if (isTableMissingError(error)) {
				return fail(500, { fail: TABLE_MISSING_MESSAGE });
			}
			if (isDuplicateNameError(error)) {
				return fail(400, {
					fail: lingkupUmum
						? 'Nama ekstrakurikuler sudah digunakan sebagai ekstra umum. Periksa data yang diimpor.'
						: 'Nama ekstrakurikuler sudah digunakan di kelas ini. Periksa data yang diimpor.'
				});
			}
			throw error;
		}

		const parts = [
			`Impor selesai: ${insertedEkstra} ekstrakurikuler baru, ${insertedTujuan} tujuan ditambahkan.`
		];
		if (skippedTujuan > 0) parts.push(`${skippedTujuan} tujuan diabaikan karena sudah ada.`);
		return { message: parts.join(' ') };
	},

	async simpanAnggota({ request, locals }) {
		const user = locals.user;
		const sekolahId = locals.sekolah?.id ?? null;
		if (!user || !sekolahId) {
			return fail(401, { fail: 'Sekolah atau sesi tidak ditemukan.' });
		}

		await ensureEkstrakurikulerSchema();
		const formData = await request.formData();
		const ekstrakurikulerId = Number(formData.get('ekstrakurikulerId') ?? 0);
		if (!Number.isInteger(ekstrakurikulerId) || ekstrakurikulerId <= 0) {
			return fail(400, { fail: 'Ekstrakurikuler tidak valid.' });
		}

		const activeSemesterId =
			locals.activeSemesterId ?? (await resolveSekolahAcademicContext(sekolahId)).activeSemesterId;
		if (!activeSemesterId) {
			return fail(400, { fail: 'Semester aktif tidak ditemukan.' });
		}

		const [ekstra] = await db
			.select({
				id: tableEkstrakurikuler.id,
				kelasId: tableEkstrakurikuler.kelasId,
				semuaKelas: tableEkstrakurikuler.semuaKelas,
				pembinaUserId: tableEkstrakurikuler.pembinaUserId
			})
			.from(tableEkstrakurikuler)
			.innerJoin(tableKelas, eq(tableEkstrakurikuler.kelasId, tableKelas.id))
			.where(
				and(
					eq(tableEkstrakurikuler.id, ekstrakurikulerId),
					eq(tableKelas.sekolahId, sekolahId),
					eq(tableKelas.semesterId, activeSemesterId)
				)
			)
			.limit(1);

		if (!ekstra) {
			return fail(404, { fail: 'Ekstrakurikuler tidak ditemukan.' });
		}

		if (!canManageEkstrakurikuler(user, ekstra)) {
			return fail(403, { fail: 'Peserta hanya dapat diatur oleh pembina yang ditugaskan.' });
		}

		let ids: number[];
		try {
			const parsed = JSON.parse(String(formData.get('anggota') ?? 'null'));
			if (!Array.isArray(parsed) || parsed.some((id) => !Number.isInteger(id) || id <= 0)) {
				return fail(400, { fail: 'Data peserta tidak valid.' });
			}
			ids = [...new Set(parsed)];
		} catch {
			return fail(400, { fail: 'Data peserta tidak valid.' });
		}

		const hasil = await saveEkstrakurikulerAnggota({
			sekolahId,
			ekstrakurikulerId,
			muridIds: ids
		});
		if (hasil.fail) {
			return fail(400, { fail: hasil.fail });
		}
		return { message: hasil.message };
	}
};
