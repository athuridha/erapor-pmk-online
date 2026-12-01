import assert from 'node:assert/strict';
import test from 'node:test';
import { D1_MAX_BOUND_PARAMS, insertInChunks } from '../src/lib/server/db/chunk.ts';
import { compareNamaKelas, parseKelasKelompok } from '../src/lib/tingkat.ts';
import { planTpSync } from '../src/lib/server/tp-sync-plan.ts';

test('parseKelasKelompok separates Tingkat and Jurusan while compareNamaKelas sorts individual classes naturally', () => {
	const rpl2 = parseKelasKelompok('X RPL 2');
	assert.equal(rpl2.tingkatLabel, 'X');
	assert.equal(rpl2.jurusan, 'RPL');

	const mp = parseKelasKelompok('X MP');
	assert.equal(mp.tingkatLabel, 'X');
	assert.equal(mp.jurusan, 'MP');

	const sorted = ['XII TSM', 'X RPL 10', 'X RPL 2', 'XI MP', 'X MP', 'X RPL 1'].sort(
		compareNamaKelas
	);
	assert.deepEqual(sorted, ['X MP', 'X RPL 1', 'X RPL 2', 'X RPL 10', 'XI MP', 'XII TSM']);
});

test('planTpSync performs a clean 1:1 clone (including exact order) when target class has no student scores', () => {
	const sourceTPs = [
		{
			id: 124,
			lingkupMateri: 'Tes Tulis',
			deskripsi: 'Konfigurasi perangkat.',
			bobot: 40,
			teknikPenilaianId: 1,
			jenisAsesmen: 'formatif'
		},
		{
			id: 125,
			lingkupMateri: 'Praktek',
			deskripsi: 'Topologi jaringan.',
			bobot: 30,
			teknikPenilaianId: 3,
			jenisAsesmen: 'formatif'
		},
		{
			id: 126,
			lingkupMateri: 'Karakter',
			deskripsi: 'Keamanan data.',
			bobot: 30,
			teknikPenilaianId: 7,
			jenisAsesmen: 'formatif'
		}
	];

	const existingReversed = [
		{
			id: 96,
			lingkupMateri: 'Karakter',
			deskripsi: 'Keamanan data.',
			bobot: 30,
			teknikPenilaianId: 7,
			jenisAsesmen: 'formatif'
		},
		{
			id: 108,
			lingkupMateri: 'Tes Tulis',
			deskripsi: 'Konfigurasi perangkat.',
			bobot: 40,
			teknikPenilaianId: 1,
			jenisAsesmen: 'formatif'
		}
	];

	const plan = planTpSync({
		sourceTPs,
		existingTargetTPs: existingReversed,
		usedTpIds: new Set(),
		mode: 'replace',
		baseEpochMs: 1_700_000_000_000
	});

	assert.deepEqual(plan.toDeleteIds, [96, 108]);
	assert.equal(plan.toUpdate.length, 0);
	assert.deepEqual(
		plan.toInsert.map((x) => x.lingkupMateri),
		['Tes Tulis', 'Praktek', 'Karakter']
	);
	assert.ok(plan.toInsert[0].createdAt < plan.toInsert[1].createdAt);
	assert.ok(plan.toInsert[1].createdAt < plan.toInsert[2].createdAt);
});

test('planTpSync reuses scored target TP rows in-place and syncs order on replace', () => {
	const sourceTPs = [
		{
			id: 40,
			lingkupMateri: 'Tes Tulis',
			deskripsi: 'Konfigurasi sistem operasi efisien.',
			bobot: 40,
			teknikPenilaianId: 1,
			jenisAsesmen: 'formatif'
		},
		{
			id: 41,
			lingkupMateri: 'Praktek',
			deskripsi: 'Topologi jaringan lokal dan internet.',
			bobot: 60,
			teknikPenilaianId: 3,
			jenisAsesmen: 'sumatif'
		}
	];

	const existingTargetTPs = [
		{
			id: 95,
			lingkupMateri: 'Praktik Lama',
			deskripsi: 'Deskripsi lama sebelum diedit.',
			bobot: 50,
			teknikPenilaianId: 2,
			jenisAsesmen: 'formatif'
		},
		{
			id: 94,
			lingkupMateri: 'Tes Tulis',
			deskripsi: 'Konfigurasi sistem operasi efisien.',
			bobot: 40,
			teknikPenilaianId: 1,
			jenisAsesmen: 'formatif'
		},
		{
			id: 96,
			lingkupMateri: 'Lingkup Ekstra',
			deskripsi: 'Sudah dihapus di sumber.',
			bobot: 0,
			teknikPenilaianId: null,
			jenisAsesmen: 'formatif'
		}
	];

	const plan = planTpSync({
		sourceTPs,
		existingTargetTPs,
		usedTpIds: new Set([95]),
		mode: 'replace',
		baseEpochMs: 1_700_000_000_000
	});

	assert.equal(plan.toInsert.length, 0);
	assert.deepEqual(
		plan.toUpdate.map((u) => u.id),
		[94, 95]
	);
	assert.ok(plan.toUpdate[0].values.createdAt < plan.toUpdate[1].values.createdAt);
	assert.equal(plan.toUpdate[1].values.lingkupMateri, 'Praktek');
	assert.equal(plan.toUpdate[1].values.bobot, 60);
	assert.deepEqual(plan.toDeleteIds, [96]);
});

test('insertInChunks keeps total Drizzle bound parameters strictly under Cloudflare D1 100-param limit', async () => {
	const rows = Array.from({ length: 57 }, (_, i) => ({ idx: i }));
	const batches = [];
	await insertInChunks(rows, 7, async (part) => {
		batches.push(part.length);
	});
	// Drizzle tableTujuanPembelajaran binds up to 9 SQL params per row (including audit defaults).
	for (const len of batches) {
		assert.ok(len * 9 < D1_MAX_BOUND_PARAMS, `batch of ${len} rows exceeds D1 100-param limit`);
	}
	assert.equal(
		batches.reduce((sum, n) => sum + n, 0),
		57
	);
});
