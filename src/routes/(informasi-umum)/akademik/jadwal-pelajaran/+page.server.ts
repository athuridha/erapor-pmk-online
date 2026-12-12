import db from '$lib/server/db';
import { resolveSekolahAcademicContext } from '$lib/server/db/academic';
import { insertInChunks, queryInChunks, runInChunks } from '$lib/server/db/chunk';
import { soundsDir } from '$lib/server/data-dirs';
import { ensureJadwalBellSchema } from '$lib/server/db/ensure-jadwal-bell';
import { ensurePresensiSettingsSchema } from '$lib/server/db/ensure-presensi-settings';
import {
	tableBellSettings,
	tableKegiatanCustom,
	tableJadwalPelajaran,
	tableKokurikuler,
	tableMataPelajaran,
	tableBellSounds,
	tableKelas,
	tablePresensiSettings
} from '$lib/server/db/schema';
import fs from 'node:fs';
import path from 'node:path';
import { fail } from '@sveltejs/kit';
import { and, desc, eq, inArray } from 'drizzle-orm';
import { agamaMapelNames } from '$lib/statics';
import { getHariSekolahList } from '$lib/hari-sekolah';
import type { Actions, PageServerLoad } from './$types';

const MAX_JADWAL_ENTRIES = 5000;
const MAX_JAM_KE = 24;

const MAX_DURASI_MENIT = 180;

export const load: PageServerLoad = async ({ locals, depends }) => {
	depends('app:jadwal-bell');
	const sekolahId = locals.sekolah?.id;
	if (!sekolahId)
		return {
			bellSettings: null,
			kegiatanCustom: [],
			jadwalPelajaran: [],
			daftarKodeMapel: [],
			daftarKodeKokurikuler: [],
			bellSounds: [],
			hariSekolah: 6,
			hariSekolahCustom: null,
			jamPulang: '15:00',
			liburNasional: [],
			liburSemester: []
		};

	await ensureJadwalBellSchema();
	await ensurePresensiSettingsSchema();

	const academicContext = await resolveSekolahAcademicContext(sekolahId);
	const activeSemesterId = academicContext.activeSemesterId;
	const activeTahunAjaranId = academicContext.activeTahunAjaranId;

	const [bellSettings, kegiatanCustom, bellSounds, presensiSettings, kelasRows] = await Promise.all(
		[
			db.query.tableBellSettings.findFirst({
				where: eq(tableBellSettings.sekolahId, sekolahId)
			}),
			db.query.tableKegiatanCustom.findMany({
				where: eq(tableKegiatanCustom.sekolahId, sekolahId)
			}),
			db.query.tableBellSounds.findMany({
				where: eq(tableBellSounds.sekolahId, sekolahId)
			}),
			db.query.tablePresensiSettings.findFirst({
				where: activeTahunAjaranId
					? and(
							eq(tablePresensiSettings.sekolahId, sekolahId),
							eq(tablePresensiSettings.tahunAjaranId, activeTahunAjaranId)
						)
					: eq(tablePresensiSettings.sekolahId, sekolahId),
				orderBy: [desc(tablePresensiSettings.id)]
			}),
			activeSemesterId
				? db.query.tableKelas.findMany({
						where: and(
							eq(tableKelas.sekolahId, sekolahId),
							eq(tableKelas.semesterId, activeSemesterId)
						),
						columns: { id: true, nama: true }
					})
				: Promise.resolve([])
		]
	);

	const kelasIdList = kelasRows.map((k) => k.id);
	const jadwalPelajaran =
		kelasIdList.length > 0
			? await queryInChunks(kelasIdList, (ids) =>
					db.query.tableJadwalPelajaran.findMany({
						where: and(
							eq(tableJadwalPelajaran.sekolahId, sekolahId),
							inArray(tableJadwalPelajaran.kelasId, ids)
						)
					})
				)
			: [];

	const hariSekolah = presensiSettings?.hariSekolah ?? 6;
	const hariSekolahCustom = presensiSettings?.hariSekolahCustom ?? null;
	const jamPulang = presensiSettings?.jamPulang ?? '15:00';

	let liburNasional: string[] = [];
	let liburSemester: Array<{ start: string; end: string }> = [];
	if (presensiSettings) {
		try {
			const parsed = JSON.parse(presensiSettings.liburNasional || '[]');
			if (Array.isArray(parsed)) liburNasional = parsed;
		} catch {
			// ignore
		}
		try {
			const parsed = JSON.parse(presensiSettings.liburSemester || '[]');
			if (Array.isArray(parsed)) liburSemester = parsed;
		} catch {
			// ignore
		}
	}

	const [daftarMapel, daftarKokurikulerRows] = await Promise.all([
		kelasIdList.length > 0
			? queryInChunks(kelasIdList, (ids) =>
					db.query.tableMataPelajaran.findMany({
						where: inArray(tableMataPelajaran.kelasId, ids),
						columns: { kode: true, nama: true, kelasId: true }
					})
				)
			: Promise.resolve([]),
		kelasIdList.length > 0
			? queryInChunks(kelasIdList, (ids) =>
					db.query.tableKokurikuler.findMany({
						columns: { kode: true },
						where: inArray(tableKokurikuler.kelasId, ids)
					})
				)
			: Promise.resolve([])
	]);
	const agamaNameSet = new Set(agamaMapelNames);
	const mapelByKelas = new Map<number, { namaKelas: string; kodes: Set<string> }>();
	const kodeSet = new Set<string>();
	for (const m of daftarMapel) {
		const kode = agamaNameSet.has(m.nama) ? 'PAPB' : m.kode;
		if (!kode) continue;
		if (!mapelByKelas.has(m.kelasId)) {
			const kelasInfo = kelasRows.find((k) => k.id === m.kelasId);
			mapelByKelas.set(m.kelasId, {
				namaKelas: kelasInfo?.nama ?? `Kelas ${m.kelasId}`,
				kodes: new Set()
			});
		}
		mapelByKelas.get(m.kelasId)!.kodes.add(kode);
		kodeSet.add(kode);
	}
	const daftarKodeMapel = [...kodeSet].sort() as string[];
	const kodeMapelPerKelas = [...mapelByKelas.entries()].map(([kelasId, info]) => ({
		kelasId,
		namaKelas: info.namaKelas,
		kodeMapel: [...info.kodes].sort()
	}));

	const daftarKodeKokurikuler = daftarKokurikulerRows.map((k) => k.kode);

	return {
		meta: { title: 'Jadwal Pelajaran & Bell Sekolah' },
		bellSettings,
		kegiatanCustom,
		jadwalPelajaran,
		daftarKodeMapel,
		kodeMapelPerKelas,
		daftarKodeKokurikuler,
		bellSounds,
		hariSekolah,
		hariSekolahCustom,
		jamPulang,
		liburNasional,
		liburSemester
	};
};

