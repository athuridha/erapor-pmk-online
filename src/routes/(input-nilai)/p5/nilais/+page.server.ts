import { menurutNama } from '$lib/urutan-nama';
import db from '$lib/server/db';
import { resolveSekolahAcademicContext } from '$lib/server/db/academic';
import { tableP5Anggota, tableP5Nilai, tableP5Projek } from '$lib/server/db/schema';
import { fail, redirect } from '@sveltejs/kit';
import { and, desc, eq } from 'drizzle-orm';
import { isAdminUser, isAuthorizedUser } from '../../../pengguna/permissions';
import { canAccessKelas } from '$lib/server/kelas-akses';
import type { Actions, PageServerLoad } from './$types';

const REQUIRED_PERMISSION: UserPermission = 'input_nilai_p5';

const TABLE_MISSING_MESSAGE =
	'Tabel P5 belum tersedia. Jalankan "pnpm db:push" untuk menerapkan migrasi terbaru.';

/** Dimensi Profil Pelajar Pancasila (urutan resmi). */
const P5_DIMENSI = [
	'Berkebinekaan Global',
	'Bergotong Royong',
	'Bermasyarakat',
	'Bernalar Kritis',
	'Kreatif'
];

const P5_RATING_LABEL = {
	BB: 'Belum Berkembang',
	MB: 'Mulai Berkembang',
	BSH: 'Berkembang Sesuai Harapan',
	BSB: 'Berkembang Sangat Baik'
} as const;

type P5Rating = keyof typeof P5_RATING_LABEL;

/** Badge class per rating ketika sel sudah terisi. */
const RATING_BADGE_CLASS: Record<P5Rating, string> = {
	BB: 'bg-slate-100 text-slate-700 ring-slate-200/80 dark:bg-zinc-800 dark:text-zinc-300 dark:ring-zinc-700',
	MB: 'bg-amber-50 text-amber-800 ring-amber-200/80 dark:bg-amber-950/50 dark:text-amber-300 dark:ring-amber-900/60',
	BSH: 'bg-blue-50 text-blue-700 ring-blue-200/80 dark:bg-blue-950/50 dark:text-blue-300 dark:ring-blue-900/60',
	BSB: 'bg-emerald-50 text-emerald-700 ring-emerald-200/80 dark:bg-emerald-950/50 dark:text-emerald-300 dark:ring-emerald-900/60'
};

function isTableMissingError(error: unknown) {
	return (
		error instanceof Error &&
		error.message.includes('no such table') &&
		error.message.includes('p5')
	);
}

function isP5Rating(value: string): value is P5Rating {
	return value in P5_RATING_LABEL;
}

const ratingOptions = (Object.keys(P5_RATING_LABEL) as P5Rating[]).map((code) => ({
	code,
	label: P5_RATING_LABEL[code],
	badge: RATING_BADGE_CLASS[code]
}));

/** Murid anggota projek, diurutkan nama — urutan ini TIDAK boleh berubah antara
 *  load dan action karena nama field formulir memakai indeks baris. */
async function queryAnggotaRows(projekId: number) {
	const raw = await db.query.tableP5Anggota.findMany({
		columns: { muridId: true },
		where: eq(tableP5Anggota.projekId, projekId),
		with: { murid: { columns: { id: true, nama: true, nisn: true } } }
	});
	return raw.map((row) => row.murid).sort(menurutNama);
}

export const load: PageServerLoad = async ({ url, locals }) => {
	if (!isAuthorizedUser([REQUIRED_PERMISSION], locals.user)) {
		throw redirect(303, `/forbidden?required=${REQUIRED_PERMISSION}`);
	}

	const projekRaw = url.searchParams.get('projek');
	const projekId = Number(projekRaw);
	if (!projekRaw || !Number.isInteger(projekId) || projekId <= 0) {
		throw redirect(303, '/p5');
	}

	const meta: PageMeta = { title: 'Nilai P5' };
	const sekolahId = locals.sekolah?.id ?? null;

	let projek: {
		id: number;
		tema: string;
		judul: string;
		catatan: string | null;
		kelas: { id: number; nama: string; fase: string | null } | null;
		pembina: { id: number; nama: string } | null;
	} | null = null;
	let anggotaRows: Awaited<ReturnType<typeof queryAnggotaRows>> = [];
	let tableReady = true;

	if (sekolahId) {
		const activeSemesterId =
			locals.activeSemesterId ?? (await resolveSekolahAcademicContext(sekolahId)).activeSemesterId;
		try {
			const projekRow = await db.query.tableP5Projek.findFirst({
				where: and(eq(tableP5Projek.id, projekId), eq(tableP5Projek.sekolahId, sekolahId)),
				with: {
					kelas: { columns: { id: true, nama: true, fase: true, semesterId: true } },
					pembina: { columns: { id: true, nama: true } }
				}
			});
			if (projekRow && activeSemesterId && projekRow.kelas?.semesterId !== activeSemesterId) {
				throw redirect(303, '/p5');
			}
			if (
				projekRow &&
				!isAdminUser(locals.user) &&
				!(projekRow.pembina?.id && locals.user?.pegawaiId === projekRow.pembina.id) &&
				!(projekRow.kelas?.id && (await canAccessKelas(locals.user, sekolahId, projekRow.kelas.id)))
			) {
				throw redirect(303, '/forbidden?required=input_nilai_p5');
			}
			if (projekRow) {
				projek = {
					id: projekRow.id,
					tema: projekRow.tema,
					judul: projekRow.judul,
					catatan: projekRow.catatan,
					kelas: projekRow.kelas,
					pembina: projekRow.pembina
				};
				anggotaRows = await queryAnggotaRows(projekId);

				// Current rating per murid per dimensi — picks the newest row when
				// the unique constraint was relaxed in legacy data.
				const nilais = await db.query.tableP5Nilai.findMany({
					columns: { muridId: true, dimensi: true, rating: true, id: true },
					where: eq(tableP5Nilai.projekId, projekId),
					orderBy: desc(tableP5Nilai.id)
				});
				const nilaiByMurid = new Map<number, Record<string, string>>();
				for (const nilai of nilais) {
					let byDimensi = nilaiByMurid.get(nilai.muridId);
					if (!byDimensi) {
						byDimensi = {};
						nilaiByMurid.set(nilai.muridId, byDimensi);
					}
					if (!(nilai.dimensi in byDimensi)) {
						byDimensi[nilai.dimensi] = nilai.rating;
					}
				}
				anggotaRows = anggotaRows.map((murid) => ({
					...murid,
					nilai: nilaiByMurid.get(murid.id) ?? {}
				}));
			}
		} catch (error) {
			if (isTableMissingError(error)) {
				tableReady = false;
			} else {
				throw error;
			}
		}
	}

	return {
		meta,
		tableReady,
		projekId,
		projek,
		anggotaRows,
		dims: [...P5_DIMENSI],
		ratingOptions
	};
};

