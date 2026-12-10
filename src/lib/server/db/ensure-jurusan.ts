import db from '$lib/server/db';
import { invalidateAcademicCache } from '$lib/server/db/academic';
import { insertInChunks, runInChunks } from '$lib/server/db/chunk';
import { tableJurusan, tableKelas } from '$lib/server/db/schema';
import { normalizeKodeJurusan, parseKelasKelompok } from '$lib/tingkat';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { ensureSchema, isStartupSchemaReady } from './ensure-helper';

export const DEFAULT_SMK_JURUSAN_MAP: Record<string, string> = {
	RPL: 'Rekayasa Perangkat Lunak',
	PPLG: 'Pengembangan Perangkat Lunak dan Gim',
	MP: 'Manajemen Perkantoran',
	MPLB: 'Manajemen Perkantoran dan Layanan Bisnis',
	OTKP: 'Otomatisasi dan Tata Kelola Perkantoran',
	TKR: 'Teknik Kendaraan Ringan',
	TKRO: 'Teknik Kendaraan Ringan Otomotif',
	TSM: 'Teknik Sepeda Motor',
	TBSM: 'Teknik dan Bisnis Sepeda Motor',
	TKJ: 'Teknik Komputer dan Jaringan',
	TJKT: 'Teknik Jaringan Komputer dan Telekomunikasi',
	AKL: 'Akuntansi dan Keuangan Lembaga',
	DKV: 'Desain Komunikasi Visual',
	MM: 'Multimedia',
	BDP: 'Bisnis Daring dan Pemasaran'
};

let backfillDone = false;

async function columnExists(table: string, column: string): Promise<boolean> {
	try {
		const result = await db.$client.execute(`PRAGMA table_info("${table}")`);
		return result.rows.some((row) => String((row as { name?: unknown }).name) === column);
	} catch {
		return false;
	}
}

export async function ensureJurusanSchema() {
	if (isStartupSchemaReady()) return;
	await ensureSchema('jurusan', [
		`CREATE TABLE IF NOT EXISTS "jurusan" (
			"id" integer PRIMARY KEY AUTOINCREMENT NOT NULL,
			"sekolah_id" integer NOT NULL REFERENCES "sekolah"("id") ON DELETE CASCADE,
			"kode" text NOT NULL,
			"nama" text NOT NULL,
			"created_at" text NOT NULL,
			"updated_at" text
		)`,
		`CREATE UNIQUE INDEX IF NOT EXISTS "jurusan_sekolah_kode_unique" ON "jurusan" ("sekolah_id", "kode")`
	]);

	if (!(await columnExists('kelas', 'jurusan_id'))) {
		try {
			await db.$client.execute(
				`ALTER TABLE "kelas" ADD COLUMN "jurusan_id" integer REFERENCES "jurusan"("id") ON DELETE SET NULL`
			);
		} catch {
			// kolom sudah ada
		}
	}

	await backfillJurusanDariKelas();
}

