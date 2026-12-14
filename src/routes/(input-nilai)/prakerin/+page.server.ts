import { menurutNamaKelas } from '$lib/tingkat';
import { menurutNamaAnggota } from '$lib/urutan-nama';
import { urutanNama } from '$lib/server/urutan-nama';
import db from '$lib/server/db';
import { resolveSekolahAcademicContext } from '$lib/server/db/academic';
import {
	tablePklPerusahaan,
	tablePklKelompok,
	tablePklMurid,
	tablePklTujuan,
	tablePklNilai,
	tableMurid,
	tableKelas,
	tablePegawai
} from '$lib/server/db/schema';
import { fail, redirect } from '@sveltejs/kit';
import { sql, and, asc, eq, inArray, max } from 'drizzle-orm';
import { isAdminUser, isAuthorizedUser } from '../../pengguna/permissions';
import { canAccessKelas } from '$lib/server/kelas-akses';
import { chunk, queryInChunks, runInChunks } from '$lib/server/db/chunk';

// The PKL tables ship via ensure-ekspansi-modul; pnpm db:push may be pending.
function isTableMissingError(error: unknown) {
	return error instanceof Error && error.message.includes('no such table');
}

function intParam(value: FormDataEntryValue | null) {
	if (typeof value !== 'string' || !value.trim()) return null;
	const n = Number(value);
	return Number.isInteger(n) && n > 0 ? n : null;
}

function textParam(value: FormDataEntryValue | null) {
	if (typeof value !== 'string') return null;
	const trimmed = value.trim();
	return trimmed ? trimmed : null;
}

