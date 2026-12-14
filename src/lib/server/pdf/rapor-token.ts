import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';
import { error } from '@sveltejs/kit';
import { requireRaporSecret } from '$lib/server/rapor-qr';

const VALID_FOR_MS = 30 * 60 * 1000;
const IV_BYTES = 12;
const TAG_BYTES = 16;

// Derive a separate key for each authenticated print context. The QR signing key
// is never used directly for encryption.
function previewKey({ session, user, sekolah, activeSemesterId }: App.Locals) {
	if (!session?.tokenHash || !user || !sekolah?.id) {
		error(403, 'Silakan masuk dan pilih sekolah untuk membuka rapor.');
	}
	const context = JSON.stringify([
		'erapor-pmk/rapor.pdf/v1',
		session.id,
		user.id,
		sekolah.id,
		activeSemesterId ?? null
	]);
	return Buffer.from(hkdfSync('sha256', requireRaporSecret(), session.tokenHash, context, 32));
}

export function encryptRaporParams(locals: App.Locals, params: URLSearchParams): string {
	const iv = randomBytes(IV_BYTES);
	const cipher = createCipheriv('aes-256-gcm', previewKey(locals), iv);
	const data = JSON.stringify({ expires: Date.now() + VALID_FOR_MS, query: params.toString() });
	return Buffer.concat([
		iv,
		cipher.update(data, 'utf8'),
		cipher.final(),
		cipher.getAuthTag()
	]).toString('base64url');
}

export function decryptRaporParams(locals: App.Locals, token: string | null): string | null {
	if (!token || token.length > 1024) return null;
	const data = Buffer.from(token, 'base64url');
	if (data.length <= IV_BYTES + TAG_BYTES || data.toString('base64url') !== token) return null;

	const key = previewKey(locals);
	try {
		const decipher = createDecipheriv('aes-256-gcm', key, data.subarray(0, IV_BYTES), {
			authTagLength: TAG_BYTES
		});
		decipher.setAuthTag(data.subarray(-TAG_BYTES));
		const plain = Buffer.concat([
			decipher.update(data.subarray(IV_BYTES, -TAG_BYTES)),
			decipher.final()
		]);
		const { expires, query } = JSON.parse(plain.toString('utf8'));
		return Number.isSafeInteger(expires) && expires > Date.now() && typeof query === 'string'
			? query
			: null;
	} catch {
		return null;
	}
}
