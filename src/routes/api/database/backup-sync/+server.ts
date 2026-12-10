import { error, json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { isFullAdmin } from '../../../pengguna/permissions';
import {
	getBackupConfigOverview,
	loadStoredBackupStatus,
	runCloudDatabaseBackup,
	type BackupTargetName
} from '$lib/server/db-backup-sync';

export const GET: RequestHandler = async ({ locals }) => {
	if (!isFullAdmin(locals.user)) {
		throw error(403, 'Hanya admin utama yang dapat melihat status backup cloud.');
	}

	const [config, status] = await Promise.all([
		Promise.resolve(getBackupConfigOverview()),
		loadStoredBackupStatus()
	]);

	return json({ config, status });
};

export const POST: RequestHandler = async ({ locals, request }) => {
	if (!isFullAdmin(locals.user)) {
		throw error(403, 'Hanya admin utama yang dapat menjalankan backup database.');
	}

	let body: { target?: string; force?: boolean } = {};
	try {
		body = (await request.json()) as { target?: string; force?: boolean };
	} catch {
		// Default to backing up all configured targets.
	}

	const rawTarget = (body.target ?? 'all').toLowerCase();
	const targets: BackupTargetName[] =
		rawTarget === 'turso' ? ['turso'] : rawTarget === 'd1' ? ['d1'] : ['turso', 'd1'];

	const summary = await runCloudDatabaseBackup({
		targets,
		trigger: 'manual',
		force: Boolean(body.force)
	});

	const status = await loadStoredBackupStatus();
	return json({ summary, status }, { status: summary.ok ? 200 : 207 });
};
