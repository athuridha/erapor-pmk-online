import { createClient } from '@libsql/client';

const BATCH_SIZE = 100;

const START_DATE = {
	'2020/2021': '2020-07-13',
	'2021/2022': '2021-07-19',
	'2022/2023': '2022-07-18',
	'2023/2024': '2023-07-17',
	'2024/2025': '2024-07-15',
	'2025/2026': '2025-07-14',
	'2026/2027': '2026-07-13'
};

function parseArgs(argv) {
	let apply = false;
	for (const a of argv) {
		if (a === '--apply') apply = true;
		else if (a === '--dry-run') apply = false;
	}
	return { apply };
}

function getTingkat(kelasNama) {
	return String(kelasNama ?? '')
		.trim()
		.split(/\s+/)[0]
		.toUpperCase();
}

function inferStartDate(firstTa, firstTingkat) {
	if (firstTa === '2022/2023' && firstTingkat === 'XI') {
		return START_DATE['2021/2022'];
	}
	if (firstTa === '2022/2023' && firstTingkat === 'XII') {
		return START_DATE['2020/2021'];
	}
	return START_DATE[firstTa] ?? '';
}

function inferCohortLabel(firstTa, firstTingkat) {
	if (firstTa === '2022/2023' && firstTingkat === 'XI') {
		return 'Mulai X 2021/2022 (via XI 22/23)';
	}
	if (firstTa === '2022/2023' && firstTingkat === 'XII') {
		return 'Mulai X 2020/2021 (via XII 22/23)';
	}
	if (firstTingkat === 'X') {
		return `Mulai X ${firstTa}`;
	}
	return `Masuk ${firstTingkat} ${firstTa}`;
}

function resolveCurrentBucket(list) {
	const r26 =
		list.find((r) => r.ta === '2026/2027' && r.tipe === 'ganjil') ??
		list.find((r) => r.ta === '2026/2027');
	if (r26) {
		if (r26.status === 'keluar') return 'Keluar (2026/2027)';
		if (r26.status === 'pindah') return 'Pindah (2026/2027)';
		return `Kelas ${getTingkat(r26.kelas)} (2026/2027)`;
	}
	const hasLulus = list.some((r) => r.status === 'lulus');
	if (hasLulus) return 'Lulus (Alumni)';
	return 'Tidak Lanjut / Lainnya';
}

async function runBatched(client, stmts) {
	for (let i = 0; i < stmts.length; i += BATCH_SIZE) {
		const chunk = stmts.slice(i, i + BATCH_SIZE);
		await client.batch(chunk, 'write');
	}
}

async function main() {
	const { apply } = parseArgs(process.argv.slice(2));
	const url = (process.env.TURSO_DATABASE_URL ?? '').trim();
	const authToken = (process.env.TURSO_AUTH_TOKEN ?? '').trim();
	if (!url) {
		throw new Error('TURSO_DATABASE_URL belum tersedia. Jalankan dengan: node --env-file=.env ...');
	}

	console.log(`Mode    : ${apply ? 'APPLY (TULIS KE DB)' : 'DRY-RUN (SIMULASI)'}`);
	console.log(`Database: ${url}`);

	const client = createClient({ url, authToken: authToken || undefined });
	const sekRes = await client.execute('SELECT id, nama FROM sekolah ORDER BY id LIMIT 1');
	const sekolahId = Number(sekRes.rows[0]?.id ?? 0);
	if (!sekolahId) throw new Error('Data sekolah tidak ditemukan di database.');

	const rowsRes = await client.execute({
		sql: `SELECT m.id, m.nis, m.nisn, m.nama, m.status, m.tanggal_masuk,
		             k.nama AS kelas, s.tipe, ta.nama AS ta
		      FROM murid m
		      JOIN kelas k ON k.id = m.kelas_id
		      JOIN semester s ON s.id = m.semester_id
		      JOIN tahun_ajaran ta ON ta.id = s.tahun_ajaran_id
		      WHERE m.sekolah_id = ?
		      ORDER BY ta.nama ASC, CASE WHEN s.tipe = 'ganjil' THEN 1 ELSE 2 END ASC, m.id ASC`,
		args: [sekolahId]
	});

	const byIdentity = new Map();
	for (const r of rowsRes.rows) {
		const identity = String(r.nisn ?? '').trim() || String(r.nis ?? '').trim();
		if (!identity) continue;
		if (!byIdentity.has(identity)) byIdentity.set(identity, []);
		byIdentity.get(identity).push({
			id: Number(r.id),
			nis: String(r.nis ?? '').trim(),
			nisn: String(r.nisn ?? '').trim(),
			nama: String(r.nama ?? '').trim(),
			status: String(r.status ?? 'aktif'),
			tanggalMasuk: String(r.tanggal_masuk ?? '').trim(),
			kelas: String(r.kelas ?? '').trim(),
			tipe: String(r.tipe ?? ''),
			ta: String(r.ta ?? '')
		});
	}

	const now = new Date().toISOString();
	const updates = [];
	const matrix = new Map();
	let preservedManual = 0;

	for (const list of byIdentity.values()) {
		const first = list[0];
		const firstTingkat = getTingkat(first.kelas);
		const manualRow = list.find((r) => r.tanggalMasuk !== '');
		let resolvedTanggal;
		if (manualRow) {
			resolvedTanggal = manualRow.tanggalMasuk;
			preservedManual += 1;
		} else {
			resolvedTanggal = inferStartDate(first.ta, firstTingkat);
		}

		const cohortLabel = inferCohortLabel(first.ta, firstTingkat);
		const currentBucket = resolveCurrentBucket(list);
		const matrixKey = `${cohortLabel} -> ${currentBucket}`;
		matrix.set(matrixKey, (matrix.get(matrixKey) ?? 0) + 1);

		if (resolvedTanggal) {
			for (const r of list) {
				if (!r.tanggalMasuk) {
					updates.push({
						sql: 'UPDATE murid SET tanggal_masuk = ?, updated_at = ? WHERE id = ?',
						args: [resolvedTanggal, now, r.id]
					});
				}
			}
		}
	}

	console.log(`Total murid unik   : ${byIdentity.size} (${rowsRes.rows.length} baris semester)`);
	console.log(`Tanggal manual ada : ${preservedManual} murid (dipertahankan)`);
	console.log(`Baris akan diisi   : ${updates.length} baris murid dengan tanggal_masuk kosong`);
	console.log('\n--- Sebaran Angkatan Awal -> Posisi Sekarang ---');
	for (const [label, count] of [...matrix.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
		console.log(`  ${label}: ${count}`);
	}

	if (!apply) {
		console.log('\nDry-run selesai. Jalankan dengan --apply untuk memperbarui database.');
		return;
	}

	await runBatched(client, updates);

	const emptyCheck = await client.execute({
		sql: `SELECT COUNT(*) AS n FROM murid WHERE sekolah_id = ? AND (tanggal_masuk IS NULL OR tanggal_masuk = '')`,
		args: [sekolahId]
	});
	console.log(
		`\nPembaruan selesai! Baris murid dengan tanggal_masuk kosong tersisa: ${emptyCheck.rows[0]?.n}`
	);
}

main().catch((err) => {
	console.error('[sync-angkatan-murid] GAGAL:', err?.message || err);
	process.exit(1);
});
