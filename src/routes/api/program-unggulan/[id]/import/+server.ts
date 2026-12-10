import { json } from '@sveltejs/kit';
import { and, asc, eq } from 'drizzle-orm';
import type { RequestHandler } from './$types';
import db from '$lib/server/db';
import { ensureProgramUnggulanSchema } from '$lib/server/db/ensure-program-unggulan';
import {
	tableProgramUnggulan,
	tableProgramUnggulanMateri,
	tableProgramUnggulanNilai,
	tableProgramUnggulanPeserta
} from '$lib/server/db/schema';
import { canManageProgramUnggulan } from '$lib/server/program-unggulan';
import { readBufferToAoA } from '$lib/utils/excel.js';

const MAX_BYTES = 5 * 1024 * 1024;

function normKey(value: unknown): string {
	return String(value ?? '')
		.trim()
		.toLowerCase()
		.replace(/\s+/g, ' ');
}

function parseScoreCell(raw: unknown): number | null {
	if (raw == null) return null;
	if (typeof raw === 'number') {
		return Number.isFinite(raw) && raw >= 0 && raw <= 100 ? Math.round(raw * 100) / 100 : null;
	}
	const text = String(raw).trim().replace(',', '.');
	if (!text) return null;
	const num = Number(text);
	if (!Number.isFinite(num) || num < 0 || num > 100) return null;
	return Math.round(num * 100) / 100;
}

