import db from '$lib/server/db';
import { invalidateAcademicCache } from '$lib/server/db/academic';
import {
	tableAlamat,
	tableAppMeta,
	tableKelas,
	tablePegawai,
	tableSekolah,
	tableSemester,
	tableTahunAjaran
} from '$lib/server/db/schema';
import { and, eq } from 'drizzle-orm';
import { tutwuriLogoDataUri, dataUriBytes } from '$lib/server/bundled-assets';

const BOOTSTRAP_META_KEY = 'bootstrap.ta_2025_2026_v1';

let ensuredDone = false;

export function resetSmkPratamaMulyaCache() {
	ensuredDone = false;
}

function readOfficialLogo(): Uint8Array | null {
	// Logo bawaan di-inline lewat bundle (bundled-assets) — bebas filesystem
	// saat runtime (dibutuhkan pada serverless Vercel).
	return dataUriBytes(tutwuriLogoDataUri);
}

async function tableExists(tableName: string): Promise<boolean> {
	const res = await db.$client.execute({
		sql: `SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?`,
		args: [tableName]
	});
	return (res.rows?.length ?? 0) > 0;
}

function toCount(res: { rows?: Array<Record<string, unknown> | unknown[]> }): number {
	const row = res.rows?.[0];
	if (!row) return 0;
	const raw = Array.isArray(row) ? row[0] : (row as Record<string, unknown>).cnt;
	return Number(raw ?? 0);
}

async function isTahunAjaranUnpopulated(
	sekolahId: number,
	tahunAjaranId: number,
	semesterIds: number[]
): Promise<boolean> {
	if (semesterIds.length === 0) return true;
	const semPlaceholders = semesterIds.map(() => '?').join(', ');

	const muridRes = await db.$client.execute({
		sql: `SELECT COUNT(*) AS cnt FROM murid WHERE sekolah_id = ? AND semester_id IN (${semPlaceholders})`,
		args: [sekolahId, ...semesterIds]
	});
	if (toCount(muridRes) > 0) return false;

	if (await tableExists('asesmen_sumatif')) {
		const sumatifRes = await db.$client.execute({
			sql: `SELECT COUNT(*) AS cnt FROM asesmen_sumatif s
				JOIN mata_pelajaran mp ON mp.id = s.mata_pelajaran_id
				JOIN kelas k ON k.id = mp.kelas_id
				WHERE k.sekolah_id = ? AND k.tahun_ajaran_id = ?`,
			args: [sekolahId, tahunAjaranId]
		});
		if (toCount(sumatifRes) > 0) return false;
	}

	if (await tableExists('asesmen_formatif')) {
		const formatifRes = await db.$client.execute({
			sql: `SELECT COUNT(*) AS cnt FROM asesmen_formatif f
				JOIN mata_pelajaran mp ON mp.id = f.mata_pelajaran_id
				JOIN kelas k ON k.id = mp.kelas_id
				WHERE k.sekolah_id = ? AND k.tahun_ajaran_id = ?`,
			args: [sekolahId, tahunAjaranId]
		});
		if (toCount(formatifRes) > 0) return false;
	}

	if (await tableExists('asesmen_kokurikuler')) {
		const kokurRes = await db.$client.execute({
			sql: `SELECT COUNT(*) AS cnt FROM asesmen_kokurikuler ak
				JOIN kokurikuler ko ON ko.id = ak.kokurikuler_id
				JOIN kelas k ON k.id = ko.kelas_id
				WHERE k.sekolah_id = ? AND k.tahun_ajaran_id = ?`,
			args: [sekolahId, tahunAjaranId]
		});
		if (toCount(kokurRes) > 0) return false;
	}

	if (await tableExists('asesmen_ekstrakurikuler')) {
		const ekstraRes = await db.$client.execute({
			sql: `SELECT COUNT(*) AS cnt FROM asesmen_ekstrakurikuler ae
				JOIN ekstrakurikuler e ON e.id = ae.ekstrakurikuler_id
				JOIN kelas k ON k.id = e.kelas_id
				WHERE k.sekolah_id = ? AND k.tahun_ajaran_id = ?`,
			args: [sekolahId, tahunAjaranId]
		});
		if (toCount(ekstraRes) > 0) return false;
	}

	return true;
}