export async function load({ parent, locals, depends }) {
	depends('app:prakerin');

	if (!locals.user) throw redirect(303, '/login');

	const { kelasAktif } = await parent();
	const sekolahId = locals.sekolah?.id ?? null;
	const authorized = isAuthorizedUser(['input_nilai_pkl'], locals.user);

	const meta = { title: 'PKL (Prakerin)' } satisfies PageMeta;

	if (!sekolahId || !authorized) {
		return {
			meta,
			authorized,
			kelasId: null as number | null,
			semuaKelasMode: kelasAktif === null,
			perusahaan: [],
			kelompok: [],
			tujuan: [],
			muridList: [],
			pegawaiList: [],
			daftarKelas: []
		};
	}

	const activeSemesterId = sekolahId
		? (locals.activeSemesterId ?? (await resolveSekolahAcademicContext(sekolahId)).activeSemesterId)
		: null;

	const rawDaftarKelas = activeSemesterId
		? await db.query.tableKelas.findMany({
				columns: { id: true, nama: true, fase: true },
				where: and(
					eq(tableKelas.sekolahId, sekolahId),
					eq(tableKelas.semesterId, activeSemesterId)
				),
				orderBy: asc(tableKelas.nama)
			})
		: [];
	const daftarKelas = isAdminUser(locals.user)
		? rawDaftarKelas
		: (
				await Promise.all(
					rawDaftarKelas.map(async (k) =>
						(await canAccessKelas(locals.user, sekolahId, k.id)) ? k : null
					)
				)
			).filter((k): k is (typeof rawDaftarKelas)[number] => k !== null);
	const activeKelasIds = daftarKelas.map((k) => k.id);

	// Admin "Semua Kelas" mode: kelasAktif is null — fall back to the first kelas
	// in the active semester so member candidate lists keep working.
	let kelasId = kelasAktif?.id ?? null;
	if (!kelasId) {
		kelasId = daftarKelas[0]?.id ?? null;
	}
	const semuaKelasMode = kelasAktif === null;

	const kelompokFilter = semuaKelasMode
		? activeKelasIds.length > 0
			? and(
					eq(tablePklKelompok.sekolahId, sekolahId),
					inArray(tablePklKelompok.kelasId, activeKelasIds)
				)
			: eq(tablePklKelompok.id, -1)
		: kelasId
			? and(eq(tablePklKelompok.sekolahId, sekolahId), eq(tablePklKelompok.kelasId, kelasId))
			: eq(tablePklKelompok.id, -1);

	const [perusahaan, kelompok, tujuan, muridList, pegawaiList] = await Promise.all([
		db.query.tablePklPerusahaan.findMany({
			columns: {
				id: true,
				nama: true,
				alamat: true,
				bidangUsaha: true,
				pembimbing: true,
				telepon: true
			},
			where: eq(tablePklPerusahaan.sekolahId, sekolahId),
			orderBy: urutanNama(tablePklPerusahaan)
		}),
		db.query.tablePklKelompok.findMany({
			columns: {
				id: true,
				kelasId: true,
				perusahaanId: true,
				pembimbingPegawaiId: true,
				nama: true,
				skPenugasan: true,
				tanggalMulai: true,
				tanggalSelesai: true,
				lokasi: true,
				catatan: true
			},
			with: {
				kelas: { columns: { nama: true, fase: true } },
				perusahaan: { columns: { nama: true } },
				pembimbing: { columns: { nama: true } },
				anggota: {
					columns: { id: true, muridId: true },
					with: { murid: { columns: { nama: true, nisn: true } } }
				}
			},
			where: kelompokFilter,
			orderBy: urutanNama({
				nama: sql`coalesce(${tablePklKelompok.nama}, 'Kelompok #' || ${tablePklKelompok.id})`,
				id: tablePklKelompok.id
			})
		}),
		db.query.tablePklTujuan.findMany({
			columns: { id: true, urutan: true, deskripsi: true },
			where: eq(tablePklTujuan.sekolahId, sekolahId),
			orderBy: asc(tablePklTujuan.urutan)
		}),
		// Candidate murid for the member modal (all scoped kelas in active semester).
		activeSemesterId && activeKelasIds.length > 0
			? db
					.select({
						id: tableMurid.id,
						nama: tableMurid.nama,
						kelasId: tableMurid.kelasId,
						nisn: tableMurid.nisn
					})
					.from(tableMurid)
					.where(
						and(
							eq(tableMurid.sekolahId, sekolahId),
							eq(tableMurid.semesterId, activeSemesterId),
							eq(tableMurid.status, 'aktif'),
							inArray(tableMurid.kelasId, activeKelasIds)
						)
					)
					.orderBy(...urutanNama(tableMurid))
			: Promise.resolve([]),
		db
			.select({ id: tablePegawai.id, nama: tablePegawai.nama })
			.from(tablePegawai)
			.where(eq(tablePegawai.sekolahId, sekolahId))
			.orderBy(...urutanNama(tablePegawai))
	]);

	// Aggregate actual PKL grading progress per group via chunked query (D1 safe, zero N+1).
	const activeTujuanIds = new Set(tujuan.map((t) => t.id));
	const allMemberIds = Array.from(
		new Set(kelompok.flatMap((item) => item.anggota.map((a) => a.muridId)))
	);
	const nilaiRows =
		allMemberIds.length > 0 && activeTujuanIds.size > 0
			? await queryInChunks(allMemberIds, (ids) =>
					db
						.select({
							muridId: tablePklNilai.muridId,
							tujuanId: tablePklNilai.tujuanId,
							nilais: tablePklNilai.nilais,
							catatan: tablePklNilai.catatan
						})
						.from(tablePklNilai)
						.where(and(eq(tablePklNilai.sekolahId, sekolahId), inArray(tablePklNilai.muridId, ids)))
				)
			: [];

	const filledByMurid = new Map<number, Set<number>>();
	for (const row of nilaiRows) {
		if (!activeTujuanIds.has(row.tujuanId)) continue;
		const hasScore = Boolean(row.nilais?.trim());
		const hasDesc = Boolean(row.catatan?.trim());
		if (!hasScore && !hasDesc) continue;
		let set = filledByMurid.get(row.muridId);
		if (!set) {
			set = new Set<number>();
			filledByMurid.set(row.muridId, set);
		}
		set.add(row.tujuanId);
	}

	const kelompokWithProgress = kelompok.map((item) => {
		let anggotaDinilaiCount = 0;
		let selTerisiCount = 0;
		for (const anggota of item.anggota) {
			const filledCount = filledByMurid.get(anggota.muridId)?.size ?? 0;
			if (filledCount > 0) anggotaDinilaiCount += 1;
			selTerisiCount += filledCount;
		}
		return {
			...item,
			anggota: item.anggota.sort(menurutNamaAnggota),
			anggotaDinilaiCount,
			selTerisiCount
		};
	});

	return {
		meta,
		authorized,
		kelasId,
		semuaKelasMode,
		perusahaan,
		kelompok: kelompokWithProgress,
		tujuan,
		muridList,
		pegawaiList,
		daftarKelas: daftarKelas.sort(menurutNamaKelas)
	};
}

