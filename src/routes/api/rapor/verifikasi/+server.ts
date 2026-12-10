import { json } from '@sveltejs/kit';
import { bacaTokenRapor } from '$lib/server/rapor-qr';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async ({ request }) => {
	const body = (await request.json().catch(() => null)) as { token?: unknown } | null;
	const token = body?.token;
	const payload = typeof token === 'string' && token.length <= 2048 ? bacaTokenRapor(token) : null;
	return json({ payload }, { headers: { 'Cache-Control': 'private, no-store' } });
};
