import db from '$lib/server/db';
import { resolveKelompokByKey } from '$lib/server/intrakurikuler-kelompok';
import { normMapelName } from '$lib/server/dapodik';
import { tableMataPelajaran, tableTujuanPembelajaran, tableKelas } from '$lib/server/db/schema';
import { writeAoaToBuffer } from '$lib/utils/excel.js';
import { and, asc, eq, inArray } from 'drizzle-orm';
import { cookieNames } from '$lib/utils';
import { pksVariantNames } from '$lib/statics';
import { canAccessKelas } from '$lib/server/kelas-akses';
import { getAksesMapelUser } from '$lib/server/mapel-access';
import { isAdminUser } from '../../../pengguna/permissions';

const HIDDEN_VARIANT_NAMES = new Set<string>([...pksVariantNames]);

export async function GET({ cookies, locals, url }) {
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
	const kelasIdParam = Number(url.searchParams.get('kelas_id') ?? '');
	const groupKey = url.searchParams.get('kelompok')?.trim() || null;

	let targetKelasIds: number[] = [];
	let kelasLabel = 'mapel';

	if (Number.isInteger(kelasIdParam) && kelasIdParam > 0) {
		const kelasRow = await db.query.tableKelas.findFirst({
			columns: { id: true, nama: true },
			where: and(eq(tableKelas.id, kelasIdParam), eq(tableKelas.sekolahId, sekolahId))
		});
		if (!kelasRow) {
			return new Response(JSON.stringify({ fail: 'Kelas tidak ditemukan di sekolah aktif.' }), {
				status: 404
			});
		}
		targetKelasIds = [kelasRow.id];
		kelasLabel = kelasRow.nama || `kelas-${kelasRow.id}`;
	} else if (groupKey) {
		const group = await resolveKelompokByKey(sekolahId, groupKey);
		if (group) {
			targetKelasIds = group.kelasIds;
			kelasLabel = group.jurusan
				? `Kelas${group.tingkatLabel}-${group.jurusan}`
				: `Kelas${group.tingkatLabel}`;
		}
	}

	if (!targetKelasIds.length) {
		const kelasIdCookie = cookies.get(cookieNames.ACTIVE_KELAS_ID) || null;
		const kelasId = kelasIdCookie && kelasIdCookie !== 'semua' ? Number(kelasIdCookie) : null;
		if (!kelasId || !Number.isFinite(kelasId)) {
			return new Response(
				JSON.stringify({ fail: 'Pilih kelompok kelas atau kelas aktif terlebih dahulu.' }),
				{ status: 400 }
			);
		}
		const kelasRow = await db.query.tableKelas.findFirst({
			columns: { id: true, nama: true },
			where: and(eq(tableKelas.id, kelasId), eq(tableKelas.sekolahId, sekolahId))
		});
		if (!kelasRow) {
			return new Response(JSON.stringify({ fail: 'Kelas tidak ditemukan di sekolah aktif.' }), {
				status: 404
			});
		}
		targetKelasIds = [kelasId];
		kelasLabel = kelasRow.nama || `kelas-${kelasId}`;
	}

	if (!isAdminUser(locals.user)) {
		const allowed: number[] = [];
		for (const kId of targetKelasIds) {
			if (await canAccessKelas(locals.user, sekolahId, kId)) allowed.push(kId);
		}
		targetKelasIds = allowed;
		if (!targetKelasIds.length) {
			return new Response(JSON.stringify({ fail: 'Anda tidak berwenang mengekspor kelas ini.' }), {
				status: 403
			});
		}
	}

	const rawMapelRows = await db.query.tableMataPelajaran.findMany({
		where: and(
			inArray(tableMataPelajaran.kelasId, targetKelasIds),
			eq(tableMataPelajaran.kategori, 'intrakurikuler')
		),
		orderBy: [asc(tableMataPelajaran.jenis), asc(tableMataPelajaran.nama)]
	});
	const aksesMapel = !isAdminUser(locals.user)
		? await getAksesMapelUser(
				{
					id: locals.user.id,
					pegawaiId: locals.user.pegawaiId,
					mataPelajaranId: locals.user.mataPelajaranId
				},
				null,
				{ sekolahId }
			)
		: null;

	// Deduplicate across parallel classes while preferring the first class in the group.
	const primaryKelasId = targetKelasIds[0];
	rawMapelRows.sort((a, b) => {
		const aPrimary = a.kelasId === primaryKelasId ? 0 : 1;
		const bPrimary = b.kelasId === primaryKelasId ? 0 : 1;
		return aPrimary - bPrimary || a.id - b.id;
	});
	const seenNames = new Set<string>();
	const mapelRows: typeof rawMapelRows = [];
	for (const row of rawMapelRows) {
		if (
			aksesMapel &&
			!aksesMapel.ids.has(row.id) &&
			!aksesMapel.names.has((row.nama ?? '').trim().toLowerCase())
		) {
			continue;
		}
		if (HIDDEN_VARIANT_NAMES.has(row.nama)) continue;
		const key = normMapelName(row.nama);
		if (seenNames.has(key)) continue;
		seenNames.add(key);
		mapelRows.push(row);
	}

	const tpRows = mapelRows.length
		? await db.query.tableTujuanPembelajaran.findMany({
				where: and(
					inArray(
						tableTujuanPembelajaran.mataPelajaranId,
						mapelRows.map((m) => m.id)
					),
					eq(tableTujuanPembelajaran.jenisAsesmen, 'formatif')
				),
				orderBy: [asc(tableTujuanPembelajaran.mataPelajaranId), asc(tableTujuanPembelajaran.id)]
			})
		: [];

	// include Kode column between Mata Pelajaran and Jenis
	const header = [
		'Mata Pelajaran',
		'Kode',
		'Jenis',
		'KKM',
		'Lingkup Materi',
		'Tujuan Pembelajaran'
	];

	const mapelOrder = mapelRows.map((m) => ({
		id: m.id,
		nama: m.nama,
		kode: m.kode ?? '',
		jenis: m.jenis,
		kkm: m.kkm
	}));
	const tpByMapel = new Map<number, Array<{ lingkup: string; deskripsi: string }>>();
	for (const tp of tpRows) {
		const list = tpByMapel.get(tp.mataPelajaranId) ?? [];
		list.push({ lingkup: tp.lingkupMateri ?? '', deskripsi: tp.deskripsi ?? '' });
		tpByMapel.set(tp.mataPelajaranId, list);
	}

	const rows: Array<Array<string>> = [header];
	for (const m of mapelOrder) {
		const entries = tpByMapel.get(m.id) ?? [];
		if (entries.length === 0) {
			rows.push([
				m.nama,
				m.kode || '',
				m.jenis || '',
				typeof m.kkm === 'number' ? String(m.kkm) : '',
				'',
				''
			]);
			continue;
		}
		let first = true;
		let lastLingkup = '';
		for (const e of entries) {
			if (first) {
				rows.push([
					m.nama,
					m.kode || '',
					m.jenis || '',
					typeof m.kkm === 'number' ? String(m.kkm) : '',
					e.lingkup || '',
					e.deskripsi || ''
				]);
				first = false;
				lastLingkup = e.lingkup || '';
				continue;
			}
			const mapelCell = '';
			const kodeCell = '';
			const jenisCell = '';
			const kkmCell = '';
			const lingkupCell = e.lingkup && e.lingkup !== lastLingkup ? e.lingkup : '';
			rows.push([mapelCell, kodeCell, jenisCell, kkmCell, lingkupCell, e.deskripsi || '']);
			lastLingkup = e.lingkup || lastLingkup;
		}
	}

	const buffer = await writeAoaToBuffer(rows);

	const safeLabel = kelasLabel
		.replace(/[\\/:*?"<>|]+/g, '')
		.replace(/\s+/g, '')
		.trim();
	const filename = `mapel-${safeLabel || 'intrakurikuler'}.xlsx`;

	return new Response(Buffer.from(buffer), {
		status: 200,
		headers: {
			'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
			'Content-Disposition': `attachment; filename="${filename}"`
		}
	});
}
