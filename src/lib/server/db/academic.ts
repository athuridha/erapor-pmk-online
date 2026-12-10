import { AsyncLocalStorage } from 'node:async_hooks';
import db from '$lib/server/db';
import { CACHE_TAGS, invalidateCache } from '$lib/server/cache';
import { tableSemester, tableTahunAjaran } from '$lib/server/db/schema';
import { desc, eq, inArray } from 'drizzle-orm';

export type AcademicContext = {
	tahunAjaranList: (typeof tableTahunAjaran.$inferSelect & {
		semester: (typeof tableSemester.$inferSelect)[];
	})[];
	activeTahunAjaranId: number | null;
	activeSemesterId: number | null;
	activeSemesterTipe: 'ganjil' | 'genap' | null;
	activeTahunAjaranNama: string | null;
	activeSemesterNama: string | null;
	defaultTahunAjaranId: number | null;
	defaultSemesterId: number | null;
	tanggalBagiRaport: {
		ganjilId?: number;
		ganjil?: string | null;
		genapId?: number;
		genap?: string | null;
	};
	tanggalMasuk: {
		ganjilId?: number;
		ganjil?: string | null;
		genapId?: number;
		genap?: string | null;
	};
};

export type AcademicRequestContext = {
	sekolahId: number;
	semesterId: number | null;
	tahunAjaranId: number | null;
};

const academicRequestStorage = new AsyncLocalStorage<AcademicRequestContext>();

export function runWithAcademicRequestContext<T>(ctx: AcademicRequestContext, fn: () => T): T {
	return academicRequestStorage.run(ctx, fn);
}

export function getAcademicRequestContext(): AcademicRequestContext | null {
	return academicRequestStorage.getStore() ?? null;
}

function getRequestPreferredSemesterId(sekolahId: number): number | null | undefined {
	const store = academicRequestStorage.getStore();
	if (!store || store.sekolahId !== sekolahId) return undefined;
	return store.semesterId;
}

type CachedSchoolAcademicMeta = {
	tahunAjaranList: AcademicContext['tahunAjaranList'];
	defaultTahunAjaranId: number | null;
	defaultSemesterId: number | null;
};

// In-process TTL cache for school-wide academic metadata (never stores user cookie choice).
const CACHE_TTL_MS = 10_000;
const academicCache = new Map<number, { data: CachedSchoolAcademicMeta; expiresAt: number }>();
const cacheInvalidateListeners: Array<(sekolahId?: number) => void> = [];

export function onAcademicCacheInvalidate(listener: (sekolahId?: number) => void) {
	cacheInvalidateListeners.push(listener);
}

export function invalidateAcademicCache(sekolahId?: number) {
	if (sekolahId != null) {
		academicCache.delete(sekolahId);
	} else {
		academicCache.clear();
	}
	for (const listener of cacheInvalidateListeners) {
		listener(sekolahId);
	}
	invalidateCache(CACHE_TAGS.akademik);
	invalidateCache(CACHE_TAGS.kelas);
	invalidateCache(CACHE_TAGS.mapel);
	invalidateCache(CACHE_TAGS.ringkasan);
}

function cloneTahunAjaranList(
	list: AcademicContext['tahunAjaranList']
): AcademicContext['tahunAjaranList'] {
	return list.map((ta) => ({
		...ta,
		semester: ta.semester.map((sem) => ({ ...sem }))
	}));
}

async function loadSchoolAcademicMeta(sekolahId: number): Promise<CachedSchoolAcademicMeta> {
	const now = Date.now();
	const cached = academicCache.get(sekolahId);
	if (cached && cached.expiresAt > now) {
		return {
			tahunAjaranList: cloneTahunAjaranList(cached.data.tahunAjaranList),
			defaultTahunAjaranId: cached.data.defaultTahunAjaranId,
			defaultSemesterId: cached.data.defaultSemesterId
		};
	}

	const rawList = await db.query.tableTahunAjaran.findMany({
		where: eq(tableTahunAjaran.sekolahId, sekolahId),
		orderBy: [desc(tableTahunAjaran.nama), desc(tableTahunAjaran.id)],
		with: {
			semester: true
		}
	});

	const tahunAjaranList = rawList.map((ta) => ({
		...ta,
		semester: [...ta.semester].sort((a, b) => {
			if (a.tipe === b.tipe) return a.id - b.id;
			return a.tipe === 'ganjil' ? -1 : 1;
		})
	}));

	const defaultTahunAjaran =
		tahunAjaranList.find((item) => item.isAktif) ?? tahunAjaranList.at(0) ?? null;
	const defaultSemester = defaultTahunAjaran
		? (defaultTahunAjaran.semester.find((item) => item.isAktif) ??
			defaultTahunAjaran.semester.at(0) ??
			null)
		: null;

	const meta: CachedSchoolAcademicMeta = {
		tahunAjaranList,
		defaultTahunAjaranId: defaultTahunAjaran?.id ?? null,
		defaultSemesterId: defaultSemester?.id ?? null
	};

	academicCache.set(sekolahId, { data: meta, expiresAt: now + CACHE_TTL_MS });
	return {
		tahunAjaranList: cloneTahunAjaranList(meta.tahunAjaranList),
		defaultTahunAjaranId: meta.defaultTahunAjaranId,
		defaultSemesterId: meta.defaultSemesterId
	};
}