function requireAccess(locals: App.Locals) {
	const sekolahId = locals.sekolah?.id ?? null;
	if (!sekolahId) {
		return { sekolahId: null } as const;
	}
	if (!isAuthorizedUser(['input_nilai_pkl'], locals.user)) {
		return { sekolahId: null } as const;
	}
	return { sekolahId } as const;
}

/** Validasi isian tambah/ubah kelompok PKL termasuk kepemilikan kelas & referensi. */
async function validateKelompokPayload(
	formData: FormData,
	locals: App.Locals,
	sekolahId: number,
	activeSemesterId: number | null,
	forbiddenMessage: string
) {
	const kelasId = intParam(formData.get('kelasId'));
	if (!kelasId) return { error: fail(400, { fail: 'Kelas wajib dipilih.' }) };

	const perusahaanId = intParam(formData.get('perusahaanId'));
	const pembimbingPegawaiId = intParam(formData.get('pembimbingPegawaiId'));
	const tanggalMulai = textParam(formData.get('tanggalMulai'));
	const tanggalSelesai = textParam(formData.get('tanggalSelesai'));

	if (tanggalMulai && tanggalSelesai && tanggalMulai > tanggalSelesai) {
		return {
			error: fail(400, { fail: 'Tanggal selesai tidak boleh lebih awal dari tanggal mulai.' })
		};
	}

	const kelasRow = await db.query.tableKelas.findFirst({
		columns: { id: true },
		where: and(
			eq(tableKelas.id, kelasId),
			eq(tableKelas.sekolahId, sekolahId),
			activeSemesterId ? eq(tableKelas.semesterId, activeSemesterId) : undefined
		)
	});
	if (!kelasRow)
		return { error: fail(400, { fail: 'Kelas tidak ditemukan pada semester aktif.' }) };

	if (!isAdminUser(locals.user) && !(await canAccessKelas(locals.user, sekolahId, kelasId))) {
		return { error: fail(403, { fail: forbiddenMessage }) };
	}

	if (perusahaanId) {
		const perusahaanRow = await db.query.tablePklPerusahaan.findFirst({
			columns: { id: true },
			where: and(
				eq(tablePklPerusahaan.id, perusahaanId),
				eq(tablePklPerusahaan.sekolahId, sekolahId)
			)
		});
		if (!perusahaanRow) return { error: fail(400, { fail: 'Perusahaan tidak ditemukan.' }) };
	}

	if (pembimbingPegawaiId) {
		const pegawaiRow = await db.query.tablePegawai.findFirst({
			columns: { id: true },
			where: and(eq(tablePegawai.id, pembimbingPegawaiId), eq(tablePegawai.sekolahId, sekolahId))
		});
		if (!pegawaiRow) return { error: fail(400, { fail: 'Pembimbing tidak ditemukan.' }) };
	}

	return {
		data: {
			kelasId,
			perusahaanId,
			pembimbingPegawaiId,
			nama: textParam(formData.get('nama')),
			skPenugasan: textParam(formData.get('skPenugasan')),
			tanggalMulai,
			tanggalSelesai,
			lokasi: textParam(formData.get('lokasi')),
			catatan: textParam(formData.get('catatan'))
		}
	};
}

