import { ensureBukuTamuSchema } from '$lib/server/db/ensure-buku-tamu';
import { tableBukuTamu } from '$lib/server/db/schema';
import db from '$lib/server/db';
import { resolveSekolahAcademicContext } from '$lib/server/db/academic';
import { and, eq } from 'drizzle-orm';
import { error, json } from '@sveltejs/kit';
import { deleteSignatureFile, saveSignatureFile } from '$lib/server/ttd';
import { isBukuTamuUnlocked, resolveBukuTamuSekolahId } from '$lib/server/buku-tamu-pass';
import { reservePublicRateLimit } from '$lib/server/public-rate-limit';
import type { RequestHandler } from './$types';
import { isAdminUser } from '../../pengguna/permissions';

const MAX_PUBLIC_BODY_BYTES = 1_500_000;
const MAX_PUBLIC_GUESTBOOK_POSTS = 60;
const PUBLIC_POST_WINDOW_MS = 10 * 60 * 1000;

async function readBoundedJson(request: Request): Promise<unknown> {
	const declaredBytes = Number(request.headers.get('content-length'));
	if (Number.isFinite(declaredBytes) && declaredBytes > MAX_PUBLIC_BODY_BYTES) {
		throw error(413, { message: 'Ukuran permintaan buku tamu melebihi batas.' });
	}
	const reader = request.body?.getReader();
	if (!reader) throw error(400, { message: 'Isi permintaan tidak valid.' });
	const decoder = new TextDecoder();
	let bytes = 0;
	let text = '';
	try {
		while (true) {
			const { done, value } = await reader.read();
			if (done) break;
			bytes += value.byteLength;
			if (bytes > MAX_PUBLIC_BODY_BYTES) {
				throw error(413, { message: 'Ukuran permintaan buku tamu melebihi batas.' });
			}
			text += decoder.decode(value, { stream: true });
		}
		text += decoder.decode();
		return JSON.parse(text) as unknown;
	} catch (cause) {
		await reader.cancel().catch(() => {});
		if (cause && typeof cause === 'object' && 'status' in cause) throw cause;
		throw error(400, { message: 'Format permintaan tidak valid.' });
	} finally {
		reader.releaseLock();
	}
}

function charCount(value: string): number {
	return Array.from(value).length;
}

async function resolveSekolahContext(sekolahId?: number) {
	let sid: number;
	if (sekolahId) {
		sid = sekolahId;
	} else {
		const sekolah = await db.query.tableSekolah.findFirst();
		if (!sekolah) throw error(500, { message: 'Belum ada data sekolah' });
		sid = sekolah.id;
	}

	const academicContext = await resolveSekolahAcademicContext(sid);
	return {
		sekolahId: sid,
		tahunAjaranId: academicContext.activeTahunAjaranId,
		semesterId: academicContext.activeSemesterId
	};
}

