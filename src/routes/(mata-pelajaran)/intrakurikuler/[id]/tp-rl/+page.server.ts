import db from '$lib/server/db/index.js';
import { isObservasiFormatif } from '$lib/rapor-modes';
import {
	ensureTeknikPenilaianSchema,
	seedDefaultTeknikPenilaian
} from '$lib/server/db/ensure-teknik-penilaian.js';
import { ensurePksMapelForClasses } from '$lib/server/mapel-pks.js';
import {
	tableMataPelajaran,
	tableTujuanPembelajaran,
	tableTeknikPenilaian,
	tableAuthUserMataPelajaran,
	tableAuthUser
} from '$lib/server/db/schema.js';
import { pksMapelNames, pksMapelOptions } from '$lib/statics';
import { unflattenFormData } from '$lib/utils';
import { fail } from '@sveltejs/kit';
import { and, asc, eq, inArray } from 'drizzle-orm';
import { readBufferToAoA } from '$lib/utils/excel.js';
import { redirect } from '@sveltejs/kit';
import { insertInChunks, runInChunks } from '$lib/server/db/chunk';
import {
	deleteMatchingTpAcrossTargets,
	getKelasDiampuLainForMapel,
	syncTujuanPembelajaran
} from '$lib/server/mapel-tp';
import { getAksesMapelUser } from '$lib/server/mapel-access';
import { canAccessKelas, isWaliOfKelas } from '$lib/server/kelas-akses';
import { recalcMapelSumatifScores } from '$lib/server/nilai-sumatif';
import { normMapelName } from '$lib/server/dapodik';
import { authority } from '../../../../pengguna/utils.server';
import { simpanAsesmenAi } from '$lib/server/simpan-asesmen-ai';
import { resolveSekolahAcademicContext } from '$lib/server/db/academic';
import { isAdminUser, isAuthorizedUser } from '../../../../pengguna/permissions';

async function assertMapelActionAccess(mataPelajaranId: number, locals: App.Locals) {
	if (!locals.user) return fail(401, { fail: 'Silakan login terlebih dahulu.' });
	const sekolahId = locals.sekolah?.id;
	if (!sekolahId) return fail(401, { fail: 'Sekolah aktif tidak ditemukan.' });

	const mapel = await db.query.tableMataPelajaran.findFirst({
		columns: { id: true, nama: true, kelasId: true, pengampuId: true },
		where: eq(tableMataPelajaran.id, mataPelajaranId),
		with: { kelas: { columns: { id: true, sekolahId: true } } }
	});
	if (!mapel || mapel.kelas.sekolahId !== sekolahId) {
		return fail(404, { fail: 'Mata pelajaran tidak ditemukan.' });
	}
	if (!isAdminUser(locals.user)) {
		if (!(await canAccessKelas(locals.user, sekolahId, mapel.kelasId))) {
			return fail(403, { fail: 'Anda tidak berwenang mengakses kelas ini.' });
		}
		if (!(await isWaliOfKelas(locals.user, mapel.kelasId))) {
			const isPengampu =
				mapel.pengampuId != null &&
				locals.user.pegawaiId != null &&
				mapel.pengampuId === locals.user.pegawaiId;
			if (!isPengampu) {
				const akses = await getAksesMapelUser(locals.user, mapel.kelasId);
				const allowed = akses.ids.has(mapel.id) || akses.names.has(normMapelName(mapel.nama));
				if (!allowed) {
					return fail(403, { fail: 'Anda tidak berwenang mengubah TP mata pelajaran ini.' });
				}
			}
		}
	}
	return null;
}

function parseRequestedTargetMapelIds(formData: FormData): number[] | null {
	if (!formData.has('targetMapelIds')) return null;
	return [
		...new Set(
			formData
				.getAll('targetMapelIds')
				.map((v) => Number(v))
				.filter((n) => Number.isInteger(n) && n > 0)
		)
	];
}

async function syncToOtherClasses(
	sourceMapelId: number,
	locals: App.Locals,
	mode: 'replace' | 'merge',
	requestedTargetIds?: number[] | null
): Promise<{ syncedCount: number; warning?: string }> {
	try {
		const otherClasses = await getKelasDiampuLainForMapel(
			sourceMapelId,
			locals.user,
			locals.sekolah?.id
		);
		const allowedIds = otherClasses.map((k) => k.mapelId);
		const targetIds =
			requestedTargetIds != null
				? allowedIds.filter((id) => requestedTargetIds.includes(id))
				: allowedIds;
		if (targetIds.length === 0) return { syncedCount: 0 };
		const res = await syncTujuanPembelajaran({
			sourceMapelId,
			targetMapelIds: targetIds,
			mode
		});
		if (!res.success) {
			return { syncedCount: 0, warning: res.message };
		}
		if (locals.sekolah && targetIds.length > 0) {
			await recalcMapelSumatifScores(targetIds, locals.sekolah);
		}
		return { syncedCount: res.syncedKelasCount };
	} catch (err) {
		console.error('[tp-rl] Gagal menyinkronkan ke kelas lain:', err);
		return {
			syncedCount: 0,
			warning: 'Sebagian kelas lain gagal disinkronkan. Gunakan tombol Sinkronkan untuk mengulang.'
		};
	}
}

const MAX_IMPORT_FILE_SIZE = 2 * 1024 * 1024; // 2MB

function normalizeCell(value: unknown) {
	if (value == null) return '';
	if (typeof value === 'string') return value.trim();
	if (typeof value === 'number') return value.toString().trim();
	return String(value).trim();
}

function normalizeText(value: string | null | undefined) {
	return value?.trim().toLowerCase() ?? '';
}

function isXlsxMime(type: string | null | undefined) {
	if (!type) return false;
	return type === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
}