export const actions: Actions = {
	simpanNilai: async ({ request, locals }) => {
		if (!isAuthorizedUser([REQUIRED_PERMISSION], locals.user)) {
			return fail(403, { fail: 'Anda tidak memiliki izin untuk menyimpan nilai P5.' });
		}

		const formData = await request.formData();
		const sekolahId = locals.sekolah?.id ?? null;
		if (!sekolahId) return fail(400, { fail: 'Sekolah aktif tidak ditemukan' });

		const projekIdRaw = Number(formData.get('projekId'));
		if (!Number.isInteger(projekIdRaw) || projekIdRaw <= 0) {
			return fail(400, { fail: 'ID projek tidak valid' });
		}

		const activeSemesterId =
			locals.activeSemesterId ?? (await resolveSekolahAcademicContext(sekolahId)).activeSemesterId;

		const projekRow = await db.query.tableP5Projek.findFirst({
			columns: { id: true, kelasId: true, pembinaPegawaiId: true },
			with: { kelas: { columns: { semesterId: true } } },
			where: and(eq(tableP5Projek.id, projekIdRaw), eq(tableP5Projek.sekolahId, sekolahId))
		});
		if (!projekRow || (activeSemesterId && projekRow.kelas?.semesterId !== activeSemesterId)) {
			return fail(404, { fail: 'Projek tidak ditemukan atau sudah dihapus' });
		}
		if (
			!isAdminUser(locals.user) &&
			!(projekRow.pembinaPegawaiId && locals.user?.pegawaiId === projekRow.pembinaPegawaiId) &&
			!(projekRow.kelasId && (await canAccessKelas(locals.user, sekolahId, projekRow.kelasId)))
		) {
			return fail(403, { fail: 'Anda tidak berwenang menilai projek P5 ini.' });
		}

		try {
			const anggotaRows = await queryAnggotaRows(projekIdRaw);
			if (anggotaRows.length === 0) {
				return fail(400, { fail: 'Projek belum memiliki anggota murid' });
			}

			// Existing rows so empty cells can delete only what really exists.
			const existing = await db.query.tableP5Nilai.findMany({
				columns: { id: true, muridId: true, dimensi: true, rating: true },
				where: eq(tableP5Nilai.projekId, projekIdRaw)
			});
			const existingByKey = new Map(existing.map((row) => [`${row.muridId}|${row.dimensi}`, row]));

			let insertCount = 0;
			let deleteCount = 0;

			for (let iRow = 0; iRow < anggotaRows.length; iRow++) {
				const murid = anggotaRows[iRow];
				for (let iDim = 0; iDim < P5_DIMENSI.length; iDim++) {
					const dimensi = P5_DIMENSI[iDim];
					const raw = formData.get(`rating_${iRow}_${iDim}`)?.toString() ?? '';
					const key = `${murid.id}|${dimensi}`;

					if (!raw) {
						// Empty cell: drop stored rating (if any), keep nothing.
						const stored = existingByKey.get(key);
						if (stored) {
							await db.delete(tableP5Nilai).where(eq(tableP5Nilai.id, stored.id));
							deleteCount++;
						}
						continue;
					}

					if (!isP5Rating(raw)) {
						return fail(400, { fail: `Rating tidak valid untuk ${murid.nama}` });
					}

					if (existingByKey.get(key)?.rating === raw) {
						continue;
					}

					await db
						.insert(tableP5Nilai)
						.values({ sekolahId, projekId: projekIdRaw, muridId: murid.id, dimensi, rating: raw })
						.onConflictDoUpdate({
							target: [tableP5Nilai.projekId, tableP5Nilai.muridId, tableP5Nilai.dimensi],
							set: { rating: raw }
						});
					insertCount++;
				}
			}

			if (insertCount === 0 && deleteCount === 0) {
				return { message: 'Tidak ada perubahan penilaian untuk disimpan' };
			}
			return { message: 'Penilaian P5 tersimpan.' };
		} catch (error) {
			if (isTableMissingError(error)) return fail(500, { fail: TABLE_MISSING_MESSAGE });
			throw error;
		}
	}
};
