import { asc, sql, type SQLWrapper } from 'drizzle-orm';
import { tableAuthUser, tablePegawai } from './db/schema';

// Sort before LIMIT/OFFSET. The ID keeps equal names on stable pages.
export function urutanNama({ nama, id }: { nama: SQLWrapper; id: SQLWrapper }) {
	return [asc(sql`trim(${nama}) collate nocase`), asc(id)];
}

// Match the display name used by both account tables.
export function urutanNamaAkun() {
	return urutanNama({
		nama: sql`coalesce(${tableAuthUser.namaLengkap}, ${tablePegawai.nama}, ${tableAuthUser.username})`,
		id: tableAuthUser.id
	});
}
