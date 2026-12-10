import db from '$lib/server/db';
import { resolveSekolahAcademicContext } from '$lib/server/db/academic';
import { tableKelas, tableKokurikuler } from '$lib/server/db/schema';
import {
	profilPelajarPancasilaDimensionLabelByKey,
	type DimensiProfilLulusanKey
} from '$lib/statics';
import { writeAoaToBuffer } from '$lib/utils/excel.js';
import { and, asc, eq } from 'drizzle-orm';
import { cookieNames } from '$lib/utils';
import { canAccessKelas } from '$lib/server/kelas-akses';
import { isAdminUser } from '../../../pengguna/permissions';

export async function GET({ cookies, url, locals }) {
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

	const kelasIdParam = Number(url.searchParams.get('kelas_id'));
	const kelasIdCookie = cookies.get(cookieNames.ACTIVE_KELAS_ID) || null;
	const kelasId =
		Number.isInteger(kelasIdParam) && kelasIdParam > 0
			? kelasIdParam
			: kelasIdCookie && kelasIdCookie !== 'semua'
				? Number(kelasIdCookie)
				: null;
	if (!kelasId || !Number.isFinite(kelasId)) {
		return new Response(JSON.stringify({ fail: 'Pilih satu kelas terlebih dahulu.' }), {
			status: 400
		});
	}

	const activeSemesterId =
		locals.activeSemesterId ?? (await resolveSekolahAcademicContext(sekolahId)).activeSemesterId;
	const kelasRow = await db.query.tableKelas.findFirst({
		columns: { id: true, nama: true },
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

	const kokurikulerRows = await db.query.tableKokurikuler.findMany({
		where: eq(tableKokurikuler.kelasId, kelasId),
		orderBy: asc(tableKokurikuler.kode)
	});

	const header = ['Kode', 'Dimensi', 'Kegiatan'];

	const rows: Array<Array<string>> = [header];
	for (const item of kokurikulerRows) {
		const dims = Array.isArray(item.dimensi) ? (item.dimensi as DimensiProfilLulusanKey[]) : [];
		const dimensiLabel = dims
			.map((key) => profilPelajarPancasilaDimensionLabelByKey[key] ?? key)
			.join(', ');
		rows.push([item.kode, dimensiLabel, item.tujuan ?? '']);
	}

	const buffer = await writeAoaToBuffer(rows);

	const kelasLabel = kelasRow.nama || `kelas-${kelasId}`;
	const safeLabel = kelasLabel
		.replace(/[\\/:*?"<>|]+/g, '')
		.replace(/\s+/g, '')
		.trim();
	const filename = `kokurikuler-${safeLabel}.xlsx`;

	return new Response(Buffer.from(buffer), {
		status: 200,
		headers: {
			'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
			'Content-Disposition': `attachment; filename="${filename}"`
		}
	});
}
