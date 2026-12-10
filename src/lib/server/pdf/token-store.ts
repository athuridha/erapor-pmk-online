import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { env } from '$env/dynamic/private';

const TTL = 5 * 60 * 1000;
const EPHEMERAL_FALLBACK_KEY = randomBytes(32).toString('hex');

export type PdfParams = {
	docType: string;
	muridId: number;
	kelasId?: number;
	tpMode?: string;
	kritCukup?: number;
	kritBaik?: number;
	template?: '1' | '2';
	bgLogo?: boolean;
	raporPeriode?: string;
	slug: string;
};

type TokenEnvelope = {
	params: PdfParams;
	userId: number;
	sekolahId: number;
	exp: number;
};

function getSigningKey(): string {
	return (
		env.PDF_TOKEN_SECRET?.trim() ||
		process.env.PDF_TOKEN_SECRET?.trim() ||
		env.CLOUDFLARE_API_TOKEN?.trim() ||
		process.env.CLOUDFLARE_API_TOKEN?.trim() ||
		env.TURSO_AUTH_TOKEN?.trim() ||
		process.env.TURSO_AUTH_TOKEN?.trim() ||
		EPHEMERAL_FALLBACK_KEY
	);
}

function signPayload(payloadB64: string): string {
	return createHmac('sha256', getSigningKey()).update(payloadB64).digest('base64url');
}

/**
 * Stateless HMAC-SHA256 signed PDF token scoped to userId & sekolahId so
 * Vercel serverless instances do not depend on process-local memory.
 */
export function storePdfParams(
	params: PdfParams,
	owner?: { userId: number; sekolahId: number }
): string {
	const envelope: TokenEnvelope = {
		params,
		userId: owner?.userId ?? 0,
		sekolahId: owner?.sekolahId ?? 0,
		exp: Date.now() + TTL
	};
	const payloadB64 = Buffer.from(JSON.stringify(envelope), 'utf8').toString('base64url');
	const sig = signPayload(payloadB64);
	return `${payloadB64}.${sig}`;
}

export function consumePdfParams(
	token: string,
	expectedOwner?: { userId: number; sekolahId: number }
): PdfParams | null {
	const parts = token.split('.');
	if (parts.length !== 2) return null;
	const [payloadB64, sigB64] = parts;
	if (!payloadB64 || !sigB64) return null;

	const expectedSig = signPayload(payloadB64);
	const a = Buffer.from(sigB64);
	const b = Buffer.from(expectedSig);
	if (a.length !== b.length || !timingSafeEqual(a, b)) return null;

	try {
		const decoded = JSON.parse(
			Buffer.from(payloadB64, 'base64url').toString('utf8')
		) as TokenEnvelope;
		if (!decoded || typeof decoded.exp !== 'number' || Date.now() > decoded.exp) {
			return null;
		}
		if (
			expectedOwner &&
			(decoded.userId !== expectedOwner.userId || decoded.sekolahId !== expectedOwner.sekolahId)
		) {
			return null;
		}
		return decoded.params;
	} catch {
		return null;
	}
}
