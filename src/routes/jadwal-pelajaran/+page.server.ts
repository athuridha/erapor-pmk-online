import db from '$lib/server/db';
import { resolveSekolahAcademicContext } from '$lib/server/db/academic';
import { queryInChunks } from '$lib/server/db/chunk';
import { ensureJadwalBellSchema } from '$lib/server/db/ensure-jadwal-bell';
import { ensurePresensiSettingsSchema } from '$lib/server/db/ensure-presensi-settings';
import {
	tableBellSettings,
	tableKegiatanCustom,
	tableJadwalPelajaran,
	tableKokurikuler,
	tableMataPelajaran,
	tableKelas,
	tablePresensiSettings,
	tableSekolah
} from '$lib/server/db/schema';
import { cookieNames } from '$lib/utils';
import { agamaMapelNames } from '$lib/statics';
import { and, desc, eq, inArray } from 'drizzle-orm';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals, cookies }) => {
	let sekolahId = locals.sekolah?.id;

	if (!sekolahId && locals.user) {
		const cookieSekolahId = Number(cookies.get(cookieNames.ACTIVE_SEKOLAH_ID) || '');
		if (cookieSekolahId) sekolahId = cookieSekolahId;
	}

	if (!sekolahId) {
		const firstSekolah = await db.query.tableSekolah.findFirst({
			columns: { id: true, nama: true }
		});
		if (!firstSekolah) {
			return {
				meta: { title: 'Jadwal Pelajaran' },
				namaSekolah: '',
				daftarKelas: [],
				bellSettings: null,
				kegiatanCustom: [],
				jadwalPelajaran: [],
				daftarKodeMapel: [],
				kodeMapelPerKelas: [],
				daftarKodeKokurikuler: [],
				hariSekolah: 6,
				hariSekolahCustom: null,
				jamPulang: '15:00'
			};
		}
		sekolahId = firstSekolah.id;
	}

	await ensureJadwalBellSchema();
	await ensurePresensiSettingsSchema();

	const sekolahRow = await db.query.tableSekolah.findFirst({
		columns: { id: true, nama: true },
		where: eq(tableSekolah.id, sekolahId)
	});

	const academicContext = await resolveSekolahAcademicContext(sekolahId);
	const activeSemesterId = academicContext.activeSemesterId;
	const activeTahunAjaranId = academicContext.activeTahunAjaranId;

	const [bellSettings, kegiatanCustom, presensiSettings, kelasRows] = await Promise.all([
		db.query.tableBellSettings.findFirst({
			where: eq(tableBellSettings.sekolahId, sekolahId)
		}),
		db.query.tableKegiatanCustom.findMany({
			where: eq(tableKegiatanCustom.sekolahId, sekolahId)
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
	]);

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
	const daftarKodeMapel = [...kodeSet].sort();
	const kodeMapelPerKelas = [...mapelByKelas.entries()].map(([kelasId, info]) => ({
		kelasId,
		namaKelas: info.namaKelas,
		kodeMapel: [...info.kodes].sort()
	}));

	const daftarKodeKokurikuler = daftarKokurikulerRows.map((k) => k.kode);

	return {
		meta: { title: 'Jadwal Pelajaran' },
		namaSekolah: sekolahRow?.nama ?? '',
		daftarKelas: kelasRows,
		bellSettings,
		kegiatanCustom,
		jadwalPelajaran,
		daftarKodeMapel,
		kodeMapelPerKelas,
		daftarKodeKokurikuler,
		hariSekolah,
		hariSekolahCustom,
		jamPulang
	};
};
