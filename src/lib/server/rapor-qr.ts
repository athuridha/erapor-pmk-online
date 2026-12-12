import { createHmac, timingSafeEqual } from 'node:crypto';
import QRCode from 'qrcode';

/**
 * QR verifikasi untuk rapor.
 *
 * Setiap rapor memuat QR code yang berisi tautan verifikasi bertanda tangan.
 * Payload identitas (nama, kelas, semester, ...) disandikan HMAC-SHA256.
 * Halaman verifikasi hanya mengonfirmasi tanda tangan QR dan metadata itu;
 * isi nilai pada PDF tidak ditandatangani atau dibandingkan dengan database.
 *
 * Format token: `<base64url(payload-json)>.<base64url(hmac)>`.
 */

const QR_SECRET_MIN_BYTES = 32;

function getQrSecret(): string | null {
	const secret = process.env.ERAPOR_QR_SALT?.trim();
	return secret && Buffer.byteLength(secret, 'utf8') >= QR_SECRET_MIN_BYTES ? secret : null;
}

export interface RaporQrPayload {
	nama: string;
	kelas: string;
	jurusan?: string | null;
	fase?: string | null;
	semester: string;
	tahunAjaran: string;
	periode?: string | null;
	sekolah: string;
	tanggal: string;
}

function sign(data: string): string {
	const secret = getQrSecret();
	if (!secret) {
		throw new Error(
			`ERAPOR_QR_SALT must be configured with at least ${QR_SECRET_MIN_BYTES} bytes to sign report QR codes.`
		);
	}
	return createHmac('sha256', secret).update(data).digest('base64url');
}

/** Buat token bertanda tangan untuk payload rapor. */
export function buatTokenRapor(payload: RaporQrPayload): string {
	const data = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
	return `${data}.${sign(data)}`;
}

export function buatUrlVerifikasiRapor(origin: string, token?: string | null): URL {
	const configured = process.env.PORTAL_URL?.trim();
	const portal = configured && URL.canParse(configured) ? new URL(configured) : null;
	const base = portal && ['http:', 'https:'].includes(portal.protocol) ? portal.origin : origin;
	const url = new URL('/rapor/verifikasi', base);
	if (token) url.searchParams.set('token', token);
	return url;
}

/** Baca & verifikasi token. Mengembalikan null bila tidak valid. */
export function bacaTokenRapor(token: string | null | undefined): RaporQrPayload | null {
	if (!token || token.length > 2048) return null;
	const separator = token.lastIndexOf('.');
	if (separator <= 0) return null;

	const data = token.slice(0, separator);
	const signature = token.slice(separator + 1);
	let expected: string;
	try {
		expected = sign(data);
	} catch {
		return null;
	}

	const a = Buffer.from(signature);
	const b = Buffer.from(expected);
	if (a.length !== b.length || !timingSafeEqual(a, b)) return null;

	try {
		const json = Buffer.from(data, 'base64url').toString('utf8');
		const parsed = JSON.parse(json) as RaporQrPayload;
		if (
			!parsed ||
			typeof parsed.nama !== 'string' ||
			typeof parsed.kelas !== 'string' ||
			typeof parsed.semester !== 'string' ||
			typeof parsed.tahunAjaran !== 'string' ||
			typeof parsed.sekolah !== 'string' ||
			typeof parsed.tanggal !== 'string' ||
			parsed.nama.length > 200 ||
			parsed.kelas.length > 100 ||
			parsed.semester.length > 100 ||
			parsed.tahunAjaran.length > 20 ||
			parsed.sekolah.length > 200 ||
			parsed.tanggal.length > 40 ||
			(parsed.jurusan != null &&
				(typeof parsed.jurusan !== 'string' || parsed.jurusan.length > 120)) ||
			(parsed.fase != null && (typeof parsed.fase !== 'string' || parsed.fase.length > 50)) ||
			(parsed.periode != null && (typeof parsed.periode !== 'string' || parsed.periode.length > 40))
		) {
			return null;
		}
		return parsed;
	} catch {
		return null;
	}
}

/** QR code sebagai data URI PNG (dipakai di template PDF). */
export async function buatQrDataUri(url: string, size = 320): Promise<string> {
	return QRCode.toDataURL(url, {
		margin: 1,
		width: size,
		errorCorrectionLevel: 'M',
		color: { dark: '#000000ff', light: '#ffffffff' }
	});
}