export async function resolveSekolahAcademicContext(
	sekolahId: number,
	preferredSemesterId?: number | null
): Promise<AcademicContext> {
	const meta = await loadSchoolAcademicMeta(sekolahId);
	const { tahunAjaranList, defaultTahunAjaranId, defaultSemesterId } = meta;

	const effectivePreferred =
		preferredSemesterId !== undefined
			? preferredSemesterId
			: getRequestPreferredSemesterId(sekolahId);

	let activeTahunAjaran: AcademicContext['tahunAjaranList'][number] | null = null;
	let activeSemester: AcademicContext['tahunAjaranList'][number]['semester'][number] | null = null;

	if (
		effectivePreferred != null &&
		Number.isInteger(effectivePreferred) &&
		effectivePreferred > 0
	) {
		for (const ta of tahunAjaranList) {
			const matched = ta.semester.find((item) => item.id === effectivePreferred);
			if (matched) {
				activeTahunAjaran = ta;
				activeSemester = matched;
				break;
			}
		}
	}

	if (!activeTahunAjaran || !activeSemester) {
		activeTahunAjaran =
			(defaultTahunAjaranId != null
				? tahunAjaranList.find((item) => item.id === defaultTahunAjaranId)
				: undefined) ??
			tahunAjaranList.find((item) => item.isAktif) ??
			tahunAjaranList.at(0) ??
			null;
		if (activeTahunAjaran) {
			activeSemester =
				(defaultSemesterId != null
					? activeTahunAjaran.semester.find((item) => item.id === defaultSemesterId)
					: undefined) ??
				activeTahunAjaran.semester.find((item) => item.isAktif) ??
				activeTahunAjaran.semester.at(0) ??
				null;
		}
	}

	const activeTahunAjaranId = activeTahunAjaran?.id ?? null;
	const activeSemesterId = activeSemester?.id ?? null;
	const activeSemesterTipe: AcademicContext['activeSemesterTipe'] = activeSemester?.tipe ?? null;
	const activeTahunAjaranNama = activeTahunAjaran?.nama ?? null;
	const activeSemesterNama =
		activeTahunAjaran && activeSemester
			? `${activeTahunAjaran.nama} · ${activeSemester.nama}`
			: (activeSemester?.nama ?? null);

	let tanggalBagiRaport: AcademicContext['tanggalBagiRaport'] = {};
	let tanggalMasuk: AcademicContext['tanggalMasuk'] = {};

	if (activeTahunAjaran) {
		const ganjil = activeTahunAjaran.semester.find((item) => item.tipe === 'ganjil');
		const genap = activeTahunAjaran.semester.find((item) => item.tipe === 'genap');
		tanggalBagiRaport = {
			ganjilId: ganjil?.id,
			ganjil: ganjil?.tanggalBagiRaport ?? null,
			genapId: genap?.id,
			genap: genap?.tanggalBagiRaport ?? null
		};
		tanggalMasuk = {
			ganjilId: ganjil?.id,
			ganjil: ganjil?.tanggalMasuk ?? null,
			genapId: genap?.id,
			genap: genap?.tanggalMasuk ?? null
		};
	}

	return {
		tahunAjaranList,
		activeTahunAjaranId,
		activeSemesterId,
		activeSemesterTipe,
		activeTahunAjaranNama,
		activeSemesterNama,
		defaultTahunAjaranId,
		defaultSemesterId,
		tanggalBagiRaport,
		tanggalMasuk
	};
}

/**
 * Activate a school's default active semester atomically across ALL academic
 * years belonging to `sekolahId`, clearing `isAktif` on all other years/semesters.
 */
