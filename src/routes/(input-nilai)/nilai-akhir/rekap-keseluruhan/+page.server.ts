import { buildRekapKeseluruhan, daftarKelasSekolah } from '$lib/admin/rekap.server';
import db from '$lib/server/db';
import { resolveSekolahAcademicContext } from '$lib/server/db/academic';
import { tableKelas } from '$lib/server/db/schema';
import { pindahkanMuridKelas } from '$lib/server/murid-pindah-kelas';
import { canAccessKelas, kelasDiampuSet, ownedKelasIdSet } from '$lib/server/kelas-akses';
import { getAksesMapelUser } from '$lib/server/mapel-access';
import { normalisasiBarisPerHalaman } from '$lib/utils/pagination';
import { fail } from '@sveltejs/kit';
import { and, eq } from 'drizzle-orm';
import { isAdminUser } from '../../../pengguna/permissions';

const PER_PAGE = 50;

/**
 * Rekap nilai keseluruhan: nilai murid lintas semester (dari kelas pertama
 * sampai kelas terakhir) lengkap dengan filter kelas, mata pelajaran, dan guru.
 */
export const load = async ({ parent, locals, url, depends }) => {
	depends('app:rekap-keseluruhan');
	const meta: PageMeta = { title: 'Rekap Nilai Keseluruhan' };
	const { kelasAktif, activeModul } = await parent();
	const sekolahId = locals.sekolah?.id ?? null;
	const user = locals.user;

	if (!sekolahId) {
		return {
			meta,
			rekap: null,
			daftarKelas: [],
			bolehSemuaKelas: false,
			statistik: null,
			filter: { kelasId: null, mapel: null, pengampuId: null },
			page: { q: null, currentPage: 1, totalPages: 1, totalItems: 0, perPage: PER_PAGE }
		};
	}

	const activeSemesterId =
		locals.activeSemesterId ?? (await resolveSekolahAcademicContext(sekolahId)).activeSemesterId;

	const paramKelasId = Number(url.searchParams.get('kelas_id') ?? '');
	let kelasId = Number.isInteger(paramKelasId) && paramKelasId > 0 ? paramKelasId : null;
	const adminScope = isAdminUser(user);
	const semuaDaftarKelas = activeSemesterId
		? await daftarKelasSekolah(sekolahId, activeSemesterId)
		: [];
	const activeKelasIdSet = new Set(semuaDaftarKelas.map((k) => k.id));
	if (kelasId && !activeKelasIdSet.has(kelasId)) {
		kelasId = null;
	}
	let daftarKelas = semuaDaftarKelas;

	// Non admin hanya boleh melihat kelas sesuai hak dan modul aktifnya.
	if (!adminScope) {
		let allowedSet: Set<number>;
		if (activeModul === 'wali_kelas') {
			allowedSet = new Set(
				[...(await ownedKelasIdSet(user))].filter((id) => activeKelasIdSet.has(id))
			);
			if (
				allowedSet.size === 0 &&
				user?.type === 'wali_kelas' &&
				user.kelasId &&
				activeKelasIdSet.has(Number(user.kelasId))
			) {
				allowedSet.add(Number(user.kelasId));
			}
		} else {
			allowedSet = new Set(
				[...(await kelasDiampuSet(user, sekolahId, activeSemesterId))].filter((id) =>
					activeKelasIdSet.has(id)
				)
			);
		}
		if (kelasAktif?.id && (activeModul !== 'wali_kelas' || allowedSet.size === 0)) {
			if (
				activeKelasIdSet.has(kelasAktif.id) &&
				(await canAccessKelas(user, sekolahId, kelasAktif.id))
			) {
				allowedSet.add(kelasAktif.id);
			}
		}

		daftarKelas = semuaDaftarKelas.filter((k) => allowedSet.has(k.id));

		if (kelasId && !allowedSet.has(kelasId)) {
			kelasId = null;
		}
		if (!kelasId) {
			const fallback = Number(kelasAktif?.id ?? 0);
			if (fallback > 0 && allowedSet.has(fallback)) {
				kelasId = fallback;
			} else if (daftarKelas.length > 0) {
				kelasId = daftarKelas[0].id;
			}
		}
	}

	if (!adminScope && !kelasId) {
		return {
			meta,
			rekap: null,
			daftarKelas: [],
			bolehSemuaKelas: false,
			statistik: null,
			filter: { kelasId: null, mapel: null, pengampuId: null },
			page: { q: null, currentPage: 1, totalPages: 1, totalItems: 0, perPage: PER_PAGE }
		};
	}

	const filterMapel = url.searchParams.get('mapel')?.trim() || null;
	const paramPengampu = Number(url.searchParams.get('pengampu_id') ?? '');
	const pengampuId = Number.isInteger(paramPengampu) && paramPengampu > 0 ? paramPengampu : null;
	const search = url.searchParams.get('q')?.trim() || null;
	const perHalaman = normalisasiBarisPerHalaman(url.searchParams.get('per_page'), PER_PAGE);
	const requestedPage = Number(url.searchParams.get('page')) || 1;
	const pageNumber =
		Number.isFinite(requestedPage) && requestedPage > 0 ? Math.floor(requestedPage) : 1;
	let assignedMapelIds: number[] | undefined;
	if (!adminScope && activeModul !== 'wali_kelas' && user && kelasId) {
		const access = await getAksesMapelUser(
			{
				id: user.id,
				pegawaiId: user.pegawaiId,
				mataPelajaranId: user.mataPelajaranId
			},
			kelasId,
			{ sekolahId, semesterId: activeSemesterId }
		);
		assignedMapelIds = [...access.ids];
	}

	const rekap = await buildRekapKeseluruhan(sekolahId, {
		kelasId,
		assignedMapelIds,
		filterMapel,
		pengampuId,
		semesterId: activeSemesterId
	});

	let baris = rekap.baris;
	if (search) {
		const keyword = search.toLowerCase();
		baris = baris.filter(
			(row) =>
				row.nama.toLowerCase().includes(keyword) ||
				row.nis.toLowerCase().includes(keyword) ||
				row.nisn.toLowerCase().includes(keyword)
		);
	}
	const totalItems = baris.length;
	const totalPages = Math.max(1, Math.ceil(totalItems / perHalaman));
	const currentPage = Math.min(Math.max(pageNumber, 1), totalPages);
	const offset = (currentPage - 1) * perHalaman;

	const jumlahNilai = rekap.rekapMapel.reduce((total, item) => total + item.jumlahNilai, 0);
	const totalNilai = rekap.rekapMapel.reduce(
		(total, item) => total + (item.rataRata ?? 0) * item.jumlahNilai,
		0
	);

	const statistik = {
		totalMurid: rekap.totalMurid,
		muridSudahNilai: rekap.totalDinilai,
		muridBelumNilai: Math.max(0, rekap.totalMurid - rekap.totalDinilai),
		totalKelas: daftarKelas.length,
		totalMapel: rekap.daftarMapel.length,
		totalGuru: rekap.daftarGuru.length,
		totalSemester: rekap.semester.length,
		jumlahNilai,
		rataRataKeseluruhan: jumlahNilai > 0 ? Math.round((totalNilai / jumlahNilai) * 100) / 100 : null
	};

	return {
		meta,
		rekap: { ...rekap, baris: baris.slice(offset, offset + perHalaman) },
		daftarKelas,
		bolehSemuaKelas: adminScope,
		statistik,
		filter: { kelasId, mapel: filterMapel, pengampuId },
		page: { q: search, currentPage, totalPages, totalItems, perPage: perHalaman }
	};
};

