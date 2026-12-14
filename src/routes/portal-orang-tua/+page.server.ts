import { menurutNama } from '$lib/urutan-nama';
import { urutanNama } from '$lib/server/urutan-nama';
import { error, fail } from '@sveltejs/kit';
import { and, eq, inArray, isNotNull, isNull, ne } from 'drizzle-orm';
import db from '$lib/server/db';
import { resolveSekolahAcademicContext } from '$lib/server/db/academic';
import { chunk, queryInChunks } from '$lib/server/db/chunk';
import {
	tableKelas,
	tableMurid,
	tablePortalOrangtua,
	tablePortalOrangtuaMurid,
	tableWaliMurid
} from '$lib/server/db/schema';
import { ensurePortalOrangtuaSchema } from '$lib/server/db/ensure-portal-orangtua';
import { DEFAULT_SMK_JURUSAN_MAP, ensureJurusanSchema } from '$lib/server/db/ensure-jurusan';
import { menurutNamaKelas, normalizeKodeJurusan, parseKelasKelompok } from '$lib/tingkat';
import {
	generatePortalTemporaryPassword,
	hashPortalPassword,
	normalizePhone,
	normalizePortalIdentifier
} from '$lib/server/portal-auth';
import { getPortalTargetMode, isPortalConfigured, publishPortal } from '$lib/server/portal-publish';
import { authority } from '../pengguna/utils.server';
import type { Actions, PageServerLoad } from './$types';

interface ParentGroup {
	nama: string;
	links: Array<{ muridId: number; hubungan: 'ayah' | 'ibu' | 'wali' }>;
}

function activeContext(locals: App.Locals) {
	const sekolahId = locals.sekolah?.id;
	if (!sekolahId) error(400, 'Sekolah aktif belum dipilih.');
	return sekolahId;
}