async function ensureTahunAjaran2025And2026ForFreshSekolah(sekolahId: number, nowIso: string) {
	const [ta2025] = await db
		.insert(tableTahunAjaran)
		.values({
			sekolahId,
			nama: '2025/2026',
			tanggalMulai: '2025-07-14',
			tanggalSelesai: '2026-06-26',
			isAktif: true,
			createdAt: nowIso
		})
		.returning();

	await db.insert(tableSemester).values({
		tahunAjaranId: ta2025.id,
		tipe: 'ganjil',
		nama: 'Semester Ganjil',
		tanggalMulai: '2025-07-14',
		tanggalSelesai: '2025-12-20',
		tanggalMasuk: '2025-07-14',
		tanggalBagiRaport: '2025-12-19',
		isAktif: false,
		createdAt: nowIso
	});

	const [sem2025Genap] = await db
		.insert(tableSemester)
		.values({
			tahunAjaranId: ta2025.id,
			tipe: 'genap',
			nama: 'Semester Genap',
			tanggalMulai: '2026-01-05',
			tanggalSelesai: '2026-06-26',
			tanggalMasuk: '2026-01-05',
			tanggalBagiRaport: '2026-06-20',
			isAktif: true,
			createdAt: nowIso
		})
		.returning();

	const [ta2026] = await db
		.insert(tableTahunAjaran)
		.values({
			sekolahId,
			nama: '2026/2027',
			tanggalMulai: '2026-07-15',
			tanggalSelesai: '2027-06-25',
			isAktif: false,
			createdAt: nowIso
		})
		.returning();

	await db.insert(tableSemester).values({
		tahunAjaranId: ta2026.id,
		tipe: 'ganjil',
		nama: 'Semester Ganjil',
		tanggalMulai: '2026-07-15',
		tanggalSelesai: '2026-12-20',
		tanggalMasuk: '2026-07-15',
		tanggalBagiRaport: '2026-12-19',
		isAktif: false,
		createdAt: nowIso
	});

	await db.insert(tableSemester).values({
		tahunAjaranId: ta2026.id,
		tipe: 'genap',
		nama: 'Semester Genap',
		tanggalMulai: '2027-01-05',
		tanggalSelesai: '2027-06-25',
		tanggalMasuk: '2027-01-05',
		tanggalBagiRaport: '2027-06-20',
		isAktif: false,
		createdAt: nowIso
	});

	const existingKelas = await db.query.tableKelas.findFirst({
		where: eq(tableKelas.sekolahId, sekolahId)
	});
	if (!existingKelas) {
		await db.insert(tableKelas).values({
			sekolahId,
			tahunAjaranId: ta2025.id,
			semesterId: sem2025Genap.id,
			nama: 'X RPL 1',
			fase: 'Fase E',
			createdAt: nowIso
		});
	}
}

async function upgradeExistingSekolahTa2025(sekolahId: number, nowIso: string) {
	const existingTas = await db.query.tableTahunAjaran.findMany({
		where: eq(tableTahunAjaran.sekolahId, sekolahId),
		with: { semester: true }
	});

	if (existingTas.length === 0) {
		await ensureTahunAjaran2025And2026ForFreshSekolah(sekolahId, nowIso);
		invalidateAcademicCache(sekolahId);
		return;
	}

	const existing2025 = existingTas.find((t) => t.nama === '2025/2026') ?? null;
	const had2025Before = Boolean(existing2025);

	let ta2025Id = existing2025?.id ?? null;
	let hasGanjil2025 = Boolean(existing2025?.semester.some((s) => s.tipe === 'ganjil'));
	let hasGenap2025 = Boolean(existing2025?.semester.some((s) => s.tipe === 'genap'));

	if (!ta2025Id) {
		const [insertedTa2025] = await db
			.insert(tableTahunAjaran)
			.values({
				sekolahId,
				nama: '2025/2026',
				tanggalMulai: '2025-07-14',
				tanggalSelesai: '2026-06-26',
				isAktif: false,
				createdAt: nowIso
			})
			.returning();
		ta2025Id = insertedTa2025.id;
		hasGanjil2025 = false;
		hasGenap2025 = false;
	}

	if (!hasGanjil2025) {
		await db.insert(tableSemester).values({
			tahunAjaranId: ta2025Id,
			tipe: 'ganjil',
			nama: 'Semester Ganjil',
			tanggalMulai: '2025-07-14',
			tanggalSelesai: '2025-12-20',
			tanggalMasuk: '2025-07-14',
			tanggalBagiRaport: '2025-12-19',
			isAktif: false,
			createdAt: nowIso
		});
	}

	if (!hasGenap2025) {
		await db.insert(tableSemester).values({
			tahunAjaranId: ta2025Id,
			tipe: 'genap',
			nama: 'Semester Genap',
			tanggalMulai: '2026-01-05',
			tanggalSelesai: '2026-06-26',
			tanggalMasuk: '2026-01-05',
			tanggalBagiRaport: '2026-06-20',
			isAktif: false,
			createdAt: nowIso
		});
	}

	// Safe default activation (strict AND condition): only switch from unpopulated
	// default seed 2026/2027 Semester Ganjil to 2025/2026 Semester Genap.
	// Populated DBs in 2026/2027 or any other year are NEVER hijacked.
	const activeTa = existingTas.find((t) => t.isAktif) ?? null;
	const activeSem = activeTa?.semester.find((s) => s.isAktif) ?? null;
	const isSeed2026GanjilActive = activeTa?.nama === '2026/2027' && activeSem?.tipe === 'ganjil';

	if (!had2025Before && activeTa && isSeed2026GanjilActive) {
		const semIds2026 = activeTa.semester.map((s) => s.id);
		const unpopulated = await isTahunAjaranUnpopulated(sekolahId, activeTa.id, semIds2026);
		if (unpopulated) {
			const targetTa2025Id = ta2025Id;
			await db.transaction(async (tx) => {
				await tx
					.update(tableTahunAjaran)
					.set({ isAktif: false, updatedAt: nowIso })
					.where(eq(tableTahunAjaran.id, activeTa.id));
				await tx
					.update(tableSemester)
					.set({ isAktif: false, updatedAt: nowIso })
					.where(eq(tableSemester.tahunAjaranId, activeTa.id));
				await tx
					.update(tableTahunAjaran)
					.set({ isAktif: true, updatedAt: nowIso })
					.where(eq(tableTahunAjaran.id, targetTa2025Id));
				await tx
					.update(tableSemester)
					.set({ isAktif: false, updatedAt: nowIso })
					.where(
						and(eq(tableSemester.tahunAjaranId, targetTa2025Id), eq(tableSemester.tipe, 'ganjil'))
					);
				await tx
					.update(tableSemester)
					.set({ isAktif: true, updatedAt: nowIso })
					.where(
						and(eq(tableSemester.tahunAjaranId, targetTa2025Id), eq(tableSemester.tipe, 'genap'))
					);
			});
		}
	}

	invalidateAcademicCache(sekolahId);
}

