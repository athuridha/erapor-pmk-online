import type { RequestHandler } from '@sveltejs/kit';
import { catatAudit } from '$lib/admin/audit.server';
import db from '$lib/server/db';
import { resolveSekolahAcademicContext } from '$lib/server/db/academic';
import { markRekapKelasStale } from '$lib/server/rekap-nilai';
import {
	tableAsesmenSumatif,
	tableAsesmenSumatifTujuan,
	tableKelas,
	tableTujuanPembelajaran,
	tableMataPelajaran,
	tableMurid,
	tableSekolah
} from '$lib/server/db/schema';
import { eq, and, asc, sql } from 'drizzle-orm';
import type { BatchItem } from 'drizzle-orm/batch';
import { chunk } from '$lib/server/db/chunk';
import { muridAktifDiKelas } from '$lib/server/route-utils';
import { canAccessKelas, managedWaliKelasIdSet } from '$lib/server/kelas-akses';
import { bolehAksesMapel, needsMapelFilter } from '$lib/server/mapel-access';
import { muridAgamaKey } from '$lib/server/mapel-picker';
import { loadKunciNilai } from '$lib/server/nilai-kunci';
import { isAdminUser, isAuthorizedUser } from '../../../pengguna/permissions';
import {
	bobotMapelEfektif,
	hitungRataBerbobot,
	hitungNilaiAkhirRts,
	hitungNilaiAkhirSumatif,
	konfigurasiNilaiDariSekolah,
	nilaiEfektifAkhir
} from '$lib/server/nilai-sumatif';
import { ensureAsesmenSumatifSchema } from '$lib/server/db/ensure-asesmen-sumatif';
import { computeLingkupWeightedAverage, groupFormatifByLingkup } from '$lib/nilai-sumatif-lingkup';
import {
	buildStudentMatcher,
	excelCellText,
	loadExcelWorkbook,
	parseScoreCell
} from '$lib/server/excel-helpers';
import { pksMapelOptions } from '$lib/statics';

const PKS_BASE_SUBJECT = 'Pendalaman Kitab Suci';

function normalizeText(value: string | null | undefined) {
	return value?.trim().toLowerCase() ?? '';
}

function resolvePksVariantName(agama: string | null | undefined) {
	const key = muridAgamaKey(agama);
	return key ? (pksMapelOptions.find((o) => o.key === key)?.name ?? null) : null;
}

async function loadGradeData(mapelId: number) {
	const [tujuan, nilai, rincian] = await Promise.all([
		db.query.tableTujuanPembelajaran.findMany({
			columns: { id: true, lingkupMateri: true, bobot: true, jenisAsesmen: true },
			where: eq(tableTujuanPembelajaran.mataPelajaranId, mapelId),
			orderBy: asc(tableTujuanPembelajaran.id)
		}),
		db.query.tableAsesmenSumatif.findMany({
			where: eq(tableAsesmenSumatif.mataPelajaranId, mapelId)
		}),
		db.query.tableAsesmenSumatifTujuan.findMany({
			columns: { muridId: true, tujuanPembelajaranId: true, nilai: true },
			where: eq(tableAsesmenSumatifTujuan.mataPelajaranId, mapelId)
		})
	]);
	const scores = new Map<number, Map<number, number>>();
	for (const r of rincian) {
		if (r.nilai == null) continue;
		const row = scores.get(r.muridId) ?? new Map<number, number>();
		row.set(r.tujuanPembelajaranId, r.nilai);
		scores.set(r.muridId, row);
	}
	const formatif = tujuan.filter((t) => t.jenisAsesmen !== 'sumatif' && t.jenisAsesmen !== 'as');
	return {
		formatif: groupFormatifByLingkup(formatif).flatMap((g) => g.cols),
		sumatif: tujuan.filter((t) => t.jenisAsesmen === 'sumatif'),
		as: tujuan.filter((t) => t.jenisAsesmen === 'as'),
		nilai: new Map(nilai.map((n) => [n.muridId, n])),
		scores
	};
}

type ScoreRow = typeof tableAsesmenSumatifTujuan.$inferInsert;
type GradeRow = typeof tableAsesmenSumatif.$inferInsert;

