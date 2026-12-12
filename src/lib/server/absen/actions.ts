import db from '$lib/server/db';
import { resolveSekolahAcademicContext } from '$lib/server/db/academic';
import {
	tableMurid,
	tableKelas,
	tableKetidakhadiranHarian,
	tableKetidakhadiranRapor,
	tableAbsensi,
	tableAuthUserMataPelajaran,
	tableMataPelajaran,
	tablePresensiSettings
} from '$lib/server/db/schema';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import { fail } from '@sveltejs/kit';
import { agamaMapelNames } from '$lib/statics';
import { insertInChunks, queryInChunks, runInChunks } from '$lib/server/db/chunk';
import {
	canUserManageManualAbsen,
	resolveKelasAttendanceContext,
	upsertManualKetidakhadiranBatch
} from './rapor-ketidakhadiran';
import {
	canUserEditAbsen,
	isTableMissingError,
	isValidDate,
	todayDateString,
	TABLE_MISSING_MESSAGE
} from './utils';

import {
	simWriteKetidakhadiran,
	simWriteAbsensi,
	simDeleteAbsensi,
	simGetKetidakhadiran,
	simClear
} from '$lib/server/simulasi-cache';

export async function handleUpdate({
	request,
	locals,
	url
}: {
	request: Request;
	locals: App.Locals;
	url: URL;
}) {
	const sekolahId = locals.sekolah?.id ?? null;
	if (!sekolahId) {
		return fail(401, { fail: 'Sekolah tidak ditemukan' });
	}

	const formData = await request.formData();
	const tanggalRaw = formData.get('tanggal')?.toString() ?? '';
	const tanggal = isValidDate(tanggalRaw) ? tanggalRaw : todayDateString();
	const muridIdRaw = formData.get('muridId');

	if (!muridIdRaw) {
		return fail(400, { fail: 'Murid tidak ditemukan' });
	}

	const muridId = Number(muridIdRaw);
	if (!Number.isInteger(muridId) || muridId <= 0) {
		return fail(400, { fail: 'ID murid tidak valid' });
	}

	const keteranganRaw = formData.get('keterangan')?.toString().trim() ?? '';
	const keterangan = ['sakit', 'izin', 'alfa'].includes(keteranganRaw) ? keteranganRaw : null;
	const keteranganPulangRaw = formData.get('keteranganPulang')?.toString().trim() ?? '';
	const keteranganPulang = ['sakit', 'izin', 'alfa'].includes(keteranganPulangRaw)
		? keteranganPulangRaw
		: keteranganPulangRaw === ''
			? ''
			: null;

	const mataPelajaranIdRaw = formData.get('mataPelajaranId')?.toString();
	const mataPelajaranId = mataPelajaranIdRaw ? Number(mataPelajaranIdRaw) : null;

	const kelasIdRaw = formData.get('kelasId')?.toString();
	const kelasId = kelasIdRaw ? Number(kelasIdRaw) : null;
	if (kelasId == null || !Number.isInteger(kelasId) || kelasId <= 0) {
		return fail(400, { fail: 'Kelas tidak ditemukan' });
	}

	if (!locals.user) {
		return fail(403, { fail: 'Anda tidak memiliki izin untuk mengubah data kehadiran' });
	}

	const simHari = url.searchParams.get('simHari');
	const simJam = url.searchParams.get('simJam');

	const academicContext = await resolveSekolahAcademicContext(sekolahId);
	const activeSemesterId = academicContext.activeSemesterId;

	const muridRecord = await db.query.tableMurid.findFirst({
		columns: { id: true, kelasId: true, semesterId: true },
		where: and(eq(tableMurid.id, muridId), eq(tableMurid.sekolahId, sekolahId))
	});

	if (!muridRecord) {
		return fail(404, { fail: 'Murid tidak ditemukan atau bukan bagian dari sekolah ini' });
	}
	if (activeSemesterId && muridRecord.semesterId !== activeSemesterId) {
		return fail(403, { fail: 'Murid tidak berada pada semester aktif' });
	}
	if (muridRecord.kelasId !== kelasId) {
		return fail(400, { fail: 'Murid bukan anggota kelas yang dipilih' });
	}
	if (mataPelajaranId != null) {
		if (!Number.isInteger(mataPelajaranId) || mataPelajaranId <= 0) {
			return fail(400, { fail: 'Mata pelajaran tidak valid' });
		}
		const mapelRecord = await db.query.tableMataPelajaran.findFirst({
			columns: { id: true, kelasId: true },
			where: and(
				eq(tableMataPelajaran.id, mataPelajaranId),
				eq(tableMataPelajaran.kelasId, kelasId)
			)
		});
		if (!mapelRecord) {
			return fail(400, { fail: 'Mata pelajaran tidak ditemukan untuk kelas ini' });
		}
	}
	if (!(await canUserEditAbsen(locals.user, sekolahId, muridRecord.kelasId))) {
		return fail(403, { fail: 'Anda tidak memiliki izin untuk mengubah data kehadiran' });
	}

	if (simHari) {
		if (!kelasId) {
			return fail(400, { fail: 'Kelas tidak ditemukan' });
		}
		simWriteKetidakhadiran(
			locals.user.id,
			sekolahId,
			kelasId,
			tanggal,
			muridId,
			keterangan,
			mataPelajaranId,
			simHari,
			simJam,
			keteranganPulang
		);
		return { message: 'Ketidakhadiran berhasil diperbarui (simulasi)' };
	}

	try {
		await db.transaction(async (tx) => {
			// SQLite treats NULLs as distinct in UNIQUE indexes, so onConflictDoUpdate
			// never fires when mataPelajaranId is NULL — always inserts a new row instead
			// of updating. Delete first to guarantee a single row per (murid, tanggal, NULL).
			if (mataPelajaranId == null) {
				await tx
					.delete(tableKetidakhadiranHarian)
					.where(
						and(
							eq(tableKetidakhadiranHarian.muridId, muridId),
							eq(tableKetidakhadiranHarian.tanggal, tanggal),
							sql`${tableKetidakhadiranHarian.mataPelajaranId} IS NULL`
						)
					);
			}
			await tx
				.insert(tableKetidakhadiranHarian)
				.values({ muridId, tanggal, keterangan, keteranganPulang, mataPelajaranId })
				.onConflictDoUpdate({
					target: [
						tableKetidakhadiranHarian.muridId,
						tableKetidakhadiranHarian.tanggal,
						tableKetidakhadiranHarian.mataPelajaranId
					],
					set: {
						keterangan,
						keteranganPulang,
						mataPelajaranId,
						updatedAt: new Date().toISOString()
					}
				});
		});
	} catch (error) {
		if (isTableMissingError(error)) {
			return fail(500, { fail: TABLE_MISSING_MESSAGE });
		}
		throw error;
	}

	return { message: 'Ketidakhadiran berhasil diperbarui' };
}

/**
 * Simpan massal dari multi-select grid Harian: satu status MASUK dan/atau
 * PULANG diterapkan ke banyak murid sekaligus. Efek tulis sama dengan
 * `handleUpdate` per baris (upsert `ketidakhadiran_harian`), termasuk mode
 * simulasi.
 */
