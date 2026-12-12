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
import { isAdminUser, isFullAdmin } from '../../../pengguna/permissions';
import { deleteSessionsForUser } from '$lib/server/auth';
import {
	activateSchoolSemester,
	activateSchoolTahunAjaran,
	deactivateSchoolSemester,
	deactivateSchoolTahunAjaran
} from '$lib/server/db/academic';
import { cookieNames } from '$lib/utils';
import db from '$lib/server/db';
import { tableAuthUser } from '$lib/server/db/schema';
import { eq, inArray } from 'drizzle-orm';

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
	const meta: PageMeta = { title: 'Data Sekolah' };
	const sekolahId = locals.sekolah?.id ?? null;
	const user = locals.user;

	if (!sekolahId) {
		throw error(401, 'Sekolah aktif tidak ditemukan');
	}
	if (!user || !isAdminUser(user)) {
		throw error(403, 'Halaman ini hanya bisa dikelola admin dan kepala sekolah.');
	}

	// Kelas, murid, pengguna, ekstrakurikuler, dan profil sekolah dikelola lewat halaman terpadunya masing-masing.
	if (params.entitas === 'kelas') {
		throw redirect(303, '/master-data/kelas');
	}
	if (params.entitas === 'murid') {
		throw redirect(303, '/master-data/murid');
	}
	if (params.entitas === 'ekstrakurikuler') {
		throw redirect(303, '/ekstrakurikuler');
	}
	if (params.entitas === 'sekolah') {
		throw redirect(303, '/sekolah');
	}

	const entitas = cariMasterData(params.entitas ?? '');
	if (!entitas) {
		throw error(404, 'Jenis data tidak ditemukan');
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
		meta: { ...meta, title: entitas.judul },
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
				if (parsed.length > 500) {
					return fail(400, { fail: 'Hapus massal dibatasi 500 data per permintaan.' });
				}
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
		const entitas = params.entitas ?? '';
		if (entitas === 'pengguna' && ids.includes(user.id)) {
			return fail(400, { fail: 'Akun yang sedang digunakan tidak dapat dihapus.' });
		}
		if (entitas === 'pengguna' && !isFullAdmin(user)) {
			const targets = await db.query.tableAuthUser.findMany({
				columns: { id: true, type: true, operatorLevel: true, roles: true, sekolahId: true },
				where: inArray(tableAuthUser.id, ids)
			});
			const blocked = targets.some((target) => {
				const roles = Array.isArray(target.roles) ? target.roles : [];
				return (
					target.sekolahId !== sekolahId ||
					target.type === 'admin' ||
					target.operatorLevel === 'admin' ||
					roles.includes('admin')
				);
			});
			if (blocked) {
				return fail(403, { fail: 'Hanya Admin global yang dapat menghapus akun Admin.' });
			}
		}

		let terhapus = 0;
		const gagal: string[] = [];
		for (const id of ids) {
			const hasil = await hapusMasterData(sekolahId, entitas, id, scopeKelasIds);
			if (hasil.fail) gagal.push(hasil.fail);
			else {
				terhapus += 1;
				if (entitas === 'pengguna') await deleteSessionsForUser(id);
			}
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
		if (params.entitas === 'pengguna' && id === user.id) {
			return fail(400, { fail: 'Akun yang sedang digunakan tidak dapat dihapus.' });
		}
		if (params.entitas === 'pengguna' && !isFullAdmin(user)) {
			const target = await db.query.tableAuthUser.findFirst({
				columns: { type: true, operatorLevel: true, roles: true, sekolahId: true },
				where: eq(tableAuthUser.id, id)
			});
			const roles = Array.isArray(target?.roles) ? target.roles : [];
			if (
				!target ||
				target.sekolahId !== sekolahId ||
				target.type === 'admin' ||
				target.operatorLevel === 'admin' ||
				roles.includes('admin')
			) {
				return fail(403, { fail: 'Hanya Admin global yang dapat menghapus akun Admin.' });
			}
		}
		const scopeKelasIds = parseScopeKelasIds(formData);
		const hasil = await hapusMasterData(sekolahId, params.entitas ?? '', id, scopeKelasIds);
		if (hasil.fail) {
			return fail(400, { fail: hasil.fail });
		}
		if (params.entitas === 'pengguna') await deleteSessionsForUser(id);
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
	},

	async aktifkan({ request, locals, params, cookies }) {
		const sekolahId = locals.sekolah?.id;
		if (!sekolahId) {
			return fail(401, { fail: 'Sekolah tidak ditemukan' });
		}
		const user = locals.user;
		if (!user || !isAdminUser(user)) {
			return fail(403, { fail: 'Hanya admin atau kepala sekolah yang dapat mengaktifkan.' });
		}

		const entitas = params.entitas ?? '';
		if (entitas !== 'semester' && entitas !== 'tahun_ajaran') {
			return fail(400, { fail: 'Entitas ini tidak mendukung aktivasi langsung.' });
		}

		const formData = await request.formData();
		const id = Number(formData.get('id') ?? 0);
		if (!Number.isInteger(id) || id <= 0) {
			return fail(400, { fail: 'Data yang dipilih tidak valid.' });
		}

		const status = String(formData.get('status') ?? 'aktif')
			.trim()
			.toLowerCase();
		if (status !== 'aktif' && status !== 'nonaktif') {
			return fail(400, { fail: 'Status yang dipilih tidak valid.' });
		}

		const secure = locals.requestIsSecure ?? false;

		if (status === 'nonaktif') {
			if (entitas === 'semester') {
				const deactivated = await deactivateSchoolSemester(sekolahId, id);
				if (!deactivated) {
					return fail(404, { fail: 'Data tidak ditemukan pada sekolah aktif.' });
				}
				const cookieSemId = Number(cookies.get(cookieNames.ACTIVE_SEMESTER_ID) ?? 0);
				if (cookieSemId === id) {
					cookies.delete(cookieNames.ACTIVE_SEMESTER_ID, { path: '/', secure });
					const currentKelasCookie = cookies.get(cookieNames.ACTIVE_KELAS_ID);
					if (!(currentKelasCookie === 'semua' && isAdminUser(user))) {
						cookies.delete(cookieNames.ACTIVE_KELAS_ID, { path: '/', secure });
					}
				}
				return {
					message: `${deactivated.tahunAjaran.nama} · ${deactivated.semester.nama} dinonaktifkan.`
				};
			}

			const deactivated = await deactivateSchoolTahunAjaran(sekolahId, id);
			if (!deactivated) {
				return fail(404, { fail: 'Data tidak ditemukan pada sekolah aktif.' });
			}
			const cookieSemId = Number(cookies.get(cookieNames.ACTIVE_SEMESTER_ID) ?? 0);
			if (deactivated.semesterIds.includes(cookieSemId)) {
				cookies.delete(cookieNames.ACTIVE_SEMESTER_ID, { path: '/', secure });
				const currentKelasCookie = cookies.get(cookieNames.ACTIVE_KELAS_ID);
				if (!(currentKelasCookie === 'semua' && isAdminUser(user))) {
					cookies.delete(cookieNames.ACTIVE_KELAS_ID, { path: '/', secure });
				}
			}
			return {
				message: `Tahun ajaran ${deactivated.tahunAjaran.nama} dinonaktifkan.`
			};
		}

		const activated =
			entitas === 'semester'
				? await activateSchoolSemester(sekolahId, id)
				: await activateSchoolTahunAjaran(sekolahId, id);

		if (!activated) {
			return fail(404, { fail: 'Data tidak ditemukan pada sekolah aktif.' });
		}

		if (activated.semester?.id) {
			cookies.set(cookieNames.ACTIVE_SEMESTER_ID, String(activated.semester.id), {
				path: '/',
				maxAge: 31536000,
				sameSite: 'lax',
				httpOnly: false,
				secure
			});
		} else {
			cookies.delete(cookieNames.ACTIVE_SEMESTER_ID, { path: '/', secure });
		}
		const currentKelasCookie = cookies.get(cookieNames.ACTIVE_KELAS_ID);
		if (!(currentKelasCookie === 'semua' && isAdminUser(user))) {
			cookies.delete(cookieNames.ACTIVE_KELAS_ID, { path: '/', secure });
		}

		return {
			message: activated.semester
				? `Semester aktif sekolah ditetapkan ke ${activated.tahunAjaran.nama} · ${activated.semester.nama}.`
				: `Tahun ajaran ${activated.tahunAjaran.nama} ditetapkan aktif.`
		};
	}
};