/**
 * Memastikan profil dan master data awal SMK Pratama Mulya Karawang selalu tersedia
 * sehingga pengguna tidak perlu melakukan setup manual dari nol.
 */
export async function ensureSmkPratamaMulya() {
	if (ensuredDone) return;

	const nowIso = new Date().toISOString();

	await db.$client.execute(`
		CREATE TABLE IF NOT EXISTS app_meta (
			key TEXT PRIMARY KEY,
			value TEXT NOT NULL,
			created_at TEXT NOT NULL,
			updated_at TEXT
		)
	`);

	// Jika data sekolah sudah ada di database, jangan pernah menimpa nilai
	// identitas, alamat, NPSN, logo, maupun kepala sekolah agar perubahan
	// melalui /sekolah/form atau /cetak/kustomisasi tetap tersimpan permanen.
	let sekolah = await db.query.tableSekolah.findFirst();

	if (!sekolah) {
		const logo = readOfficialLogo();

		let alamat = await db.query.tableAlamat.findFirst();
		if (!alamat) {
			const [createdAlamat] = await db
				.insert(tableAlamat)
				.values({
					jalan: '',
					desa: 'Kutapohaci',
					kecamatan: 'Ciampel',
					kabupaten: 'Kabupaten Karawang',
					provinsi: 'Jawa Barat',
					kodePos: '41363',
					createdAt: nowIso
				})
				.returning();
			alamat = createdAlamat;
		}

		let kepalaSekolah = await db.query.tablePegawai.findFirst({
			where: eq(tablePegawai.nama, 'Dwi Yuni Nugrahayu, S.Pd, M.M')
		});
		if (!kepalaSekolah) {
			const [createdKepala] = await db
				.insert(tablePegawai)
				.values({
					nama: 'Dwi Yuni Nugrahayu, S.Pd, M.M',
					nip: '',
					createdAt: nowIso
				})
				.returning();
			kepalaSekolah = createdKepala;
		}

		const [createdSekolah] = await db
			.insert(tableSekolah)
			.values({
				nama: 'SMK Pratama Mulya Karawang',
				npsn: '69774545',
				jenjangPendidikan: 'sma',
				jenjangVariant: 'smk',
				naungan: 'kemendikbud',
				alamatId: alamat.id,
				kepalaSekolahId: kepalaSekolah.id,
				email: 'info@smkpratamamulya.sch.id',
				website: 'https://smkpratamamulya.sch.id',
				lokasiTandaTangan: 'Karawang',
				logo: logo ?? undefined,
				logoType: 'image/png',
				createdAt: nowIso
			})
			.returning();
		sekolah = createdSekolah;
	}

	const metaRow = await db.query.tableAppMeta.findFirst({
		where: eq(tableAppMeta.key, BOOTSTRAP_META_KEY)
	});

	if (metaRow?.value !== '1') {
		const allSekolah = await db.query.tableSekolah.findMany({ columns: { id: true } });
		for (const s of allSekolah) {
			await upgradeExistingSekolahTa2025(s.id, nowIso);
		}

		await db
			.insert(tableAppMeta)
			.values({
				key: BOOTSTRAP_META_KEY,
				value: '1',
				createdAt: nowIso,
				updatedAt: nowIso
			})
			.onConflictDoUpdate({
				target: tableAppMeta.key,
				set: { value: '1', updatedAt: nowIso }
			});
	} else {
		// Even after upgrade marker is set, if a school somehow has 0 academic years, seed safely.
		const existingTas = await db.query.tableTahunAjaran.findMany({
			where: eq(tableTahunAjaran.sekolahId, sekolah.id)
		});
		if (existingTas.length === 0) {
			await ensureTahunAjaran2025And2026ForFreshSekolah(sekolah.id, nowIso);
			invalidateAcademicCache(sekolah.id);
		}
	}

	ensuredDone = true;
}