export async function handleSimpanMassal({
	request,
	locals,
	url
}: {
	request: Request;
	locals: App.Locals;
	url: URL;
}) {
	const sekolahId = locals.sekolah?.id ?? null;
	if (!sekolahId) {
		return fail(401, { fail: 'Sekolah tidak ditemukan' });
	}
	if (!locals.user) {
		return fail(403, { fail: 'Anda tidak memiliki izin untuk mengubah data kehadiran' });
	}

	const formData = await request.formData();

	const tanggalRaw = formData.get('tanggal')?.toString() ?? '';
	if (!isValidDate(tanggalRaw)) {
		return fail(400, { fail: 'Tanggal presensi tidak valid' });
	}
	const tanggal = tanggalRaw;

	const kelasId = Number(formData.get('kelasId')?.toString() ?? '');
	if (!Number.isInteger(kelasId) || kelasId <= 0) {
		return fail(400, { fail: 'Kelas tidak ditemukan' });
	}

	const mataPelajaranIdRaw = formData.get('mataPelajaranId')?.toString() ?? '';
	const mataPelajaranId = mataPelajaranIdRaw ? Number(mataPelajaranIdRaw) : null;
	if (mataPelajaranId != null && !Number.isInteger(mataPelajaranId)) {
		return fail(400, { fail: 'Mata pelajaran tidak valid' });
	}

	const normalisasiKeterangan = (raw: string): string | null =>
		['sakit', 'izin', 'alfa'].includes(raw) ? raw : null;
	const masukRaw = formData.get('masuk')?.toString().trim() ?? '';
	const pulangRaw = formData.get('pulang')?.toString().trim() ?? '';
	const keterangan = normalisasiKeterangan(masukRaw);
	// `''` = hadir (konvensi yang sama dengan simpan per baris).
	const keteranganPulang = pulangRaw === '' ? '' : normalisasiKeterangan(pulangRaw);

	let muridIds: number[] = [];
	try {
		const parsed: unknown = JSON.parse(formData.get('muridIds')?.toString() ?? '[]');
		if (Array.isArray(parsed)) {
			muridIds = [
				...new Set(
					parsed
						.map((value) => Number(value))
						.filter((value) => Number.isInteger(value) && value > 0)
				)
			];
		}
	} catch {
		return fail(400, { fail: 'Daftar murid tidak valid' });
	}
	if (!muridIds.length) {
		return fail(400, { fail: 'Pilih minimal satu murid' });
	}

	if (!(await canUserEditAbsen(locals.user, sekolahId, kelasId))) {
		return fail(403, { fail: 'Anda tidak memiliki izin untuk mengubah data kehadiran' });
	}

	const academicContext = await resolveSekolahAcademicContext(sekolahId);
	const activeSemesterId = academicContext.activeSemesterId;

	const kelasRecord = await db.query.tableKelas.findFirst({
		columns: { id: true, semesterId: true },
		where: and(eq(tableKelas.id, kelasId), eq(tableKelas.sekolahId, sekolahId))
	});
	if (!kelasRecord) {
		return fail(404, { fail: 'Kelas tidak ditemukan di sekolah ini' });
	}
	if (activeSemesterId && kelasRecord.semesterId !== activeSemesterId) {
		return fail(403, { fail: 'Kelas tidak berada pada semester aktif' });
	}

	const muridRecords = await db.query.tableMurid.findMany({
		columns: { id: true },
		where: and(
			inArray(tableMurid.id, muridIds),
			eq(tableMurid.sekolahId, sekolahId),
			eq(tableMurid.kelasId, kelasId)
		)
	});
	if (muridRecords.length !== muridIds.length) {
		return fail(400, { fail: 'Sebagian murid bukan anggota kelas ini' });
	}

	if (mataPelajaranId != null) {
		const mapelRecord = await db.query.tableMataPelajaran.findFirst({
			columns: { id: true, kelasId: true },
			where: eq(tableMataPelajaran.id, mataPelajaranId)
		});
		if (!mapelRecord || mapelRecord.kelasId !== kelasId) {
			return fail(400, { fail: 'Mata pelajaran tidak ditemukan untuk kelas ini' });
		}
	}

	const simHari = url.searchParams.get('simHari');
	const simJam = url.searchParams.get('simJam');
	if (simHari) {
		for (const muridId of muridIds) {
			simWriteKetidakhadiran(
				locals.user.id,
				sekolahId,
				kelasId,
				tanggal,
				muridId,
				keterangan,
				mataPelajaranId,
				simHari,
				simJam,
				keteranganPulang
			);
		}
		return { message: `Presensi ${muridIds.length} murid disimpan (simulasi)` };
	}

	try {
		await db.transaction(async (tx) => {
			// SQLite menganggap NULL berbeda pada UNIQUE index, jadi hapus dulu
			// baris tanpa mata pelajaran agar tetap satu baris per murid/tanggal.
			if (mataPelajaranId == null) {
				await tx
					.delete(tableKetidakhadiranHarian)
					.where(
						and(
							inArray(tableKetidakhadiranHarian.muridId, muridIds),
							eq(tableKetidakhadiranHarian.tanggal, tanggal),
							sql`${tableKetidakhadiranHarian.mataPelajaranId} IS NULL`
						)
					);
			}
			// Semua murid menerima nilai yang sama, jadi satu INSERT multi-baris
			// menggantikan N insert terpisah (36 murid = 36 perjalanan ke D1).
			const nowIso = new Date().toISOString();
			await insertInChunks(muridIds, 7, (part) =>
				tx
					.insert(tableKetidakhadiranHarian)
					.values(
						part.map((muridId) => ({
							muridId,
							tanggal,
							keterangan,
							keteranganPulang,
							mataPelajaranId,
							updatedAt: nowIso
						}))
					)
					.onConflictDoUpdate({
						target: [
							tableKetidakhadiranHarian.muridId,
							tableKetidakhadiranHarian.tanggal,
							tableKetidakhadiranHarian.mataPelajaranId
						],
						set: {
							keterangan,
							keteranganPulang,
							mataPelajaranId,
							updatedAt: nowIso
						}
					})
			);
		});
	} catch (error) {
		if (isTableMissingError(error)) {
			return fail(500, { fail: TABLE_MISSING_MESSAGE });
		}
		throw error;
	}

	return { message: `Presensi ${muridIds.length} murid berhasil disimpan` };
}

