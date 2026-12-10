import db from '$lib/server/db';
import { invalidateAcademicCache, resolveSekolahAcademicContext } from '$lib/server/db/academic';
import { queryInChunks } from '$lib/server/db/chunk';
import { ensureEkstrakurikulerSchema } from '$lib/server/db/ensure-ekstrakurikuler';
import { ensureKokurikulerSchema } from '$lib/server/db/ensure-kokurikuler';
import { ensureMataPelajaranKategoriSchema } from '$lib/server/db/ensure-mata-pelajaran-kategori';
import {
	tableEkstrakurikuler,
	tableKelas,
	tableKokurikuler,
	tableMataPelajaran,
	tableMurid,
	tableP5Projek,
	tablePegawai,
	tablePklKelompok
} from '$lib/server/db/schema';
import { jalankanImpor } from '$lib/server/import-data/apply';
import { bacaWorkbook } from '$lib/server/import-data/parse';
import { kePratinjau, susunRencana } from '$lib/server/import-data/plan';
import { SHEETS, SHEET_ORDER } from '$lib/server/import-data/sheets';
import { kelasDiampuSet, managedWaliKelasIdSet } from '$lib/server/kelas-akses';
import { getAksesMapelUser } from '$lib/server/mapel-access';
import { fail } from '@sveltejs/kit';
import { and, asc, count, eq, inArray, or } from 'drizzle-orm';
import { isAdminUser, isAuthorizedUser } from '../pengguna/permissions';
import type { Actions, PageServerLoad } from './$types';

const MAKS_BERKAS_POKOK = 2 * 1024 * 1024;

function daftarSheetPokok() {
	return SHEET_ORDER.map((key) => {
		const spec = SHEETS[key];
		return {
			key,
			sheet: spec.sheet,
			judul: spec.judul,
			ringkas: spec.ringkas,
			kunci: spec.kunci,
			kolom: spec.kolom.map((k) => ({
				label: k.label,
				wajib: Boolean(k.wajib),
				petunjuk: k.petunjuk ?? ''
			}))
		};
	});
}

