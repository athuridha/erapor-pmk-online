import db from '$lib/server/db';
import { resolveSekolahAcademicContext } from '$lib/server/db/academic';
import { ensureKokurikulerSchema } from '$lib/server/db/ensure-kokurikuler';
import { insertInChunks } from '$lib/server/db/chunk';
import { kelasKontenSet } from '$lib/server/kelas-akses';
import {
	tableAuthUser,
	tableKelas,
	tableKokurikuler,
	tableMataPelajaran,
	tablePegawai
} from '$lib/server/db/schema';
import { profilPelajarPancasilaDimensions, type DimensiProfilLulusanKey } from '$lib/statics';
import { fail } from '@sveltejs/kit';
import { and, asc, eq, inArray, or, sql } from 'drizzle-orm';
import { readBufferToAoA } from '$lib/utils/excel.js';
import { cookieNames } from '$lib/utils';
import { isAdminUser } from '../../pengguna/permissions';

const DIMENSION_KEY_SET = new Set<DimensiProfilLulusanKey>(
	profilPelajarPancasilaDimensions.map((dimension) => dimension.key)
);

const TABLE_MISSING_MESSAGE =
	'Tabel kokurikuler belum tersedia. Jalankan "pnpm db:push" untuk menerapkan migrasi terbaru.';

function sanitizeDimensions(values: string[]): DimensiProfilLulusanKey[] {
	const unique = new Set<DimensiProfilLulusanKey>();
	for (const value of values) {
		if (DIMENSION_KEY_SET.has(value as DimensiProfilLulusanKey)) {
			unique.add(value as DimensiProfilLulusanKey);
		}
	}
	return Array.from(unique);
}

function isTableMissingError(error: unknown) {
	return (
		error instanceof Error &&
		error.message.includes('no such table') &&
		error.message.includes('kokurikuler')
	);
}

