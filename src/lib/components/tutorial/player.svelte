<script lang="ts">
	import { tick } from 'svelte';
	import Icon from '$lib/components/icon.svelte';
	import { videos, type VideoId } from '$lib/tutorial/videos';

	let { id, start }: { id: VideoId; start: number } = $props();
	const video = $derived(videos[id]);
	const media = $derived(`/media/tutorial/${id}`);
	let player: HTMLVideoElement;
	let list: HTMLDivElement;
	let started = $state(false);
	let failed = $state(false);
	let elapsed = $state<number>();
	let query = $state('');
	const search = $derived(query.trim().toLocaleLowerCase('id'));
	const chapters = $derived(video.chapters.map((chapter, index) => ({ ...chapter, index })));
	// The video numbers only the lessons between its opening and closing scenes.
	const lessonCount = $derived(chapters.length - 2);
	const shown = $derived(
		chapters.filter(({ title, menu }) =>
			`${title} ${menu}`.toLocaleLowerCase('id').includes(search)
		)
	);
	const active = $derived.by(() => {
		if (elapsed === undefined) return start;
		for (let i = chapters.length - 1; i > 0; i--) {
			if (elapsed >= chapters[i].at) return i;
		}
		return 0;
	});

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
		player.currentTime = at;
		try {
			await player.play();
		} catch (error) {
			if (error instanceof DOMException && error.name === 'AbortError') return;
			started = false;
			failed = true;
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
		<div class="relative aspect-video bg-slate-950">
			<video
				bind:this={player}
				class="block h-full w-full"
				controls={started}
				playsinline
				preload="none"
				poster={media + '.jpg'}
				src={media + '.mp4'}
				aria-label={video.title}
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
					onclick={() => play(active)}
				>
					<span
						class="ml-[8%] flex size-11 items-center justify-center rounded-full bg-white text-blue-700 shadow-lg ring-4 ring-white/25 transition-transform group-hover:scale-105 sm:size-16"
					>
						<Icon name="play" class="ml-1 size-5 fill-current sm:size-7" />
					</span>
					<span
						class="absolute inset-x-0 bottom-0 flex h-[13%] min-h-8 items-center justify-between gap-2 bg-[#061827] px-4 text-xs font-medium text-white sm:px-5 sm:text-sm"
					>
						<span
							>{failed
								? 'Coba putar lagi'
								: active
									? `Putar dari ${clock(chapters[active].at)}`
									: 'Putar video'}</span
						>
						<span class="tabular-nums">{clock(video.duration)}</span>
					</span>
				</button>
			{/if}
		</div>
		{#if failed}
			<p role="alert" class="px-4 pt-3 text-sm text-red-700 dark:text-red-400">
				Video gagal diputar. Coba lagi atau unduh video untuk menontonnya di perangkat Anda.
			</p>
		{/if}
		<div class="flex min-h-20 items-center justify-between gap-3 p-4 sm:px-5">
			<div>
				<p class="text-xs font-medium text-slate-500 dark:text-zinc-400">
					{video.label}
					{#if active > 0 && active <= lessonCount}
						· Bab {active} dari {lessonCount}
					{:else if active > lessonCount}
						· Ringkasan
					{/if}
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
						onclick={() => play(next)}
					>
						<Icon name={direction === 1 ? 'right' : 'left'} class="size-5" />
					</button>
				{/each}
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
						{search ? `${shown.length} hasil` : `${lessonCount} bab`}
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
						onclick={() => play(chapter.index)}
					>
						<span
							class="w-5 shrink-0 text-center text-xs tabular-nums {current
								? ''
								: 'text-slate-500 dark:text-zinc-400'}"
						>
							{#if current}
								<Icon name="play" class="mx-auto size-3.5 fill-current" />
							{:else if chapter.index === 0 || chapter.index > lessonCount}
								<Icon name="book-open" class="mx-auto size-3.5" />
							{:else}
								{String(chapter.index).padStart(2, '0')}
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
