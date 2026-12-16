<script lang="ts">
	import { tick } from 'svelte';
	import Icon from '$lib/components/icon.svelte';
	import { tutorialMedia, videos, type Device, type VideoId } from '$lib/tutorial/videos';

	let { id, start, device }: { id: VideoId; start: number; device: Device } = $props();
	const video = $derived(videos[id]);
	const media = $derived(tutorialMedia(id, device));
	let player: HTMLVideoElement;
	let list: HTMLDivElement;
	let started = $state(false);
	let failed = $state(false);
	let elapsed = $state<number>();
	let query = $state('');
	const search = $derived(query.trim().toLocaleLowerCase('id'));
	const chapters = $derived(
		video.chapters.map((chapter, index) => ({
			...chapter,
			index,
			at: chapter.at[device],
			steps: chapter.steps.map((step) => (typeof step === 'string' ? step : step[device]))
		}))
	);
	const shown = $derived(
		chapters.filter(({ title, menu, steps }) =>
			[title, menu, ...steps].join(' ').toLocaleLowerCase('id').includes(search)
		)
	);
	const active = $derived.by(() => {
		if (elapsed === undefined) return start;
		for (let i = chapters.length - 1; i > 0; i--) {
			if (elapsed >= chapters[i].at) return i;
		}
		return 0;
	});

	export function getChapter() {
		return active;
	}

	function clock(seconds: number) {
		const whole = Math.floor(seconds);
		return Math.floor(whole / 60) + ':' + String(whole % 60).padStart(2, '0');
	}

	async function play(index: number) {
		const at = chapters[index].at;
		if (failed) player.load();
		failed = false;
		started = true;
		elapsed = at;
		try {
			player.currentTime = at;
			await player.play();
		} catch (error) {
			if (error instanceof DOMException && error.name === 'AbortError') return;
			started = false;
			failed = true;
		}
	}

	export function playChapter(index: number) {
		void play(index);
		const bounds = player.getBoundingClientRect();
		if (bounds.top < 0 || bounds.bottom > window.innerHeight) {
			player.scrollIntoView({ block: 'center' });
		}
	}

	// Scroll only the chapter rail, keeping the video still on small screens.
	$effect(() => {
		const index = active;
		if (search) return;
		void tick().then(() => {
			const row = list?.children[index] as HTMLElement | undefined;
			if (!row) return;
			const top = row.offsetTop;
			if (top < list.scrollTop) list.scrollTop = top;
			else if (top + row.offsetHeight > list.scrollTop + list.clientHeight) {
				list.scrollTop = top + row.offsetHeight - list.clientHeight;
			}
		});
	});
</script>

