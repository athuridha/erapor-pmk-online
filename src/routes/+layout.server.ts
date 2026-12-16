import { menurutNamaKelas } from '$lib/tingkat';
import db, { isD1Runtime } from '$lib/server/db';
import { cached, CACHE_TAGS } from '$lib/server/cache';
import { getAppVersion } from '$lib/server/app-info';
import { isVercel } from '$lib/server/vercel-env';
import { resolveSekolahAcademicContext } from '$lib/server/db/academic';
import { ensureSemesterRosterSynced } from '$lib/server/semester-roster';
import { loadSekolahProfile } from '$lib/server/sekolah-profile';
import {
	tableEkstrakurikuler,
	tableKelas,
	tableKokurikuler,
	tablePegawai,
	tableAuthUserKelas,
	tableAuthUserMataPelajaran
} from '$lib/server/db/schema';
import { cookieNames, findTitleByPath } from '$lib/utils.js';
import { redirect } from '@sveltejs/kit';
import type { LayoutServerLoad } from './$types';
import { and, asc, eq } from 'drizzle-orm';
import {
	isAdminUser,
	isAuthorizedUser,
	resolveRoutePermission,
	WALI_KELAS_ONLY_PERMISSIONS
} from './pengguna/permissions';
import { mapelUntukDitinjau } from '$lib/server/bobot-merdeka';
import { kelasDiampuSet, type KelasLite } from '$lib/server/kelas-akses';
import {
	buildWaliReminderSummary,
	jakartaTodayYmd,
	resolveWaliSignatureRequirement
} from '$lib/server/wali-onboarding';

/** Nilai penanda "di luar kelas" (data diambil dari semua kelas). */
const SEMUA_KELAS = 'semua';

/**
 * Halaman kategori "Mata Pelajaran" — kelas kontennya bisa dibedakan dari
 * kelasAktif global via `?kelas=`. Pada path ini layout menyiapkan pilihan
 * kelas diampu + hasil resolusi `kelasKonten`.
 */
const KELAS_KONTEN_PREFIXES = [
	'/asesmen-formatif',
	'/asesmen-sumatif',
	'/asesmen-kokurikuler',
	'/intrakurikuler',
	'/kokurikuler',
	'/nilai-ekstrakurikuler',
	'/ekstrakurikuler',
	'/jurnal-mengajar'
];

/**
 * Halaman ber-konteks kelas yang belum punya pemilih kelas sendiri. Layout
 * menampilkan pemilih kelas lokal (query `?kelas_id=`, tanpa menulis cookie
 * global) di area konten untuk path ini.
 */
const KELAS_PICKER_PREFIXES = [
	'/presensi-murid',
	'/nilai-akhir',
	'/catatan-wali-kelas',
	'/keputusan',
	'/cetak',
	'/poin-siswa',
	'/rpm',
	'/legger',
	'/p5',
	'/prakerin',
	'/kunci-nilai'
];

/** Sub-path yang sudah punya pemilih/filter kelas sendiri → jangan gandakan. */
const KELAS_PICKER_EXCLUDE_PREFIXES = ['/nilai-akhir/impor-nilai', '/cetak/kustomisasi'];

/** Halaman yang sudah menyediakan pemilih/filter kelasnya sendiri di konten. */
const KELAS_PICKER_SENDIRI_PREFIXES = [
	'/asesmen-formatif',
	'/asesmen-sumatif',
	'/asesmen-kokurikuler',
	'/kokurikuler',
	'/intrakurikuler'
];

function loadDaftarKelas(sekolahId: number, semesterId: number | null) {
	return cached(`${CACHE_TAGS.kelas}:layout:${sekolahId}:${semesterId ?? 'all'}`, () =>
		db.query.tableKelas.findMany({
			columns: { id: true, nama: true, fase: true },
			with: {
				waliKelas: { columns: { id: true, nama: true } },
				jurusan: { columns: { id: true, kode: true, nama: true } }
			},
			where: and(
				eq(tableKelas.sekolahId, sekolahId),
				semesterId == null ? undefined : eq(tableKelas.semesterId, semesterId)
			),
			orderBy: asc(tableKelas.nama)
		})
	);
}

