import fs from 'node:fs/promises';
import path from 'node:path';
import { and, eq, like, sql } from 'drizzle-orm';
import db from '$lib/server/db';
import { dataRoot } from '$lib/server/data-dirs';
import {
	deleteBlobFile,
	isBlobEnabled,
	isBlobUrl,
	readBlobFile,
	shouldStoreInBlob,
	uploadBlobFile
} from '$lib/server/blob-storage';
import { tableBukuTamu, tablePegawai } from '$lib/server/db/schema';

export type TtdKategori = 'tamu' | 'pegawai';

// Signatures are stored as transparent PNG files under <root>/ttd/<kategori>/,
// alongside the other user data (database, uploads, dinas-luar).
const DATA_DIR = path.join(dataRoot(), 'ttd');

const SAFE_REL = /^[a-z]+\/[A-Za-z0-9._-]+$/;
const SAFE_NAME = /^[A-Za-z0-9._-]+$/;
const DATA_URL_PREFIX = 'data:image/png;base64,';
const MAX_SIGNATURE_BYTES = 1_000_000;
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function parsePngDataUrl(dataUrl: string): Buffer | null {
	if (!dataUrl.startsWith(DATA_URL_PREFIX)) return null;
	const encoded = dataUrl.slice(DATA_URL_PREFIX.length);
	if (
		!encoded ||
		!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(encoded)
	) {
		return null;
	}
	const buffer = Buffer.from(encoded, 'base64');
	if (
		buffer.length < PNG_SIGNATURE.length ||
		buffer.length > MAX_SIGNATURE_BYTES ||
		!buffer.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE)
	) {
		return null;
	}
	return buffer;
}

export function isDataUrlSignature(value: string): boolean {
	return value.startsWith('data:image/');
}

function safeRelPath(relPath: string): string | null {
	if (!relPath || relPath.includes('..') || relPath.includes('\\')) return null;
	if (!SAFE_REL.test(relPath)) return null;
	return relPath;
}

/**
 * Write a data-URL PNG to data/ttd/<kategori>/<filename>.
 * Returns the relative path to store in the DB.
 */
export async function saveSignatureFile(
	kategori: TtdKategori,
	filename: string,
	dataUrl: string
): Promise<string> {
	if (!SAFE_NAME.test(filename)) {
		throw new Error('Nama file tanda tangan tidak valid.');
	}
	const buf = parsePngDataUrl(dataUrl);
	if (!buf) throw new Error('Format tanda tangan PNG tidak valid atau melebihi batas ukuran.');
	const relPath = `${kategori}/${filename}`;
	if (shouldStoreInBlob('private')) {
		await uploadBlobFile(`ttd/${relPath}`, buf, 'image/png', {
			access: 'private',
			addRandomSuffix: false,
			allowOverwrite: true
		});
		return relPath;
	}
	const dir = path.join(DATA_DIR, kategori);
	await fs.mkdir(dir, { recursive: true });
	await fs.writeFile(path.join(dir, filename), buf);
	return relPath;
}

export async function readSignatureFile(relPath: string): Promise<Buffer | null> {
	if (isBlobUrl(relPath)) {
		const blob = await readBlobFile(relPath);
		return blob?.data ?? null;
	}
	const safe = safeRelPath(relPath);
	if (!safe) return null;
	if (isBlobEnabled('private')) {
		const blob = await readBlobFile(`ttd/${safe}`, 'private');
		if (blob?.data.length) return blob.data;
	}
	if (isBlobEnabled()) {
		const blob = await readBlobFile(`ttd/${safe}`);
		if (blob?.data.length) return blob.data;
	}
	try {
		return await fs.readFile(path.join(DATA_DIR, safe));
	} catch {
		return null;
	}
}

export async function deleteSignatureFile(relPath: string): Promise<void> {
	if (isBlobUrl(relPath)) {
		await deleteBlobFile(relPath);
		return;
	}
	const safe = safeRelPath(relPath);
	if (!safe) return;
	if (isBlobEnabled('private')) {
		await deleteBlobFile(`ttd/${safe}`, 'private');
	}
	if (isBlobEnabled()) {
		await deleteBlobFile(`ttd/${safe}`);
	}
	await fs.rm(path.join(DATA_DIR, safe), { force: true }).catch(() => {});
}

/** Resolve a stored value (rel path or legacy data URL) into a data URL for PDF embedding. */
export async function signatureToDataUrl(value: string | null | undefined): Promise<string | null> {
	if (!value) return null;
	if (isDataUrlSignature(value)) {
		const data = parsePngDataUrl(value);
		return data ? `${DATA_URL_PREFIX}${data.toString('base64')}` : null;
	}
	const buf = await readSignatureFile(value);
	return buf && buf.length <= MAX_SIGNATURE_BYTES
		? `${DATA_URL_PREFIX}${buf.toString('base64')}`
		: null;
}

/**
 * Tanda tangan orang (kepala sekolah, wali kelas, guru).
 *
 * Isinya disimpan pada kolom `pegawai.tanda_tangan` di database (PNG data URL)
 * supaya ikut terbawa saat database di-backup atau dipindah ke komputer lain.
 * Berkas lama di `<root>/ttd/pegawai/<id>.png` masih dibaca sebagai cadangan dan
 * dipindahkan otomatis oleh `migratePersonSignaturesToDb()`.
 */
export function personSignatureRelPath(pegawaiId: number): string {
	return `pegawai/${pegawaiId}.png`;
}

