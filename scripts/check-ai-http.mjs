import assert from 'node:assert/strict';
import test from 'node:test';
import { parseAiHttpBody, parseJsonFromModelText } from '../src/lib/server/ai-http.ts';

test('parseAiHttpBody parses JSON with trailing Codzy data: [DONE] marker', () => {
	const raw =
		'{"id":"gen-1","choices":[{"index":0,"message":{"role":"assistant","content":"{\\"lingkupMateri\\":[{\\"nama\\":\\"Jaringan\\",\\"tujuanPembelajaran\\":[\\"menjelaskan topologi jaringan\\"]}]}"}}]}\n\ndata: [DONE]\n\n';
	const parsed = parseAiHttpBody(raw);
	assert.equal(
		parsed.choices[0].message.content,
		'{"lingkupMateri":[{"nama":"Jaringan","tujuanPembelajaran":["menjelaskan topologi jaringan"]}]}'
	);
});

test('parseAiHttpBody reassembles SSE streaming delta chunks', () => {
	const sse = [
		'data: {"id":"1","choices":[{"delta":{"content":"{\\"lingkupMateri\\":"}}]}',
		'data: {"id":"1","choices":[{"delta":{"content":"[{\\"nama\\":\\"Basis Data\\",\\"tujuanPembelajaran\\":[\\"merancang skema tabel\\"]}]}"}}]}',
		'data: [DONE]'
	].join('\n\n');
	const parsed = parseAiHttpBody(sse);
	const modelObj = parseJsonFromModelText(parsed.choices[0].message.content);
	assert.equal(modelObj.lingkupMateri[0].nama, 'Basis Data');
	assert.deepEqual(modelObj.lingkupMateri[0].tujuanPembelajaran, ['merancang skema tabel']);
});

test('parseJsonFromModelText strips <think> tags and code fences', () => {
	const raw =
		'<think>Mari susun TP sesuai taksonomi SOLO.</think>\n```json\n{"lingkupMateri":[{"nama":"Algoritma","tujuanPembelajaran":["menyusun pseudocode sederhana",]}]}\n```';
	const obj = parseJsonFromModelText(raw);
	assert.equal(obj.lingkupMateri[0].nama, 'Algoritma');
});
