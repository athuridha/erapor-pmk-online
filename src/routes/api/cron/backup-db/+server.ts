import { timingSafeEqual } from 'node:crypto';
import { env } from '$env/dynamic/private';
import { error, json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { runCloudDatabaseBackup, type BackupTargetName } from '$lib/server/db-backup-sync';

function verifyCronSecret(request: Request): void {
	const expected = (process.env.CRON_SECRET || env.CRON_SECRET || '').trim();
	if (!expected) {
		throw error(503, 'CRON_SECRET belum dikonfigurasi pada environment server.');
	}
	const authHeader = request.headers.get('authorization') ?? '';
	const prefix = 'Bearer ';
	if (!authHeader.startsWith(prefix)) {
		throw error(401, 'Unauthorized');
	}
	const incoming = authHeader.slice(prefix.length).trim();
	const a = Buffer.from(expected);
	const b = Buffer.from(incoming);
	if (a.length !== b.length || !timingSafeEqual(a, b)) {
		throw error(401, 'Unauthorized');
	}
}

function parseTargets(raw: string | null): BackupTargetName[] {
	const value = (raw ?? 'all').trim().toLowerCase();
	if (value === 'turso') return ['turso'];
	if (value === 'd1') return ['d1'];
	return ['turso', 'd1'];
}

export const GET: RequestHandler = async ({ request, url }) => {
	verifyCronSecret(request);
	const targets = parseTargets(url.searchParams.get('target'));
	const force = url.searchParams.get('force') === '1';

	const summary = await runCloudDatabaseBackup({
		targets,
		trigger: 'cron',
		force
	});

	console.info('[cron:backup-db]', {
		runId: summary.runId,
		ok: summary.ok,
		durationMs: summary.durationMs,
		targets
	});

	return json(summary, { status: summary.ok ? 200 : 207 });
};