export const load: LayoutServerLoad = async ({ url, locals, cookies }) => {
	const isServerLimitActive = process.env.SERVER_LIMIT_ENABLED === 'true';
	const isLimitRoute = url.pathname === '/server-limit' || url.pathname === '/limit';

	if (isServerLimitActive && !isLimitRoute) {
		throw redirect(307, '/server-limit');
	}

	const sekolah = locals.sekolah ? await loadSekolahProfile(locals.sekolah.id) : undefined;
	const logoParams = new URLSearchParams();
	if (sekolah?.id) logoParams.set('s', String(sekolah.id));
	if (sekolah?.updatedAt) logoParams.set('v', String(sekolah.updatedAt));
	const logoQuery = logoParams.toString();
	const sekolahLogoUrl = logoQuery ? `/sekolah/logo?${logoQuery}` : '/sekolah/logo';

	const meta: PageMeta = {
		title:
			url.pathname === '/' ? 'e-Rapor SMK Pratama Mulya Karawang' : findTitleByPath(url.pathname),
		description: 'Aplikasi Administrasi dan Pelaporan Sekolah Khusus SMK Pratama Mulya Karawang',
		logoUrl: sekolahLogoUrl
	};

	const user = locals.user ?? null;
	const academicContext = sekolah?.id
		? await resolveSekolahAcademicContext(sekolah.id, locals.activeSemesterId)
		: null;

	if (sekolah?.id && academicContext?.activeSemesterId) {
		await ensureSemesterRosterSynced(sekolah.id, academicContext.activeSemesterId);
	}

	const sekolahId = sekolah?.id;
	const semesterId = academicContext?.activeSemesterId ?? null;
	const canAccessAdmin = isAdminUser(user);
	const isTeacherOrWali = user?.type === 'user' || user?.type === 'wali_kelas';
	const isPembinaEskul = user?.type === 'pembina_eskul';
	const modulCookie = cookies.get(cookieNames.ACTIVE_MODUL);
	const adminPreviewGuru = canAccessAdmin && modulCookie === 'guru';
	const scopeKelas = sekolahId
		? and(
				eq(tableKelas.sekolahId, sekolahId),
				semesterId == null ? undefined : eq(tableKelas.semesterId, semesterId)
			)
		: undefined;

	const [kelasSemester, ownKelasRows, teachingKelasIds, linkedKelas, legacyKelas, hasMapelRecord] =
		await Promise.all([
			sekolahId && !isPembinaEskul ? loadDaftarKelas(sekolahId, semesterId) : [],
			sekolahId && user?.pegawaiId && !canAccessAdmin && !isPembinaEskul
				? db.query.tableKelas.findMany({
						columns: { id: true },
						where: and(scopeKelas, eq(tableKelas.waliKelasId, user.pegawaiId))
					})
				: [],
			sekolahId && user?.id && !isPembinaEskul && (!canAccessAdmin || adminPreviewGuru)
				? kelasDiampuSet(user, sekolahId, semesterId)
				: new Set<number>(),
			sekolahId && isTeacherOrWali && user.id
				? db
						.select({ kelasId: tableAuthUserKelas.kelasId })
						.from(tableAuthUserKelas)
						.innerJoin(tableKelas, eq(tableKelas.id, tableAuthUserKelas.kelasId))
						.where(and(scopeKelas, eq(tableAuthUserKelas.authUserId, user.id)))
				: [],
			sekolahId && user?.kelasId && !canAccessAdmin && !isPembinaEskul
				? db.query.tableKelas.findFirst({
						columns: { id: true },
						where: and(scopeKelas, eq(tableKelas.id, user.kelasId))
					})
				: undefined,
			user?.type === 'user' && !user.mataPelajaranId
				? db.query.tableAuthUserMataPelajaran.findFirst({
						columns: { id: true },
						where: eq(tableAuthUserMataPelajaran.authUserId, user.id)
					})
				: undefined
		]);

	const resolvedWaliOwnKelasIds =
		canAccessAdmin && user?.pegawaiId
			? kelasSemester
					.filter((kelas) => kelas.waliKelas?.id === user.pegawaiId)
					.map((kelas) => kelas.id)
					.sort((a, b) => a - b)
			: ownKelasRows.map(({ id }) => id);
	const legacyUserKelasInSemester = canAccessAdmin
		? (kelasSemester.find((kelas) => kelas.id === user?.kelasId)?.id ?? null)
		: (legacyKelas?.id ?? null);
	const waliModulKelasIds = new Set(resolvedWaliOwnKelasIds);
	if (
		waliModulKelasIds.size === 0 &&
		user?.type === 'wali_kelas' &&
		legacyUserKelasInSemester != null
	) {
		waliModulKelasIds.add(legacyUserKelasInSemester);
	}
	const allUserAllowedKelasIds = new Set([
		...waliModulKelasIds,
		...linkedKelas.map(({ kelasId }) => kelasId),
		...teachingKelasIds
	]);
	const canAccessWaliKelas =
		canAccessAdmin || user?.type === 'wali_kelas' || resolvedWaliOwnKelasIds.length > 0;
	let activeModul: 'admin' | 'wali_kelas' | 'guru' | 'pembina_eskul';
	if (isPembinaEskul) {
		activeModul = 'pembina_eskul';
	} else if (modulCookie === 'wali_kelas' && canAccessWaliKelas) {
		activeModul = 'wali_kelas';
	} else if (modulCookie === 'guru') {
		activeModul = 'guru';
	} else {
		activeModul = canAccessAdmin ? 'admin' : canAccessWaliKelas ? 'wali_kelas' : 'guru';
	}

	const isWaliModulRestricted = isTeacherOrWali && activeModul === 'wali_kelas';
	const activeModulAllowedKelasIds = isWaliModulRestricted
		? waliModulKelasIds
		: isTeacherOrWali && activeModul === 'guru' && teachingKelasIds.size > 0
			? teachingKelasIds
			: allUserAllowedKelasIds;
	const targetKelasSet =
		activeModul === 'wali_kelas' && waliModulKelasIds.size > 0
			? waliModulKelasIds
			: activeModul === 'guru' && teachingKelasIds.size > 0
				? teachingKelasIds
				: isTeacherOrWali
					? allUserAllowedKelasIds
					: new Set<number>();
	const daftarKelas =
		targetKelasSet.size > 0
			? kelasSemester.filter((kelas) => targetKelasSet.has(kelas.id))
			: kelasSemester;

	const kelasIdParam = url.searchParams.get('kelas_id');

	const pathKonteks = url.pathname.replace(/\/+$/, '') || '/';
	const diKelasKonten = KELAS_KONTEN_PREFIXES.some(
		(p) => pathKonteks === p || pathKonteks.startsWith(p + '/')
	);
	const pakaiPickerLokal =
		sekolah?.id != null &&
		user != null &&
		KELAS_PICKER_PREFIXES.some((p) => pathKonteks === p || pathKonteks.startsWith(p + '/')) &&
		!KELAS_PICKER_EXCLUDE_PREFIXES.some(
			(p) => pathKonteks === p || pathKonteks.startsWith(p + '/')
		);
	// Pemilih kelas di konten juga dipakai halaman kelas-konten, kecuali yang
	// sudah punya pemilih sendiri.
	const punyaPickerSendiri = KELAS_PICKER_SENDIRI_PREFIXES.some(
		(p) => pathKonteks === p || pathKonteks.startsWith(p + '/')
	);
	const butuhKelasPicker =
		sekolah?.id != null &&
		user != null &&
		!punyaPickerSendiri &&
		(pakaiPickerLokal || diKelasKonten);
	// Halaman yang punya tampilan "Semua Kelas" sendiri (ekstrakurikuler umum).
	const halamanSemuaKelas = pathKonteks === '/ekstrakurikuler';

	// Override kelas lewat URL untuk pemilih kelas lokal: `?kelas_id=` (utama)
	// atau `?kelas=` (alias pada halaman non-kelas-konten). Override ini TIDAK
	// mengubah cookie active-kelas-id — hanya konteks halaman saat ini.
	const kelasAliasParam = diKelasKonten ? null : url.searchParams.get('kelas');
	const kelasOverrideRaw = kelasIdParam ?? kelasAliasParam;

	// Admin & kepala sekolah hanya masuk mode "Semua Kelas" saat berada di Mode Admin.
	// Saat Admin beralih ke Modul Wali Kelas atau Modul Guru, sistem memilih satu kelas agar alur role konsisten.
	const bolehSemuaKelas = isAdminUser(user) && activeModul === 'admin';
	let pilihSemuaKelas = false;
	if (bolehSemuaKelas) {
		if (kelasIdParam === SEMUA_KELAS) {
			pilihSemuaKelas = true;
		} else if (kelasIdParam != null) {
			const kelasIdNumber = Number(kelasIdParam);
			pilihSemuaKelas = !Number.isInteger(kelasIdNumber);
		} else {
			// Halaman dengan pemilih kelas memakai satu kelas agar fiturnya langsung
			// jalan; halaman tanpa pemilih (mis. kokurikuler) menampilkan semua kelas.
			pilihSemuaKelas = !butuhKelasPicker || halamanSemuaKelas;
		}
	}

	// Override kelas dari query (pemilih kelas lokal). Divalidasi hak akses:
	// admin/kepala sekolah bebas; guru/wali kelas hanya kelas wali ∪ kelas diampu.
	let kelasOverride: (typeof daftarKelas)[number] | null = null;
	let paramKelasValid = true;
	if (kelasOverrideRaw != null && kelasOverrideRaw !== SEMUA_KELAS) {
		const overrideId = Number(kelasOverrideRaw);
		if (!Number.isInteger(overrideId) || overrideId <= 0) {
			paramKelasValid = false;
		} else {
			const kandidat = kelasSemester.find((kelas) => kelas.id === overrideId);
			if (!kandidat) {
				paramKelasValid = false;
			} else if (isAdminUser(user)) {
				kelasOverride = kandidat;
			} else if (user?.type === 'user' || user?.type === 'wali_kelas') {
				if (activeModulAllowedKelasIds.has(overrideId)) {
					kelasOverride = kandidat;
				} else if (!allUserAllowedKelasIds.has(overrideId)) {
					paramKelasValid = false;
				}
			} else {
				paramKelasValid = false;
			}
		}
	}
	if (kelasOverride) pilihSemuaKelas = false;

	// Wali kelas dengan param kelas di luar haknya tetap diarahkan ke halaman
	// "Akses Ditolak" (perilaku lama), bukan diam-diam memakai kelas lain.
	if (!paramKelasValid && kelasIdParam != null && user?.type === 'wali_kelas') {
		throw redirect(303, `/forbidden?required=kelas_id&src=override`);
	}

	let kelasAktif: (typeof daftarKelas)[number] | null = null;

	// 1) If explicit param provided, prefer it
	if (kelasIdParam != null && !pilihSemuaKelas && paramKelasValid) {
		const kelasIdNumber = Number(kelasIdParam);
		if (Number.isInteger(kelasIdNumber)) {
			if (
				isAdminUser(user) ||
				activeModulAllowedKelasIds.size === 0 ||
				activeModulAllowedKelasIds.has(kelasIdNumber)
			) {
				kelasAktif = daftarKelas.find((kelas) => kelas.id === kelasIdNumber) ?? null;
			}
		}
	}

	// 2) Tanpa parameter: pakai default per peran di bawah (tanpa cookie global).

	// 3) If no cookie match, and the user is in Modul Wali-Kelas, prefer their assigned homeroom kelas
	if (!kelasAktif && user && !pilihSemuaKelas && activeModul === 'wali_kelas') {
		const userWithType = user as { type?: string; kelasId?: number };
		if (userWithType.type === 'wali_kelas' || resolvedWaliOwnKelasIds.length > 0) {
			const resolvedId =
				resolvedWaliOwnKelasIds.length > 0 ? resolvedWaliOwnKelasIds[0] : legacyUserKelasInSemester;
			if (resolvedId != null && Number.isInteger(resolvedId)) {
				kelasAktif = daftarKelas.find((kelas) => kelas.id === resolvedId) ?? null;
			}
		}
	}

	if (!kelasAktif && !pilihSemuaKelas && user?.type === 'kepala_sekolah') {
		kelasAktif = daftarKelas.find((kelas) => kelas.id === resolvedWaliOwnKelasIds[0]) ?? null;
	}

	if (!kelasAktif && daftarKelas.length && !pilihSemuaKelas) {
		kelasAktif = daftarKelas[0];
	}

	// Override URL menang atas cookie/default — tanpa mengubah cookie global.
	if (kelasOverride) kelasAktif = kelasOverride;

	// Bila guru/wali kelas berada di kelas yang tidak dia ampu dan bukan wali-nya,
	// arahkan otomatis ke kelas pertama tempat dia mengajar agar mapel langsung muncul.
	if (
		user &&
		!isAdminUser(user) &&
		(user as { pegawaiId?: number }).pegawaiId &&
		!kelasIdParam &&
		!kelasOverride &&
		kelasAktif &&
		daftarKelas.length > 0
	) {
		const teachesInCurrent = teachingKelasIds.has(kelasAktif.id);
		const isWaliInCurrent =
			activeModul === 'wali_kelas' && resolvedWaliOwnKelasIds.includes(kelasAktif.id);
		if (!teachesInCurrent && !isWaliInCurrent) {
			const candidate = daftarKelas.find((k) => teachingKelasIds.has(k.id));
			if (candidate) {
				kelasAktif = candidate;
			}
		}
	}

	// Server-side guard: guru on non-own class cannot access wali-kelas-only pages.
	if (user && !isAdminUser(user) && kelasAktif) {
		const isOwnClass = resolvedWaliOwnKelasIds.includes(kelasAktif.id);
		if (!isOwnClass) {
			const required = resolveRoutePermission(url.pathname);
			if (required && WALI_KELAS_ONLY_PERMISSIONS.has(required)) {
				throw redirect(303, `/forbidden?required=${required}`);
			}
		}
	}

	// Enrich user with pegawai name when possible so client can display the
	// human-readable name (e.g. in navbar alerts). Keep original shape
	// otherwise. Also attach a small permission flag so client can easily
	// disable UI for restricted 'user' accounts.
	let userForClient = user;
	const hasMataPelajaran = user?.type === 'user' && Boolean(user.mataPelajaranId || hasMapelRecord);
	const pegawaiId = user?.pegawaiId;
	const reviewPending =
		(isTeacherOrWali || user?.type === 'admin') &&
		!locals.impersonator &&
		!user.mustChangePassword &&
		url.pathname !== '/login' &&
		url.pathname !== '/pengaturan/profil' &&
		cookies.get(cookieNames.REVIEW_GRADES) === String(user.id);
	const [
		pegawaiRecord,
		signatureReq,
		assignedKokurikuler,
		assignedEkstrakurikuler,
		penilaianReminder
	] = await Promise.all([
		pegawaiId
			? cached(`${CACHE_TAGS.pegawai}:layout:${pegawaiId}`, () =>
					db.query.tablePegawai.findFirst({
						columns: { nama: true },
						where: eq(tablePegawai.id, pegawaiId)
					})
				)
			: undefined,
		resolveWaliSignatureRequirement({
			user,
			impersonator: locals.impersonator ?? null,
			sekolahId,
			activeSemesterId: semesterId,
			ownKelasIds: resolvedWaliOwnKelasIds
		}),
		user?.id && sekolahId && (!canAccessAdmin || adminPreviewGuru)
			? db
					.select({ id: tableKokurikuler.id })
					.from(tableKokurikuler)
					.innerJoin(tableKelas, eq(tableKokurikuler.kelasId, tableKelas.id))
					.where(and(scopeKelas, eq(tableKokurikuler.pembinaUserId, user.id)))
					.limit(1)
			: [],
		user?.id && sekolahId && (!canAccessAdmin || adminPreviewGuru)
			? db
					.select({ id: tableEkstrakurikuler.id })
					.from(tableEkstrakurikuler)
					.innerJoin(tableKelas, eq(tableEkstrakurikuler.kelasId, tableKelas.id))
					.where(and(scopeKelas, eq(tableEkstrakurikuler.pembinaUserId, user.id)))
					.limit(1)
			: [],
		reviewPending &&
		isTeacherOrWali &&
		semesterId &&
		sekolah &&
		isAuthorizedUser(['input_nilai_asesmen_sumatif'], user)
			? mapelUntukDitinjau(user, sekolah, semesterId).catch((err) => {
					console.warn('[layout] Could not load grade reminder', err);
					return [];
				})
			: []
	]);

	if (user) {
		const userType = (user as { type?: string }).type;
		const canManageMapel = true;
		const isOwnKelas = kelasAktif != null && resolvedWaliOwnKelasIds.includes(kelasAktif.id);
		const canManageClassMapel =
			isAdminUser(user) ||
			(userType === 'wali_kelas' &&
				(resolvedWaliOwnKelasIds.length > 0
					? isOwnKelas
					: kelasAktif != null && legacyUserKelasInSemester === kelasAktif.id)) ||
			// Guru merangkap wali kelas (type 'user'): boleh mengatur kelas diwali-nya.
			(userType === 'user' && isOwnKelas);
		// Urutan mapel kelas (tampilan rapor) hanya dikelola admin / kepala sekolah.
		const canEditUrutan = isAdminUser(user);
		const canAddImportMapel = canManageClassMapel;

		const resolvedKelasId =
			(userType === 'wali_kelas' || (userType === 'user' && resolvedWaliOwnKelasIds.length > 0)) &&
			resolvedWaliOwnKelasIds.length > 0
				? resolvedWaliOwnKelasIds[0]
				: legacyUserKelasInSemester;

		userForClient = Object.assign({}, user, {
			kelasId: resolvedKelasId,
			ownKelasIds: resolvedWaliOwnKelasIds,
			pegawaiName:
				pegawaiRecord?.nama ?? (user as { namaLengkap?: string | null }).namaLengkap ?? null,
			canManageMapel,
			canEditUrutan,
			canAddImportMapel
		});
	}

	// Kompatibilitas: aksi impor/ekspor lama masih membaca cookie ini. Cookie
	// TIDAK lagi dipakai untuk menentukan konteks halaman (itu hanya `?kelas_id`).
	const secureCookie = locals.requestIsSecure ?? url.protocol === 'https:';
	if (reviewPending && sekolah && semesterId) {
		cookies.delete(cookieNames.REVIEW_GRADES, { path: '/', secure: secureCookie });
	}
	if (pilihSemuaKelas) {
		cookies.set(cookieNames.ACTIVE_KELAS_ID, SEMUA_KELAS, {
			path: '/',
			httpOnly: false,
			secure: secureCookie
		});
	} else if (kelasAktif) {
		cookies.set(cookieNames.ACTIVE_KELAS_ID, String(kelasAktif.id), {
			path: '/',
			httpOnly: false,
			secure: secureCookie
		});
	} else {
		cookies.delete(cookieNames.ACTIVE_KELAS_ID, { path: '/', secure: secureCookie });
	}

	const setupNeeded = false;

	// Konteks "kelas konten" per halaman: hanya pada kategori Mata Pelajaran.
	// Guru mapel memilih kelas yang diampu lewat pemilih (?kelas=) tanpa
	// mengubah kelasAktif global. Di luar path ini keduanya kosong.
	let kelasKonten:
		| (KelasLite & {
				jurusan?: { id: number; kode: string; nama: string } | null;
		  })
		| null = null;
	let kelasKontenPilihan: Array<
		KelasLite & { jurusan?: { id: number; kode: string; nama: string } | null }
	> = [];
	const pathname = pathKonteks;
	if (diKelasKonten && sekolahId && user) {
		const kelasKontenIds = new Set([...teachingKelasIds, ...resolvedWaliOwnKelasIds]);
		const pilihan = canAccessAdmin
			? daftarKelas
			: isWaliModulRestricted
				? waliModulKelasIds.size > 0
					? daftarKelas
					: []
				: isTeacherOrWali
					? kelasSemester.filter((kelas) => kelasKontenIds.has(kelas.id))
					: [];
		kelasKontenPilihan = pilihan.map(({ id, nama, fase, jurusan }) => ({
			id,
			nama,
			fase,
			jurusan
		}));

		const requested = Number(url.searchParams.get('kelas'));
		const match = canAccessAdmin
			? kelasSemester.find((kelas) => kelas.id === requested)
			: kelasKontenPilihan.find((kelas) => kelas.id === requested);
		const selected = match ?? kelasAktif;
		kelasKonten =
			isWaliModulRestricted && match
				? match
				: selected && { id: selected.id, nama: selected.nama, fase: selected.fase };
	}

	const activeSemesterNama = academicContext?.activeSemesterNama ?? null;

	// Pemilih kelas lokal untuk halaman ber-konteks kelas (tanpa cookie global).
	// Mengikuti cakupan modul aktif: di Modul Wali Kelas hanya menampilkan kelas
	// perwalian, di Modul Guru menampilkan kelas yang diampu, dan di Mode Admin
	// bebas memilih seluruh kelas semester aktif.
	const daftarKelasTerurut = [...daftarKelas].sort(menurutNamaKelas);
	let pilihanPicker = daftarKelasTerurut;
	if (user && !isAdminUser(user) && (user.type === 'user' || user.type === 'wali_kelas')) {
		if (activeModulAllowedKelasIds.size === 0) {
			pilihanPicker = [];
		}
	}
	const sembunyikanPickerNilaiAkhirGuru = activeModul === 'guru' && pathname === '/nilai-akhir';
	const kelasPicker = {
		tampil: butuhKelasPicker && !sembunyikanPickerNilaiAkhirGuru && pilihanPicker.length > 0,
		currentId: kelasAktif?.id ?? null,
		bolehSemuaKelas: bolehSemuaKelas && (!butuhKelasPicker || halamanSemuaKelas),
		pilihan: pilihanPicker.map(({ id, nama, fase, jurusan }) => ({
			id,
			nama,
			fase,
			jurusan: jurusan ?? null
		}))
	};

	const signatureSetup = {
		required: false,
		optionalMissing: signatureReq.optionalMissing,
		pegawaiId: signatureReq.pegawaiId,
		namaPegawai:
			pegawaiRecord?.nama ??
			(user as { namaLengkap?: string | null } | null)?.namaLengkap ??
			'Wali Kelas',
		kelasNames: daftarKelas.filter((k) => resolvedWaliOwnKelasIds.includes(k.id)).map((k) => k.nama)
	};

	const waliReminder = buildWaliReminderSummary({
		user,
		impersonator: locals.impersonator ?? null,
		sekolahId: sekolah?.id ?? null,
		academicContext,
		activeSemesterNama,
		ownKelasIds: resolvedWaliOwnKelasIds,
		signatureMissing: signatureReq.optionalMissing
	});
	return {
		sekolah,
		meta,
		daftarKelas: daftarKelasTerurut,
		kelasAktif,
		kelasPicker,
		kelasKonten,
		kelasKontenPilihan: kelasKontenPilihan.sort(menurutNamaKelas),
		user: userForClient,
		impersonator: locals.impersonator ?? null,
		hasMataPelajaran,
		isPembinaKokurikuler: assignedKokurikuler.length > 0,
		isPembinaEkstrakurikuler: assignedEkstrakurikuler.length > 0,
		activeSemesterId: academicContext?.activeSemesterId ?? null,
		activeTahunAjaranId: academicContext?.activeTahunAjaranId ?? null,
		activeSemesterTipe: academicContext?.activeSemesterTipe ?? null,
		activeSemesterNama,
		academicContext,
		activeModul,
		canAccessAdmin,
		canAccessWaliKelas,
		setupNeeded,
		signatureSetup,
		profileReminder:
			user && sekolah && locals.missingProfileFields?.length
				? { userId: user.id, fields: locals.missingProfileFields, today: jakartaTodayYmd() }
				: null,
		penilaianReminder,
		observasiReminder:
			reviewPending &&
			sekolah &&
			semesterId &&
			isAuthorizedUser(['input_nilai_asesmen_sumatif'], user)
				? { sekolahId: sekolah.id, semesterId, admin: user.type === 'admin' }
				: null,
		waliReminder,
		appVersion: getAppVersion(),
		isCloudD1: isD1Runtime() || isVercel()
	};
};
