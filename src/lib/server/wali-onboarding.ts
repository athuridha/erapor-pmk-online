import db from '$lib/server/db';
import { resolveSekolahAcademicContext, type AcademicContext } from '$lib/server/db/academic';
import { tableKelas } from '$lib/server/db/schema';
import { hasPersonSignature } from '$lib/server/ttd';
import { and, eq } from 'drizzle-orm';
import { isAdminUser } from '../../routes/pengguna/permissions';

export type WaliReminderInfo = {
	eligible: boolean;
	userId: number;
	sekolahId: number;
	semesterId: number | null;
	semesterLabel: string | null;
	tanggalBagiRaport: string | null;
	tanggalBagiRaportFormatted: string | null;
	hariMenujuRapor: number | null;
	isDekatRaport: boolean;
	isSangatDekatRaport: boolean;
	todayKey: string;
	signatureMissing?: boolean;
};

/** Resolve today's calendar date in Asia/Jakarta (WIB) as YYYY-MM-DD. */
export function jakartaTodayYmd(now = new Date()): string {
	const parts = new Intl.DateTimeFormat('en-US', {
		timeZone: 'Asia/Jakarta',
		year: 'numeric',
		month: '2-digit',
		day: '2-digit'
	}).formatToParts(now);
	const y = parts.find((p) => p.type === 'year')?.value ?? '1970';
	const m = parts.find((p) => p.type === 'month')?.value ?? '01';
	const d = parts.find((p) => p.type === 'day')?.value ?? '01';
	return `${y}-${m}-${d}`;
}

function parseYmdUtcMs(ymd: string | null | undefined): number | null {
	if (!ymd) return null;
	const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(ymd.trim());
	if (!match) return null;
	return Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
}

function formatYmdIndonesian(ymd: string | null | undefined): string | null {
	const ms = parseYmdUtcMs(ymd);
	if (ms == null) return null;
	return new Intl.DateTimeFormat('id-ID', {
		timeZone: 'UTC',
		day: 'numeric',
		month: 'long',
		year: 'numeric'
	}).format(new Date(ms));
}

function diffDaysYmd(fromYmd: string, toYmd: string): number | null {
	const fromMs = parseYmdUtcMs(fromYmd);
	const toMs = parseYmdUtcMs(toYmd);
	if (fromMs == null || toMs == null) return null;
	return Math.round((toMs - fromMs) / 86_400_000);
}

/**
 * Check optional digital signature status for a homeroom teacher. Uploading a
 * signature is optional and never blocks app access.
 */
export async function resolveWaliSignatureRequirement(params: {
	user: App.Locals['user'] | null | undefined;
	impersonator?: App.Locals['impersonator'] | null;
	sekolahId?: number | null;
	activeSemesterId?: number | null;
	ownKelasIds?: number[];
}): Promise<{ required: boolean; optionalMissing: boolean; pegawaiId: number | null }> {
	const { user, impersonator, sekolahId, ownKelasIds } = params;
	if (!user || impersonator || user.mustChangePassword || isAdminUser(user)) {
		return { required: false, optionalMissing: false, pegawaiId: null };
	}

	if (!sekolahId) {
		return { required: false, optionalMissing: false, pegawaiId: null };
	}

	const pegawaiId = Number((user as { pegawaiId?: number | null }).pegawaiId ?? 0) || null;
	if (!pegawaiId) {
		return { required: false, optionalMissing: false, pegawaiId: null };
	}

	let isWaliKelas = user.type === 'wali_kelas';
	if (!isWaliKelas) {
		if (ownKelasIds) {
			isWaliKelas = ownKelasIds.length > 0;
		} else if (user.type === 'user') {
			const semesterId =
				params.activeSemesterId !== undefined
					? params.activeSemesterId
					: (await resolveSekolahAcademicContext(sekolahId)).activeSemesterId;
			const kelas = await db.query.tableKelas.findFirst({
				columns: { id: true },
				where: semesterId
					? and(
							eq(tableKelas.sekolahId, sekolahId),
							eq(tableKelas.waliKelasId, pegawaiId),
							eq(tableKelas.semesterId, semesterId)
						)
					: and(eq(tableKelas.sekolahId, sekolahId), eq(tableKelas.waliKelasId, pegawaiId))
			});
			isWaliKelas = Boolean(kelas);
		}
	}

	if (!isWaliKelas) {
		return { required: false, optionalMissing: false, pegawaiId: null };
	}

	const hasSig = await hasPersonSignature(pegawaiId);
	return { required: false, optionalMissing: !hasSig, pegawaiId };
}

/**
 * Build plain-text reminder metadata for homeroom teachers using existing
 * academic context (no extra database queries).
 */
export function buildWaliReminderSummary(params: {
	user: App.Locals['user'] | null | undefined;
	impersonator?: App.Locals['impersonator'] | null;
	sekolahId?: number | null;
	academicContext: AcademicContext | null;
	activeSemesterNama: string | null;
	ownKelasIds: number[];
	signatureMissing?: boolean;
}): WaliReminderInfo | null {
	const {
		user,
		impersonator,
		sekolahId,
		academicContext,
		activeSemesterNama,
		ownKelasIds,
		signatureMissing
	} = params;
	if (!user?.id || !sekolahId || impersonator || isAdminUser(user)) {
		return null;
	}

	const isWaliAccount = user.type === 'wali_kelas' || ownKelasIds.length > 0;
	if (!isWaliAccount) {
		return null;
	}

	const todayKey = jakartaTodayYmd();
	const semTipe = academicContext?.activeSemesterTipe ?? null;
	const rawTanggal =
		semTipe === 'ganjil'
			? (academicContext?.tanggalBagiRaport?.ganjil ?? null)
			: semTipe === 'genap'
				? (academicContext?.tanggalBagiRaport?.genap ?? null)
				: null;

	const tanggalBagiRaport = rawTanggal?.trim() ? rawTanggal.trim() : null;
	const tanggalBagiRaportFormatted = formatYmdIndonesian(tanggalBagiRaport);
	const hariMenujuRapor = tanggalBagiRaport ? diffDaysYmd(todayKey, tanggalBagiRaport) : null;

	return {
		eligible: true,
		userId: user.id,
		sekolahId,
		semesterId: academicContext?.activeSemesterId ?? null,
		semesterLabel: activeSemesterNama,
		tanggalBagiRaport,
		tanggalBagiRaportFormatted,
		hariMenujuRapor,
		isDekatRaport: hariMenujuRapor !== null && hariMenujuRapor <= 14,
		isSangatDekatRaport: hariMenujuRapor !== null && hariMenujuRapor <= 7,
		todayKey,
		signatureMissing: Boolean(signatureMissing)
	};
}
