import { ensureDefaultAdmin } from '$lib/server/auth';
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
import { ensureAuditLogSchema } from './ensure-audit-log';
import { ensurePerformaIndexSchema } from './ensure-performa-index';
import { ensureRekapSchema } from './ensure-rekap';
import { ensureKepalaSekolahAccounts } from '$lib/server/kepala-sekolah';
import { ensurePegawaiConsolidation } from '$lib/server/pengguna-consolidation';
import { ensureAiSettingsSchema } from './ensure-ai-settings';
import { ensureUserAiSettingsSchema } from './ensure-user-ai-settings';
import { ensureBukuTamuSettingsSchema } from './ensure-buku-tamu-settings';
import { ensureCoreSchema } from './ensure-core-schema';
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
import { resetEnsuredSchemas } from './ensure-helper';

let startupEnsuresDone = false;
let startupPromise: Promise<void> | null = null;

/**
 * Apply the startup schema/bootstrap migrations. Idempotent: runs only once per
 * process unless `resetStartupEnsures()` is called first (e.g. after importing
 * an older database file so the imported DB is migrated too).
 */
export async function runStartupEnsures() {
	if (startupEnsuresDone) return;
	if (startupPromise) return startupPromise;
	startupPromise = runStartupEnsuresInternal().finally(() => {
		startupPromise = null;
	});
	return startupPromise;
}

async function runStartupEnsuresInternal() {
	if (startupEnsuresDone) return;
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
	startupEnsuresDone = true;
}

/** Reset the bootstrap cache so `runStartupEnsures()` re-runs against the current DB. */
export function resetStartupEnsures() {
	startupEnsuresDone = false;
	resetEnsuredSchemas();
	resetSmkPratamaMulyaCache();
}
