<script lang="ts">
	import { goto } from '$app/navigation';
	import Icon from '$lib/components/icon.svelte';
	import { videos, type VideoId } from '$lib/tutorial/videos';
	import Player from './player.svelte';

	let { choices, params }: { choices: VideoId[]; params: URLSearchParams } = $props();
	const requested = $derived(choices.find((id) => id === params.get('video')));
	const selected = $derived(requested ?? choices[0]);
	const video = $derived(videos[selected]);
	const chapter = $derived(Number(params.get('bab')));
	const start = $derived(
		requested && Number.isInteger(chapter) && video.chapters[chapter] ? chapter : 0
	);
</script>

<section class="space-y-4 sm:space-y-5" aria-labelledby="tutorial-title">
	<div class="flex items-center justify-between gap-3">
		<h1
			id="tutorial-title"
			class="text-xl font-semibold tracking-tight text-slate-900 sm:text-2xl dark:text-zinc-100"
		>
			Panduan e-Rapor
		</h1>
		<a
			class="inline-flex min-h-10 shrink-0 items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 text-sm font-medium text-slate-700 shadow-2xs transition hover:border-blue-300 hover:text-blue-700 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:text-blue-400"
			href={`/media/tutorial/${selected}.mp4`}
			download={`Panduan e-Rapor - ${video.title}.mp4`}
			aria-label={`Unduh video ${video.title}`}
		>
			<Icon name="download" class="h-4 w-4" />
			<span class="sm:hidden">Unduh</span>
			<span class="hidden sm:inline">Unduh video</span>
		</a>
	</div>

	<nav
		aria-label="Pilih panduan"
		class="hidden flex-wrap gap-x-5 border-b border-slate-200 md:flex dark:border-zinc-800"
	>
		{#each choices as id (id)}
			<a
				class="inline-flex min-h-11 items-center whitespace-nowrap border-b-2 px-0.5 text-sm font-medium transition-colors {id ===
				selected
					? 'border-blue-600 text-blue-700 dark:border-blue-400 dark:text-blue-400'
					: 'border-transparent text-slate-600 hover:border-slate-300 hover:text-slate-900 dark:text-zinc-400 dark:hover:text-zinc-100'}"
				href={`/tutorial?video=${id}`}
				aria-current={id === selected ? 'page' : undefined}
				data-sveltekit-noscroll
				data-sveltekit-keepfocus
			>
				{videos[id].label}
			</a>
		{/each}
	</nav>
	<div class="md:hidden">
		<select
			class="select w-full rounded-lg border-slate-200 bg-white text-sm font-medium text-slate-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
			aria-label="Pilih panduan"
			value={selected}
			onchange={(event) => goto(`/tutorial?video=${event.currentTarget.value}`, { noScroll: true })}
		>
			{#each choices as id (id)}
				<option value={id}>{videos[id].title}</option>
			{/each}
		</select>
	</div>

	{#key selected + '-' + start}
		<Player id={selected} {start} />
	{/key}
</section>
