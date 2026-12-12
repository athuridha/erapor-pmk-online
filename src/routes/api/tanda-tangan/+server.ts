import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import db from '$lib/server/db';
import { ensureProgramUnggulanSchema } from '$lib/server/db/ensure-program-unggulan';
import {
	tableKelas,
	tablePegawai,
	tableProgramUnggulan,
	tableSekolah
} from '$lib/server/db/schema';
import { and, eq, inArray, isNotNull } from 'drizzle-orm';
import { deletePersonSignature, hasPersonSignature, savePersonSignature } from '$lib/server/ttd';
import { isAdminUser } from '../../pengguna/permissions';

const MAX_REQUEST_BYTES = 1_400_000;
const MAX_SIGNATURE_DATA_URL_CHARS = 'data:image/png;base64,'.length + 4 * Math.ceil(1_000_000 / 3);

class RequestTooLargeError extends Error {}

async function readBoundedJson(request: Request): Promise<unknown> {
	const contentLength = request.headers.get('content-length');
	if (contentLength && Number(contentLength) > MAX_REQUEST_BYTES) {
		throw new RequestTooLargeError();
	}
	const reader = request.body?.getReader();
	if (!reader) throw new Error('Isi permintaan kosong.');
	const chunks: Uint8Array[] = [];
	let totalBytes = 0;
	try {
		while (true) {
			const { done, value } = await reader.read();
			if (done) break;
			totalBytes += value.byteLength;
			if (totalBytes > MAX_REQUEST_BYTES) throw new RequestTooLargeError();
			chunks.push(value);
		}
	} catch (cause) {
		await reader.cancel().catch(() => {});
		throw cause;
	} finally {
		reader.releaseLock();
	}

	const bytes = new Uint8Array(totalBytes);
	let offset = 0;
	for (const chunk of chunks) {
		bytes.set(chunk, offset);
		offset += chunk.byteLength;
	}
	return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) as unknown;
}

/**
 * Unggah tanda tangan kepala sekolah & wali kelas.
 *
 * Setiap orang punya satu tanda tangan (PNG transparan) yang disimpan di
 * folder data, lalu dipakai di dokumen cetak (rapor, piagam, berita acara).
 *
 * siapa boleh mengunggah:
 * - admin / kepala sekolah: untuk siapa saja di sekolahnya,
 * - wali kelas: hanya untuk dirinya sendiri.
 */
export const POST: RequestHandler = async ({ request, locals }) => {
	const user = locals.user;
	if (!user) {
		return json({ message: 'Silakan masuk terlebih dahulu.' }, { status: 401 });
	}

	const sekolahId = locals.sekolah?.id ?? null;
	if (!sekolahId) {
		return json({ message: 'Data sekolah aktif tidak ditemukan.' }, { status: 400 });
	}

	let body: unknown;
	try {
		body = await readBoundedJson(request);
	} catch (cause) {
		if (cause instanceof RequestTooLargeError) {
			return json({ message: 'Ukuran tanda tangan melebihi batas 1 MB.' }, { status: 413 });
		}
		return json({ message: 'Format permintaan tidak dikenali.' }, { status: 400 });
	}
	if (!body || typeof body !== 'object' || Array.isArray(body)) {
		return json({ message: 'Format permintaan tidak dikenali.' }, { status: 400 });
	}
	const payload = body as { pegawaiId?: number; tandaTangan?: string | null };
	if (
		typeof payload.tandaTangan === 'string' &&
		payload.tandaTangan.length > MAX_SIGNATURE_DATA_URL_CHARS
	) {
		return json({ message: 'Ukuran tanda tangan melebihi batas 1 MB.' }, { status: 413 });
	}

	const pegawaiId = Number(payload.pegawaiId);
	if (!Number.isInteger(pegawaiId) || pegawaiId <= 0) {
		return json({ message: 'Data penandatangan tidak valid.' }, { status: 400 });
	}

	const admin = isAdminUser(user);

	// Non-admin hanya boleh mengunggah tanda tangannya sendiri (pegawaiId cocok).
	if (!admin) {
		const pegawaiIdSendiri = (user as { pegawaiId?: number | null }).pegawaiId ?? null;
		if (!pegawaiIdSendiri || pegawaiIdSendiri !== pegawaiId) {
			return json(
				{ message: 'Hanya tanda tangan Anda sendiri yang bisa diunggah.' },
				{ status: 403 }
			);
		}
	}

	const pegawai = await db.query.tablePegawai.findFirst({
		columns: { id: true, sekolahId: true },
		where: eq(tablePegawai.id, pegawaiId)
	});
	if (!pegawai) {
		return json({ message: 'Data pegawai tidak ditemukan.' }, { status: 404 });
	}
	if (pegawai.sekolahId !== sekolahId) {
		return json(
			{ message: 'Tanda tangan hanya bisa diunggah untuk pegawai sekolah ini.' },
			{ status: 403 }
		);
	}

	const dataUrl = payload.tandaTangan;
	try {
		if (typeof dataUrl === 'string' && dataUrl.trim()) {
			await savePersonSignature(pegawaiId, dataUrl.trim());
		} else {
			await deletePersonSignature(pegawaiId);
		}
	} catch (error) {
		console.error('[tanda-tangan] gagal menyimpan tanda tangan:', error);
		return json(
			{
				message:
					error instanceof Error
						? error.message
						: 'Gagal menyimpan tanda tangan. Gunakan gambar PNG.'
			},
			{ status: 400 }
		);
	}

	return json({
		success: true,
		pegawaiId,
		hasSignature: await hasPersonSignature(pegawaiId)
	});
};

