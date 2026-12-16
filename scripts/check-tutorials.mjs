// Run with node --test scripts/check-tutorials.mjs. Uses local tutorial media only.
import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import test from 'node:test';
import { createServer } from 'vite';

test('Tutorial links and media', async (t) => {
	const server = await createServer({
		configFile: false,
		envDir: false,
		publicDir: false,
		server: { middlewareMode: true, watch: null, hmr: false, ws: false },
		optimizeDeps: { noDiscovery: true }
	});
	t.after(() => server.close());
	const { videos, tutorialMedia } = await server.ssrLoadModule('/src/lib/tutorial/videos.ts');
	const { tutorialChoices, tutorialHref } = await server.ssrLoadModule(
		'/src/lib/tutorial/navigation.ts'
	);

	await t.test('Guru Pengampu is visible across modules, including Pembina Ekskul', () => {
		assert.equal(videos.guru.label, 'Guru Pengampu');
		for (const activeModul of ['guru', 'wali_kelas', 'admin', 'pembina_eskul']) {
			const choices = tutorialChoices({ activeModul });
			assert.ok(choices.includes('guru'), activeModul);
			if (activeModul === 'pembina_eskul') assert.equal(choices[0], 'ekskul');
		}
	});

	await t.test(
		'Import shortcuts match the active role and AI help is available to each role',
		() => {
			for (const [activeModul, type, guide, title] of [
				['admin', 'admin', 'admin', /murid lewat Excel/i],
				['admin', 'kepala_sekolah', 'bantuan', /Impor nilai/],
				['guru', 'user', 'bantuan', /Impor nilai/],
				['wali_kelas', 'wali_kelas', 'wali', /catatan atau impor/i],
				['pembina_eskul', 'pembina_eskul', 'ekskul', /template Excel/]
			]) {
				const context = { activeModul, user: { type }, canAccessAdmin: activeModul === 'admin' };
				const choices = tutorialChoices(context);
				assert.ok(choices.includes('bantuan') && choices.includes(guide));
				const url = new URL(tutorialHref('/impor', context), 'http://localhost');
				assert.equal(url.searchParams.get('video'), guide);
				assert.match(videos[guide].chapters[Number(url.searchParams.get('bab'))].title, title);
			}
			assert.match(videos.bantuan.chapters[5].title, /AI Assist/);
		}
	);

	for (const [id, tutorial] of Object.entries(videos)) {
		for (const device of ['hp', 'pc']) {
			await t.test(`${id} / ${device} has matching chapters, captions and files`, () => {
				const prefix = 'static' + tutorialMedia(id, device);
				for (const ext of ['jpg', 'mp4']) assert.ok(statSync(prefix + '.' + ext).size > 0);
				const vtt = readFileSync(prefix + '.vtt', 'utf8').replaceAll('\r\n', '\n');
				const starts = tutorial.chapters.map(
					(chapter) => new Date(chapter.at[device] * 1000).toISOString().slice(11, 23) + ' --> '
				);
				assert.equal(tutorial.chapters[0].at[device], 0);
				for (const [i, chapter] of tutorial.chapters.entries()) {
					const from = vtt.indexOf(starts[i]);
					const to = i + 1 < starts.length ? vtt.indexOf(starts[i + 1]) : vtt.length;
					assert.ok(
						from >= 0 && to > from && chapter.at[device] < tutorial.duration[device],
						chapter.title
					);
					const spoken = vtt
						.slice(from, to)
						.split('\n')
						.filter((line) => line && !line.includes(' --> '))
						.join(' ');
					const written = chapter.steps
						.map((step) => (typeof step === 'string' ? step : step[device]))
						.join(' ');
					assert.equal(spoken, written, chapter.title);
				}
			});
		}
	}
});