export async function backfillJurusanDariKelas(opts: { force?: boolean } = {}) {
	if (backfillDone && !opts.force) return;

	const kelasKosong = await db.query.tableKelas.findMany({
		columns: { id: true, sekolahId: true, nama: true },
		where: isNull(tableKelas.jurusanId)
	});

	if (kelasKosong.length === 0) {
		backfillDone = true;
		return;
	}

	const pairs = new Map<string, { sekolahId: number; kode: string }>();
	const kelasDenganKode: Array<{ id: number; sekolahId: number; kode: string }> = [];

	for (const kelas of kelasKosong) {
		const parsed = parseKelasKelompok(kelas.nama);
		if (!parsed.jurusan) continue;
		const kode = normalizeKodeJurusan(parsed.jurusan);
		if (!kode) continue;
		pairs.set(`${kelas.sekolahId}::${kode}`, { sekolahId: kelas.sekolahId, kode });
		kelasDenganKode.push({ id: kelas.id, sekolahId: kelas.sekolahId, kode });
	}

	if (pairs.size === 0) {
		backfillDone = true;
		return;
	}

	const now = new Date().toISOString();
	const rowsToInsert = [...pairs.values()].map((item) => ({
		sekolahId: item.sekolahId,
		kode: item.kode,
		nama: DEFAULT_SMK_JURUSAN_MAP[item.kode] ?? item.kode,
		createdAt: now,
		updatedAt: now
	}));

	await insertInChunks(rowsToInsert, 5, (part) =>
		db.insert(tableJurusan).values(part).onConflictDoNothing()
	);

	const sekolahIds = [...new Set([...pairs.values()].map((item) => item.sekolahId))];
	const allJurusan = await db.query.tableJurusan.findMany({
		columns: { id: true, sekolahId: true, kode: true },
		where: inArray(tableJurusan.sekolahId, sekolahIds)
	});

	const jurusanIdMap = new Map<string, number>();
	for (const row of allJurusan) {
		jurusanIdMap.set(`${row.sekolahId}::${normalizeKodeJurusan(row.kode)}`, row.id);
	}

	const idsPerJurusan = new Map<number, number[]>();
	for (const item of kelasDenganKode) {
		const jId = jurusanIdMap.get(`${item.sekolahId}::${item.kode}`);
		if (!jId) continue;
		const bucket = idsPerJurusan.get(jId) ?? [];
		bucket.push(item.id);
		idsPerJurusan.set(jId, bucket);
	}

	for (const [jurusanId, kelasIds] of idsPerJurusan.entries()) {
		await runInChunks(kelasIds, (part) =>
			db
				.update(tableKelas)
				.set({ jurusanId, updatedAt: now })
				.where(and(inArray(tableKelas.id, part), isNull(tableKelas.jurusanId)))
		);
	}

	for (const sekolahId of sekolahIds) invalidateAcademicCache(sekolahId);
	backfillDone = true;
}

export async function simpanJurusanSekolah(input: {
	sekolahId: number;
	id?: number | null;
	kode: string;
	nama: string;
}): Promise<
	| { ok: true; jurusan: { id: number; kode: string; nama: string }; isNew: boolean }
	| { ok: false; fail: string; status: 400 | 404 }
> {
	await ensureJurusanSchema();

	const kode = normalizeKodeJurusan(input.kode);
	const nama = input.nama.trim().replace(/\s+/g, ' ');
	if (!kode || kode.length > 20 || !/^[A-Z0-9][A-Z0-9 /-]{0,19}$/.test(kode)) {
		return {
			ok: false,
			status: 400,
			fail: 'Kode jurusan harus 1-20 karakter (huruf, angka, spasi, tanda hubung, atau garis miring).'
		};
	}
	if (nama.length < 2 || nama.length > 120) {
		return { ok: false, status: 400, fail: 'Nama jurusan harus 2-120 karakter.' };
	}

	const editId =
		typeof input.id === 'number' && Number.isInteger(input.id) && input.id > 0 ? input.id : null;

	const duplikat = await db.query.tableJurusan.findFirst({
		columns: { id: true },
		where: and(eq(tableJurusan.sekolahId, input.sekolahId), eq(tableJurusan.kode, kode))
	});
	if (duplikat && duplikat.id !== editId) {
		return { ok: false, status: 400, fail: `Kode jurusan "${kode}" sudah terdaftar.` };
	}

	const now = new Date().toISOString();
	if (editId) {
		const [updated] = await db
			.update(tableJurusan)
			.set({ kode, nama, updatedAt: now })
			.where(and(eq(tableJurusan.id, editId), eq(tableJurusan.sekolahId, input.sekolahId)))
			.returning({ id: tableJurusan.id, kode: tableJurusan.kode, nama: tableJurusan.nama });
		if (!updated) {
			return { ok: false, status: 404, fail: 'Data jurusan tidak ditemukan.' };
		}
		invalidateAcademicCache(input.sekolahId);
		return { ok: true, jurusan: updated, isNew: false };
	}

	const [inserted] = await db
		.insert(tableJurusan)
		.values({
			sekolahId: input.sekolahId,
			kode,
			nama,
			createdAt: now,
			updatedAt: now
		})
		.returning({ id: tableJurusan.id, kode: tableJurusan.kode, nama: tableJurusan.nama });

	invalidateAcademicCache(input.sekolahId);
	return { ok: true, jurusan: inserted, isNew: true };
}
