import db from '$lib/server/db';
import { resolveSekolahAcademicContext } from '$lib/server/db/academic';
import { tableP5Anggota, tableP5Nilai, tableP5Projek } from '$lib/server/db/schema';
import { buildStudentMatcher, excelCellText, loadExcelWorkbook } from '$lib/server/excel-helpers';
import { canAccessKelas } from '$lib/server/kelas-akses';
import { json, type RequestHandler } from '@sveltejs/kit';
import { and, eq } from 'drizzle-orm';
import { isAdminUser, isAuthorizedUser } from '../../../pengguna/permissions';

const P5_DIMENSI = [
	'Berkebinekaan Global',
	'Bergotong Royong',
	'Bermasyarakat',
	'Bernalar Kritis',
	'Kreatif'
] as const;

type P5Rating = 'BB' | 'MB' | 'BSH' | 'BSB';

function normalizeHeader(raw: string): string {
	return raw
		.toLowerCase()
		.replace(/[^\p{L}\p{N}]+/gu, ' ')
		.trim();
}

function parseP5Rating(raw: string): P5Rating | null {
	const cleaned = raw.trim().toLowerCase().replace(/\s+/g, ' ');
	if (cleaned === 'bb' || cleaned === 'belum berkembang') return 'BB';
	if (cleaned === 'mb' || cleaned === 'mulai berkembang') return 'MB';
	if (cleaned === 'bsh' || cleaned === 'berkembang sesuai harapan') return 'BSH';
	if (cleaned === 'bsb' || cleaned === 'berkembang sangat baik') return 'BSB';
	return null;
}

export const POST: RequestHandler = async ({ request, locals, url }) => {
	try {
		const user = locals.user;
		if (!user) {
			return json({ success: false, message: 'Silakan login terlebih dahulu.' }, { status: 401 });
		}
		if (!isAuthorizedUser(['input_nilai_p5'], user)) {
			return json(
				{ success: false, message: 'Anda tidak memiliki izin mengimpor nilai P5.' },
				{ status: 403 }
			);
		}
		const sekolahId = locals.sekolah?.id ?? null;
		if (!sekolahId) {
			return json({ success: false, message: 'Sekolah aktif tidak ditemukan.' }, { status: 401 });
		}

		const formData = await request.formData();
		const projekIdRaw =
			url.searchParams.get('projek_id') ??
			formData.get('projek_id')?.toString() ??
			formData.get('projekId')?.toString() ??
			'';
		const projekId = Number(projekIdRaw);
		if (!Number.isInteger(projekId) || projekId <= 0) {
			return json({ success: false, message: 'Pilih projek P5 terlebih dahulu.' }, { status: 400 });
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
			return json(
				{ success: false, message: 'Projek P5 tidak ditemukan pada semester aktif.' },
				{ status: 404 }
			);
		}

		if (
			!isAdminUser(user) &&
			!(projek.pembinaPegawaiId && user.pegawaiId === projek.pembinaPegawaiId) &&
			!(projek.kelasId && (await canAccessKelas(user, sekolahId, projek.kelasId)))
		) {
			return json(
				{ success: false, message: 'Anda tidak berwenang menilai projek P5 ini.' },
				{ status: 403 }
			);
		}

		const file = formData.get('file') as File | null;
		const loaded = await loadExcelWorkbook(file);
		if (!loaded.ok) {
			return json({ success: false, message: loaded.error }, { status: loaded.status });
		}
		const ws = loaded.sheet;

		const dimByNormalized = new Map<string, string>(P5_DIMENSI.map((d) => [normalizeHeader(d), d]));

		let headerRowNumber = -1;
		let colNis = -1;
		let colNisn = -1;
		let colNama = -1;
		let colDimensiMap = new Map<number, string>();

		const maxScan = Math.min(10, ws.rowCount || 10);
		for (let r = 1; r <= maxScan; r++) {
			const row = ws.getRow(r);
			let fNis = -1;
			let fNisn = -1;
			let fNama = -1;
			const fDimMap = new Map<number, string>();
			row.eachCell({ includeEmpty: false }, (cell, colNumber) => {
				const h = normalizeHeader(excelCellText(cell.value));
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
				} else {
					const matchedDim = dimByNormalized.get(h);
					if (matchedDim) fDimMap.set(colNumber, matchedDim);
				}
			});
			if (fDimMap.size > 0 && (fNama !== -1 || fNis !== -1 || fNisn !== -1)) {
				headerRowNumber = r;
				colNis = fNis;
				colNisn = fNisn;
				colNama = fNama;
				colDimensiMap = fDimMap;
				break;
			}
		}

		if (headerRowNumber === -1) {
			return json(
				{
					success: false,
					message:
						'Format kolom tidak dikenali. Pastikan tersedia kolom Nama Peserta Didik (atau NIS/NISN) dan minimal satu kolom dimensi P5.'
				},
				{ status: 400 }
			);
		}

		const rawAnggota = await db.query.tableP5Anggota.findMany({
			columns: { muridId: true },
			where: eq(tableP5Anggota.projekId, projekId),
			with: { murid: { columns: { id: true, nis: true, nisn: true, nama: true } } }
		});
		const anggotaMurid = rawAnggota.map((r) => r.murid);
		if (!anggotaMurid.length) {
			return json(
				{ success: false, message: 'Projek P5 ini belum memiliki anggota murid.' },
				{ status: 400 }
			);
		}

		const matcher = buildStudentMatcher(anggotaMurid);
		const ops: Array<{ muridId: number; dimensi: string; rating: P5Rating }> = [];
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

			for (const [colIdx, dimensi] of colDimensiMap.entries()) {
				const rawVal = excelCellText(row.getCell(colIdx).value);
				if (!rawVal) continue;
				const parsed = parseP5Rating(rawVal);
				if (!parsed) {
					validationErrors.push(
						`Baris ${r} (${nama || matched.murid.nama}, ${dimensi}): rating "${rawVal}" harus BB, MB, BSH, atau BSB.`
					);
					continue;
				}
				ops.push({ muridId: matched.murid.id, dimensi, rating: parsed });
			}
		}

		if (validationErrors.length > 0) {
			return json(
				{ success: false, message: validationErrors.slice(0, 3).join(' ') },
				{ status: 400 }
			);
		}

		if (ops.length === 0) {
			return json(
				{
					success: false,
					message: 'Tidak ada nilai P5 yang valid ditemukan pada file tersebut.'
				},
				{ status: 400 }
			);
		}

		await db.transaction(async (tx) => {
			for (const op of ops) {
				await tx
					.insert(tableP5Nilai)
					.values({
						sekolahId,
						projekId,
						muridId: op.muridId,
						dimensi: op.dimensi,
						rating: op.rating
					})
					.onConflictDoUpdate({
						target: [tableP5Nilai.projekId, tableP5Nilai.muridId, tableP5Nilai.dimensi],
						set: { rating: op.rating }
					});
			}
		});

		return json({
			success: true,
			importedCount: ops.length,
			skippedCount,
			message: `Berhasil mengimpor ${ops.length} nilai dimensi P5${skippedCount > 0 ? ` (${skippedCount} baris murid dilewati)` : ''}.`
		});
	} catch (err) {
		console.error('[api/p5/import] error:', err);
		return json(
			{ success: false, message: 'Terjadi kesalahan saat memproses file Excel.' },
			{ status: 500 }
		);
	}
};
