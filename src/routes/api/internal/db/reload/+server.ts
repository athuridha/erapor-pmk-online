import { json, error } from '@sveltejs/kit';
import { timingSafeEqual } from 'node:crypto';
import { env } from '$env/dynamic/private';
import { reloadDbClient } from '$lib/server/db';
import { invalidateAcademicCache } from '$lib/server/db/academic';
import { invalidateAllMasterCache } from '$lib/server/cache';
import { resetStartupEnsures, runStartupEnsures } from '$lib/server/db/ensure-bootstrap';
import { isFullAdmin } from '../../../../pengguna/permissions';

export async function POST({ request, locals }) {
	// Global-admin-only: reloading the DB client is an operational action that should
	// not be reachable by school-scoped admins or non-admin users.
	if (!isFullAdmin(locals.user)) {
		throw error(403, 'Forbidden');
	}

	// If an internal secret is configured, require a timing-safe match.
	const secret = env.INTERNAL_RELOAD_SECRET;
	const header = request.headers.get('x-internal-reload') ?? '';
	if (secret) {
		const a = Buffer.from(header, 'utf8');
		const b = Buffer.from(secret, 'utf8');
		if (a.length !== b.length || !timingSafeEqual(a, b)) {
			throw error(403, 'Forbidden');
		}
	}

	try {
		await reloadDbClient();
		invalidateAcademicCache();
		invalidateAllMasterCache();
		resetStartupEnsures({ force: false });
		await runStartupEnsures();
		return json({ success: true, message: 'DB client reloaded' });
	} catch (e) {
		console.error('[internal/db/reload] reload failed', e);
		throw error(500, 'Reload failed');
	}
}
