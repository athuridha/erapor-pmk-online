import db, { isD1Runtime } from '$lib/server/db';
import { getAppVersion } from '$lib/server/app-info';
import { isVercel } from '$lib/server/vercel-env';
import { resolveSekolahAcademicContext } from '$lib/server/db/academic';
import { ensureSemesterRosterSynced } from '$lib/server/semester-roster';
import { ensureJurusanSchema } from '$lib/server/db/ensure-jurusan';
import { ensureKokurikulerSchema } from '$lib/server/db/ensure-kokurikuler';
import {
	tableKelas,
	tableKokurikuler,
	tablePegawai,
	tableAuthUserKelas,
	tableAuthUserMataPelajaran,
	tableMataPelajaran
} from '$lib/server/db/schema';
import { cookieNames, findTitleByPath } from '$lib/utils.js';
import { redirect } from '@sveltejs/kit';
import type { LayoutServerLoad } from './$types';
import { and, asc, eq, inArray } from 'drizzle-orm';
import {
	isAdminUser,
	resolveRoutePermission,
	WALI_KELAS_ONLY_PERMISSIONS
} from './pengguna/permissions';
import {
	canAccessKelas,
	kelasDiampuSet,
	kelasKontenSet,
	resolveKelasKonten,
	type KelasLite
} from '$lib/server/kelas-akses';
import {
	buildWaliReminderSummary,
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
const KELAS_PICKER_EXCLUDE_PREFIXES = ['/nilai-akhir/impor-nilai'];

/** Halaman yang sudah menyediakan pemilih/filter kelasnya sendiri di konten. */
const KELAS_PICKER_SENDIRI_PREFIXES = [
	'/asesmen-formatif',
	'/asesmen-sumatif',
	'/asesmen-kokurikuler',
	'/kokurikuler',
	'/intrakurikuler'
];

type WaliKelasUser = {
	type?: string;
	id?: number;
	kelasId?: number;
	pegawaiId?: number;
	permissions?: string[];
};

/**
 * Verify whether a wali_kelas user is allowed to access the given kelas.
 * Returns true if the kelas is their own, or if they have kelas_pindah
 * permission AND the kelas is linked to them via waliKelasId or auth_user_kelas.
 */
async function verifyWaliKelasAccess(
	user: WaliKelasUser,
	targetKelasId: number,
	ownKelasIds: number[],
	sekolahId: number,
	allowedKelasIds?: Set<number>,
	activeSemesterId?: number | null,
	legacyKelasIdInSemester?: number | null
): Promise<boolean> {
	const requestedKelas = await db.query.tableKelas.findFirst({
		columns: { id: true, waliKelasId: true },
		where: activeSemesterId
			? and(
					eq(tableKelas.id, targetKelasId),
					eq(tableKelas.sekolahId, sekolahId),
					eq(tableKelas.semesterId, activeSemesterId)
				)
			: and(eq(tableKelas.id, targetKelasId), eq(tableKelas.sekolahId, sekolahId))
	});
	if (!requestedKelas) return false;

	if (allowedKelasIds && allowedKelasIds.has(targetKelasId)) return true;

	const ownIds =
		ownKelasIds.length > 0
			? ownKelasIds
			: legacyKelasIdInSemester != null
				? [legacyKelasIdInSemester]
				: [];
	if (ownIds.includes(targetKelasId)) return true;

	if (requestedKelas.waliKelasId && requestedKelas.waliKelasId === user.pegawaiId) return true;

	if (user.pegawaiId) {
		const isPengampu = await db.query.tableMataPelajaran.findFirst({
			columns: { id: true },
			where: and(
				eq(tableMataPelajaran.kelasId, targetKelasId),
				eq(tableMataPelajaran.pengampuId, user.pegawaiId)
			)
		});
		if (isPengampu) return true;
	}

	const hasKelasLink = await db.query.tableAuthUserKelas.findFirst({
		columns: { id: true },
		where: and(
			eq(tableAuthUserKelas.authUserId, user.id!),
			eq(tableAuthUserKelas.kelasId, targetKelasId)
		)
	});
	if (hasKelasLink) return true;

	return false;
}

export const load: LayoutServerLoad = async ({ url, locals, cookies }) => {
	const isServerLimitActive = process.env.SERVER_LIMIT_ENABLED === 'true';
	const bypassQuery = url.searchParams.get('bypass');
	const bypassCookie = cookies.get('bypass_limit');
	const hasBypass = bypassQuery === 'pmk2026' || bypassCookie === 'pmk2026';
	const isLimitRoute = url.pathname === '/server-limit' || url.pathname === '/limit';

	if (isServerLimitActive && !hasBypass && !isLimitRoute) {
		throw redirect(307, '/server-limit');
	}

	const sekolah = locals.sekolah;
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

	// Started early as Promises so they run in parallel with other queries below.
	const pegawaiPromise = user?.pegawaiId
		? db.query.tablePegawai.findFirst({
				columns: { id: true, nama: true },
				where: eq(tablePegawai.id, Number(user.pegawaiId))
			})
		: null;

	const hasMapelPromise =
		user?.type === 'user' &&
		!(user as { mataPelajaranId?: number | null }).mataPelajaranId &&
		user.id
			? db.query.tableAuthUserMataPelajaran.findMany({
					columns: { id: true },
					where: eq(tableAuthUserMataPelajaran.authUserId, user.id),
					limit: 1
				})
			: null;

	// Query daftarKelas: for wali_kelas, get ALL kelas they manage (not just active semester)
	// For user type (guru), get kelas from tableAuthUserKelas join table
	// For other users, get kelas from active semester only
	let daftarKelas: Array<{
		id: number;
		nama: string;
		fase: string | null;
		waliKelas: { id: number; nama: string } | null;
		jurusan?: { id: number; kode: string; nama: string } | null;
	}> = [];
	// Resolved wali kelas IDs for the active semester
	let resolvedWaliOwnKelasIds: number[] = [];
	let legacyUserKelasInSemester: number | null = null;
	let allUserAllowedKelasIds = new Set<number>();
	let activeModulAllowedKelasIds = new Set<number>();
	let isWaliModulRestricted = false;
	const teachingKelasIds = new Set<number>();

	const canAccessAdmin = isAdminUser(user);
	let canAccessWaliKelas = canAccessAdmin || user?.type === 'wali_kelas';
	let activeModul: 'admin' | 'wali_kelas' | 'guru' | 'pembina_eskul' = canAccessAdmin
		? 'admin'
		: user?.type === 'pembina_eskul'
			? 'pembina_eskul'
			: 'guru';

	if (sekolah?.id) {
		await ensureJurusanSchema();
		const userWithType = user as {
			type?: string;
			id?: number;
			pegawaiId?: number;
			kelasId?: number | null;
			mataPelajaranId?: number | null;
		} | null;
		const isPembinaEskul = userWithType?.type === 'pembina_eskul';
		const isTeacherOrWali = userWithType?.type === 'wali_kelas' || userWithType?.type === 'user';

		if (isPembinaEskul) {
			activeModul = 'pembina_eskul';
			canAccessWaliKelas = false;
			daftarKelas = [];
		} else if (userWithType?.id) {
			const ownKelasPromise = userWithType.pegawaiId
				? db.query.tableKelas.findMany({
						columns: { id: true },
						where: academicContext?.activeSemesterId
							? and(
									eq(tableKelas.sekolahId, sekolah.id),
									eq(tableKelas.waliKelasId, userWithType.pegawaiId),
									eq(tableKelas.semesterId, academicContext.activeSemesterId)
								)
							: and(
									eq(tableKelas.sekolahId, sekolah.id),
									eq(tableKelas.waliKelasId, userWithType.pegawaiId)
								)
					})
				: Promise.resolve([]);

			const diampuKelasPromise = kelasDiampuSet(
				userWithType,
				sekolah.id,
				academicContext?.activeSemesterId ?? null
			);

			const allowedKelasPromise = isTeacherOrWali
				? db
						.select({ kelasId: tableAuthUserKelas.kelasId })
						.from(tableAuthUserKelas)
						.innerJoin(tableKelas, eq(tableKelas.id, tableAuthUserKelas.kelasId))
						.where(
							academicContext?.activeSemesterId
								? and(
										eq(tableAuthUserKelas.authUserId, userWithType.id),
										eq(tableKelas.sekolahId, sekolah.id),
										eq(tableKelas.semesterId, academicContext.activeSemesterId)
									)
								: and(
										eq(tableAuthUserKelas.authUserId, userWithType.id),
										eq(tableKelas.sekolahId, sekolah.id)
									)
						)
				: Promise.resolve([]);

			const legacyKelasPromise = userWithType.kelasId
				? db.query.tableKelas.findFirst({
						columns: { id: true },
						where: academicContext?.activeSemesterId
							? and(
									eq(tableKelas.id, Number(userWithType.kelasId)),
									eq(tableKelas.sekolahId, sekolah.id),
									eq(tableKelas.semesterId, academicContext.activeSemesterId)
								)
							: and(
									eq(tableKelas.id, Number(userWithType.kelasId)),
									eq(tableKelas.sekolahId, sekolah.id)
								)
					})
				: Promise.resolve(null);

			const [ownKelasRows, diampuKelasIds, allowedKelasRecords, legacyKelasRow] = await Promise.all(
				[ownKelasPromise, diampuKelasPromise, allowedKelasPromise, legacyKelasPromise]
			);

			legacyUserKelasInSemester = legacyKelasRow?.id ?? null;

			const ownKelasIds = new Set(ownKelasRows.map((r) => r.id));
			resolvedWaliOwnKelasIds = [...ownKelasIds];

			if (resolvedWaliOwnKelasIds.length > 0) {
				canAccessWaliKelas = true;
			}

			const waliModulKelasIds = new Set<number>(ownKelasIds);
			if (
				waliModulKelasIds.size === 0 &&
				userWithType.type === 'wali_kelas' &&
				legacyUserKelasInSemester != null
			) {
				waliModulKelasIds.add(legacyUserKelasInSemester);
			}

			for (const id of diampuKelasIds) {
				teachingKelasIds.add(id);
			}

			allUserAllowedKelasIds = new Set([
				...waliModulKelasIds,
				...allowedKelasRecords.map((r) => r.kelasId),
				...teachingKelasIds
			]);

			const activeModulCookie = cookies.get(cookieNames.ACTIVE_MODUL);
			if (activeModulCookie === 'admin' && canAccessAdmin) {
				activeModul = 'admin';
			} else if (activeModulCookie === 'wali_kelas' && canAccessWaliKelas) {
				activeModul = 'wali_kelas';
			} else if (activeModulCookie === 'guru') {
				activeModul = 'guru';
			} else {
				activeModul = canAccessAdmin ? 'admin' : canAccessWaliKelas ? 'wali_kelas' : 'guru';
			}

			isWaliModulRestricted = !canAccessAdmin && isTeacherOrWali && activeModul === 'wali_kelas';
			activeModulAllowedKelasIds = isWaliModulRestricted
				? waliModulKelasIds
				: !canAccessAdmin && isTeacherOrWali && activeModul === 'guru' && teachingKelasIds.size > 0
					? teachingKelasIds
					: allUserAllowedKelasIds;

			// Scope classes to the active module:
			// - Modul Wali Kelas: homeroom classes only (or all active classes when admin previews without assignment)
			// - Modul Guru: taught classes (or allUserAllowed/active classes as fallback)
			const targetKelasSet =
				activeModul === 'wali_kelas' && waliModulKelasIds.size > 0
					? waliModulKelasIds
					: activeModul === 'guru' && teachingKelasIds.size > 0
						? teachingKelasIds
						: isTeacherOrWali
							? allUserAllowedKelasIds
							: new Set<number>();

			if (targetKelasSet.size > 0) {
				daftarKelas = await db.query.tableKelas.findMany({
					columns: { id: true, nama: true, fase: true },
					with: {
						waliKelas: { columns: { id: true, nama: true } },
						jurusan: { columns: { id: true, kode: true, nama: true } }
					},
					where: academicContext?.activeSemesterId
						? and(
								eq(tableKelas.sekolahId, sekolah.id),
								inArray(tableKelas.id, [...targetKelasSet]),
								eq(tableKelas.semesterId, academicContext.activeSemesterId)
							)
						: and(
								eq(tableKelas.sekolahId, sekolah.id),
								inArray(tableKelas.id, [...targetKelasSet])
							),
					orderBy: asc(tableKelas.nama)
				});
			} else {
				daftarKelas = await db.query.tableKelas.findMany({
					columns: { id: true, nama: true, fase: true },
					with: {
						waliKelas: { columns: { id: true, nama: true } },
						jurusan: { columns: { id: true, kode: true, nama: true } }
					},
					where: academicContext?.activeSemesterId
						? and(
								eq(tableKelas.sekolahId, sekolah.id),
								eq(tableKelas.semesterId, academicContext.activeSemesterId)
							)
						: eq(tableKelas.sekolahId, sekolah.id),
					orderBy: asc(tableKelas.nama)
				});
			}
		} else {
			daftarKelas = await db.query.tableKelas.findMany({
				columns: { id: true, nama: true, fase: true },
				with: {
					waliKelas: { columns: { id: true, nama: true } },
					jurusan: { columns: { id: true, kode: true, nama: true } }
				},
				where: academicContext?.activeSemesterId
					? and(
							eq(tableKelas.sekolahId, sekolah.id),
							eq(tableKelas.semesterId, academicContext.activeSemesterId)
						)
					: eq(tableKelas.sekolahId, sekolah.id),
				orderBy: asc(tableKelas.nama)
			});
		}
	}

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
			let kandidat: (typeof daftarKelas)[number] | null =
				daftarKelas.find((kelas) => kelas.id === overrideId) ?? null;
			// Modul guru/wali bisa memuat subset kelas; kelas ampu lain di luar
			// subset tetap valid — ambil langsung dari DB.
			if (!kandidat && sekolah?.id) {
				kandidat =
					(await db.query.tableKelas.findFirst({
						columns: { id: true, nama: true, fase: true },
						with: {
							waliKelas: { columns: { id: true, nama: true } },
							jurusan: { columns: { id: true, kode: true, nama: true } }
						},
						where: academicContext?.activeSemesterId
							? and(
									eq(tableKelas.id, overrideId),
									eq(tableKelas.sekolahId, sekolah.id),
									eq(tableKelas.semesterId, academicContext.activeSemesterId)
								)
							: and(eq(tableKelas.id, overrideId), eq(tableKelas.sekolahId, sekolah.id))
					})) ?? null;
			}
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
			} else if (user && sekolah?.id && (await canAccessKelas(user, sekolah.id, overrideId))) {
				kelasOverride = kandidat;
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
			if (user) {
				const userWithType = user as WaliKelasUser;
				if (userWithType.type === 'wali_kelas' && legacyUserKelasInSemester != null) {
					const isAllowed = await verifyWaliKelasAccess(
						userWithType,
						kelasIdNumber,
						resolvedWaliOwnKelasIds,
						sekolah!.id,
						allUserAllowedKelasIds,
						academicContext?.activeSemesterId ?? null,
						legacyUserKelasInSemester
					);
					if (!isAllowed) {
						throw redirect(303, `/forbidden?required=kelas_id&src=verify`);
					}
				}
			}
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

	// 3.5) A kepala_sekolah who also serves as wali kelas (PLT keeping teaching
	// hours) defaults to their assigned class on first login (no cookie yet).
	// Runs after the cookie step so a manually chosen kelas is always respected.
	if (!kelasAktif && user && sekolah?.id && !pilihSemuaKelas) {
		const userWithType = user as { type?: string; pegawaiId?: number };
		if (userWithType.type === 'kepala_sekolah' && userWithType.pegawaiId) {
			const waliKelasRecord = await db.query.tableKelas.findFirst({
				columns: { id: true, nama: true, fase: true },
				where: academicContext?.activeSemesterId
					? and(
							eq(tableKelas.sekolahId, sekolah.id),
							eq(tableKelas.waliKelasId, userWithType.pegawaiId),
							eq(tableKelas.semesterId, academicContext.activeSemesterId)
						)
					: and(
							eq(tableKelas.sekolahId, sekolah.id),
							eq(tableKelas.waliKelasId, userWithType.pegawaiId)
						)
			});
			if (waliKelasRecord) {
				kelasAktif = daftarKelas.find((kelas) => kelas.id === waliKelasRecord.id) ?? null;
				if (!kelasAktif) {
					kelasAktif = daftarKelas.find((kelas) => kelas.nama === waliKelasRecord.nama) ?? null;
				}
			}
		}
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
	let hasMataPelajaran = false;

	// Resolve all parallel promises at once
	const [pegawaiRecord, hasMapelRecords] = await Promise.all([pegawaiPromise, hasMapelPromise]);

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

	if (user?.type === 'user') {
		const u = user as { id?: number; mataPelajaranId?: number | null };
		hasMataPelajaran =
			!!u.mataPelajaranId || (hasMapelRecords ? hasMapelRecords.length > 0 : false);
	}

	// Kompatibilitas: aksi impor/ekspor lama masih membaca cookie ini. Cookie
	// TIDAK lagi dipakai untuk menentukan konteks halaman (itu hanya `?kelas_id`).
	const secureCookie = locals.requestIsSecure ?? url.protocol === 'https:';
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
	const pathname = url.pathname.replace(/\/+$/, '');
	const pakaiKelasKonten =
		sekolah?.id != null &&
		user != null &&
		KELAS_KONTEN_PREFIXES.some((p) => pathname === p || pathname.startsWith(p + '/'));
	if (pakaiKelasKonten && sekolah?.id) {
		if (isAdminUser(user) || isWaliModulRestricted) {
			kelasKontenPilihan =
				isWaliModulRestricted && activeModulAllowedKelasIds.size === 0
					? []
					: daftarKelas.map(({ id, nama, fase, jurusan }) => ({
							id,
							nama,
							fase,
							jurusan: jurusan ?? null
						}));
		} else if (user.type === 'user' || user.type === 'wali_kelas') {
			const ids = await kelasKontenSet(user, sekolah.id, academicContext?.activeSemesterId ?? null);
			if (ids.size > 0) {
				const pilihanFilter = academicContext?.activeSemesterId
					? and(
							inArray(tableKelas.id, [...ids]),
							eq(tableKelas.semesterId, academicContext.activeSemesterId)
						)
					: inArray(tableKelas.id, [...ids]);
				kelasKontenPilihan = await db.query.tableKelas.findMany({
					columns: { id: true, nama: true, fase: true },
					with: { jurusan: { columns: { id: true, kode: true, nama: true } } },
					where: pilihanFilter,
					orderBy: asc(tableKelas.nama)
				});
			}
		}
		const requested = Number(url.searchParams.get('kelas')) || null;
		const kelasAktifLite = kelasAktif
			? { id: kelasAktif.id, nama: kelasAktif.nama, fase: kelasAktif.fase }
			: null;
		if (isWaliModulRestricted) {
			const matched =
				requested != null ? kelasKontenPilihan.find((k) => k.id === requested) : undefined;
			kelasKonten = matched ?? kelasAktifLite;
		} else {
			kelasKonten = await resolveKelasKonten(
				user as NonNullable<App.Locals['user']>,
				sekolah.id,
				requested,
				kelasAktifLite,
				academicContext?.activeSemesterId ?? null
			);
		}
	}

	const activeSemesterNama = academicContext?.activeSemesterNama ?? null;

	// Pemilih kelas lokal untuk halaman ber-konteks kelas (tanpa cookie global).
	// Mengikuti cakupan modul aktif: di Modul Wali Kelas hanya menampilkan kelas
	// perwalian, di Modul Guru menampilkan kelas yang diampu, dan di Mode Admin
	// bebas memilih seluruh kelas semester aktif.
	let pilihanPicker = daftarKelas;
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

	const signatureReq = await resolveWaliSignatureRequirement({
		user,
		impersonator: locals.impersonator ?? null,
		sekolahId: sekolah?.id ?? null,
		activeSemesterId: academicContext?.activeSemesterId ?? null,
		ownKelasIds: resolvedWaliOwnKelasIds
	});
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

	let isPembinaKokurikuler = false;
	if (user?.id && sekolah?.id) {
		await ensureKokurikulerSchema();
		const [assignedKokurikuler] = await db
			.select({ id: tableKokurikuler.id })
			.from(tableKokurikuler)
			.innerJoin(tableKelas, eq(tableKokurikuler.kelasId, tableKelas.id))
			.where(
				academicContext?.activeSemesterId
					? and(
							eq(tableKokurikuler.pembinaUserId, user.id),
							eq(tableKelas.sekolahId, sekolah.id),
							eq(tableKelas.semesterId, academicContext.activeSemesterId)
						)
					: and(eq(tableKokurikuler.pembinaUserId, user.id), eq(tableKelas.sekolahId, sekolah.id))
			)
			.limit(1);
		isPembinaKokurikuler = Boolean(assignedKokurikuler);
	}

	return {
		sekolah,
		meta,
		daftarKelas,
		kelasAktif,
		kelasPicker,
		kelasKonten,
		kelasKontenPilihan,
		user: userForClient,
		impersonator: locals.impersonator ?? null,
		hasMataPelajaran,
		isPembinaKokurikuler,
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
		waliReminder,
		appVersion: getAppVersion(),
		isCloudD1: isD1Runtime() || isVercel()
	};
};