export async function handleIsiSekaligus({
	request,
	locals
}: {
	request: Request;
	locals: App.Locals;
}) {
	const sekolahId = locals.sekolah?.id ?? null;
	if (!sekolahId) {
		return fail(401, { fail: 'Sekolah tidak ditemukan' });
	}

	if (!locals.user) {
		return fail(403, { fail: 'Anda tidak memiliki izin untuk mengubah data kehadiran' });
	}

	const formData = await request.formData();
	const tanggalRaw = formData.get('tanggal')?.toString() ?? '';
	const tanggal = isValidDate(tanggalRaw) ? tanggalRaw : todayDateString();
	const mode = formData.get('mode')?.toString();

	if (!mode || !['hadir_semua', 'selected'].includes(mode)) {
		return fail(400, { fail: 'Mode tidak valid' });
	}

	const kelasIdRaw = formData.get('kelasId')?.toString();
	const kelasId = kelasIdRaw ? Number(kelasIdRaw) : null;

	const hasEditPermission = await canUserEditAbsen(locals.user, sekolahId, kelasId);
	if (!kelasId || !Number.isInteger(kelasId)) {
		return fail(400, { fail: 'Kelas tidak ditemukan' });
	}

	const mataPelajaranIdRaw = formData.get('mataPelajaranId')?.toString();
	const mataPelajaranId = mataPelajaranIdRaw ? Number(mataPelajaranIdRaw) : null;
	const sessionType = formData.get('sessionType')?.toString() ?? null;
	const simHari = formData.get('simHari')?.toString() ?? null;
	const simJam = formData.get('simJam')?.toString() ?? null;
	const presensiType = formData.get('presensiType')?.toString() ?? 'masuk';
	if (presensiType === 'pulang') {
		return fail(400, { fail: 'Presensi pulang tidak lagi digunakan' });
	}

	const academicContext = await resolveSekolahAcademicContext(sekolahId);
	const activeSemesterId = academicContext.activeSemesterId;

	const kelasRecord = await db.query.tableKelas.findFirst({
		columns: { id: true, semesterId: true, tahunAjaranId: true },
		where: and(eq(tableKelas.id, kelasId), eq(tableKelas.sekolahId, sekolahId))
	});
	if (!kelasRecord) {
		return fail(404, { fail: 'Kelas tidak ditemukan di sekolah ini' });
	}
	if (activeSemesterId && kelasRecord.semesterId !== activeSemesterId) {
		return fail(403, { fail: 'Kelas tidak berada pada semester aktif' });
	}

	const targetTahunAjaranId = kelasRecord.tahunAjaranId ?? academicContext.activeTahunAjaranId;
	const allSettings = await db.query.tablePresensiSettings.findFirst({
		columns: { jenisPresensi: true, jamMasuk: true, tipePresensi: true },
		where: targetTahunAjaranId
			? and(
					eq(tablePresensiSettings.sekolahId, sekolahId),
					eq(tablePresensiSettings.tahunAjaranId, targetTahunAjaranId)
				)
			: eq(tablePresensiSettings.sekolahId, sekolahId),
		orderBy: [desc(tablePresensiSettings.id)]
	});
	const tipePresensi = allSettings?.tipePresensi ?? 'awal_mapel';

	// Guru mapel only: validate schedule match + own subject
	let canEditAsAssignedSubjectTeacher = false;
	if (locals.user?.type === 'user') {
		const settings = allSettings;
		if (settings?.jenisPresensi === 'tiap_mapel') {
			// No time restriction for tiap_mapel — guru mapel can fill attendance anytime
			if (!mataPelajaranId) {
				return fail(403, {
					fail: 'Pilih mata pelajaran yang Anda ampu untuk melakukan presensi.'
				});
			}
			const agamaNameSet = new Set(agamaMapelNames);
			const mpRecord = await db.query.tableMataPelajaran.findFirst({
				columns: { kode: true, nama: true, kelasId: true },
				where: eq(tableMataPelajaran.id, mataPelajaranId)
			});
			if (!mpRecord || mpRecord.kelasId !== kelasId) {
				return fail(400, { fail: 'Mata pelajaran tidak ditemukan untuk kelas ini' });
			}

			const userKodeSet = new Set<string>();
			const userMpIds = new Set<number>();
			if (locals.user.mataPelajaranId) userMpIds.add(locals.user.mataPelajaranId);
			const additional = await db.query.tableAuthUserMataPelajaran.findMany({
				columns: { mataPelajaranId: true },
				where: eq(tableAuthUserMataPelajaran.authUserId, locals.user.id)
			});
			for (const a of additional) {
				if (a.mataPelajaranId) userMpIds.add(a.mataPelajaranId);
			}
			if (userMpIds.size > 0) {
				const userMps = await db.query.tableMataPelajaran.findMany({
					columns: { kode: true, nama: true },
					where: inArray(tableMataPelajaran.id, [...userMpIds])
				});
				for (const mp of userMps) {
					if (mp.kode) userKodeSet.add(mp.kode.toUpperCase());
					if (agamaNameSet.has(mp.nama)) userKodeSet.add('PAPB');
				}
			}
			const mpKode = mpRecord?.kode?.toUpperCase();
			const isAgama = mpRecord?.nama && agamaNameSet.has(mpRecord.nama);
			const allowed = mpKode ? userKodeSet.has(mpKode) : isAgama ? userKodeSet.has('PAPB') : false;
			if (!allowed) {
				return fail(403, {
					fail: 'Anda tidak memiliki izin untuk melakukan presensi pada mata pelajaran ini'
				});
			}
			canEditAsAssignedSubjectTeacher = true;
		}
	}
	if (!hasEditPermission && !canEditAsAssignedSubjectTeacher) {
		return fail(403, { fail: 'Anda tidak memiliki izin untuk mengubah data kehadiran' });
	}

	const now = new Date().toISOString();
	const todayStart = new Date(tanggal + 'T00:00:00');
	const todayEnd = new Date(tanggal + 'T23:59:59.999');
	// Backdated fills use local noon so the stored instant stays on the intended
	// calendar date even after toISOString() shifts it to UTC (e.g. WIB = UTC+7).
	const absensiWaktu =
		tanggal === todayDateString() ? now : new Date(tanggal + 'T12:00:00').toISOString();

	try {
		const semuaMurid = await db.query.tableMurid.findMany({
			columns: { id: true },
			where: and(eq(tableMurid.sekolahId, sekolahId), eq(tableMurid.kelasId, kelasId))
		});

		if (mode === 'hadir_semua') {
			if (simHari) {
				const isDualSessionSim =
					tipePresensi === 'awal_akhir_mapel' && mataPelajaranId != null && sessionType;

				if (isDualSessionSim) {
					const semuaMuridIds = semuaMurid.map((m) => m.id);
					simDeleteAbsensi(
						locals.user.id,
						sekolahId,
						kelasId,
						tanggal,
						semuaMuridIds,
						mataPelajaranId,
						simHari,
						simJam
					);
					const targetCount = sessionType === 'akhir' ? 2 : 1;
					for (const murid of semuaMurid) {
						for (let i = 0; i < targetCount; i++) {
							simWriteAbsensi(
								locals.user.id,
								sekolahId,
								kelasId,
								tanggal,
								murid.id,
								mataPelajaranId,
								simHari,
								simJam
							);
						}
					}
				} else {
					if (presensiType === 'pulang') {
						const existingSim = simGetKetidakhadiran(
							locals.user.id,
							sekolahId,
							kelasId,
							tanggal,
							simHari,
							simJam
						);
						const existingMasukMapSim = new Map<number, string | null>();
						for (const e of existingSim) {
							if (e.muridId != null) {
								existingMasukMapSim.set(e.muridId, e.keterangan);
							}
						}
						for (const murid of semuaMurid) {
							const masukKet = existingMasukMapSim.get(murid.id) ?? null;
							simWriteKetidakhadiran(
								locals.user.id,
								sekolahId,
								kelasId,
								tanggal,
								murid.id,
								masukKet,
								mataPelajaranId,
								simHari,
								simJam,
								masukKet ?? ''
							);
						}
					}
					for (const murid of semuaMurid) {
						simWriteAbsensi(
							locals.user.id,
							sekolahId,
							kelasId,
							tanggal,
							murid.id,
							mataPelajaranId,
							simHari,
							simJam
						);
					}
				}
				return { message: 'Semua murid ditandai hadir (simulasi)' };
			}

			let absensiCountMap: Map<number, number> | null = null;
			const isDualSession =
				tipePresensi === 'awal_akhir_mapel' && mataPelajaranId != null && sessionType;
			if (isDualSession) {
				const absensiRows = await db.query.tableAbsensi.findMany({
					columns: { muridId: true },
					where: and(
						inArray(
							tableAbsensi.muridId,
							semuaMurid.map((m) => m.id)
						),
						eq(tableAbsensi.mataPelajaranId, mataPelajaranId),
						sql`${tableAbsensi.waktu} >= ${todayStart.toISOString()}`,
						sql`${tableAbsensi.waktu} <= ${todayEnd.toISOString()}`
					)
				});
				absensiCountMap = new Map();
				for (const r of absensiRows) {
					absensiCountMap.set(r.muridId, (absensiCountMap.get(r.muridId) ?? 0) + 1);
				}
			}

			// Fetch existing records before delete if we need them for pulang auto-copy
			const existingMasukMap = new Map<number, string | null>();
			if (presensiType === 'pulang') {
				const existingRecs = await db.query.tableKetidakhadiranHarian.findMany({
					columns: { muridId: true, keterangan: true },
					where: and(
						inArray(
							tableKetidakhadiranHarian.muridId,
							semuaMurid.map((m) => m.id)
						),
						eq(tableKetidakhadiranHarian.tanggal, tanggal),
						mataPelajaranId != null
							? eq(tableKetidakhadiranHarian.mataPelajaranId, mataPelajaranId)
							: sql`${tableKetidakhadiranHarian.mataPelajaranId} IS NULL`
					)
				});
				for (const r of existingRecs) {
					existingMasukMap.set(r.muridId, r.keterangan);
				}
			}

			if (presensiType === 'pulang') {
				// SQLite treats NULLs as distinct in UNIQUE indexes, so onConflictDoUpdate
				// never fires when mataPelajaranId is NULL — always inserts a new row instead
				// of updating. Delete old rows first so each insert lands fresh.
				if (mataPelajaranId == null) {
					const allMuridIds = semuaMurid.map((m) => m.id);
					await db
						.delete(tableKetidakhadiranHarian)
						.where(
							and(
								inArray(tableKetidakhadiranHarian.muridId, allMuridIds),
								eq(tableKetidakhadiranHarian.tanggal, tanggal),
								sql`${tableKetidakhadiranHarian.mataPelajaranId} IS NULL`
							)
						);
				}

				// Satu INSERT multi-baris, bukan satu insert per murid.
				await insertInChunks(semuaMurid, 7, (part) =>
					db
						.insert(tableKetidakhadiranHarian)
						.values(
							part.map((murid) => ({
								muridId: murid.id,
								tanggal,
								mataPelajaranId,
								keterangan: existingMasukMap.get(murid.id) ?? null,
								keteranganPulang: existingMasukMap.get(murid.id) ?? '',
								updatedAt: now
							}))
						)
						.onConflictDoUpdate({
							target: [
								tableKetidakhadiranHarian.muridId,
								tableKetidakhadiranHarian.tanggal,
								tableKetidakhadiranHarian.mataPelajaranId
							],
							set: {
								keterangan: sql`excluded.keterangan`,
								keteranganPulang: sql`excluded.keterangan_pulang`,
								updatedAt: now
							}
						})
				);
			}

			// Kumpulkan murid yang belum punya baris absensi hari ini lalu satu
			// insert batch. Sebelumnya findFirst + insert dijalankan per murid.
			const sudahAbsenIds = new Set<number>();
			if (!isDualSession) {
				const existingAbsensiRows = await queryInChunks(
					semuaMurid.map((m) => m.id),
					(ids) =>
						db.query.tableAbsensi.findMany({
							columns: { muridId: true },
							where: and(
								inArray(tableAbsensi.muridId, ids),
								mataPelajaranId != null
									? eq(tableAbsensi.mataPelajaranId, mataPelajaranId)
									: sql`${tableAbsensi.mataPelajaranId} IS NULL`,
								sql`${tableAbsensi.waktu} >= ${todayStart.toISOString()}`,
								sql`${tableAbsensi.waktu} <= ${todayEnd.toISOString()}`
							)
						})
				);
				for (const row of existingAbsensiRows) sudahAbsenIds.add(row.muridId);
			}

			const perluAbsenIds: number[] = [];
			for (const murid of semuaMurid) {
				if (isDualSession) {
					const currentCount = absensiCountMap!.get(murid.id) ?? 0;
					const target = sessionType === 'akhir' ? 2 : 1;
					for (let i = currentCount; i < target; i++) perluAbsenIds.push(murid.id);
				} else if (!sudahAbsenIds.has(murid.id)) {
					perluAbsenIds.push(murid.id);
				}
			}

			await insertInChunks(perluAbsenIds, 3, (part) =>
				db
					.insert(tableAbsensi)
					.values(part.map((muridId) => ({ muridId, waktu: absensiWaktu, mataPelajaranId })))
			);

			return { message: 'Semua murid ditandai hadir' };
		}

		if (mode === 'selected') {
			const entriesRaw = formData.get('entries')?.toString() ?? '';
			let entries: Array<{ muridId: unknown; keterangan: unknown }> = [];
			try {
				entries = JSON.parse(entriesRaw);
			} catch {
				return fail(400, { fail: 'Data tidak valid' });
			}

			if (!Array.isArray(entries) || entries.length === 0) {
				return fail(400, { fail: 'Pilih minimal satu murid' });
			}
			if (entries.length > semuaMurid.length) {
				return fail(400, { fail: 'Jumlah murid melebihi anggota kelas' });
			}

			const entryMap = new Map<number, string>();
			const rosterIds = new Set(semuaMurid.map((murid) => murid.id));
			for (const e of entries) {
				if (!e || typeof e !== 'object' || Array.isArray(e)) {
					return fail(400, { fail: 'Data murid tidak valid' });
				}
				const id = Number(e.muridId);
				if (!Number.isInteger(id) || id <= 0) {
					return fail(400, { fail: 'ID murid tidak valid' });
				}
				if (!rosterIds.has(id)) {
					return fail(403, { fail: 'Murid yang dipilih bukan anggota kelas ini' });
				}
				if (entryMap.has(id)) {
					return fail(400, { fail: 'Murid yang dipilih tidak boleh duplikat' });
				}
				const k =
					typeof e.keterangan === 'string' && ['sakit', 'izin', 'alfa'].includes(e.keterangan)
						? e.keterangan
						: 'alfa';
				entryMap.set(id, k);
			}

			const selectedIdsSet = new Set(entryMap.keys());
			const nonSelectedMurid = semuaMurid.filter((m) => !selectedIdsSet.has(m.id));

			if (simHari) {
				for (const [muridId, keterangan] of entryMap) {
					const isPulang = presensiType === 'pulang';
					simWriteKetidakhadiran(
						locals.user.id,
						sekolahId,
						kelasId,
						tanggal,
						muridId,
						isPulang ? null : keterangan,
						mataPelajaranId,
						simHari,
						simJam,
						isPulang ? keterangan : null
					);
				}

				const isDualSessionSelSim =
					tipePresensi === 'awal_akhir_mapel' && mataPelajaranId != null && sessionType;

				if (isDualSessionSelSim) {
					const selIds = Array.from(selectedIdsSet);
					const nonSelIds = nonSelectedMurid.map((m) => m.id);
					if (selIds.length > 0) {
						simDeleteAbsensi(
							locals.user.id,
							sekolahId,
							kelasId,
							tanggal,
							selIds,
							mataPelajaranId,
							simHari,
							simJam
						);
					}
					if (nonSelIds.length > 0) {
						simDeleteAbsensi(
							locals.user.id,
							sekolahId,
							kelasId,
							tanggal,
							nonSelIds,
							mataPelajaranId,
							simHari,
							simJam
						);
						const targetCount = sessionType === 'akhir' ? 2 : 1;
						for (const murid of nonSelectedMurid) {
							for (let i = 0; i < targetCount; i++) {
								simWriteAbsensi(
									locals.user.id,
									sekolahId,
									kelasId,
									tanggal,
									murid.id,
									mataPelajaranId,
									simHari,
									simJam
								);
							}
						}
					}
				} else {
					for (const murid of nonSelectedMurid) {
						simWriteKetidakhadiran(
							locals.user.id,
							sekolahId,
							kelasId,
							tanggal,
							murid.id,
							null,
							mataPelajaranId,
							simHari,
							simJam
						);
						simWriteAbsensi(
							locals.user.id,
							sekolahId,
							kelasId,
							tanggal,
							murid.id,
							mataPelajaranId,
							simHari,
							simJam
						);
					}
				}
				return { message: 'Kehadiran berhasil diperbarui (simulasi)' };
			}

			// Fetch existing records before delete if we need them for pulang auto-copy
			const existingMasukMap = new Map<number, string | null>();
			if (presensiType === 'pulang') {
				const existingRecs = await db.query.tableKetidakhadiranHarian.findMany({
					columns: { muridId: true, keterangan: true },
					where: and(
						inArray(
							tableKetidakhadiranHarian.muridId,
							semuaMurid.map((m) => m.id)
						),
						eq(tableKetidakhadiranHarian.tanggal, tanggal),
						mataPelajaranId != null
							? eq(tableKetidakhadiranHarian.mataPelajaranId, mataPelajaranId)
							: sql`${tableKetidakhadiranHarian.mataPelajaranId} IS NULL`
					)
				});
				for (const r of existingRecs) {
					existingMasukMap.set(r.muridId, r.keterangan);
				}
			}

			// Preserve existing keterangan (masuk) when sessionType is 'akhir' for dual session
			const existingKetAkhirMap = new Map<number, string | null>();
			const isAkhirSesiSelected =
				tipePresensi === 'awal_akhir_mapel' && mataPelajaranId != null && sessionType === 'akhir';
			if (isAkhirSesiSelected) {
				const existingRecs = await db.query.tableKetidakhadiranHarian.findMany({
					columns: { muridId: true, keterangan: true },
					where: and(
						inArray(
							tableKetidakhadiranHarian.muridId,
							semuaMurid.map((m) => m.id)
						),
						eq(tableKetidakhadiranHarian.tanggal, tanggal),
						mataPelajaranId != null
							? eq(tableKetidakhadiranHarian.mataPelajaranId, mataPelajaranId)
							: sql`${tableKetidakhadiranHarian.mataPelajaranId} IS NULL`
					)
				});
				for (const r of existingRecs) {
					existingKetAkhirMap.set(r.muridId, r.keterangan);
				}
			}

			const selectedIds = Array.from(entryMap.keys());
			if (selectedIds.length > 0) {
				const deleteAbsensiConditions: SQL<unknown>[] = [
					inArray(tableAbsensi.muridId, selectedIds),
					sql`${tableAbsensi.waktu} >= ${todayStart.toISOString()}`,
					sql`${tableAbsensi.waktu} <= ${todayEnd.toISOString()}`
				];
				if (mataPelajaranId != null) {
					deleteAbsensiConditions.push(eq(tableAbsensi.mataPelajaranId, mataPelajaranId));
				}
				await db.delete(tableAbsensi).where(and(...deleteAbsensiConditions));
			}

			// SQLite treats NULLs as distinct in UNIQUE indexes, so onConflictDoUpdate
			// never fires when mataPelajaranId is NULL — always inserts a new row instead
			// of updating. Delete old rows first so each insert lands fresh.
			// Only delete for pulang mode — masuk mode handles selected students individually.
			if (mataPelajaranId == null && presensiType === 'pulang') {
				const allMuridIds = semuaMurid.map((m) => m.id);
				await db
					.delete(tableKetidakhadiranHarian)
					.where(
						and(
							inArray(tableKetidakhadiranHarian.muridId, allMuridIds),
							eq(tableKetidakhadiranHarian.tanggal, tanggal),
							sql`${tableKetidakhadiranHarian.mataPelajaranId} IS NULL`
						)
					);
			}

			// Susun seluruh baris lebih dulu lalu satu INSERT multi-baris (bukan satu
			// per murid). `undefined` pada keteranganPulang dipertahankan sebagai
			// ketiadaan kolom agar baris lain tidak tertimpa nilai default.
			const isPulang = presensiType === 'pulang';
			const barisSelect: Array<{
				muridId: number;
				tanggal: string;
				keterangan: string | null;
				keteranganPulang?: string | null;
				mataPelajaranId: number | null;
			}> = [];
			for (const [muridId, keterangan] of entryMap) {
				const preservedKet = isAkhirSesiSelected
					? (existingKetAkhirMap.get(muridId) ?? null)
					: null;
				barisSelect.push({
					muridId,
					tanggal,
					keterangan: isPulang
						? (existingMasukMap.get(muridId) ?? null)
						: isAkhirSesiSelected
							? preservedKet
							: keterangan,
					keteranganPulang: isPulang ? keterangan : isAkhirSesiSelected ? keterangan : undefined,
					mataPelajaranId
				});
			}
			await insertInChunks(barisSelect, 6, (part) =>
				db
					.insert(tableKetidakhadiranHarian)
					.values(part)
					.onConflictDoUpdate({
						target: [
							tableKetidakhadiranHarian.muridId,
							tableKetidakhadiranHarian.tanggal,
							tableKetidakhadiranHarian.mataPelajaranId
						],
						set: {
							keterangan: sql`excluded.keterangan`,
							keteranganPulang: sql`excluded.keterangan_pulang`,
							mataPelajaranId,
							updatedAt: now
						}
					})
			);

			const isDualSessionSelected =
				tipePresensi === 'awal_akhir_mapel' && mataPelajaranId != null && sessionType;
			let nonSelectedAbsensiCountMap: Map<number, number> | null = null;
			if (isDualSessionSelected) {
				const absensiRows = await db.query.tableAbsensi.findMany({
					columns: { muridId: true },
					where: and(
						inArray(
							tableAbsensi.muridId,
							nonSelectedMurid.map((m) => m.id)
						),
						eq(tableAbsensi.mataPelajaranId, mataPelajaranId),
						sql`${tableAbsensi.waktu} >= ${todayStart.toISOString()}`,
						sql`${tableAbsensi.waktu} <= ${todayEnd.toISOString()}`
					)
				});
				nonSelectedAbsensiCountMap = new Map();
				for (const r of absensiRows) {
					nonSelectedAbsensiCountMap.set(
						r.muridId,
						(nonSelectedAbsensiCountMap.get(r.muridId) ?? 0) + 1
					);
				}
			}

			// Baris "pulang" untuk murid yang tidak dipilih, satu INSERT multi-baris.
			if (presensiType === 'pulang' && nonSelectedMurid.length > 0) {
				const barisPulang = nonSelectedMurid.map((murid) => {
					const masukKet = existingMasukMap.get(murid.id) ?? null;
					return {
						muridId: murid.id,
						tanggal,
						keterangan: masukKet,
						keteranganPulang: masukKet ?? '',
						mataPelajaranId,
						updatedAt: now
					};
				});
				await insertInChunks(barisPulang, 7, (part) =>
					db
						.insert(tableKetidakhadiranHarian)
						.values(part)
						.onConflictDoUpdate({
							target: [
								tableKetidakhadiranHarian.muridId,
								tableKetidakhadiranHarian.tanggal,
								tableKetidakhadiranHarian.mataPelajaranId
							],
							set: {
								keterangan: sql`excluded.keterangan`,
								keteranganPulang: sql`excluded.keterangan_pulang`,
								mataPelajaranId,
								updatedAt: now
							}
						})
				);
			}

			// Kumpulkan murid yang belum punya absensi hari ini → satu insert batch.
			// Sebelumnya findFirst + insert dijalankan per murid (2N query).
			const nonSelectedIds = nonSelectedMurid.map((m) => m.id);
			const sudahAbsenNonSelected = new Set<number>();
			if (nonSelectedIds.length > 0 && !isDualSessionSelected) {
				const existingRows = await queryInChunks(nonSelectedIds, (ids) =>
					db.query.tableAbsensi.findMany({
						columns: { muridId: true },
						where: and(
							inArray(tableAbsensi.muridId, ids),
							mataPelajaranId != null
								? eq(tableAbsensi.mataPelajaranId, mataPelajaranId)
								: sql`${tableAbsensi.mataPelajaranId} IS NULL`,
							sql`${tableAbsensi.waktu} >= ${todayStart.toISOString()}`,
							sql`${tableAbsensi.waktu} <= ${todayEnd.toISOString()}`
						)
					})
				);
				for (const row of existingRows) sudahAbsenNonSelected.add(row.muridId);
			}

			const perluAbsenNonSelected: number[] = [];
			for (const murid of nonSelectedMurid) {
				if (isDualSessionSelected) {
					const currentCount = nonSelectedAbsensiCountMap!.get(murid.id) ?? 0;
					const target = sessionType === 'akhir' ? 2 : 1;
					for (let i = currentCount; i < target; i++) perluAbsenNonSelected.push(murid.id);
				} else if (!sudahAbsenNonSelected.has(murid.id)) {
					perluAbsenNonSelected.push(murid.id);
				}
			}

			if (perluAbsenNonSelected.length > 0) {
				await insertInChunks(perluAbsenNonSelected, 3, (part) =>
					db
						.insert(tableAbsensi)
						.values(part.map((muridId) => ({ muridId, waktu: absensiWaktu, mataPelajaranId })))
				);
			}

			return { message: 'Kehadiran berhasil diperbarui' };
		}
	} catch (error) {
		if (isTableMissingError(error)) {
			return fail(500, { fail: TABLE_MISSING_MESSAGE });
		}
		throw error;
	}
}