export const POST = (async ({ request, locals, cookies, getClientAddress }) => {
	const rateLimit = await reservePublicRateLimit(
		'buku-tamu-post',
		getClientAddress(),
		MAX_PUBLIC_GUESTBOOK_POSTS,
		PUBLIC_POST_WINDOW_MS
	);
	if (!rateLimit.allowed) {
		throw error(429, {
			message: 'Terlalu banyak pengiriman buku tamu. Coba lagi dalam 10 menit.'
		});
	}

	await ensureBukuTamuSchema();

	// Enforce the passkey gate (if configured) on direct API submissions too.
	const sekolahId = await resolveBukuTamuSekolahId(locals.sekolah?.id);
	if (sekolahId && !(await isBukuTamuUnlocked(cookies, sekolahId))) {
		throw error(403, { message: 'Passkey buku tamu diperlukan untuk mengisi buku tamu.' });
	}

	const parsedBody = await readBoundedJson(request);
	const body =
		parsedBody && typeof parsedBody === 'object' && !Array.isArray(parsedBody)
			? (parsedBody as Record<string, unknown>)
			: {};
	const { nama, asalInstansi, nip, keperluan, pesanKesan, tandaTangan } = body ?? {};

	const trimmedNama = typeof nama === 'string' ? nama.trim() : '';
	const trimmedAsal = typeof asalInstansi === 'string' ? asalInstansi.trim() : '';
	const trimmedKeperluan = typeof keperluan === 'string' ? keperluan.trim() : '';

	if (!trimmedNama) {
		throw error(400, { message: 'Nama wajib diisi' });
	}
	if (!trimmedAsal) {
		throw error(400, { message: 'Asal/Instansi wajib diisi' });
	}
	if (!trimmedKeperluan) {
		throw error(400, { message: 'Keperluan wajib diisi' });
	}
	if (
		charCount(trimmedNama) > 120 ||
		charCount(trimmedAsal) > 180 ||
		charCount(trimmedKeperluan) > 1000 ||
		(typeof nip === 'string' && charCount(nip.trim()) > 40) ||
		(typeof pesanKesan === 'string' && charCount(pesanKesan.trim()) > 2000)
	) {
		throw error(400, { message: 'Panjang salah satu isian buku tamu melebihi batas.' });
	}

	const ctx = await resolveSekolahContext(locals.sekolah?.id);

	const rawTandaTangan =
		typeof tandaTangan === 'string' && tandaTangan.trim() ? tandaTangan.trim() : null;
	let storedSignature: string | null = null;
	if (rawTandaTangan) {
		try {
			storedSignature = await saveSignatureFile(
				'tamu',
				`tamu_${Date.now()}_${Math.random().toString(36).slice(2, 8)}.png`,
				rawTandaTangan
			);
		} catch (cause) {
			throw error(400, {
				message:
					cause instanceof Error
						? cause.message
						: 'Tanda tangan harus berupa gambar PNG yang valid.'
			});
		}
	}

	try {
		await db.insert(tableBukuTamu).values({
			...ctx,
			nama: trimmedNama,
			asalInstansi: trimmedAsal,
			nip: typeof nip === 'string' && nip.trim() ? nip.trim() : null,
			keperluan: trimmedKeperluan,
			pesanKesan: typeof pesanKesan === 'string' && pesanKesan.trim() ? pesanKesan.trim() : null,
			tandaTangan: storedSignature
		});
	} catch (e) {
		// Don't leave an orphan file behind if the DB insert fails.
		if (storedSignature) {
			await deleteSignatureFile(storedSignature);
		}
		throw e;
	}

	return json({ message: 'Buku tamu berhasil disimpan. Terima kasih!' });
}) satisfies RequestHandler;

export const DELETE = (async ({ url, locals }) => {
	if (!locals.user || !isAdminUser(locals.user)) {
		throw error(403, { message: 'Hanya admin yang dapat menghapus data' });
	}
	const sekolahId = locals.sekolah?.id;
	if (!sekolahId) {
		throw error(401, { message: 'Sekolah aktif tidak ditemukan' });
	}

	await ensureBukuTamuSchema();

	const idParam = url.searchParams.get('id');
	const id = Number(idParam);
	if (!Number.isInteger(id) || id <= 0) {
		throw error(400, { message: 'ID tidak valid' });
	}

	const existing = await db.query.tableBukuTamu.findFirst({
		columns: { id: true, tandaTangan: true },
		where: and(eq(tableBukuTamu.id, id), eq(tableBukuTamu.sekolahId, sekolahId))
	});
	if (!existing) {
		throw error(404, { message: 'Data tamu tidak ditemukan' });
	}

	await db
		.delete(tableBukuTamu)
		.where(and(eq(tableBukuTamu.id, id), eq(tableBukuTamu.sekolahId, sekolahId)));

	// Legacy data-URL values are skipped by deleteSignatureFile (invalid rel path).
	if (existing?.tandaTangan) {
		await deleteSignatureFile(existing.tandaTangan);
	}

	return json({ message: 'Data tamu berhasil dihapus' });
}) satisfies RequestHandler;
