import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { activateSchoolSemester } from '$lib/server/db/academic';
import { ensureSemesterRosterSynced } from '$lib/server/semester-roster';
import { cookieNames } from '$lib/utils';
import { isAdminUser } from '../../../pengguna/permissions';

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

	const permissions = (locals.user as { permissions?: string[] }).permissions ?? [];
	const canManage = isAdminUser(locals.user) || permissions.includes('informasi_umum_akademik');
	if (!canManage) {
		return json(
			{
				success: false,
				message: 'Hanya admin atau kepala sekolah yang dapat mengatur semester aktif sekolah.'
			},
			{ status: 403 }
		);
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

	const activated = await activateSchoolSemester(sekolahId, semesterId);
	if (!activated) {
		return json(
			{ success: false, message: 'Semester tidak ditemukan pada sekolah aktif.' },
			{ status: 404 }
		);
	}

	await ensureSemesterRosterSynced(sekolahId, activated.semester.id);

	const secure = locals.requestIsSecure ?? false;
	cookies.set(cookieNames.ACTIVE_SEMESTER_ID, String(activated.semester.id), {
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
		semesterId: activated.semester.id,
		tahunAjaranId: activated.semester.tahunAjaranId,
		label: `${activated.tahunAjaran.nama} · ${activated.semester.nama}`
	});
};