export const actions: Actions = {
	saveSettings: async ({ request, locals }) => {
		const sekolahId = locals.sekolah?.id;
		if (!sekolahId) return fail(401, { fail: 'Sekolah tidak ditemukan' });

		if (locals.user?.type === 'user') {
			return fail(403, { fail: 'Anda tidak memiliki izin' });
		}

		const formData = await request.formData();
		const jamPelajaranMenit = Number(formData.get('jamPelajaranMenit'));
		const durasiIstirahat = Number(formData.get('durasiIstirahat'));
		const durasiUpacara = Number(formData.get('durasiUpacara'));
		const jamMulai = formData.get('jamMulai')?.toString().trim() ?? '';

		if (
			!Number.isInteger(jamPelajaranMenit) ||
			jamPelajaranMenit < 1 ||
			jamPelajaranMenit > MAX_DURASI_MENIT
		)
			return fail(400, { fail: `Durasi jam pelajaran harus 1–${MAX_DURASI_MENIT} menit.` });
		if (
			!Number.isInteger(durasiIstirahat) ||
			durasiIstirahat < 1 ||
			durasiIstirahat > MAX_DURASI_MENIT
		)
			return fail(400, { fail: `Durasi istirahat harus 1–${MAX_DURASI_MENIT} menit.` });
		if (!Number.isInteger(durasiUpacara) || durasiUpacara < 1 || durasiUpacara > MAX_DURASI_MENIT)
			return fail(400, { fail: `Durasi upacara harus 1–${MAX_DURASI_MENIT} menit.` });
		if (!/^\d{2}:\d{2}$/.test(jamMulai)) return fail(400, { fail: 'Jam mulai tidak valid' });

		await ensureJadwalBellSchema();

		await db
			.insert(tableBellSettings)
			.values({
				sekolahId,
				jamPelajaranMenit,
				durasiIstirahat,
				durasiUpacara,
				jamMulai,
				updatedAt: new Date().toISOString()
			})
			.onConflictDoUpdate({
				target: [tableBellSettings.sekolahId],
				set: {
					jamPelajaranMenit,
					durasiIstirahat,
					durasiUpacara,
					jamMulai,
					updatedAt: new Date().toISOString()
				}
			});

		return { message: 'Pengaturan berhasil disimpan' };
	},

	tambahKegiatan: async ({ request, locals }) => {
		const sekolahId = locals.sekolah?.id;
		if (!sekolahId) return fail(401, { fail: 'Sekolah tidak ditemukan' });

		if (locals.user?.type === 'user') {
			return fail(403, { fail: 'Anda tidak memiliki izin' });
		}

		const formData = await request.formData();
		const nama = formData.get('nama')?.toString().trim() ?? '';
		const kode = formData.get('kode')?.toString().trim().toUpperCase() ?? '';
		const durasiRaw = formData.get('durasi')?.toString().trim();
		const durasi = durasiRaw ? parseInt(durasiRaw, 10) : null;
		const soundEntry = formData.get('sound');
		const soundFile = soundEntry instanceof File ? soundEntry : null;

		if (!nama || !kode) return fail(400, { fail: 'Nama dan kode harus diisi' });
		if (!/^[A-Z0-9_-]{1,10}$/.test(kode)) {
			return fail(400, {
				fail: 'Kode hanya boleh huruf, angka, garis bawah, atau tanda hubung (maks 10 karakter)'
			});
		}
		if (durasi !== null && (!Number.isInteger(durasi) || durasi < 1 || durasi > MAX_DURASI_MENIT)) {
			return fail(400, { fail: `Durasi harus 1–${MAX_DURASI_MENIT} menit.` });
		}

		await ensureJadwalBellSchema();

		const existing = await db.query.tableKegiatanCustom.findFirst({
			where: and(eq(tableKegiatanCustom.sekolahId, sekolahId), eq(tableKegiatanCustom.kode, kode))
		});
		if (existing) return fail(400, { fail: 'Kode sudah digunakan' });

		let soundFileName: string | null = null;
		let soundMimeType: string | null = null;

		if (soundFile && soundFile.size > 0) {
			const maxSize = 2 * 1024 * 1024;
			if (soundFile.size > maxSize) return fail(400, { fail: 'Ukuran file sound maksimal 2MB' });
			if (!soundFile.name.toLowerCase().endsWith('.mp3') && soundFile.type !== 'audio/mpeg') {
				return fail(400, { fail: 'Hanya file MP3 yang dapat diterima' });
			}
			const buffer = Buffer.from(await soundFile.arrayBuffer());
			const isMp3 =
				buffer.length >= 3 &&
				((buffer[0] === 0x49 && buffer[1] === 0x44 && buffer[2] === 0x33) ||
					(buffer[0] === 0xff && (buffer[1] & 0xe0) === 0xe0));
			if (!isMp3) {
				return fail(400, { fail: 'Isi file bukan MP3 yang valid' });
			}
			const soundDir = path.resolve(soundsDir());
			const dest = path.resolve(soundDir, `${sekolahId}_custom_${kode}.mp3`);
			if (!dest.startsWith(soundDir + path.sep)) {
				return fail(400, { fail: 'Kode kegiatan tidak valid' });
			}
			fs.mkdirSync(soundDir, { recursive: true });
			fs.writeFileSync(dest, buffer);
			soundFileName = soundFile.name.replace(/[^\w.\- ]+/g, '_');
			soundMimeType = 'audio/mpeg';
		}

		await db.insert(tableKegiatanCustom).values({
			sekolahId,
			nama,
			kode,
			durasi,
			soundFileName,
			soundMimeType
		});

		return { message: 'Kegiatan berhasil ditambahkan' };
	},

	hapusKegiatan: async ({ request, locals }) => {
		const sekolahId = locals.sekolah?.id;
		if (!sekolahId) return fail(401, { fail: 'Sekolah tidak ditemukan' });

		if (locals.user?.type === 'user') {
			return fail(403, { fail: 'Anda tidak memiliki izin' });
		}

		const formData = await request.formData();
		const kode = formData.get('kode')?.toString().trim().toUpperCase() ?? '';

		if (!kode || !/^[A-Z0-9_-]{1,10}$/.test(kode)) return fail(400, { fail: 'Kode tidak valid' });

		const soundDir = path.resolve(soundsDir());
		const soundPath = path.resolve(soundDir, `${sekolahId}_custom_${kode}.mp3`);
		if (soundPath.startsWith(soundDir + path.sep)) {
			try {
				fs.unlinkSync(soundPath);
			} catch {}
		}

		await db
			.delete(tableKegiatanCustom)
			.where(and(eq(tableKegiatanCustom.sekolahId, sekolahId), eq(tableKegiatanCustom.kode, kode)));

		return { message: 'Kegiatan berhasil dihapus' };
	},

	editKegiatan: async ({ request, locals }) => {
		const sekolahId = locals.sekolah?.id;
		if (!sekolahId) return fail(401, { fail: 'Sekolah tidak ditemukan' });

		if (locals.user?.type === 'user') {
			return fail(403, { fail: 'Anda tidak memiliki izin' });
		}

		const formData = await request.formData();
		const kodeLama = formData.get('kodeLama')?.toString().trim().toUpperCase() ?? '';
		const nama = formData.get('nama')?.toString().trim() ?? '';
		const kode = formData.get('kode')?.toString().trim().toUpperCase() ?? '';
		const durasiRaw = formData.get('durasi')?.toString().trim();
		const durasi = durasiRaw ? parseInt(durasiRaw, 10) : null;
		const soundEntry = formData.get('sound');
		const soundFile = soundEntry instanceof File ? soundEntry : null;
		const hapusSound = formData.get('hapusSound') === '1';

		if (!kodeLama || !nama || !kode) return fail(400, { fail: 'Nama dan kode harus diisi' });
		if (!/^[A-Z0-9_-]{1,10}$/.test(kode) || !/^[A-Z0-9_-]{1,10}$/.test(kodeLama)) {
			return fail(400, {
				fail: 'Kode hanya boleh huruf, angka, garis bawah, atau tanda hubung (maks 10 karakter)'
			});
		}
		if (durasi !== null && (!Number.isInteger(durasi) || durasi < 1 || durasi > MAX_DURASI_MENIT)) {
			return fail(400, { fail: `Durasi harus 1–${MAX_DURASI_MENIT} menit.` });
		}

		if (kode !== kodeLama) {
			const existing = await db.query.tableKegiatanCustom.findFirst({
				where: and(eq(tableKegiatanCustom.sekolahId, sekolahId), eq(tableKegiatanCustom.kode, kode))
			});
			if (existing) return fail(400, { fail: 'Kode sudah digunakan' });
		}

		const soundDir = path.resolve(soundsDir());
		const oldSoundPath = path.resolve(soundDir, `${sekolahId}_custom_${kodeLama}.mp3`);
		const newSoundPath = path.resolve(soundDir, `${sekolahId}_custom_${kode}.mp3`);
		if (
			!oldSoundPath.startsWith(soundDir + path.sep) ||
			!newSoundPath.startsWith(soundDir + path.sep)
		) {
			return fail(400, { fail: 'Kode kegiatan tidak valid' });
		}
		let soundFileName: string | null | undefined = undefined;
		let soundMimeType: string | null | undefined = undefined;

		if (soundFile && soundFile.size > 0) {
			const maxSize = 2 * 1024 * 1024;
			if (soundFile.size > maxSize) return fail(400, { fail: 'Ukuran file sound maksimal 2MB' });
			if (!soundFile.name.toLowerCase().endsWith('.mp3') && soundFile.type !== 'audio/mpeg') {
				return fail(400, { fail: 'Hanya file MP3 yang dapat diterima' });
			}
			const buffer = Buffer.from(await soundFile.arrayBuffer());
			const isMp3 =
				buffer.length >= 3 &&
				((buffer[0] === 0x49 && buffer[1] === 0x44 && buffer[2] === 0x33) ||
					(buffer[0] === 0xff && (buffer[1] & 0xe0) === 0xe0));
			if (!isMp3) {
				return fail(400, { fail: 'Isi file bukan MP3 yang valid' });
			}
			try {
				fs.unlinkSync(oldSoundPath);
			} catch {}
			fs.mkdirSync(soundDir, { recursive: true });
			fs.writeFileSync(newSoundPath, buffer);
			soundFileName = soundFile.name.replace(/[^\w.\- ]+/g, '_');
			soundMimeType = 'audio/mpeg';
		} else if (hapusSound) {
			try {
				fs.unlinkSync(oldSoundPath);
			} catch {}
			soundFileName = null;
			soundMimeType = null;
		}

		if (kode !== kodeLama && !soundFile) {
			try {
				fs.renameSync(oldSoundPath, newSoundPath);
			} catch {}
		}

		const updateData: Record<string, unknown> = { nama, kode, durasi };
		if (soundFileName !== undefined) updateData.soundFileName = soundFileName;
		if (soundMimeType !== undefined) updateData.soundMimeType = soundMimeType;

		await db
			.update(tableKegiatanCustom)
			.set(updateData)
			.where(
				and(eq(tableKegiatanCustom.sekolahId, sekolahId), eq(tableKegiatanCustom.kode, kodeLama))
			);

		return { message: 'Kegiatan berhasil diedit' };
	},

	saveJadwal: async ({ request, locals }) => {
		const sekolahId = locals.sekolah?.id;
		if (!sekolahId) return fail(401, { fail: 'Sekolah tidak ditemukan' });

		if (locals.user?.type === 'user') {
			return fail(403, { fail: 'Anda tidak memiliki izin' });
		}

		const formData = await request.formData();
		const jsonData = formData.get('data')?.toString();

		if (!jsonData) return fail(400, { fail: 'Data tidak ditemukan' });
		if (jsonData.length > 1_000_000) return fail(413, { fail: 'Data jadwal terlalu besar.' });

		let entries: unknown;
		try {
			entries = JSON.parse(jsonData);
		} catch {
			return fail(400, { fail: 'Format data tidak valid' });
		}
		if (!Array.isArray(entries) || entries.length > MAX_JADWAL_ENTRIES) {
			return fail(400, { fail: `Jadwal maksimal ${MAX_JADWAL_ENTRIES} entri.` });
		}

		const academicContext = await resolveSekolahAcademicContext(sekolahId);
		const activeSemesterId = academicContext.activeSemesterId;
		if (!activeSemesterId) {
			return fail(400, { fail: 'Semester aktif belum diatur' });
		}

		const activeSemesterKelasIds = (
			await db
				.select({ id: tableKelas.id })
				.from(tableKelas)
				.where(
					and(eq(tableKelas.sekolahId, sekolahId), eq(tableKelas.semesterId, activeSemesterId))
				)
		).map((k) => k.id);

		const [presensiSettings, customActivities, mapelRows, kokurikulerRows] = await Promise.all([
			db.query.tablePresensiSettings.findFirst({
				columns: { hariSekolah: true, hariSekolahCustom: true },
				where: academicContext.activeTahunAjaranId
					? and(
							eq(tablePresensiSettings.sekolahId, sekolahId),
							eq(tablePresensiSettings.tahunAjaranId, academicContext.activeTahunAjaranId)
						)
					: eq(tablePresensiSettings.sekolahId, sekolahId),
				orderBy: [desc(tablePresensiSettings.id)]
			}),
			db.query.tableKegiatanCustom.findMany({
				columns: { kode: true },
				where: eq(tableKegiatanCustom.sekolahId, sekolahId)
			}),
			activeSemesterKelasIds.length
				? queryInChunks(activeSemesterKelasIds, (ids) =>
						db.query.tableMataPelajaran.findMany({
							columns: { kode: true, nama: true },
							where: inArray(tableMataPelajaran.kelasId, ids)
						})
					)
				: Promise.resolve([]),
			activeSemesterKelasIds.length
				? queryInChunks(activeSemesterKelasIds, (ids) =>
						db.query.tableKokurikuler.findMany({
							columns: { kode: true },
							where: inArray(tableKokurikuler.kelasId, ids)
						})
					)
				: Promise.resolve([])
		]);
		const allowedDays = new Set<string>(
			getHariSekolahList(
				presensiSettings?.hariSekolah ?? 6,
				presensiSettings?.hariSekolahCustom ?? null
			)
		);
		const allowedCodes = new Set(['UPB', 'IST', 'PLG']);
		for (const row of customActivities) allowedCodes.add(row.kode);
		for (const row of mapelRows) {
			const kode = agamaMapelNames.includes(row.nama) ? 'PAPB' : row.kode;
			if (kode) allowedCodes.add(kode);
		}
		for (const row of kokurikulerRows) {
			if (row.kode) allowedCodes.add(row.kode);
		}
		const schoolKelasIds = new Set(activeSemesterKelasIds);
		const safeEntries: Array<{
			hari: string;
			jamKe: number;
			kodeKegiatan: string;
			kelasId: number;
		}> = [];
		const occupiedCells = new Set<string>();
		for (const item of entries) {
			if (!item || typeof item !== 'object') {
				return fail(400, { fail: 'Entri jadwal tidak valid.' });
			}
			const entry = item as Record<string, unknown>;
			const kelasId = entry.kelasId;
			const jamKe = entry.jamKe;
			const hari = entry.hari;
			const kodeKegiatan = entry.kodeKegiatan;
			if (
				typeof hari !== 'string' ||
				!allowedDays.has(hari) ||
				!Number.isInteger(jamKe) ||
				Number(jamKe) < 1 ||
				Number(jamKe) > MAX_JAM_KE ||
				!Number.isInteger(kelasId) ||
				!schoolKelasIds.has(Number(kelasId)) ||
				typeof kodeKegiatan !== 'string' ||
				kodeKegiatan.length > 32 ||
				(kodeKegiatan !== '' && !allowedCodes.has(kodeKegiatan))
			) {
				return fail(400, {
					fail: 'Jadwal berisi hari, jam, kelas, atau kegiatan yang tidak valid.'
				});
			}
			const key = `${hari}:${jamKe}:${kelasId}`;
			if (occupiedCells.has(key)) {
				return fail(400, { fail: 'Ada sel jadwal yang dikirim lebih dari sekali.' });
			}
			occupiedCells.add(key);
			if (kodeKegiatan) {
				safeEntries.push({
					hari,
					jamKe: Number(jamKe),
					kodeKegiatan,
					kelasId: Number(kelasId)
				});
			}
		}

		await ensureJadwalBellSchema();

		await db.transaction(async (tx) => {
			if (activeSemesterKelasIds.length > 0) {
				await runInChunks(activeSemesterKelasIds, (ids) =>
					tx
						.delete(tableJadwalPelajaran)
						.where(
							and(
								eq(tableJadwalPelajaran.sekolahId, sekolahId),
								inArray(tableJadwalPelajaran.kelasId, ids)
							)
						)
				);
			}

			if (safeEntries.length > 0) {
				const rows = safeEntries.map((e) => ({
					sekolahId,
					hari: e.hari,
					jamKe: e.jamKe,
					kodeKegiatan: e.kodeKegiatan,
					kelasId: Number(e.kelasId)
				}));
				await insertInChunks(rows, 5, (part) => tx.insert(tableJadwalPelajaran).values(part));
			}
		});

		return { message: 'Jadwal berhasil disimpan' };
	},

	toggleBell: async ({ request, locals }) => {
		const sekolahId = locals.sekolah?.id;
		if (!sekolahId) return fail(401, { fail: 'Sekolah tidak ditemukan' });

		if (locals.user?.type === 'user') {
			return fail(403, { fail: 'Anda tidak memiliki izin' });
		}

		const formData = await request.formData();
		const isActive = formData.get('isActive') === '1' ? 1 : 0;

		await ensureJadwalBellSchema();

		await db
			.insert(tableBellSettings)
			.values({
				sekolahId,
				isActive,
				jamPelajaranMenit: 35,
				durasiIstirahat: 30,
				durasiUpacara: 70,
				jamMulai: '07:00'
			})
			.onConflictDoUpdate({
				target: [tableBellSettings.sekolahId],
				set: { isActive, updatedAt: new Date().toISOString() }
			});

		return { message: isActive ? 'Bell diaktifkan' : 'Bell dinonaktifkan' };
	}
};