<div class="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(18rem,32%)] xl:gap-5">
	<div
		class="min-w-0 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xs dark:border-zinc-800 dark:bg-zinc-900"
	>
		<select
			class="select h-11 w-full min-w-0 rounded-none border-0 bg-white text-sm font-semibold text-slate-800 shadow-none lg:hidden dark:bg-zinc-900 dark:text-zinc-100"
			aria-label="Pilih bab video"
			value={active}
			onchange={(event) => playChapter(Number(event.currentTarget.value))}
		>
			{#each chapters as chapter (chapter.index)}
				<option value={chapter.index}
					>{chapter.index + 1}/{chapters.length} · {chapter.title}</option
				>
			{/each}
		</select>
		<div class="tutorial-body" class:portrait={device === 'hp'}>
			<div class="flex min-w-0 items-center justify-center bg-slate-950">
				<div
					class="relative {device === 'hp'
						? 'aspect-[396/800] w-full max-w-[min(22rem,38svh)]'
						: 'aspect-[8/5] w-full'}"
				>
					<video
						bind:this={player}
						class="block h-full w-full"
						controls={started}
						playsinline
						preload={start ? 'metadata' : 'none'}
						poster={start ? undefined : media + '.jpg'}
						src={media + '.mp4' + (start ? '#t=' + chapters[start].at : '')}
						aria-label={video.title + ' ' + device.toUpperCase()}
						ontimeupdate={() => {
							if (started) elapsed = player.currentTime;
						}}
						onerror={() => {
							failed = true;
							started = false;
						}}
					>
						<track kind="captions" src={media + '.vtt'} srclang="id" label="Indonesia" />
					</video>
					{#if !started}
						<button
							type="button"
							class="group absolute inset-0 flex items-center justify-center focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-white"
							aria-label={`Putar ${video.title} mulai ${clock(chapters[active].at)}`}
							onclick={() => playChapter(active)}
						>
							<span
								class="absolute bottom-[21%] inline-flex max-w-[95%] items-center gap-2 rounded-full bg-slate-950/95 py-2 pr-4 pl-2 text-xs font-medium text-white shadow-lg ring-2 ring-white/80 transition-transform group-hover:scale-105 sm:text-sm"
							>
								<span
									class="flex size-8 shrink-0 items-center justify-center rounded-full bg-white text-blue-700 sm:size-9"
									><Icon name="play" class="ml-0.5 size-4 fill-current" /></span
								>
								<span class="tabular-nums"
									>{failed
										? 'Coba putar lagi'
										: active
											? `Putar dari ${clock(chapters[active].at)}`
											: `Putar · ${clock(video.duration[device])}`}</span
								>
							</span>
						</button>
					{/if}
				</div>
			</div>
			<div class="min-w-0">
				{#if failed}
					<p role="alert" class="px-4 pt-3 text-sm text-red-700 dark:text-red-400">
						Video gagal diputar. Coba lagi atau unduh video untuk menontonnya di perangkat Anda.
					</p>
				{/if}
				<div class="flex min-h-20 flex-wrap items-center justify-between gap-3 p-4 sm:px-5">
					<div>
						<p class="text-xs font-medium text-slate-500 dark:text-zinc-400">
							{video.label} · {device.toUpperCase()} · Bab {active + 1} dari {chapters.length}
						</p>
						<h2 class="mt-1 text-base font-semibold leading-snug text-slate-900 dark:text-zinc-100">
							{chapters[active].title}
						</h2>
					</div>
					<div class="flex shrink-0 gap-1.5">
						{#each [-1, 1] as direction (direction)}
							{@const next = active + direction}
							{@const label = direction === 1 ? 'Bab berikutnya' : 'Bab sebelumnya'}
							<button
								type="button"
								class="inline-flex size-10 items-center justify-center rounded-lg border border-slate-200 text-slate-700 enabled:hover:bg-slate-50 disabled:opacity-40 dark:border-zinc-700 dark:text-zinc-200 dark:enabled:hover:bg-zinc-800"
								disabled={!chapters[next]}
								aria-disabled={!chapters[next]}
								aria-label={label}
								title={label}
								onclick={() => playChapter(next)}
							>
								<Icon name={direction === 1 ? 'right' : 'left'} class="size-5" />
							</button>
						{/each}
					</div>
				</div>
				<ol
					class="space-y-2 px-4 pb-5 text-sm leading-relaxed text-slate-700 sm:px-5 dark:text-zinc-300"
				>
					{#each chapters[active].steps as step, idx (idx)}
						<li class="flex gap-3">
							<span
								aria-hidden="true"
								class="font-semibold tabular-nums text-blue-700 dark:text-blue-400">{idx + 1}.</span
							><span>{step}</span>
						</li>
					{/each}
				</ol>
			</div>
		</div>
	</div>

	<section aria-label="Daftar bab" class="relative min-w-0 self-stretch">
		<div
			class="flex max-h-[26rem] flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xs lg:absolute lg:inset-0 lg:max-h-none dark:border-zinc-800 dark:bg-zinc-900"
		>
			<div class="space-y-3 border-b border-slate-200 p-4 dark:border-zinc-800">
				<div class="flex items-center justify-between gap-2">
					<h2 class="text-base font-semibold text-slate-900 dark:text-zinc-100">Daftar bab</h2>
					<span class="text-xs text-slate-500 dark:text-zinc-400" aria-live="polite">
						{search ? `${shown.length} hasil` : `${chapters.length} bab`}
					</span>
				</div>
				<label
					class="flex h-10 items-center gap-2 rounded-lg border border-slate-200 px-3 text-slate-500 focus-within:border-blue-500 focus-within:ring-2 focus-within:ring-blue-500/15 dark:border-zinc-700 dark:text-zinc-400"
				>
					<Icon name="search" class="size-4 shrink-0" />
					<input
						type="search"
						class="w-full min-w-0 bg-transparent text-sm text-slate-900 outline-none placeholder:text-slate-500 dark:text-zinc-100 dark:placeholder:text-zinc-400"
						aria-label="Cari bab atau menu"
						placeholder="Cari bab atau menu"
						bind:value={query}
					/>
				</label>
			</div>
			<div bind:this={list} class="relative min-h-0 overflow-y-auto overscroll-contain">
				{#each shown as chapter (chapter.index)}
					{@const current = active === chapter.index}
					<button
						type="button"
						class="flex min-h-16 w-full items-center gap-3 border-l-[3px] py-3 pr-4 pl-3 text-left text-sm transition-colors focus-visible:-outline-offset-2 {current
							? 'border-blue-600 bg-blue-50 text-blue-800 dark:border-blue-400 dark:bg-blue-950/45 dark:text-blue-300'
							: 'border-transparent text-slate-800 hover:bg-slate-50 dark:text-zinc-200 dark:hover:bg-zinc-800'}"
						aria-current={current ? 'step' : undefined}
						onclick={() => playChapter(chapter.index)}
					>
						<span
							class="w-5 shrink-0 text-center text-xs tabular-nums {current
								? ''
								: 'text-slate-500 dark:text-zinc-400'}"
						>
							{#if current}
								<Icon name="play" class="mx-auto size-3.5 fill-current" />
							{:else}
								{String(chapter.index + 1).padStart(2, '0')}
							{/if}
						</span>
						<span class="min-w-0 flex-1">
							<span class="block font-medium leading-snug">{chapter.title}</span>
							<span class="mt-0.5 block text-xs text-slate-500 dark:text-zinc-400"
								>{chapter.menu}</span
							>
						</span>
						<span
							class="shrink-0 text-xs tabular-nums {current
								? ''
								: 'text-slate-500 dark:text-zinc-400'}"
						>
							{clock(chapter.at)}
						</span>
					</button>
				{:else}
					<div class="space-y-2 p-5 text-center text-sm text-slate-600 dark:text-zinc-300">
						<p>Bab tidak ditemukan.</p>
						<button
							type="button"
							class="font-medium text-blue-700 dark:text-blue-400"
							onclick={() => (query = '')}>Hapus pencarian</button
						>
					</div>
				{/each}
			</div>
		</div>
	</section>
</div>

<style>
	.tutorial-body {
		container-type: inline-size;
	}
	.portrait {
		display: grid;
	}
	@container (min-width: 36rem) {
		.portrait > div:first-child {
			grid-column: 1;
			grid-row: 1;
			width: min(22rem, 33dvh);
		}
		.portrait > div:last-child {
			grid-column: 2;
			grid-row: 1;
		}
	}
</style>
