import type { RequestHandler } from '@sveltejs/kit';
import db from '$lib/server/db';
import { resolveSekolahAcademicContext } from '$lib/server/db/academic';
import { ensureKokurikulerSchema } from '$lib/server/db/ensure-kokurikuler';
import {
	tableAsesmenKokurikuler,
	tableKelas,
	tableKokurikuler,
	tableMurid
} from '$lib/server/db/schema';
import { type NilaiKategori, sanitizeDimensionList } from '$lib/kokurikuler';
import { profilPelajarPancasilaDimensionLabelByKey } from '$lib/statics';
import { and, eq } from 'drizzle-orm';
import { json } from '@sveltejs/kit';
import { excelCellText, loadExcelWorkbook, normalizeNameKey } from '$lib/server/excel-helpers';

export const POST: RequestHandler = async ({ request, locals }) => {
	try {
		await ensureKokurikulerSchema();
		if (!locals.user) {
			return json({ success: false, message: 'Silakan login terlebih dahulu' }, { status: 401 });
		}

		const formData = await request.formData();
		const kokurikulerIdRaw = formData.get('kokurikulerId')?.toString();
		const kelasIdRaw = formData.get('kelasId')?.toString();
		const file = formData.get('file') as File | null;

		if (!kokurikulerIdRaw || !kelasIdRaw || !locals.sekolah?.id || !file) {
			return json({ success: false, message: 'Data tidak lengkap' }, { status: 400 });
		}

		const kokurikulerId = Number(kokurikulerIdRaw);
		const kelasId = Number(kelasIdRaw);
		if (!Number.isInteger(kokurikulerId) || !Number.isInteger(kelasId)) {
			return json({ success: false, message: 'ID tidak valid' }, { status: 400 });
		}

		const activeSemesterId =
			locals.activeSemesterId ??
			(await resolveSekolahAcademicContext(locals.sekolah.id)).activeSemesterId;

		const kelas = await db.query.tableKelas.findFirst({
			where: and(
				eq(tableKelas.id, kelasId),
				eq(tableKelas.sekolahId, locals.sekolah.id),
				activeSemesterId ? eq(tableKelas.semesterId, activeSemesterId) : undefined
			),
			columns: { id: true, semesterId: true }
		});
		if (!kelas) {
			return json({ success: false, message: 'Kelas tidak ditemukan' }, { status: 404 });
		}

		const kokurikuler = await db.query.tableKokurikuler.findFirst({
			where: eq(tableKokurikuler.id, kokurikulerId)
		});

		if (!kokurikuler || kokurikuler.kelasId !== kelasId) {
			return json({ success: false, message: 'Kokurikuler tidak ditemukan' }, { status: 404 });
		}

		if (!kokurikuler.pembinaUserId) {
			return json(
				{
					success: false,
					message: 'Pembina kokurikuler belum ditentukan di menu Kokurikuler.'
				},
				{ status: 403 }
			);
		}
		if (kokurikuler.pembinaUserId !== locals.user.id) {
			return json(
				{
					success: false,
					message: 'Hanya pembina kokurikuler yang dipilih yang dapat mengimpor nilai kegiatan ini.'
				},
				{ status: 403 }
			);
		}

		const dimensiKeys = sanitizeDimensionList(kokurikuler.dimensi);
		const dimensiLabels = dimensiKeys.map(
			(key) => profilPelajarPancasilaDimensionLabelByKey[key] ?? key
		);

		const loaded = await loadExcelWorkbook(file);
		if (!loaded.ok) {
			return json({ success: false, message: loaded.error }, { status: loaded.status });
		}
		// eslint-disable-next-line @typescript-eslint/no-explicit-any
		const worksheet: any = loaded.sheet;

		if (!worksheet) {
			return json({ success: false, message: 'File Excel tidak valid' }, { status: 400 });
		}

		// Validate file name matches selected kokurikuler (Row 1)
		const fileTujuan = excelCellText(worksheet.getCell(1, 1).value);
		if (fileTujuan && fileTujuan !== kokurikuler.tujuan) {
			return json(
				{
					success: false,
					message: `File tidak sesuai! File berisi "${fileTujuan}" tetapi Anda memilih "${kokurikuler.tujuan}". Pastikan file yang diupload sudah benar.`
				},
				{ status: 400 }
			);
		}

		// Parse headers — Row 3
		const headerRow = worksheet.getRow(3);
		const headers: string[] = [];
		headerRow?.eachCell((cell: { value: unknown }) => {
			headers.push(excelCellText(cell.value));
		});

		if (headers.length < 2) {
			return json({ success: false, message: 'Format file tidak sesuai' }, { status: 400 });
		}

		// Validate dimensi column count
		const dataColumnsCount = headers.length - 2;
		const expectedDimensiCount = dimensiLabels.length;
		if (dataColumnsCount !== expectedDimensiCount) {
			return json(
				{
					success: false,
					message: `Struktur file tidak sesuai! File memiliki ${dataColumnsCount} kolom dimensi tetapi kokurikuler ini memiliki ${expectedDimensiCount} dimensi. Pastikan download template terbaru.`
				},
				{ status: 400 }
			);
		}

		// Build column-to-dimensiKey map
		const colToDimensiMap = new Map<number, string>();
		for (let i = 0; i < dimensiKeys.length; i++) {
			colToDimensiMap.set(3 + i, dimensiKeys[i]);
		}

		// Get all murid to find by name
		const allMurid = await db.query.tableMurid.findMany({
			columns: { id: true, nama: true },
			where: and(eq(tableMurid.kelasId, kelasId), eq(tableMurid.semesterId, kelas.semesterId))
		});

		const muridByName = new Map(allMurid.map((m) => [normalizeNameKey(m.nama), m.id]));

		let importedCount = 0;
		let skippedCount = 0;

		const insertOperations: Array<{
			muridId: number;
			kokurikulerId: number;
			dimensi: string;
			kategori: NilaiKategori;
			dinilaiPada: string;
		}> = [];

		// eslint-disable-next-line @typescript-eslint/no-explicit-any
		worksheet.eachRow((row: any, rowNumber: number) => {
			if (rowNumber <= 3) return;

			const muridNama = excelCellText(row.getCell(2).value);
			if (!muridNama) {
				skippedCount++;
				return;
			}

			const muridId = muridByName.get(normalizeNameKey(muridNama));
			if (!muridId) {
				skippedCount++;
				return;
			}

			for (const [col, dimensiKey] of colToDimensiMap) {
				const kategoriRaw = excelCellText(row.getCell(col).value).toLowerCase();
				if (!kategoriRaw) continue;

				let kategori: string;

				if (kategoriRaw === 'sangat baik' || kategoriRaw === 'sangat-baik') {
					kategori = 'sangat-baik';
				} else if (kategoriRaw === 'baik') {
					kategori = 'baik';
				} else if (kategoriRaw === 'cukup') {
					kategori = 'cukup';
				} else if (kategoriRaw === 'perlu bimbingan' || kategoriRaw === 'perlu-bimbingan') {
					kategori = 'perlu-bimbingan';
				} else {
					continue;
				}

				const now = new Date().toISOString();
				insertOperations.push({
					muridId,
					kokurikulerId,
					dimensi: dimensiKey,
					kategori: kategori as NilaiKategori,
					dinilaiPada: now
				});
				importedCount++;
			}
		});

		try {
			await db.transaction(async (tx) => {
				for (const op of insertOperations) {
					await tx
						.insert(tableAsesmenKokurikuler)
						.values({
							muridId: op.muridId,
							kokurikulerId: op.kokurikulerId,
							dimensi: op.dimensi,
							kategori: op.kategori,
							dinilaiPada: op.dinilaiPada
						})
						.onConflictDoUpdate({
							target: [
								tableAsesmenKokurikuler.muridId,
								tableAsesmenKokurikuler.kokurikulerId,
								tableAsesmenKokurikuler.dimensi
							],
							set: {
								kategori: op.kategori,
								dinilaiPada: op.dinilaiPada,
								updatedAt: new Date().toISOString()
							}
						});
				}
			});
		} catch (err) {
			console.error('Error inserting asesmen dalam transaksi:', err);
			return json(
				{ success: false, message: 'Gagal menyimpan data import ke database' },
				{ status: 500 }
			);
		}

		return json({
			success: true,
			message: `Import selesai. Berhasil: ${importedCount}, Terlewatkan: ${skippedCount}`
		});
	} catch (err) {
		console.error('Import error:', err);
		return json(
			{ success: false, message: 'Terjadi kesalahan saat memproses file' },
			{ status: 500 }
		);
	}
};