export async function load({ depends, params, parent, locals }) {
	const sekolahId = locals.sekolah?.id;
	// Check permission: admin, kepala_sekolah, user, wali_kelas can access
	// Also allow 'user' type (guru mapel) since they're filtered server-side
	const { user } = await parent();
	const userType = (user as { type?: string } | null)?.type;

	// Allow admin, kepala_sekolah, user, wali_kelas to proceed
	if (
		userType !== 'admin' &&
		userType !== 'kepala_sekolah' &&
		userType !== 'user' &&
		userType !== 'wali_kelas'
	) {
		authority('mata_pelajaran_intrakurikuler');
	}

	depends('app:mapel_tp-rl');

	await ensureTeknikPenilaianSchema();

	const { mapel } = await parent();

	if (mapel.nama === 'Pendalaman Kitab Suci' || /^pendalaman kitab suci/i.test(mapel.nama)) {
		await ensurePksMapelForClasses([mapel.kelasId]);
	}

	const kelasDiampuLain = await getKelasDiampuLainForMapel(+params.id, user, sekolahId);

	let tujuanPembelajaran: (typeof tableTujuanPembelajaran.$inferSelect)[];

	let agamaOptions: Array<{
		id: number;
		label: string;
		name: string;
		isActive: boolean;
	}> = [];

	// Determine whether this is a PKS variant-grouped subject
	const isPksMapel = (pksMapelNames as readonly string[]).includes(mapel.nama);
	const targetNames: string[] = isPksMapel ? [...pksMapelNames] : [];
	const targetOptions = isPksMapel ? pksMapelOptions : [];

	// prepare container for PKS variant mapel in this kelas
	let kelasAgamaMapel: Array<{ id: number; nama: string }> = [];

	// Collect user's assigned PKS variant names early (for filtering options)
	const userAssignedAgamaNames = new Set<string>();
	if (isPksMapel && user && user.type === 'user' && user.id) {
		try {
			const userAssignedMapels = await db.query.tableAuthUserMataPelajaran.findMany({
				columns: { mataPelajaranId: true },
				where: eq(tableAuthUserMataPelajaran.authUserId, user.id)
			});

			if (userAssignedMapels.length > 0) {
				const assignedRecords = await db.query.tableMataPelajaran.findMany({
					columns: { nama: true },
					where: inArray(
						tableMataPelajaran.id,
						userAssignedMapels.map((m) => m.mataPelajaranId)
					)
				});

				for (const record of assignedRecords) {
					if (targetNames.includes(record.nama)) {
						userAssignedAgamaNames.add((record.nama || '').trim().toLowerCase());
					}
				}
			}
		} catch (err) {
			console.warn('[tp-rl] failed to collect userAssignedPksNames', err);
		}
	}

	const shouldShowAgamaOptions =
		isPksMapel && (targetNames.includes(mapel.nama) || userAssignedAgamaNames.size > 0);

	if (shouldShowAgamaOptions) {
		kelasAgamaMapel = await db.query.tableMataPelajaran.findMany({
			columns: { id: true, nama: true },
			where: and(
				eq(tableMataPelajaran.kelasId, mapel.kelasId),
				inArray(tableMataPelajaran.nama, targetNames)
			)
		});

		const mapelByName = new Map(kelasAgamaMapel.map((item) => [item.nama, item]));

		agamaOptions = targetOptions
			.filter((option) => option.key !== 'umum')
			.map((option) => {
				const variant = mapelByName.get(option.name);
				if (!variant) return null;

				// For users with assigned agama/PKS variants, only include agama options they have assigned
				if (
					userAssignedAgamaNames.size > 0 &&
					!userAssignedAgamaNames.has((option.name || '').trim().toLowerCase())
				) {
					return null;
				}

				return {
					id: variant.id,
					label: option.label,
					name: option.name,
					isActive: variant.id === mapel.id
				};
			})
			.filter((item): item is NonNullable<typeof item> => Boolean(item));
	}

	// compute assignedLocalMapelId: if the logged-in user has an assigned
	// mataPelajaranId, attempt to resolve a local mapel in this kelas with the
	// same normalized name as the assigned mapel. This is useful for client
	// logic to lock the agama select even when the global assigned id differs
	// across kelas rows.
	// For multi-mapel users, also check the join table for any agama assignment.
	let assignedLocalMapelId: number | null = null;
	let assignedGlobalId: number | null = null;
	let assignedGlobalName: string | null = null;
	let userHasMultiAgama = false;
	try {
		if (isPksMapel && user && user.type === 'user') {
			// Check if user has multi-mapel in join table FIRST, regardless of legacy mataPelajaranId
			if (user.id) {
				const userAssignedMapels = await db.query.tableAuthUserMataPelajaran.findMany({
					columns: { mataPelajaranId: true },
					where: eq(tableAuthUserMataPelajaran.authUserId, user.id)
				});

				if (userAssignedMapels.length > 1) {
					// User has multi-mapel - clear legacy mataPelajaranId if set (one-time fix for existing users)
					if (user.mataPelajaranId) {
						await db
							.update(tableAuthUser)
							.set({ mataPelajaranId: null })
							.where(eq(tableAuthUser.id, user.id));
						user.mataPelajaranId = null; // Update in-memory copy
					}
				}
			}

			// First priority: check legacy mataPelajaranId field
			if (user.mataPelajaranId) {
				const assigned = await db.query.tableMataPelajaran.findFirst({
					columns: { id: true, nama: true },
					where: eq(tableMataPelajaran.id, Number(user.mataPelajaranId))
				});
				if (assigned && assigned.nama) {
					assignedGlobalId = assigned.id;
					assignedGlobalName = assigned.nama;
					const norm = normalizeText(assigned.nama);
					const foundLocal = (kelasAgamaMapel ?? []).find((r) => normalizeText(r.nama) === norm);
					if (foundLocal) assignedLocalMapelId = foundLocal.id;
				}
			}
			// Second priority: for multi-mapel users, check join table for any agama assignment
			else if (user.id) {
				const userAssignedMapels = await db.query.tableAuthUserMataPelajaran.findMany({
					columns: { mataPelajaranId: true },
					where: eq(tableAuthUserMataPelajaran.authUserId, user.id)
				});

				if (userAssignedMapels.length > 0) {
					const assignedRecords = await db.query.tableMataPelajaran.findMany({
						columns: { id: true, nama: true },
						where: inArray(
							tableMataPelajaran.id,
							userAssignedMapels.map((m) => m.mataPelajaranId)
						)
					});

					// Count how many agama variants this user has assigned
					const agamaVariantsCount = assignedRecords.filter((r) =>
						targetNames.includes(r.nama)
					).length;
					userHasMultiAgama = agamaVariantsCount > 1;

					// Find first agama variant in user's assignments
					for (const record of assignedRecords) {
						if (targetNames.includes(record.nama)) {
							assignedGlobalName = record.nama;
							const norm = normalizeText(record.nama);
							const foundLocal = (kelasAgamaMapel ?? []).find(
								(r) => normalizeText(r.nama) === norm
							);
							if (foundLocal) {
								assignedLocalMapelId = foundLocal.id;
								assignedGlobalId = record.id;
							}
							break;
						}
					}
				}
			}
		}
	} catch {
		// non-fatal
	}

	// Server-side enforcement: if the logged-in user is a 'user' assigned to a
	// SINGLE agama variant that exists in this kelas, do not allow them to
	// view a different agama variant — redirect to their assigned local mapel.
	// For multi-mapel users with multiple agama variants, allow access to all pages
	// (client-side logic will handle locking when appropriate).
	if (assignedLocalMapelId && user && user.type === 'user' && !userHasMultiAgama) {
		const requestedId = Number(params.id);
		if (Number.isFinite(requestedId) && requestedId !== assignedLocalMapelId) {
			// redirect to the assigned local mapel's TP page
			throw redirect(303, `/intrakurikuler/${assignedLocalMapelId}/tp-rl`);
		}
	}

	// If the current mapel is the parent agama page and the logged-in user
	// is assigned to a specific agama variant that exists in this kelas,
	// return the tujuan pembelajaran for that assigned variant so the
	// page shows the correct TP even without client navigation.
	// Supports both legacy (mataPelajaranId) and multi-mapel (join table) users.
	let teknikPenilaianList = sekolahId
		? await db.query.tableTeknikPenilaian.findMany({
				where: eq(tableTeknikPenilaian.sekolahId, sekolahId),
				orderBy: [asc(tableTeknikPenilaian.urutan), asc(tableTeknikPenilaian.nama)]
			})
		: [];
	if (sekolahId && teknikPenilaianList.length === 0) {
		await seedDefaultTeknikPenilaian(sekolahId);
		teknikPenilaianList = await db.query.tableTeknikPenilaian.findMany({
			where: eq(tableTeknikPenilaian.sekolahId, sekolahId),
			orderBy: [asc(tableTeknikPenilaian.urutan), asc(tableTeknikPenilaian.nama)]
		});
	}

	let agamaSelection = agamaOptions.find((item) => item.isActive)?.id?.toString() ?? '';
	if (
		isPksMapel &&
		agamaOptions.length > 0 &&
		user &&
		user.type === 'user' &&
		assignedLocalMapelId &&
		normalizeText(mapel.nama) === normalizeText(pksMapelOptions[0].name)
	) {
		const assignedLocal = agamaOptions.find((opt) => opt.id === assignedLocalMapelId);
		if (assignedLocal) {
			// load tujuan for the assigned variant instead of the parent mapel
			agamaSelection = String(assignedLocal.id);
			tujuanPembelajaran = await db.query.tableTujuanPembelajaran.findMany({
				where: and(
					eq(tableTujuanPembelajaran.mataPelajaranId, assignedLocal.id),
					eq(tableTujuanPembelajaran.jenisAsesmen, 'formatif')
				),
				with: {
					teknikPenilaian: {
						columns: { id: true, nama: true, singkatan: true }
					}
				},
				orderBy: asc(tableTujuanPembelajaran.createdAt)
			});
			// mark active
			agamaOptions = agamaOptions.map((opt) => ({
				...opt,
				isActive: opt.id === assignedLocal.id
			}));
			const variantKelasDiampuLain = await getKelasDiampuLainForMapel(
				assignedLocal.id,
				user,
				sekolahId
			);
			return {
				tujuanPembelajaran,
				teknikPenilaianList,
				agamaOptions,
				agamaSelection,
				assignedLocalMapelId,
				// server-enforced disabled flag: only disable for single-assignment (legacy) users
				// For multi-mapel users, client-side logic handles locking based on parent page check
				agamaSelectDisabled: Boolean(
					user?.type === 'user' &&
					user?.mataPelajaranId && // Only if user has legacy single mataPelajaranId
					assignedGlobalId &&
					((): boolean => {
						const name = assignedGlobalName as (typeof pksMapelNames)[number] | undefined;
						return Boolean(name && pksMapelNames.includes(name));
					})()
				),
				lockedAgamaSelectionId: assignedLocalMapelId ?? assignedGlobalId,
				kelasDiampuLain: variantKelasDiampuLain,
				meta: { title: `Tujuan Pembelajaran - ${assignedLocal.name}` }
			};
		}
	}

	// default behaviour: load tujuan for the requested mapel id
	tujuanPembelajaran = await db.query.tableTujuanPembelajaran.findMany({
		where: and(
			eq(tableTujuanPembelajaran.mataPelajaranId, +params.id),
			eq(tableTujuanPembelajaran.jenisAsesmen, 'formatif')
		),
		with: {
			teknikPenilaian: {
				columns: { id: true, nama: true, singkatan: true }
			}
		},
		orderBy: asc(tableTujuanPembelajaran.createdAt)
	});

	const agamaSelectDisabledValue = Boolean(
		isPksMapel &&
		user?.type === 'user' &&
		user?.mataPelajaranId && // Only if user has legacy single mataPelajaranId
		assignedGlobalId &&
		((): boolean => {
			const name = assignedGlobalName as (typeof pksMapelNames)[number] | undefined;
			return Boolean(name && pksMapelNames.includes(name));
		})()
	);

	return {
		tujuanPembelajaran,
		teknikPenilaianList,
		agamaOptions,
		agamaSelection,
		assignedLocalMapelId,
		// server-enforced disabled flag: only disable for single-assignment (legacy) users
		// For multi-mapel users, client-side logic handles locking based on parent page check
		agamaSelectDisabled: agamaSelectDisabledValue,
		lockedAgamaSelectionId: assignedLocalMapelId ?? assignedGlobalId,
		userHasMultiAgama,
		kelasDiampuLain,
		meta: { title: `Tujuan Pembelajaran - ${mapel.nama}` }
	};
}

