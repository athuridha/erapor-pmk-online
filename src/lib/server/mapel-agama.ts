import db from '$lib/server/db';
import { chunk, insertInChunks } from '$lib/server/db/chunk';
import { tableMataPelajaran } from '$lib/server/db/schema';
import { agamaMapelNames } from '$lib/statics';
import { and, inArray } from 'drizzle-orm';

const MATA_PELAJARAN_COLUMNS = 20;
const KELAS_SELECT_CHUNK = 50;

export async function ensureAgamaMapelForClasses(kelasIds: number[]) {
	const uniqueKelasIds = [...new Set(kelasIds.filter((id) => Number.isInteger(id) && id > 0))];
	if (!uniqueKelasIds.length) return;

	const existing: Array<{ kelasId: number; nama: string }> = [];
	for (const part of chunk(uniqueKelasIds, KELAS_SELECT_CHUNK)) {
		const rows = await db.query.tableMataPelajaran.findMany({
			columns: { kelasId: true, nama: true },
			where: and(
				inArray(tableMataPelajaran.kelasId, part),
				inArray(tableMataPelajaran.nama, agamaMapelNames)
			)
		});
		existing.push(...rows);
	}

	const existingSet = new Set(existing.map((item) => `${item.kelasId}:${item.nama}`));
	const payload: Array<typeof tableMataPelajaran.$inferInsert> = [];

	for (const kelasId of uniqueKelasIds) {
		for (const nama of agamaMapelNames) {
			const key = `${kelasId}:${nama}`;
			if (!existingSet.has(key)) {
				payload.push({ kelasId, nama, jenis: 'wajib', kkm: 0 });
			}
		}
	}

	if (payload.length) {
		await insertInChunks(payload, MATA_PELAJARAN_COLUMNS, (batch) =>
			db.insert(tableMataPelajaran).values(batch).onConflictDoNothing()
		);
	}
}
