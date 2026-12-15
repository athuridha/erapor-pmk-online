import assert from 'node:assert/strict';
import test from 'node:test';
import {
	computeLingkupWeightedAverage,
	parseTpWeights,
	tpShares
} from '../src/lib/nilai-sumatif-lingkup.ts';
import { planTpSync } from '../src/lib/server/tp-sync-plan.ts';
import { missingTeacherProfileFields } from '../src/lib/profile.ts';

const columns = (weights, lingkupMateri = 'A', bobot = 0) =>
	weights.map((bobotTp, index) => ({ id: index + 1, lingkupMateri, bobot, bobotTp }));
const parse = (...values) => parseTpWeights(values.map((value, i) => ({ id: i + 1, value })));
const score = (items, values) => computeLingkupWeightedAverage(items, (id) => values[id - 1]);

test('automatic TP weights preserve legacy grades, including zero and missing scores', () => {
	for (const weights of [
		[undefined, undefined, undefined],
		[0, 0, 0]
	]) {
		const items = columns(weights);
		assert.equal(score(items, [70, 100, 50]), 73.33);
		assert.equal(score(items, [0, 80, null]), 40);
		assert.equal(score(items, [null, undefined, null]), null);
	}
	assert.deepEqual([...parse('', '', '').weights.values()], [0, 0, 0]);
});

test('automatic TPs share the remainder only within their own group', () => {
	const items = columns([0, 50, 0], 'A', 60);
	assert.deepEqual([...tpShares(items).values()], [25, 50, 25]);
	assert.equal(score(items, [70, 100, 50]), 80);
	assert.equal(score(items, [0, 100, null]), 66.67);
	assert.equal(score(items, [70, null, 50]), 60);
	const other = { id: 4, lingkupMateri: 'B', bobot: 40, bobotTp: 0 };
	assert.equal(score([...items, other], [70, 100, 50, 90]), 84);
	assert.equal(score([...items, other], [null, null, null, 90]), 90);
});

test('manual percentages accept decimal commas, reject invalid values and duplicate TP ids', () => {
	assert.deepEqual([...parse('15,25', '84.75').weights.values()], [15.25, 84.75]);
	assert.equal(score(columns([20, 30, 50]), [0, 50, 100]), 65);
	for (const bad of ['0', '-1', '100.01', '1e1', '0.009', 'abc', '100']) {
		assert.ok(parse(bad, '').error);
	}
	assert.ok(parse('20', '70').error);
	assert.ok(parse('99', '5', '').error);
	assert.ok(
		parseTpWeights([
			{ id: 1, value: '' },
			{ id: 1, value: '' }
		]).error
	);
});

test('adding or deleting a TP never drops a scored column from the average', () => {
	assert.equal(score(columns([60, 40, 0]), [100, 0, 60]), 60);
	assert.equal(score(columns([60, 0, 0, 0]), [100, 0, 0, 0]), 60);
	assert.equal(score(columns([30, 20]), [100, 0]), 60);
	assert.equal(score(columns([25]), [90]), 90);
});

test('TP sync copies the weight even if the description is unchanged', () => {
	const item = { ...columns([45])[0], deskripsi: 'Tujuan', jenisAsesmen: 'formatif' };
	const plan = planTpSync({
		sourceTPs: [item],
		existingTargetTPs: [{ ...item, id: 2, bobotTp: 0 }],
		usedTpIds: new Set([2]),
		mode: 'replace',
		baseEpochMs: 0
	});
	assert.equal(plan.toUpdate[0].values.bobotTp, 45);
});

test('Guru Tetap Yayasan counts as a completed employment status in teacher profiles', () => {
	const user = {
		type: 'user',
		pegawaiId: 1,
		tempatLahir: 'Karawang',
		tanggalLahir: '1990-01-01',
		jenisKelamin: 'L',
		ijazah: 'S1',
		tahunIjazah: 2012,
		statusKepegawaian: 'Guru Tetap Yayasan'
	};
	assert.deepEqual(missingTeacherProfileFields(user), []);
	assert.deepEqual(missingTeacherProfileFields({ ...user, statusKepegawaian: 'GTY' }), []);
	assert.deepEqual(missingTeacherProfileFields({ ...user, statusKepegawaian: null }), [
		'Status kepegawaian'
	]);
});
