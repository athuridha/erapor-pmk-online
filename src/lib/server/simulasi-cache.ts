export interface SimAbsensiEntry {
	muridId: number;
	mataPelajaranId: number | null;
	waktu: string;
}

export interface SimKetidakhadiranEntry {
	muridId: number;
	tanggal: string;
	keterangan: string | null;
	keteranganPulang: string | null;
	mataPelajaranId: number | null;
	updatedAt: string;
}

const CACHE_TTL = 30 * 60 * 1000;
const MAX_CACHE_ENTRIES = 500;

interface SimCacheEntry {
	absensi: Map<string, SimAbsensiEntry[]>;
	ketidakhadiran: Map<string, SimKetidakhadiranEntry>;
	createdAt: number;
}

const cache = new Map<string, SimCacheEntry>();

function cacheKey(
	authUserId: number,
	sekolahId: number,
	kelasId: number,
	tanggal: string,
	simHari: string | null | undefined,
	simJam: string | null | undefined
): string {
	return `${authUserId}:${sekolahId}:${kelasId}:${tanggal}:${(simHari ?? '').toLowerCase()}:${simJam ?? ''}`;
}

function pruneCache(now: number) {
	for (const [key, entry] of cache) {
		if (now - entry.createdAt > CACHE_TTL) cache.delete(key);
	}
}

function getExisting(
	authUserId: number,
	sekolahId: number,
	kelasId: number,
	tanggal: string,
	simHari?: string | null,
	simJam?: string | null
): SimCacheEntry | null {
	const now = Date.now();
	pruneCache(now);
	return cache.get(cacheKey(authUserId, sekolahId, kelasId, tanggal, simHari, simJam)) ?? null;
}

function getOrCreate(
	authUserId: number,
	sekolahId: number,
	kelasId: number,
	tanggal: string,
	simHari?: string | null,
	simJam?: string | null
): SimCacheEntry {
	const now = Date.now();
	pruneCache(now);
	const key = cacheKey(authUserId, sekolahId, kelasId, tanggal, simHari, simJam);
	let entry = cache.get(key);
	if (!entry) {
		if (cache.size >= MAX_CACHE_ENTRIES) {
			const oldestKey = cache.keys().next().value;
			if (oldestKey !== undefined) cache.delete(oldestKey);
		}
		entry = { absensi: new Map(), ketidakhadiran: new Map(), createdAt: now };
		cache.set(key, entry);
	}
	return entry;
}

function absKey(muridId: number, mataPelajaranId: number | null): string {
	return `${muridId}:${mataPelajaranId ?? ''}`;
}

export function simWriteAbsensi(
	authUserId: number,
	sekolahId: number,
	kelasId: number,
	tanggal: string,
	muridId: number,
	mataPelajaranId: number | null,
	simHari?: string | null,
	simJam?: string | null
) {
	const entry = getOrCreate(authUserId, sekolahId, kelasId, tanggal, simHari, simJam);
	const key = absKey(muridId, mataPelajaranId);
	const list = entry.absensi.get(key) ?? [];
	list.push({ muridId, mataPelajaranId, waktu: new Date().toISOString() });
	entry.absensi.set(key, list);
}

export function simDeleteAbsensi(
	authUserId: number,
	sekolahId: number,
	kelasId: number,
	tanggal: string,
	muridIds: number[],
	mataPelajaranId?: number | null,
	simHari?: string | null,
	simJam?: string | null
) {
	const entry = getExisting(authUserId, sekolahId, kelasId, tanggal, simHari, simJam);
	if (!entry) return;
	for (const mid of muridIds) {
		entry.absensi.delete(absKey(mid, mataPelajaranId ?? null));
	}
}

export function simWriteKetidakhadiran(
	authUserId: number,
	sekolahId: number,
	kelasId: number,
	tanggal: string,
	muridId: number,
	keterangan: string | null,
	mataPelajaranId: number | null,
	simHari?: string | null,
	simJam?: string | null,
	keteranganPulang?: string | null
) {
	const entry = getOrCreate(authUserId, sekolahId, kelasId, tanggal, simHari, simJam);
	const key = absKey(muridId, mataPelajaranId);
	entry.ketidakhadiran.set(key, {
		muridId,
		tanggal,
		keterangan,
		keteranganPulang: keteranganPulang ?? null,
		mataPelajaranId,
		updatedAt: new Date().toISOString()
	});
}

export function simDeleteKetidakhadiran(
	authUserId: number,
	sekolahId: number,
	kelasId: number,
	tanggal: string,
	muridId: number,
	mataPelajaranId?: number | null,
	simHari?: string | null,
	simJam?: string | null
) {
	const entry = getExisting(authUserId, sekolahId, kelasId, tanggal, simHari, simJam);
	if (!entry) return;
	entry.ketidakhadiran.delete(absKey(muridId, mataPelajaranId ?? null));
}

export function simGetAbsensi(
	authUserId: number,
	sekolahId: number,
	kelasId: number,
	tanggal: string,
	simHari?: string | null,
	simJam?: string | null
): SimAbsensiEntry[] {
	const entry = getExisting(authUserId, sekolahId, kelasId, tanggal, simHari, simJam);
	if (!entry) return [];
	const result: SimAbsensiEntry[] = [];
	for (const list of entry.absensi.values()) result.push(...list);
	return result;
}

export function simGetKetidakhadiran(
	authUserId: number,
	sekolahId: number,
	kelasId: number,
	tanggal: string,
	simHari?: string | null,
	simJam?: string | null
): SimKetidakhadiranEntry[] {
	const entry = getExisting(authUserId, sekolahId, kelasId, tanggal, simHari, simJam);
	return entry ? Array.from(entry.ketidakhadiran.values()) : [];
}

export function simClear(
	authUserId: number,
	sekolahId: number,
	kelasId: number,
	tanggal: string,
	simHari?: string | null,
	simJam?: string | null
) {
	const key = cacheKey(authUserId, sekolahId, kelasId, tanggal, simHari, simJam);
	cache.delete(key);
}
