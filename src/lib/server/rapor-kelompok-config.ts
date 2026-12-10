import db from '$lib/server/db';
import { tableAppMeta } from '$lib/server/db/schema';
import { eq } from 'drizzle-orm';
import { cached, invalidateCache } from '$lib/server/cache';

/**
 * Urutan & huruf kelompok rapor per sekolah.
 *
 * Format rapor Dapodik memakai penomoran kelompok tetap (A. UMUM, B. KEJURUAN,
 * C. MATA PELAJARAN PILIHAN, ...). Tanpa pengaturan ini, huruf ditentukan
 * otomatis dari urutan kelompok, sehingga menyisipkan satu kelompok baru
 * menggeser huruf kelompok lain dan format tidak lagi sama dengan Dapodik.
 *
 * Disimpan sebagai JSON di `app_meta` key `rapor.kelompok.<sekolahId>`:
 *   [{ "label": "UMUM", "order": 1, "letter": "A" }, ...]
 */

import {
	terapkanKelompokConfig,
	normKelompokLabel,
	type KelompokRaporConfig,
	type KelompokRaporConfigEntry
} from '$lib/rapor-kelompok';

export type { KelompokRaporConfig, KelompokRaporConfigEntry };
export { terapkanKelompokConfig, normKelompokLabel as normKelompokLabel };

const EMPTY: KelompokRaporConfig = { entries: [], hidden: [] };

function metaKey(sekolahId: number) {
	return `rapor.kelompok.${sekolahId}`;
}

function norm(value: string) {
	return value
		.trim()
		.toLowerCase()
		.replace(/^kelompok\s+/i, '')
		.replace(/\s+/g, ' ');
}

function bersihkanLabel(value: unknown): string | null {
	if (typeof value !== 'string') return null;
	const trimmed = value.trim();
	return trimmed ? trimmed.slice(0, 120) : null;
}

/** Normalisasi input mentah dari form/JSON menjadi konfigurasi yang valid. */
export function normalisasiKelompokConfig(input: unknown): KelompokRaporConfig {
	if (!input || typeof input !== 'object') return EMPTY;
	const raw = input as { entries?: unknown; hidden?: unknown };

	const entries: KelompokRaporConfigEntry[] = [];
	const terpakai = new Set<string>();
	if (Array.isArray(raw.entries)) {
		for (const item of raw.entries) {
			if (!item || typeof item !== 'object') continue;
			const row = item as Record<string, unknown>;
			const label = bersihkanLabel(row.label);
			if (!label) continue;
			const keyRaw = typeof row.key === 'string' ? row.key.trim().slice(0, 80) : '';
			// Satu kelompok hanya boleh punya satu baris: pakai key bila ada.
			const dedupe = keyRaw ? `key:${keyRaw.toLowerCase()}` : `label:${norm(label)}`;
			if (terpakai.has(dedupe)) continue;
			terpakai.add(dedupe);

			const orderNum = Number(row.order);
			const letterRaw = typeof row.letter === 'string' ? row.letter.trim().toUpperCase() : '';
			entries.push({
				key: keyRaw || undefined,
				label,
				order: Number.isFinite(orderNum) && orderNum > 0 ? Math.floor(orderNum) : 999,
				// Satu huruf saja agar kolom nomor rapor tetap rapi.
				letter: /^[A-Z]$/.test(letterRaw) ? letterRaw : ''
			});
		}
	}

	const hidden: string[] = [];
	if (Array.isArray(raw.hidden)) {
		for (const item of raw.hidden) {
			const label = bersihkanLabel(item);
			if (label) hidden.push(label);
		}
	}

	entries.sort((a, b) => a.order - b.order || a.label.localeCompare(b.label, 'id'));
	return { entries, hidden };
}

export async function loadKelompokRaporConfig(sekolahId: number): Promise<KelompokRaporConfig> {
	if (!Number.isInteger(sekolahId) || sekolahId <= 0) return EMPTY;
	return cached(`kelompok-rapor:${sekolahId}`, async () => {
		try {
			const row = await db.query.tableAppMeta.findFirst({
				where: eq(tableAppMeta.key, metaKey(sekolahId))
			});
			if (!row?.value) return EMPTY;
			return normalisasiKelompokConfig(JSON.parse(row.value));
		} catch {
			// Tabel app_meta belum ada atau JSON rusak: pakai default.
			return EMPTY;
		}
	});
}

export async function simpanKelompokRaporConfig(
	sekolahId: number,
	input: unknown
): Promise<KelompokRaporConfig> {
	const config = normalisasiKelompokConfig(input);
	const timestamp = new Date().toISOString();
	await db
		.insert(tableAppMeta)
		.values({ key: metaKey(sekolahId), value: JSON.stringify(config), updatedAt: timestamp })
		.onConflictDoUpdate({
			target: tableAppMeta.key,
			set: { value: JSON.stringify(config), updatedAt: timestamp }
		});
	invalidateCache('kelompok-rapor');
	return config;
}

/**
 * Terapkan konfigurasi ke hasil pengelompokan.
 *
 * Kelompok yang tidak terdaftar di konfigurasi tetap tampil memakai urutan
 * bawaan, ditaruh setelah kelompok yang diatur. Huruf hanya ditimpa bila admin
 * mengisinya; selain itu tetap berurutan otomatis.
 */
