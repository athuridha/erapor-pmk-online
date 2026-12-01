import crypto from 'node:crypto';

const PBKDF2_ITERATIONS = 120_000;
const KEY_BYTES = 32;

export function normalizePhone(value: string | null | undefined): string | null {
	if (!value) return null;
	let digits = value.replace(/[^\d]/g, '');
	if (digits.startsWith('628')) digits = '0' + digits.slice(2);
	else if (digits.startsWith('8') && digits.length >= 9 && digits.length <= 14)
		digits = '0' + digits;
	if (!/^08\d{7,13}$/.test(digits)) return null;
	return digits;
}

export function normalizePortalIdentifier(value: string | null | undefined): string | null {
	if (!value) return null;
	const asPhone = normalizePhone(value);
	if (asPhone) return asPhone;
	const digits = value.trim().replace(/[^\dA-Za-z]/g, '');
	if (digits.length < 4 || digits.length > 20) return null;
	return digits;
}

export function defaultPortalPassword(identifier: string): string {
	const digits = identifier.replace(/[^\d]/g, '');
	if (digits.length >= 6) return digits.slice(-6);
	return identifier.trim().slice(-6);
}

export function hashPortalPassword(
	password: string,
	saltBase64?: string
): { hash: string; salt: string } {
	const salt = saltBase64 ? Buffer.from(saltBase64, 'base64') : crypto.randomBytes(16);
	const hash = crypto.pbkdf2Sync(password, salt, PBKDF2_ITERATIONS, KEY_BYTES, 'sha256');
	return { hash: hash.toString('base64'), salt: salt.toString('base64') };
}

export function verifyPortalPassword(
	password: string,
	hashBase64: string,
	saltBase64: string
): boolean {
	try {
		const candidate = hashPortalPassword(password, saltBase64).hash;
		const a = Buffer.from(candidate, 'base64');
		const b = Buffer.from(hashBase64, 'base64');
		return a.length === b.length && crypto.timingSafeEqual(a, b);
	} catch {
		return false;
	}
}

export function csvCell(value: string | number | null | undefined): string {
	const raw = value == null ? '' : String(value);
	// Prefix formula triggers so spreadsheet apps never evaluate user-supplied names as formulas.
	const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
	return `"${safe.replaceAll('"', '""')}"`;
}