export async function handleDeletePresensi({
	request,
	locals,
	url
}: {
	request: Request;
	locals: App.Locals;
	url: URL;
}) {
	const sekolahId = locals.sekolah?.id ?? null;
	if (!sekolahId) {
		return fail(401, { fail: 'Sekolah tidak ditemukan' });
	}

	if (!locals.user) {
		return fail(403, { fail: 'Anda tidak memiliki izin untuk menghapus data presensi' });
	}

	const formData = await request.formData();
	const tanggalRaw = formData.get('tanggal')?.toString() ?? '';
	const tanggal = isValidDate(tanggalRaw) ? tanggalRaw : todayDateString();
	const kelasIdRaw = formData.get('kelasId')?.toString();
	const kelasId = kelasIdRaw ? Number(kelasIdRaw) : null;
	if (!kelasId || !Number.isInteger(kelasId)) {
		return fail(400, { fail: 'Kelas tidak ditemukan' });
	}

	if (!(await canUserEditAbsen(locals.user, sekolahId, kelasId))) {
		return fail(403, { fail: 'Anda tidak memiliki izin untuk menghapus data presensi' });
	}

	const academicContext = await resolveSekolahAcademicContext(sekolahId);
	const activeSemesterId = academicContext.activeSemesterId;

	const kelasRecord = await db.query.tableKelas.findFirst({
		columns: { id: true, semesterId: true, tahunAjaranId: true },
		where: and(eq(tableKelas.id, kelasId), eq(tableKelas.sekolahId, sekolahId))
	});
	if (!kelasRecord) {
		return fail(404, { fail: 'Kelas tidak ditemukan di sekolah ini' });
	}
	if (activeSemesterId && kelasRecord.semesterId !== activeSemesterId) {
		return fail(403, { fail: 'Kelas tidak berada pada semester aktif' });
	}

	const simHari = url.searchParams.get('simHari');
	const simJam = url.searchParams.get('simJam');

	if (simHari) {
		simClear(locals.user.id, sekolahId, kelasId, tanggal, simHari, simJam);
		return { message: 'Semua data presensi berhasil dihapus (simulasi)' };
	}

	const muridIds = await db
		.select({ id: tableMurid.id })
		.from(tableMurid)
		.where(and(eq(tableMurid.sekolahId, sekolahId), eq(tableMurid.kelasId, kelasId)));

	const ids = muridIds.map((m) => m.id);
	if (ids.length === 0) {
		return { message: 'Tidak ada data presensi untuk tanggal ini' };
	}

	const todayStart = new Date(tanggal + 'T00:00:00');
	const todayEnd = new Date(tanggal + 'T23:59:59.999');

	const tahunAjaranId = kelasRecord.tahunAjaranId ?? academicContext.activeTahunAjaranId ?? null;
	const presensiSettings = tahunAjaranId
		? await db.query.tablePresensiSettings.findFirst({
				columns: { jenisPresensi: true },
				where: and(
					eq(tablePresensiSettings.sekolahId, sekolahId),
					eq(tablePresensiSettings.tahunAjaranId, tahunAjaranId)
				)
			})
		: null;
	const isTiapMapel = presensiSettings?.jenisPresensi === 'tiap_mapel';

	try {
		await db.transaction(async (tx) => {
			await tx
				.delete(tableAbsensi)
				.where(
					and(
						inArray(tableAbsensi.muridId, ids),
						isTiapMapel ? undefined : sql`${tableAbsensi.mataPelajaranId} IS NULL`,
						sql`${tableAbsensi.waktu} >= ${todayStart.toISOString()}`,
						sql`${tableAbsensi.waktu} <= ${todayEnd.toISOString()}`
					)
				);

			await tx
				.delete(tableKetidakhadiranHarian)
				.where(
					and(
						inArray(tableKetidakhadiranHarian.muridId, ids),
						isTiapMapel ? undefined : sql`${tableKetidakhadiranHarian.mataPelajaranId} IS NULL`,
						eq(tableKetidakhadiranHarian.tanggal, tanggal)
					)
				);
		});
	} catch (error) {
		if (isTableMissingError(error)) {
			return fail(500, { fail: TABLE_MISSING_MESSAGE });
		}
		throw error;
	}

	return { message: 'Semua data presensi berhasil dihapus' };
}

