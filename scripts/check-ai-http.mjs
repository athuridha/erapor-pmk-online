import assert from 'node:assert/strict';
import test from 'node:test';
import { enqueueAi } from '../src/lib/server/ai-queue.ts';
import {
	parseAiHttpBody,
	parseJsonFromModelText,
	readAiResponseJson
} from '../src/lib/server/ai-http.ts';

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

test('a provider DONE marker terminates reading even if HTTP stays open', async () => {
	let cancelled = false;
	const response = new Response(
		new ReadableStream({
			start(controller) {
				const encode = new TextEncoder();
				controller.enqueue(
					encode.encode(
						'data: {"choices":[{"delta":{"content":"ok"},"finish_reason":"length"}]}\n\ndata: [DO'
					)
				);
				controller.enqueue(encode.encode('NE]\n\n'));
			},
			cancel() {
				cancelled = true;
			}
		})
	);
	const data = await readAiResponseJson(response);
	assert.equal(data.choices[0].message.content, 'ok');
	assert.equal(data.choices[0].finish_reason, 'length');
	assert.equal(cancelled, true);
});

test('a usage-only event never replaces an earlier complete message', () => {
	const data = parseAiHttpBody(
		'data: {"choices":[{"message":{"content":"complete"}}]}\n\ndata: {"choices":[],"usage":{"completion_tokens":8192}}\n\ndata: [DONE]'
	);
	assert.equal(data.choices[0].message.content, 'complete');
});

test('aborting a queued generation prevents any call to the provider', async () => {
	const ctrl = new AbortController();
	let release;
	const lane = 'test-cancel';
	const first = enqueueAi(
		lane,
		() =>
			new Promise((resolve) => {
				release = resolve;
			})
	);
	let called = false;
	const blocked = enqueueAi(
		lane,
		async () => {
			called = true;
		},
		ctrl.signal
	);
	ctrl.abort();
	await assert.rejects(blocked, { name: 'AbortError' });
	release();
	await first;
	assert.equal(called, false);
});