export const load: PageServerLoad = async ({ locals, depends, parent }) => {
	depends('app:impor');
	const meta: PageMeta = {
		title: 'Pusat Impor',
		description:
			'Satu halaman terpadu untuk mengimpor siswa, data pokok, akun guru, mapel, kokurikuler, ekstrakurikuler, nilai, dan ketidakhadiran.'
	};

	const sekolahId = locals.sekolah?.id ?? null;
	const user = locals.user ?? null;
	if (!sekolahId || !user) {
		return {
			meta,
			activeModul: 'guru' as 'admin' | 'wali_kelas' | 'guru' | 'pembina_eskul',
			isPembinaEskul: false,
			semester: null,
			activeSemesterTipe: null as 'ganjil' | 'genap' | null,
			hitung: null,
			daftarKelas: [],
			daftarKelasWali: [],
			daftarKelasNilai: [],
			kelasKokurikulerPilihan: [],
			waliKelasIds: [],
			daftarMapel: [],
			daftarKokurikuler: [],
			daftarEkstrakurikuler: [],
			daftarP5Projek: [],
			daftarPklKelompok: [],
			sheetsPokok: daftarSheetPokok()
		};
	}

	await Promise.all([
		ensureEkstrakurikulerSchema(),
		ensureKokurikulerSchema(),
		ensureMataPelajaranKategoriSchema()
	]);

	const [{ activeModul: parentModul }, ctx] = await Promise.all([
		parent() as Promise<{ activeModul?: 'admin' | 'wali_kelas' | 'guru' | 'pembina_eskul' }>,
		resolveSekolahAcademicContext(sekolahId)
	]);
	const activeSemesterId = ctx.activeSemesterId;
	const tahunAjaran = ctx.tahunAjaranList.find((t) => t.id === ctx.activeTahunAjaranId);
	const semester = tahunAjaran?.semester.find((s) => s.id === activeSemesterId) ?? null;

	const admin = isAdminUser(user);
	const activeModul = (parentModul ??
		(admin
			? 'admin'
			: user.type === 'pembina_eskul'
				? 'pembina_eskul'
				: user.type === 'wali_kelas'
					? 'wali_kelas'
					: 'guru')) as 'admin' | 'wali_kelas' | 'guru' | 'pembina_eskul';
	const isAdminModul = admin && activeModul === 'admin';
	const isPembinaEskul = user.type === 'pembina_eskul' || activeModul === 'pembina_eskul';

	const [waliSet, taughtKelasSet] = isPembinaEskul
		? [new Set<number>(), new Set<number>()]
		: await Promise.all([
				managedWaliKelasIdSet(user, sekolahId, activeSemesterId),
				kelasDiampuSet(user, sekolahId, activeSemesterId)
			]);

	const allKelasRows = await db
		.select({ id: tableKelas.id, nama: tableKelas.nama, fase: tableKelas.fase })
		.from(tableKelas)
		.where(
			activeSemesterId
				? and(eq(tableKelas.sekolahId, sekolahId), eq(tableKelas.semesterId, activeSemesterId))
				: eq(tableKelas.sekolahId, sekolahId)
		)
		.orderBy(asc(tableKelas.nama));

	const daftarKelasWali = isAdminModul
		? allKelasRows
		: activeModul === 'wali_kelas'
			? waliSet.size > 0
				? allKelasRows.filter((k) => waliSet.has(k.id))
				: admin
					? allKelasRows
					: []
			: [];

	const daftarKelasNilai = isAdminModul
		? allKelasRows
		: activeModul === 'wali_kelas'
			? daftarKelasWali
			: activeModul === 'guru'
				? taughtKelasSet.size > 0
					? allKelasRows.filter((k) => taughtKelasSet.has(k.id))
					: admin
						? allKelasRows
						: []
				: [];

	const nilaiKelasIds = daftarKelasNilai.map((k) => k.id);
	const waliKelasIds = daftarKelasWali.map((k) => k.id);
	const allSemesterKelasIds = allKelasRows.map((k) => k.id);

	const kelasNamaById = new Map(allKelasRows.map((k) => [k.id, k.nama]));
	const shouldFilterMapel = activeModul === 'guru' && !(admin && taughtKelasSet.size === 0);
	const aksesMapel = shouldFilterMapel
		? await getAksesMapelUser(user, null, { sekolahId, semesterId: activeSemesterId })
		: null;

	const canSeeMapel =
		isAdminModul ||
		(!isPembinaEskul &&
			(isAuthorizedUser(['input_nilai_asesmen_sumatif'], user) ||
				isAuthorizedUser(['mata_pelajaran_intrakurikuler'], user)));

	const [
		muridCount,
		pegawaiCount,
		kokurikulerRows,
		ekstraRows,
		mapelRowsRaw,
		p5RowsRaw,
		pklRowsRaw
	] = await Promise.all([
		isAdminModul
			? db
					.select({ jumlah: count() })
					.from(tableMurid)
					.where(
						activeSemesterId
							? and(
									eq(tableMurid.sekolahId, sekolahId),
									eq(tableMurid.semesterId, activeSemesterId)
								)
							: eq(tableMurid.sekolahId, sekolahId)
					)
			: Promise.resolve([{ jumlah: 0 }]),
		isAdminModul
			? db
					.select({ jumlah: count() })
					.from(tablePegawai)
					.where(eq(tablePegawai.sekolahId, sekolahId))
			: Promise.resolve([{ jumlah: 0 }]),
		allSemesterKelasIds.length > 0
			? queryInChunks(allSemesterKelasIds, (ids) =>
					db
						.select({
							id: tableKokurikuler.id,
							kelasId: tableKokurikuler.kelasId,
							kode: tableKokurikuler.kode,
							tujuan: tableKokurikuler.tujuan
						})
						.from(tableKokurikuler)
						.where(
							and(
								inArray(tableKokurikuler.kelasId, ids),
								eq(tableKokurikuler.pembinaUserId, user.id)
							)
						)
						.orderBy(asc(tableKokurikuler.kode))
				)
			: Promise.resolve([]),
		allSemesterKelasIds.length > 0 &&
		(isPembinaEskul ||
			((isAdminModul || activeModul === 'wali_kelas') &&
				isAuthorizedUser(['input_nilai_nilai_ekstrakurikuler'], user) &&
				waliKelasIds.length > 0))
			? queryInChunks(allSemesterKelasIds, (ids) =>
					db
						.select({
							id: tableEkstrakurikuler.id,
							kelasId: tableEkstrakurikuler.kelasId,
							semuaKelas: tableEkstrakurikuler.semuaKelas,
							nama: tableEkstrakurikuler.nama,
							pembinaUserId: tableEkstrakurikuler.pembinaUserId
						})
						.from(tableEkstrakurikuler)
						.where(
							isPembinaEskul
								? and(
										inArray(tableEkstrakurikuler.kelasId, ids),
										eq(tableEkstrakurikuler.pembinaUserId, user.id)
									)
								: or(
										inArray(tableEkstrakurikuler.kelasId, waliKelasIds),
										and(
											inArray(tableEkstrakurikuler.kelasId, ids),
											eq(tableEkstrakurikuler.semuaKelas, 1)
										)
									)
						)
						.orderBy(asc(tableEkstrakurikuler.nama))
				)
			: Promise.resolve([]),
		nilaiKelasIds.length > 0 && canSeeMapel
			? queryInChunks(nilaiKelasIds, (ids) =>
					db
						.select({
							id: tableMataPelajaran.id,
							kelasId: tableMataPelajaran.kelasId,
							nama: tableMataPelajaran.nama
						})
						.from(tableMataPelajaran)
						.where(
							and(
								inArray(tableMataPelajaran.kelasId, ids),
								eq(tableMataPelajaran.kategori, 'intrakurikuler')
							)
						)
						.orderBy(asc(tableMataPelajaran.urutan), asc(tableMataPelajaran.nama))
				)
			: Promise.resolve([]),
		allSemesterKelasIds.length > 0 &&
		!isPembinaEskul &&
		(isAdminModul || isAuthorizedUser(['input_nilai_p5'], user))
			? db
					.select({
						id: tableP5Projek.id,
						kelasId: tableP5Projek.kelasId,
						pembinaPegawaiId: tableP5Projek.pembinaPegawaiId,
						tema: tableP5Projek.tema,
						judul: tableP5Projek.judul
					})
					.from(tableP5Projek)
					.where(eq(tableP5Projek.sekolahId, sekolahId))
					.orderBy(asc(tableP5Projek.judul))
					.catch(() => [])
			: Promise.resolve([]),
		(isAdminModul || activeModul === 'wali_kelas') &&
		waliKelasIds.length > 0 &&
		isAuthorizedUser(['input_nilai_pkl'], user)
			? queryInChunks(waliKelasIds, (ids) =>
					db
						.select({
							id: tablePklKelompok.id,
							kelasId: tablePklKelompok.kelasId,
							nama: tablePklKelompok.nama
						})
						.from(tablePklKelompok)
						.where(
							and(eq(tablePklKelompok.sekolahId, sekolahId), inArray(tablePklKelompok.kelasId, ids))
						)
						.orderBy(asc(tablePklKelompok.nama))
				).catch(() => [])
			: Promise.resolve([])
	]);

	const daftarMapel = aksesMapel
		? mapelRowsRaw.filter(
				(m) => aksesMapel.ids.has(m.id) || aksesMapel.names.has(m.nama.trim().toLowerCase())
			)
		: mapelRowsRaw;

	const kokuKelasIdSet = new Set(kokurikulerRows.map((k) => k.kelasId));
	const kelasKokurikulerPilihan = allKelasRows.filter((k) => kokuKelasIdSet.has(k.id));

	const allSemesterKelasSet = new Set(allSemesterKelasIds);
	const waliKelasIdSet = new Set(waliKelasIds);
	const daftarP5Projek = p5RowsRaw
		.filter((p) => {
			if (!p.kelasId || !allSemesterKelasSet.has(p.kelasId)) return false;
			if (isAdminModul) return true;
			if (activeModul === 'wali_kelas') {
				if (waliKelasIdSet.has(p.kelasId)) return true;
				return Boolean(p.pembinaPegawaiId && user.pegawaiId === p.pembinaPegawaiId);
			}
			if (activeModul === 'guru') {
				return Boolean(p.pembinaPegawaiId && user.pegawaiId === p.pembinaPegawaiId);
			}
			return false;
		})
		.map((p) => ({
			id: p.id,
			kelasId: p.kelasId ?? 0,
			tema: p.tema,
			judul: p.judul,
			kelasNama: p.kelasId ? (kelasNamaById.get(p.kelasId) ?? '') : ''
		}));

	const daftarPklKelompok = pklRowsRaw.map((k) => ({
		id: k.id,
		kelasId: k.kelasId,
		nama: k.nama ?? `Kelompok #${k.id}`,
		kelasNama: kelasNamaById.get(k.kelasId) ?? ''
	}));

	// Dedupe ekstrakurikuler across chunked queries.
	const ekstraById = new Map<
		number,
		{ id: number; kelasId: number; semuaKelas: boolean; nama: string }
	>();
	for (const row of ekstraRows) {
		if (!ekstraById.has(row.id)) {
			ekstraById.set(row.id, {
				id: row.id,
				kelasId: row.kelasId,
				semuaKelas: row.semuaKelas === 1,
				nama: row.nama
			});
		}
	}

	return {
		meta,
		activeModul,
		isPembinaEskul,
		semester:
			semester && tahunAjaran ? { nama: semester.nama, tahunAjaran: tahunAjaran.nama } : null,
		activeSemesterTipe: (ctx.activeSemesterTipe ?? null) as 'ganjil' | 'genap' | null,
		hitung: isAdminModul
			? {
					kelas: allKelasRows.length,
					murid: muridCount[0]?.jumlah ?? 0,
					pegawai: pegawaiCount[0]?.jumlah ?? 0
				}
			: null,
		daftarKelas: daftarKelasNilai,
		daftarKelasWali,
		daftarKelasNilai,
		kelasKokurikulerPilihan,
		waliKelasIds: [...waliSet],
		daftarMapel,
		daftarKokurikuler: kokurikulerRows,
		daftarEkstrakurikuler: [...ekstraById.values()],
		daftarP5Projek,
		daftarPklKelompok,
		sheetsPokok: daftarSheetPokok()
	};
};