export const actions = {
	async sync_all({ params, request, locals }) {
		const userType = (locals.user as { type?: string } | null)?.type;
		if (
			userType !== 'admin' &&
			userType !== 'kepala_sekolah' &&
			userType !== 'user' &&
			userType !== 'wali_kelas'
		) {
			authority('mata_pelajaran_intrakurikuler');
		}

		const mataPelajaranId = Number(params.id);
		if (!Number.isFinite(mataPelajaranId)) {
			return fail(400, { fail: 'Mata pelajaran tidak valid.' });
		}
		const accessDenied = await assertMapelActionAccess(mataPelajaranId, locals);
		if (accessDenied) return accessDenied;

		const formData = await request.formData();
		const customSourceRaw = Number(formData.get('sourceMapelId') ?? '');
		const sourceMapelId =
			Number.isInteger(customSourceRaw) && customSourceRaw > 0 ? customSourceRaw : mataPelajaranId;

		if (sourceMapelId !== mataPelajaranId) {
			const sourceDenied = await assertMapelActionAccess(sourceMapelId, locals);
			if (sourceDenied) return sourceDenied;
		}

		const rawTargetIds = formData.getAll('targetMapelIds');
		const requestedIds = [
			...new Set(
				rawTargetIds
					.map((v) => Number(v))
					.filter((n) => Number.isFinite(n) && n > 0 && n !== sourceMapelId)
			)
		];

		if (requestedIds.length === 0) {
			return fail(400, { fail: 'Pilih minimal satu kelas tujuan untuk disinkronkan.' });
		}

		const allowedTargets = await getKelasDiampuLainForMapel(
			sourceMapelId,
			locals.user,
			locals.sekolah?.id
		);
		const allowedTargetSet = new Set(allowedTargets.map((k) => k.mapelId));
		allowedTargetSet.add(mataPelajaranId);

		const targetMapelIds: number[] = [];
		for (const targetId of requestedIds) {
			if (allowedTargetSet.has(targetId)) {
				targetMapelIds.push(targetId);
				continue;
			}
			const denied = await assertMapelActionAccess(targetId, locals);
			if (denied) return denied;
			targetMapelIds.push(targetId);
		}

		const mode = formData.get('mode') === 'merge' ? 'merge' : 'replace';

		try {
			const result = await syncTujuanPembelajaran({
				sourceMapelId,
				targetMapelIds,
				mode
			});

			if (!result.success) {
				return fail(400, { fail: result.message });
			}

			if (locals.sekolah && targetMapelIds.length > 0) {
				await recalcMapelSumatifScores(targetMapelIds, locals.sekolah);
			}

			return { message: result.message };
		} catch (err) {
			console.error('[tp-rl] sync_all gagal:', err);
			return fail(500, {
				fail: 'Gagal menyinkronkan Tujuan Pembelajaran ke kelas tujuan. Silakan coba lagi.'
			});
		}
	},

	async save({ params, request, locals }) {
		// Allow admin, kepala_sekolah, user, wali_kelas; others need permission
		const userType = (locals.user as { type?: string } | null)?.type;
		if (
			userType !== 'admin' &&
			userType !== 'kepala_sekolah' &&
			userType !== 'user' &&
			userType !== 'wali_kelas'
		) {
			authority('mata_pelajaran_intrakurikuler');
		}

		const formData = await request.formData();
		type SubmittedTp = {
			id?: string | number;
			deskripsi?: string;
			teknikPenilaianId?: string | number | null;
			deskripsiDiRapor?: string;
		};
		const payload = unflattenFormData<{
			mode?: string;
			lingkupMateri?: string;
			entries?: SubmittedTp[] | Record<string, SubmittedTp>;
		}>(formData);

		const mode = payload.mode === 'edit' ? 'edit' : 'create';
		const mataPelajaranId = Number(params.id);
		if (!Number.isFinite(mataPelajaranId)) {
			return fail(400, { fail: 'Mata pelajaran tidak valid.' });
		}
		const accessDenied = await assertMapelActionAccess(mataPelajaranId, locals);
		if (accessDenied) return accessDenied;

		const lingkupMateri = (payload.lingkupMateri ?? '').trim();
		if (!lingkupMateri) {
			return fail(400, { fail: 'Lingkup materi wajib diisi.' });
		}

		const rawEntries: SubmittedTp[] = Object.values(payload.entries ?? {});
		if (
			rawEntries.some((e) => e.deskripsiDiRapor != null && !['0', '1'].includes(e.deskripsiDiRapor))
		) {
			return fail(400, { fail: 'Pilihan deskripsi rapor tidak valid.' });
		}

		const entries = rawEntries
			.map((entry) => {
				const idRaw = typeof entry.id === 'string' ? entry.id.trim() : entry.id;
				const id =
					typeof idRaw === 'number'
						? idRaw
						: typeof idRaw === 'string' && idRaw !== ''
							? Number(idRaw)
							: undefined;
				const teknikRaw =
					typeof entry.teknikPenilaianId === 'string'
						? entry.teknikPenilaianId.trim()
						: entry.teknikPenilaianId;
				const teknikPenilaianId =
					typeof teknikRaw === 'number'
						? teknikRaw
						: typeof teknikRaw === 'string' && teknikRaw !== ''
							? Number(teknikRaw)
							: null;
				return {
					id: Number.isFinite(id) ? (id as number) : undefined,
					deskripsi: typeof entry.deskripsi === 'string' ? entry.deskripsi.trim() : '',
					deskripsiDiRapor:
						entry.deskripsiDiRapor == null ? undefined : entry.deskripsiDiRapor === '1',
					teknikPenilaianId: Number.isFinite(teknikPenilaianId)
						? (teknikPenilaianId as number)
						: null
				};
			})
			.filter((entry) => entry.deskripsi !== '' || entry.id !== undefined);

		const toInsert = entries.filter((entry) => !entry.id && entry.deskripsi.length > 0);
		const toUpdate = entries.filter((entry) => entry.id && entry.deskripsi.length > 0);
		const toDeleteIds = entries
			.filter((entry) => entry.id && entry.deskripsi.length === 0)
			.map((entry) => entry.id as number);
		const targetIds = [
			...new Set([...toUpdate.map((entry) => entry.id as number), ...toDeleteIds])
		];
		if (targetIds.length > 0) {
			const ownedTargets = await db.query.tableTujuanPembelajaran.findMany({
				columns: { id: true },
				where: and(
					inArray(tableTujuanPembelajaran.id, targetIds),
					eq(tableTujuanPembelajaran.jenisAsesmen, 'formatif'),
					eq(tableTujuanPembelajaran.mataPelajaranId, mataPelajaranId)
				)
			});
			if (ownedTargets.length !== targetIds.length) {
				return fail(404, {
					fail: 'Data tujuan pembelajaran tidak ditemukan pada mata pelajaran ini.'
				});
			}
		}

		const hasDeskripsi = entries.some((entry) => entry.deskripsi.length > 0);

		const terapkanSemuaKelas =
			formData.get('terapkanSemuaKelas') === '1' ||
			(payload as unknown as { terapkanSemuaKelas?: string })?.terapkanSemuaKelas === '1';

		const newRows = toInsert.map((entry) => ({
			lingkupMateri,
			deskripsi: entry.deskripsi,
			deskripsiDiRapor: entry.deskripsiDiRapor,
			teknikPenilaianId: entry.teknikPenilaianId ?? null,
			mataPelajaranId
		}));
		if (mode === 'create') {
			if (!hasDeskripsi || toInsert.length === 0) {
				return fail(400, { fail: 'Minimal satu tujuan pembelajaran harus diisi.' });
			}

			await insertInChunks(newRows, 5, (part) => db.insert(tableTujuanPembelajaran).values(part));

			let syncInfo = '';
			const requestedTargetIds = parseRequestedTargetMapelIds(formData);
			if (terapkanSemuaKelas) {
				const syncRes = await syncToOtherClasses(
					mataPelajaranId,
					locals,
					'merge',
					requestedTargetIds
				);
				if (syncRes.warning) syncInfo = ` (${syncRes.warning})`;
				else if (syncRes.syncedCount > 0)
					syncInfo = ` dan disinkronkan ke ${syncRes.syncedCount} kelas lain`;
			}

			return { message: `Tujuan pembelajaran berhasil ditambahkan${syncInfo}.` };
		}

		if (!hasDeskripsi && toDeleteIds.length === 0) {
			return fail(400, { fail: 'Minimal satu tujuan pembelajaran harus diisi.' });
		}

		const requestedTargetIds = parseRequestedTargetMapelIds(formData);

		if (toUpdate.length === 0 && toInsert.length === 0 && toDeleteIds.length === 0) {
			if (terapkanSemuaKelas) {
				const syncRes = await syncToOtherClasses(
					mataPelajaranId,
					locals,
					'replace',
					requestedTargetIds
				);
				if (syncRes.syncedCount > 0) {
					return {
						message: `Tujuan pembelajaran disinkronkan ke ${syncRes.syncedCount} kelas lain.`
					};
				}
			}
			return { message: `Tidak ada perubahan pada tujuan pembelajaran` };
		}

		await db.transaction(async (tx) => {
			for (const entry of toUpdate) {
				if (!entry.id) continue;
				await tx
					.update(tableTujuanPembelajaran)
					.set({
						lingkupMateri,
						deskripsi: entry.deskripsi,
						deskripsiDiRapor: entry.deskripsiDiRapor,
						teknikPenilaianId: entry.teknikPenilaianId ?? null,
						mataPelajaranId
					})
					.where(
						and(
							eq(tableTujuanPembelajaran.id, entry.id),
							eq(tableTujuanPembelajaran.mataPelajaranId, mataPelajaranId)
						)
					);
			}

			if (newRows.length > 0) {
				await insertInChunks(newRows, 5, (part) => tx.insert(tableTujuanPembelajaran).values(part));
			}

			if (toDeleteIds.length > 0) {
				await runInChunks(toDeleteIds, (part) =>
					tx
						.delete(tableTujuanPembelajaran)
						.where(
							and(
								inArray(tableTujuanPembelajaran.id, part),
								eq(tableTujuanPembelajaran.mataPelajaranId, mataPelajaranId)
							)
						)
				);
			}
		});

		if ((toUpdate.length > 0 || toDeleteIds.length > 0) && locals.sekolah) {
			await recalcMapelSumatifScores([mataPelajaranId], locals.sekolah);
		}

		let syncInfo = '';
		if (terapkanSemuaKelas) {
			const syncRes = await syncToOtherClasses(
				mataPelajaranId,
				locals,
				'replace',
				requestedTargetIds
			);
			if (syncRes.warning) syncInfo = ` (${syncRes.warning})`;
			else if (syncRes.syncedCount > 0)
				syncInfo = ` dan disinkronkan ke ${syncRes.syncedCount} kelas lain`;
		}

		return { message: `Tujuan pembelajaran berhasil diperbarui${syncInfo}.` };
	},

	async aigenerate({ params, request, locals }) {
		// Allow admin, kepala_sekolah, user, wali_kelas; others need permission
		const userType = (locals.user as { type?: string } | null)?.type;
		if (
			userType !== 'admin' &&
			userType !== 'kepala_sekolah' &&
			userType !== 'user' &&
			userType !== 'wali_kelas'
		) {
			authority('mata_pelajaran_intrakurikuler');
		}

		const mataPelajaranId = Number(params.id);
		if (!Number.isFinite(mataPelajaranId)) {
			return fail(400, { fail: 'Mata pelajaran tidak valid.' });
		}
		const accessDenied = await assertMapelActionAccess(mataPelajaranId, locals);
		if (accessDenied) return accessDenied;

		await ensureTeknikPenilaianSchema();

		const formData = await request.formData();
		const payload = unflattenFormData<{
			groups?: Record<
				string,
				{
					lingkupMateri?: string;
					deskripsi?: string | Record<string, string>;
					jenisAsesmen?: string | Record<string, string>;
					tpAcuan?: Record<string, string>;
					teknikPenilaianId?: string | number | Record<string, string | number>;
				}
			>;
		}>(formData);

		const toList = <T>(raw: unknown): T[] =>
			Array.isArray(raw)
				? (raw as T[])
				: raw && typeof raw === 'object'
					? Object.entries(raw as Record<string, T>)
							.sort(([a], [b]) => Number(a) - Number(b))
							.map(([, v]) => v)
					: raw != null
						? [raw as T]
						: [];

		const validTeknikRows = locals.sekolah?.id
			? await db.query.tableTeknikPenilaian.findMany({
					columns: { id: true, nama: true, singkatan: true },
					where: eq(tableTeknikPenilaian.sekolahId, locals.sekolah.id)
				})
			: [];
		const teknikById = new Map(validTeknikRows.map((row) => [row.id, row]));

		const rawGroups = payload.groups ? Object.values(payload.groups) : [];
		const groups = rawGroups
			.map((group) => {
				const lingkupMateri = (group.lingkupMateri ?? '').trim();
				const deskripsiList = toList<string>(group.deskripsi);
				const jenisList = toList<string>(group.jenisAsesmen);
				const teknikList = toList<string | number>(group.teknikPenilaianId);
				const items = deskripsiList
					.map((entry, idx) => {
						const clean = normalizeCell(entry);
						if (!clean) return null;
						const rawTeknik = Number(teknikList[idx]);
						const teknikPenilaianId =
							Number.isInteger(rawTeknik) && rawTeknik > 0 && teknikById.has(rawTeknik)
								? rawTeknik
								: null;
						const jenisAsesmen =
							jenisList[idx] === 'sumatif' ? ('sumatif' as const) : ('formatif' as const);
						const tpNumber = Number(group.tpAcuan?.[idx]);
						const separate =
							jenisAsesmen === 'sumatif' &&
							Number.isSafeInteger(tpNumber) &&
							tpNumber > 0 &&
							tpNumber <= 20;
						return {
							deskripsi: clean,
							deskripsiDiRapor: !isObservasiFormatif(jenisAsesmen, teknikById.get(rawTeknik)),
							teknikPenilaianId,
							jenisAsesmen,
							lingkupMateri: separate ? 'TP ' + tpNumber + ' · ' + lingkupMateri : lingkupMateri
						};
					})
					.filter((item) => item !== null);
				return {
					lingkupMateri,
					items
				};
			})
			.filter((group) => group.lingkupMateri.length > 0 && group.items.length > 0);

		if (groups.length === 0) {
			return fail(400, { fail: 'Tidak ada lingkup materi yang dapat disimpan.' });
		}

		const kolom = groups.flatMap((g) => g.items);
		if (!locals.user || !locals.sekolah) return fail(403, { fail: 'Pilih sekolah aktif.' });
		if (
			kolom.some((item) => item.jenisAsesmen === 'sumatif') &&
			!isAuthorizedUser(['input_nilai_asesmen_sumatif'], locals.user)
		)
			return fail(403, { fail: 'Anda tidak memiliki akses untuk menambahkan kolom Sumatif.' });
		const semesterId =
			locals.activeSemesterId ??
			(await resolveSekolahAcademicContext(locals.sekolah.id)).activeSemesterId;
		if (!semesterId) return fail(400, { fail: 'Pilih semester aktif.' });
		const ids = [mataPelajaranId];
		if (formData.get('terapkanSemuaKelas') === '1') {
			const requested = parseRequestedTargetMapelIds(formData) ?? [];
			const allowed = await getKelasDiampuLainForMapel(
				mataPelajaranId,
				locals.user,
				locals.sekolah.id
			);
			if (requested.some((id) => !allowed.some((c) => c.mapelId === id)))
				return fail(403, { fail: 'Periksa kembali pilihan kelas tujuan.' });
			ids.push(...requested.filter((id) => id !== mataPelajaranId));
		}
		const result = await simpanAsesmenAi(locals.sekolah.id, semesterId, ids, kolom);
		if (result.error) return fail(409, { fail: result.error });
		const longEntryCount = kolom.filter((k) => k.deskripsi.length > 95).length;
		const parts = [
			result.f || result.s
				? `Ditambahkan ${result.f} kolom Formatif dan ${result.s} kolom Sumatif di ${ids.length} kelas.`
				: 'Semua kolom sudah tersedia.'
		];
		if (result.skipped) parts.push(`${result.skipped} kolom yang sama dilewati.`);
		return { message: parts.join(' '), longEntryCount };
	},

	async delete({ params, request, locals }) {
		// Allow admin, kepala_sekolah, user, wali_kelas; others need permission
		const userType = (locals.user as { type?: string } | null)?.type;
		if (
			userType !== 'admin' &&
			userType !== 'kepala_sekolah' &&
			userType !== 'user' &&
			userType !== 'wali_kelas'
		) {
			authority('mata_pelajaran_intrakurikuler');
		}

		const formData = await request.formData();
		const idsRaw = formData.getAll('ids');
		const ids = idsRaw.map((value) => Number(value)).filter((value) => Number.isFinite(value));

		if (ids.length === 0) {
			return fail(400, { fail: `Data tujuan pembelajaran tidak ditemukan.` });
		}

		const targets = await db.query.tableTujuanPembelajaran.findMany({
			columns: { mataPelajaranId: true, lingkupMateri: true, deskripsi: true },
			where: inArray(tableTujuanPembelajaran.id, ids)
		});
		const affectedMapelIds = [...new Set(targets.map((t) => t.mataPelajaranId))];
		if (affectedMapelIds.length === 0) {
			return fail(404, { fail: 'Data tujuan pembelajaran tidak ditemukan.' });
		}
		for (const mapelId of affectedMapelIds) {
			const accessDenied = await assertMapelActionAccess(mapelId, locals);
			if (accessDenied) return accessDenied;
		}

		await runInChunks(ids, (part) =>
			db.delete(tableTujuanPembelajaran).where(inArray(tableTujuanPembelajaran.id, part))
		);

		let syncedOtherIds: number[] = [];
		if (formData.get('terapkanSemuaKelas') === '1') {
			const sourceMapelId = Number(params.id) || affectedMapelIds[0];
			const otherClasses = await getKelasDiampuLainForMapel(
				sourceMapelId,
				locals.user,
				locals.sekolah?.id
			);
			const requestedTargetIds = parseRequestedTargetMapelIds(formData);
			const filteredTargetIds = otherClasses
				.map((k) => k.mapelId)
				.filter((id) => requestedTargetIds == null || requestedTargetIds.includes(id));
			if (filteredTargetIds.length > 0) {
				syncedOtherIds = await deleteMatchingTpAcrossTargets({
					deletedRows: targets.map((t) => ({
						lingkupMateri: t.lingkupMateri,
						deskripsi: t.deskripsi
					})),
					targetMapelIds: filteredTargetIds
				});
			}
		}

		const recalcIds = [...new Set([...affectedMapelIds, ...syncedOtherIds])];
		if (recalcIds.length > 0 && locals.sekolah) {
			await recalcMapelSumatifScores(recalcIds, locals.sekolah);
		}
		return {
			message:
				syncedOtherIds.length > 0
					? `Lingkup materi dan tujuan pembelajaran telah dihapus beserta pada ${syncedOtherIds.length} kelas lain.`
					: `Lingkup materi dan tujuan pembelajaran telah dihapus.`
		};
	},

	async savebobot({
		params,
		request,
		locals
	}: {
		params: Record<string, string>;
		request: Request;
		locals: App.Locals;
	}) {
		// Allow admin, kepala_sekolah, user, wali_kelas; others need permission
		const userType = (locals.user as { type?: string } | null)?.type;
		if (
			userType !== 'admin' &&
			userType !== 'kepala_sekolah' &&
			userType !== 'user' &&
			userType !== 'wali_kelas'
		) {
			authority('mata_pelajaran_intrakurikuler');
		}

		const mataPelajaranId = Number(params.id);
		if (!Number.isFinite(mataPelajaranId)) {
			return fail(400, { fail: 'Mata pelajaran tidak valid.' });
		}
		const accessDenied = await assertMapelActionAccess(mataPelajaranId, locals);
		if (accessDenied) return accessDenied;

		const formData = await request.formData();

		// Extract bobot values from FormData with format bobot[key]=value
		// FormData entries will be like: ["bobot[key]", "value"]
		const bobotMap: Record<string, number> = {};
		for (const [key, value] of formData.entries()) {
			if (key.startsWith('bobot[') && key.endsWith(']')) {
				const bobotKey = key.slice(6, -1); // Extract key from bobot[key]
				const numValue = Number(value);
				if (Number.isFinite(numValue)) {
					bobotMap[bobotKey] = numValue;
				}
			}
		}

		if (Object.keys(bobotMap).length === 0) {
			return fail(400, { fail: 'Tidak ada bobot untuk disimpan.' });
		} // Get all TP for this mapel to update
		const allTP = await db.query.tableTujuanPembelajaran.findMany({
			where: eq(tableTujuanPembelajaran.mataPelajaranId, mataPelajaranId)
		});

		if (allTP.length === 0) {
			return fail(400, { fail: 'Tidak ada tujuan pembelajaran yang ditemukan.' });
		}

		// Group TP by lingkupMateri to find which ones need update
		const groupMap = new Map<string, typeof allTP>();
		for (const tp of allTP) {
			const key = (tp.lingkupMateri ?? '').trim().toLowerCase();
			if (!groupMap.has(key)) {
				groupMap.set(key, []);
			}
			groupMap.get(key)!.push(tp);
		}

		// Update bobot for each lingkupMateri group
		// Key format from client: "lingkupMateri::id1-id2" (from groupKey function)
		let updateCount = 0;
		await db.transaction(async (tx) => {
			for (const [key, value] of Object.entries(bobotMap)) {
				// Extract lingkupMateri from group key (everything before ::)
				const lingkupMateri = key.split('::')[0]?.trim() ?? '';
				const tpGroup = groupMap.get(lingkupMateri.toLowerCase());
				if (!tpGroup || tpGroup.length === 0) continue;

				const bobotValue = Number(value);
				if (!Number.isFinite(bobotValue) || bobotValue < 0) continue;

				// Update all TP in this group with the same bobot
				for (const tp of tpGroup) {
					if (tp.bobot !== bobotValue) {
						await tx
							.update(tableTujuanPembelajaran)
							.set({ bobot: bobotValue })
							.where(eq(tableTujuanPembelajaran.id, tp.id));
						updateCount++;
					}
				}
			}
		});

		if (updateCount > 0 && locals.sekolah) {
			await recalcMapelSumatifScores([mataPelajaranId], locals.sekolah);
		}

		let syncInfo = '';
		if (formData.get('terapkanSemuaKelas') === '1') {
			const syncRes = await syncToOtherClasses(
				mataPelajaranId,
				locals,
				'replace',
				parseRequestedTargetMapelIds(formData)
			);
			if (syncRes.warning) syncInfo = ` (${syncRes.warning})`;
			else if (syncRes.syncedCount > 0)
				syncInfo = ` dan disinkronkan ke ${syncRes.syncedCount} kelas lain`;
		}

		return {
			message:
				updateCount > 0 || syncInfo
					? `Bobot berhasil disimpan${syncInfo}.`
					: 'Tidak ada perubahan pada bobot.'
		};
	},

	async import({ params, request, locals }) {
		// Allow admin, kepala_sekolah, user, wali_kelas; others need permission
		const userType = (locals.user as { type?: string } | null)?.type;
		if (
			userType !== 'admin' &&
			userType !== 'kepala_sekolah' &&
			userType !== 'user' &&
			userType !== 'wali_kelas'
		) {
			authority('mata_pelajaran_intrakurikuler');
		}

		const mataPelajaranId = Number(params.id);
		if (!Number.isFinite(mataPelajaranId)) {
			return fail(400, { fail: 'Mata pelajaran tidak valid.' });
		}
		const accessDenied = await assertMapelActionAccess(mataPelajaranId, locals);
		if (accessDenied) return accessDenied;

		const formData = await request.formData();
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
			const buffer = await file.arrayBuffer();
			rawRows = await readBufferToAoA(buffer as ArrayBuffer);
		} catch {
			return fail(400, { fail: 'Gagal membaca file Excel. Pastikan format sesuai.' });
		}

		if (!Array.isArray(rawRows) || rawRows.length === 0) {
			return fail(400, { fail: 'File Excel tidak berisi data.' });
		}

		let headerIndex = -1;
		let colLingkup = 0;
		let colTujuan = 1;
		for (let index = 0; index < rawRows.length; index += 1) {
			const row = rawRows[index];
			if (!Array.isArray(row)) continue;
			const foundLingkup = row.findIndex((cell) =>
				normalizeCell(cell ?? '')
					.toLowerCase()
					.includes('lingkup')
			);
			const foundTujuan = row.findIndex((cell) =>
				normalizeCell(cell ?? '')
					.toLowerCase()
					.includes('tujuan')
			);
			if (foundLingkup !== -1 && foundTujuan !== -1 && foundLingkup !== foundTujuan) {
				headerIndex = index;
				colLingkup = foundLingkup;
				colTujuan = foundTujuan;
				break;
			}
		}

		if (headerIndex === -1) {
			return fail(400, {
				fail: 'Template tidak valid. Pastikan terdapat kolom "Lingkup Materi" dan "Tujuan Pembelajaran".'
			});
		}

		const dataRows = rawRows.slice(headerIndex + 1);
		let currentLingkup = '';
		const groupOrder: Array<{ lingkupMateri: string; deskripsi: string[] }> = [];
		const groupMap = new Map<string, { lingkupMateri: string; deskripsi: string[] }>();

		for (const row of dataRows) {
			if (!row) continue;
			const lingkupValue = normalizeCell(row[colLingkup] ?? '');
			const tujuanValue = normalizeCell(row[colTujuan] ?? '');

			if (lingkupValue) {
				currentLingkup = lingkupValue;
			}

			if (!currentLingkup) {
				continue;
			}

			if (!tujuanValue) {
				continue;
			}

			const key = currentLingkup.toLowerCase();
			let group = groupMap.get(key);
			if (!group) {
				group = { lingkupMateri: currentLingkup, deskripsi: [] };
				groupMap.set(key, group);
				groupOrder.push(group);
			}

			if (!group.deskripsi.some((entry) => entry.toLowerCase() === tujuanValue.toLowerCase())) {
				group.deskripsi.push(tujuanValue);
			}
		}

		const cleanedGroups = groupOrder
			.map((group) => ({
				lingkupMateri: group.lingkupMateri,
				deskripsi: group.deskripsi.filter((entry) => entry.length > 0)
			}))
			.filter((group) => group.deskripsi.length > 0);

		if (cleanedGroups.length === 0) {
			return fail(400, { fail: 'Tidak ada tujuan pembelajaran yang ditemukan dalam file.' });
		}

		const existingEntries = await db.query.tableTujuanPembelajaran.findMany({
			columns: { lingkupMateri: true, deskripsi: true },
			where: eq(tableTujuanPembelajaran.mataPelajaranId, mataPelajaranId)
		});

		const existingKeys = new Set(
			existingEntries.map(
				(entry) =>
					`${normalizeCell(entry.lingkupMateri).toLowerCase()}::${normalizeCell(entry.deskripsi).toLowerCase()}`
			)
		);

		const toInsert: Array<{ lingkupMateri: string; deskripsi: string; mataPelajaranId: number }> =
			[];
		let duplicateCount = 0;
		let longEntryCount = 0;

		for (const group of cleanedGroups) {
			const normalizedLingkup = normalizeCell(group.lingkupMateri);
			for (const deskripsi of group.deskripsi) {
				const normalizedDeskripsi = normalizeCell(deskripsi);
				const key = `${normalizedLingkup.toLowerCase()}::${normalizedDeskripsi.toLowerCase()}`;
				if (existingKeys.has(key)) {
					duplicateCount += 1;
					continue;
				}
				existingKeys.add(key);
				if (normalizedDeskripsi.length > 95) {
					longEntryCount += 1;
				}
				toInsert.push({
					lingkupMateri: normalizedLingkup,
					deskripsi: normalizedDeskripsi,
					mataPelajaranId
				});
			}
		}

		if (toInsert.length === 0) {
			return {
				message:
					duplicateCount > 0
						? 'Semua tujuan pembelajaran pada file sudah tersedia.'
						: 'Tidak ada tujuan pembelajaran baru yang ditemukan.'
			};
		}

		await insertInChunks(toInsert, 3, (part) => db.insert(tableTujuanPembelajaran).values(part));
		if (locals.sekolah) {
			await recalcMapelSumatifScores([mataPelajaranId], locals.sekolah);
		}

		const parts = [`Berhasil mengimpor ${toInsert.length} tujuan pembelajaran.`];
		if (formData.get('terapkanSemuaKelas') === '1') {
			const syncRes = await syncToOtherClasses(
				mataPelajaranId,
				locals,
				'merge',
				parseRequestedTargetMapelIds(formData)
			);
			if (syncRes.warning) parts.push(syncRes.warning);
			else if (syncRes.syncedCount > 0)
				parts.push(`Disinkronkan ke ${syncRes.syncedCount} kelas lain.`);
		}
		if (duplicateCount > 0) {
			parts.push(`${duplicateCount} data diabaikan karena sudah ada.`);
		}

		return { message: parts.join(' '), longEntryCount };
	}
};