export async function handleUpdateRapor({
	request,
	locals
}: {
	request: Request;
	locals: App.Locals;
}) {
	const sekolahId = locals.sekolah?.id ?? null;
	if (!sekolahId) {
		return fail(401, { fail: 'Sekolah tidak ditemukan' });
	}

	const raporUser = locals.user;
	if (!(await canUserManageManualAbsen(raporUser, sekolahId, null))) {
		return fail(403, { fail: 'Anda tidak memiliki izin untuk mengubah data kehadiran' });
	}

	const formData = await request.formData();
	const muridIdRaw = formData.get('muridId');

	if (!muridIdRaw) {
		return fail(400, { fail: 'Murid tidak ditemukan' });
	}

	const muridId = Number(muridIdRaw);
	if (!Number.isInteger(muridId) || muridId <= 0) {
		return fail(400, { fail: 'ID murid tidak valid' });
	}

	const parseCount = (raw: FormDataEntryValue | null) => {
		const text = raw?.toString().trim() ?? '';
		if (!text) return 0;
		const parsed = Number(text);
		return parsed;
	};

	const sakit = parseCount(formData.get('sakit'));
	const izin = parseCount(formData.get('izin'));
	const alfa = parseCount(formData.get('alfa'));

	if (
		!Number.isInteger(sakit) ||
		sakit < 0 ||
		!Number.isInteger(izin) ||
		izin < 0 ||
		!Number.isInteger(alfa) ||
		alfa < 0
	) {
		return fail(400, { fail: 'Nilai ketidakhadiran harus berupa bilangan bulat minimal 0' });
	}

	const muridRecord = await db.query.tableMurid.findFirst({
		columns: { id: true, kelasId: true, semesterId: true },
		where: and(eq(tableMurid.id, muridId), eq(tableMurid.sekolahId, sekolahId))
	});

	if (!muridRecord) {
		return fail(404, { fail: 'Murid tidak ditemukan atau bukan bagian dari sekolah ini' });
	}

	if (!(await canUserManageManualAbsen(raporUser, sekolahId, muridRecord.kelasId))) {
		return fail(403, { fail: 'Anda bukan wali kelas dari murid ini.' });
	}

	const academicContext = await resolveSekolahAcademicContext(sekolahId);
	const activeSemesterId = academicContext.activeSemesterId;
	if (activeSemesterId && muridRecord.semesterId !== activeSemesterId) {
		return fail(403, { fail: 'Murid tidak berada pada semester aktif' });
	}

	const kelasCtx = await resolveKelasAttendanceContext(sekolahId, muridRecord.kelasId);
	const semesterId = kelasCtx?.semesterId ?? muridRecord.semesterId ?? null;
	if (!semesterId) {
		return fail(400, { fail: 'Semester kelas tidak ditemukan' });
	}
	if (activeSemesterId && semesterId !== activeSemesterId) {
		return fail(403, { fail: 'Kelas tidak berada pada semester aktif' });
	}

	try {
		await upsertManualKetidakhadiranBatch([{ muridId, semesterId, sakit, izin, alfa }]);
	} catch (error) {
		if (isTableMissingError(error)) {
			return fail(500, { fail: TABLE_MISSING_MESSAGE });
		}
		throw error;
	}

	return { message: 'Data ketidakhadiran rapor berhasil diperbarui' };
}