async function bacaKonteksPokok(request: Request, locals: App.Locals) {
	if (!locals.user || !isAdminUser(locals.user)) {
		return {
			ok: false as const,
			status: 403,
			fail: 'Hanya admin atau kepala sekolah yang dapat mengimpor data pokok.'
		};
	}
	const sekolahId = locals.sekolah?.id;
	if (!sekolahId) {
		return { ok: false as const, status: 401, fail: 'Sekolah aktif belum dipilih.' };
	}
	const ctx = await resolveSekolahAcademicContext(sekolahId);
	if (!ctx.activeSemesterId || !ctx.activeTahunAjaranId) {
		return {
			ok: false as const,
			status: 400,
			fail: 'Belum ada semester aktif. Atur tahun ajaran dan semester aktif dulu di halaman Akademik.'
		};
	}

	const formData = await request.formData();
	const berkas = formData.get('file');
	if (!(berkas instanceof File) || berkas.size === 0) {
		return { ok: false as const, status: 400, fail: 'Pilih berkas Excel (.xlsx) lebih dulu.' };
	}
	if (!berkas.name.toLowerCase().endsWith('.xlsx')) {
		return { ok: false as const, status: 400, fail: 'Format berkas data pokok harus .xlsx.' };
	}
	if (berkas.size > MAKS_BERKAS_POKOK) {
		return { ok: false as const, status: 400, fail: 'Ukuran berkas maksimal 2 MB.' };
	}

	try {
		const parse = await bacaWorkbook(Buffer.from(await berkas.arrayBuffer()));
		if (!parse.sheets.length) {
			return {
				ok: false as const,
				status: 400,
				fail: parse.galat.join(' ') || 'Tidak ada sheet yang dikenali (Guru, Kelas, Murid, Mapel).'
			};
		}
		return {
			ok: true as const,
			sekolahId,
			semesterId: ctx.activeSemesterId,
			tahunAjaranId: ctx.activeTahunAjaranId,
			namaBerkas: berkas.name,
			parse
		};
	} catch (err) {
		console.error('[impor] gagal membaca workbook data pokok:', err);
		return {
			ok: false as const,
			status: 400,
			fail: 'Berkas tidak bisa dibaca. Pastikan formatnya .xlsx yang sah.'
		};
	}
}