async function saveGrades(scores: ScoreRow[], grades: GradeRow[]) {
	// Batch the class in one libSQL call. Keep each statement below D1's parameter limit.
	const writes: BatchItem<'sqlite'>[] = [];
	for (const rows of chunk(scores, 15)) {
		writes.push(
			db
				.insert(tableAsesmenSumatifTujuan)
				.values(rows)
				.onConflictDoUpdate({
					target: [
						tableAsesmenSumatifTujuan.muridId,
						tableAsesmenSumatifTujuan.tujuanPembelajaranId
					],
					set: {
						mataPelajaranId: sql`excluded.mata_pelajaran_id`,
						nilai: sql`excluded.nilai`,
						updatedAt: sql`excluded.updated_at`
					}
				})
		);
	}
	for (const rows of chunk(grades, 5)) {
		writes.push(
			db
				.insert(tableAsesmenSumatif)
				.values(rows)
				.onConflictDoUpdate({
					target: [tableAsesmenSumatif.muridId, tableAsesmenSumatif.mataPelajaranId],
					set: {
						naLingkup: sql`excluded.na_lingkup`,
						stsTes: sql`excluded.sts_tes`,
						stsNonTes: sql`excluded.sts_non_tes`,
						sts: sql`excluded.sts`,
						sasTes: sql`excluded.sas_tes`,
						sasNonTes: sql`excluded.sas_non_tes`,
						sas: sql`excluded.sas`,
						nilaiAkhirAsli: sql`excluded.nilai_akhir_asli`,
						nilaiAkhir: sql`coalesce(asesmen_sumatif.nilai_revisi, excluded.nilai_akhir_asli)`,
						nilaiAkhirRts: sql`excluded.nilai_akhir_rts`,
						updatedAt: sql`excluded.updated_at`
					}
				})
		);
	}
	const [first, ...rest] = writes;
	if (first) await db.batch([first, ...rest]);
}

