import { groupFormatifByLingkup } from '$lib/nilai-sumatif-lingkup';
import db from '$lib/server/db';
import { resolveSekolahAcademicContext } from '$lib/server/db/academic';
import { ensureAsesmenSumatifSchema } from '$lib/server/db/ensure-asesmen-sumatif';
import {
	tableAsesmenSumatif,
	tableAsesmenSumatifTujuan,
	tableKelas,
	tableMataPelajaran,
	tableMurid,
	tableTujuanPembelajaran
} from '$lib/server/db/schema';
import { excelResponse } from '$lib/server/excel-helpers';
import { muatWorkbook } from '$lib/server/import-data/excel';
import { canAccessKelas, managedWaliKelasIdSet } from '$lib/server/kelas-akses';
import { bolehAksesMapel, needsMapelFilter } from '$lib/server/mapel-access';
import { muridAgamaKey } from '$lib/server/mapel-picker';
import { muridAktifDiKelas } from '$lib/server/route-utils';
import { pksMapelOptions } from '$lib/statics';
import { error } from '@sveltejs/kit';
import { and, asc, eq, isNull, or } from 'drizzle-orm';
import { isAdminUser, isAuthorizedUser } from '../../../pengguna/permissions';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ locals, url }) => {
	const user = locals.user;
	if (!user) throw error(401, 'Silakan login terlebih dahulu.');
	if (!isAuthorizedUser(['input_nilai_asesmen_sumatif'], user)) {
		throw error(403, 'Anda tidak memiliki izin mengunduh template penilaian mapel.');
	}
	const sekolahId = locals.sekolah?.id ?? null;
	if (!sekolahId) throw error(401, 'Sekolah aktif tidak ditemukan.');

	const kelasId = Number(url.searchParams.get('kelas_id') ?? url.searchParams.get('kelasId') ?? '');
	const mapelId = Number(url.searchParams.get('mapel_id') ?? url.searchParams.get('mapelId') ?? '');
	if (!Number.isInteger(kelasId) || kelasId <= 0 || !Number.isInteger(mapelId) || mapelId <= 0) {
		throw error(400, 'Pilih kelas dan mata pelajaran terlebih dahulu.');
	}

	await ensureAsesmenSumatifSchema();

	const activeSemesterId =
		locals.activeSemesterId ?? (await resolveSekolahAcademicContext(sekolahId)).activeSemesterId;

	const kelas = await db.query.tableKelas.findFirst({
		columns: { id: true, nama: true, semesterId: true },
		where: and(
			eq(tableKelas.id, kelasId),
			eq(tableKelas.sekolahId, sekolahId),
			activeSemesterId ? eq(tableKelas.semesterId, activeSemesterId) : undefined
		)
	});
	if (!kelas) throw error(404, 'Kelas tidak ditemukan pada semester aktif.');
	if (!(await canAccessKelas(user, sekolahId, kelasId))) {
		throw error(403, 'Anda tidak memiliki akses ke kelas ini.');
	}

	const mapel = await db.query.tableMataPelajaran.findFirst({
		columns: { id: true, nama: true, kelasId: true },
		where: and(eq(tableMataPelajaran.id, mapelId), eq(tableMataPelajaran.kelasId, kelasId))
	});
	if (!mapel) throw error(404, 'Mata pelajaran tidak ditemukan di kelas ini.');

	const isWaliKelasTarget =
		!isAdminUser(user) &&
		(await managedWaliKelasIdSet(user, sekolahId, activeSemesterId)).has(kelasId);
	if (
		needsMapelFilter(user) &&
		!isWaliKelasTarget &&
		!(await bolehAksesMapel(user, mapel, { sekolahId, semesterId: activeSemesterId }))
	) {
		throw error(403, 'Anda tidak memiliki akses ke mata pelajaran ini.');
	}

	const [formatifTps, allMurid, existingAsesmen, existingTujuanNilai] = await Promise.all([
		db
			.select({
				id: tableTujuanPembelajaran.id,
				lingkupMateri: tableTujuanPembelajaran.lingkupMateri,
				deskripsi: tableTujuanPembelajaran.deskripsi,
				bobot: tableTujuanPembelajaran.bobot
			})
			.from(tableTujuanPembelajaran)
			.where(
				and(
					eq(tableTujuanPembelajaran.mataPelajaranId, mapelId),
					or(
						eq(tableTujuanPembelajaran.jenisAsesmen, 'formatif'),
						isNull(tableTujuanPembelajaran.jenisAsesmen)
					)
				)
			)
			.orderBy(asc(tableTujuanPembelajaran.id)),
		db.query.tableMurid.findMany({
			columns: { id: true, nama: true, agama: true },
			where: and(
				eq(tableMurid.sekolahId, sekolahId),
				eq(tableMurid.kelasId, kelasId),
				kelas.semesterId ? eq(tableMurid.semesterId, kelas.semesterId) : undefined,
				muridAktifDiKelas()
			),
			orderBy: asc(tableMurid.nama)
		}),
		db.query.tableAsesmenSumatif.findMany({
			columns: {
				muridId: true,
				stsTes: true,
				stsNonTes: true,
				sasTes: true,
				sasNonTes: true
			},
			where: eq(tableAsesmenSumatif.mataPelajaranId, mapelId)
		}),
		db.query.tableAsesmenSumatifTujuan.findMany({
			columns: {
				muridId: true,
				tujuanPembelajaranId: true,
				nilai: true
			},
			where: eq(tableAsesmenSumatifTujuan.mataPelajaranId, mapelId)
		})
	]);

	// Filter students for PKS variant subjects only; Agama subjects follow normal class roster.
	const normMapel = mapel.nama.trim().toLowerCase();
	const religionKey =
		pksMapelOptions.find((o) => o.name.trim().toLowerCase() === normMapel)?.key ?? null;
	const muridList = religionKey
		? allMurid.filter((m) => muridAgamaKey(m.agama) === religionKey)
		: allMurid;

	const grouped = groupFormatifByLingkup(
		formatifTps.map((tp) => ({
			id: tp.id,
			lingkupMateri: tp.lingkupMateri,
			bobot: tp.bobot,
			deskripsi: tp.deskripsi
		}))
	);

	type TemplateGroup = {
		label: string;
		cols: Array<{ tpId: number | null; subLabel: string; deskripsi: string }>;
	};
	const lingkupGroups: TemplateGroup[] =
		grouped.length > 0
			? grouped.map((g) => ({
					label: g.lingkupMateri,
					cols: g.cols.map((c, idx) => ({
						tpId: c.id,
						subLabel: `TP ${idx + 1}`,
						deskripsi: c.deskripsi ?? ''
					}))
				}))
			: [
					{
						label: 'Lingkup Materi 1',
						cols: [{ tpId: null, subLabel: 'TP 1', deskripsi: 'Belum ada TP pada mapel ini' }]
					}
				];

	const asesmenByMurid = new Map(existingAsesmen.map((a) => [a.muridId, a]));
	const nilaiByKey = new Map<string, number>();
	for (const n of existingTujuanNilai) {
		if (n.nilai !== null && n.nilai !== undefined) {
			nilaiByKey.set(`${n.muridId}_${n.tujuanPembelajaranId}`, n.nilai);
		}
	}

	const Workbook = await muatWorkbook();
	const wb = new Workbook();
	wb.creator = 'e-Rapor SMK Pratama Mulya';

	const ws = wb.addWorksheet('Nilai');
	const totalTpCols = lingkupGroups.reduce((acc, g) => acc + g.cols.length, 0);
	const totalCols = 1 + totalTpCols + 4; // Nama + TPs + STS(2) + SAS(2)

	// Row 1: Mapel name
	ws.mergeCells(1, 1, 1, totalCols);
	const r1 = ws.getCell(1, 1);
	r1.value = mapel.nama;
	r1.font = { bold: true, size: 13 };
	r1.alignment = { horizontal: 'center', vertical: 'center' };
	ws.getRow(1).height = 22;

	// Row 2: Kelas name
	ws.mergeCells(2, 1, 2, totalCols);
	const r2 = ws.getCell(2, 1);
	r2.value = kelas.nama;
	r2.font = { bold: true, size: 11 };
	r2.alignment = { horizontal: 'center', vertical: 'center' };
	ws.getRow(2).height = 20;

	// Row 3 & 4 headers
	ws.mergeCells(3, 1, 4, 1);
	const namaHead = ws.getCell(3, 1);
	namaHead.value = 'Nama Peserta Didik';
	namaHead.font = { bold: true, color: { argb: 'FF0F172A' } };
	namaHead.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFDBEAFE' } };
	namaHead.alignment = { horizontal: 'center', vertical: 'center', wrapText: true };
	ws.getColumn(1).width = 34;

	let colCursor = 2;
	const flatTpCols: Array<{
		tpId: number | null;
		groupLabel: string;
		subLabel: string;
		deskripsi: string;
	}> = [];
	for (const g of lingkupGroups) {
		const startCol = colCursor;
		const endCol = colCursor + g.cols.length - 1;
		if (endCol > startCol) ws.mergeCells(3, startCol, 3, endCol);
		const gCell = ws.getCell(3, startCol);
		gCell.value = g.label;
		gCell.font = { bold: true, color: { argb: 'FF0F172A' } };
		gCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFDBEAFE' } };
		gCell.alignment = { horizontal: 'center', vertical: 'center', wrapText: true };

		for (const col of g.cols) {
			const subCell = ws.getCell(4, colCursor);
			subCell.value = col.subLabel;
			subCell.font = { bold: true };
			subCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEFF6FF' } };
			subCell.alignment = { horizontal: 'center', vertical: 'center' };
			ws.getColumn(colCursor).width = 11;
			flatTpCols.push({
				tpId: col.tpId,
				groupLabel: g.label,
				subLabel: col.subLabel,
				deskripsi: col.deskripsi
			});
			colCursor += 1;
		}
	}

	// Sumatif Tengah Semester (2 cols)
	const stsStart = colCursor;
	ws.mergeCells(3, stsStart, 3, stsStart + 1);
	const stsHead = ws.getCell(3, stsStart);
	stsHead.value = 'Sumatif Tengah Semester';
	stsHead.font = { bold: true, color: { argb: 'FF0F172A' } };
	stsHead.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEF3C7' } };
	stsHead.alignment = { horizontal: 'center', vertical: 'center', wrapText: true };
	ws.getCell(4, stsStart).value = 'Tes';
	ws.getCell(4, stsStart + 1).value = 'Non-Tes';
	ws.getCell(4, stsStart).font = { bold: true };
	ws.getCell(4, stsStart + 1).font = { bold: true };
	ws.getCell(4, stsStart).alignment = { horizontal: 'center', vertical: 'center' };
	ws.getCell(4, stsStart + 1).alignment = { horizontal: 'center', vertical: 'center' };
	ws.getColumn(stsStart).width = 11;
	ws.getColumn(stsStart + 1).width = 11;
	colCursor += 2;

	// Sumatif Akhir Semester (2 cols)
	const sasStart = colCursor;
	ws.mergeCells(3, sasStart, 3, sasStart + 1);
	const sasHead = ws.getCell(3, sasStart);
	sasHead.value = 'Sumatif Akhir Semester';
	sasHead.font = { bold: true, color: { argb: 'FF0F172A' } };
	sasHead.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFD1FAE5' } };
	sasHead.alignment = { horizontal: 'center', vertical: 'center', wrapText: true };
	ws.getCell(4, sasStart).value = 'Tes';
	ws.getCell(4, sasStart + 1).value = 'Non-Tes';
	ws.getCell(4, sasStart).font = { bold: true };
	ws.getCell(4, sasStart + 1).font = { bold: true };
	ws.getCell(4, sasStart).alignment = { horizontal: 'center', vertical: 'center' };
	ws.getCell(4, sasStart + 1).alignment = { horizontal: 'center', vertical: 'center' };
	ws.getColumn(sasStart).width = 11;
	ws.getColumn(sasStart + 1).width = 11;

	ws.views = [{ state: 'frozen', xSplit: 1, ySplit: 4 }];

	// Row 5+: Students pre-filled with existing scores
	for (const m of muridList) {
		const asesmen = asesmenByMurid.get(m.id);
		const tpValues = flatTpCols.map((col) => {
			if (!col.tpId) return '';
			const v = nilaiByKey.get(`${m.id}_${col.tpId}`);
			return v !== undefined ? v : '';
		});
		const row = ws.addRow([
			m.nama,
			...tpValues,
			asesmen?.stsTes ?? '',
			asesmen?.stsNonTes ?? '',
			asesmen?.sasTes ?? '',
			asesmen?.sasNonTes ?? ''
		]);
		for (let c = 2; c <= totalCols; c++) {
			row.getCell(c).alignment = { horizontal: 'center', vertical: 'center' };
		}
	}

	const guide = wb.addWorksheet('Petunjuk');
	guide.getColumn(1).width = 28;
	guide.getColumn(2).width = 12;
	guide.getColumn(3).width = 64;
	const gTitle = guide.addRow(['Petunjuk Impor Penilaian Mapel']);
	gTitle.getCell(1).font = { bold: true, size: 13 };
	guide.addRow(['1. Isi nilai angka 0 sampai 100 pada sheet Nilai mulai baris ke-5.']);
	guide.addRow(['2. Jangan mengubah struktur baris 1 sampai 4 atau menghapus nama peserta didik.']);
	guide.addRow([
		'3. Nilai akhir dan bobot Lingkup Materi dihitung otomatis oleh sistem saat impor.'
	]);
	guide.addRow([]);
	const gHead = guide.addRow(['Lingkup Materi', 'Kolom', 'Tujuan Pembelajaran']);
	gHead.getCell(1).font = { bold: true };
	gHead.getCell(2).font = { bold: true };
	gHead.getCell(3).font = { bold: true };
	for (const col of flatTpCols) {
		guide.addRow([col.groupLabel, col.subLabel, col.deskripsi]);
	}

	return excelResponse(wb, `Template Nilai ${mapel.nama} - ${kelas.nama}.xlsx`);
};
