import type { RequestHandler } from '@sveltejs/kit';
import db from '$lib/server/db';
import { resolveSekolahAcademicContext } from '$lib/server/db/academic';
import { resolveEkstrakurikulerPeserta } from '$lib/server/ekstrakurikuler-anggota';
import {
	tableAsesmenEkstrakurikuler,
	tableEkstrakurikuler,
	tableEkstrakurikulerTujuan,
	tableKelas
} from '$lib/server/db/schema';
import { canAccessKelas } from '$lib/server/kelas-akses';
import { type EkstrakurikulerNilaiKategori } from '$lib/ekstrakurikuler';
import { and, eq, asc } from 'drizzle-orm';
import { excelCellText, loadExcelWorkbook } from '$lib/server/excel-helpers';
import { isHttpError, json } from '@sveltejs/kit';
import { isAdminUser, isAuthorizedUser } from '../../../pengguna/permissions';

export const POST: RequestHandler = async ({ request, locals }) => {
	try {
		const user = locals.user;
		if (!user) {
			return json({ success: false, message: 'Silakan login terlebih dahulu' }, { status: 401 });
		}
		if (
			!isAdminUser(user) &&
			user.type !== 'wali_kelas' &&
			!isAuthorizedUser(['input_nilai_nilai_ekstrakurikuler'], user)
		) {
			return json({ success: false, message: 'Anda tidak memiliki izin' }, { status: 403 });
		}

		const formData = await request.formData();
		const ekstrakurikulerIdRaw = formData.get('ekstrakurikulerId')?.toString();
		const kelasIdRaw = formData.get('kelasId')?.toString();
		const file = formData.get('file') as File | null;

		if (!ekstrakurikulerIdRaw || !locals.sekolah?.id || !file) {
			return json({ success: false, message: 'Data tidak lengkap' }, { status: 400 });
		}

		const ekstrakurikulerId = Number(ekstrakurikulerIdRaw);
		const kelasId = Number(kelasIdRaw ?? 0) || 0;
		const isPembinaUser = user.type === 'pembina_eskul';
		if (!Number.isInteger(ekstrakurikulerId) || (!isPembinaUser && kelasId <= 0)) {
			return json({ success: false, message: 'ID tidak valid' }, { status: 400 });
		}

		const activeSemesterId =
			locals.activeSemesterId ??
			(await resolveSekolahAcademicContext(locals.sekolah.id)).activeSemesterId;

		const ekstrakurikuler = await db.query.tableEkstrakurikuler.findFirst({
			where: eq(tableEkstrakurikuler.id, ekstrakurikulerId)
		});

		if (!ekstrakurikuler) {
			return json({ success: false, message: 'Ekstrakurikuler tidak ditemukan' }, { status: 404 });
		}
		const ekstraKelas = await db.query.tableKelas.findFirst({
			columns: { id: true, sekolahId: true, semesterId: true },
			where: and(
				eq(tableKelas.id, ekstrakurikuler.kelasId),
				eq(tableKelas.sekolahId, locals.sekolah.id),
				activeSemesterId ? eq(tableKelas.semesterId, activeSemesterId) : undefined
			)
		});
		if (!ekstraKelas) {
			return json(
				{ success: false, message: 'Ekstrakurikuler tidak ditemukan pada semester aktif' },
				{ status: 404 }
			);
		}

		if (isPembinaUser) {
			if (ekstrakurikuler.pembinaUserId !== user.id) {
				return json(
					{ success: false, message: 'Ekstrakurikuler ini bukan binaan Anda' },
					{ status: 403 }
				);
			}
		} else {
			const kelasRow = await db.query.tableKelas.findFirst({
				columns: { id: true, semesterId: true },
				where: and(
					eq(tableKelas.id, kelasId),
					eq(tableKelas.sekolahId, locals.sekolah.id),
					activeSemesterId ? eq(tableKelas.semesterId, activeSemesterId) : undefined
				)
			});
			if (!kelasRow) {
				return json({ success: false, message: 'Kelas tidak ditemukan' }, { status: 404 });
			}
			if (!(await canAccessKelas(user, locals.sekolah.id, kelasId))) {
				return json(
					{ success: false, message: 'Anda tidak memiliki akses ke kelas ini' },
					{ status: 403 }
				);
			}
			if (
				(ekstrakurikuler.kelasId !== kelasId && ekstrakurikuler.semuaKelas !== 1) ||
				ekstraKelas.semesterId !== kelasRow.semesterId
			) {
				return json(
					{ success: false, message: 'Ekstrakurikuler tidak ditemukan' },
					{ status: 404 }
				);
			}
		}

		const tujuanList = await db.query.tableEkstrakurikulerTujuan.findMany({
			where: eq(tableEkstrakurikulerTujuan.ekstrakurikulerId, ekstrakurikulerId),
			orderBy: [asc(tableEkstrakurikulerTujuan.createdAt), asc(tableEkstrakurikulerTujuan.id)],
			columns: { id: true, deskripsi: true }
		});

		const loaded = await loadExcelWorkbook(file);
		if (!loaded.ok) {
			return json({ success: false, message: loaded.error }, { status: loaded.status });
		}
		const worksheet = loaded.sheet;

		// Validate file name matches selected ekstrakurikuler (Row 1)
		const fileNama = excelCellText(worksheet.getCell(1, 1).value);
		if (fileNama && fileNama !== ekstrakurikuler.nama) {
			return json(
				{
					success: false,
					message: `File tidak sesuai! File berisi "${fileNama}" tetapi Anda memilih "${ekstrakurikuler.nama}". Pastikan file yang diupload sudah benar.`
				},
				{ status: 400 }
			);
		}

		// Parse headers — Row 3 contains TP 1, TP 2, ...
		const headerRow = worksheet.getRow(3);
		const headers: string[] = [];
		headerRow.eachCell((cell) => {
			headers.push(excelCellText(cell.value));
		});

		if (headers.length < 2) {
			return json({ success: false, message: 'Format file tidak sesuai' }, { status: 400 });
		}

		// Validate TP column count
		const dataColumnsCount = headers.length - 2;
		const expectedTpCount = tujuanList.length;
		if (dataColumnsCount !== expectedTpCount) {
			return json(
				{
					success: false,
					message: `Struktur file tidak sesuai! File memiliki ${dataColumnsCount} kolom TP tetapi "${ekstrakurikuler.nama}" memiliki ${expectedTpCount} TP. Pastikan download template terbaru.`
				},
				{ status: 400 }
			);
		}

		// Build column-to-tujuanId map
		const colToTujuanMap = new Map<number, number>();
		for (let i = 0; i < tujuanList.length; i++) {
			colToTujuanMap.set(3 + i, tujuanList[i].id);
		}

		// Get target students (enrolled participants when configured, or active class fallback)
		const allMurid = (
			await resolveEkstrakurikulerPeserta({
				ekstrakurikuler,
				kelasId,
				isPembinaAllClasses: isPembinaUser && kelasId === 0
			})
		).map(({ id, nama }) => ({ id, nama }));

		const muridByName = new Map(allMurid.map((m) => [m.nama.trim().toLowerCase(), m.id]));

		let skippedCount = 0;

		const insertOperations: Array<{
			muridId: number;
			ekstrakurikulerId: number;
			tujuanId: number;
			kategori: EkstrakurikulerNilaiKategori;
			dinilaiPada: string;
		}> = [];

		worksheet.eachRow((row, rowNumber) => {
			if (rowNumber <= 3) return;

			const muridNama = excelCellText(row.getCell(2).value);
			if (!muridNama) {
				skippedCount++;
				return;
			}

			const muridId = muridByName.get(muridNama.toLowerCase());
			if (!muridId) {
				skippedCount++;
				return;
			}

			for (const [col, tujuanId] of colToTujuanMap) {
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
					ekstrakurikulerId,
					tujuanId,
					kategori: kategori as EkstrakurikulerNilaiKategori,
					dinilaiPada: now
				});
			}
		});

		let savedCount = 0;
		for (const op of insertOperations) {
			try {
				await db
					.insert(tableAsesmenEkstrakurikuler)
					.values({
						muridId: op.muridId,
						ekstrakurikulerId: op.ekstrakurikulerId,
						tujuanId: op.tujuanId,
						kategori: op.kategori,
						dinilaiPada: op.dinilaiPada
					})
					.onConflictDoUpdate({
						target: [
							tableAsesmenEkstrakurikuler.muridId,
							tableAsesmenEkstrakurikuler.ekstrakurikulerId,
							tableAsesmenEkstrakurikuler.tujuanId
						],
						set: {
							kategori: op.kategori,
							dinilaiPada: op.dinilaiPada,
							updatedAt: new Date().toISOString()
						}
					});
				savedCount += 1;
			} catch (err) {
				console.error('Error inserting asesmen:', err);
				skippedCount += 1;
			}
		}

		return json({
			success: true,
			message: `Import selesai. Berhasil: ${savedCount}, Terlewatkan: ${skippedCount}`
		});
	} catch (err) {
		if (isHttpError(err)) throw err;
		console.error('Import error:', err);
		return json(
			{ success: false, message: 'Terjadi kesalahan saat memproses file' },
			{ status: 500 }
		);
	}
};