export const load: PageServerLoad = async ({ locals }) => {
	authority('portal_orang_tua');
	await Promise.all([ensurePortalOrangtuaSchema(), ensureJurusanSchema()]);
	const sekolahId = activeContext(locals);

	const academicContext = await resolveSekolahAcademicContext(sekolahId);
	const activeTa = academicContext.tahunAjaranList.find(
		(ta) => ta.id === academicContext.activeTahunAjaranId
	);
	const semester =
		activeTa?.semester.find((s) => s.id === academicContext.activeSemesterId) ?? null;

	const [classRows, studentRows, accountRows] = await Promise.all([
		semester
			? db.query.tableKelas.findMany({
					with: { jurusan: { columns: { id: true, kode: true, nama: true } } },
					where: and(eq(tableKelas.sekolahId, sekolahId), eq(tableKelas.semesterId, semester.id))
				})
			: Promise.resolve([]),
		semester
			? db.query.tableMurid.findMany({
					where: and(eq(tableMurid.sekolahId, sekolahId), eq(tableMurid.semesterId, semester.id)),
					orderBy: urutanNama(tableMurid)
				})
			: Promise.resolve([]),
		db.query.tablePortalOrangtua.findMany({
			where: and(
				eq(tablePortalOrangtua.sekolahId, sekolahId),
				isNull(tablePortalOrangtua.deletedAt)
			),
			orderBy: urutanNama(tablePortalOrangtua)
		})
	]);

	const waliIds = [
		...new Set(
			studentRows
				.flatMap((row) => [row.ibuId, row.ayahId, row.waliId])
				.filter((id): id is number => id != null)
		)
	];
	const waliWithPhoneRows = waliIds.length
		? await queryInChunks(waliIds, (ids) =>
				db
					.select({ id: tableWaliMurid.id, kontak: tableWaliMurid.kontak })
					.from(tableWaliMurid)
					.where(
						and(
							inArray(tableWaliMurid.id, ids),
							isNotNull(tableWaliMurid.kontak),
							ne(tableWaliMurid.kontak, '')
						)
					)
			)
		: [];
	const uniqueValidPhones = new Set(
		waliWithPhoneRows
			.map((row) => normalizePhone(row.kontak))
			.filter((phone): phone is string => Boolean(phone))
	);

	const classMetaMap = new Map(
		classRows.map((row) => {
			const fallbackKode = parseKelasKelompok(row.nama).jurusan;
			const rawKode = row.jurusan?.kode ?? fallbackKode;
			const jurusanKode = rawKode ? normalizeKodeJurusan(rawKode) : null;
			const jurusanNama =
				row.jurusan?.nama ?? (jurusanKode ? (DEFAULT_SMK_JURUSAN_MAP[jurusanKode] ?? null) : null);
			return [row.id, { nama: row.nama, jurusanKode, jurusanNama }];
		})
	);
	const accountIds = accountRows.map((row) => row.id);
	const linkRows = accountIds.length
		? await queryInChunks(accountIds, (ids) =>
				db
					.select({
						orangtuaId: tablePortalOrangtuaMurid.orangtuaId,
						muridId: tablePortalOrangtuaMurid.muridId,
						hubungan: tablePortalOrangtuaMurid.hubungan,
						muridNama: tableMurid.nama,
						nis: tableMurid.nis,
						kelasId: tableMurid.kelasId,
						belumAdaKelas: tableMurid.belumAdaKelas
					})
					.from(tablePortalOrangtuaMurid)
					.innerJoin(tableMurid, eq(tablePortalOrangtuaMurid.muridId, tableMurid.id))
					.where(
						semester
							? and(
									inArray(tablePortalOrangtuaMurid.orangtuaId, ids),
									eq(tableMurid.semesterId, semester.id)
								)
							: inArray(tablePortalOrangtuaMurid.orangtuaId, ids)
					)
			)
		: [];

	const childrenByAccount = new Map<
		number,
		Array<{
			muridId: number;
			nama: string;
			nis: string;
			kelas: string;
			jurusanKode: string | null;
			jurusanNama: string | null;
			hubungan: string;
		}>
	>();
	for (const row of linkRows) {
		const list = childrenByAccount.get(row.orangtuaId) ?? [];
		const meta = classMetaMap.get(row.kelasId);
		list.push({
			muridId: row.muridId,
			nama: row.muridNama,
			nis: row.nis,
			kelas: row.belumAdaKelas ? 'Belum Ada Kelas' : (meta?.nama ?? ''),
			jurusanKode: row.belumAdaKelas ? null : (meta?.jurusanKode ?? null),
			jurusanNama: row.belumAdaKelas ? null : (meta?.jurusanNama ?? null),
			hubungan: row.hubungan
		});
		childrenByAccount.set(row.orangtuaId, list);
	}

	const accounts = accountRows.map((row) => ({
		id: row.id,
		nama: row.nama,
		telepon: row.telepon,
		isActive: row.isActive,
		mustChangePassword: row.mustChangePassword,
		lastPublishedAt: row.lastPublishedAt,
		createdAt: row.createdAt,
		children: (childrenByAccount.get(row.id) ?? []).sort(menurutNama)
	}));

	const students = studentRows.map((row) => {
		const meta = classMetaMap.get(row.kelasId);
		return {
			id: row.id,
			nama: row.nama,
			nis: row.nis,
			kelas: meta?.nama ?? '',
			jurusanKode: meta?.jurusanKode ?? null,
			jurusanNama: meta?.jurusanNama ?? null
		};
	});

	const lastPublish = accounts
		.map((account) => account.lastPublishedAt)
		.filter(Boolean)
		.sort()
		.at(-1);

	return {
		accounts,
		students,
		classes: classRows.sort(menurutNamaKelas).map((row) => {
			const meta = classMetaMap.get(row.id);
			return {
				id: row.id,
				nama: row.nama,
				jurusanKode: meta?.jurusanKode ?? null,
				jurusanNama: meta?.jurusanNama ?? null
			};
		}),
		semester: semester
			? {
					id: semester.id,
					nama: semester.nama,
					tahunAjaran: activeTa?.nama ?? ''
				}
			: null,
		contactCount: uniqueValidPhones.size,
		lastPublish: lastPublish ?? null,
		portalTarget: getPortalTargetMode(),
		portalConfigured: isPortalConfigured(),
		portalUrl: process.env.PORTAL_URL?.trim() || 'https://portal-pmk.vercel.app'
	};
};

