import assert from 'node:assert/strict';
import test from 'node:test';
import { tampilanNa } from '../src/lib/tampilan-na.ts';
import {
	BOBOT_MAPEL_AWAL,
	bacaBobotRapor,
	kolomBobotMapel,
	bobotSValid,
	mapelSumatifLama,
	nilaiMerdeka,
	snapshotBobot,
	nilaiFormatifSeragam
} from '../src/lib/penilaian-merdeka.ts';

test('RAS uses S and AS with one final rounding step', () => {
	assert.equal(nilaiMerdeka(78.75, 90, 50), 84.38);
	assert.equal(nilaiMerdeka(80, 78, 70), 79.4);
	assert.equal(nilaiMerdeka(80, 78, 50), 79);
	assert.equal(nilaiMerdeka(90, 90, 33), 90);
});

test('missing results, genuine zeros and optional AS remain distinct', () => {
	assert.equal(nilaiMerdeka(null, 80, 50), null);
	assert.equal(nilaiMerdeka(80, null, 50), null);
	assert.equal(nilaiMerdeka(80, 0, 50), 40);
	assert.equal(nilaiMerdeka(0, 0, 70), 0);
	assert.equal(nilaiMerdeka(80, null, 100), 80);
	assert.equal(nilaiMerdeka(80, 90, 100), 80);
	assert.equal(nilaiMerdeka(0, null, 100), 0);
	assert.equal(nilaiMerdeka(null, null, 100), null);
});

test('invalid weights or scores cannot become grades', () => {
	for (const value of [0, 101, -1, 0.5, NaN, Infinity, '70', null]) {
		assert.equal(bobotSValid(value), false);
		assert.equal(nilaiMerdeka(80, 75, value), null);
	}
	for (const score of [NaN, -1, 101, Infinity]) {
		assert.equal(nilaiMerdeka(80, score, 50), null);
		assert.equal(nilaiMerdeka(score, 75, 100), null);
	}
});

test('the weight save guard is independent of sort order and sensitive to changed scores, revisions and policies', () => {
	const w = { merdeka: true, lingkup: 0, sts: 50, sas: 50 };
	const a = { id: 2, naLingkup: 75, sts: 78.75, sas: 90 };
	const b = { id: 1, naLingkup: null, sts: 0, sas: null };
	const current = snapshotBobot([a, b], w);
	assert.equal(current, snapshotBobot([b, a], w));
	assert.notEqual(current, snapshotBobot([a, { ...b, sas: 0 }], w));
	assert.notEqual(current, snapshotBobot([{ ...a, nilaiRevisi: 90 }, b], w));
	assert.notEqual(current, snapshotBobot([a, b], { ...w, merdeka: false }));
	assert.notEqual(current, snapshotBobot([a, b], { ...w, sts: 70, sas: 30 }));
});

test('review only highlights complete equal F scores for the selected subject', () => {
	const scores = { 11: 84.83, 12: 84.83, 13: 84.83, 14: 85.5, 15: null };
	assert.equal(nilaiFormatifSeragam([11, 12, 13], scores), true);
	assert.equal(nilaiFormatifSeragam([11, 12, 14], scores), false);
	assert.equal(nilaiFormatifSeragam([11, 12, 15], scores), false);
	assert.equal(nilaiFormatifSeragam([11], scores), false);
	assert.equal(nilaiFormatifSeragam([11, 12]), false);
	assert.equal(nilaiFormatifSeragam([11, 12], { 11: 0, 12: 0 }), true);
});

test('empty S stays absent, draft and zero survive, named columns never duplicate an aggregate', () => {
	const rows = [
		{ mapelId: 1, sts: null },
		{ mapelId: 2, sts: 0 },
		{ mapelId: 3, sts: 82 },
		{ mapelId: 4, sts: 74 }
	];
	assert.deepEqual(mapelSumatifLama(rows, new Set([4])), new Set([2, 3]));
	assert.deepEqual(mapelSumatifLama(rows, new Set([4]), [1, 4]), new Set([1, 2, 3]));
	assert.deepEqual(mapelSumatifLama([], new Set()), new Set());
});

test('NA display uses the subject weights once, preserving blanks, zero and raw grades', () => {
	const weights = { lingkup: 50, sts: 20, sas: 30 };
	const values = [80, 85, 90];
	const render = (mode) =>
		['lingkup', 'sts', 'sas'].map((k, i) => tampilanNa(values[i], k, weights, mode));
	assert.deepEqual(render('langsung'), [40, 17, 27]);
	assert.deepEqual(render('akhir'), values);
	assert.equal(tampilanNa(85.5, 'sts', weights, 'langsung'), 17.1);
	assert.equal(tampilanNa(0, 'sts', weights, 'langsung'), 0);
	assert.equal(tampilanNa(null, 'sts', weights, 'langsung'), null);
	assert.equal(tampilanNa(83, 'sts', { lingkup: 0, sts: 70, sas: 30 }, 'langsung'), 58.1);
	assert.equal(tampilanNa(83, 'lingkup', { lingkup: 0, sts: 70, sas: 30 }, 'langsung'), 0);
});

test('report weights require three integers totaling 100 and clear the S-only override', () => {
	const f = new FormData();
	f.set('bobotS', '20');
	f.set('bobotAS', '30');
	assert.equal(bacaBobotRapor(f), null);
	for (const val of ['', '80', '50.5', '-1', '1e2', 'NaN']) {
		f.set('bobotF', val);
		assert.equal(bacaBobotRapor(f), null);
	}
	f.set('bobotF', '50');
	assert.deepEqual(bacaBobotRapor(f), BOBOT_MAPEL_AWAL);
	assert.deepEqual(kolomBobotMapel(BOBOT_MAPEL_AWAL), {
		bobotFormatif: 50,
		bobotSumatif: 20,
		bobotAs: 30,
		bobotSumatifMerdeka: null
	});
	f.set('bobotF', '0');
	f.set('bobotS', '70');
	assert.equal(kolomBobotMapel(bacaBobotRapor(f)).bobotSumatifMerdeka, 70);
});
