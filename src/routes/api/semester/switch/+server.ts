import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import db from '$lib/server/db';
import { tableSemester } from '$lib/server/db/schema';
import { cookieNames } from '$lib/utils';
import { isAdminUser } from '../../../pengguna/permissions';
import { ensureSemesterRosterSynced } from '$lib/server/semester-roster';
import { eq } from 'drizzle-orm';

export const POST: RequestHandler = async ({ request, locals, cookies }) => {
	if (!locals.user) {
		return json(
			{ success: false, message: 'Sesi berakhir. Silakan masuk kembali.' },
			{ status: 401 }
		);
	}

	const sekolahId = locals.sekolah?.id;
	if (!sekolahId) {
		return json({ success: false, message: 'Sekolah aktif belum dipilih.' }, { status: 401 });
	}

	let body: { semesterId?: unknown };
	try {
		body = await request.json();
	} catch {
		return json({ success: false, message: 'Permintaan tidak valid.' }, { status: 400 });
	}

	const semesterId = Number(body.semesterId);
	if (!Number.isInteger(semesterId) || semesterId <= 0) {
		return json({ success: false, message: 'Semester tidak valid.' }, { status: 400 });
	}

	const semester = await db.query.tableSemester.findFirst({
		where: eq(tableSemester.id, semesterId),
		with: { tahunAjaran: true }
	});

	if (!semester) {
		return json({ success: false, message: 'Semester tidak ditemukan.' }, { status: 404 });
	}

	if (semester.tahunAjaran.sekolahId !== sekolahId) {
		return json(
			{ success: false, message: 'Semester bukan milik sekolah yang sedang aktif.' },
			{ status: 403 }
		);
	}

	await ensureSemesterRosterSynced(sekolahId, semester.id);

	const secure = locals.requestIsSecure ?? false;
	cookies.set(cookieNames.ACTIVE_SEMESTER_ID, String(semester.id), {
		path: '/',
		maxAge: 31536000,
		sameSite: 'lax',
		httpOnly: false,
		secure
	});

	const currentKelasCookie = cookies.get(cookieNames.ACTIVE_KELAS_ID);
	if (!(currentKelasCookie === 'semua' && isAdminUser(locals.user))) {
		cookies.delete(cookieNames.ACTIVE_KELAS_ID, { path: '/', secure });
	}

	return json({
		success: true,
		semesterId: semester.id,
		tahunAjaranId: semester.tahunAjaranId,
		label: `${semester.tahunAjaran.nama} · ${semester.nama}`
	});
};
