import { urutanNama } from '$lib/server/urutan-nama';
import db from '$lib/server/db';
import { resolveSekolahAcademicContext } from '$lib/server/db/academic';
import {
	tableEkstrakurikuler,
	tableEkstrakurikulerTujuan,
	tableKelas
} from '$lib/server/db/schema';
import { writeAoaToBuffer } from '$lib/utils/excel.js';
import { and, asc, eq, inArray, or } from 'drizzle-orm';
import { cookieNames } from '$lib/utils';
import { canAccessKelas } from '$lib/server/kelas-akses';
import { isAdminUser } from '../../../pengguna/permissions';

export async function GET({ cookies, locals }) {
	if (!locals.user) {
		return new Response(JSON.stringify({ fail: 'Silakan login terlebih dahulu.' }), {
			status: 401
		});
	}
	const sekolahId = locals.sekolah?.id ?? null;
	if (!sekolahId) {
		return new Response(JSON.stringify({ fail: 'Sekolah aktif tidak ditemukan.' }), {
			status: 401
		});
	}

	const kelasIdCookie = cookies.get(cookieNames.ACTIVE_KELAS_ID) || null;
	const kelasId = kelasIdCookie && kelasIdCookie !== 'semua' ? Number(kelasIdCookie) : null;
	if (!kelasId || !Number.isFinite(kelasId)) {
		return new Response(JSON.stringify({ fail: 'Pilih kelas aktif terlebih dahulu.' }), {
			status: 400
		});
	}

	const activeSemesterId =
		locals.activeSemesterId ?? (await resolveSekolahAcademicContext(sekolahId)).activeSemesterId;
	const kelasRow = await db.query.tableKelas.findFirst({
		columns: { id: true, nama: true, semesterId: true },
		where: and(
			eq(tableKelas.id, kelasId),
			eq(tableKelas.sekolahId, sekolahId),
			activeSemesterId ? eq(tableKelas.semesterId, activeSemesterId) : undefined
		)
	});
	if (!kelasRow) {
		return new Response(JSON.stringify({ fail: 'Kelas tidak ditemukan pada semester aktif.' }), {
			status: 404
		});
	}
	if (!isAdminUser(locals.user) && !(await canAccessKelas(locals.user, sekolahId, kelasId))) {
		return new Response(JSON.stringify({ fail: 'Anda tidak berwenang mengekspor kelas ini.' }), {
			status: 403
		});
	}

	const ekstraRows = await db
		.select({ id: tableEkstrakurikuler.id, nama: tableEkstrakurikuler.nama })
		.from(tableEkstrakurikuler)
		.innerJoin(tableKelas, eq(tableEkstrakurikuler.kelasId, tableKelas.id))
		.where(
			and(
				eq(tableKelas.sekolahId, sekolahId),
				eq(tableKelas.semesterId, kelasRow.semesterId),
				or(eq(tableEkstrakurikuler.kelasId, kelasId), eq(tableEkstrakurikuler.semuaKelas, 1))
			)
		)
		.orderBy(...urutanNama(tableEkstrakurikuler));

	const tujuanRows = ekstraRows.length
		? await db.query.tableEkstrakurikulerTujuan.findMany({
				where: inArray(
					tableEkstrakurikulerTujuan.ekstrakurikulerId,
					ekstraRows.map((e) => e.id)
				),
				orderBy: [
					asc(tableEkstrakurikulerTujuan.ekstrakurikulerId),
					asc(tableEkstrakurikulerTujuan.id)
				]
			})
		: [];

	const header = ['Ekstrakurikuler', 'Tujuan'];

	const ekstraOrder = ekstraRows.map((e) => ({ id: e.id, nama: e.nama }));
	const tujuanByEkstra = new Map<number, Array<{ deskripsi: string }>>();
	for (const tujuan of tujuanRows) {
		const list = tujuanByEkstra.get(tujuan.ekstrakurikulerId) ?? [];
		list.push({ deskripsi: tujuan.deskripsi ?? '' });
		tujuanByEkstra.set(tujuan.ekstrakurikulerId, list);
	}

	const rows: Array<Array<string>> = [header];
	for (const e of ekstraOrder) {
		const entries = tujuanByEkstra.get(e.id) ?? [];
		if (entries.length === 0) {
			rows.push([e.nama, '']);
			continue;
		}
		let first = true;
		for (const entry of entries) {
			if (first) {
				rows.push([e.nama, entry.deskripsi || '']);
				first = false;
				continue;
			}
			rows.push(['', entry.deskripsi || '']);
		}
	}

	const buffer = await writeAoaToBuffer(rows);

	const kelasLabel = kelasRow.nama || `kelas-${kelasId}`;
	const safeLabel = kelasLabel
		.replace(/[\\/:*?"<>|]+/g, '')
		.replace(/\s+/g, '')
		.trim();
	const filename = `ekstrakurikuler-${safeLabel}.xlsx`;

	return new Response(Buffer.from(buffer), {
		status: 200,
		headers: {
			'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
			'Content-Disposition': `attachment; filename="${filename}"`
		}
	});
}
