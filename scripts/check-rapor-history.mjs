// Run with node --test scripts/check-rapor-history.mjs. Never open the application database.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve, dirname, relative } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createServer } from 'vite';
import { createClient } from '@libsql/client';
import { drizzle } from 'drizzle-orm/libsql';
import { getTableConfig } from 'drizzle-orm/sqlite-core';
import { toSnakeCase } from 'drizzle-orm/casing';
import ExcelJS from 'exceljs';

const lib = resolve('src/lib').replaceAll('\\', '/');
const fixtures = {
	'server/db': 'export default globalThis.raporFixture.db;',
	'server/db/index': 'export default globalThis.raporFixture.db;',
	'server/db/academic': 'export const resolveSekolahAcademicContext=()=>({ activeSemesterId: 1 });',
	'server/db/ensure-asesmen-sumatif': 'export const ensureAsesmenSumatifSchema=()=>{};',
	'server/rekap-nilai': 'export const markRekapKelasStale=()=>{};',
	'server/kelas-akses':
		'export const canAccessKelas=()=>true, managedWaliKelasIdSet=()=>new Set(), ownedKelasIdSet=()=>new Set();',
	'server/route-utils': 'export const muridAktifDiKelas=()=>undefined;',
	'server/mapel-access':
		'export const bolehAksesMapel=()=>true,needsMapelFilter=()=>false,getAksesMapelUser=()=>{};',
	'server/nilai-kunci': 'export const loadKunciNilai=()=>new Map();',
	'server/absen/rapor-ketidakhadiran':
		'export const loadKetidakhadiranSummaryForMurids=()=>new Map();',
	'admin/audit.server': 'export const catatAudit=()=>{};',
	'server/ai': 'export const getAiSettings=()=>{};',
	'server/ai-sumatif': 'export const generateDeskripsiSumatif=()=>{};',
	'server/ai-assist': 'export const formatAiApiError=()=>{};',
	'server/portal-publish': 'export const getPortalTargetMode=()=>"libsql";',
	'server/blob-storage': [
		'const files=globalThis.raporFixture.files;',
		'export const isBlobEnabled=access=>access==="private",isPrivateBlobUrl=url=>files.has(url);',
		'export function uploadBlobFile(url,bytes,type,opts){if(opts.access!=="private"||files.has(url))throw Error("Private unique PDF required");files.set(url,bytes);return {url};}',
		'export const deleteBlobFile=url=>files.delete(url),readBlobFile=url=>({data:files.get(url)});'
	].join('\n'),
	'../routes/cetak/rapor/print.server': [
		'export const parseRaporRequest=event=>event.url;',
		'export const renderRapor=()=>({pdfBuffer: Buffer.from("%PDF-1.7 "+globalThis.raporFixture.files.size),filename:"rapor.pdf",murid:{nama:"Murid Satu",nis:"123",nisn:"0123456789"}});'
	].join('\n')
};
const mocks = {
	name: 'rapor-test-fixtures',
	enforce: 'pre',
	resolveId(id, importer) {
		if (!importer || id.startsWith('\0')) return;
		const path = id.startsWith('$lib/')
			? resolve(lib, id.slice(5))
			: resolve(dirname(importer), id);
		const key = relative(lib, path).replaceAll('\\', '/').replace(/\.ts$/, '');
		if (Object.hasOwn(fixtures, key)) return '\0fixture:' + key;
	},
	load(id) {
		if (id.startsWith('\0fixture:')) return fixtures[id.slice(9)];
	}
};

