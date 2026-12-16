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
		'export const filterMapelDiampu=()=>undefined, canAccessKelas=()=>true, managedWaliKelasIdSet=()=>new Set(), ownedKelasIdSet=()=>new Set();',
	'server/route-utils': 'export const muridAktifDiKelas=()=>undefined;',
	'server/mapel-access':
		'export const bolehAksesMapel=()=>true,needsMapelFilter=()=>false,getAksesMapelUser=()=>{};',
	'server/absen/rapor-ketidakhadiran':
		'export const loadKetidakhadiranSummaryForMurids=()=>new Map();',
	'admin/audit.server': 'export const catatAudit=()=>{};',
	'server/ai': 'export const getAiSettings=()=>globalThis.raporFixture.aiEnabled ? {} : null;',
	'server/ai-assist': [
		'export const formatAiApiError=()=>({status:502});',
		'export function requestAiJson({parse,prompt}) {',
		'globalThis.raporFixture.prompt=prompt;return parse(globalThis.raporFixture.aiResult);}'
	].join('\n'),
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
		'TeknikPenilaian',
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
	async function upload(token, dataFile = file) {
		const body = new FormData();
		body.set('kelas_id', '1');
		body.set('mapel_id', '10');
		body.set('file', dataFile);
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
		'Lingkup review keeps grades unchanged until a complete, current proposal is applied',
		async () => {
			const { lingkupWeightSnapshot, groupFormatifByLingkup } = await load(
				'lib/nilai-sumatif-lingkup'
			);
			const fixture = globalThis.raporFixture;
			const columns = () =>
				db.query.tableTujuanPembelajaran.findMany({ orderBy: (t, { asc }) => asc(t.id) });
			const formatif = async () =>
				(await columns()).filter(
					(row) => row.jenisAsesmen === 'formatif' && row.mataPelajaranId === 10
				);
			const raw = () => query('SELECT * FROM asesmen_sumatif_tujuan ORDER BY id');
			await client.executeMultiple(
				[
					'UPDATE tujuan_pembelajaran SET bobot=100,bobot_tp=70 WHERE id=101',
					"INSERT INTO tujuan_pembelajaran(id,mata_pelajaran_id,jenis_asesmen,lingkup_materi,deskripsi,bobot,bobot_tp) VALUES (106,10,'formatif','D','D1',0,0),(107,10,'formatif','E','E1',0,0),(108,10,'formatif','F','F1',0,0),(109,10,'formatif','G','G1',0,0),(110,10,'as','AS','Ujian akhir',3,0),(111,10,'formatif','A','A2',100,30),(112,11,'formatif','A','Mapel lain',50,0)",
					'UPDATE asesmen_sumatif SET nilai_revisi=89 WHERE murid_id=1',
					'INSERT INTO asesmen_sumatif_tujuan(murid_id,mata_pelajaran_id,tujuan_pembelajaran_id,nilai) VALUES(1,10,105,90)'
				].join(';\n')
			);
			const before = await columns();
			const previous = await grades();
			const scores = await raw();
			const items = await formatif();
			const snapshot = lingkupWeightSnapshot(items);
			assert.equal(lingkupWeightSnapshot([...items].reverse()), snapshot);
			assert.deepEqual(
				groupFormatifByLingkup(items).map((g) => g.bobot),
				[100, 0, 0, 0, 0, 0]
			);
			const ai = () => call('saranBobotLingkup', { snapshot });
			assert.equal((await ai()).status, 400);
			fixture.aiEnabled = true;
			const suggestions = [20, 18, 17, 15, 15, 15].map((bobot, i) => ({
				nomor: i + 1,
				bobot,
				alasan: 'TP ' + i
			}));
			for (const invalid of [
				suggestions.slice(1),
				[...suggestions.slice(1), suggestions[1]],
				suggestions.map((s) => ({ ...s, bobot: 10 })),
				suggestions.map((s, i) => ({ ...s, bobot: [100, 0, 0, 0, 0, 0][i] }))
			]) {
				fixture.aiResult = { saran: invalid };
				assert.equal((await ai()).status, 502);
			}
			fixture.aiResult = { saran: [...suggestions].reverse() };
			const { saran } = await ai();
			assert.deepEqual(
				saran.map((s) => s.tpId),
				[101, 105, 106, 107, 108, 109]
			);
			assert.deepEqual(
				saran.map((s) => s.bobot),
				[20, 18, 17, 15, 15, 15]
			);
			assert.match(fixture.prompt, /Latihan/);
			assert.doesNotMatch(
				fixture.prompt,
				/Murid Satu|Murid Dua|Ujian akhir|Mapel lain|nilai_revisi|bobot_tp/
			);
			const apply = (fields, context) => call('ubahBobotLingkup', { snapshot, ...fields }, context);
			const proposed = Object.fromEntries(saran.map((s) => ['bobot.' + s.tpId, s.bobot]));
			assert.equal((await apply({ reset: 1 }, { ...locals, sekolah: { id: 2 } })).status, 403);
			assert.equal((await apply({ reset: 1, snapshot: 'stale' })).status, 409);
			assert.equal((await apply({ ...proposed, 'bobot.101': 5 })).status, 400);
			assert.equal((await apply({ ...proposed, 'bobot.110': 10 })).status, 400);
			await client.execute('INSERT INTO kunci_nilai(sekolah_id,mata_pelajaran_id) VALUES(1,10)');
			assert.equal((await apply({ reset: 1 })).status, 403);
			assert.equal((await ai()).status, 403);
			await client.execute('DELETE FROM kunci_nilai');
			assert.deepEqual(await columns(), before);
			assert.deepEqual(await grades(), previous);
			assert.ok((await apply(proposed)).success);
			assert.deepEqual(
				(await formatif()).map((t) => t.bobot),
				[20, 18, 17, 15, 15, 15, 20]
			);
			assert.equal((await grades())[0].na_lingkup, 77.37);
			assert.equal((await apply({ reset: 1 })).status, 409);
			assert.equal((await ai()).status, 409);
			assert.ok(
				(await apply({ reset: 1, snapshot: lingkupWeightSnapshot(await formatif()) })).success
			);
			assert.ok(
				groupFormatifByLingkup(await formatif()).every((g) => !g.isManual && g.bobot === 16.67)
			);
			assert.deepEqual(
				(await columns()).map((t) => t.bobot_tp),
				before.map((t) => t.bobot_tp)
			);
			assert.deepEqual(
				(await columns()).filter((t) => [102, 110, 112].includes(t.id)),
				before.filter((t) => [102, 110, 112].includes(t.id))
			);
			assert.equal((await grades())[0].na_lingkup, 78);
			assert.equal((await grades())[0].nilai_akhir, 89);
			assert.deepEqual(await raw(), scores);
		}
	);
	await t.test(
		'STS is optional, respects the selected TP, and keeps real zero distinct from missing',
		async () => {
			const {
				validStsPlan,
				readStsPlan,
				midScores,
				weightedSts,
				defaultStsPlan: plan
			} = await load('lib/penilaian-sts');
			assert.equal(readStsPlan(null), null);
			assert.equal(readStsPlan('not JSON'), undefined);
			assert.equal(validStsPlan({ ...plan, tengah: { ...plan.tengah, uts: 99 } }), false);
			assert.equal(validStsPlan({ ...plan, tpIds: [102, 102] }), false);
			const raw = { naLingkup: 80, sts: 85, sas: 90 };
			assert.equal(weightedSts(raw, plan.tengah), null);
			assert.equal(weightedSts({ ...raw, nilaiUts: 0 }, plan.tengah), 57);
			assert.equal(weightedSts(raw, { lingkup: 0, sts: 70, uts: 0, sas: 30 }), 86.5);
			const cols = {
				formatif: [
					{ id: 101, lingkupMateri: 'A', bobot: 1 },
					{ id: 105, lingkupMateri: 'B', bobot: 1 }
				],
				sumatif: [
					{ id: 102, bobot: 1 },
					{ id: 103, bobot: 1 }
				]
			};
			const scores = midScores(
				{ ...plan, tpIds: [101, 102] },
				{ ...raw, nilaiUts: 90 },
				cols,
				(id) => ({ 101: 70, 102: 80, 103: 90, 105: 90 })[id]
			);
			assert.equal(weightedSts(scores, plan.tengah), 78);
		}
	);
	await t.test(
		'STS activation, matrix, real Excel preview, rollback and deactivation preserve S and grade revisions',
		async () => {
			const { snapshotBobot } = await load('lib/penilaian-merdeka');
			const { sumatifStsPlan, defaultStsPlan } = await load('lib/penilaian-sts');
			const { bobotMapelEfektif, konfigurasiNilaiDariSekolah } = await load(
				'lib/server/nilai-sumatif'
			);
			const weights = async () =>
				bobotMapelEfektif(
					await db.query.tableMataPelajaran.findFirst({ where: (m, { eq }) => eq(m.id, 10) }),
					konfigurasiNilaiDariSekolah(locals.sekolah)
				).bobotAkhir;
			const configure = async (plan) => {
				const rows = await db.query.tableAsesmenSumatif.findMany();
				return call('simpanBobotMapel', {
					konfirmasi: 1,
					bobotF: 50,
					bobotS: 20,
					bobotAS: 30,
					snapshot: snapshotBobot(
						rows.map((g) => ({ ...g, id: g.muridId })),
						await weights()
					),
					...(plan ? { pengaturanSts: JSON.stringify(plan) } : {})
				});
			};
			const matrix = async (exam) =>
				call('simpanMatriks', {
					payload: JSON.stringify([
						{
							muridId: 2,
							mapelId: 10,
							tpScores: { 101: 70, 105: 90, 102: 80, 110: 85 },
							nilaiUts: exam
						}
					])
				});
			assert.equal((await matrix(90)).status, 409);
			assert.equal((await configure({ ...defaultStsPlan, tpIds: [102, 112] })).status, 409);
			const on = await configure({ ...defaultStsPlan, tpIds: [101, 102] });
			assert.equal(on.success, true, JSON.stringify(on));
			assert.equal((await grades())[0].nilai_akhir, 89);
			assert.equal((await matrix(undefined)).status, 409);
			assert.equal((await matrix(101)).status, 400);
			assert.equal((await matrix(90)).success, true);
			const row = async () => (await grades()).find((g) => g.murid_id === 2);
			assert.equal((await row()).nilai_akhir_rts, 78);
			assert.equal((await row()).sts, 80);
			assert.equal((await configure(sumatifStsPlan)).success, true);
			assert.equal((await row()).nilai_akhir, 82.5);
			assert.equal((await row()).nilai_akhir_rts, 83);
			const { kelompokTemplateKelas } = await load('lib/excel/kolom-nilai');
			const { fillTemplate } = await load('lib/excel/template');
			const goals = await db.query.tableTujuanPembelajaran.findMany();
			const makeBook = async (config, score, s) => {
				const doc = new ExcelJS.Workbook();
				fillTemplate(doc, {
					mapelName: 'Informatika',
					kelasName: 'X RPL',
					modeNa: 'langsung',
					kelompok: kelompokTemplateKelas(goals, [10]),
					bobot: config,
					daftarMurid: [
						{
							nama: 'Murid Dua',
							mapelId: 10,
							nilaiUts: score,
							tpScores: { 101: 70, 105: 90, 102: s, 110: 85 }
						}
					]
				});
				const sheet = doc.getWorksheet('Nilai');
				const keys = sheet.getRow(MATRIX_KEYS_ROW).values;
				assert.equal(keys.includes('uts'), !!config.pengaturanSts);
				assert.equal(keys.includes('rts'), !!config.pengaturanSts);
				if (config.pengaturanSts) {
					const result = sheet.getRow(MATRIX_FIRST_ROW).getCell(keys.indexOf('rts'));
					assert.match(result.formula, /COUNT\(.+\)=2/);
					assert.ok(
						result.formula.includes(
							sheet.getRow(MATRIX_FIRST_ROW).getCell(keys.indexOf('uts')).address
						)
					);
				}
				if (config.pengaturanSts)
					assert.match(
						sheet.getRow(MATRIX_FIRST_ROW).getCell(keys.indexOf('akhir')).formula,
						/COUNT\(.+\)=3/
					);
				return new File([await doc.xlsx.writeBuffer()], 'nilai.xlsx', { type: file.type });
			};
			const excel = await makeBook(await weights(), 0, 80);
			const preview = await upload(null, excel);
			assert.equal((await row()).nilai_uts, 90);
			assert.equal(preview.preview.rows[0].baru, 73.5);
			await upload(preview.preview.token, excel);
			assert.equal((await row()).nilai_uts, 0);
			assert.equal((await row()).nilai_akhir_rts, 56);
			const entry = (await history()).at(-1);
			assert.ok((await call('pulihkanNilai', { kelompok: entry.kelompok, id: entry.id })).message);
			assert.equal((await row()).nilai_uts, 90);
			const oldBook = await makeBook({ lingkup: 50, sts: 20, sas: 30 }, null, 81);
			const oldPreview = await upload(null, oldBook);
			await upload(oldPreview.preview.token, oldBook);
			assert.equal((await row()).nilai_uts, 90);
			assert.equal((await row()).sts, 81);
			assert.equal((await configure(null)).success, true);
			assert.equal((await row()).nilai_uts, 90);
			assert.equal((await row()).nilai_akhir, 81.7);
			assert.equal((await grades())[0].nilai_akhir, 89);
		}
	);
	await t.test(
		'School operators can apply STS only to eligible subjects in their own active semester',
		async () => {
			const { actions } = await load('routes/(admin)/master-data/bobot/+page.server');
			const { defaultStsPlan, sumatifStsPlan } = await load('lib/penilaian-sts');
			const apply = (plan, type = 'admin', semesterId = 1) => {
				const form = new FormData();
				form.set('semesterId', String(semesterId));
				form.set('pengaturanSts', JSON.stringify(plan));
				return actions.simpanBobot({
					locals: { ...locals, user: { ...user, type } },
					request: { formData: async () => form }
				});
			};
			await client.executeMultiple(
				[
					"INSERT INTO kelas(id,sekolah_id,semester_id,nama) VALUES (2,2,1,'Sekolah lain'),(3,1,2,'Semester lain')",
					"INSERT INTO mata_pelajaran(id,kelas_id,nama,kategori,bobot_formatif,bobot_sumatif,bobot_as) VALUES (20,1,'A','intrakurikuler',60,20,20),(21,1,'B','intrakurikuler',50,20,30),(22,2,'C','intrakurikuler',50,20,30),(23,3,'D','intrakurikuler',50,20,30),(24,1,'E','ekstrakurikuler',50,20,30)",
					'INSERT INTO kunci_nilai(sekolah_id,mata_pelajaran_id) VALUES (1,21)'
				].join(';\n')
			);
			const before = await grades();
			assert.equal((await apply(defaultStsPlan, 'user')).status, 403);
			assert.equal((await apply(defaultStsPlan, 'admin', 2)).status, 400);
			assert.equal((await apply({ ...defaultStsPlan, tpIds: [101] })).status, 400);
			assert.equal(
				(await apply({ ...defaultStsPlan, tengah: { lingkup: 40, sts: 20, uts: 10 } })).status,
				400
			);
			assert.match((await apply(defaultStsPlan)).message, /1 mapel/);
			assert.match((await apply(sumatifStsPlan)).message, /0 mapel/);
			const applied = await query(
				'SELECT id,bobot_formatif,pengaturan_sts FROM mata_pelajaran WHERE pengaturan_sts IS NOT NULL'
			);
			assert.deepEqual(
				applied.map((r) => r.id),
				[20]
			);
			assert.equal(applied[0].bobot_formatif, 60);
			assert.deepEqual(JSON.parse(applied[0].pengaturan_sts), defaultStsPlan);
			assert.deepEqual(await grades(), before);
		}
	);
	await t.test('Only formative observations accept scores without a description', async () => {
		const { isObservasiFormatif, sembunyikanDeskripsiTp } = await load('lib/rapor-modes');
		assert.equal(isObservasiFormatif('formatif', { nama: ' Observasi ' }), true);
		assert.equal(isObservasiFormatif('formatif', { singkatan: 'ob' }), true);
		assert.equal(isObservasiFormatif('formatif', null), false);
		assert.equal(isObservasiFormatif('as', { singkatan: 'OB' }), false);
		assert.equal(isObservasiFormatif('sumatif', { nama: 'Observasi' }), false);
		assert.equal(
			sembunyikanDeskripsiTp({ jenisAsesmen: 'sumatif', deskripsiDiRapor: false }),
			false
		);
		assert.equal(
			sembunyikanDeskripsiTp({ jenisAsesmen: 'formatif', deskripsiDiRapor: null }),
			false
		);
		await client.execute(
			"INSERT INTO teknik_penilaian(id,sekolah_id,nama,singkatan) VALUES(1,1,'Observasi','OB'),(2,1,'Praktik','PR'),(3,2,'Observasi','OB')"
		);
		const params = { jenisAsesmen: 'formatif', teknikPenilaianId: 1, deskripsi: ' ' };
		for (const other of [
			{ jenisAsesmen: 'sumatif' },
			{ teknikPenilaianId: 2 },
			{ teknikPenilaianId: 3 }
		]) {
			assert.equal((await call('tambahKolom', { ...params, ...other })).status, 400);
		}
		const { id, success } = await call('tambahKolom', params);
		assert.equal(success, true);
		const column = () =>
			db.query.tableTujuanPembelajaran.findFirst({ where: (t, { eq }) => eq(t.id, id) });
		assert.equal((await column()).deskripsi, 'Observasi');
		assert.equal(sembunyikanDeskripsiTp(await column()), true);
		assert.equal((await call('tambahKolom', { ...params, deskripsiDiRapor: 1 })).status, 400);
		assert.equal((await call('ubahKolom', { id, deskripsiDiRapor: 'x' })).status, 400);
		assert.equal((await call('ubahKolom', { id, deskripsi: 'Sikap saat diskusi' })).success, true);
		assert.equal((await column()).deskripsi, 'Sikap saat diskusi');
		assert.equal(sembunyikanDeskripsiTp(await column()), true);
		const scoresBefore = await grades();
		assert.equal((await call('ubahKolom', { id, deskripsiDiRapor: 1 })).success, true);
		assert.equal(sembunyikanDeskripsiTp(await column()), false);
		assert.equal((await call('ubahKolom', { id, deskripsi: '' })).status, 400);
		assert.equal((await call('ubahKolom', { id, deskripsiDiRapor: 0 })).success, true);
		assert.equal(sembunyikanDeskripsiTp(await column()), true);
		assert.deepEqual(await grades(), scoresBefore);
		assert.equal((await call('ubahKolom', { id, deskripsi: '' })).success, true);
		assert.equal((await column()).deskripsi, 'Observasi');
		const visible = await call('tambahKolom', {
			...params,
			deskripsi: 'Presentasi',
			deskripsiDiRapor: 1
		});
		const other = await db.query.tableTujuanPembelajaran.findFirst({
			where: (t, { eq }) => eq(t.id, visible.id)
		});
		assert.equal(other.deskripsiDiRapor, true);
		assert.equal((await column()).deskripsiDiRapor, false);
		assert.equal((await call('ubahKolom', { id: 102, deskripsiDiRapor: 0 })).status, 400);
	});
	await t.test(
		'Login recommendations use only teaching text and apply after explicit review',
		async () => {
			const { detectCharacterObservations } = await load('lib/server/observasi-rapor');
			const fixture = globalThis.raporFixture;
			fixture.aiEnabled = true;
			fixture.aiResult = { karakter: [1] };
			const item = {
				lingkup: 'Diskusi',
				deskripsi: 'Menghormati rekan',
				kelas: 'Kelas A',
				pengampu: 'Nama Guru',
				id: 87654
			};
			const duplicate = { ...item, id: 98765 };
			const review = await detectCharacterObservations(1, [item, duplicate]);
			assert.equal(review.source, 'ai');
			assert.deepEqual(review.items, [item, duplicate]);
			assert.doesNotMatch(fixture.prompt, /Kelas A|Nama Guru|87654|98765/);
			assert.equal(fixture.prompt.split(item.deskripsi).length, 2);
			fixture.aiResult = { karakter: [-1] };
			const fallback = await detectCharacterObservations(1, [
				{ ...item, deskripsi: 'Tanggung jawab saat diskusi' },
				{ ...item, deskripsi: 'Menyajikan data dalam grafik' }
			]);
			assert.equal(fallback.source, 'local');
			assert.equal(fallback.items.length, 1);
			fixture.aiEnabled = false;
			const { POST } = await load('routes/api/observasi-rapor/+server');
			const request = (items, ctx = locals) =>
				POST({
					locals: ctx,
					request: {
						json: async () => ({
							action: items ? 'sembunyikan' : 'periksa',
							items,
							sekolahId: 1,
							semesterId: 1
						})
					}
				});
			await client.executeMultiple(
				[
					"INSERT INTO tujuan_pembelajaran(id,mata_pelajaran_id,jenis_asesmen,teknik_penilaian_id,lingkup_materi,deskripsi,deskripsi_di_rapor) VALUES (211,20,'formatif',1,'A','Kejujuran',1),(212,20,'formatif',1,'B','Sopan santun',0),(213,20,'sumatif',1,'C','Kedisiplinan',1),(214,21,'formatif',1,'D','Tanggung jawab',1),(215,22,'formatif',1,'E','Tanggung jawab',1),(216,23,'formatif',1,'F','Tanggung jawab',1),(217,20,'formatif',1,'G','Disiplin',1)",
					'INSERT OR IGNORE INTO kunci_nilai(sekolah_id,mata_pelajaran_id) VALUES(1,21)'
				].join(';')
			);
			const list = async () => (await (await request()).json()).items;
			const candidates = await list();
			assert.deepEqual(
				candidates.map((i) => i.id),
				[211, 217]
			);
			const before = await grades();
			await client.execute(
				"UPDATE tujuan_pembelajaran SET deskripsi='Kejujuran saat belajar' WHERE id=211"
			);
			await assert.rejects(request(candidates), { status: 409 });
			const current = await list();
			assert.equal(current.length, 2);
			await assert.rejects(request(current, { ...locals, impersonator: user }), { status: 403 });
			await assert.rejects(request(current, { ...locals, activeSemesterId: 2 }), { status: 409 });
			await client.execute('INSERT INTO kunci_nilai(sekolah_id,mata_pelajaran_id) VALUES(1,20)');
			await assert.rejects(request(current), { status: 409 });
			await client.execute('DELETE FROM kunci_nilai WHERE mata_pelajaran_id=20');
			assert.equal((await (await request([current[0]])).json()).saved, 1);
			assert.deepEqual(
				(await list()).map((i) => i.id),
				[217]
			);
			assert.deepEqual(await grades(), before);
		}
	);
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
