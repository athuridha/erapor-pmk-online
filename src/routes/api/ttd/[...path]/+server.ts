import { error } from '@sveltejs/kit';
import { eq } from 'drizzle-orm';
import type { RequestHandler } from './$types';
import db from '$lib/server/db';
import { tablePegawai } from '$lib/server/db/schema';
import { personSignatureDataUrl, readSignatureFile } from '$lib/server/ttd';
import { isFullAdmin } from '../../../pengguna/permissions';

const PERSON_REL = /^pegawai\/(\d+)\.png$/;
const GURU_REL = /^guru\/(\d+)_[A-Za-z0-9._-]+\.png$/;
const TAMU_REL = /^tamu\/[A-Za-z0-9._-]+\.png$/;

export const GET: RequestHandler = async ({ locals, params }) => {
	const rel = params.path ?? '';

	if (!rel || rel.includes('..') || rel.includes('\\')) {
		throw error(400, 'Invalid path');
	}

	const person = PERSON_REL.exec(rel);
	const guru = GURU_REL.exec(rel);
	const tamu = TAMU_REL.exec(rel);

	if (!person && !guru && !tamu) {
		throw error(404, 'Not found');
	}

	// Guru & pegawai signatures are staff data scoped to active sekolah.
	if (person || guru) {
		if (!locals.user) {
			throw error(401, 'Unauthorized');
		}
		const pegawaiId = Number((person ?? guru)![1]);
		if (!isFullAdmin(locals.user)) {
			const sekolahId = locals.sekolah?.id ?? null;
			const pegawai = await db.query.tablePegawai.findFirst({
				columns: { id: true, sekolahId: true },
				where: eq(tablePegawai.id, pegawaiId)
			});
			if (!pegawai || !sekolahId || pegawai.sekolahId !== sekolahId) {
				throw error(403, 'Forbidden');
			}
		}
	}

	// Tanda tangan kepala sekolah/wali kelas/guru disimpan di database; berkas
	// lama (kalau masih ada) tetap dilayani di bawah.
	if (person) {
		const dataUrl = await personSignatureDataUrl(Number(person[1]));
		if (dataUrl?.startsWith('data:image/')) {
			const base64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
			const buf = Buffer.from(base64, 'base64');
			if (buf.length) {
				return new Response(new Uint8Array(buf), {
					headers: {
						'Content-Type': 'image/png',
						// Nama berkas tetap, jadi jangan di-cache selamanya: tanda
						// tangan bisa diganti kapan saja dari halaman /tanda-tangan.
						'Cache-Control': 'private, no-cache',
						'X-Content-Type-Options': 'nosniff'
					}
				});
			}
		}
	}

	const buf = await readSignatureFile(rel);
	if (!buf) throw error(404, 'Not found');

	return new Response(new Uint8Array(buf), {
		headers: {
			'Content-Type': 'image/png',
			'Cache-Control': 'private, max-age=31536000, immutable',
			'X-Content-Type-Options': 'nosniff'
		}
	});
};
