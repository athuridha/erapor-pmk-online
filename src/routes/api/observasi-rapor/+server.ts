import { createHash } from 'node:crypto';
import { and, asc, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import { error, json } from '@sveltejs/kit';
import { catatAudit } from '$lib/admin/audit.server';
import db from '$lib/server/db';
import {
	tableKelas as kelas,
	tableKunciNilai as lock,
	tableMataPelajaran as mp,
	tableTeknikPenilaian as teknik,
	tableTujuanPembelajaran as tp,
	tablePegawai as guru
} from '$lib/server/db/schema';
import { filterMapelDiampu } from '$lib/server/kelas-akses';
import { detectCharacterObservations } from '$lib/server/observasi-rapor';
import { isAuthorizedUser } from '../../pengguna/permissions';
import type { RequestHandler } from './$types';

const headers = { 'cache-control': 'private, no-store' };

export const POST: RequestHandler = async ({ locals, request }) => {
	const { user, sekolah, activeSemesterId } = locals;
	if (
		!user ||
		!sekolah ||
		!activeSemesterId ||
		locals.impersonator ||
		user.mustChangePassword ||
		!['user', 'wali_kelas', 'admin'].includes(user.type) ||
		!isAuthorizedUser(['input_nilai_asesmen_sumatif'], user)
	)
		error(403, 'Akses penilaian diperlukan.');
	const admin = user.type === 'admin';
	const assignment = admin ? undefined : filterMapelDiampu(user);
	if (!admin && !assignment) error(403, 'Mapel tidak tersedia.');
	const body = await request.json().catch(() => null);
	if (body?.semesterId !== activeSemesterId || body?.sekolahId !== sekolah.id)
		error(409, 'Sekolah atau semester aktif berubah. Muat ulang halaman.');
	const sekolahId = sekolah.id;
	const semesterId = activeSemesterId;

	async function visibleGoals(runner: Pick<typeof db, 'select'>, ids?: number[]) {
		const rows = await runner
			.select({
				id: tp.id,
				mapelId: mp.id,
				mapel: mp.nama,
				kelas: kelas.nama,
				pengampu: guru.nama,
				lingkup: tp.lingkupMateri,
				deskripsi: tp.deskripsi,
				teknikId: teknik.id,
				updatedAt: tp.updatedAt
			})
			.from(tp)
			.innerJoin(mp, eq(tp.mataPelajaranId, mp.id))
			.innerJoin(kelas, eq(mp.kelasId, kelas.id))
			.innerJoin(teknik, eq(tp.teknikPenilaianId, teknik.id))
			.leftJoin(guru, and(eq(mp.pengampuId, guru.id), eq(guru.sekolahId, sekolahId)))
			.leftJoin(lock, eq(lock.mataPelajaranId, mp.id))
			.where(
				and(
					assignment,
					eq(kelas.sekolahId, sekolahId),
					eq(teknik.sekolahId, sekolahId),
					eq(kelas.semesterId, semesterId),
					eq(mp.kategori, 'intrakurikuler'),
					isNull(lock.id),
					eq(tp.jenisAsesmen, 'formatif'),
					or(
						eq(sql`upper(trim(${teknik.singkatan}))`, 'OB'),
						eq(sql`lower(trim(${teknik.nama}))`, 'observasi')
					),
					eq(tp.deskripsiDiRapor, true),
					ids ? inArray(tp.id, ids) : undefined
				)
			)
			.orderBy(asc(kelas.nama), asc(mp.nama), asc(tp.id));
		return rows.map((row) => {
			const revision = createHash('sha256').update(JSON.stringify(row)).digest('hex');
			return {
				id: row.id,
				kelas: row.kelas,
				mapel: row.mapel,
				pengampu: admin ? row.pengampu : null,
				lingkup: row.lingkup,
				deskripsi: row.deskripsi,
				revision
			};
		});
	}

	if (body.action === 'periksa') {
		const goals = await visibleGoals(db);
		return json(await detectCharacterObservations(sekolah.id, goals), { headers });
	}
	if (
		body.action !== 'sembunyikan' ||
		!Array.isArray(body.items) ||
		!body.items.length ||
		body.items.length > 80
	)
		error(400, 'Pilih maksimal 80 TP sekali simpan.');
	const revisions = new Map<number, string>();
	for (const item of body.items) {
		if (
			!Number.isSafeInteger(item?.id) ||
			item.id <= 0 ||
			typeof item.revision !== 'string' ||
			revisions.has(item.id)
		)
			error(400, 'Pilihan TP tidak valid.');
		revisions.set(item.id, item.revision);
	}
	const ids = [...revisions.keys()];
	// Re-check teacher, term, lock and the exact text reviewed inside the write transaction.
	await db.transaction(async (tx) => {
		const current = await visibleGoals(tx, ids);
		if (current.length !== ids.length || current.some((r) => revisions.get(r.id) !== r.revision))
			error(409, 'TP telah berubah atau dikunci. Buka Penilaian untuk meninjau ulang.');
		await tx
			.update(tp)
			.set({ deskripsiDiRapor: false, updatedAt: new Date().toISOString() })
			.where(inArray(tp.id, ids));
	});
	await catatAudit({
		sekolahId: sekolah.id,
		userId: user.id,
		aktor: user.username,
		aksi: 'update',
		entitas: 'tujuan_pembelajaran',
		ringkasan: 'Sembunyikan deskripsi ' + ids.length + ' TP observasi dari rapor',
		detail: { ids }
	});
	return json({ saved: ids.length }, { headers });
};
