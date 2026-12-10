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
import { eq, and, asc } from 'drizzle-orm';
import { canAccessKelas, managedWaliKelasIdSet } from '$lib/server/kelas-akses';
import { bolehAksesMapel, needsMapelFilter } from '$lib/server/mapel-access';
import { muridAgamaKey } from '$lib/server/mapel-picker';
import { loadKunciNilai } from '$lib/server/nilai-kunci';
import { isAdminUser, isAuthorizedUser } from '../../../pengguna/permissions';
import {
	bobotMapelEfektif,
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
		columns: { id: true, semesterId: true },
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
	const lastCol = sheetAny.columnCount;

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

	const stsGroupIndex = groups.findIndex((g) => /Sumatif Tengah Semester/i.test(g.name));
	const sasGroupIndex = groups.findIndex((g) => /Sumatif Akhir Semester/i.test(g.name));
	if (stsGroupIndex === -1 || sasGroupIndex === -1) {
		return new Response(
			JSON.stringify({
				error: 'Format sheet tidak sesuai: tidak menemukan grup Sumatif Tengah/Akhir Semester.'
			}),
			{ status: 400 }
		);
	}

	const secondLastGroup = groups[stsGroupIndex];
	const lastGroup = groups[sasGroupIndex];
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
				bobotFormatif: true,
				bobotSumatif: true,
				bobotAs: true
			},
			where: and(eq(tableMataPelajaran.kelasId, kelasId)),
			orderBy: [asc(tableMataPelajaran.nama)]
		}),
		db.query.tableMurid.findMany({
			columns: { id: true, nama: true, nis: true, nisn: true, agama: true },
			where: and(eq(tableMurid.kelasId, kelasId), eq(tableMurid.semesterId, kelasRow.semesterId))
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

	const tujuanCache = new Map<
		number,
		{
			formatif: Array<{
				id: number;
				mataPelajaranId: number;
				lingkupMateri: string;
				bobot: number;
			}>;
			sumatifIds: number[];
			asIds: number[];
		}
	>();

	const now = new Date().toISOString();
	await db.transaction(async (tx) => {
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

			const excelRow = sheetAny.getRow(s.rowIndex);
			const rowInvalidMessages: string[] = [];

			const readScore = (colIdx: number, label: string): number | null => {
				const parsed = parseScoreCell(excelRow.getCell(colIdx).value);
				if (parsed.invalid) {
					rowInvalidMessages.push(`${label} harus angka 0-100`);
					return null;
				}
				return parsed.value;
			};

			let stsTes: number | null = null;
			let stsNonTes: number | null = null;
			if (secondLastGroup) {
				stsTes = readScore(secondLastGroup.start, 'STS Tes');
				if (secondLastGroup.end >= secondLastGroup.start + 1) {
					stsNonTes = readScore(secondLastGroup.start + 1, 'STS Non-Tes');
				}
			}

			let sasTes: number | null = null;
			let sasNonTes: number | null = null;
			if (lastGroup) {
				sasTes = readScore(lastGroup.start, 'SAS Tes');
				if (lastGroup.end >= lastGroup.start + 1) {
					sasNonTes = readScore(lastGroup.start + 1, 'SAS Non-Tes');
				}
			}

			let tujuanBundle = tujuanCache.get(targetMapelId) ?? null;
			if (!tujuanBundle) {
				const allTps = await tx.query.tableTujuanPembelajaran.findMany({
					columns: {
						id: true,
						mataPelajaranId: true,
						lingkupMateri: true,
						bobot: true,
						jenisAsesmen: true
					},
					where: eq(tableTujuanPembelajaran.mataPelajaranId, targetMapelId),
					orderBy: [asc(tableTujuanPembelajaran.id)]
				});
				const rawFormatif = allTps
					.filter((t) => t.jenisAsesmen !== 'sumatif' && t.jenisAsesmen !== 'as')
					.map((t) => ({
						id: t.id,
						mataPelajaranId: t.mataPelajaranId,
						lingkupMateri: t.lingkupMateri ?? '',
						bobot: Number(t.bobot ?? 0)
					}));
				// Order TPs in exact grouped Lingkup Materi order (matching template & matriks-table).
				const orderedFormatif = groupFormatifByLingkup(rawFormatif).flatMap((g) => g.cols);
				tujuanBundle = {
					formatif: orderedFormatif,
					sumatifIds: allTps.filter((t) => t.jenisAsesmen === 'sumatif').map((t) => t.id),
					asIds: allTps.filter((t) => t.jenisAsesmen === 'as').map((t) => t.id)
				};
				tujuanCache.set(targetMapelId, tujuanBundle);
			}

			const maxPairs = Math.min(tujuanBundle.formatif.length, tpColumnIndices.length);
			const tpValues = new Map<number, number | null>();
			for (let i = 0; i < maxPairs; i++) {
				const tujuan = tujuanBundle.formatif[i];
				const colIndex = tpColumnIndices[i];
				const val = readScore(colIndex, `TP ${i + 1}`);
				tpValues.set(tujuan.id, val);
			}

			if (rowInvalidMessages.length > 0) {
				results.skipped += 1;
				results.errors.push(
					`Baris ${s.rowIndex} (${s.name}): ${rowInvalidMessages.slice(0, 2).join(', ')}`
				);
				continue;
			}

			for (const [tpId, val] of tpValues.entries()) {
				if (val == null) {
					await tx
						.delete(tableAsesmenSumatifTujuan)
						.where(
							and(
								eq(tableAsesmenSumatifTujuan.muridId, muridRecord.id),
								eq(tableAsesmenSumatifTujuan.tujuanPembelajaranId, tpId)
							)
						);
				} else {
					await tx
						.insert(tableAsesmenSumatifTujuan)
						.values({
							muridId: muridRecord.id,
							mataPelajaranId: targetMapelId,
							tujuanPembelajaranId: tpId,
							nilai: val,
							updatedAt: now
						})
						.onConflictDoUpdate({
							target: [
								tableAsesmenSumatifTujuan.muridId,
								tableAsesmenSumatifTujuan.tujuanPembelajaranId
							],
							set: { nilai: val, mataPelajaranId: targetMapelId, updatedAt: now }
						});
				}
			}

			const stsValues = [stsTes, stsNonTes].filter((v): v is number => v != null);
			const sts = stsValues.length
				? Math.round((stsValues.reduce((a, b) => a + b, 0) / stsValues.length) * 100) / 100
				: null;

			const sasValues = [sasTes, sasNonTes].filter((v): v is number => v != null);
			const sas = sasValues.length
				? Math.round((sasValues.reduce((a, b) => a + b, 0) / sasValues.length) * 100) / 100
				: null;

			// Sync dynamic Sumatif (S) & AS columns if the mapel uses them so next load won't wipe sts/sas.
			if (tujuanBundle.sumatifIds.length > 0 && sts != null) {
				for (const sTpId of tujuanBundle.sumatifIds) {
					await tx
						.insert(tableAsesmenSumatifTujuan)
						.values({
							muridId: muridRecord.id,
							mataPelajaranId: targetMapelId,
							tujuanPembelajaranId: sTpId,
							nilai: sts,
							updatedAt: now
						})
						.onConflictDoUpdate({
							target: [
								tableAsesmenSumatifTujuan.muridId,
								tableAsesmenSumatifTujuan.tujuanPembelajaranId
							],
							set: { nilai: sts, mataPelajaranId: targetMapelId, updatedAt: now }
						});
				}
			}
			if (tujuanBundle.asIds.length > 0 && sas != null) {
				for (const aTpId of tujuanBundle.asIds) {
					await tx
						.insert(tableAsesmenSumatifTujuan)
						.values({
							muridId: muridRecord.id,
							mataPelajaranId: targetMapelId,
							tujuanPembelajaranId: aTpId,
							nilai: sas,
							updatedAt: now
						})
						.onConflictDoUpdate({
							target: [
								tableAsesmenSumatifTujuan.muridId,
								tableAsesmenSumatifTujuan.tujuanPembelajaranId
							],
							set: { nilai: sas, mataPelajaranId: targetMapelId, updatedAt: now }
						});
				}
			}

			const naLingkup =
				tujuanBundle.formatif.length > 0
					? computeLingkupWeightedAverage(tujuanBundle.formatif, (tpId) => tpValues.get(tpId))
					: null;

			const existingSumatif = await tx.query.tableAsesmenSumatif.findFirst({
				columns: { nilaiRevisi: true },
				where: and(
					eq(tableAsesmenSumatif.muridId, muridRecord.id),
					eq(tableAsesmenSumatif.mataPelajaranId, targetMapelId)
				)
			});

			const mapelBobot = bobotMapelEfektif(targetMapelObj, konfigurasi);
			const nilaiAkhirAsli = hitungNilaiAkhirSumatif(
				{ naLingkup, sts, sas },
				mapelBobot.bobotAkhir
			);
			const nilaiAkhir = nilaiEfektifAkhir(nilaiAkhirAsli, existingSumatif?.nilaiRevisi ?? null);
			const nilaiAkhirRts = hitungNilaiAkhirRts({ naLingkup, sts }, mapelBobot.bobotRts);

			await tx
				.insert(tableAsesmenSumatif)
				.values({
					muridId: muridRecord.id,
					mataPelajaranId: targetMapelId,
					naLingkup,
					stsTes,
					stsNonTes,
					sts,
					sasTes,
					sasNonTes,
					sas,
					nilaiAkhirAsli,
					nilaiAkhir,
					nilaiAkhirRts,
					updatedAt: now
				})
				.onConflictDoUpdate({
					target: [tableAsesmenSumatif.muridId, tableAsesmenSumatif.mataPelajaranId],
					set: {
						naLingkup,
						stsTes,
						stsNonTes,
						sts,
						sasTes,
						sasNonTes,
						sas,
						nilaiAkhirAsli,
						nilaiAkhir,
						nilaiAkhirRts,
						updatedAt: now
					}
				});

			results.imported += 1;
		}
	});

	if (results.imported > 0) {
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
	}

	return new Response(
		JSON.stringify({
			message: `Import selesai. Berhasil: ${results.imported}, Dilewati: ${results.skipped}`,
			details: results
		}),
		{ status: 200 }
	);
};

export const prerender = false;
