import db from '$lib/server/db';
import { resolveSekolahAcademicContext } from '$lib/server/db/academic';
import { canAccessKelas } from '$lib/server/kelas-akses';
import { tableKelas, tableTasks } from '$lib/server/db/schema';
import { and, desc, eq, inArray, isNull, or } from 'drizzle-orm';
import { json, type RequestHandler } from '@sveltejs/kit';
import { isAdminUser } from '../../pengguna/permissions';

const TASK_STATUSES = ['active', 'completed'] as const;
const MAX_TASK_TITLE_LENGTH = 160;

type TaskStatus = (typeof TASK_STATUSES)[number];

type TaskPayload = {
	id?: number;
	title?: string;
	status?: TaskStatus;
	scope?: 'completed' | 'all';
	kelasId?: number;
};

const parseBody = async (request: Request): Promise<TaskPayload> => {
	try {
		const body = (await request.json()) as TaskPayload;
		return body ?? {};
	} catch {
		return {};
	}
};

type ActiveSekolah = Pick<Sekolah, 'id'> | undefined | null;

const ensureSekolah = (sekolah: ActiveSekolah) => {
	if (!sekolah?.id) {
		return json({ message: 'Sekolah aktif tidak ditemukan.' }, { status: 400 });
	}
	return null;
};

const mapErrorMessage = (error: unknown, fallback: string) => {
	if (error instanceof Error && error.message) return error.message;
	return fallback;
};

const serializeTasks = (tasks: TaskItem[]) =>
	tasks.map((task) => ({
		...task,
		status: task.status as TaskStatus
	}));

const parsePositiveInteger = (value: unknown) => {
	const parsed = Number(value ?? 0);
	return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
};

async function getActiveSemesterKelasIds(sekolahId: number): Promise<number[]> {
	const academic = await resolveSekolahAcademicContext(sekolahId);
	const rows = await db
		.select({ id: tableKelas.id })
		.from(tableKelas)
		.where(
			academic.activeSemesterId
				? and(
						eq(tableKelas.sekolahId, sekolahId),
						eq(tableKelas.semesterId, academic.activeSemesterId)
					)
				: eq(tableKelas.sekolahId, sekolahId)
		);
	return rows.map((r) => r.id);
}

async function verifyActiveKelasAccess(
	locals: App.Locals,
	sekolahId: number,
	kelasId: number
): Promise<Response | null> {
	const academic = await resolveSekolahAcademicContext(sekolahId);
	const kelas = await db.query.tableKelas.findFirst({
		columns: { id: true },
		where: academic.activeSemesterId
			? and(
					eq(tableKelas.id, kelasId),
					eq(tableKelas.sekolahId, sekolahId),
					eq(tableKelas.semesterId, academic.activeSemesterId)
				)
			: and(eq(tableKelas.id, kelasId), eq(tableKelas.sekolahId, sekolahId))
	});
	if (!kelas) {
		return json({ message: 'Kelas tidak ditemukan pada semester aktif.' }, { status: 404 });
	}
	if (!isAdminUser(locals.user) && !(await canAccessKelas(locals.user, sekolahId, kelasId))) {
		return json({ message: 'Anda tidak memiliki akses ke kelas ini.' }, { status: 403 });
	}
	return null;
}

export const GET: RequestHandler = async ({ locals, url }) => {
	const sekolahError = ensureSekolah(locals.sekolah);
	if (sekolahError) return sekolahError;
	const sekolahId = locals.sekolah!.id;

	const kelasId = parsePositiveInteger(url.searchParams.get('kelasId'));
	if (!kelasId && !isAdminUser(locals.user)) {
		return json({ message: 'Kelas tidak valid.' }, { status: 400 });
	}

	if (kelasId) {
		const kelasErr = await verifyActiveKelasAccess(locals, sekolahId, kelasId);
		if (kelasErr) return kelasErr;
	}

	const activeKelasIds = kelasId ? [] : await getActiveSemesterKelasIds(sekolahId);
	const tasks = await db.query.tableTasks.findMany({
		where: kelasId
			? and(eq(tableTasks.sekolahId, sekolahId), eq(tableTasks.kelasId, kelasId))
			: and(
					eq(tableTasks.sekolahId, sekolahId),
					activeKelasIds.length
						? or(isNull(tableTasks.kelasId), inArray(tableTasks.kelasId, activeKelasIds))
						: isNull(tableTasks.kelasId)
				),
		orderBy: [desc(tableTasks.createdAt), desc(tableTasks.id)]
	});

	return json({ data: serializeTasks(tasks) });
};

