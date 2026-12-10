#!/usr/bin/env node
/**
 * Audit efisiensi pembacaan Cloudflare D1.
 *
 * Menjawab tiga pertanyaan yang dibutuhkan sebelum menyetel index:
 *   1. Berapa baris di tiap tabel?
 *   2. Index apa saja yang sudah ada?
 *   3. Query mana yang masih `SCAN` (menyapu tabel) alih-alih `SEARCH ... USING INDEX`?
 *
 * Jalankan setelah limit baca D1 reset (00:00 UTC / 07:00 WIB), karena skrip ini
 * membaca database.
 *
 *   node scripts/audit-d1.mjs
 *   node scripts/audit-d1.mjs --sql "SELECT ..."     # EXPLAIN satu query kustom
 *
 * Kredensial dibaca dari .env lewat CLOUDFLARE_API_URL + CLOUDFLARE_API_TOKEN,
 * sama seperti aplikasi. Skrip ini hanya membaca (EXPLAIN tidak mengeksekusi
 * query), kecuali `--sql` yang tetap di-EXPLAIN, bukan dijalankan.
 */

import fs from 'node:fs';
import path from 'node:path';

function loadEnv() {
	const envPath = path.resolve(process.cwd(), '.env');
	if (!fs.existsSync(envPath)) return;
	for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
		const m = line.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*)\s*$/);
		if (!m) continue;
		let val = m[2] ?? '';
		if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
			val = val.slice(1, -1);
		}
		if (!process.env[m[1]]) process.env[m[1]] = val;
	}
}

loadEnv();

const URL_ENDPOINT = (process.env.CLOUDFLARE_API_URL || '').trim();
const TOKEN = (process.env.CLOUDFLARE_API_TOKEN || '').trim();

if (!URL_ENDPOINT || !TOKEN) {
	console.error('CLOUDFLARE_API_URL / CLOUDFLARE_API_TOKEN belum diset di .env');
	process.exit(1);
}

async function query(sql, params = []) {
	const res = await fetch(URL_ENDPOINT, {
		method: 'POST',
		headers: { 'content-type': 'application/json', authorization: `Bearer ${TOKEN}` },
		body: JSON.stringify({ sql, params })
	});
	const text = await res.text();
	if (!res.ok) throw new Error(`D1 HTTP ${res.status}: ${text}`);
	const data = JSON.parse(text);
	if (data.errors?.length) throw new Error(`D1: ${JSON.stringify(data.errors)}`);
	return data.result?.results ?? data.result?.[0]?.results ?? [];
}

/** Query berat yang dipakai halaman-halaman pemakan jatah. */
const QUERY_PANTAU = [
	{
		nama: 'dashboard: rekap satu kelas',
		sql: `SELECT murid_id, peringkat, nilai_rata_rata FROM rekap_murid WHERE kelas_id = ? AND semester_id = ? AND sekolah_id = ?`,
		params: [1, 1, 1]
	},
	{
		nama: 'dashboard: ringkasan kelas',
		sql: `SELECT kelas_id, nilai_terisi, nilai_diharapkan FROM rekap_kelas WHERE sekolah_id = ? AND semester_id = ?`,
		params: [1, 1]
	},
	{
		nama: 'legger: nilai satu kelas',
		sql: `SELECT murid_id, mata_pelajaran_id, nilai_akhir FROM asesmen_sumatif WHERE murid_id IN (?)`,
		params: [1]
	},
	{
		nama: 'presensi harian: murid + tanggal',
		sql: `SELECT murid_id, keterangan FROM ketidakhadiran_harian WHERE murid_id IN (?) AND tanggal = ?`,
		params: [1, '2026-01-01']
	},
	{
		nama: 'presensi: absensi dalam rentang',
		sql: `SELECT murid_id FROM absensi WHERE murid_id IN (?) AND waktu >= ? AND waktu <= ?`,
		params: [1, '2026-01-01', '2026-01-31']
	},
	{
		nama: 'daftar murid satu kelas',
		sql: `SELECT id, nama FROM murid WHERE sekolah_id = ? AND kelas_id = ? AND status IN ('aktif','lulus') AND belum_ada_kelas = 0 ORDER BY nama`,
		params: [1, 1]
	},
	{
		nama: 'mapel satu kelas',
		sql: `SELECT id, nama FROM mata_pelajaran WHERE kelas_id = ? AND kategori = 'intrakurikuler'`,
		params: [1]
	},
	{
		nama: 'guru pengampu satu kelas',
		sql: `SELECT auth_user_id FROM auth_user_mata_pelajaran WHERE mata_pelajaran_id IN (?)`,
		params: [1]
	}
];