export async function load({ depends, parent, locals, url }) {
	depends('app:kokurikuler');
	await ensureKokurikulerSchema();
	const { kelasAktif, daftarKelas, sekolah } = await parent();
	const kelasId = kelasAktif?.id ?? null;
	const activeSemesterId = locals.sekolah?.id
		? (locals.activeSemesterId ??
			(await resolveSekolahAcademicContext(locals.sekolah.id)).activeSemesterId)
		: null;
	// Admin di mode "Semua Kelas" tidak punya kelas aktif; tampilkan semua kelas
	// pada semester aktif dan biarkan kelas dipilih langsung di form.
	const semuaKelas = kelasId == null && isAdminUser(locals.user);
	// Filter multi-kelas khusus halaman ini (tidak memakai `kelas_id` global).
	const filterKelasIds = (url.searchParams.get('kelas_ids') ?? '')
		.split(',')
		.map((value) => Number(value))
		.filter((id) => Number.isInteger(id) && id > 0);

	const schoolKelasRows =
		locals.sekolah?.id && activeSemesterId
			? await db
					.select({ id: tableKelas.id })
					.from(tableKelas)
					.where(
						and(
							eq(tableKelas.sekolahId, locals.sekolah.id),
							eq(tableKelas.semesterId, activeSemesterId)
						)
					)
			: [];
	const schoolKelasIdSet = new Set(schoolKelasRows.map((k) => k.id));
	const scopedFilterKelasIds = filterKelasIds.filter((id) => schoolKelasIdSet.has(id));
	const semuaKelasTargets = scopedFilterKelasIds.length
		? scopedFilterKelasIds
		: [...schoolKelasIdSet];

	const ambilKokurikuler = () =>
		db.query.tableKokurikuler.findMany({
			where: semuaKelas
				? semuaKelasTargets.length
					? inArray(tableKokurikuler.kelasId, semuaKelasTargets)
					: eq(tableKokurikuler.kelasId, -1)
				: eq(tableKokurikuler.kelasId, kelasId ?? -1),
			with: { kelas: { columns: { id: true, nama: true, fase: true } } },
			orderBy: asc(tableKokurikuler.createdAt)
		});

	let kokurikulerRaw: Awaited<ReturnType<typeof ambilKokurikuler>> = [];
	let tableReady = true;

	if (kelasId || semuaKelas) {
		try {
			kokurikulerRaw = await ambilKokurikuler();
		} catch (error) {
			if (isTableMissingError(error)) {
				tableReady = false;
				kokurikulerRaw = [];
			} else {
				throw error;
			}
		}
	}

	// Mapel berkategori kokurikuler (master data) tampil sebagai section terpisah.
	let mapelKokurikuler: Array<{
		id: number;
		nama: string | null;
		kode: string | null;
		jenis: string;
		pengampu: string | null;
	}> = [];
	if (kelasId || (semuaKelas && semuaKelasTargets.length > 0)) {
		const rows = await db
			.select({
				id: tableMataPelajaran.id,
				nama: tableMataPelajaran.nama,
				kode: tableMataPelajaran.kode,
				jenis: tableMataPelajaran.jenis,
				pengampu: tablePegawai.nama
			})
			.from(tableMataPelajaran)
			.leftJoin(tablePegawai, eq(tableMataPelajaran.pengampuId, tablePegawai.id))
			.where(
				semuaKelas
					? and(
							inArray(tableMataPelajaran.kelasId, semuaKelasTargets),
							eq(tableMataPelajaran.kategori, 'kokurikuler')
						)
					: and(
							eq(tableMataPelajaran.kelasId, kelasId ?? -1),
							eq(tableMataPelajaran.kategori, 'kokurikuler')
						)
			)
			.orderBy(asc(tableMataPelajaran.nama));
		mapelKokurikuler = rows;
	}

	// Kelas yang boleh dikelola akun ini: semua kelas untuk admin, kelas wali +
	// kelas diampu untuk guru/wali kelas.
	let bisaKelolaKelasIds: number[] = [];
	if (locals.user) {
		if (isAdminUser(locals.user)) {
			bisaKelolaKelasIds = (daftarKelas ?? []).map((kelas) => kelas.id);
		} else if (sekolah?.id) {
			bisaKelolaKelasIds = [
				...(await kelasKontenSet(locals.user, sekolah.id, activeSemesterId))
			].filter((id) => schoolKelasIdSet.has(id));
		}
	}

	const schoolUserId = locals.sekolah?.id ?? null;
	const pembinaOptions = schoolUserId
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
								'admin',
								'kepala_sekolah',
								'wali_kelas',
								'user',
								'pembina_eskul'
							]),
							or(eq(tableAuthUser.sekolahId, schoolUserId), sql`${tableAuthUser.sekolahId} IS NULL`)
						)
					)
			)
				.map((u) => {
					const name = (u.namaLengkap || u.pegawaiNama || u.username).trim();
					const tag =
						u.type === 'admin'
							? 'Admin'
							: u.type === 'kepala_sekolah'
								? 'Kepala Sekolah'
								: u.type === 'wali_kelas'
									? 'Wali Kelas'
									: u.type === 'pembina_eskul'
										? 'Pembina Eskul Eksternal'
										: 'Guru';
					return { id: u.id, label: `${name} (${tag})`, name };
				})
				.sort((a, b) => a.label.localeCompare(b.label, 'id'))
		: [];
	const pembinaNameById = new Map(pembinaOptions.map((p) => [p.id, p.name]));

	return {
		kelasId,
		semuaKelas,
		filterKelasIds: semuaKelas ? filterKelasIds : [],
		bisaKelolaKelasIds,
		kelasOptions: (daftarKelas ?? []).map(({ id, nama, fase }) => ({ id, nama, fase })),
		pembinaOptions: pembinaOptions.map(({ id, label }) => ({ id, label })),
		tableReady,
		mapelKokurikuler,
		kokurikuler: kokurikulerRaw.map((item) => ({
			...item,
			pembinaLabel: item.pembinaUserId ? (pembinaNameById.get(item.pembinaUserId) ?? null) : null,
			dimensi: Array.isArray(item.dimensi)
				? (item.dimensi as DimensiProfilLulusanKey[])
				: sanitizeDimensions(
						typeof item.dimensi === 'string'
							? (() => {
									try {
										return JSON.parse(item.dimensi) as string[];
									} catch (error) {
										console.error('Gagal mengurai dimensi kokurikuler', error);
										return [];
									}
								})()
							: []
					)
		})),
		dimensiPilihan: profilPelajarPancasilaDimensions
	};
}

