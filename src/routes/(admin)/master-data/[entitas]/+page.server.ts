import { MASTER_DATA, cariMasterData } from '$lib/admin/master-data';
import {
	hapusMasterData,
	loadAnggotaEkstrakurikuler,
	loadBarisMaster,
	loadOpsiRelasi,
	simpanAnggotaEkstrakurikuler,
	simpanMasterData,
	simpanMasterDataMassal
} from '$lib/admin/master-data.server';
import { isSmkJenjang } from '$lib/rapor-kelompok';
import { loadActiveSchoolKelas } from '$lib/server/intrakurikuler-kelompok';
import { buildKelompokKelasList, resolveSelectedKelompok, type KelompokKelas } from '$lib/tingkat';
import { error, fail, redirect } from '@sveltejs/kit';
import { normalisasiBarisPerHalaman } from '$lib/utils/pagination';
import { isAdminUser } from '../../../pengguna/permissions';

function parseScopeKelasIds(formData: FormData): number[] | null {
	const raw = formData.get('scope_kelas_ids');
	if (!raw) return null;
	try {
		const parsed = JSON.parse(String(raw));
		if (!Array.isArray(parsed)) return null;
		const ids = parsed.map(Number).filter((v) => Number.isInteger(v) && v > 0);
		return ids.length ? ids : null;
	} catch {
		return null;
	}
}

export const load = async ({ params, locals, url, depends, parent }) => {
	depends('app:master-data');
	const meta: PageMeta = { title: 'Master Data' };
	const sekolahId = locals.sekolah?.id ?? null;
	const user = locals.user;

	if (!sekolahId) {
		throw error(401, 'Sekolah aktif tidak ditemukan');
	}
	if (!user || !isAdminUser(user)) {
		throw error(403, 'Master data hanya bisa dikelola admin dan kepala sekolah.');
	}

	// Kelas, murid, pengguna, dan ekstrakurikuler dikelola lewat halaman terpadunya masing-masing.
	if (params.entitas === 'kelas') {
		throw redirect(303, '/master-data/kelas');
	}
	if (params.entitas === 'murid') {
		throw redirect(303, '/master-data/murid');
	}
	if (params.entitas === 'ekstrakurikuler') {
		throw redirect(303, '/ekstrakurikuler');
	}

	const entitas = cariMasterData(params.entitas ?? '');
	if (!entitas) {
		throw error(404, 'Jenis master data tidak ditemukan');
	}

	// Akun pengguna dikelola lewat halaman terpadu Akun Pengguna.
	if (entitas.key === 'pengguna') {
		throw redirect(303, '/master-data/pengguna');
	}

	let kelompokList: KelompokKelas[] = [];
	let selectedGroup: KelompokKelas | null = null;
	let selectedGroupKey: string | null = null;
	let kelasIdsFilter: number[] | null = null;
	if (entitas.key === 'mata_pelajaran') {
		const [{ kelasAktif }, schoolKelas] = await Promise.all([
			parent(),
			loadActiveSchoolKelas(sekolahId)
		]);
		kelompokList = buildKelompokKelasList(schoolKelas);
		const requestedKey = url.searchParams.get('kelompok')?.trim() || null;
		if (requestedKey === 'semua') {
			selectedGroup = null;
			selectedGroupKey = 'semua';
			kelasIdsFilter = null;
		} else {
			selectedGroup = resolveSelectedKelompok(kelompokList, {
				requestedKey,
				activeKelasId: kelasAktif?.id ?? null
			});
			selectedGroupKey = selectedGroup?.key ?? null;
			kelasIdsFilter = selectedGroup?.kelasIds ?? null;
		}
	}

	const q = url.searchParams.get('q')?.trim() || null;
	const perHalaman = normalisasiBarisPerHalaman(url.searchParams.get('per_page'), 50);
	const page = Math.max(1, Number(url.searchParams.get('page')) || 1);
	const [daftarBaris, relasi] = await Promise.all([
		loadBarisMaster(sekolahId, entitas.key, {
			q,
			page,
			perPage: perHalaman,
			kelasIdsFilter
		}),
		loadOpsiRelasi(sekolahId)
	]);
	const anggotaEkstrakurikuler =
		entitas.key === 'ekstrakurikuler' ? await loadAnggotaEkstrakurikuler(sekolahId) : null;

	return {
		meta: { ...meta, title: `Master Data — ${entitas.judul}` },
		daftar: MASTER_DATA,
		entitas,
		baris: daftarBaris.baris,
		total: daftarBaris.total,
		totalHalaman: daftarBaris.totalHalaman,
		perHalaman: daftarBaris.perHalaman,
		relasi,
		anggotaEkstrakurikuler,
		filter: { q, page, perHalaman },
		kelompokList,
		selectedGroupKey,
		selectedGroup,
		isSmk: isSmkJenjang(locals.sekolah?.jenjangVariant, locals.sekolah?.jenjangPendidikan)
	};
};