function verdict(planRows) {
	const text = planRows.map((row) => String(row.detail ?? '')).join('\n');
	const scans = text.split('\n').filter((line) => /\bSCAN\b/.test(line) && !/USING/.test(line));
	const searches = text.split('\n').filter((line) => /SEARCH/.test(line));
	return { text, scans, searches };
}

async function main() {
	const customIndex = process.argv.indexOf('--sql');
	if (customIndex !== -1) {
		const sql = process.argv[customIndex + 1];
		if (!sql) {
			console.error('Pakai: --sql "SELECT ..."');
			process.exit(1);
		}
		const plan = await query(`EXPLAIN QUERY PLAN ${sql}`);
		console.log(plan.map((row) => row.detail).join('\n'));
		return;
	}

	if (process.env.D1_LIMIT_BLOCKED === '1') {
		console.error(
			'Jatah baca D1 masih habis. Tunggu reset 00:00 UTC (07:00 WIB), lalu jalankan ulang.'
		);
		process.exit(2);
	}

	console.log('=== 1. Baris per tabel ===');
	const tabel = await query(
		`SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name`
	);
	const hasil = [];
	for (const { name } of tabel) {
		try {
			const rows = await query(`SELECT COUNT(*) AS c FROM "${name}"`);
			hasil.push({ tabel: name, baris: Number(rows[0]?.c ?? 0) });
		} catch (err) {
			const message = String(err.message);
			if (/exceeded D1.?s free tier daily row read limit/i.test(message)) {
				console.error(
					'\nJatah baca D1 untuk hari ini sudah habis (batas akun 5 juta baris).\n' +
						'Reset pada 00:00 UTC (07:00 WIB). Jalankan ulang skrip ini setelah itu.\n' +
						'Tidak ada data yang hilang — hanya pembacaan yang ditolak hari ini.'
				);
				process.exit(2);
			}
			hasil.push({ tabel: name, baris: -1, catatan: message.slice(0, 80) });
		}
	}
	hasil.sort((a, b) => b.baris - a.baris);
	for (const row of hasil) {
		console.log(
			`${String(row.baris).padStart(8)}  ${row.tabel}${row.catatan ? `  (!) ${row.catatan}` : ''}`
		);
	}

	console.log('\n=== 2. Index terpasang ===');
	const indexRows = await query(
		`SELECT name, tbl_name, sql FROM sqlite_master WHERE type='index' AND sql IS NOT NULL ORDER BY tbl_name, name`
	);
	for (const row of indexRows) {
		console.log(`[${row.tbl_name}] ${row.name}`);
	}

	console.log('\n=== 3. EXPLAIN QUERY PLAN (query halaman berat) ===');
	let bermasalah = 0;
	for (const item of QUERY_PANTAU) {
		const plan = await query(`EXPLAIN QUERY PLAN ${item.sql}`, item.params);
		const { text, scans, searches } = verdict(plan);
		const status = scans.length > 0 ? 'SCAN  (!)' : searches.length > 0 ? 'ok' : '?';
		if (scans.length > 0) bermasalah += 1;
		console.log(`\n--- ${item.nama}: ${status}`);
		for (const line of text.split('\n')) console.log(`    ${line}`);
	}

	console.log(
		`\n=== Ringkasan: ${bermasalah}/${QUERY_PANTAU.length} query masih menyapu tabel (SCAN) ===`
	);
	if (bermasalah > 0) {
		console.log('Tambahkan index komposit untuk pola filter query di atas, lalu ukur ulang.');
	}
}

main().catch((err) => {
	console.error('Audit gagal:', err.message);
	process.exit(1);
});
