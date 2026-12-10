/**
 * Batch update per baris dalam SATU statement.
 *
 * Pola N+1 (`for (...) await db.update(...).where(eq(t.id, rec.id))`) mengubah
 * satu perjalanan ke D1 menjadi N perjalanan. Cloudflare D1 menagih baris yang
 * di-scan per statement, jadi `UPDATE ... WHERE id = ?` yang diulang N kali juga
 * mengulang N kali pencarian index.
 *
 * Helper di bawah menyatukan semuanya jadi
 * `UPDATE t SET a = CASE id WHEN ? THEN ? ... END WHERE id IN (...)` dan
 * memecahnya per potongan agar tetap di bawah batas 100 bound parameter D1.
 */
import db from '$lib/server/db';
import { D1_MAX_BOUND_PARAMS } from '$lib/server/db/chunk';

export const BATCH_SAFE_PARAMS = 90;

export type BatchUpdateRow = { id: number; values: Record<string, number | string | null> };

/** Quote a SQLite identifier safely for raw SQL statements. */
function qi(name: string) {
	return `"${name.replace(/"/g, '""')}"`;
}

/** Normalize camelCase Drizzle property keys to snake_case SQLite column names. */
function toSnakeCase(name: string) {
	return name.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase();
}

/**
 * Update banyak baris dengan nilai berbeda per baris memakai satu statement
 * per potongan. Kolom yang tidak ada di `values` sebuah baris dilewati (dibiarkan
 * memakai nilai lama).
 */
export async function batchUpdateById(
	table: string,
	idColumn: string,
	rows: BatchUpdateRow[]
): Promise<void> {
	if (rows.length === 0) return;

	const dbTable = toSnakeCase(table);
	const dbIdColumn = toSnakeCase(idColumn);
	const normalizedRows = rows.map((row) => {
		const values: Record<string, number | string | null> = {};
		for (const [key, val] of Object.entries(row.values)) {
			values[toSnakeCase(key)] = val;
		}
		return { id: row.id, values };
	});

	// Semua baris memakai himpunan kolom snake_case yang konsisten.
	const columns = [...new Set(normalizedRows.flatMap((row) => Object.keys(row.values)))];
	if (columns.length === 0) return;

	const paramsPerRow = columns.length * 2 + 1; // (when?, then?) per kolom + IN
	const chunkSize = Math.max(1, Math.floor(BATCH_SAFE_PARAMS / paramsPerRow));

	for (let start = 0; start < normalizedRows.length; start += chunkSize) {
		const part = normalizedRows.slice(start, start + chunkSize);
		const params: Array<number | string | null> = [];

		const setClauses: string[] = [];
		for (const column of columns) {
			const cases: string[] = [];
			for (const row of part) {
				if (!(column in row.values)) continue;
				cases.push('WHEN ? THEN ?');
				params.push(row.id, row.values[column] ?? null);
			}
			if (cases.length === 0) continue;
			setClauses.push(
				`${qi(column)} = CASE ${qi(dbIdColumn)} ${cases.join(' ')} ELSE ${qi(column)} END`
			);
		}
		if (setClauses.length === 0) continue;

		for (const row of part) params.push(row.id);

		const placeholders = part.map(() => '?').join(', ');
		const statement =
			`UPDATE ${qi(dbTable)} SET ${setClauses.join(', ')} ` +
			`WHERE ${qi(dbIdColumn)} IN (${placeholders})`;

		await db.$client.execute({ sql: statement, args: params });
	}
}

/** Hitung ukuran potongan batch insert berdasarkan jumlah kolom per baris. */
export function insertChunkSize(columnsPerRow: number) {
	return Math.max(1, Math.floor(BATCH_SAFE_PARAMS / Math.max(1, columnsPerRow)));
}

export { D1_MAX_BOUND_PARAMS };