export async function handleSimpanRaporMassal({
	request,
	locals
}: {
	request: Request;
	locals: App.Locals;
}) {
	const sekolahId = locals.sekolah?.id ?? null;
	if (!sekolahId) {
		return fail(401, { fail: 'Sekolah tidak ditemukan' });
	}

	const formData = await request.formData();
	const kelasId = Number(formData.get('kelasId')?.toString() ?? '');
	if (!Number.isInteger(kelasId) || kelasId <= 0) {
		return fail(400, { fail: 'Kelas aktif tidak ditemukan' });
	}

	if (!(await canUserManageManualAbsen(locals.user, sekolahId, kelasId))) {
		return fail(403, { fail: 'Anda tidak memiliki izin untuk mengubah data ketidakhadiran' });
	}

	const academicContext = await resolveSekolahAcademicContext(sekolahId);
	const activeSemesterId = academicContext.activeSemesterId;

	const kelasCtx = await resolveKelasAttendanceContext(sekolahId, kelasId);
	if (!kelasCtx) {
		return fail(404, { fail: 'Kelas tidak ditemukan di sekolah ini' });
	}
	if (!kelasCtx.semesterId) {
		return fail(400, { fail: 'Semester untuk kelas ini belum diatur' });
	}
	if (activeSemesterId && kelasCtx.semesterId !== activeSemesterId) {
		return fail(403, { fail: 'Kelas tidak berada pada semester aktif' });
	}

	let parsedEntries: unknown;
	try {
		parsedEntries = JSON.parse(formData.get('entries')?.toString() ?? '[]');
	} catch {
		return fail(400, { fail: 'Format data ketidakhadiran tidak valid' });
	}
	if (!Array.isArray(parsedEntries) || parsedEntries.length === 0) {
		return fail(400, { fail: 'Tidak ada data perubahan yang dikirim' });
	}

	const deduped = new Map<number, { sakit: number; izin: number; alfa: number }>();
	for (const raw of parsedEntries) {
		if (!raw || typeof raw !== 'object') {
			return fail(400, { fail: 'Format baris ketidakhadiran tidak valid' });
		}
		const row = raw as Record<string, unknown>;
		const muridId = Number(row.muridId);
		const sakit = Number(row.sakit === '' || row.sakit == null ? 0 : row.sakit);
		const izin = Number(row.izin === '' || row.izin == null ? 0 : row.izin);
		const alfa = Number(row.alfa === '' || row.alfa == null ? 0 : row.alfa);
		if (
			!Number.isInteger(muridId) ||
			muridId <= 0 ||
			!Number.isInteger(sakit) ||
			sakit < 0 ||
			!Number.isInteger(izin) ||
			izin < 0 ||
			!Number.isInteger(alfa) ||
			alfa < 0
		) {
			return fail(400, {
				fail: 'Nilai sakit, izin, dan alfa harus berupa bilangan bulat minimal 0'
			});
		}
		deduped.set(muridId, { sakit, izin, alfa });
	}

	const targetMuridIds = [...deduped.keys()];
	const muridRows = await db.query.tableMurid.findMany({
		columns: { id: true },
		where: and(
			inArray(tableMurid.id, targetMuridIds),
			eq(tableMurid.sekolahId, sekolahId),
			eq(tableMurid.kelasId, kelasId)
		)
	});
	if (muridRows.length !== targetMuridIds.length) {
		return fail(400, { fail: 'Sebagian murid bukan anggota kelas yang dipilih' });
	}

	const semesterId = kelasCtx.semesterId;
	try {
		await upsertManualKetidakhadiranBatch(
			targetMuridIds.map((muridId) => {
				const counts = deduped.get(muridId)!;
				return {
					muridId,
					semesterId,
					sakit: counts.sakit,
					izin: counts.izin,
					alfa: counts.alfa
				};
			})
		);
	} catch (error) {
		if (isTableMissingError(error)) {
			return fail(500, { fail: TABLE_MISSING_MESSAGE });
		}
		throw error;
	}

	return { message: `${targetMuridIds.length} data ketidakhadiran murid berhasil disimpan` };
}