/** Simpan tanda tangan pegawai (PNG transparan) ke database. */
export async function savePersonSignature(pegawaiId: number, dataUrl: string): Promise<string> {
	const buffer = parsePngDataUrl(dataUrl);
	if (!buffer) throw new Error('Format tanda tangan PNG tidak valid atau melebihi batas ukuran.');

	const previous = await readPersonSignature(pegawaiId);
	const source = shouldStoreInBlob('private')
		? (
				await uploadBlobFile(`ttd/pegawai/${pegawaiId}.png`, buffer, 'image/png', {
					access: 'private'
				})
			).url
		: `${DATA_URL_PREFIX}${buffer.toString('base64')}`;
	try {
		await db
			.update(tablePegawai)
			.set({ tandaTangan: source, updatedAt: new Date().toISOString() })
			.where(eq(tablePegawai.id, pegawaiId));
	} catch (cause) {
		if (isBlobUrl(source)) await deleteBlobFile(source);
		throw cause;
	}

	if (isBlobUrl(previous) && previous !== source) await deleteBlobFile(previous);
	// Berkas lama (kalau ada) tidak dipakai lagi supaya tidak ada dua sumber.
	await deleteSignatureFile(personSignatureRelPath(pegawaiId));

	return personSignatureRelPath(pegawaiId);
}

/** Hapus tanda tangan pegawai (dipakai saat admin/wali mengosongkan ulang). */
export async function deletePersonSignature(pegawaiId: number): Promise<void> {
	const previous = await readPersonSignature(pegawaiId);
	await db
		.update(tablePegawai)
		.set({ tandaTangan: null, updatedAt: new Date().toISOString() })
		.where(eq(tablePegawai.id, pegawaiId));
	if (isBlobUrl(previous)) await deleteBlobFile(previous);
	await deleteSignatureFile(personSignatureRelPath(pegawaiId));
}

async function readPersonSignature(pegawaiId: number): Promise<string | null> {
	try {
		const row = await db.query.tablePegawai.findFirst({
			columns: { tandaTangan: true },
			where: eq(tablePegawai.id, pegawaiId)
		});
		const stored = row?.tandaTangan?.trim();
		if (stored) return stored;
	} catch {
		// Kolom belum ada (database lama / impor) — pakai berkas cadangan.
	}
	return null;
}

/** Tanda tangan pegawai sebagai data URL (untuk ditampilkan atau ditempel di PDF). */
export async function personSignatureDataUrl(
	pegawaiId: number | null | undefined
): Promise<string | null> {
	if (!pegawaiId) return null;

	const stored = await readPersonSignature(pegawaiId);
	if (stored) return signatureToDataUrl(stored);
	return signatureToDataUrl(personSignatureRelPath(pegawaiId));
}

/** True bila pegawai sudah punya tanda tangan tersimpan. */
export async function hasPersonSignature(pegawaiId: number): Promise<boolean> {
	try {
		const signed = await db.query.tablePegawai.findFirst({
			columns: { id: true },
			where: and(eq(tablePegawai.id, pegawaiId), sql`trim(${tablePegawai.tandaTangan}) <> ''`)
		});
		if (signed) return true;
	} catch {
		// Legacy databases may still store signatures as files.
	}
	const buf = await readSignatureFile(personSignatureRelPath(pegawaiId));
	return Boolean(buf && buf.length > 0);
}

// One-time move of file-based person signatures into the database.
let personMigrated = false;

export async function migratePersonSignaturesToDb(): Promise<void> {
	if (personMigrated) return;
	personMigrated = true;

	try {
		const files = await fs.readdir(path.join(DATA_DIR, 'pegawai')).catch(() => [] as string[]);
		for (const file of files) {
			const match = /^(\d+)\.png$/.exec(file);
			if (!match) continue;
			const pegawaiId = Number(match[1]);

			const buf = await fs.readFile(path.join(DATA_DIR, 'pegawai', file)).catch(() => null);
			if (!buf?.length) continue;

			const pegawai = await db.query.tablePegawai.findFirst({
				columns: { id: true, tandaTangan: true },
				where: eq(tablePegawai.id, pegawaiId)
			});
			// Pegawai sudah tidak ada: berkas dibiarkan supaya tidak salah hapus.
			if (!pegawai) continue;

			if (!pegawai.tandaTangan?.trim()) {
				await db
					.update(tablePegawai)
					.set({ tandaTangan: `${DATA_URL_PREFIX}${buf.toString('base64')}` })
					.where(eq(tablePegawai.id, pegawaiId));
			}
			await fs.rm(path.join(DATA_DIR, 'pegawai', file), { force: true }).catch(() => {});
		}
	} catch (e) {
		console.warn('[ttd] failed to move person signatures into the database:', e);
	}
}

// One-time migration: move legacy inline data-URL signatures out of the DB into files.
let legacyMigrated = false;

async function tableExists(name: string): Promise<boolean> {
	const result = await db.$client.execute({
		sql: "SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?",
		args: [name]
	});
	return result.rows.length > 0;
}

export async function migrateLegacySignatures(): Promise<void> {
	if (legacyMigrated) return;

	try {
		if (await tableExists('buku_tamu')) {
			const tamuRows = await db.query.tableBukuTamu.findMany({
				columns: { id: true, tandaTangan: true },
				where: like(tableBukuTamu.tandaTangan, 'data:image%')
			});
			for (const row of tamuRows) {
				if (!row.tandaTangan) continue;
				const rel = await saveSignatureFile('tamu', `tamu_${row.id}.png`, row.tandaTangan);
				await db
					.update(tableBukuTamu)
					.set({ tandaTangan: rel })
					.where(eq(tableBukuTamu.id, row.id));
			}
		}
	} catch (e) {
		console.warn('[ttd] failed to migrate legacy signatures:', e);
		return;
	}

	legacyMigrated = true;
}