export const POST: RequestHandler = async ({ params, request, locals }) => {
	if (!locals.user || !locals.sekolah?.id) {
		return json({ message: 'Silakan login terlebih dahulu.' }, { status: 401 });
	}
	const programId = Number(params.id);
	if (!Number.isInteger(programId) || programId <= 0) {
		return json({ message: 'ID program tidak valid.' }, { status: 400 });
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
				columns: { muridId: true },
				with: {
					murid: { columns: { id: true, nama: true, nis: true, nisn: true } }
				}
			}
		}
	});

	if (!program) {
		return json({ message: 'Program unggulan tidak ditemukan.' }, { status: 404 });
	}
	if (!canManageProgramUnggulan(locals.user, program)) {
		return json(
			{ message: 'Anda tidak memiliki izin mengimpor nilai program ini.' },
			{ status: 403 }
		);
	}
	if (program.materi.length === 0) {
		return json(
			{ message: 'Tambahkan materi pokok terlebih dahulu sebelum mengimpor nilai.' },
			{ status: 400 }
		);
	}

	const formData = await request.formData();
	const file = formData.get('file');
	if (!(file instanceof File) || file.size === 0) {
		return json({ message: 'Pilih file Excel (.xlsx) terlebih dahulu.' }, { status: 400 });
	}
	if (file.size > MAX_BYTES) {
		return json({ message: 'Ukuran file maksimal 5 MB.' }, { status: 400 });
	}

	let rows: unknown[][];
	try {
		const buf = Buffer.from(await file.arrayBuffer());
		rows = (await readBufferToAoA(buf)) as unknown[][];
	} catch {
		return json(
			{ message: 'Gagal membaca file Excel. Pastikan format file adalah .xlsx.' },
			{ status: 400 }
		);
	}

	if (!rows.length) {
		return json({ message: 'File Excel kosong.' }, { status: 400 });
	}

	// Find header row containing Nama and at least one identity or materi column.
	let headerRowIdx = -1;
	for (let i = 0; i < Math.min(rows.length, 15); i += 1) {
		const normalized = rows[i].map(normKey);
		if (normalized.some((c) => c === 'nama' || c === 'nama peserta didik' || c === 'nama siswa')) {
			headerRowIdx = i;
			break;
		}
	}
	if (headerRowIdx < 0) {
		return json(
			{ message: 'Baris header tidak ditemukan. Gunakan template Excel resmi dari halaman ini.' },
			{ status: 400 }
		);
	}

	const headerCells = rows[headerRowIdx].map(normKey);
	const colNis = headerCells.findIndex((c) => c === 'nis');
	const colNisn = headerCells.findIndex((c) => c === 'nisn');
	const colNama = headerCells.findIndex(
		(c) => c === 'nama' || c === 'nama peserta didik' || c === 'nama siswa'
	);
	const colDeskripsi = headerCells.findIndex((c) => c.startsWith('deskripsi'));

	// Map columns to materi IDs by M<index>: prefix or normalized materi title.
	const materiColPairs: Array<{ colIdx: number; materiId: number }> = [];
	const materiByNormJudul = new Map(program.materi.map((m) => [normKey(m.judul), m.id]));

	for (let c = 0; c < headerCells.length; c += 1) {
		const h = headerCells[c];
		const mPrefix = h.match(/^m(\d+)\s*:/i);
		if (mPrefix) {
			const oneBased = Number(mPrefix[1]);
			const target = program.materi[oneBased - 1];
			if (target) {
				materiColPairs.push({ colIdx: c, materiId: target.id });
				continue;
			}
		}
		const exactId = materiByNormJudul.get(h);
		if (exactId && !materiColPairs.some((p) => p.materiId === exactId)) {
			materiColPairs.push({ colIdx: c, materiId: exactId });
		}
	}

	if (materiColPairs.length === 0) {
		return json(
			{ message: 'Kolom materi (M1, M2, ...) tidak ditemukan pada file Excel.' },
			{ status: 400 }
		);
	}

	// Build enrolled lookup maps by NISN, NIS, and normalized Nama.
	const byNisn = new Map<string, number>();
	const byNis = new Map<string, number>();
	const byNama = new Map<string, number>();
	for (const p of program.peserta) {
		if (!p.murid) continue;
		const nisn = (p.murid.nisn ?? '').trim();
		const nis = (p.murid.nis ?? '').trim();
		const nama = normKey(p.murid.nama);
		if (nisn && nisn !== '-') byNisn.set(nisn, p.muridId);
		if (nis && nis !== '-') byNis.set(nis, p.muridId);
		if (nama) byNama.set(nama, p.muridId);
	}

	const pendingUpdates: Array<{
		muridId: number;
		deskripsi?: string | null;
		hasDeskripsiCol: boolean;
		scores: Array<{ materiId: number; nilai: number }>;
	}> = [];
	let skipped = 0;

	for (let r = headerRowIdx + 1; r < rows.length; r += 1) {
		const row = rows[r];
		if (!Array.isArray(row) || row.every((v) => String(v ?? '').trim() === '')) continue;

		const nisnVal = colNisn >= 0 ? String(row[colNisn] ?? '').trim() : '';
		const nisVal = colNis >= 0 ? String(row[colNis] ?? '').trim() : '';
		const namaVal = colNama >= 0 ? normKey(row[colNama]) : '';

		const muridId =
			(nisnVal && byNisn.get(nisnVal)) ||
			(nisVal && byNis.get(nisVal)) ||
			(namaVal && byNama.get(namaVal)) ||
			null;

		if (!muridId) {
			skipped += 1;
			continue;
		}

		const scores: Array<{ materiId: number; nilai: number }> = [];
		for (const pair of materiColPairs) {
			const val = parseScoreCell(row[pair.colIdx]);
			if (val != null) {
				scores.push({ materiId: pair.materiId, nilai: val });
			}
		}

		const hasDeskripsiCol = colDeskripsi >= 0;
		const deskripsiRaw = hasDeskripsiCol ? String(row[colDeskripsi] ?? '').trim() : '';

		if (scores.length > 0 || (hasDeskripsiCol && deskripsiRaw.length > 0)) {
			pendingUpdates.push({
				muridId,
				deskripsi: deskripsiRaw || null,
				hasDeskripsiCol,
				scores
			});
		}
	}

	if (pendingUpdates.length === 0) {
		return json(
			{
				message: 'Tidak ada nilai valid (0-100) yang cocok dengan peserta terdaftar di program ini.'
			},
			{ status: 400 }
		);
	}

	const now = new Date().toISOString();
	let updatedScores = 0;

	await db.transaction(async (tx) => {
		for (const item of pendingUpdates) {
			if (item.hasDeskripsiCol && item.deskripsi != null) {
				await tx
					.update(tableProgramUnggulanPeserta)
					.set({ deskripsi: item.deskripsi, updatedAt: now })
					.where(
						and(
							eq(tableProgramUnggulanPeserta.programId, program.id),
							eq(tableProgramUnggulanPeserta.muridId, item.muridId)
						)
					);
			}
			for (const s of item.scores) {
				await tx
					.insert(tableProgramUnggulanNilai)
					.values({
						sekolahId: program.sekolahId,
						programId: program.id,
						muridId: item.muridId,
						materiId: s.materiId,
						nilai: s.nilai,
						createdAt: now,
						updatedAt: now
					})
					.onConflictDoUpdate({
						target: [
							tableProgramUnggulanNilai.programId,
							tableProgramUnggulanNilai.muridId,
							tableProgramUnggulanNilai.materiId
						],
						set: { nilai: s.nilai, updatedAt: now }
					});
				updatedScores += 1;
			}
		}
	});

	return json({
		ok: true,
		updatedStudents: pendingUpdates.length,
		updatedScores,
		skipped,
		message: `Impor selesai: ${updatedScores} nilai untuk ${pendingUpdates.length} peserta berhasil disimpan${skipped > 0 ? ` (${skipped} baris tidak cocok dilewati)` : ''}.`
	});
};