export const actions = {
	tambahPerusahaan: async ({ request, locals }) => {
		const { sekolahId } = requireAccess(locals);
		if (!sekolahId) return fail(403, { fail: 'Anda tidak memiliki izin.' });

		const formData = await request.formData();
		const nama = textParam(formData.get('nama'));
		if (!nama) return fail(400, { fail: 'Nama perusahaan wajib diisi.' });

		try {
			await db.insert(tablePklPerusahaan).values({
				sekolahId,
				nama,
				alamat: textParam(formData.get('alamat')),
				bidangUsaha: textParam(formData.get('bidangUsaha')),
				pembimbing: textParam(formData.get('pembimbing')),
				telepon: textParam(formData.get('telepon'))
			});
		} catch (error) {
			if (isTableMissingError(error)) {
				return fail(500, { fail: 'Tabel PKL belum tersedia. Jalankan pnpm db:push.' });
			}
			throw error;
		}
		return { message: 'Perusahaan berhasil ditambahkan' };
	},

	ubahPerusahaan: async ({ request, locals }) => {
		const { sekolahId } = requireAccess(locals);
		if (!sekolahId) return fail(403, { fail: 'Anda tidak memiliki izin.' });

		const formData = await request.formData();
		const id = intParam(formData.get('id'));
		if (!id) return fail(400, { fail: 'ID perusahaan tidak valid.' });

		const nama = textParam(formData.get('nama'));
		if (!nama) return fail(400, { fail: 'Nama perusahaan wajib diisi.' });

		try {
			const updated = await db
				.update(tablePklPerusahaan)
				.set({
					nama,
					alamat: textParam(formData.get('alamat')),
					bidangUsaha: textParam(formData.get('bidangUsaha')),
					pembimbing: textParam(formData.get('pembimbing')),
					telepon: textParam(formData.get('telepon'))
				})
				.where(and(eq(tablePklPerusahaan.sekolahId, sekolahId), eq(tablePklPerusahaan.id, id)))
				.returning({ id: tablePklPerusahaan.id });
			if (!updated.length) return fail(404, { fail: 'Perusahaan tidak ditemukan.' });
		} catch (error) {
			if (isTableMissingError(error)) {
				return fail(500, { fail: 'Tabel PKL belum tersedia. Jalankan pnpm db:push.' });
			}
			throw error;
		}
		return { message: 'Perusahaan berhasil diperbarui' };
	},

	hapusPerusahaan: async ({ request, locals }) => {
		const { sekolahId } = requireAccess(locals);
		if (!sekolahId) return fail(403, { fail: 'Anda tidak memiliki izin.' });

		const formData = await request.formData();
		const id = intParam(formData.get('id'));
		if (!id) return fail(400, { fail: 'ID perusahaan tidak valid.' });

		try {
			const dipakai = await db
				.select({ id: tablePklKelompok.id })
				.from(tablePklKelompok)
				.where(
					and(eq(tablePklKelompok.sekolahId, sekolahId), eq(tablePklKelompok.perusahaanId, id))
				);
			if (dipakai.length > 0) {
				return fail(400, {
					fail: 'Perusahaan masih dipakai oleh kelompok PKL. Hapus atau ubah kelompoknya terlebih dahulu.'
				});
			}

			const deleted = await db
				.delete(tablePklPerusahaan)
				.where(and(eq(tablePklPerusahaan.sekolahId, sekolahId), eq(tablePklPerusahaan.id, id)))
				.returning({ id: tablePklPerusahaan.id });
			if (!deleted.length) return fail(404, { fail: 'Perusahaan tidak ditemukan.' });
		} catch (error) {
			if (isTableMissingError(error)) {
				return fail(500, { fail: 'Tabel PKL belum tersedia. Jalankan pnpm db:push.' });
			}
			throw error;
		}
		return { message: 'Perusahaan berhasil dihapus' };
	},

	tambahKelompok: async ({ request, locals }) => {
		const { sekolahId } = requireAccess(locals);
		if (!sekolahId) return fail(403, { fail: 'Anda tidak memiliki izin.' });

		const formData = await request.formData();
		const activeSemesterId =
			locals.activeSemesterId ?? (await resolveSekolahAcademicContext(sekolahId)).activeSemesterId;

		const validated = await validateKelompokPayload(
			formData,
			locals,
			sekolahId,
			activeSemesterId,
			'Anda tidak berwenang menambah kelompok di kelas ini.'
		);
		if ('error' in validated) return validated.error;

		try {
			await db.insert(tablePklKelompok).values({
				sekolahId,
				...validated.data
			});
		} catch (error) {
			if (isTableMissingError(error)) {
				return fail(500, { fail: 'Tabel PKL belum tersedia. Jalankan pnpm db:push.' });
			}
			throw error;
		}
		return { message: 'Kelompok PKL berhasil ditambahkan' };
	},

	ubahKelompok: async ({ request, locals }) => {
		const { sekolahId } = requireAccess(locals);
		if (!sekolahId) return fail(403, { fail: 'Anda tidak memiliki izin.' });

		const formData = await request.formData();
		const id = intParam(formData.get('id'));
		if (!id) return fail(400, { fail: 'ID kelompok tidak valid.' });

		const activeSemesterId =
			locals.activeSemesterId ?? (await resolveSekolahAcademicContext(sekolahId)).activeSemesterId;

		try {
			const existing = await db.query.tablePklKelompok.findFirst({
				columns: { id: true, kelasId: true },
				with: { kelas: { columns: { semesterId: true } } },
				where: and(eq(tablePklKelompok.id, id), eq(tablePklKelompok.sekolahId, sekolahId))
			});
			if (!existing || (activeSemesterId && existing.kelas?.semesterId !== activeSemesterId)) {
				return fail(404, { fail: 'Kelompok tidak ditemukan pada semester aktif.' });
			}
			if (
				!isAdminUser(locals.user) &&
				!(await canAccessKelas(locals.user, sekolahId, existing.kelasId))
			) {
				return fail(403, { fail: 'Anda tidak berwenang mengubah kelompok di kelas ini.' });
			}

			const validated = await validateKelompokPayload(
				formData,
				locals,
				sekolahId,
				activeSemesterId,
				'Anda tidak berwenang memindahkan kelompok ke kelas ini.'
			);
			if ('error' in validated) return validated.error;

			await db
				.update(tablePklKelompok)
				.set(validated.data)
				.where(and(eq(tablePklKelompok.sekolahId, sekolahId), eq(tablePklKelompok.id, id)));
		} catch (error) {
			if (isTableMissingError(error)) {
				return fail(500, { fail: 'Tabel PKL belum tersedia. Jalankan pnpm db:push.' });
			}
			throw error;
		}
		return { message: 'Kelompok PKL berhasil diperbarui' };
	},

	hapusKelompok: async ({ request, locals }) => {
		const { sekolahId } = requireAccess(locals);
		if (!sekolahId) return fail(403, { fail: 'Anda tidak memiliki izin.' });

		const formData = await request.formData();
		const id = intParam(formData.get('id'));
		if (!id) return fail(400, { fail: 'ID kelompok tidak valid.' });

		const activeSemesterId =
			locals.activeSemesterId ?? (await resolveSekolahAcademicContext(sekolahId)).activeSemesterId;

		try {
			const row = await db.query.tablePklKelompok.findFirst({
				columns: { id: true, kelasId: true },
				with: { kelas: { columns: { semesterId: true } } },
				where: and(eq(tablePklKelompok.id, id), eq(tablePklKelompok.sekolahId, sekolahId))
			});
			if (!row || (activeSemesterId && row.kelas?.semesterId !== activeSemesterId)) {
				return fail(404, { fail: 'Kelompok tidak ditemukan pada semester aktif.' });
			}
			if (
				!isAdminUser(locals.user) &&
				!(await canAccessKelas(locals.user, sekolahId, row.kelasId))
			) {
				return fail(403, { fail: 'Anda tidak berwenang menghapus kelompok di kelas ini.' });
			}
			const deleted = await db
				.delete(tablePklKelompok)
				.where(and(eq(tablePklKelompok.sekolahId, sekolahId), eq(tablePklKelompok.id, id)))
				.returning({ id: tablePklKelompok.id });
			if (!deleted.length) return fail(404, { fail: 'Kelompok tidak ditemukan.' });
		} catch (error) {
			if (isTableMissingError(error)) {
				return fail(500, { fail: 'Tabel PKL belum tersedia. Jalankan pnpm db:push.' });
			}
			throw error;
		}
		return { message: 'Kelompok PKL berhasil dihapus' };
	},

	aturAnggota: async ({ request, locals }) => {
		const { sekolahId } = requireAccess(locals);
		if (!sekolahId) return fail(403, { fail: 'Anda tidak memiliki izin.' });

		const formData = await request.formData();
		const kelompokId = intParam(formData.get('kelompokId'));
		if (!kelompokId) return fail(400, { fail: 'ID kelompok tidak valid.' });

		const activeSemesterId =
			locals.activeSemesterId ?? (await resolveSekolahAcademicContext(sekolahId)).activeSemesterId;

		const kelompok = await db.query.tablePklKelompok.findFirst({
			columns: { id: true, kelasId: true },
			with: { kelas: { columns: { semesterId: true } } },
			where: and(eq(tablePklKelompok.id, kelompokId), eq(tablePklKelompok.sekolahId, sekolahId))
		});
		if (!kelompok || (activeSemesterId && kelompok.kelas?.semesterId !== activeSemesterId)) {
			return fail(404, { fail: 'Kelompok tidak ditemukan pada semester aktif.' });
		}
		if (
			!isAdminUser(locals.user) &&
			!(await canAccessKelas(locals.user, sekolahId, kelompok.kelasId))
		) {
			return fail(403, { fail: 'Anda tidak berwenang mengatur anggota kelompok di kelas ini.' });
		}

		const addIds = formData
			.getAll('add')
			.map((v) => intParam(v))
			.filter((v): v is number => v !== null);
		const removeIds = formData
			.getAll('remove')
			.map((v) => intParam(v))
			.filter((v): v is number => v !== null);

		if (!addIds.length && !removeIds.length) {
			return fail(400, { fail: 'Tidak ada perubahan anggota.' });
		}

		try {
			let ditambah = 0;
			let dihapus = 0;
			const ditolak: number[] = [];

			if (addIds.length) {
				const targetSemesterId = kelompok.kelas?.semesterId ?? activeSemesterId;
				const validMurid = await queryInChunks(addIds, (ids) =>
					db
						.select({ id: tableMurid.id })
						.from(tableMurid)
						.where(
							and(
								eq(tableMurid.sekolahId, sekolahId),
								eq(tableMurid.kelasId, kelompok.kelasId),
								targetSemesterId ? eq(tableMurid.semesterId, targetSemesterId) : undefined,
								eq(tableMurid.status, 'aktif'),
								inArray(tableMurid.id, ids)
							)
						)
				);
				const validIds = new Set(validMurid.map((m) => m.id));
				const toInsert = addIds.filter((id) => validIds.has(id));
				ditolak.push(...addIds.filter((id) => !validIds.has(id)));
				for (const muridChunk of chunk(toInsert, 30)) {
					const inserted = await db
						.insert(tablePklMurid)
						.values(muridChunk.map((muridId) => ({ sekolahId, kelompokId, muridId })))
						// Unique (kelompokId, muridId) — silently skip already-member duplicates.
						.onConflictDoNothing()
						.returning({ id: tablePklMurid.id });
					ditambah += inserted.length;
				}
			}

			if (removeIds.length) {
				await runInChunks(removeIds, async (ids) => {
					const removed = await db
						.delete(tablePklMurid)
						.where(
							and(
								eq(tablePklMurid.sekolahId, sekolahId),
								eq(tablePklMurid.kelompokId, kelompokId),
								inArray(tablePklMurid.muridId, ids)
							)
						)
						.returning({ id: tablePklMurid.id });
					dihapus += removed.length;
				});
			}

			const bagian = [
				ditambah ? `${ditambah} anggota ditambahkan` : '',
				dihapus ? `${dihapus} anggota dihapus` : '',
				ditolak.length ? `${ditolak.length} murid tidak valid dilewati` : ''
			].filter(Boolean);

			return {
				message: bagian.length
					? `Anggota kelompok diperbarui (${bagian.join(', ')}).`
					: 'Tidak ada perubahan anggota (semua pilihan sudah sesuai).'
			};
		} catch (error) {
			if (isTableMissingError(error)) {
				return fail(500, { fail: 'Tabel PKL belum tersedia. Jalankan pnpm db:push.' });
			}
			throw error;
		}
	},

	tambahTujuan: async ({ request, locals }) => {
		const { sekolahId } = requireAccess(locals);
		if (!sekolahId) return fail(403, { fail: 'Anda tidak memiliki izin.' });

		const formData = await request.formData();
		const deskripsi = textParam(formData.get('deskripsi'));
		if (!deskripsi) return fail(400, { fail: 'Deskripsi tujuan wajib diisi.' });

		try {
			const [{ maxUrutan }] = await db
				.select({ maxUrutan: max(tablePklTujuan.urutan) })
				.from(tablePklTujuan)
				.where(eq(tablePklTujuan.sekolahId, sekolahId));
			const urutan = (maxUrutan ?? 0) + 1;
			await db.insert(tablePklTujuan).values({ sekolahId, urutan, deskripsi });
		} catch (error) {
			if (isTableMissingError(error)) {
				return fail(500, { fail: 'Tabel PKL belum tersedia. Jalankan pnpm db:push.' });
			}
			throw error;
		}
		return { message: 'Tujuan pembelajaran berhasil ditambahkan' };
	},

	ubahTujuan: async ({ request, locals }) => {
		const { sekolahId } = requireAccess(locals);
		if (!sekolahId) return fail(403, { fail: 'Anda tidak memiliki izin.' });

		const formData = await request.formData();
		const id = intParam(formData.get('id'));
		if (!id) return fail(400, { fail: 'ID tujuan tidak valid.' });

		const urutan = intParam(formData.get('urutan'));
		if (!urutan) return fail(400, { fail: 'Nomor urut wajib berupa angka minimal 1.' });

		const deskripsi = textParam(formData.get('deskripsi'));
		if (!deskripsi) return fail(400, { fail: 'Deskripsi tujuan wajib diisi.' });

		try {
			const updated = await db
				.update(tablePklTujuan)
				.set({ urutan, deskripsi })
				.where(and(eq(tablePklTujuan.sekolahId, sekolahId), eq(tablePklTujuan.id, id)))
				.returning({ id: tablePklTujuan.id });
			if (!updated.length) return fail(404, { fail: 'Tujuan tidak ditemukan.' });
		} catch (error) {
			if (isTableMissingError(error)) {
				return fail(500, { fail: 'Tabel PKL belum tersedia. Jalankan pnpm db:push.' });
			}
			throw error;
		}
		return { message: 'Tujuan pembelajaran berhasil diperbarui' };
	},

	hapusTujuan: async ({ request, locals }) => {
		const { sekolahId } = requireAccess(locals);
		if (!sekolahId) return fail(403, { fail: 'Anda tidak memiliki izin.' });

		const formData = await request.formData();
		const id = intParam(formData.get('id'));
		if (!id) return fail(400, { fail: 'ID tujuan tidak valid.' });

		try {
			const deleted = await db
				.delete(tablePklTujuan)
				.where(and(eq(tablePklTujuan.sekolahId, sekolahId), eq(tablePklTujuan.id, id)))
				.returning({ id: tablePklTujuan.id });
			if (!deleted.length) return fail(404, { fail: 'Tujuan tidak ditemukan.' });
		} catch (error) {
			if (isTableMissingError(error)) {
				return fail(500, { fail: 'Tabel PKL belum tersedia. Jalankan pnpm db:push.' });
			}
			throw error;
		}
		return { message: 'Tujuan pembelajaran berhasil dihapus' };
	},

	bulkTambahTujuan: async ({ request, locals }) => {
		const { sekolahId } = requireAccess(locals);
		if (!sekolahId) return fail(403, { fail: 'Anda tidak memiliki izin.' });

		const formData = await request.formData();
		const itemsRaw = formData.get('items');
		if (typeof itemsRaw !== 'string') {
			return fail(400, { fail: 'Daftar tujuan pembelajaran tidak valid.' });
		}

		let parsed: unknown;
		try {
			parsed = JSON.parse(itemsRaw);
		} catch {
			return fail(400, { fail: 'Format daftar tujuan pembelajaran tidak valid.' });
		}

		const deskripsiList = Array.isArray(parsed)
			? Array.from(
					new Set(
						parsed
							.map((v) => (typeof v === 'string' ? v.trim() : ''))
							.filter((text) => text.length > 0)
					)
				)
			: [];
		if (deskripsiList.length > 100 || deskripsiList.some((text) => text.length > 2000)) {
			return fail(400, {
				fail: 'Maksimal 100 tujuan pembelajaran per permintaan, dengan deskripsi maksimal 2.000 karakter.'
			});
		}

		if (!deskripsiList.length) {
			return fail(400, { fail: 'Pilih minimal satu tujuan pembelajaran untuk disimpan.' });
		}

		try {
			const [{ maxUrutan }] = await db
				.select({ maxUrutan: max(tablePklTujuan.urutan) })
				.from(tablePklTujuan)
				.where(eq(tablePklTujuan.sekolahId, sekolahId));
			const baseUrutan = maxUrutan ?? 0;

			await db.insert(tablePklTujuan).values(
				deskripsiList.map((deskripsi, idx) => ({
					sekolahId,
					urutan: baseUrutan + idx + 1,
					deskripsi
				}))
			);
		} catch (error) {
			if (isTableMissingError(error)) {
				return fail(500, { fail: 'Tabel PKL belum tersedia. Jalankan pnpm db:push.' });
			}
			throw error;
		}
		return { message: `${deskripsiList.length} tujuan pembelajaran PKL berhasil ditambahkan.` };
	}
};