export const POST: RequestHandler = async ({ request, locals }) => {
	await ensureAsesmenSumatifSchema();
	const currentUser = locals.user;
	if (!currentUser) {
		return new Response(JSON.stringify({ error: 'Silakan login terlebih dahulu.' }), {
			status: 401
		});
	}
	if (!isAuthorizedUser(['input_nilai_asesmen_sumatif'], currentUser)) {
		return new Response(JSON.stringify({ error: 'Anda tidak memiliki izin mengimpor nilai.' }), {
			status: 403
		});
	}

	const contentType = request.headers.get('content-type') || '';
	if (!contentType.toLowerCase().includes('multipart/form-data')) {
		return new Response(JSON.stringify({ error: 'Content-Type harus multipart/form-data' }), {
			status: 400
		});
	}

	const formData = await request.formData();
	const file = formData.get('file') as File | null;
	const kelasId = Number(formData.get('kelas_id') ?? NaN);
	const mapelIdRaw = String(formData.get('mapel_id') ?? '');

	if (!file) {
		return new Response(JSON.stringify({ error: 'File tidak ditemukan pada request.' }), {
			status: 400
		});
	}

	if (!Number.isInteger(kelasId)) {
		return new Response(JSON.stringify({ error: 'kelas_id tidak valid.' }), { status: 400 });
	}

	const sekolahId = locals.sekolah?.id ?? null;
	if (!sekolahId) {
		return new Response(JSON.stringify({ error: 'Sekolah aktif tidak ditemukan.' }), {
			status: 401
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
		return new Response(JSON.stringify({ error: 'Kelas tidak ditemukan pada semester aktif.' }), {
			status: 404
		});
	}
	if (!(await canAccessKelas(currentUser, sekolahId, kelasId))) {
		return new Response(JSON.stringify({ error: 'Anda tidak memiliki akses ke kelas ini.' }), {
			status: 403
		});
	}

	const loaded = await loadExcelWorkbook(file);
	if (!loaded.ok) {
		return new Response(JSON.stringify({ error: loaded.error }), { status: loaded.status });
	}
	const sheetAny = loaded.sheet;
	const headerRowGroups = sheetAny.getRow(3);
	let lastCol = sheetAny.getRow(4).cellCount;
	while (lastCol > 1 && !excelCellText(sheetAny.getRow(4).getCell(lastCol).value)) lastCol--;
	const kelasExcel = excelCellText(sheetAny.getCell('A2').value);
	if (kelasExcel && normalizeText(kelasExcel) !== normalizeText(kelasRow.nama)) {
		return Response.json(
			{ error: `Berkas ini untuk kelas ${kelasExcel}. Pilih kelas yang sesuai.` },
			{ status: 400 }
		);
	}

	// Build group name per column by scanning row 3 left-to-right.
	const groupNameByCol: string[] = [];
	let currentGroupName = '';
	for (let c = 2; c <= lastCol; c++) {
		const val = excelCellText(headerRowGroups.getCell(c).value);
		if (val) currentGroupName = val;
		groupNameByCol[c] = currentGroupName;
	}

	type Group = { name: string; start: number; end: number };
	const groups: Group[] = [];
	let gStart = 2;
	let gName = groupNameByCol[2] || '';
	for (let c = 3; c <= lastCol + 1; c++) {
		const name = groupNameByCol[c] ?? '';
		if (name !== gName || c === lastCol + 1) {
			groups.push({ name: gName, start: gStart, end: c - 1 });
			gStart = c;
			gName = name;
		}
	}

	if (groups.length < 2) {
		return new Response(
			JSON.stringify({ error: 'Format sheet tidak sesuai: tidak ada group TP yang valid.' }),
			{ status: 400 }
		);
	}

	const stsGroupIndex = groups.findLastIndex((g) => /^Sumatif Tengah Semester$/i.test(g.name));
	const sasGroupIndex = groups.findLastIndex((g) => /^Sumatif Akhir Semester$/i.test(g.name));
	if (stsGroupIndex === -1 || sasGroupIndex === -1) {
		return new Response(
			JSON.stringify({
				error: 'Format sheet tidak sesuai: tidak menemukan grup Sumatif Tengah/Akhir Semester.'
			}),
			{ status: 400 }
		);
	}

	const stsGroup = groups[stsGroupIndex];
	const sasGroup = groups[sasGroupIndex];
	const lingkupGroups = groups.filter((_, idx) => idx !== stsGroupIndex && idx !== sasGroupIndex);

	const tpColumnIndices: number[] = [];
	for (const g of lingkupGroups) {
		for (let c = g.start; c <= g.end; c++) tpColumnIndices.push(c);
	}

	const startRow = 5;
	const students: { rowIndex: number; name: string }[] = [];
	for (let r = startRow; r <= sheetAny.rowCount; r++) {
		const row = sheetAny.getRow(r);
		const name = excelCellText(row.getCell(1).value);
		if (!name) continue;
		students.push({ rowIndex: r, name });
	}

	if (!students.length) {
		return new Response(JSON.stringify({ error: 'Tidak ada baris murid terdeteksi pada file.' }), {
			status: 400
		});
	}

	const [kelasMapels, allMuridKelas, sekolahRow] = await Promise.all([
		db.query.tableMataPelajaran.findMany({
			columns: {
				id: true,
				nama: true,
				namaLokal: true,
				bobotFormatif: true,
				bobotSumatif: true,
				bobotAs: true
			},
			where: and(eq(tableMataPelajaran.kelasId, kelasId)),
			orderBy: [asc(tableMataPelajaran.nama)]
		}),
		db.query.tableMurid.findMany({
			columns: { id: true, nama: true, nis: true, nisn: true, agama: true },
			where: and(
				eq(tableMurid.sekolahId, sekolahId),
				eq(tableMurid.kelasId, kelasId),
				eq(tableMurid.semesterId, kelasRow.semesterId),
				muridAktifDiKelas()
			)
		}),
		db.query.tableSekolah.findFirst({
			columns: {
				sumatifBobotLingkup: true,
				sumatifBobotSts: true,
				sumatifBobotSas: true,
				sumatifBobotRtsLingkup: true,
				sumatifBobotRtsSts: true
			},
			where: eq(tableSekolah.id, sekolahId)
		})
	]);

	const konfigurasi = konfigurasiNilaiDariSekolah(sekolahRow ?? null);
	const studentMatcher = buildStudentMatcher(allMuridKelas);
	const kelasMapelById = new Map(kelasMapels.map((m) => [m.id, m]));
	const mapelExcel = normalizeText(excelCellText(sheetAny.getCell('A1').value));
	const mapel = kelasMapelById.get(Number(mapelIdRaw));
	if (
		mapel &&
		mapelExcel &&
		![mapel.nama, mapel.namaLokal].some((nama) => normalizeText(nama) === mapelExcel)
	) {
		return Response.json(
			{
				error:
					'Nama mata pelajaran di Excel berbeda. Periksa pilihan mata pelajaran atau unduh ulang template.'
			},
			{ status: 400 }
		);
	}
	const kunciNilaiMap = kelasMapels.length
		? await loadKunciNilai(kelasMapels.map((m) => m.id))
		: new Map();
	const isWaliKelasTarget =
		!isAdminUser(currentUser) &&
		(await managedWaliKelasIdSet(currentUser, sekolahId, activeSemesterId)).has(kelasId);
	const filterByMapelAccess = needsMapelFilter(currentUser) && !isWaliKelasTarget;
	const aksesCache = new Map<number, boolean>();

	const pksBase =
		kelasMapels.find((m) => normalizeText(m.nama) === normalizeText(PKS_BASE_SUBJECT)) ?? null;

	const results: { imported: number; skipped: number; errors: string[] } = {
		imported: 0,
		skipped: 0,
		errors: []
	};

	const tujuanCache = new Map<number, Awaited<ReturnType<typeof loadGradeData>>>();
	const scoreRows: ScoreRow[] = [];
	const gradeRows: GradeRow[] = [];
	const seen = new Set<number>();
	const now = new Date().toISOString();
	for (const s of students) {
		const matched = studentMatcher.match({ nama: s.name });
		const muridRecord = matched.murid;

		if (!muridRecord) {
			results.skipped += 1;
			results.errors.push(
				matched.ambiguous
					? `Nama murid ganda pada baris ${s.rowIndex}: "${s.name}"`
					: `Murid tidak ditemukan untuk baris ${s.rowIndex}: "${s.name}"`
			);
			continue;
		}

		let targetMapelId: number | null = null;
		const maybeNumeric = Number(mapelIdRaw);
		if (Number.isInteger(maybeNumeric) && maybeNumeric > 0) {
			targetMapelId = maybeNumeric;
		} else if (mapelIdRaw === 'pks') {
			const pksVariantName = resolvePksVariantName(muridRecord.agama);
			if (pksVariantName) {
				const variantRecord = kelasMapels.find(
					(rec) => normalizeText(rec.nama) === normalizeText(pksVariantName)
				);
				if (variantRecord) targetMapelId = variantRecord.id;
			}
			if (!targetMapelId && pksBase) targetMapelId = pksBase.id;
		}

		if (!targetMapelId) {
			results.skipped += 1;
			results.errors.push(
				`Mata pelajaran tidak ditemukan untuk murid ${s.name} (baris ${s.rowIndex})`
			);
			continue;
		}

		const targetMapelObj = kelasMapelById.get(targetMapelId);
		if (!targetMapelObj) {
			results.skipped += 1;
			results.errors.push(
				`Mata pelajaran (ID ${targetMapelId}) tidak ditemukan di kelas ini untuk murid ${s.name}`
			);
			continue;
		}
		if (kunciNilaiMap.has(targetMapelId)) {
			results.skipped += 1;
			results.errors.push(`Nilai ${targetMapelObj.nama} sudah dikunci (baris ${s.rowIndex})`);
			continue;
		}
		if (filterByMapelAccess) {
			let allowed = aksesCache.get(targetMapelId);
			if (allowed === undefined) {
				allowed = await bolehAksesMapel(currentUser, targetMapelObj, {
					sekolahId,
					semesterId: kelasRow.semesterId
				});
				aksesCache.set(targetMapelId, allowed);
			}
			if (!allowed) {
				results.skipped += 1;
				results.errors.push(
					`Anda tidak memiliki akses ke mata pelajaran ${targetMapelObj.nama} (baris ${s.rowIndex})`
				);
				continue;
			}
		}

		if (seen.has(muridRecord.id)) {
			results.skipped++;
			results.errors.push(
				`Baris ${s.rowIndex} dilewati karena ${s.name} sudah memiliki baris nilai.`
			);
			continue;
		}
		let bundle = tujuanCache.get(targetMapelId);
		if (!bundle) {
			bundle = await loadGradeData(targetMapelId);
			tujuanCache.set(targetMapelId, bundle);
		}
		const muridId = muridRecord.id;
		const existing = bundle.nilai.get(muridId);
		const scores = new Map(bundle.scores.get(muridId));
		const changes = new Map<number, number>();
		const excelRow = sheetAny.getRow(s.rowIndex);
		const errors: string[] = [];

		function readScore(index: number) {
			const cell = excelRow.getCell(index);
			const parsed = parseScoreCell(cell.value);
			if (parsed.invalid) errors.push(`${cell.address} harus berupa angka 0–100`);
			else if (parsed.empty && cell.value != null && typeof cell.value === 'object') {
				errors.push(`hasil rumus di ${cell.address} tidak terbaca, tempel sebagai angka`);
			}
			return parsed.value;
		}
		function setScore(id: number, value: number | null) {
			if (value == null) return;
			scores.set(id, value);
			changes.set(id, value);
		}

		for (const [i, col] of tpColumnIndices.entries()) {
			const value = readScore(col);
			if (value == null) continue;
			const tp = bundle.formatif[i];
			if (!tp) {
				errors.push(
					`TP ${i + 1} belum tersedia di matriks. Periksa kolom formatif dan unduh ulang template`
				);
				break;
			}
			setScore(tp.id, value);
		}

		// Older files have two Tes/Non-Tes columns even for a single matrix column.
		function readSumatif(
			group: Group,
			cols: { id: number; bobot: number }[],
			previous: number | null | undefined,
			tes: number | null = null,
			nonTes: number | null = null
		) {
			const values = Array.from({ length: group.end - group.start + 1 }, (_, i) =>
				readScore(group.start + i)
			);
			const filled = values.some((v) => v != null);
			const legacy = /^(tes|non[ -]?tes)$/i.test(
				excelCellText(sheetAny.getRow(4).getCell(group.start).value)
			);
			if (cols.length === 0) {
				if (values.slice(2).some((v) => v != null))
					errors.push(`kolom ${group.name} tidak sesuai matriks`);
				tes = values[0] ?? tes;
				nonTes = values[1] ?? nonTes;
				const total = filled
					? hitungRataBerbobot([{ nilai: tes }, { nilai: nonTes }])
					: (previous ?? null);
				return { total, tes, nonTes, filled };
			}
			if (legacy && cols.length === 1 && values.length === 2) {
				setScore(cols[0].id, hitungRataBerbobot(values.map((nilai) => ({ nilai }))));
			} else {
				if (values.slice(cols.length).some((v) => v != null)) {
					errors.push(`kolom ${group.name} tidak sesuai matriks. Unduh ulang template`);
				}
				cols.forEach((col, i) => setScore(col.id, values[i] ?? null));
			}
			const total = hitungRataBerbobot(
				cols.map((c) => ({ nilai: scores.get(c.id), bobot: c.bobot }))
			);
			return { total, tes, nonTes, filled };
		}

		const tengah = readSumatif(
			stsGroup,
			bundle.sumatif,
			existing?.sts,
			existing?.stsTes,
			existing?.stsNonTes
		);
		const akhir = readSumatif(
			sasGroup,
			bundle.as,
			existing?.sas,
			existing?.sasTes,
			existing?.sasNonTes
		);
		if (errors.length) {
			results.skipped++;
			results.errors.push(`Baris ${s.rowIndex} (${s.name}): ${errors[0]}.`);
			continue;
		}
		if (!changes.size && !tengah.filled && !akhir.filled) {
			results.skipped++;
			continue;
		}

		seen.add(muridId);
		for (const [tujuanPembelajaranId, nilai] of changes) {
			scoreRows.push({
				muridId,
				mataPelajaranId: targetMapelId,
				tujuanPembelajaranId,
				nilai,
				updatedAt: now
			});
		}
		const naLingkup = computeLingkupWeightedAverage(bundle.formatif, (id) => scores.get(id));
		const komponen = { naLingkup, sts: tengah.total, sas: akhir.total };
		const bobot = bobotMapelEfektif(targetMapelObj, konfigurasi);
		const nilaiAkhirAsli = hitungNilaiAkhirSumatif(komponen, bobot.bobotAkhir);
		gradeRows.push({
			muridId,
			mataPelajaranId: targetMapelId,
			...komponen,
			stsTes: tengah.tes,
			stsNonTes: tengah.nonTes,
			sasTes: akhir.tes,
			sasNonTes: akhir.nonTes,
			nilaiAkhirAsli,
			nilaiAkhir: nilaiEfektifAkhir(nilaiAkhirAsli, existing?.nilaiRevisi),
			nilaiAkhirRts: hitungNilaiAkhirRts(komponen, bobot.bobotRts),
			updatedAt: now
		});
	}

	if (!gradeRows.length) {
		return Response.json(
			{
				error:
					results.errors[0] ?? 'Tidak ada nilai yang terisi. Isi angka 0–100 mulai baris ke-5.',
				details: results
			},
			{ status: 400 }
		);
	}
	await saveGrades(scoreRows, gradeRows);
	results.imported = gradeRows.length;

	await catatAudit({
		sekolahId,
		userId: currentUser.id,
		aktor: currentUser.username,
		aksi: 'import_nilai',
		entitas: 'asesmen_sumatif',
		entitasId: kelasId,
		ringkasan: 'Impor Excel dari Asesmen Sumatif',
		detail: { tersimpan: results.imported, dilewati: results.skipped }
	});
	await markRekapKelasStale(kelasId, kelasRow.semesterId);
	return Response.json({
		message: `Nilai ${results.imported} peserta didik tersimpan. ${results.skipped} baris dilewati.`,
		details: results
	});
};

export const prerender = false;
