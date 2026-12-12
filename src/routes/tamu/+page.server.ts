import { fail, redirect } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import {
	applyBukuTamuUnlockCookie,
	checkUnlockBlocked,
	completeUnlockAttempt,
	ensureBukuTamuAttemptCookie,
	getBukuTamuGateState,
	getBukuTamuSettings,
	issueBukuTamuUnlockToken,
	reserveUnlockAttempt,
	resolveBukuTamuSekolahId,
	verifyPasskey
} from '$lib/server/buku-tamu-pass';

export const load: PageServerLoad = async ({ locals, cookies }) => {
	const sekolahId = await resolveBukuTamuSekolahId(locals.sekolah?.id);
	ensureBukuTamuAttemptCookie(cookies, locals.requestIsSecure ?? false);
	return getBukuTamuGateState(cookies, sekolahId);
};

export const actions: Actions = {
	unlock: async ({ request, locals, cookies, getClientAddress }) => {
		const sekolahId = await resolveBukuTamuSekolahId(locals.sekolah?.id);
		if (!sekolahId) {
			return fail(400, { message: 'Belum ada data sekolah.' });
		}

		const settings = await getBukuTamuSettings(sekolahId);
		if (!settings?.passkeyHash || !settings?.passkeySalt) {
			return fail(400, { message: 'Passkey buku tamu tidak aktif.' });
		}

		const ip = getClientAddress();
		const secure = locals.requestIsSecure ?? false;
		const attemptSession = ensureBukuTamuAttemptCookie(cookies, secure);
		const blocked = await checkUnlockBlocked(sekolahId, ip, attemptSession);
		if (blocked.blocked) {
			const seconds = Math.max(1, blocked.retryAfterSeconds ?? 0);
			const human = seconds < 60 ? `${seconds} detik` : `${Math.ceil(seconds / 60)} menit`;
			return fail(429, {
				message: `Terlalu banyak percobaan. Coba lagi dalam ${human}.`
			});
		}

		const form = await request.formData();
		const passkey = String(form.get('passkey') ?? '');
		const attemptId = await reserveUnlockAttempt(sekolahId, ip, attemptSession);
		if (attemptId == null) {
			const blockedAfterParse = await checkUnlockBlocked(sekolahId, ip, attemptSession);
			const seconds = Math.max(1, blockedAfterParse.retryAfterSeconds ?? 60);
			const human = seconds < 60 ? `${seconds} detik` : `${Math.ceil(seconds / 60)} menit`;
			return fail(429, {
				message: `Terlalu banyak percobaan. Coba lagi dalam ${human}.`
			});
		}

		const valid = verifyPasskey(passkey, settings.passkeyHash, settings.passkeySalt);
		await completeUnlockAttempt(attemptId, valid);
		if (!valid) {
			return fail(401, { message: 'Passkey salah.' });
		}

		const unlockToken = await issueBukuTamuUnlockToken(sekolahId);
		applyBukuTamuUnlockCookie(cookies, unlockToken, secure);
		throw redirect(303, '/tamu');
	}
};