export const actions = {
	add: async ({ request, locals }) => {
		await ensureKokurikulerSchema();
		const formData = await request.formData();
		const kode = formData.get('kode')?.toString().trim().toUpperCase() ?? '';
		const tujuan = formData.get('kokurikuler')?.toString().trim() ?? '';
		const pembinaRaw = formData.get('pembinaUserId')?.toString().trim() ?? '';
		const pembinaUserId = pembinaRaw ? Number(pembinaRaw) : null;
		const dimensi = sanitizeDimensions(
			formData.getAll('dimensi').map((value) => value?.toString() ?? '')
		);
		const kelasIds = [
			...new Set(
				formData
					.getAll('kelasId')
					.map((value) => Number(value))
					.filter((id) => Number.isInteger(id) && id > 0)
			)
		];

		if (!kelasIds.length) {
			return fail(400, { fail: 'Pilih minimal satu kelas' });
		}

		if (!locals.user || !locals.sekolah?.id) {
			return fail(401, { fail: 'Sesi atau sekolah aktif tidak ditemukan' });
		}
		const sekolahId = locals.sekolah.id;
		const activeSemesterId =
			locals.activeSemesterId ?? (await resolveSekolahAcademicContext(sekolahId)).activeSemesterId;
		const validKelas = await db
			.select({ id: tableKelas.id })
			.from(tableKelas)
			.where(
				and(
					eq(tableKelas.sekolahId, sekolahId),
					activeSemesterId ? eq(tableKelas.semesterId, activeSemesterId) : undefined,
					inArray(tableKelas.id, kelasIds)
				)
			);
		if (validKelas.length !== kelasIds.length) {
			return fail(403, { fail: 'Sebagian kelas bukan milik semester aktif.' });
		}

		// Hanya admin atau guru/wali yang mengampu kelas-kelas ini yang boleh menambah.
		if (!isAdminUser(locals.user)) {
			const bolehSet = await kelasKontenSet(locals.user, sekolahId, activeSemesterId);
			if (kelasIds.some((id) => !bolehSet.has(id))) {
				return fail(403, {
					fail: 'Anda tidak memiliki izin untuk menambah kokurikuler di kelas tersebut.'
				});
			}
		}

		if (!dimensi.length) {
			return fail(400, { fail: 'Pilih minimal satu dimensi profil lulusan' });
		}

		if (!kode) {
			return fail(400, { fail: 'Kode kokurikuler wajib diisi' });
		}

		if (!tujuan) {
			return fail(400, { fail: 'Kegiatan kokurikuler wajib diisi' });
		}

		if (pembinaUserId !== null) {
			if (!Number.isInteger(pembinaUserId) || pembinaUserId <= 0) {
				return fail(400, { fail: 'Pembina kokurikuler tidak valid.' });
			}
			const validPembina = await db.query.tableAuthUser.findFirst({
				columns: { id: true },
				where: and(
					eq(tableAuthUser.id, pembinaUserId),
					or(eq(tableAuthUser.sekolahId, sekolahId), sql`${tableAuthUser.sekolahId} IS NULL`)
				)
			});
			if (!validPembina) {
				return fail(400, { fail: 'Akun pembina kokurikuler tidak ditemukan.' });
			}
		}

		try {
			const existing = await db.query.tableKokurikuler.findMany({
				columns: { kelasId: true, kode: true },
				where: inArray(tableKokurikuler.kelasId, kelasIds)
			});
			const existingByKelas = new Map<number, Set<string>>();
			for (const row of existing) {
				let set = existingByKelas.get(row.kelasId);
				if (!set) {
					set = new Set<string>();
					existingByKelas.set(row.kelasId, set);
				}
				set.add(row.kode.toLowerCase());
			}

			if (kelasIds.length === 1 && existingByKelas.get(kelasIds[0])?.has(kode.toLowerCase())) {
				return fail(400, { fail: 'Kode sudah digunakan di kelas ini' });
			}

			// Kode unik per (kelasId, kode), jadi konflik hanya dicek terhadap kelas target masing-masing.
			const rows = kelasIds.map((kelasId) => {
				let existingCodes = existingByKelas.get(kelasId);
				if (!existingCodes) {
					existingCodes = new Set<string>();
					existingByKelas.set(kelasId, existingCodes);
				}
				let kodeFinal = kode;
				let urutan = 2;
				while (existingCodes.has(kodeFinal.toLowerCase())) {
					kodeFinal = `${kode}-${urutan}`;
					urutan += 1;
				}
				existingCodes.add(kodeFinal.toLowerCase());
				return { kelasId, kode: kodeFinal, dimensi, tujuan, pembinaUserId };
			});

			await db.insert(tableKokurikuler).values(rows);

			return {
				message:
					rows.length > 1
						? `Kokurikuler ditambahkan ke ${rows.length} kelas`
						: 'Kokurikuler berhasil ditambahkan',
				kode
			};
		} catch (error) {
			if (isTableMissingError(error)) {
				return fail(500, { fail: TABLE_MISSING_MESSAGE });
			}
			throw error;
		}
	},

	delete: async ({ request, locals }) => {
		const formData = await request.formData();
		const ids = Array.from(
			new Set(
				formData
					.getAll('ids')
					.map((id) => Number(id))
					.filter((id): id is number => Number.isInteger(id) && id > 0)
			)
		);

		if (ids.length === 0) {
			return fail(400, { fail: 'Pilih data kokurikuler yang akan dihapus' });
		}

		const sekolahId = locals.sekolah?.id;
		if (!locals.user || !sekolahId) {
			return fail(401, { fail: 'Sesi atau sekolah aktif tidak ditemukan' });
		}
		const activeSemesterId =
			locals.activeSemesterId ?? (await resolveSekolahAcademicContext(sekolahId)).activeSemesterId;

		try {
			const rows = await db
				.select({
					id: tableKokurikuler.id,
					kelasId: tableKokurikuler.kelasId,
					sekolahId: tableKelas.sekolahId,
					semesterId: tableKelas.semesterId
				})
				.from(tableKokurikuler)
				.innerJoin(tableKelas, eq(tableKokurikuler.kelasId, tableKelas.id))
				.where(inArray(tableKokurikuler.id, ids));
			if (
				rows.length !== ids.length ||
				rows.some(
					(r) =>
						r.sekolahId !== sekolahId ||
						(activeSemesterId != null && r.semesterId !== activeSemesterId)
				)
			) {
				return fail(403, { fail: 'Sebagian data kokurikuler bukan milik semester aktif.' });
			}

			// wali kelas / non-admin hanya boleh menghapus data di kelas yang diampu/diwali
			if (!isAdminUser(locals.user)) {
				const bolehSet = await kelasKontenSet(locals.user, sekolahId, activeSemesterId);
				if (rows.some((r) => !bolehSet.has(r.kelasId))) {
					return fail(403, {
						fail: 'Anda tidak memiliki izin untuk menghapus di kelas ini.'
					});
				}
			}
			await db.delete(tableKokurikuler).where(inArray(tableKokurikuler.id, ids));
		} catch (error) {
			if (isTableMissingError(error)) {
				return fail(500, { fail: TABLE_MISSING_MESSAGE });
			}
			throw error;
		}

		return { message: `${ids.length} kokurikuler berhasil dihapus` };
	},
	update: async ({ request, locals }) => {
		await ensureKokurikulerSchema();
		const formData = await request.formData();
		const idRaw = formData.get('id');
		const kelasIdRaw = formData.get('kelasId');
		const kode = formData.get('kode')?.toString().trim().toUpperCase() ?? '';
		const tujuan = formData.get('kokurikuler')?.toString().trim() ?? '';
		const pembinaRaw = formData.get('pembinaUserId')?.toString().trim() ?? '';
		const pembinaUserId = pembinaRaw ? Number(pembinaRaw) : null;
		const dimensi = sanitizeDimensions(
			formData.getAll('dimensi').map((value) => value?.toString() ?? '')
		);

		if (!idRaw) {
			return fail(400, { fail: 'ID kokurikuler tidak ditemukan' });
		}

		const id = Number(idRaw);
		if (!Number.isInteger(id) || id <= 0) {
			return fail(400, { fail: 'ID kokurikuler tidak valid' });
		}

		if (!kelasIdRaw) {
			return fail(400, { fail: 'Kelas aktif tidak ditemukan' });
		}

		const kelasId = Number(kelasIdRaw);
		if (!Number.isInteger(kelasId)) {
			return fail(400, { fail: 'Kelas tidak valid' });
		}

		const sekolahId = locals.sekolah?.id;
		if (!locals.user || !sekolahId) {
			return fail(401, { fail: 'Sesi atau sekolah aktif tidak ditemukan' });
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
			return fail(404, { fail: 'Kelas tidak ditemukan pada semester aktif.' });
		}

		// Hanya admin atau guru/wali yang mengampu kelas ini yang boleh mengubah.
		if (!isAdminUser(locals.user)) {
			const boleh = (await kelasKontenSet(locals.user, sekolahId, activeSemesterId)).has(kelasId);
			if (!boleh) {
				return fail(403, {
					fail: 'Anda tidak memiliki izin untuk mengubah di kelas ini.'
				});
			}
		}

		if (!dimensi.length) {
			return fail(400, { fail: 'Pilih minimal satu dimensi profil lulusan' });
		}

		if (!kode) {
			return fail(400, { fail: 'Kode kokurikuler wajib diisi' });
		}

		if (!tujuan) {
			return fail(400, { fail: 'Kegiatan kokurikuler wajib diisi' });
		}

		if (pembinaUserId !== null) {
			if (!Number.isInteger(pembinaUserId) || pembinaUserId <= 0) {
				return fail(400, { fail: 'Pembina kokurikuler tidak valid.' });
			}
			const validPembina = await db.query.tableAuthUser.findFirst({
				columns: { id: true },
				where: and(
					eq(tableAuthUser.id, pembinaUserId),
					or(eq(tableAuthUser.sekolahId, sekolahId), sql`${tableAuthUser.sekolahId} IS NULL`)
				)
			});
			if (!validPembina) {
				return fail(400, { fail: 'Akun pembina kokurikuler tidak ditemukan.' });
			}
		}

		try {
			const existing = await db.query.tableKokurikuler.findFirst({
				columns: { id: true },
				where: and(eq(tableKokurikuler.kelasId, kelasId), eq(tableKokurikuler.kode, kode))
			});
			if (existing && existing.id !== id) {
				return fail(400, { fail: 'Kode sudah digunakan' });
			}

			const updated = await db
				.update(tableKokurikuler)
				.set({ kode, dimensi, tujuan, pembinaUserId, updatedAt: new Date().toISOString() })
				.where(and(eq(tableKokurikuler.id, id), eq(tableKokurikuler.kelasId, kelasId)))
				.returning({ id: tableKokurikuler.id });

			if (!updated.length) {
				return fail(404, { fail: 'Kokurikuler tidak ditemukan atau sudah dihapus' });
			}

			return { message: 'Kokurikuler berhasil diperbarui', id };
		} catch (error) {
			if (isTableMissingError(error)) {
				return fail(500, { fail: TABLE_MISSING_MESSAGE });
			}
			throw error;
		}
	},

	import_kokurikuler: async ({ request, cookies, locals }) => {
		const formData = await request.formData();
		// Kelas bisa datang dari form (mode Semua Kelas) atau cookie (perilaku lama).
		const kelasIdForm = Number(formData.get('kelasId'));
		const kelasIdCookie = cookies.get(cookieNames.ACTIVE_KELAS_ID) || null;
		const kelasId =
			Number.isInteger(kelasIdForm) && kelasIdForm > 0
				? kelasIdForm
				: kelasIdCookie && kelasIdCookie !== 'semua'
					? Number(kelasIdCookie)
					: NaN;
		if (!Number.isInteger(kelasId) || kelasId <= 0) {
			return fail(400, { fail: 'Pilih kelas terlebih dahulu.' });
		}

		const sekolahId = locals.sekolah?.id;
		if (!locals.user || !sekolahId) {
			return fail(401, { fail: 'Sesi atau sekolah aktif tidak ditemukan' });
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
			return fail(404, { fail: 'Kelas tidak ditemukan pada semester aktif.' });
		}

		// Hanya admin atau guru/wali yang mengampu kelas ini yang boleh mengimpor.
		if (!isAdminUser(locals.user)) {
			const boleh = (await kelasKontenSet(locals.user, sekolahId, activeSemesterId)).has(kelasId);
			if (!boleh) {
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
			rawRows = await readBufferToAoA(buffer);
		} catch (error) {
			console.error('Gagal membaca file Excel', error);
			return fail(400, { fail: 'Gagal membaca file Excel. Pastikan format sesuai.' });
		}

		if (!Array.isArray(rawRows) || rawRows.length === 0) {
			return fail(400, { fail: 'File Excel tidak berisi data.' });
		}

		// Expect header row containing: Kode, Dimensi, Kegiatan
		const headerIndex = rawRows.findIndex((row) => {
			const cols = (row ?? []).map((c) => normalizeCell(c).toLowerCase());
			return cols.some((c) => c.includes('kode')) && cols.some((c) => c.includes('kegiatan'));
		});

		if (headerIndex === -1) {
			return fail(400, {
				fail: 'Template tidak valid. Pastikan kolom Kode dan Kegiatan tersedia.'
			});
		}

		const headerCols = (rawRows[headerIndex] ?? []).map((c) => normalizeCell(c).toLowerCase());
		const idxKode = headerCols.findIndex((h) => h.includes('kode'));
		const idxDimensi = headerCols.findIndex((h) => h.includes('dimensi'));
		const idxKegiatan = headerCols.findIndex((h) => h.includes('kegiatan') || h.includes('tujuan'));

		const dataRows = rawRows.slice(headerIndex + 1).filter(Boolean);
		if (!dataRows.length) return fail(400, { fail: 'Tidak ada data pada file.' });

		const dimensionKeyByLabel = new Map<string, DimensiProfilLulusanKey>();
		for (const dimension of profilPelajarPancasilaDimensions) {
			dimensionKeyByLabel.set(dimension.key.toLowerCase(), dimension.key);
			dimensionKeyByLabel.set(dimension.label.toLowerCase(), dimension.key);
		}

		function parseDimensions(value: string): DimensiProfilLulusanKey[] {
			const result: DimensiProfilLulusanKey[] = [];
			for (const part of value.split(',')) {
				const key = dimensionKeyByLabel.get(normalizeCell(part).toLowerCase());
				if (key && !result.includes(key)) result.push(key);
			}
			return result;
		}

		type ParsedEntry = { kode: string; dimensi: DimensiProfilLulusanKey[]; tujuan: string };
		const parsed: ParsedEntry[] = [];

		for (const row of dataRows as (string | number | null | undefined)[][]) {
			const rawKode = normalizeCell(row?.[idxKode >= 0 ? idxKode : 0] ?? '');
			const rawDimensi = normalizeCell(row?.[idxDimensi >= 0 ? idxDimensi : 1] ?? '');
			const rawTujuan = normalizeCell(row?.[idxKegiatan >= 0 ? idxKegiatan : 2] ?? '');

			if (!rawKode) continue; // skip rows without kode
			const dimensi = parseDimensions(rawDimensi || '');
			if (dimensi.length === 0) continue; // skip rows without valid dimensi
			parsed.push({
				kode: rawKode.toUpperCase(),
				dimensi,
				tujuan: rawTujuan
			});
		}

		if (parsed.length === 0) return fail(400, { fail: 'Tidak ada data yang valid pada file.' });

		// Persist: insert new kokurikuler, skip existing kode (unique constraint prevents dups).
		let inserted = 0;
		let skipped = 0;

		try {
			const existing = await db.query.tableKokurikuler.findMany({
				columns: { kode: true },
				where: eq(tableKokurikuler.kelasId, kelasId)
			});
			const existingCodes = new Set(existing.map((row) => row.kode.toLowerCase()));

			const unique = new Map<string, ParsedEntry>();
			for (const entry of parsed) {
				const key = entry.kode.toLowerCase();
				if (existingCodes.has(key) || unique.has(key)) {
					skipped += 1;
					continue;
				}
				unique.set(key, entry);
			}

			if (unique.size > 0) {
				const rowsToInsert = Array.from(unique.values()).map((entry) => ({
					kelasId,
					kode: entry.kode,
					dimensi: entry.dimensi,
					tujuan: entry.tujuan
				}));
				await insertInChunks(rowsToInsert, 4, (part) => db.insert(tableKokurikuler).values(part));
				inserted = unique.size;
			}
		} catch (error) {
			if (isTableMissingError(error)) {
				return fail(500, { fail: TABLE_MISSING_MESSAGE });
			}
			throw error;
		}

		const parts = [`Impor selesai: ${inserted} kokurikuler baru ditambahkan.`];
		if (skipped > 0) {
			parts.push(`${skipped} diabaikan karena kode sudah ada.`);
		}
		return { message: parts.join(' ') };
	},

	bulkAdd: async ({ request, locals }) => {
		const formData = await request.formData();
		const kelasIds = [
			...new Set(
				formData
					.getAll('kelasId')
					.map((value) => Number(value))
					.filter((id) => Number.isInteger(id) && id > 0)
			)
		];
		const itemsRaw = formData.get('items');

		if (!kelasIds.length) {
			return fail(400, { fail: 'Pilih minimal satu kelas tujuan.' });
		}
		if (kelasIds.length > 100) {
			return fail(400, { fail: 'Pilih maksimal 100 kelas per permintaan.' });
		}
		if (typeof itemsRaw !== 'string') {
			return fail(400, { fail: 'Daftar kegiatan kokurikuler tidak valid.' });
		}

		let parsedItems: unknown;
		try {
			parsedItems = JSON.parse(itemsRaw);
		} catch {
			return fail(400, { fail: 'Format daftar kegiatan kokurikuler tidak valid.' });
		}
		if (!Array.isArray(parsedItems)) {
			return fail(400, { fail: 'Format daftar kegiatan kokurikuler tidak valid.' });
		}

		const validEntries: Array<{
			kode: string;
			dimensi: DimensiProfilLulusanKey[];
			tujuan: string;
		}> = [];
		for (const entry of parsedItems) {
			if (!entry || typeof entry !== 'object') continue;
			const obj = entry as Record<string, unknown>;
			const kode = typeof obj.kode === 'string' ? obj.kode.trim().toUpperCase() : '';
			const tujuan = typeof obj.tujuan === 'string' ? obj.tujuan.trim() : '';
			const dimensi = sanitizeDimensions(
				Array.isArray(obj.dimensi) ? obj.dimensi.map((d) => String(d ?? '')) : []
			);
			if (!kode || !tujuan || !dimensi.length) continue;
			validEntries.push({ kode, dimensi, tujuan });
		}

		if (!validEntries.length) {
			return fail(400, {
				fail: 'Pastikan minimal satu kegiatan memiliki kode, dimensi, dan deskripsi.'
			});
		}
		if (
			validEntries.length > 100 ||
			validEntries.some((entry) => entry.tujuan.length > 2000) ||
			kelasIds.length * validEntries.length > 5000
		) {
			return fail(400, {
				fail: 'Batas penambahan adalah 100 kegiatan, 2.000 karakter per tujuan, dan 5.000 baris.'
			});
		}

		const sekolahId = locals.sekolah?.id;
		if (!locals.user || !sekolahId) {
			return fail(401, { fail: 'Sesi atau sekolah aktif tidak ditemukan' });
		}
		const activeSemesterId =
			locals.activeSemesterId ?? (await resolveSekolahAcademicContext(sekolahId)).activeSemesterId;

		const validKelas = await db
			.select({ id: tableKelas.id })
			.from(tableKelas)
			.where(
				and(
					eq(tableKelas.sekolahId, sekolahId),
					activeSemesterId ? eq(tableKelas.semesterId, activeSemesterId) : undefined,
					inArray(tableKelas.id, kelasIds)
				)
			);
		if (validKelas.length !== kelasIds.length) {
			return fail(403, { fail: 'Sebagian kelas bukan milik semester aktif.' });
		}

		if (!isAdminUser(locals.user)) {
			const bolehSet = await kelasKontenSet(locals.user, sekolahId, activeSemesterId);
			if (kelasIds.some((id) => !bolehSet.has(id))) {
				return fail(403, {
					fail: 'Anda tidak memiliki izin menambah kokurikuler di kelas tersebut.'
				});
			}
		}

		try {
			const existing = await db.query.tableKokurikuler.findMany({
				columns: { kelasId: true, kode: true },
				where: inArray(tableKokurikuler.kelasId, kelasIds)
			});
			const existingByKelas = new Map<number, Set<string>>();
			for (const row of existing) {
				let set = existingByKelas.get(row.kelasId);
				if (!set) {
					set = new Set<string>();
					existingByKelas.set(row.kelasId, set);
				}
				set.add(row.kode.toLowerCase());
			}

			const rowsToInsert: Array<{
				kelasId: number;
				kode: string;
				dimensi: DimensiProfilLulusanKey[];
				tujuan: string;
			}> = [];
			for (const kelasId of kelasIds) {
				let codes = existingByKelas.get(kelasId);
				if (!codes) {
					codes = new Set<string>();
					existingByKelas.set(kelasId, codes);
				}
				for (const item of validEntries) {
					let kodeFinal = item.kode;
					let suffix = 2;
					while (codes.has(kodeFinal.toLowerCase())) {
						kodeFinal = `${item.kode}-${suffix}`;
						suffix += 1;
					}
					codes.add(kodeFinal.toLowerCase());
					rowsToInsert.push({
						kelasId,
						kode: kodeFinal,
						dimensi: item.dimensi,
						tujuan: item.tujuan
					});
				}
			}

			await db.insert(tableKokurikuler).values(rowsToInsert);
			return {
				message:
					kelasIds.length > 1
						? `${validEntries.length} kokurikuler ditambahkan ke ${kelasIds.length} kelas.`
						: `${rowsToInsert.length} kokurikuler berhasil ditambahkan.`
			};
		} catch (error) {
			if (isTableMissingError(error)) {
				return fail(500, { fail: TABLE_MISSING_MESSAGE });
			}
			throw error;
		}
	}
};
