import { urutanNama } from '$lib/server/urutan-nama';
import db from '$lib/server/db';
import { redirect, type RequestEvent } from '@sveltejs/kit';
import { resolveSekolahAcademicContext, type AcademicContext } from '$lib/server/db/academic';
import { canAccessKelas, isWaliOfKelas } from '$lib/server/kelas-akses';
import { cookieNames } from '$lib/utils';
import { tableMurid } from '$lib/server/db/schema';
import { and, eq, inArray } from 'drizzle-orm';
import { isAdminUser } from '../../routes/pengguna/permissions';

export interface KelasContext {
	sekolahId: number | null;
	kelasId: string | null;
	kelasIds: number[];
	academicContext: AcademicContext | null;
}

export async function buildKelasContext(
	locals: App.Locals,
	parentData: { daftarKelas?: Array<{ id: number }>; kelasAktif?: { id: number } | null },
	url: { searchParams: URLSearchParams }
): Promise<KelasContext> {
	const daftarKelas = (parentData.daftarKelas ?? []) as Array<{ id: number }>;
	const kelasAktif = (parentData.kelasAktif ?? null) as { id: number } | null;
	const sekolahId = locals.sekolah?.id ?? null;
	const academicContext = sekolahId ? await resolveSekolahAcademicContext(sekolahId) : null;
	const kelasParam =
		url.searchParams.get('kelas_id') ?? (kelasAktif ? String(kelasAktif.id) : null);
	const kelasId =
		kelasParam && daftarKelas.some((kelas) => kelas.id === Number(kelasParam))
			? String(kelasParam)
			: null;
	const kelasIds = daftarKelas.map((kelas) => kelas.id);
	return { sekolahId, kelasId, kelasIds, academicContext };
}

type MuridColumn = {
	id: true;
	nama: true;
	nis: true;
	nisn: true;
};

/**
 * Check if the current user has access to a specific student's class.
 * Used by cetak routes as a permission guard.
 */
export async function getKelasContextForUser(
	locals: App.Locals,
	_url: { searchParams: URLSearchParams },
	muridIdStr: string,
	opts?: { allowHistorical?: boolean }
): Promise<{ hasAccess: boolean }> {
	const sekolahId = locals.sekolah?.id;
	if (!sekolahId || !locals.user) return { hasAccess: false };

	const muridId = Number(muridIdStr);
	if (!Number.isInteger(muridId) || muridId <= 0) return { hasAccess: false };

	const student = await db.query.tableMurid.findFirst({
		columns: { id: true, kelasId: true, semesterId: true },
		where: and(eq(tableMurid.id, muridId), eq(tableMurid.sekolahId, sekolahId))
	});
	if (!student) return { hasAccess: false };

	if (!opts?.allowHistorical) {
		const academic = await resolveSekolahAcademicContext(sekolahId);
		const activeSemesterId = locals.activeSemesterId ?? academic.activeSemesterId;
		if (activeSemesterId && student.semesterId !== activeSemesterId) {
			return { hasAccess: false };
		}
	}

	const user = locals.user;
	if (isAdminUser(user)) return { hasAccess: true };

	const allowed = await canAccessKelas(user, sekolahId, student.kelasId, {
		semesterId: student.semesterId,
		allowAnySemester: opts?.allowHistorical
	});
	return { hasAccess: allowed };
}

export function muridAktifDiKelas() {
	return and(inArray(tableMurid.status, ['aktif', 'lulus']), eq(tableMurid.belumAdaKelas, false))!;
}

export async function fetchMuridList(
	sekolahId: number | null,
	kelasId: string | null,
	kelasIds: number[]
) {
	if (!sekolahId || !kelasIds.length)
		return [] as Array<{
			id: number;
			nama: string;
			nis: string | null;
			nisn: string | null;
		}>;
	const filter = and(
		eq(tableMurid.sekolahId, sekolahId),
		kelasId ? eq(tableMurid.kelasId, Number(kelasId)) : inArray(tableMurid.kelasId, kelasIds),
		muridAktifDiKelas()
	);
	return db.query.tableMurid.findMany({
		columns: {
			id: true,
			nama: true,
			nis: true,
			nisn: true
		} satisfies MuridColumn,
		where: filter,
		orderBy: urutanNama(tableMurid)
	}) as Promise<
		Array<{
			id: number;
			nama: string;
			nis: string | null;
			nisn: string | null;
		}>
	>;
}

// Use the same homeroom restriction for query strings and decrypted PDF parameters.
export async function assertKelasParamAccess(
	{ locals, cookies }: Pick<RequestEvent, 'locals' | 'cookies'>,
	params: URLSearchParams
) {
	const user = locals.user;
	const requested = params.get('kelas_id');
	if (requested === null || user?.type !== 'wali_kelas') return;
	const kelasId = Number(requested);
	if (
		!Number.isInteger(kelasId) ||
		!Number.isInteger(Number(user.kelasId)) ||
		kelasId === Number(user.kelasId) ||
		cookies.get(cookieNames.ACTIVE_MODUL) === 'guru' ||
		(Array.isArray(user.permissions) && user.permissions.includes('kelas_pindah'))
	)
		return;
	if (!(await isWaliOfKelas(user, kelasId))) {
		redirect(303, '/forbidden?required=kelas_id');
	}
}

/**
 * Enforce authenticated access and class/student ownership for direct PDF preview endpoints.
 */
export async function assertCanPreviewMuridPdf(
	locals: App.Locals,
	url: URL,
	opts?: { allowHistorical?: boolean }
): Promise<void> {
	if (!locals.user) {
		throw redirect(303, '/login');
	}
	const muridIdParam = url.searchParams.get('murid_id');
	if (muridIdParam) {
		const sekolahId = locals.sekolah?.id;
		const muridId = Number(muridIdParam);
		if (!sekolahId || !Number.isInteger(muridId) || muridId <= 0) {
			throw redirect(303, '/forbidden?required=kelas_id');
		}
		if (!opts?.allowHistorical) {
			const academic = await resolveSekolahAcademicContext(sekolahId);
			const activeSemesterId = locals.activeSemesterId ?? academic.activeSemesterId;
			if (activeSemesterId) {
				const student = await db.query.tableMurid.findFirst({
					columns: { id: true, semesterId: true, status: true },
					where: and(eq(tableMurid.id, muridId), eq(tableMurid.sekolahId, sekolahId))
				});
				const allowAlumni = Boolean(isAdminUser(locals.user) && student?.status === 'lulus');
				if (!student || (student.semesterId !== activeSemesterId && !allowAlumni)) {
					throw redirect(303, '/forbidden?required=kelas_id');
				}
			}
		}
		if (!isAdminUser(locals.user)) {
			const { hasAccess } = await getKelasContextForUser(locals, url, muridIdParam, opts);
			if (!hasAccess) {
				throw redirect(303, '/forbidden?required=kelas_id');
			}
		}
	}
}
