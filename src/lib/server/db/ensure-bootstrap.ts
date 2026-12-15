import { createHash, randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { and, eq } from 'drizzle-orm';
import { ensureDefaultAdmin } from '$lib/server/auth';
import { invalidateAllMasterCache } from '$lib/server/cache';
import db from './index';
import { tableAppMeta } from './schema';
import { ensureSmkPratamaMulya, resetSmkPratamaMulyaCache } from './ensure-smk-pratama-mulya';
import { ensureAcademicModulesSchema } from './ensure-academic-modules';
import { ensureAbsensiSchema } from './ensure-absensi';
import { ensureAsesmenEkstrakurikulerSchema } from './ensure-asesmen-ekstrakurikuler';
import { ensureKunciNilaiSchema } from './ensure-kunci-nilai';
import { ensureEkstrakurikulerSchema } from './ensure-ekstrakurikuler';
import { ensureAsesmenFormatifSchema } from './ensure-asesmen-formatif';
import { ensureKokurikulerSchema } from './ensure-kokurikuler';
import { ensureAsesmenKokurikulerSchema } from './ensure-asesmen-kokurikuler';
import { ensureAsesmenSumatifSchema } from './ensure-asesmen-sumatif';
import { ensureBukuTamuSchema } from './ensure-buku-tamu';
import { ensureCatatanWaliSchema } from './ensure-catatan-wali';
import { ensureDinasLuarSchema } from './ensure-dinas-luar';
import { ensureJurnalMengajarSchema } from './ensure-jurnal-mengajar';
import { ensureKetidakhadiranHarianSchema } from './ensure-ketidakhadiran-harian';
import { ensureKetidakhadiranRaporSchema } from './ensure-ketidakhadiran-rapor';
import { ensurePegawaiTtdSchema } from './ensure-pegawai-ttd';
import { ensurePegawaiProfilSchema } from './ensure-pegawai-profil';
import { ensurePegawaiNikSchema } from './ensure-pegawai-nik';
import { ensureMuridArsipSchema } from './ensure-murid-arsip';
import { ensureSppdSchema } from './ensure-sppd';
import { ensurePortalOrangtuaSchema } from './ensure-portal-orangtua';
import { ensurePortalRaporSchema } from './ensure-portal-rapor';
import { ensureRaporHistory } from './ensure-rapor-history';
import { ensureAuditLogSchema } from './ensure-audit-log';
import { ensurePerformaIndexSchema } from './ensure-performa-index';
import { ensureRekapSchema } from './ensure-rekap';
import { ensureKepalaSekolahAccounts } from '$lib/server/kepala-sekolah';
import { ensurePegawaiConsolidation } from '$lib/server/pengguna-consolidation';
import { ensureAiSettingsSchema } from './ensure-ai-settings';
import { ensureUserAiSettingsSchema } from './ensure-user-ai-settings';
import { ensureBukuTamuSettingsSchema } from './ensure-buku-tamu-settings';
import { ensureAppMetaSchema, ensureCoreSchema } from './ensure-core-schema';
import { ensureDataCleanup } from './ensure-data-cleanup';
import { ensureJurusanSchema, backfillJurusanDariKelas } from './ensure-jurusan';
import { ensureDapodikSchema } from './ensure-dapodik';
import { ensureJadwalBellSchema } from './ensure-jadwal-bell';
import { ensureLoginAttemptsSchema } from './ensure-login-attempts';
import { ensurePermissionMigration } from './ensure-permission-migration';
import { ensurePresensiSettingsSchema } from './ensure-presensi-settings';
import { ensureEkspansiModulSchema } from './ensure-ekspansi-modul';
import { ensureTeknikPenilaianSchema } from './ensure-teknik-penilaian';
import { ensureMataPelajaranKategoriSchema } from './ensure-mata-pelajaran-kategori';
import { ensureProgramUnggulanSchema } from './ensure-program-unggulan';
import { markStartupSchemaReady, resetEnsuredSchemas } from './ensure-helper';

const migrationSources = import.meta.glob<string>(
	['./schema.ts', './ensure-*.ts', '../kepala-sekolah.ts', '../pengguna-consolidation.ts'],
	{ eager: true, query: '?raw', import: 'default' }
);
const schemaVersion = createHash('sha256')
	.update(
		JSON.stringify(
			Object.keys(migrationSources)
				.sort()
				.map((file) => [file, migrationSources[file].replace(/\r\n/g, '\n')])
		)
	)
	.digest('hex');
const SCHEMA_VERSION_KEY = `schema.bootstrap.version:${schemaVersion}`;
const LEASE_MS = 5 * 60_000;

let startupEnsuresDone = false;
let startupPromise: Promise<void> | null = null;
let forceStartupEnsures = false;

/**
 * Apply the startup schema/bootstrap migrations. Idempotent: runs only once per
 * process unless `resetStartupEnsures()` is called first (e.g. after importing
 * an older database file so the imported DB is migrated too).
 */
export async function runStartupEnsures() {
	if (startupEnsuresDone) return;
	if (startupPromise) return startupPromise;
	startupPromise = ensureCurrentSchema()
		.then(() => {
			markStartupSchemaReady();
			startupEnsuresDone = true;
			forceStartupEnsures = false;
		})
		.finally(() => {
			startupPromise = null;
		});
	return startupPromise;
}

async function readSchemaVersion(): Promise<string | undefined> {
	try {
		const marker = await db.query.tableAppMeta.findFirst({
			columns: { value: true },
			where: eq(tableAppMeta.key, SCHEMA_VERSION_KEY)
		});
		return marker?.value;
	} catch (error) {
		const cause = error instanceof Error ? error.cause : undefined;
		if (!/no such table:\s*(?:main\.)?app_meta\b/i.test(`${error} ${cause ?? ''}`)) throw error;
		await ensureAppMetaSchema();
		return undefined;
	}
}

async function ensureCurrentSchema() {
	let force = forceStartupEnsures;
	while (true) {
		const version = await readSchemaVersion();
		if (!force && version === schemaVersion) return;
		const now = Date.now();
		const activeLease = version?.startsWith('running:') && Number(version.split(':')[1]) > now;
		if (activeLease) {
			force = false;
			await delay(1000);
			continue;
		}

		const lease = `running:${now + LEASE_MS}:${randomUUID()}`;
		const timestamp = new Date(now).toISOString();
		const insert = db
			.insert(tableAppMeta)
			.values({ key: SCHEMA_VERSION_KEY, value: lease, createdAt: timestamp });
		const claim =
			version === undefined
				? insert.onConflictDoNothing()
				: insert.onConflictDoUpdate({
						target: tableAppMeta.key,
						set: { value: lease, updatedAt: timestamp },
						setWhere: eq(tableAppMeta.value, version)
					});
		const [claimed] = await claim.returning({ key: tableAppMeta.key });
		if (!claimed) {
			force = false;
			await delay(1000);
			continue;
		}

		const ownsLease = and(eq(tableAppMeta.key, SCHEMA_VERSION_KEY), eq(tableAppMeta.value, lease));
		try {
			await applyStartupEnsures();
			const [completed] = await db
				.update(tableAppMeta)
				.set({ value: schemaVersion, updatedAt: new Date().toISOString() })
				.where(ownsLease)
				.returning({ key: tableAppMeta.key });
			if (!completed) throw new Error('Database startup migration lease expired');
			invalidateAllMasterCache();
			return;
		} catch (error) {
			await db
				.delete(tableAppMeta)
				.where(ownsLease)
				.catch(() => {});
			resetEnsuredSchemas();
			throw error;
		}
	}
}

async function applyStartupEnsures() {
	await ensureCoreSchema();
	await ensureJurusanSchema();
	// Kolom tanda tangan pegawai (database lama) + pindahkan berkas lama ke DB.
	await ensurePegawaiTtdSchema();
	await ensurePegawaiProfilSchema();
	await ensurePegawaiNikSchema();
	await ensureMuridArsipSchema();
	await ensureAcademicModulesSchema();
	await ensureJadwalBellSchema();
	await ensurePresensiSettingsSchema();
	await ensureEkspansiModulSchema();
	await ensureProgramUnggulanSchema();
	await ensureTeknikPenilaianSchema();
	await ensureMataPelajaranKategoriSchema();
	await ensureLoginAttemptsSchema();
	await ensureBukuTamuSettingsSchema();
	await ensureAiSettingsSchema();
	await ensureUserAiSettingsSchema();
	await ensureDapodikSchema();
	// Tabel fitur akademik yang sebelumnya hanya di-ensure per-route — daftarkan di
	// sini agar DB segar/reset selalu punya skema lengkap tanpa perlu `pnpm db:push`.
	await ensureAbsensiSchema();
	await ensureAsesmenFormatifSchema();
	await ensureKokurikulerSchema();
	await ensureAsesmenKokurikulerSchema();
	await ensureAsesmenSumatifSchema();
	await ensureAsesmenEkstrakurikulerSchema();
	await ensureKunciNilaiSchema();
	await ensureEkstrakurikulerSchema();
	await ensureBukuTamuSchema();
	await ensureCatatanWaliSchema();
	await ensureDinasLuarSchema();
	await ensureJurnalMengajarSchema();
	await ensureKetidakhadiranHarianSchema();
	await ensureKetidakhadiranRaporSchema();
	await ensureSppdSchema();
	await ensurePortalOrangtuaSchema();
	await ensurePortalRaporSchema();
	await ensureRaporHistory();
	await ensureAuditLogSchema();
	await ensureRekapSchema();
	await ensurePerformaIndexSchema();
	await ensureDefaultAdmin();
	await ensurePermissionMigration();
	await ensureKepalaSekolahAccounts();
	await ensureSmkPratamaMulya();
	await backfillJurusanDariKelas({ force: true });
	// Pembersihan data uji + normalisasi (fase, NIP placeholder, alamat sekolah
	// ganda, index unik NIK/NIP). Dijalankan SETELAH seed agar nilai bawaan
	// ensureSmkPratamaMulya tidak menimpa hasil normalisasi.
	await ensureDataCleanup();
	// Dedup pegawai + pembuatan/promosi akun wali kelas. Dahulu dipicu dari load
	// halaman /pengguna (efek samping GET); kini cukup sekali per proses di sini.
	await ensurePegawaiConsolidation();
}

/** Reset the bootstrap cache so `runStartupEnsures()` re-runs against the current DB. */
export function resetStartupEnsures({ force = true } = {}) {
	startupEnsuresDone = false;
	forceStartupEnsures = force;
	resetEnsuredSchemas();
	resetSmkPratamaMulyaCache();
}
