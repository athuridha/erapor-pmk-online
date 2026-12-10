import db from '$lib/server/db';

const ensured = new Map<string, boolean>();
let startupSchemaReady = false;

export function markStartupSchemaReady() {
	startupSchemaReady = true;
}

export function isStartupSchemaReady() {
	return startupSchemaReady;
}

export async function ensureSchema(name: string, statements: string[]) {
	if (startupSchemaReady || ensured.get(name)) return;
	for (const statement of statements) {
		await db.$client.execute(statement);
	}
	ensured.set(name, true);
}

export async function ensureColumns(
	name: string,
	alterations: Array<{ table: string; column: string; definition: string }>
) {
	if (startupSchemaReady || ensured.get(name)) return;
	for (const { table, column, definition } of alterations) {
		try {
			await db.$client.execute(`ALTER TABLE "${table}" ADD COLUMN "${column}" ${definition}`);
		} catch {
			// column already exists
		}
	}
	ensured.set(name, true);
}

// Force every ensure-* schema helper to re-run against the current database.
// Called after a database import/restore so tables/columns added by newer
// versions are re-created (the helpers are idempotent).
export function resetEnsuredSchemas() {
	startupSchemaReady = false;
	ensured.clear();
}
