import { deleteSessionByToken } from '$lib/server/auth';
import { cookieNames } from '$lib/utils';
import { redirect, type RequestHandler } from '@sveltejs/kit';

export const POST: RequestHandler = async ({ cookies, locals }) => {
	const token = cookies.get(cookieNames.AUTH_SESSION);
	const impersonatorToken = cookies.get(cookieNames.IMPERSONATOR_SESSION);
	const secure = locals.requestIsSecure ?? false;
	if (token) {
		await deleteSessionByToken(token);
		cookies.delete(cookieNames.AUTH_SESSION, { path: '/', secure });
	}
	if (impersonatorToken && impersonatorToken !== token) {
		await deleteSessionByToken(impersonatorToken);
	}

	// Hapus sesi impersonasi bila sedang dalam mode switch akun
	cookies.delete(cookieNames.IMPERSONATOR_SESSION, { path: '/', secure });

	// Hapus pilihan kelas, semester, & modul supaya login berikutnya mulai dari default role masing-masing
	// (admin & kepala sekolah -> mode "Semua Kelas" & Mode Admin).
	cookies.delete(cookieNames.ACTIVE_SEMESTER_ID, { path: '/', secure });
	cookies.delete(cookieNames.ACTIVE_KELAS_ID, { path: '/', secure });
	cookies.delete(cookieNames.ACTIVE_MODUL, { path: '/', secure });

	throw redirect(303, '/login');
};