test('Grade import, history, report checks and private versions', async (t) => {
	const folder = await mkdtemp(resolve(tmpdir(), 'rapor-check-'));
	const client = createClient({ url: pathToFileURL(resolve(folder, 'fixture.sqlite3')).href });
	const server = await createServer({
		configFile: false,
		envDir: false,
		publicDir: false,
		server: { middlewareMode: true, hmr: false, watch: null },
		plugins: [mocks],
		resolve: { alias: { $lib: lib } },
		optimizeDeps: { noDiscovery: true }
	});
	t.after(async () => {
		await server.close();
		client.close();
		delete globalThis.raporFixture;
		await rm(folder, { recursive: true, force: true, maxRetries: 6, retryDelay: 100 });
	});
	const load = (name) => server.ssrLoadModule('/src/' + name + '.ts');
	const schema = await load('lib/server/db/schema');
	const db = drizzle(client, { schema, casing: 'snake_case' });
	globalThis.raporFixture = { db, files: new Map() };
	const query = async (sql) => (await client.execute(sql)).rows;
	for (const key of [
		'Sekolah',
		'AuthUser',
		'Pegawai',
		'Semester',
		'TahunAjaran',
		'Kelas',
		'Murid',
		'MataPelajaran',
		'TujuanPembelajaran',
		'AsesmenSumatif',
		'AsesmenSumatifTujuan',
		'AsesmenFormatif',
		'KunciNilai',
		'MuridEkstrakurikuler',
		'NilaiEkstrakurikuler',
		'Absensi',
		'CatatanWaliKelas'
	]) {
		const table = getTableConfig(schema['table' + key]);
		const name = (c) => '"' + (c.keyAsName ? toSnakeCase(c.name) : c.name) + '"';
		const columns = table.columns.map(
			(c) => name(c) + ' ' + c.getSQLType() + (c.primary ? ' PRIMARY KEY' : '')
		);
		for (const constraint of table.uniqueConstraints)
			columns.push('UNIQUE(' + constraint.columns.map(name).join(',') + ')');
		await client.execute('CREATE TABLE "' + table.name + '" (' + columns.join(',') + ')');
	}
	await client.executeMultiple(
		[
			'INSERT INTO sekolah(id) VALUES (1),(2)',
			'INSERT INTO auth_user(id) VALUES (1)',
			"INSERT INTO tahun_ajaran(id,sekolah_id,nama) VALUES(1,1,'2026/2027')",
			"INSERT INTO semester(id,tahun_ajaran_id,nama) VALUES(1,1,'Ganjil')",
			"INSERT INTO kelas(id, sekolah_id,semester_id,nama) VALUES(1,1,1,'X RPL')",
			"INSERT INTO murid(id, sekolah_id, semester_id, kelas_id, nama, nis, nisn, agama) VALUES(1,1,1,1,'Murid Satu','123','0123456789','Islam'),(2,1,1,1,'Murid Dua','456','xx','Islam')",
			"INSERT INTO mata_pelajaran(id,kelas_id,nama,kategori,bobot_formatif,bobot_sumatif,bobot_as) VALUES(10,1,'Informatika','intrakurikuler',50,20,30)",
			"INSERT INTO tujuan_pembelajaran(id,mata_pelajaran_id,jenis_asesmen,lingkup_materi,deskripsi,bobot,bobot_tp) VALUES (101,10,'formatif','A','Latihan',1,0),(102,10,'sumatif','B','Ujian',1,0)"
		].join(';\n')
	);
	const portal = await load('lib/server/db/ensure-portal-rapor');
	await portal.ensurePortalRaporSchema();
	const migration = await load('lib/server/db/ensure-rapor-history');
	await migration.ensureRaporHistory();
	const { saveGradeChanges } = await load('lib/server/riwayat-nilai');
	const user = { id: 1, type: 'admin', username: 'penguji' };
	const locals = { user, sekolah: { id: 1 }, activeSemesterId: 1 };
	const options = { sekolahId: 1, semesterId: 1, user, sumber: 'manual' };
	const subject = 10;
	const write = (muridId, score) =>
		saveGradeChanges({
			...options,
			patches: [{ muridId, mapelId: subject, nilai: { nilaiAkhir: score }, tp: { 101: score } }]
		});
	const history = () => query('SELECT * FROM riwayat_nilai ORDER BY id');
	const grades = () => query('SELECT * FROM asesmen_sumatif ORDER BY murid_id');
	const { actions } = await load('routes/(input-nilai)/asesmen-sumatif/+page.server');
	const call = (action, params, context = locals) => {
		const form = new FormData();
		form.set('mapelId', '10');
		for (const [key, values] of Object.entries(params))
			for (const value of [values].flat()) form.append(key, String(value));
		return actions[action]({
			locals: context,
			request: new Request('http://localhost', { method: 'POST', body: form })
		});
	};
	await t.test(
		'Zero is a score, unchanged values are ignored and locked grades are preserved',
		async () => {
			await write(1, 0);
			await write(1, 0);
			assert.equal((await history()).length, 1);
			await client.execute('INSERT INTO kunci_nilai(sekolah_id,mata_pelajaran_id) VALUES(1,10)');
			await assert.rejects(write(1, 44), { status: 403 });
			await client.execute('DELETE FROM kunci_nilai');
			assert.equal((await grades())[0].nilai_akhir, 0);
		}
	);
	const { MATRIX_FIRST_ROW, MATRIX_KEYS_ROW, MATRIX_VERSION } = await load('lib/excel/kolom-nilai');
	const workbook = new ExcelJS.Workbook();
	const sheet = workbook.addWorksheet('Nilai');
	sheet.getCell('A1').value = 'Informatika';
	sheet.getCell('A2').value = 'X RPL';
	sheet.getRow(MATRIX_KEYS_ROW).values = [
		MATRIX_VERSION,
		'nama',
		'F:10:101',
		'na-F',
		'S:10:102',
		'na-S',
		'AS:10:0',
		'na-AS',
		'akhir',
		'revisi'
	];
	sheet.getRow(MATRIX_FIRST_ROW).values = [1, 'Murid Satu', 80, null, 85, null, 90];
	sheet.getRow(MATRIX_FIRST_ROW + 1).values = [2, 'Murid Dua', 70, null, 85, null, 90];
	const file = new File([await workbook.xlsx.writeBuffer()], 'nilai.xlsx', {
		type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
	});
	const importer = await load('routes/api/asesmen-sumatif/import/+server');
	async function upload(token) {
		const body = new FormData();
		body.set('kelas_id', '1');
		body.set('mapel_id', '10');
		body.set('file', file);
		if (token) body.set('konfirmasi', token);
		const res = await importer.POST({
			locals,
			request: new Request('http://localhost', { method: 'POST', body })
		});
		const data = await res.json();
		assert.equal(res.status, 200, JSON.stringify(data));
		return data;
	}
	await t.test(
		'A real Excel file previews without saving and rejects stale confirmation',
		async () => {
			const { preview } = await upload();
			assert.equal(preview.rows.length, 2);
			assert.equal(preview.rows[0].lama, 0);
			assert.equal((await history()).length, 1);
			await write(1, 66);
			await assert.rejects(upload(preview.token), { status: 409 });
			assert.equal((await grades()).length, 1);
			const next = await upload();
			await upload(next.preview.token);
			const values = await grades();
			assert.equal(values.length, 2);
			assert.equal(values[0].sts, 85);
			assert.equal(values[0].sas, 90);
			assert.equal(values[0].nilai_akhir, next.preview.rows[0].baru);
		}
	);
	await t.test('Restore one entry or an entire group without overwriting newer edits', async () => {
		const { list } = await call('riwayatNilai', {});
		assert.equal(list[0].jumlah, 2);
		const kelompok = list[0].kelompok;
		const { rows } = await call('riwayatNilai', { kelompok });
		const ids = rows.map((r) => r.id);
		assert.equal((await call('riwayatNilai', {}, { ...locals, sekolah: { id: 2 } })).status, 403);
		await write(2, 77);
		assert.equal((await call('pulihkanNilai', { kelompok, id: ids })).status, 409);
		assert.equal((await grades())[0].sts, 85);
		const latest = (await history()).at(-1);
		assert.ok((await call('pulihkanNilai', { kelompok: latest.kelompok, id: latest.id })).message);
		assert.ok((await call('pulihkanNilai', { kelompok, id: ids })).message);
		const result = await grades();
		assert.equal(result.length, 1);
		assert.equal(result[0].nilai_akhir, 66);
		assert.deepEqual(
			(await query('SELECT nilai FROM asesmen_sumatif_tujuan')).map((r) => r.nilai),
			[66]
		);
		assert.equal((await history()).at(-1).sumber, 'pulihkan');
	});
	await t.test(
		'Class imports of final scores and mastery flags also preview and restore',
		async () => {
			const { simpanImporNilai } = await load('lib/admin/impor-nilai.server');
			for (const jenis of ['formatif', 'sumatif']) {
				const value = jenis === 'formatif' ? false : 87;
				const data = {
					mapel: [{ id: 10 }],
					baris: [{ masalah: [], muridId: 1, nilai: new Map([[10, value]]) }]
				};
				const apply = (preview, token) =>
					simpanImporNilai(1, 1, jenis, data, { userId: 1, nama: 'Guru' }, null, {
						preview,
						token,
						fileHash: 'test'
					});
				const count = (await history()).length;
				const { comparison } = await apply(true);
				assert.equal(comparison.rows.length, 1);
				assert.equal((await history()).length, count);
				await assert.rejects(apply(false, 'invalid'), { status: 409 });
				assert.equal((await apply(false, comparison.token)).tersimpan, 1);
				if (jenis === 'formatif')
					assert.equal((await query('SELECT * FROM asesmen_formatif')).length, 2);
				else {
					const [value] = await grades();
					assert.equal(value.nilai_akhir, 87);
					assert.equal(value.nilai_revisi, 87);
					assert.equal((await query('SELECT nilai FROM asesmen_sumatif_tujuan'))[0].nilai, 66);
				}
				const last = (await history()).at(-1);
				assert.ok((await call('pulihkanNilai', { kelompok: last.kelompok, id: last.id })).message);
				assert.equal((await query('SELECT * FROM asesmen_formatif')).length, 0);
				assert.equal((await grades())[0].nilai_akhir, 66);
			}
		}
	);
	await t.test(
		'The matrix saves TP, totals and history atomically, even if writing history fails',
		async () => {
			const payload = JSON.stringify([
				{ muridId: 2, mapelId: 10, tpScores: { 101: 80, 102: 85 }, legacySas: 90 }
			]);
			const length = (await history()).length;
			await client.execute(
				"CREATE TRIGGER check_rollback BEFORE INSERT ON riwayat_nilai BEGIN SELECT RAISE(ABORT, 'test rollback'); END"
			);
			try {
				await assert.rejects(call('simpanMatriks', { payload }));
				assert.equal((await history()).length, length);
				assert.equal((await grades()).length, 1);
				assert.equal(
					(await query('SELECT nilai FROM asesmen_sumatif_tujuan WHERE murid_id=2')).length,
					0
				);
			} finally {
				await client.execute('DROP TRIGGER check_rollback');
			}
			const result = await call('simpanMatriks', { payload });
			assert.equal(result.success, true);
			assert.equal((await grades())[1].nilai_akhir, 84);
			const entry = (await history()).at(-1);
			assert.equal(entry.sumber, 'manual');
			assert.ok((await call('pulihkanNilai', { kelompok: entry.kelompok, id: entry.id })).message);
			assert.equal((await grades()).length, 1);
		}
	);
	await t.test('Validation flags bad identity, missing grades and stale classes', async () => {
		const preflight = await load('routes/cetak/rapor/periksa/+server');
		const check = (kelasId) =>
			preflight.POST({
				locals,
				request: new Request('http://localhost', {
					method: 'POST',
					body: JSON.stringify({ kelasId, ids: [1, 2], periode: 'ras' })
				})
			});
		await client.execute('UPDATE asesmen_sumatif SET na_lingkup=0 WHERE murid_id=1');
		const { rows } = await (await check(1)).json();
		assert.match(rows.find((r) => r.id === 1).catatan.join(' '), /Informatika \(S, AS\)/);
		const warnings = rows.find((r) => r.id === 2).catatan.join(' ');
		assert.match(warnings, /NISN/);
		assert.match(warnings, /Nilai kosong.*Informatika/);
		await assert.rejects(check(2), { status: 409 });
		await client.execute(
			"INSERT INTO tujuan_pembelajaran(id,mata_pelajaran_id,jenis_asesmen,deskripsi,lingkup_materi) VALUES(105,10,'formatif','Praktik','C')"
		);
		const partial = (await (await check(1)).json()).rows.find((r) => r.id === 1);
		assert.match(partial.catatan.join(' '), /F terisi 1\/2/);
	});
	await t.test(
		'Republishing and private archiving keep previous bytes and isolate school access',
		async () => {
			const archive = await load('routes/cetak/rapor/arsip/+server');
			const { finalizeReport } = await load('routes/cetak/rapor/finalize.server');
			const event = { locals, url: new URL('http://localhost?murid_id=1&rapor_periode=ras') };
			for (const publish of [true, true, false]) await finalizeReport(event, publish);
			const get = (params = '', context = locals) =>
				archive.GET({
					locals: context,
					setHeaders() {},
					url: new URL('http://localhost?' + params)
				});
			const { items } = await (await get()).json();
			assert.equal(items.length, 3);
			await client.execute("UPDATE kelas SET nama='XI RPL'");
			const [original] = (await (await get()).json()).items;
			assert.equal(original.kelas, 'X RPL');
			assert.equal(original.tahun, '2026/2027');
			assert.equal(items[0].portal, false);
			assert.equal(await (await get('id=1')).text(), '%PDF-1.7 0');
			const [current] = await query('SELECT blob_url FROM portal_rapor_pdf');
			assert.equal(globalThis.raporFixture.files.get(current.blob_url).toString(), '%PDF-1.7 1');
			await assert.rejects(get('id=1', { ...locals, sekolah: { id: 2 } }), { status: 404 });
			await assert.rejects(
				get('', { ...locals, user: { type: 'user', permissions: ['cetak_dokumen'] } }),
				{ status: 403 }
			);
			globalThis.raporFixture.files.set(current.blob_url, Buffer.from('%PDF-1.7 X'));
			await assert.rejects(get('id=2'), { status: 502 });
			(await load('lib/server/db/ensure-helper')).resetEnsuredSchemas();
			await migration.ensureRaporHistory();
			assert.equal((await (await get()).json()).items.length, 3);
			await client.execute('DELETE FROM arsip_rapor WHERE portal=1 AND id=2');
			(await load('lib/server/db/ensure-helper')).resetEnsuredSchemas();
			await migration.ensureRaporHistory();
			assert.equal((await (await get()).json()).items.length, 3);
			await client.execute('DELETE FROM murid WHERE id=1');
			assert.equal((await (await get()).json()).items.length, 3);
			assert.equal(await (await get('id=1')).text(), '%PDF-1.7 0');
		}
	);
});