/** Daftar penandatangan (kepala sekolah + wali kelas) beserta status tandatangannya. */
export const GET: RequestHandler = async ({ locals }) => {
	const user = locals.user;
	if (!user) {
		return json({ message: 'Silakan masuk terlebih dahulu.' }, { status: 401 });
	}

	const sekolahId = locals.sekolah?.id ?? null;
	if (!sekolahId) {
		return json({ message: 'Data sekolah aktif tidak ditemukan.' }, { status: 400 });
	}

	const admin = isAdminUser(user);
	const pegawaiIdSendiri = (user as { pegawaiId?: number | null }).pegawaiId ?? null;
	if (!admin && !pegawaiIdSendiri) {
		return json({ message: 'Anda tidak memiliki akses ke tanda tangan.' }, { status: 403 });
	}

	await ensureProgramUnggulanSchema();
	const [sekolah, kelasRows, programRows] = await Promise.all([
		db.query.tableSekolah.findFirst({
			columns: { kepalaSekolahId: true },
			where: eq(tableSekolah.id, sekolahId)
		}),
		db.query.tableKelas.findMany({
			columns: { id: true, nama: true, waliKelasId: true },
			where: eq(tableKelas.sekolahId, sekolahId)
		}),
		db.query.tableProgramUnggulan.findMany({
			columns: { id: true, nama: true, guruPegawaiId: true },
			where: and(
				eq(tableProgramUnggulan.sekolahId, sekolahId),
				isNotNull(tableProgramUnggulan.guruPegawaiId)
			)
		})
	]);

	const waliIds = [
		...new Set(
			kelasRows
				.map((kelas) => kelas.waliKelasId)
				.filter((value): value is number => typeof value === 'number')
		)
	];
	const guruProgramIds = [
		...new Set(
			programRows
				.map((prog) => prog.guruPegawaiId)
				.filter((value): value is number => typeof value === 'number')
		)
	];
	const semuaId = admin
		? [
				...new Set([
					...(sekolah?.kepalaSekolahId ? [sekolah.kepalaSekolahId] : []),
					...waliIds,
					...guruProgramIds
				])
			]
		: pegawaiIdSendiri
			? [pegawaiIdSendiri]
			: [];

	const pegawaiRows = semuaId.length
		? await db.query.tablePegawai.findMany({
				columns: { id: true, nama: true, nip: true },
				where: and(inArray(tablePegawai.id, semuaId), eq(tablePegawai.sekolahId, sekolahId))
			})
		: [];

	const penandatangan = await Promise.all(
		pegawaiRows.map(async (pegawai) => {
			const kelasMilik = [
				...new Set(
					kelasRows.filter((kelas) => kelas.waliKelasId === pegawai.id).map((kelas) => kelas.nama)
				)
			];
			const programMilik = [
				...new Set(
					programRows.filter((prog) => prog.guruPegawaiId === pegawai.id).map((prog) => prog.nama)
				)
			];
			const peran =
				sekolah?.kepalaSekolahId === pegawai.id
					? 'Kepala Sekolah'
					: kelasMilik.length > 0
						? 'Wali Kelas'
						: programMilik.length > 0
							? 'Guru Program Unggulan'
							: 'Guru';
			return {
				pegawaiId: pegawai.id,
				nama: pegawai.nama,
				nip: pegawai.nip,
				peran,
				kelas: kelasMilik,
				programUnggulan: programMilik,
				hasSignature: await hasPersonSignature(pegawai.id)
			};
		})
	);

	return json({ penandatangan });
};