export async function handleResetRapor({
	request,
	locals
}: {
	request: Request;
	locals: App.Locals;
}) {
	const sekolahId = locals.sekolah?.id ?? null;
	if (!sekolahId) {
		return fail(401, { fail: 'Sekolah tidak ditemukan' });
	}

	const raporUser = locals.user;
	if (!(await canUserManageManualAbsen(raporUser, sekolahId, null))) {
		return fail(403, { fail: 'Anda tidak memiliki izin untuk mengubah data kehadiran' });
	}

	const formData = await request.formData();
	const muridIdRaw = formData.get('muridId');

	if (!muridIdRaw) {
		return fail(400, { fail: 'Murid tidak ditemukan' });
	}

	const muridId = Number(muridIdRaw);
	if (!Number.isInteger(muridId) || muridId <= 0) {
		return fail(400, { fail: 'ID murid tidak valid' });
	}

	const muridRecord = await db.query.tableMurid.findFirst({
		columns: { id: true, kelasId: true, semesterId: true },
		where: and(eq(tableMurid.id, muridId), eq(tableMurid.sekolahId, sekolahId))
	});

	if (!muridRecord) {
		return fail(404, { fail: 'Murid tidak ditemukan atau bukan bagian dari sekolah ini' });
	}

	if (!(await canUserManageManualAbsen(raporUser, sekolahId, muridRecord.kelasId))) {
		return fail(403, { fail: 'Anda bukan wali kelas dari murid ini.' });
	}

	const academicContext = await resolveSekolahAcademicContext(sekolahId);
	const activeSemesterId = academicContext.activeSemesterId;
	if (activeSemesterId && muridRecord.semesterId !== activeSemesterId) {
		return fail(403, { fail: 'Murid tidak berada pada semester aktif' });
	}

	const kelasCtx = await resolveKelasAttendanceContext(sekolahId, muridRecord.kelasId);
	const semesterId = kelasCtx?.semesterId ?? muridRecord.semesterId ?? null;
	if (!semesterId) {
		return fail(400, { fail: 'Semester kelas tidak ditemukan' });
	}
	if (activeSemesterId && semesterId !== activeSemesterId) {
		return fail(403, { fail: 'Kelas tidak berada pada semester aktif' });
	}

	try {
		await db
			.delete(tableKetidakhadiranRapor)
			.where(
				and(
					eq(tableKetidakhadiranRapor.muridId, muridId),
					eq(tableKetidakhadiranRapor.semesterId, semesterId)
				)
			);
	} catch (error) {
		if (isTableMissingError(error)) {
			return fail(500, { fail: TABLE_MISSING_MESSAGE });
		}
		throw error;
	}

	return { message: 'Isian manual dikembalikan ke perhitungan harian' };
}

