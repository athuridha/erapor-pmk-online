<script lang="ts">
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import Icon from '$lib/components/icon.svelte';
	import { importTutorial } from '$lib/tutorial/navigation';
	import { tutorialMedia, videos, type Device, type VideoId } from '$lib/tutorial/videos';
	import Player from './player.svelte';

	let { choices, params }: { choices: VideoId[]; params: URLSearchParams } = $props();
	let player = $state<Player>();
	let detected = $state<Device>();
	// Keep the same video when a phone rotates during playback.
	onMount(() => {
		detected = window.matchMedia('(max-width: 767px), (pointer: coarse) and (max-height: 540px)')
			.matches
			? 'hp'
			: 'pc';
	});
	const requestedDevice = $derived(params.get('perangkat'));
	const device = $derived(
		requestedDevice === 'hp' || requestedDevice === 'pc' ? requestedDevice : detected
	);
	const requested = $derived(choices.find((id) => id === params.get('video')));
	const selected = $derived(requested ?? choices[0]);
	const video = $derived(videos[selected]);
	const chapter = $derived(Number(params.get('bab')));
	const start = $derived(
		requested && Number.isInteger(chapter) && video.chapters[chapter] ? chapter : 0
	);
	const excel = $derived(importTutorial(selected));
	const ai = { id: 'bantuan', chapter: 5 } as const;
	const devices: Device[] = ['hp', 'pc'];

	function openShortcut(event: MouseEvent, target: { id: VideoId; chapter: number }) {
		if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
		if (player && target.id === selected && target.chapter === start) {
			event.preventDefault();
			player.playChapter(start);
		}
	}

	function link(id: VideoId, index = 0, mode = device) {
		const query = new URLSearchParams({ video: id, bab: String(index) });
		if (mode) query.set('perangkat', mode);
		return '/tutorial?' + query;
	}

	function switchDevice(mode: Device) {
		if (mode !== device) {
			void goto(link(selected, player?.getChapter() ?? start, mode), {
				noScroll: true,
				keepFocus: true
			});
		}
	}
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
			href={tutorialMedia(selected, device ?? 'pc') + '.mp4'}
			download={`Panduan e-Rapor - ${video.title} - ${device?.toUpperCase() ?? 'PC'}.mp4`}
			aria-label={`Unduh video ${video.title} ${device?.toUpperCase() ?? 'PC'}`}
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
				href={link(id)}
				aria-current={id === selected ? 'page' : undefined}
				data-sveltekit-noscroll
				data-sveltekit-keepfocus
			>
				{videos[id].label}
			</a>
		{/each}
	</nav>
	<div class="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
		<div class="min-w-0 flex-1 md:hidden">
			<select
				class="select h-12 w-full min-w-0 rounded-xl border-slate-200 bg-white text-sm font-medium text-slate-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
				aria-label="Pilih panduan"
				value={selected}
				onchange={(event) => goto(link(event.currentTarget.value as VideoId), { noScroll: true })}
			>
				{#each choices as id (id)}
					<option value={id}>{videos[id].label}</option>
				{/each}
			</select>
		</div>

		<div
			class="inline-flex rounded-xl border border-slate-200 bg-slate-100 p-1 dark:border-zinc-700 dark:bg-zinc-950"
			role="group"
			aria-label="Tampilan tutorial"
		>
			{#each devices as mode (mode)}
				<button
					type="button"
					onclick={() => switchDevice(mode)}
					aria-pressed={device === mode}
					class="min-h-10 rounded-lg px-3.5 text-sm font-semibold transition-colors sm:px-5 {device ===
					mode
						? 'bg-white text-blue-700 shadow-sm dark:bg-zinc-800 dark:text-blue-300'
						: 'text-slate-600 hover:text-blue-700 dark:text-zinc-400'}">{mode.toUpperCase()}</button
				>
			{/each}
		</div>
		<div
			class="flex basis-full flex-wrap items-center justify-between gap-x-2 text-sm text-slate-600 sm:justify-start sm:gap-x-4 md:basis-auto dark:text-zinc-300"
		>
			<span>Bingung<span class="hidden sm:inline"> mengisi data satu per satu</span>?</span>
			<a
				href={link(excel.id, excel.chapter)}
				onclick={(event) => openShortcut(event, excel)}
				data-sveltekit-noscroll
				class="inline-flex min-h-10 items-center gap-1.5 font-semibold text-blue-700 hover:underline dark:text-blue-400"
				><Icon name="import" class="size-4" />Impor Excel</a
			>
			<a
				href={link(ai.id, ai.chapter)}
				onclick={(event) => openShortcut(event, ai)}
				data-sveltekit-noscroll
				class="inline-flex min-h-10 items-center gap-1.5 font-semibold text-blue-700 hover:underline dark:text-blue-400"
				><Icon name="sparkles" class="size-4" />AI Assist</a
			>
		</div>
	</div>

	{#if device}
		{#key selected + '-' + start + '-' + device}
			<Player bind:this={player} id={selected} {start} {device} />
		{/key}
	{/if}
</section>
