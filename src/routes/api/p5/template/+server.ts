import { menurutNama } from '$lib/urutan-nama';
import { formatNamaPeserta } from '$lib/nama-peserta';
import db from '$lib/server/db';
import { resolveSekolahAcademicContext } from '$lib/server/db/academic';
import { tableP5Anggota, tableP5Nilai, tableP5Projek } from '$lib/server/db/schema';
import { excelResponse } from '$lib/server/excel-helpers';
import { muatWorkbook } from '$lib/server/import-data/excel';
import { canAccessKelas } from '$lib/server/kelas-akses';
import { error } from '@sveltejs/kit';
import { and, desc, eq } from 'drizzle-orm';
import { isAdminUser, isAuthorizedUser } from '../../../pengguna/permissions';
import type { RequestHandler } from './$types';

const P5_DIMENSI = [
	'Berkebinekaan Global',
	'Bergotong Royong',
	'Bermasyarakat',
	'Bernalar Kritis',
	'Kreatif'
] as const;

export const GET: RequestHandler = async ({ locals, url }) => {
	const user = locals.user;
	if (!user) throw error(401, 'Silakan login terlebih dahulu.');
	if (!isAuthorizedUser(['input_nilai_p5'], user)) {
		throw error(403, 'Anda tidak memiliki izin mengunduh template nilai P5.');
	}
	const sekolahId = locals.sekolah?.id ?? null;
	if (!sekolahId) throw error(401, 'Sekolah aktif tidak ditemukan.');

	const projekId = Number(
		url.searchParams.get('projek_id') ?? url.searchParams.get('projek') ?? ''
	);
	if (!Number.isInteger(projekId) || projekId <= 0) {
		throw error(400, 'Pilih projek P5 terlebih dahulu.');
	}

	const activeSemesterId =
		locals.activeSemesterId ?? (await resolveSekolahAcademicContext(sekolahId)).activeSemesterId;

	const projek = await db.query.tableP5Projek.findFirst({
		where: and(eq(tableP5Projek.id, projekId), eq(tableP5Projek.sekolahId, sekolahId)),
		with: {
			kelas: { columns: { id: true, nama: true, semesterId: true } }
		}
	});
	if (!projek || (activeSemesterId && projek.kelas?.semesterId !== activeSemesterId)) {
		throw error(404, 'Projek P5 tidak ditemukan pada semester aktif.');
	}

	if (
		!isAdminUser(user) &&
		!(projek.pembinaPegawaiId && user.pegawaiId === projek.pembinaPegawaiId) &&
		!(projek.kelasId && (await canAccessKelas(user, sekolahId, projek.kelasId)))
	) {
		throw error(403, 'Anda tidak berwenang mengakses projek P5 ini.');
	}

	const rawAnggota = await db.query.tableP5Anggota.findMany({
		columns: { muridId: true },
		where: eq(tableP5Anggota.projekId, projekId),
		with: { murid: { columns: { id: true, nis: true, nisn: true, nama: true } } }
	});
	const anggota = rawAnggota.map((r) => r.murid).sort(menurutNama);

	const existingNilai = await db.query.tableP5Nilai.findMany({
		columns: { muridId: true, dimensi: true, rating: true, id: true },
		where: eq(tableP5Nilai.projekId, projekId),
		orderBy: desc(tableP5Nilai.id)
	});
	const nilaiByMurid = new Map<number, Record<string, string>>();
	for (const n of existingNilai) {
		const rec = nilaiByMurid.get(n.muridId) ?? {};
		if (!(n.dimensi in rec)) rec[n.dimensi] = n.rating;
		nilaiByMurid.set(n.muridId, rec);
	}

	const Workbook = await muatWorkbook();
	const wb = new Workbook();
	wb.creator = 'e-Rapor SMK Pratama Mulya';

	const ws = wb.addWorksheet('Nilai P5');
	const totalCols = 4 + P5_DIMENSI.length;
	ws.mergeCells(1, 1, 1, totalCols);
	const titleCell = ws.getCell(1, 1);
	titleCell.value = `Nilai P5 - ${projek.judul}${projek.kelas?.nama ? ` (${projek.kelas.nama})` : ''}`;
	titleCell.font = { bold: true, size: 13 };
	titleCell.alignment = { horizontal: 'center', vertical: 'center' };
	ws.getRow(1).height = 24;

	const headers = [
		{ label: 'No', width: 6 },
		{ label: 'NIS', width: 15 },
		{ label: 'NISN', width: 15 },
		{ label: 'Nama Peserta Didik', width: 32 },
		...P5_DIMENSI.map((dim) => ({ label: dim, width: 22 }))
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

	anggota.forEach((m, idx) => {
		const existing = nilaiByMurid.get(m.id) ?? {};
		const rowValues = [
			idx + 1,
			m.nis ?? '',
			m.nisn ?? '',
			formatNamaPeserta(m.nama),
			...P5_DIMENSI.map((dim) => existing[dim] ?? '')
		];
		const row = ws.addRow(rowValues);
		row.getCell(1).alignment = { horizontal: 'center', vertical: 'center' };
		row.getCell(2).numFmt = '@';
		row.getCell(3).numFmt = '@';
		for (let c = 5; c <= totalCols; c++) {
			const cell = row.getCell(c);
			cell.alignment = { horizontal: 'center', vertical: 'center' };
			cell.dataValidation = {
				type: 'list',
				allowBlank: true,
				formulae: ['"BB,MB,BSH,BSB"']
			};
		}
	});

	const guide = wb.addWorksheet('Petunjuk');
	guide.getColumn(1).width = 18;
	guide.getColumn(2).width = 56;
	const gTitle = guide.addRow(['Petunjuk Impor Nilai P5']);
	gTitle.getCell(1).font = { bold: true, size: 13 };
	guide.addRow([
		'1.',
		'Isi setiap kolom dimensi dengan kode BB, MB, BSH, atau BSB (atau nama lengkapnya).'
	]);
	guide.addRow(['2.', 'Sel yang dibiarkan kosong akan dilewati (tidak menghapus nilai lama).']);
	guide.addRow([]);
	const gHead = guide.addRow(['Kode', 'Keterangan']);
	gHead.getCell(1).font = { bold: true };
	gHead.getCell(2).font = { bold: true };
	guide.addRow(['BB', 'Belum Berkembang']);
	guide.addRow(['MB', 'Mulai Berkembang']);
	guide.addRow(['BSH', 'Berkembang Sesuai Harapan']);
	guide.addRow(['BSB', 'Berkembang Sangat Baik']);

	return excelResponse(wb, `Template Nilai P5 - ${projek.judul}.xlsx`);
};
