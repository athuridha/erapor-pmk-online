// Penyimpan sementara berkas yang sudah dibaca.
//
// Pratinjau dan simpan adalah dua permintaan HTTP terpisah, sedangkan unggahan
// berkas tidak bisa dikirim ulang dari peramban. Isi berkas yang sudah diparse
// ditahan sebentar di memori supaya tombol Simpan tidak perlu minta unggah ulang.
// Aman karena aplikasi ini berjalan satu proses.

import { randomBytes } from 'node:crypto';
import type { WorkbookParse } from './parse';

type Simpanan = {
	sekolahId: number;
	userId: number;
	namaBerkas: string;
	parse: WorkbookParse;
	expiresAt: number;
};

const TTL_MS = 30 * 60 * 1000;
const MAKS_TOTAL = 20;
const MAKS_PER_PENGGUNA = 4;

const simpanan = new Map<string, Simpanan>();

function bersihkan(now = Date.now()) {
	for (const [token, entry] of simpanan) {
		if (entry.expiresAt <= now) simpanan.delete(token);
	}
}

/** Simpan pratinjau tanpa mengusir token milik pengguna lain. */
export function simpanBerkas(input: Omit<Simpanan, 'expiresAt'>): string | null {
	bersihkan();
	const milikPengguna = [...simpanan.entries()].filter(
		([, entry]) => entry.sekolahId === input.sekolahId && entry.userId === input.userId
	);
	if (milikPengguna.length >= MAKS_PER_PENGGUNA) {
		// If this user exceeded their own quota, only their oldest preview is evicted.
		const [tokenTertua] = milikPengguna[0];
		simpanan.delete(tokenTertua);
	}
	if (simpanan.size >= MAKS_TOTAL) return null;

	const token = randomBytes(16).toString('hex');
	simpanan.set(token, { ...input, expiresAt: Date.now() + TTL_MS });
	return token;
}

/** Ambil hanya kalau masih milik sekolah dan pengguna yang sama. */
export function ambilBerkas(token: string, sekolahId: number, userId: number): Simpanan | null {
	bersihkan();
	const entry = simpanan.get(token);
	if (!entry) return null;
	if (entry.sekolahId !== sekolahId || entry.userId !== userId) return null;
	// Consume synchronously before the caller reaches its next await. Parallel
	// submissions using the same preview token can therefore apply it only once.
	simpanan.delete(token);
	return entry;
}

export function hapusBerkas(token: string) {
	simpanan.delete(token);
}
