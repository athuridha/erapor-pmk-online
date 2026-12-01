import assert from 'node:assert/strict';
import test from 'node:test';
import {
	composeNamaKelas,
	defaultFaseUntukTingkat,
	parseKomponenKelas,
	tingkatOptionsForJenjang
} from '../src/lib/tingkat.ts';

test('composeNamaKelas combines tingkat, jurusan code, and optional suffix cleanly', () => {
	assert.equal(
		composeNamaKelas({ tingkat: 'x', kodeJurusan: 'rpl', namaTambahan: '1' }),
		'X RPL 1'
	);
	assert.equal(composeNamaKelas({ tingkat: 'XI', kodeJurusan: 'mp', namaTambahan: '' }), 'XI MP');
	assert.equal(
		composeNamaKelas({ tingkat: 'XII', kodeJurusan: 'TKR', namaTambahan: '3' }),
		'XII TKR 3'
	);
	assert.equal(composeNamaKelas({ tingkat: 'X', kodeJurusan: '', namaTambahan: 'A' }), 'X A');
	assert.equal(
		composeNamaKelas({ tingkat: 'X', kodeJurusan: 'tjkt', namaTambahan: '  2  ' }),
		'X TJKT 2'
	);
});

test('parseKomponenKelas round-trips all 20 existing SMK Pratama Mulya class names', () => {
	const knownKodes = ['RPL', 'MP', 'TKR', 'TSM'];
	const existingClasses = [
		'X MP',
		'X RPL 1',
		'X RPL 2',
		'X RPL 3',
		'X TKR 1',
		'X TKR 2',
		'X TSM',
		'XI MP',
		'XI RPL 1',
		'XI RPL 2',
		'XI TKR 1',
		'XI TKR 2',
		'XI TSM',
		'XII MP',
		'XII RPL 1',
		'XII RPL 2',
		'XII TKR 1',
		'XII TKR 2',
		'XII TKR 3',
		'XII TSM'
	];

	for (const namaKelas of existingClasses) {
		const parsed = parseKomponenKelas(namaKelas, knownKodes);
		assert.ok(['X', 'XI', 'XII'].includes(parsed.tingkat), `expected tingkat for ${namaKelas}`);
		assert.ok(knownKodes.includes(parsed.kodeJurusan), `expected jurusan for ${namaKelas}`);
		const rebuilt = composeNamaKelas({
			tingkat: parsed.tingkat,
			kodeJurusan: parsed.kodeJurusan,
			namaTambahan: parsed.namaTambahan
		});
		assert.equal(rebuilt, namaKelas);
	}
});

test('parseKomponenKelas supports multi-word or unknown codes and trailing suffixes', () => {
	assert.deepEqual(parseKomponenKelas('X RPL 1 A', ['RPL']), {
		tingkat: 'X',
		kodeJurusan: 'RPL',
		namaTambahan: '1 A'
	});
	assert.deepEqual(parseKomponenKelas('X A', ['RPL']), {
		tingkat: 'X',
		kodeJurusan: '',
		namaTambahan: 'A'
	});
	assert.deepEqual(parseKomponenKelas('XI TKJ 2'), {
		tingkat: 'XI',
		kodeJurusan: 'TKJ',
		namaTambahan: '2'
	});
});

test('defaultFaseUntukTingkat and tingkatOptionsForJenjang match SMK rules', () => {
	assert.equal(defaultFaseUntukTingkat('X'), 'Fase E');
	assert.equal(defaultFaseUntukTingkat('XI'), 'Fase F');
	assert.equal(defaultFaseUntukTingkat('XII'), 'Fase F');
	assert.deepEqual(tingkatOptionsForJenjang('smk'), ['X', 'XI', 'XII']);
	assert.deepEqual(tingkatOptionsForJenjang('sma'), ['X', 'XI', 'XII']);
});
