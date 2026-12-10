import ExcelJS from 'exceljs';
import { and, asc, eq } from 'drizzle-orm';
import type { RequestHandler } from './$types';
import db from '$lib/server/db';
import { ensureProgramUnggulanSchema } from '$lib/server/db/ensure-program-unggulan';
import {
	tableProgramUnggulan,
	tableProgramUnggulanMateri,
	tableProgramUnggulanNilai
} from '$lib/server/db/schema';
import { safeExcelFilename } from '$lib/server/excel-helpers';
import { nilaiKePredikat } from '$lib/program-unggulan';
import { canManageProgramUnggulan } from '$lib/server/program-unggulan';

function jsonError(message: string, status: number) {
	return new Response(JSON.stringify({ message }), {
		status,
		headers: { 'Content-Type': 'application/json' }
	});
}

export const GET: RequestHandler = async ({ params, locals }) => {
	if (!locals.user || !locals.sekolah?.id) {
		return jsonError('Silakan login terlebih dahulu.', 401);
	}
	const programId = Number(params.id);
	if (!Number.isInteger(programId) || programId <= 0) {
		return jsonError('ID program tidak valid.', 400);
	}

	await ensureProgramUnggulanSchema();

	const program = await db.query.tableProgramUnggulan.findFirst({
		where: and(
			eq(tableProgramUnggulan.id, programId),
			eq(tableProgramUnggulan.sekolahId, locals.sekolah.id)
		),
		with: {
			materi: {
				columns: { id: true, urutan: true, judul: true },
				orderBy: [asc(tableProgramUnggulanMateri.urutan), asc(tableProgramUnggulanMateri.id)]
			},
			peserta: {
				columns: { muridId: true, deskripsi: true },
				with: {
					murid: {
						columns: { id: true, nama: true, nis: true, nisn: true },
						with: { kelas: { columns: { nama: true } } }
					}
				}
			}
		}
	});

	if (!program) {
		return jsonError('Program unggulan tidak ditemukan.', 404);
	}
	if (!canManageProgramUnggulan(locals.user, program)) {
		return jsonError('Anda tidak memiliki izin mengunduh template program ini.', 403);
	}

	const nilaiRows = await db.query.tableProgramUnggulanNilai.findMany({
		columns: { muridId: true, materiId: true, nilai: true },
		where: eq(tableProgramUnggulanNilai.programId, program.id)
	});
	const nilaiMap = new Map<string, number>();
	for (const n of nilaiRows) {
		nilaiMap.set(`${n.muridId}:${n.materiId}`, n.nilai);
	}

	const pesertaSorted = program.peserta
		.filter((p) => Boolean(p.murid))
		.sort((a, b) => {
			const kCmp = (a.murid?.kelas?.nama ?? '').localeCompare(b.murid?.kelas?.nama ?? '', 'id');
			if (kCmp !== 0) return kCmp;
			return (a.murid?.nama ?? '').localeCompare(b.murid?.nama ?? '', 'id');
		});

	const workbook = new ExcelJS.Workbook();
	const ws = workbook.addWorksheet('Nilai Program Unggulan');

	const headers = [
		'No',
		'NIS',
		'NISN',
		'Nama',
		'Kelas',
		...program.materi.map((m, idx) => `M${idx + 1}: ${m.judul}`),
		'Deskripsi (Opsional)'
	];

	ws.addRow([`Template Predikat Program Unggulan: ${program.nama} (${program.judul})`]);
	ws.addRow([
		'Isi predikat A (Sangat Baik), B (Baik), atau C (Cukup) pada setiap kolom materi. Predikat akhir dan deskripsi dihitung otomatis.'
	]);
	const headerRow = ws.addRow(headers);

	ws.mergeCells(1, 1, 1, headers.length);
	ws.mergeCells(2, 1, 2, headers.length);
	ws.getCell(1, 1).font = { bold: true, size: 12 };
	ws.getCell(2, 1).font = { italic: true, size: 10, color: { argb: 'FF475569' } };

	headerRow.eachCell((cell) => {
		cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
		cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1D4ED8' } };
		cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
		cell.border = {
			top: { style: 'thin' },
			left: { style: 'thin' },
			bottom: { style: 'thin' },
			right: { style: 'thin' }
		};
	});
	headerRow.height = 28;

	pesertaSorted.forEach((peserta, idx) => {
		const m = peserta.murid!;
		const scoreCells = program.materi.map((mat) => {
			const val = nilaiMap.get(`${m.id}:${mat.id}`);
			return val !== undefined ? (nilaiKePredikat(val, program.batasA, program.batasB) ?? '') : '';
		});
		const row = ws.addRow([
			idx + 1,
			m.nis ?? '',
			m.nisn ?? '',
			m.nama,
			m.kelas?.nama ?? '',
			...scoreCells,
			peserta.deskripsi ?? ''
		]);
		row.eachCell((cell, colNumber) => {
			cell.border = {
				top: { style: 'thin', color: { argb: 'FFE2E8F0' } },
				left: { style: 'thin', color: { argb: 'FFE2E8F0' } },
				bottom: { style: 'thin', color: { argb: 'FFE2E8F0' } },
				right: { style: 'thin', color: { argb: 'FFE2E8F0' } }
			};
			if (colNumber === 1 || (colNumber >= 6 && colNumber < headers.length)) {
				cell.alignment = { horizontal: 'center', vertical: 'middle' };
			}
			if (colNumber >= 6 && colNumber < headers.length) {
				cell.dataValidation = {
					type: 'list',
					allowBlank: true,
					formulae: ['"A,B,C"']
				};
			}
		});
	});

	ws.getColumn(1).width = 6;
	ws.getColumn(2).width = 16;
	ws.getColumn(3).width = 16;
	ws.getColumn(4).width = 30;
	ws.getColumn(5).width = 14;
	for (let i = 0; i < program.materi.length; i += 1) {
		ws.getColumn(6 + i).width = 20;
	}
	ws.getColumn(headers.length).width = 40;
	ws.views = [{ state: 'frozen', ySplit: 3 }];

	const guide = workbook.addWorksheet('Petunjuk');
	guide.addRow(['Petunjuk Pengisian Template Predikat Program Unggulan']);
	guide.addRow(['1. Jangan mengubah urutan/header kolom M1, M2, dst.']);
	guide.addRow(['2. Pilih atau ketik predikat A, B, atau C pada kolom materi untuk tiap peserta.']);
	guide.addRow(['   Keterangan: A = Sangat Baik, B = Baik, C = Cukup.']);
	guide.addRow([
		'3. Kolom Deskripsi (Opsional) boleh dikosongkan agar aplikasi membuat deskripsi otomatis dari capaian materi.'
	]);
	guide.getColumn(1).width = 90;

	const buffer = await workbook.xlsx.writeBuffer();
	const filename = safeExcelFilename(`Template_Program_Unggulan_${program.nama}`);

	return new Response(
		new Blob([buffer as BlobPart], {
			type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
		}),
		{
			headers: {
				'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
				'Content-Disposition': `attachment; filename="${filename}.xlsx"`,
				'Cache-Control': 'no-store'
			}
		}
	);
};