export const actions: Actions = {
	generate: async ({ locals }) => {
		authority('portal_orang_tua');
		const sekolahId = activeContext(locals);

		try {
			await ensurePortalOrangtuaSchema();

			const academicContext = await resolveSekolahAcademicContext(sekolahId);
			const activeTa = academicContext.tahunAjaranList.find(
				(ta) => ta.id === academicContext.activeTahunAjaranId
			);
			const semester =
				activeTa?.semester.find((s) => s.id === academicContext.activeSemesterId) ?? null;
			if (!semester) return fail(400, { error: 'Semester aktif belum diatur.' });

			const students = await db.query.tableMurid.findMany({
				where: and(eq(tableMurid.sekolahId, sekolahId), eq(tableMurid.semesterId, semester.id)),
				columns: { id: true, nis: true, nama: true, ibuId: true, ayahId: true, waliId: true }
			});
			const waliIds = [
				...new Set(
					students
						.flatMap((student) => [student.ibuId, student.ayahId, student.waliId])
						.filter((id): id is number => id != null)
				)
			];
			// Pecah query IN per 90 parameter agar tidak melewati batas 100 parameter D1.
			const waliRows = waliIds.length
				? await queryInChunks(waliIds, (ids) =>
						db.query.tableWaliMurid.findMany({ where: inArray(tableWaliMurid.id, ids) })
					)
				: [];
			const waliMap = new Map(waliRows.map((row) => [row.id, row]));

			const groups = new Map<string, ParentGroup>();
			for (const student of students) {
				const relations: Array<['ayah' | 'ibu' | 'wali', number | null]> = [
					['ibu', student.ibuId],
					['ayah', student.ayahId],
					['wali', student.waliId]
				];
				let hasPhoneAccount = false;
				for (const [hubungan, waliId] of relations) {
					if (!waliId) continue;
					const wali = waliMap.get(waliId);
					const telepon = normalizePhone(wali?.kontak);
					if (!wali || !telepon) continue;
					hasPhoneAccount = true;
					const group = groups.get(telepon) ?? { nama: wali.nama, links: [] };
					if (hubungan === 'ibu') group.nama = wali.nama;
					if (!group.links.some((link) => link.muridId === student.id)) {
						group.links.push({ muridId: student.id, hubungan });
					}
					groups.set(telepon, group);
				}

				// Siswa tanpa nomor HP wali dibuatkan akun berbasis NIS agar orang tua tetap dapat masuk dengan NIS.
				if (!hasPhoneAccount) {
					const nisKey = normalizePortalIdentifier(student.nis);
					if (!nisKey) continue;
					const ibu = student.ibuId ? waliMap.get(student.ibuId) : undefined;
					const ayah = student.ayahId ? waliMap.get(student.ayahId) : undefined;
					const wali = student.waliId ? waliMap.get(student.waliId) : undefined;
					const namaWali =
						ibu?.nama?.trim() ||
						ayah?.nama?.trim() ||
						wali?.nama?.trim() ||
						`Orang Tua ${student.nama}`;
					const hubungan: 'ibu' | 'ayah' | 'wali' = ibu ? 'ibu' : ayah ? 'ayah' : 'wali';
					const group = groups.get(nisKey) ?? { nama: namaWali, links: [] };
					if (!group.links.some((link) => link.muridId === student.id)) {
						group.links.push({ muridId: student.id, hubungan });
					}
					groups.set(nisKey, group);
				}
			}

			if (groups.size === 0) {
				return fail(400, {
					error: 'Belum ada data siswa ber-NIS atau nomor HP wali pada semester aktif.'
				});
			}

			const existing = await db.query.tablePortalOrangtua.findMany({
				where: eq(tablePortalOrangtua.sekolahId, sekolahId)
			});
			const existingByPhone = new Map(existing.map((row) => [row.telepon, row]));
			const existingIds = existing.map((row) => row.id);
			const existingLinks = existingIds.length
				? await queryInChunks(existingIds, (ids) =>
						db
							.select({
								orangtuaId: tablePortalOrangtuaMurid.orangtuaId,
								muridId: tablePortalOrangtuaMurid.muridId
							})
							.from(tablePortalOrangtuaMurid)
							.where(inArray(tablePortalOrangtuaMurid.orangtuaId, ids))
					)
				: [];
			const existingLinkPairs = new Set(
				existingLinks.map((row) => `${row.orangtuaId}:${row.muridId}`)
			);

			const toCreate: Array<{
				telepon: string;
				password: string;
				group: ParentGroup;
				values: typeof tablePortalOrangtua.$inferInsert;
			}> = [];
			const pendingLinks: Array<{
				orangtuaId: number;
				muridId: number;
				hubungan: 'ayah' | 'ibu' | 'wali';
			}> = [];

			for (const [telepon, group] of groups) {
				const account = existingByPhone.get(telepon);
				if (!account) {
					const initial = generatePortalTemporaryPassword();
					const hashed = hashPortalPassword(initial);
					toCreate.push({
						telepon,
						password: initial,
						group,
						values: {
							sekolahId,
							telepon,
							nama: group.nama,
							passwordHash: hashed.hash,
							passwordSalt: hashed.salt,
							mustChangePassword: true,
							isActive: true,
							forcePasswordSync: true
						}
					});
				} else {
					// Regenerating accounts must never undo an administrator's deactivation.
					if (!account.isActive) continue;
					for (const link of group.links) {
						const key = `${account.id}:${link.muridId}`;
						if (!existingLinkPairs.has(key)) {
							existingLinkPairs.add(key);
							pendingLinks.push({
								orangtuaId: account.id,
								muridId: link.muridId,
								hubungan: link.hubungan
							});
						}
					}
				}
			}

			let created = 0;
			const credentials: Array<{ nama: string; telepon: string; password: string }> = [];
			for (const batch of chunk(toCreate, 8)) {
				const inserted = await db
					.insert(tablePortalOrangtua)
					.values(batch.map((entry) => entry.values))
					.returning({ id: tablePortalOrangtua.id, telepon: tablePortalOrangtua.telepon });
				const idByPhone = new Map(inserted.map((row) => [row.telepon, row.id]));
				created += inserted.length;
				for (const entry of batch) {
					const id = idByPhone.get(entry.telepon);
					if (!id) continue;
					credentials.push({
						nama: entry.group.nama,
						telepon: entry.telepon,
						password: entry.password
					});
					for (const link of entry.group.links) {
						const key = `${id}:${link.muridId}`;
						if (!existingLinkPairs.has(key)) {
							existingLinkPairs.add(key);
							pendingLinks.push({
								orangtuaId: id,
								muridId: link.muridId,
								hubungan: link.hubungan
							});
						}
					}
				}
			}

			let linked = 0;
			for (const batch of chunk(pendingLinks, 25)) {
				await db.insert(tablePortalOrangtuaMurid).values(batch).onConflictDoNothing();
				linked += batch.length;
			}

			return {
				generated: { accounts: created, links: linked, phones: groups.size, credentials }
			};
		} catch (err) {
			console.error('[portal] gagal membuat akun dari data wali', err);
			return fail(500, {
				error: err instanceof Error ? err.message : 'Gagal membuat akun portal dari data wali.'
			});
		}
	},

	create: async ({ request, locals }) => {
		authority('portal_orang_tua');
		await ensurePortalOrangtuaSchema();
		const sekolahId = activeContext(locals);
		const form = await request.formData();
		const telepon = normalizePortalIdentifier(form.get('telepon')?.toString() ?? '');
		const nama = form.get('nama')?.toString().trim() ?? '';
		const muridIds = [
			...new Set(
				form
					.getAll('muridIds')
					.map((value) => Number(value))
					.filter((value) => Number.isInteger(value) && value > 0)
			)
		];

		if (!telepon) return fail(400, { error: 'Masukkan nomor HP atau NIS yang valid.' });
		if (nama.length < 2) return fail(400, { error: 'Nama orang tua/wali minimal 2 karakter.' });
		if (muridIds.length === 0) return fail(400, { error: 'Pilih minimal satu anak.' });

		const existing = await db.query.tablePortalOrangtua.findFirst({
			where: and(
				eq(tablePortalOrangtua.sekolahId, sekolahId),
				eq(tablePortalOrangtua.telepon, telepon)
			)
		});
		if (existing && !existing.deletedAt) {
			return fail(400, {
				error: 'Nomor HP ini sudah terdaftar. Gunakan fitur Atur Ulang Sandi pada daftar akun.'
			});
		}

		const academicContext = await resolveSekolahAcademicContext(sekolahId);
		const activeSemesterId = academicContext.activeSemesterId;
		const students = await queryInChunks(muridIds, (ids) =>
			db.query.tableMurid.findMany({
				where: activeSemesterId
					? and(
							eq(tableMurid.sekolahId, sekolahId),
							eq(tableMurid.semesterId, activeSemesterId),
							inArray(tableMurid.id, ids)
						)
					: and(eq(tableMurid.sekolahId, sekolahId), inArray(tableMurid.id, ids)),
				columns: { id: true }
			})
		);
		if (students.length !== muridIds.length) {
			return fail(400, { error: 'Ada murid yang tidak valid untuk sekolah ini.' });
		}

		const initial = generatePortalTemporaryPassword();
		const hashed = hashPortalPassword(initial);
		const accountValues = {
			sekolahId,
			telepon,
			nama,
			passwordHash: hashed.hash,
			passwordSalt: hashed.salt,
			mustChangePassword: true,
			isActive: true,
			forcePasswordSync: true
		};
		let id = existing?.id;
		if (existing) {
			await db
				.update(tablePortalOrangtua)
				.set({ ...accountValues, deletedAt: null, updatedAt: new Date().toISOString() })
				.where(eq(tablePortalOrangtua.id, existing.id));
		} else {
			const inserted = await db
				.insert(tablePortalOrangtua)
				.values(accountValues)
				.returning({ id: tablePortalOrangtua.id });
			id = inserted[0]?.id;
		}
		if (!id) return fail(500, { error: 'Akun gagal dibuat.' });

		for (const muridId of muridIds) {
			await db
				.insert(tablePortalOrangtuaMurid)
				.values({ orangtuaId: id, muridId, hubungan: 'wali' })
				.onConflictDoNothing();
		}

		return { created: { nama, telepon, password: initial, children: muridIds.length } };
	},

	reset: async ({ request, locals }) => {
		authority('portal_orang_tua');
		const sekolahId = activeContext(locals);
		const id = Number((await request.formData()).get('id'));
		if (!Number.isInteger(id) || id <= 0) return fail(400, { error: 'Akun tidak valid.' });
		const account = await db.query.tablePortalOrangtua.findFirst({
			where: and(eq(tablePortalOrangtua.id, id), eq(tablePortalOrangtua.sekolahId, sekolahId))
		});
		if (!account) return fail(404, { error: 'Akun tidak ditemukan.' });
		if (account.deletedAt) return fail(404, { error: 'Akun tidak ditemukan.' });

		const initial = generatePortalTemporaryPassword();
		const hashed = hashPortalPassword(initial);
		await db
			.update(tablePortalOrangtua)
			.set({
				passwordHash: hashed.hash,
				passwordSalt: hashed.salt,
				mustChangePassword: true,
				forcePasswordSync: true,
				updatedAt: new Date().toISOString()
			})
			.where(eq(tablePortalOrangtua.id, id));

		return { reset: { nama: account.nama, telepon: account.telepon, password: initial } };
	},

	toggle: async ({ request, locals }) => {
		authority('portal_orang_tua');
		const sekolahId = activeContext(locals);
		const formData = await request.formData();
		const id = Number(formData.get('id'));
		const account = await db.query.tablePortalOrangtua.findFirst({
			where: and(eq(tablePortalOrangtua.id, id), eq(tablePortalOrangtua.sekolahId, sekolahId))
		});
		if (!account) return fail(404, { error: 'Akun tidak ditemukan.' });
		if (account.deletedAt) return fail(404, { error: 'Akun tidak ditemukan.' });
		const statusRaw = String(formData.get('status') ?? '')
			.trim()
			.toLowerCase();
		const nextActive =
			statusRaw === 'aktif' ? true : statusRaw === 'nonaktif' ? false : !account.isActive;
		if (nextActive !== account.isActive) {
			await db
				.update(tablePortalOrangtua)
				.set({ isActive: nextActive, updatedAt: new Date().toISOString() })
				.where(eq(tablePortalOrangtua.id, id));
		}
		return { toggled: { nama: account.nama, active: nextActive } };
	},

	delete: async ({ request, locals }) => {
		authority('portal_orang_tua');
		const sekolahId = activeContext(locals);
		const id = Number((await request.formData()).get('id'));
		const account = await db.query.tablePortalOrangtua.findFirst({
			where: and(eq(tablePortalOrangtua.id, id), eq(tablePortalOrangtua.sekolahId, sekolahId))
		});
		if (!account) return fail(404, { error: 'Akun tidak ditemukan.' });
		if (account.deletedAt) return fail(404, { error: 'Akun tidak ditemukan.' });
		await db.delete(tablePortalOrangtuaMurid).where(eq(tablePortalOrangtuaMurid.orangtuaId, id));
		await db
			.update(tablePortalOrangtua)
			.set({
				isActive: false,
				deletedAt: new Date().toISOString(),
				updatedAt: new Date().toISOString()
			})
			.where(eq(tablePortalOrangtua.id, id));
		return { deleted: { nama: account.nama } };
	},

	publish: async ({ locals }) => {
		authority('portal_orang_tua');
		const sekolahId = activeContext(locals);
		try {
			const result = await publishPortal(sekolahId);
			return { publish: result };
		} catch (err) {
			console.error('[portal] publikasi gagal', err);
			return fail(500, {
				error: err instanceof Error ? err.message : 'Publikasi ke portal gagal.'
			});
		}
	}
};