export const actions = {
	async simpan({ request, locals, params }) {
		const sekolahId = locals.sekolah?.id;
		if (!sekolahId) {
			return fail(401, { fail: 'Sekolah tidak ditemukan' });
		}
		const user = locals.user;
		if (!user || !isAdminUser(user)) {
			return fail(403, { fail: 'Hanya admin/kepala sekolah yang bisa mengubah master data.' });
		}

		const formData = await request.formData();
		const idRaw = Number(formData.get('id') ?? 0);
		const id = Number.isInteger(idRaw) && idRaw > 0 ? idRaw : null;

		const hasil = await simpanMasterData(sekolahId, params.entitas ?? '', id, formData);
		if (hasil.fail) {
			return fail(400, { fail: hasil.fail });
		}
		return { message: hasil.message };
	},

	async simpanMassal({ request, locals, params }) {
		const sekolahId = locals.sekolah?.id;
		if (!sekolahId) {
			return fail(401, { fail: 'Sekolah tidak ditemukan' });
		}
		const user = locals.user;
		if (!user || !isAdminUser(user)) {
			return fail(403, { fail: 'Hanya admin/kepala sekolah yang bisa mengubah master data.' });
		}

		const formData = await request.formData();
		const hasil = await simpanMasterDataMassal(sekolahId, params.entitas ?? '', formData);
		if (hasil.fail) {
			return fail(400, { fail: hasil.fail });
		}
		return { message: hasil.message };
	},

	async hapusMassal({ request, locals, params }) {
		const sekolahId = locals.sekolah?.id;
		if (!sekolahId) {
			return fail(401, { fail: 'Sekolah tidak ditemukan' });
		}
		const user = locals.user;
		if (!user || !isAdminUser(user)) {
			return fail(403, { fail: 'Hanya admin/kepala sekolah yang bisa menghapus master data.' });
		}

		const formData = await request.formData();
		const scopeKelasIds = parseScopeKelasIds(formData);
		const mentah = String(formData.get('ids') ?? '[]');
		let ids: number[] = [];
		try {
			const parsed = JSON.parse(mentah);
			if (Array.isArray(parsed)) {
				ids = parsed
					.map((value) => Number(value))
					.filter((value) => Number.isInteger(value) && value > 0);
			}
		} catch {
			return fail(400, { fail: 'Data pilihan tidak valid.' });
		}
		if (!ids.length) {
			return fail(400, { fail: 'Tidak ada data yang dipilih.' });
		}

		let terhapus = 0;
		const gagal: string[] = [];
		for (const id of ids) {
			const hasil = await hapusMasterData(sekolahId, params.entitas ?? '', id, scopeKelasIds);
			if (hasil.fail) gagal.push(hasil.fail);
			else terhapus += 1;
		}
		if (terhapus === 0 && gagal.length) {
			return fail(400, { fail: `Tidak ada data yang terhapus. ${gagal[0]}` });
		}
		return {
			message: `${terhapus} data dihapus${gagal.length ? `, ${gagal.length} gagal: ${gagal[0]}` : ''}.`
		};
	},

	async hapus({ request, locals, params }) {
		const sekolahId = locals.sekolah?.id;
		if (!sekolahId) {
			return fail(401, { fail: 'Sekolah tidak ditemukan' });
		}
		const user = locals.user;
		if (!user || !isAdminUser(user)) {
			return fail(403, { fail: 'Hanya admin/kepala sekolah yang bisa menghapus master data.' });
		}

		const formData = await request.formData();
		const id = Number(formData.get('id') ?? 0);
		const scopeKelasIds = parseScopeKelasIds(formData);
		const hasil = await hapusMasterData(sekolahId, params.entitas ?? '', id, scopeKelasIds);
		if (hasil.fail) {
			return fail(400, { fail: hasil.fail });
		}
		return { message: hasil.message };
	},

	async simpanAnggota({ request, locals }) {
		const sekolahId = locals.sekolah?.id;
		if (!sekolahId) {
			return fail(401, { fail: 'Sekolah tidak ditemukan' });
		}
		const user = locals.user;
		if (!user || !isAdminUser(user)) {
			return fail(403, { fail: 'Hanya admin/kepala sekolah yang bisa mengubah anggota.' });
		}

		const formData = await request.formData();
		const ekstrakurikulerId = Number(formData.get('ekstrakurikulerId') ?? 0);
		if (!Number.isInteger(ekstrakurikulerId) || ekstrakurikulerId <= 0) {
			return fail(400, { fail: 'Ekstrakurikuler tidak valid.' });
		}

		let ids: number[] = [];
		try {
			const parsed = JSON.parse(String(formData.get('anggota') ?? '[]'));
			if (Array.isArray(parsed)) {
				ids = [
					...new Set(parsed.map(Number).filter((value) => Number.isInteger(value) && value > 0))
				];
			}
		} catch {
			return fail(400, { fail: 'Data anggota tidak valid.' });
		}

		const hasil = await simpanAnggotaEkstrakurikuler(sekolahId, ekstrakurikulerId, ids);
		if (hasil.fail) {
			return fail(400, { fail: hasil.fail });
		}
		return { message: hasil.message };
	}
};
