import { menurutNamaAnggota } from '$lib/urutan-nama';
import { formatNamaPeserta } from '$lib/nama-peserta';
import db from '$lib/server/db';
import { resolveSekolahAcademicContext } from '$lib/server/db/academic';
import { queryInChunks } from '$lib/server/db/chunk';
import { tablePklKelompok, tablePklNilai, tablePklTujuan } from '$lib/server/db/schema';
import { excelResponse } from '$lib/server/excel-helpers';
import { muatWorkbook } from '$lib/server/import-data/excel';
import { canAccessKelas } from '$lib/server/kelas-akses';
import { error } from '@sveltejs/kit';
import { and, asc, eq, inArray } from 'drizzle-orm';
import { isAdminUser, isAuthorizedUser } from '../../../pengguna/permissions';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ locals, url }) => {
	const user = locals.user;
	if (!user) throw error(401, 'Silakan login terlebih dahulu.');
	if (!isAuthorizedUser(['input_nilai_pkl'], user)) {
		throw error(403, 'Anda tidak memiliki izin mengunduh template nilai PKL.');
	}
	const sekolahId = locals.sekolah?.id ?? null;
	if (!sekolahId) throw error(401, 'Sekolah aktif tidak ditemukan.');

	const kelompokId = Number(
		url.searchParams.get('kelompok_id') ?? url.searchParams.get('kelompok') ?? ''
	);
	if (!Number.isInteger(kelompokId) || kelompokId <= 0) {
		throw error(400, 'Pilih kelompok PKL terlebih dahulu.');
	}

	const activeSemesterId =
		locals.activeSemesterId ?? (await resolveSekolahAcademicContext(sekolahId)).activeSemesterId;

	const kelompok = await db.query.tablePklKelompok.findFirst({
		columns: { id: true, kelasId: true, nama: true },
		with: {
			kelas: { columns: { nama: true, semesterId: true } },
			anggota: {
				columns: { id: true, muridId: true, catatan: true },
				with: { murid: { columns: { id: true, nis: true, nisn: true, nama: true } } }
			}
		},
		where: and(eq(tablePklKelompok.id, kelompokId), eq(tablePklKelompok.sekolahId, sekolahId))
	});
	if (!kelompok || (activeSemesterId && kelompok.kelas?.semesterId !== activeSemesterId)) {
		throw error(404, 'Kelompok PKL tidak ditemukan pada semester aktif.');
	}
	if (!isAdminUser(user) && !(await canAccessKelas(user, sekolahId, kelompok.kelasId))) {
		throw error(403, 'Anda tidak berwenang mengakses kelompok PKL ini.');
	}

	const tujuanList = await db.query.tablePklTujuan.findMany({
		columns: { id: true, urutan: true, deskripsi: true },
		where: eq(tablePklTujuan.sekolahId, sekolahId),
		orderBy: [asc(tablePklTujuan.urutan), asc(tablePklTujuan.id)]
	});
	if (!tujuanList.length) {
		throw error(
			400,
			'Tujuan pembelajaran PKL belum diatur. Tambahkan terlebih dahulu di menu PKL.'
		);
	}

	const anggota = [...kelompok.anggota].sort(menurutNamaAnggota);
	const memberIds = anggota.map((a) => a.muridId);

	const nilaiRows = memberIds.length
		? await queryInChunks(memberIds, (ids) =>
				db
					.select({
						muridId: tablePklNilai.muridId,
						tujuanId: tablePklNilai.tujuanId,
						nilais: tablePklNilai.nilais
					})
					.from(tablePklNilai)
					.where(and(eq(tablePklNilai.sekolahId, sekolahId), inArray(tablePklNilai.muridId, ids)))
			)
		: [];
	const nilaiMap = new Map<string, string>();
	for (const r of nilaiRows) {
		nilaiMap.set(`${r.muridId}_${r.tujuanId}`, r.nilais);
	}

	const Workbook = await muatWorkbook();
	const wb = new Workbook();
	wb.creator = 'e-Rapor SMK Pratama Mulya';

	const ws = wb.addWorksheet('Nilai PKL');
	const totalCols = 5 + tujuanList.length;
	ws.mergeCells(1, 1, 1, totalCols);
	const titleCell = ws.getCell(1, 1);
	titleCell.value = `Nilai PKL - ${kelompok.nama}${kelompok.kelas?.nama ? ` (${kelompok.kelas.nama})` : ''}`;
	titleCell.font = { bold: true, size: 13 };
	titleCell.alignment = { horizontal: 'center', vertical: 'center' };
	ws.getRow(1).height = 24;

	const headers = [
		{ label: 'No', width: 6 },
		{ label: 'NIS', width: 15 },
		{ label: 'NISN', width: 15 },
		{ label: 'Nama Peserta Didik', width: 32 },
		...tujuanList.map((_, i) => ({ label: `TP ${i + 1}`, width: 12 })),
		{ label: 'Catatan PKL', width: 42 }
	];
	headers.forEach((h, i) => {
		const cell = ws.getRow(2).getCell(i + 1);
		cell.value = h.label;
		cell.font = { bold: true, color: { argb: 'FF0F172A' } };
		cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFDBEAFE' } };
		cell.alignment = { horizontal: 'center', vertical: 'center', wrapText: true };
		ws.getColumn(i + 1).width = h.width;
	});
	ws.getColumn(2).numFmt = '@';
	ws.getColumn(3).numFmt = '@';
	ws.views = [{ state: 'frozen', ySplit: 2 }];

	anggota.forEach((item, idx) => {
		const scores = tujuanList.map((t) => {
			const raw = nilaiMap.get(`${item.muridId}_${t.id}`);
			if (raw === undefined || raw === '') return '';
			const num = Number(raw);
			return Number.isFinite(num) ? num : raw;
		});
		const row = ws.addRow([
			idx + 1,
			item.murid.nis ?? '',
			item.murid.nisn ?? '',
			formatNamaPeserta(item.murid.nama),
			...scores,
			item.catatan ?? ''
		]);
		row.getCell(1).alignment = { horizontal: 'center', vertical: 'center' };
		row.getCell(2).numFmt = '@';
		row.getCell(3).numFmt = '@';
		for (let c = 5; c < totalCols; c++) {
			row.getCell(c).alignment = { horizontal: 'center', vertical: 'center' };
		}
		row.getCell(totalCols).alignment = { vertical: 'top', wrapText: true };
	});

	const guide = wb.addWorksheet('Petunjuk');
	guide.getColumn(1).width = 14;
	guide.getColumn(2).width = 72;
	const gTitle = guide.addRow(['Petunjuk Impor Nilai PKL']);
	gTitle.getCell(1).font = { bold: true, size: 13 };
	guide.addRow(['1.', 'Isi nilai angka 0 sampai 100 pada kolom TP 1, TP 2, dan seterusnya.']);
	guide.addRow([
		'2.',
		'Predikat (Sangat Baik / Baik / Cukup / Perlu Bimbingan) dihitung otomatis.'
	]);
	guide.addRow(['3.', 'Sel yang dibiarkan kosong akan dilewati (tidak menghapus nilai lama).']);
	guide.addRow([]);
	const gHead = guide.addRow(['Kolom', 'Deskripsi Tujuan Pembelajaran PKL']);
	gHead.getCell(1).font = { bold: true };
	gHead.getCell(2).font = { bold: true };
	tujuanList.forEach((t, i) => {
		guide.addRow([`TP ${i + 1}`, t.deskripsi]);
	});

	return excelResponse(wb, `Template Nilai PKL - ${kelompok.nama}.xlsx`);
};
