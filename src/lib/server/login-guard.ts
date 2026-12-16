import db from '$lib/server/db';
import { tableLoginAttempt } from '$lib/server/db/schema';
import { and, eq, gte, lt } from 'drizzle-orm';

const COUNTING_WINDOW_MS = 10 * 60 * 1000;
const PRUNE_MS = COUNTING_WINDOW_MS * 2;
const DELAYS_MS = [0, 250, 500, 1000, 2000, 4000];

// Record in-flight requests before checking the password. Earlier attempts for
// this account and address can slow a retry, never lock out a shared network.
export async function beginLoginAttempt(username: string, ipAddress: string): Promise<number> {
	const [attempt] = await db
		.insert(tableLoginAttempt)
		.values({ username, ipAddress, succeeded: false, completed: false })
		.returning({ id: tableLoginAttempt.id });

	const since = new Date(Date.now() - COUNTING_WINDOW_MS).toISOString();
	const earlier = await db
		.select({ id: tableLoginAttempt.id })
		.from(tableLoginAttempt)
		.where(
			and(
				eq(tableLoginAttempt.username, username),
				eq(tableLoginAttempt.ipAddress, ipAddress),
				eq(tableLoginAttempt.succeeded, false),
				gte(tableLoginAttempt.createdAt, since),
				lt(tableLoginAttempt.id, attempt.id)
			)
		)
		.limit(DELAYS_MS.length - 1);

	const delay = DELAYS_MS[earlier.length];
	if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
	return attempt.id;
}

export async function completeLoginAttempt(
	id: number,
	username: string,
	succeeded: boolean
): Promise<void> {
	await db
		.update(tableLoginAttempt)
		.set({ succeeded, completed: true, updatedAt: new Date().toISOString() })
		.where(eq(tableLoginAttempt.id, id));

	await pruneLoginAttempts();
	if (succeeded) await clearLoginAttempts(username);
}

/** Prunes old rows opportunistically. */
async function pruneLoginAttempts(): Promise<void> {
	try {
		const cutoff = new Date(Date.now() - PRUNE_MS).toISOString();
		await db.delete(tableLoginAttempt).where(lt(tableLoginAttempt.createdAt, cutoff));
	} catch (err) {
		console.warn('[login-guard] failed to prune old login attempts', err);
	}
}

/**
 * Remove the user's own failed attempts after a successful login. Deliberately
 * NOT scoped per-IP across usernames: on a shared (NAT) IP a success by one
 * user must not wipe failures another user (or an attacker) accumulated on the
 * same IP — those age out via the counting window instead.
 */
async function clearLoginAttempts(usernameNormalized: string): Promise<void> {
	try {
		await db
			.delete(tableLoginAttempt)
			.where(
				and(
					eq(tableLoginAttempt.username, usernameNormalized),
					eq(tableLoginAttempt.succeeded, false),
					eq(tableLoginAttempt.completed, true)
				)
			);
	} catch (err) {
		console.warn('[login-guard] failed to clear login attempts', err);
	}
}