export const actions = {
	async pindahMurid({ request, locals }) {
		const sekolahId = locals.sekolah?.id;
		if (!sekolahId) {
			return fail(401, { fail: 'Sekolah tidak ditemukan' });
		}
		const user = locals.user;
		if (!user || !isAdminUser(user)) {
			return fail(403, { fail: 'Hanya admin/kepala sekolah yang bisa memindahkan murid' });
		}

		const formData = await request.formData();
		const muridIds = [
			...new Set(
				formData
					.getAll('muridIds')
					.map((id) => Number(id))
					.filter((id) => Number.isInteger(id) && id > 0)
			)
		];
		const kelasId = Number(formData.get('kelasId'));
		const activeSemesterId =
			locals.activeSemesterId ?? (await resolveSekolahAcademicContext(sekolahId)).activeSemesterId;
		if (activeSemesterId && Number.isInteger(kelasId) && kelasId > 0) {
			const kelasOwned = await db.query.tableKelas.findFirst({
				columns: { id: true },
				where: and(
					eq(tableKelas.id, kelasId),
					eq(tableKelas.sekolahId, sekolahId),
					eq(tableKelas.semesterId, activeSemesterId)
				)
			});
			if (!kelasOwned) {
				return fail(404, { fail: 'Kelas tujuan tidak ditemukan pada semester aktif' });
			}
		}

		const hasil = await pindahkanMuridKelas({ sekolahId, muridIds, kelasId });
		if (hasil.fail) {
			return fail(400, { fail: hasil.fail });
		}
		return { message: hasil.message };
	}
};
