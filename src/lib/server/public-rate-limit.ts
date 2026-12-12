import { createHash } from 'node:crypto';
import db from '$lib/server/db';
import { tableLoginAttempt } from '$lib/server/db/schema';
import { eq, lt } from 'drizzle-orm';

const RETENTION_MS = 30 * 60 * 1000;

type PublicRateLimitBucket = 'buku-tamu-post' | 'cron-backup';

function keyFor(bucket: PublicRateLimitBucket, key: string): string {
	const digest = createHash('sha256').update(key.slice(0, 256)).digest('hex');
	return `public:${bucket}:${digest}`;
}

/** Reserve a shared rate-limit slot atomically across app instances. */
export async function reservePublicRateLimit(
	bucket: PublicRateLimitBucket,
	key: string,
	limit: number,
	windowMs: number
): Promise<{ allowed: boolean; attemptId: number | null }> {
	const now = new Date();
	const nowIso = now.toISOString();
	const since = new Date(now.getTime() - windowMs).toISOString();
	const rateKey = keyFor(bucket, key);
	const result = await db.$client.execute({
		sql: `INSERT INTO login_attempt
			(username, ip_address, succeeded, completed, created_at, updated_at)
			SELECT ?, ?, 0, 1, ?, ?
			WHERE (SELECT COUNT(*) FROM login_attempt
				WHERE succeeded = 0 AND username = ? AND created_at >= ?) < ?
			RETURNING id`,
		args: [rateKey, `public:${bucket}`, nowIso, nowIso, rateKey, since, limit]
	});
	const id = result.rows[0]?.id;
	if (id == null) return { allowed: false, attemptId: null };
	const attemptId = Number(id);

	// Opportunistically prune expired limiter/login data without an extra query
	// on every public request.
	if (attemptId % 100 === 0) {
		const cutoff = new Date(now.getTime() - RETENTION_MS).toISOString();
		await db.delete(tableLoginAttempt).where(lt(tableLoginAttempt.createdAt, cutoff));
	}

	return { allowed: true, attemptId };
}

export async function completePublicRateLimitAttempt(
	attemptId: number,
	succeeded: boolean
): Promise<void> {
	await db
		.update(tableLoginAttempt)
		.set({ succeeded, completed: true, updatedAt: new Date().toISOString() })
		.where(eq(tableLoginAttempt.id, attemptId));
}