export async function handleResetRaporKelas({
	request,
	locals
}: {
	request: Request;
	locals: App.Locals;
}) {
	const sekolahId = locals.sekolah?.id ?? null;
	if (!sekolahId) {
		return fail(401, { fail: 'Sekolah tidak ditemukan' });
	}

	const formData = await request.formData();
	const kelasId = Number(formData.get('kelasId')?.toString() ?? '');
	if (!Number.isInteger(kelasId) || kelasId <= 0) {
		return fail(400, { fail: 'Kelas aktif tidak ditemukan' });
	}

	if (!(await canUserManageManualAbsen(locals.user, sekolahId, kelasId))) {
		return fail(403, { fail: 'Anda tidak memiliki izin untuk mereset data kehadiran' });
	}

	const academicContext = await resolveSekolahAcademicContext(sekolahId);
	const activeSemesterId = academicContext.activeSemesterId;

	const kelasCtx = await resolveKelasAttendanceContext(sekolahId, kelasId);
	if (!kelasCtx?.semesterId) {
		return fail(400, { fail: 'Semester kelas tidak ditemukan' });
	}
	if (activeSemesterId && kelasCtx.semesterId !== activeSemesterId) {
		return fail(403, { fail: 'Kelas tidak berada pada semester aktif' });
	}
	const semesterId = kelasCtx.semesterId;

	const muridRows = await db.query.tableMurid.findMany({
		columns: { id: true },
		where: and(eq(tableMurid.sekolahId, sekolahId), eq(tableMurid.kelasId, kelasId))
	});
	const muridIds = muridRows.map((m) => m.id);
	if (muridIds.length === 0) {
		return { message: 'Tidak ada data murid di kelas ini' };
	}

	try {
		await runInChunks(muridIds, (ids) =>
			db
				.delete(tableKetidakhadiranRapor)
				.where(
					and(
						inArray(tableKetidakhadiranRapor.muridId, ids),
						eq(tableKetidakhadiranRapor.semesterId, semesterId)
					)
				)
		);
	} catch (error) {
		if (isTableMissingError(error)) {
			return fail(500, { fail: TABLE_MISSING_MESSAGE });
		}
		throw error;
	}

	return { message: 'Semua isian manual kelas ini berhasil dikembalikan ke rekap harian' };
}
