/**
 * Cache data master ber-TTL + tag.
 *
 * Data yang jarang berubah (tahun ajaran, semester, kelas, mapel, pegawai,
 * konfigurasi nilai sekolah) tidak boleh dibaca ulang dari D1 pada setiap
 * request: setiap pembacaan menagih baris ter-scan.
 *
 * Catatan penting untuk deployment Vercel: cache ini hidup di memori proses,
 * jadi hilang saat function dingin. Itu memang disengaja — fungsinya menyerap
 * pembacaan berulang dalam satu instance, bukan menyimpan lintas instance.
 * Jangan mengandalkannya untuk konsistensi; invalidasikan lewat tag setiap
 * kali data master berubah.
 */

type Entry = { value: unknown; expiresAt: number };

const store = new Map<string, Entry>();

const DEFAULT_TTL_MS = 60_000;

export function cacheGet<T>(key: string): T | undefined {
	const hit = store.get(key);
	if (!hit) return undefined;
	if (hit.expiresAt <= Date.now()) {
		store.delete(key);
		return undefined;
	}
	return hit.value as T;
}

export function cacheSet(key: string, value: unknown, ttlMs = DEFAULT_TTL_MS) {
	store.set(key, { value, expiresAt: Date.now() + ttlMs });
}

/**
 * Baca lewat cache. Key dibentuk `tag:identitas`, sehingga `invalidateCache(tag)`
 * cukup menghapus seluruh entri bertag sama tanpa melacak key satu per satu.
 */
export async function cached<T>(
	key: string,
	loader: () => Promise<T>,
	ttlMs = DEFAULT_TTL_MS
): Promise<T> {
	const hit = cacheGet<T>(key);
	if (hit !== undefined) return hit;
	const value = await loader();
	cacheSet(key, value, ttlMs);
	return value;
}

/** Hapus semua entri yang key-nya diawali `tag:`, atau seluruh cache bila kosong. */
export function invalidateCache(tag?: string) {
	if (tag == null) {
		store.clear();
		return;
	}
	const prefix = `${tag}:`;
	for (const key of store.keys()) {
		if (key.startsWith(prefix)) store.delete(key);
	}
}

/** Tag cache yang dipakai aplikasi. Ubah data di satu area → hapus tag terkait. */
export const CACHE_TAGS = {
	akademik: 'akademik',
	kelas: 'kelas',
	mapel: 'mapel',
	pegawai: 'pegawai',
	konfigurasi: 'konfigurasi',
	ringkasan: 'ringkasan'
} as const;

/** Bersihkan seluruh cache data master (dipakai setelah impor/restore database). */
export function invalidateAllMasterCache() {
	store.clear();
}

export function cacheStats() {
	return { size: store.size, keys: [...store.keys()] };
}
