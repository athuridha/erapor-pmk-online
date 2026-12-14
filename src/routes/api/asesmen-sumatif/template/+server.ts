import { kelompokTemplate } from '$lib/excel/kolom-nilai';
import { urutkanPeserta } from '$lib/nilai-sumatif-peserta';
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
import { and, asc, eq } from 'drizzle-orm';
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

	const [tujuan, allMurid, existingAsesmen, existingTujuanNilai] = await Promise.all([
		db.query.tableTujuanPembelajaran.findMany({
			columns: { id: true, lingkupMateri: true, deskripsi: true, jenisAsesmen: true },
			where: eq(tableTujuanPembelajaran.mataPelajaranId, mapelId),
			orderBy: asc(tableTujuanPembelajaran.id)
		}),
		db.query.tableMurid.findMany({
			columns: { id: true, nama: true, agama: true },
			where: and(
				eq(tableMurid.sekolahId, sekolahId),
				eq(tableMurid.kelasId, kelasId),
				kelas.semesterId ? eq(tableMurid.semesterId, kelas.semesterId) : undefined,
				muridAktifDiKelas()
			)
		}),
		db.query.tableAsesmenSumatif.findMany({
			columns: {
				muridId: true,
				stsTes: true,
				stsNonTes: true,
				sasTes: true,
				sasNonTes: true,
				sts: true,
				sas: true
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

	const groups = kelompokTemplate(tujuan);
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
	const totalCols = 1 + groups.reduce((acc, g) => acc + g.cols.length, 0);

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
	for (const g of groups) {
		const startCol = colCursor;
		const endCol = colCursor + g.cols.length - 1;
		if (endCol > startCol) ws.mergeCells(3, startCol, 3, endCol);
		const gCell = ws.getCell(3, startCol);
		gCell.value = g.label;
		gCell.font = { bold: true, color: { argb: 'FF0F172A' } };
		const argb = g === groups.at(-1) ? 'FFD1FAE5' : g === groups.at(-2) ? 'FFFEF3C7' : 'FFDBEAFE';
		gCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb } };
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

	ws.views = [{ state: 'frozen', xSplit: 1, ySplit: 4 }];

	// Row 5+: Students pre-filled with existing scores
	for (const m of urutkanPeserta(muridList)) {
		const asesmen = asesmenByMurid.get(m.id);
		const values = flatTpCols.map((col) => {
			if (col.tpId != null) return nilaiByKey.get(`${m.id}_${col.tpId}`) ?? '';
			const tengah = col.groupLabel === 'Sumatif Tengah Semester';
			const tes = tengah ? asesmen?.stsTes : asesmen?.sasTes;
			const nonTes = tengah ? asesmen?.stsNonTes : asesmen?.sasNonTes;
			const total = tengah ? asesmen?.sts : asesmen?.sas;
			if (col.subLabel === 'Non-Tes') return nonTes ?? '';
			return tes ?? (nonTes == null ? total : null) ?? '';
		});
		const row = ws.addRow([m.nama, ...values]);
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
	guide.addRow(['4. Sel kosong mempertahankan nilai yang sudah tersimpan.']);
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
