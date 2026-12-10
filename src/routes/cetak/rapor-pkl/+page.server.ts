import { fail, redirect } from '@sveltejs/kit';
import { and, asc, eq, inArray } from 'drizzle-orm';
import db from '$lib/server/db';
import { loadCustomCetak, simpanCustomCetak } from '$lib/server/cetak/customization';
import { queryInChunks } from '$lib/server/db/chunk';
import { tablePklKelompok, tablePklNilai, tablePklTujuan } from '$lib/server/db/schema';
import { canAccessKelas } from '$lib/server/kelas-akses';
import { resolveSekolahAcademicContext } from '$lib/server/db/academic';
import { isAdminUser, isAuthorizedUser } from '../../pengguna/permissions';

/**
 * Daftar kelompok PKL yang bisa dicetak.
 *
 * Rapor PKL punya dokumen sendiri (bukan bagian dari rapor semester), jadi
 * halaman ini berdiri terpisah dari pemilih murid di /cetak. Setiap kelompok
 * menampilkan anggotanya, jumlah aspek yang sudah dinilai, dan tautan cetak.
 */
export async function load({ parent, locals, depends }) {
	depends('app:prakerin');

	if (!locals.user) throw redirect(303, '/login');

	const parentData = await parent();
	const sekolahId = locals.sekolah?.id ?? null;
	const meta = { title: 'Cetak Rapor PKL' } satisfies PageMeta;

	const authorized =
		isAuthorizedUser(['input_nilai_pkl'], locals.user) ||
		isAuthorizedUser(['cetak_dokumen'], locals.user);
	const canConfigureRaporPkl = isAdminUser(locals.user);
	const customCetak = await loadCustomCetak();
	const tampilkanPklDiRapor = customCetak.teks.tampilkanPkl;

	if (!sekolahId || !authorized) {
		return {
			meta,
			authorized: false,
			canConfigureRaporPkl,
			tampilkanPklDiRapor,
			defaultShowWatermark: customCetak.teks.tampilkanWatermark,
			kelasId: null as number | null,
			kelompok: [],
			jumlahAspek: 0,
			kelasAktifLabel: null,
			academicContext: null
		};
	}

	const [academicContext, kelompokRows, tujuanRows] = await Promise.all([
		resolveSekolahAcademicContext(sekolahId),
		db.query.tablePklKelompok.findMany({
			columns: {
				id: true,
				kelasId: true,
				nama: true,
				skPenugasan: true,
				tanggalMulai: true,
				tanggalSelesai: true,
				lokasi: true
			},
			with: {
				kelas: { columns: { id: true, nama: true, fase: true, semesterId: true } },
				perusahaan: { columns: { nama: true, alamat: true } },
				pembimbing: { columns: { nama: true } },
				anggota: {
					columns: { muridId: true, catatan: true },
					with: { murid: { columns: { nama: true, nisn: true, nis: true } } }
				}
			},
			where: eq(tablePklKelompok.sekolahId, sekolahId),
			orderBy: [asc(tablePklKelompok.kelasId), asc(tablePklKelompok.nama)]
		}),
		db.query.tablePklTujuan.findMany({
			columns: { id: true },
			where: eq(tablePklTujuan.sekolahId, sekolahId)
		})
	]);

	const activeSemesterId = academicContext.activeSemesterId;
	const selectedKelas = parentData.kelasAktif ?? null;
	const kelompokSemesterRows = kelompokRows.filter((row) => {
		if (activeSemesterId && row.kelas?.semesterId !== activeSemesterId) return false;
		if (selectedKelas && row.kelasId !== selectedKelas.id) return false;
		return true;
	});

	const anggotaIds = Array.from(
		new Set(kelompokSemesterRows.flatMap((row) => row.anggota.map((a) => a.muridId)))
	);
	const dinilaiRows = anggotaIds.length
		? await queryInChunks(anggotaIds, (ids) =>
				db
					.select({ muridId: tablePklNilai.muridId })
					.from(tablePklNilai)
					.where(and(eq(tablePklNilai.sekolahId, sekolahId), inArray(tablePklNilai.muridId, ids)))
					.groupBy(tablePklNilai.muridId)
			)
		: [];
	const sudahDinilai = new Set(dinilaiRows.map((row) => row.muridId));

	// Wali kelas / guru hanya melihat kelompok dari kelas yang boleh diakses.
	const bolehkan = async (kelasId: number) => {
		if (isAdminUser(locals.user)) return true;
		return canAccessKelas(locals.user, sekolahId, kelasId);
	};

	const kelompok = [];
	for (const row of kelompokSemesterRows) {
		if (!(await bolehkan(row.kelasId))) continue;
		kelompok.push({
			id: row.id,
			nama: row.nama || `Kelompok ${row.id}`,
			kelasNama: row.kelas?.nama ?? null,
			fase: row.kelas?.fase ?? null,
			perusahaan: row.perusahaan?.nama ?? null,
			lokasi: row.lokasi || row.perusahaan?.alamat || null,
			pembimbing: row.pembimbing?.nama ?? null,
			skPenugasan: row.skPenugasan,
			tanggalMulai: row.tanggalMulai,
			tanggalSelesai: row.tanggalSelesai,
			anggota: row.anggota
				.map((a) => ({
					muridId: a.muridId,
					nama: a.murid?.nama ?? `Murid ${a.muridId}`,
					nis: a.murid?.nis ?? null,
					nisn: a.murid?.nisn ?? null,
					sudahDinilai: sudahDinilai.has(a.muridId)
				}))
				.sort((a, b) => a.nama.localeCompare(b.nama, 'id'))
		});
	}

	const kelasAktifLabel = selectedKelas
		? selectedKelas.fase
			? `${selectedKelas.nama} - ${selectedKelas.fase}`
			: selectedKelas.nama
		: 'Semua Kelas';

	return {
		meta,
		authorized: true,
		canConfigureRaporPkl,
		tampilkanPklDiRapor,
		defaultShowWatermark: customCetak.teks.tampilkanWatermark,
		kelasId: selectedKelas?.id ?? null,
		kelompok,
		jumlahAspek: tujuanRows.length,
		kelasAktifLabel,
		academicContext
	};
}

export const actions = {
	togglePklDiRapor: async ({ request, locals }) => {
		if (!locals.user || !isAdminUser(locals.user)) {
			return fail(403, {
				fail: 'Hanya admin atau kepala sekolah yang dapat mengubah pengaturan ini.'
			});
		}
		const formData = await request.formData();
		const tampilkanPkl = formData.get('tampilkanPkl') === '1';
		const custom = await loadCustomCetak();
		await simpanCustomCetak({
			...custom,
			teks: {
				...custom.teks,
				tampilkanPkl
			}
		});
		return {
			success: true,
			tampilkanPkl,
			message: tampilkanPkl
				? 'Nilai PKL akan ikut dicetak di rapor reguler.'
				: 'Nilai PKL disembunyikan dari rapor reguler.'
		};
	}
};
