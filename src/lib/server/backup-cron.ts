import { timingSafeEqual } from 'node:crypto';
import { env } from '$env/dynamic/private';
import { error, json, type RequestEvent } from '@sveltejs/kit';
import { runCloudDatabaseBackup, type BackupTargetName } from '$lib/server/db-backup-sync';
import {
	completePublicRateLimitAttempt,
	reservePublicRateLimit
} from '$lib/server/public-rate-limit';

function configuredCronSecret(): string {
	const expected = (process.env.CRON_SECRET || env.CRON_SECRET || '').trim();
	if (expected.length < 32) {
		throw error(503, 'CRON_SECRET harus dikonfigurasi dengan nilai acak minimal 32 karakter.');
	}
	return expected;
}

function verifyCronSecret(request: Request, expected: string): void {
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

export async function runBackupCron(
	{ request, url, getClientAddress }: RequestEvent,
	target?: BackupTargetName
): Promise<Response> {
	const expected = configuredCronSecret();
	const attempt = await reservePublicRateLimit(
		'cron-backup',
		getClientAddress(),
		10,
		10 * 60 * 1000
	);
	if (!attempt.allowed || attempt.attemptId == null) {
		return json(
			{ message: 'Terlalu banyak percobaan.' },
			{ status: 429, headers: { 'Retry-After': '600' } }
		);
	}
	verifyCronSecret(request, expected);
	await completePublicRateLimitAttempt(attempt.attemptId, true);
	const targets = target ? [target] : parseTargets(url.searchParams.get('target'));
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
}
