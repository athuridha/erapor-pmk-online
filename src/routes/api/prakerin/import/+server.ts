import db from '$lib/server/db';
import { resolveSekolahAcademicContext } from '$lib/server/db/academic';
import { insertInChunks } from '$lib/server/db/chunk';
import {
	tableMurid,
	tablePklKelompok,
	tablePklMurid,
	tablePklNilai,
	tablePklTujuan
} from '$lib/server/db/schema';
import {
	buildStudentMatcher,
	excelCellText,
	loadExcelWorkbook,
	parseScoreCell
} from '$lib/server/excel-helpers';
import { canAccessKelas } from '$lib/server/kelas-akses';
import { json, type RequestHandler } from '@sveltejs/kit';
import { and, asc, eq, sql } from 'drizzle-orm';
import { isAdminUser, isAuthorizedUser } from '../../../pengguna/permissions';

function normalizeHeader(raw: string): string {
	return raw
		.toLowerCase()
		.replace(/[^\p{L}\p{N}]+/gu, ' ')
		.trim();
}

function predikatOf(nilai: number) {
	if (nilai >= 90) return 'Sangat Baik';
	if (nilai >= 80) return 'Baik';
	if (nilai >= 70) return 'Cukup';
	return 'Perlu Bimbingan';
}

export const POST: RequestHandler = async ({ request, locals, url }) => {
	try {
		const user = locals.user;
		if (!user) {
			return json({ success: false, message: 'Silakan login terlebih dahulu.' }, { status: 401 });
		}
		if (!isAuthorizedUser(['input_nilai_pkl'], user)) {
			return json(
				{ success: false, message: 'Anda tidak memiliki izin mengimpor nilai PKL.' },
				{ status: 403 }
			);
		}
		const sekolahId = locals.sekolah?.id ?? null;
		if (!sekolahId) {
			return json({ success: false, message: 'Sekolah aktif tidak ditemukan.' }, { status: 401 });
		}

		const formData = await request.formData();
		const kelompokIdRaw =
			url.searchParams.get('kelompok_id') ??
			formData.get('kelompok_id')?.toString() ??
			formData.get('kelompokId')?.toString() ??
			'';
		const kelompokId = Number(kelompokIdRaw);
		if (!Number.isInteger(kelompokId) || kelompokId <= 0) {
			return json(
				{ success: false, message: 'Pilih kelompok PKL terlebih dahulu.' },
				{ status: 400 }
			);
		}

		const activeSemesterId =
			locals.activeSemesterId ?? (await resolveSekolahAcademicContext(sekolahId)).activeSemesterId;

		const kelompok = await db.query.tablePklKelompok.findFirst({
			columns: { id: true, kelasId: true, nama: true },
			with: { kelas: { columns: { semesterId: true } } },
			where: and(eq(tablePklKelompok.id, kelompokId), eq(tablePklKelompok.sekolahId, sekolahId))
		});
		if (!kelompok || (activeSemesterId && kelompok.kelas?.semesterId !== activeSemesterId)) {
			return json(
				{ success: false, message: 'Kelompok PKL tidak ditemukan pada semester aktif.' },
				{ status: 404 }
			);
		}
		if (!isAdminUser(user) && !(await canAccessKelas(user, sekolahId, kelompok.kelasId))) {
			return json(
				{ success: false, message: 'Anda tidak berwenang mengelola nilai kelompok kelas ini.' },
				{ status: 403 }
			);
		}

		const file = formData.get('file') as File | null;
		const loaded = await loadExcelWorkbook(file);
		if (!loaded.ok) {
			return json({ success: false, message: loaded.error }, { status: loaded.status });
		}
		const ws = loaded.sheet;

		const targetSemesterId = kelompok.kelas?.semesterId ?? activeSemesterId;
		const anggotaRows = await db
			.select({
				id: tableMurid.id,
				nis: tableMurid.nis,
				nisn: tableMurid.nisn,
				nama: tableMurid.nama
			})
			.from(tablePklMurid)
			.innerJoin(tableMurid, eq(tablePklMurid.muridId, tableMurid.id))
			.where(
				and(
					eq(tablePklMurid.sekolahId, sekolahId),
					eq(tablePklMurid.kelompokId, kelompokId),
					targetSemesterId ? eq(tableMurid.semesterId, targetSemesterId) : undefined
				)
			);
		if (!anggotaRows.length) {
			return json(
				{ success: false, message: 'Kelompok PKL ini belum memiliki anggota murid.' },
				{ status: 400 }
			);
		}

		const tujuanList = await db.query.tablePklTujuan.findMany({
			columns: { id: true, urutan: true, deskripsi: true },
			where: eq(tablePklTujuan.sekolahId, sekolahId),
			orderBy: [asc(tablePklTujuan.urutan), asc(tablePklTujuan.id)]
		});
		if (!tujuanList.length) {
			return json(
				{ success: false, message: 'Tujuan pembelajaran PKL belum diatur.' },
				{ status: 400 }
			);
		}

		const tujuanByDesc = new Map<string, number>();
		tujuanList.forEach((t) => tujuanByDesc.set(normalizeHeader(t.deskripsi), t.id));

		let headerRowNumber = -1;
		let colNis = -1;
		let colNisn = -1;
		let colNama = -1;
		let colCatatan = -1;
		let colTujuanMap = new Map<number, { tujuanId: number; label: string }>();

		const maxScan = Math.min(10, ws.rowCount || 10);
		for (let r = 1; r <= maxScan; r++) {
			const row = ws.getRow(r);
			let fNis = -1;
			let fNisn = -1;
			let fNama = -1;
			let fCatatan = -1;
			const fTujuanMap = new Map<number, { tujuanId: number; label: string }>();
			row.eachCell({ includeEmpty: false }, (cell, colNumber) => {
				const raw = excelCellText(cell.value);
				const h = normalizeHeader(raw);
				if (!h) return;
				if (h === 'nis' || h === 'nipd') fNis = colNumber;
				else if (h === 'nisn') fNisn = colNumber;
				else if (
					h === 'nama' ||
					h === 'nama peserta didik' ||
					h === 'nama murid' ||
					h === 'nama siswa' ||
					h === 'peserta didik'
				) {
					fNama = colNumber;
				} else if (h.includes('catatan')) {
					fCatatan = colNumber;
				} else {
					const tpMatch = /^tp\s*(\d+)$/.exec(h);
					if (tpMatch) {
						const idx = Number(tpMatch[1]) - 1;
						const tujuan = tujuanList[idx];
						if (tujuan) fTujuanMap.set(colNumber, { tujuanId: tujuan.id, label: `TP ${idx + 1}` });
					} else {
						const byDesc = tujuanByDesc.get(h);
						if (byDesc) fTujuanMap.set(colNumber, { tujuanId: byDesc, label: raw });
					}
				}
			});
			if (
				(fTujuanMap.size > 0 || fCatatan !== -1) &&
				(fNama !== -1 || fNis !== -1 || fNisn !== -1)
			) {
				headerRowNumber = r;
				colNis = fNis;
				colNisn = fNisn;
				colNama = fNama;
				colCatatan = fCatatan;
				colTujuanMap = fTujuanMap;
				break;
			}
		}

		if (headerRowNumber === -1) {
			return json(
				{
					success: false,
					message:
						'Format kolom tidak dikenali. Pastikan tersedia kolom Nama Peserta Didik (atau NIS/NISN) dan kolom TP 1, TP 2, dst.'
				},
				{ status: 400 }
			);
		}

		const matcher = buildStudentMatcher(anggotaRows);
		const nilaiUpserts: Array<{
			muridId: number;
			tujuanId: number;
			nilais: string;
			predikat: string;
		}> = [];
		const catatanUpdates = new Map<number, string>();
		const validationErrors: string[] = [];
		let skippedCount = 0;

		for (let r = headerRowNumber + 1; r <= ws.rowCount; r++) {
			const row = ws.getRow(r);
			const nisn = colNisn !== -1 ? excelCellText(row.getCell(colNisn).value) : '';
			const nis = colNis !== -1 ? excelCellText(row.getCell(colNis).value) : '';
			const nama = colNama !== -1 ? excelCellText(row.getCell(colNama).value) : '';
			if (!nisn && !nis && !nama) continue;

			const matched = matcher.match({ nisn, nis, nama });
			if (!matched.murid) {
				skippedCount += 1;
				continue;
			}

			for (const [colIdx, meta] of colTujuanMap.entries()) {
				const parsed = parseScoreCell(row.getCell(colIdx).value);
				if (parsed.empty) continue;
				if (parsed.invalid || parsed.value === null) {
					validationErrors.push(
						`Baris ${r} (${nama || matched.murid.nama}, ${meta.label}): nilai harus angka 0 sampai 100.`
					);
					continue;
				}
				nilaiUpserts.push({
					muridId: matched.murid.id,
					tujuanId: meta.tujuanId,
					nilais: String(parsed.value),
					predikat: predikatOf(parsed.value)
				});
			}

			if (colCatatan !== -1) {
				const catatan = excelCellText(row.getCell(colCatatan).value);
				if (catatan) catatanUpdates.set(matched.murid.id, catatan);
			}
		}

		if (validationErrors.length > 0) {
			return json(
				{ success: false, message: validationErrors.slice(0, 3).join(' ') },
				{ status: 400 }
			);
		}

		if (nilaiUpserts.length === 0 && catatanUpdates.size === 0) {
			return json(
				{ success: false, message: 'Tidak ada nilai atau catatan PKL yang valid pada file.' },
				{ status: 400 }
			);
		}

		await db.transaction(async (tx) => {
			if (nilaiUpserts.length) {
				await insertInChunks(nilaiUpserts, 5, (part) =>
					tx
						.insert(tablePklNilai)
						.values(
							part.map((row) => ({
								sekolahId,
								muridId: row.muridId,
								tujuanId: row.tujuanId,
								nilais: row.nilais,
								predikat: row.predikat
							}))
						)
						.onConflictDoUpdate({
							target: [tablePklNilai.muridId, tablePklNilai.tujuanId],
							set: {
								nilais: sql`excluded.nilais`,
								predikat: sql`excluded.predikat`
							}
						})
				);
			}

			for (const [muridId, catatan] of catatanUpdates.entries()) {
				await tx
					.update(tablePklMurid)
					.set({ catatan })
					.where(
						and(
							eq(tablePklMurid.sekolahId, sekolahId),
							eq(tablePklMurid.kelompokId, kelompokId),
							eq(tablePklMurid.muridId, muridId)
						)
					);
			}
		});

		return json({
			success: true,
			importedCount: nilaiUpserts.length,
			catatanCount: catatanUpdates.size,
			skippedCount,
			message: `Berhasil mengimpor ${nilaiUpserts.length} nilai PKL${catatanUpdates.size > 0 ? ` dan ${catatanUpdates.size} catatan` : ''}${skippedCount > 0 ? ` (${skippedCount} baris dilewati)` : ''}.`
		});
	} catch (err) {
		console.error('[api/prakerin/import] error:', err);
		return json(
			{ success: false, message: 'Terjadi kesalahan saat memproses file Excel.' },
			{ status: 500 }
		);
	}
};