export const actions: Actions = {
	async pratinjauPokok({ request, locals }) {
		const loaded = await bacaKonteksPokok(request, locals);
		if (!loaded.ok) return fail(loaded.status, { fail: loaded.fail });

		const rencana = await susunRencana(
			loaded.sekolahId,
			loaded.semesterId,
			loaded.tahunAjaranId,
			loaded.parse
		);
		const pratinjau = kePratinjau(rencana);

		return {
			message: pratinjau.akanDitulis
				? `Pratinjau siap: ${pratinjau.akanDitulis} baris akan ditulis.`
				: 'Pratinjau siap: tidak ada perubahan baru.',
			pratinjau,
			namaBerkas: loaded.namaBerkas,
			galatSheet: loaded.parse.galat
		};
	},

	async simpanPokok({ request, locals }) {
		const loaded = await bacaKonteksPokok(request, locals);
		if (!loaded.ok) return fail(loaded.status, { fail: loaded.fail });

		const rencana = await susunRencana(
			loaded.sekolahId,
			loaded.semesterId,
			loaded.tahunAjaranId,
			loaded.parse
		);
		const hasil = await jalankanImpor(rencana);
		invalidateAcademicCache(loaded.sekolahId);

		const bagian = [
			hasil.dibuat ? `${hasil.dibuat} data baru` : '',
			hasil.diubah ? `${hasil.diubah} diperbarui` : '',
			hasil.gagal ? `${hasil.gagal} baris gagal` : ''
		].filter(Boolean);

		return {
			message: bagian.length
				? `Impor data pokok selesai: ${bagian.join(', ')}.`
				: 'Impor selesai: tidak ada perubahan.',
			hasil
		};
	}
};