export const POST: RequestHandler = async ({ locals, request }) => {
	const sekolahError = ensureSekolah(locals.sekolah);
	if (sekolahError) return sekolahError;
	const sekolahId = locals.sekolah!.id;

	const { title, kelasId } = await parseBody(request);
	const normalizedTitle = typeof title === 'string' ? title.trim() : '';
	const normalizedKelasId = parsePositiveInteger(kelasId);

	if (!normalizedTitle) {
		return json({ message: 'Judul tugas wajib diisi.' }, { status: 400 });
	}
	if (Array.from(normalizedTitle).length > MAX_TASK_TITLE_LENGTH) {
		return json(
			{ message: `Judul tugas maksimal ${MAX_TASK_TITLE_LENGTH} karakter.` },
			{ status: 400 }
		);
	}

	if (!normalizedKelasId && !isAdminUser(locals.user)) {
		return json({ message: 'Kelas tidak valid.' }, { status: 400 });
	}

	if (normalizedKelasId) {
		const kelasErr = await verifyActiveKelasAccess(locals, sekolahId, normalizedKelasId);
		if (kelasErr) return kelasErr;
	}

	const now = new Date().toISOString();

	const [task] = await db
		.insert(tableTasks)
		.values({
			sekolahId,
			kelasId: normalizedKelasId,
			title: normalizedTitle,
			status: 'active',
			updatedAt: now
		})
		.returning();

	return json({ data: serializeTasks([task])[0] }, { status: 201 });
};

export const PATCH: RequestHandler = async ({ locals, request }) => {
	const sekolahError = ensureSekolah(locals.sekolah);
	if (sekolahError) return sekolahError;
	const sekolahId = locals.sekolah!.id;

	const { id, status, kelasId } = await parseBody(request);
	const normalizedId = Number(id || 0);
	const normalizedStatus = TASK_STATUSES.find((item) => item === status) ?? null;
	const normalizedKelasId = parsePositiveInteger(kelasId);

	if (!normalizedId || !normalizedStatus || (!normalizedKelasId && !isAdminUser(locals.user))) {
		return json({ message: 'Data tugas tidak valid.' }, { status: 400 });
	}

	if (normalizedKelasId) {
		const kelasErr = await verifyActiveKelasAccess(locals, sekolahId, normalizedKelasId);
		if (kelasErr) return kelasErr;
	}

	const activeKelasIds = normalizedKelasId ? [] : await getActiveSemesterKelasIds(sekolahId);
	const scopeCond = normalizedKelasId
		? eq(tableTasks.kelasId, normalizedKelasId)
		: activeKelasIds.length
			? or(isNull(tableTasks.kelasId), inArray(tableTasks.kelasId, activeKelasIds))
			: isNull(tableTasks.kelasId);

	const now = new Date().toISOString();

	const [task] = await db
		.update(tableTasks)
		.set({ status: normalizedStatus, updatedAt: now })
		.where(and(eq(tableTasks.id, normalizedId), eq(tableTasks.sekolahId, sekolahId), scopeCond))
		.returning();

	if (!task) {
		return json({ message: 'Tugas tidak ditemukan.' }, { status: 404 });
	}

	return json({ data: serializeTasks([task])[0] });
};

export const DELETE: RequestHandler = async ({ locals, request }) => {
	const sekolahError = ensureSekolah(locals.sekolah);
	if (sekolahError) return sekolahError;
	const sekolahId = locals.sekolah!.id;

	const { id, scope, kelasId } = await parseBody(request);
	const normalizedId = Number(id || 0);
	const normalizedKelasId = parsePositiveInteger(kelasId);

	if (!normalizedKelasId && !isAdminUser(locals.user)) {
		return json({ message: 'Kelas tidak valid.' }, { status: 400 });
	}

	if (normalizedKelasId) {
		const kelasErr = await verifyActiveKelasAccess(locals, sekolahId, normalizedKelasId);
		if (kelasErr) return kelasErr;
	}

	const activeKelasIds = normalizedKelasId ? [] : await getActiveSemesterKelasIds(sekolahId);
	const kelasConditions = normalizedKelasId
		? [eq(tableTasks.kelasId, normalizedKelasId)]
		: [
				activeKelasIds.length
					? or(isNull(tableTasks.kelasId), inArray(tableTasks.kelasId, activeKelasIds))
					: isNull(tableTasks.kelasId)
			];
	let deleted: number;

	try {
		if (scope === 'all') {
			const result = await db
				.delete(tableTasks)
				.where(and(eq(tableTasks.sekolahId, sekolahId), ...kelasConditions));
			deleted = result.rowsAffected ?? 0;
		} else if (scope === 'completed') {
			const result = await db
				.delete(tableTasks)
				.where(
					and(
						eq(tableTasks.sekolahId, sekolahId),
						...kelasConditions,
						eq(tableTasks.status, 'completed')
					)
				);
			deleted = result.rowsAffected ?? 0;
		} else if (normalizedId) {
			const result = await db
				.delete(tableTasks)
				.where(
					and(
						eq(tableTasks.id, normalizedId),
						eq(tableTasks.sekolahId, sekolahId),
						...kelasConditions
					)
				);
			deleted = result.rowsAffected ?? 0;
		} else {
			return json({ message: 'Permintaan hapus tidak valid.' }, { status: 400 });
		}
	} catch (error) {
		return json({ message: mapErrorMessage(error, 'Gagal menghapus tugas.') }, { status: 500 });
	}

	return json({ data: { deleted } });
};