export async function activateSchoolSemester(sekolahId: number, semesterId: number) {
	const semester = await db.query.tableSemester.findFirst({
		where: eq(tableSemester.id, semesterId),
		with: { tahunAjaran: true }
	});
	if (!semester || semester.tahunAjaran.sekolahId !== sekolahId) {
		return null;
	}

	const allYears = await db
		.select({ id: tableTahunAjaran.id })
		.from(tableTahunAjaran)
		.where(eq(tableTahunAjaran.sekolahId, sekolahId));
	const allYearIds = allYears.map((row) => row.id);
	const nowIso = new Date().toISOString();

	await db.transaction(async (tx) => {
		await tx
			.update(tableTahunAjaran)
			.set({ isAktif: false, updatedAt: nowIso })
			.where(eq(tableTahunAjaran.sekolahId, sekolahId));
		await tx
			.update(tableTahunAjaran)
			.set({ isAktif: true, updatedAt: nowIso })
			.where(eq(tableTahunAjaran.id, semester.tahunAjaranId));
		if (allYearIds.length > 0) {
			await tx
				.update(tableSemester)
				.set({ isAktif: false, updatedAt: nowIso })
				.where(inArray(tableSemester.tahunAjaranId, allYearIds));
		}
		await tx
			.update(tableSemester)
			.set({ isAktif: true, updatedAt: nowIso })
			.where(eq(tableSemester.id, semester.id));
	});

	invalidateAcademicCache(sekolahId);
	return {
		semester,
		tahunAjaran: semester.tahunAjaran
	};
}

/**
 * Activate a school's active academic year and ensure a single active semester
 * across the entire school (preserving an already active semester inside that
 * year, else choosing ganjil or the first available semester).
 */
export async function activateSchoolTahunAjaran(sekolahId: number, tahunAjaranId: number) {
	const tahunAjaran = await db.query.tableTahunAjaran.findFirst({
		where: eq(tableTahunAjaran.id, tahunAjaranId),
		with: { semester: true }
	});
	if (!tahunAjaran || tahunAjaran.sekolahId !== sekolahId) {
		return null;
	}

	const targetSemester =
		tahunAjaran.semester.find((s) => s.isAktif) ??
		tahunAjaran.semester.find((s) => s.tipe === 'ganjil') ??
		tahunAjaran.semester.at(0) ??
		null;

	if (targetSemester) {
		return await activateSchoolSemester(sekolahId, targetSemester.id);
	}

	const allYears = await db
		.select({ id: tableTahunAjaran.id })
		.from(tableTahunAjaran)
		.where(eq(tableTahunAjaran.sekolahId, sekolahId));
	const allYearIds = allYears.map((row) => row.id);
	const nowIso = new Date().toISOString();

	await db.transaction(async (tx) => {
		await tx
			.update(tableTahunAjaran)
			.set({ isAktif: false, updatedAt: nowIso })
			.where(eq(tableTahunAjaran.sekolahId, sekolahId));
		await tx
			.update(tableTahunAjaran)
			.set({ isAktif: true, updatedAt: nowIso })
			.where(eq(tableTahunAjaran.id, tahunAjaran.id));
		if (allYearIds.length > 0) {
			await tx
				.update(tableSemester)
				.set({ isAktif: false, updatedAt: nowIso })
				.where(inArray(tableSemester.tahunAjaranId, allYearIds));
		}
	});

	invalidateAcademicCache(sekolahId);
	return {
		semester: null,
		tahunAjaran
	};
}

/**
 * Deactivate a single semester belonging to `sekolahId` without touching other years.
 */
export async function deactivateSchoolSemester(sekolahId: number, semesterId: number) {
	const semester = await db.query.tableSemester.findFirst({
		where: eq(tableSemester.id, semesterId),
		with: { tahunAjaran: true }
	});
	if (!semester || semester.tahunAjaran.sekolahId !== sekolahId) {
		return null;
	}

	const nowIso = new Date().toISOString();
	await db
		.update(tableSemester)
		.set({ isAktif: false, updatedAt: nowIso })
		.where(eq(tableSemester.id, semester.id));

	invalidateAcademicCache(sekolahId);
	return {
		semester,
		tahunAjaran: semester.tahunAjaran
	};
}

/**
 * Deactivate an academic year and its semesters for `sekolahId`.
 */
export async function deactivateSchoolTahunAjaran(sekolahId: number, tahunAjaranId: number) {
	const tahunAjaran = await db.query.tableTahunAjaran.findFirst({
		where: eq(tableTahunAjaran.id, tahunAjaranId),
		with: { semester: true }
	});
	if (!tahunAjaran || tahunAjaran.sekolahId !== sekolahId) {
		return null;
	}

	const nowIso = new Date().toISOString();
	await db.transaction(async (tx) => {
		await tx
			.update(tableTahunAjaran)
			.set({ isAktif: false, updatedAt: nowIso })
			.where(eq(tableTahunAjaran.id, tahunAjaran.id));
		await tx
			.update(tableSemester)
			.set({ isAktif: false, updatedAt: nowIso })
			.where(eq(tableSemester.tahunAjaranId, tahunAjaran.id));
	});

	invalidateAcademicCache(sekolahId);
	return {
		tahunAjaran,
		semesterIds: tahunAjaran.semester.map((s) => s.id)
	};
}
