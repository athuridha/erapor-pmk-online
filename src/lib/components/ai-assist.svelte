<script lang="ts">
	import { onDestroy, tick } from 'svelte';
	import { goto } from '$app/navigation';
	import { useAgent, type AgentAction } from '$lib/ai-agent';
	import Icon from './icon.svelte';
	import {
		cleanGuideText,
		currentGuidePage,
		guideQuestions,
		moduleNames,
		type GuidePage,
		type GuideTurn,
		type GuideAnswer
	} from '$lib/ai-guide';

	let {
		getGuideMenu,
		moduleId,
		pathname,
		videoHref
	}: {
		getGuideMenu: () => GuidePage[];
		moduleId: keyof typeof moduleNames;
		pathname: string;
		videoHref: string;
	} = $props();

	let dialog = $state<HTMLDialogElement>();
	let conversation = $state<HTMLDivElement>();
	let composer = $state<HTMLTextAreaElement>();
	let openedAt = $state<string | null>(null);
	let pages = $state<GuidePage[]>([]);
	let turns = $state<GuideTurn[]>([]);
	let draft = $state('');
	let pending = $state('');
	let problem = $state('');
	let active: AbortController | undefined;
	const current = $derived(currentGuidePage(pages, pathname));
	const questions = $derived(guideQuestions(current));

	$effect(() => {
		if (openedAt !== null && openedAt !== pathname) dialog?.close();
	});
	onDestroy(() => active?.abort());

	async function bottom() {
		await tick();
		if (conversation) conversation.scrollTop = conversation.scrollHeight;
	}

	async function show() {
		pages = getGuideMenu();
		problem = '';
		search = '';
		openedAt = pathname;
		await tick();
		dialog?.showModal();
		if (turns.length) await bottom();
		if (window.matchMedia('(pointer:fine)').matches) composer?.focus();
	}

	function stop() {
		active?.abort();
		active = undefined;
		if (pending) draft = pending;
		pending = '';
	}

	function clear() {
		stop();
		draft = '';
		problem = '';
		turns = [];
	}

	async function ask(text: string) {
		const question = cleanGuideText(text);
		if (!question || pending || navigating) return;
		draft = '';
		pending = question;
		problem = '';
		const controller = new AbortController();
		active = controller;
		const timer = setTimeout(() => controller.abort(), 75000);
		void bottom();
		try {
			const response = await fetch('/api/ai/assist', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				signal: controller.signal,
				body: JSON.stringify({
					module: moduleId,
					current: current?.path,
					paths: [...new Set(pages.map((p) => p.path))],
					question,
					previous: turns.at(-1)?.reply.topic
				})
			});
			const data = await response.json().catch(() => null);
			if (active !== controller) return;
			if (
				!response.ok ||
				!data?.answer ||
				!Array.isArray(data.steps) ||
				!Array.isArray(data.links)
			) {
				problem =
					response.status === 401 || response.redirected
						? 'Sesi berakhir. Masuk kembali untuk bertanya.'
						: 'Pertanyaan belum terjawab. Periksa koneksi lalu kirim ulang.';
				draft = question;
				return;
			}
			turns = [...turns.slice(-19), { question, reply: data as GuideAnswer }];
		} catch {
			if (active !== controller) return;
			problem = controller.signal.aborted
				? 'Waktu tunggu habis. Kirim ulang atau buka video tutorial.'
				: 'Tidak dapat terhubung. Periksa koneksi lalu kirim ulang.';
			draft = question;
		} finally {
			clearTimeout(timer);
			if (active === controller) {
				active = undefined;
				pending = '';
				await tick();
				const last = conversation?.querySelector('[data-last]');
				if (last) last.scrollIntoView({ block: 'start' });
				else void bottom();
			}
		}
	}

	const agent = useAgent();
	const actions = $derived(openedAt === null ? [] : agent.actions());
	let search = $state('');
	let navigating = $state(false);
	const matches = $derived(
		pages.filter((p) => menuPath(p).toLowerCase().includes(search.trim().toLowerCase()))
	);

	function menuPath(item: GuidePage) {
		return [moduleNames[item.moduleId ?? moduleId], item.group, item.title]
			.filter(Boolean)
			.join(' › ');
	}

	function targetFor(turn: GuideTurn) {
		const path = turn.reply.target ?? turn.reply.links[0];
		const options = pages.filter((p) => p.path === path);
		const requested = /\bmodul (?:wali|walas)/i.test(turn.question)
			? 'wali_kelas'
			: /\b(?:modul |mode )?(admin|operator)\b/i.test(turn.question)
				? 'admin'
				: /\bmodul guru/i.test(turn.question)
					? 'guru'
					: null;
		const preferred = options.find((p) => p.moduleId === requested);
		if (preferred) return preferred;
		if (
			path === '/cetak' &&
			(turn.reply.topic === 'arsip' ||
				turn.reply.topic === 'cek-rapor' ||
				/\b(rapor|raport|piagam|biodata|transkrip|induk)\b/i.test(turn.question)) &&
			!/jurnal|unggulan/i.test(turn.question)
		) {
			return (
				options.find((p) => p.moduleId === 'wali_kelas' || p.moduleId === 'admin') ?? options[0]
			);
		}
		return options[0];
	}

	async function navigate(item: GuidePage) {
		if (navigating || pending) return;
		const next = getGuideMenu().find((p) => p.path === item.path && p.moduleId === item.moduleId);
		if (next && next.path === pathname && next.moduleId === moduleId) {
			dialog?.close();
			return;
		}
		if (!next || agent.isDirty()) {
			problem = next
				? 'Simpan atau batalkan perubahan di halaman ini sebelum berpindah.'
				: 'Akses menu berubah. Buka kembali AI Assist.';
			void bottom();
			return;
		}
		navigating = true;
		problem = '';
		try {
			const switching = next.moduleId && next.moduleId !== moduleId;
			if (switching) {
				const res = await fetch('/api/modul', {
					method: 'POST',
					headers: { 'Content-Type': 'application/json' },
					body: JSON.stringify({ modul: next.moduleId })
				});
				if (!res.ok || (await res.json()).modul !== next.moduleId) throw new Error();
			}
			await goto(next.path, { invalidateAll: Boolean(switching) });
			dialog?.close();
		} catch {
			problem = 'Menu belum bisa dibuka. Periksa akses modul dan koneksi Anda.';
			void bottom();
		} finally {
			navigating = false;
		}
	}
</script>

{#snippet tools(items: AgentAction[])}
	{#if items.length}
		<div class="mt-3 flex flex-wrap gap-2">
			{#each items as action, i (i)}
				<button
					type="button"
					class="min-h-11 rounded-xl bg-blue-50 px-3 py-2 text-left text-sm font-semibold text-blue-700 hover:bg-blue-100 dark:bg-blue-950/70 dark:text-blue-300"
					disabled={navigating || !!pending}
					onclick={() => {
						dialog?.close();
						action.run();
					}}
				>
					{action.label}
				</button>
			{/each}
		</div>
	{/if}
{/snippet}

<button
	type="button"
	aria-label="Buka AI Assist"
	title="AI Assist"
	aria-haspopup="dialog"
	onclick={show}
	class="inline-flex size-11 items-center justify-center gap-1.5 rounded-xl bg-blue-50 text-blue-700 transition-colors hover:bg-blue-100 sm:size-8.5 xl:w-auto xl:px-2.5 dark:bg-blue-950/70 dark:text-blue-300 dark:hover:bg-blue-900"
>
	<Icon name="sparkles" class="size-4.5" />
	<span class="hidden text-xs font-semibold xl:inline">AI Assist</span>
</button>

{#if openedAt !== null}
	<dialog
		bind:this={dialog}
		aria-labelledby="assist-title"
		onclose={() => {
			stop();
			openedAt = null;
		}}
		class="fixed inset-0 m-0 ml-auto h-dvh max-h-dvh w-full max-w-md overflow-hidden bg-white p-0 text-slate-900 shadow-2xl backdrop:bg-slate-950/35 dark:bg-zinc-900 dark:text-zinc-100"
	>
		<div class="flex h-full flex-col">
			<header
				class="flex items-center gap-2 border-b border-slate-200 px-4 pt-[max(0.75rem,env(safe-area-inset-top))] pb-3 dark:border-zinc-700"
			>
				<span
					class="grid size-10 shrink-0 place-items-center rounded-xl bg-blue-50 text-blue-700 dark:bg-blue-950 dark:text-blue-300"
					><Icon name="sparkles" class="size-5" /></span
				>
				<div class="min-w-0 flex-1">
					<h2 id="assist-title" class="text-base font-bold">AI Assist</h2>
					<p class="text-xs leading-4 text-slate-500 dark:text-zinc-400">
						{moduleNames[moduleId]} · {current?.title ?? 'e-Rapor'}
					</p>
				</div>
				{#if turns.length || problem}
					<button
						type="button"
						onclick={clear}
						aria-label="Obrolan baru"
						title="Obrolan baru"
						class="flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-lg px-2 text-xs font-semibold text-blue-700 hover:bg-blue-50 dark:text-blue-300 dark:hover:bg-zinc-800"
					>
						<Icon name="plus" class="size-5 sm:hidden" />
						<span class="hidden sm:inline">Obrolan baru</span>
					</button>
				{/if}
				<button
					type="button"
					class="grid size-11 shrink-0 place-items-center rounded-xl hover:bg-slate-100 dark:hover:bg-zinc-800"
					aria-label="Tutup AI Assist"
					onclick={() => dialog?.close()}><Icon name="close" class="size-5" /></button
				>
			</header>
			<details class="border-b border-slate-200 px-5 dark:border-zinc-700">
				<summary class="cursor-pointer py-3 text-sm font-semibold text-blue-700 dark:text-blue-300"
					>Jelajahi menu semua modul</summary
				>
				<input
					type="search"
					aria-label="Cari menu semua modul"
					placeholder="Cari modul atau menu…"
					bind:value={search}
					class="input w-full"
				/>
				<div
					class="my-2 max-h-[min(28dvh,calc(100dvh-365px))] divide-y divide-slate-200 overflow-y-auto overscroll-contain dark:divide-zinc-700"
				>
					{#each matches as item ([item.moduleId, item.path].join(':'))}
						<button
							type="button"
							disabled={navigating || !!pending}
							onclick={() => navigate(item)}
							class="flex min-h-12 w-full items-center justify-between gap-2 py-2 text-left text-sm hover:text-blue-600"
						>
							<span
								><span class="block text-xs text-slate-500 dark:text-zinc-400"
									>{moduleNames[item.moduleId ?? moduleId]}{item.group
										? ' › ' + item.group
										: ''}</span
								>{item.title}</span
							>
							<Icon name="right" class="size-4 shrink-0" />
						</button>
					{:else}
						<p class="py-2 text-sm">Menu ini tidak tersedia untuk akun atau semester aktif.</p>
					{/each}
				</div>
			</details>

			<div
				bind:this={conversation}
				class="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-5"
			>
				{#if !turns.length && !pending}
					<h3 class="mt-3 text-xl font-bold tracking-tight">Mau dibantu apa?</h3>
					<p class="mt-2 text-sm leading-6 text-slate-600 dark:text-zinc-300">
						{actions.length
							? 'Pilih tindakan di halaman ini atau tanyakan cara menggunakan menu e-Rapor.'
							: 'Cari menu di semua modul atau tanyakan cara menggunakan e-Rapor.'}
					</p>
					{@render tools(actions)}
					<div
						class="mt-5 divide-y divide-slate-200 border-y border-slate-200 dark:divide-zinc-700 dark:border-zinc-700"
					>
						{#each questions as question (question)}
							<button
								type="button"
								class="group flex min-h-12 w-full items-center justify-between gap-3 py-3 text-left text-sm font-medium leading-5 hover:text-blue-700 dark:hover:text-blue-300"
								onclick={() => ask(question)}
							>
								{question}<Icon
									name="right"
									class="size-4 shrink-0 text-slate-400 motion-safe:transition-transform motion-safe:group-hover:translate-x-0.5"
								/>
							</button>
						{/each}
					</div>
				{/if}

				<div
					role="log"
					aria-label="Percakapan"
					aria-live="polite"
					class="space-y-6 text-sm leading-6 wrap-anywhere"
				>
					{#each turns as turn, i (i)}
						{@const link = targetFor(turn)}
						<article data-last={i === turns.length - 1 && !pending && !problem ? '' : undefined}>
							<p
								class="ml-auto w-fit max-w-[90%] rounded-2xl rounded-br-sm bg-blue-600 px-3.5 py-2.5 whitespace-pre-line text-white"
							>
								{turn.question}
							</p>
							<p
								class="mt-5 flex items-center gap-1.5 text-xs font-semibold text-blue-700 dark:text-blue-300"
							>
								<Icon name={turn.reply.fallback ? 'book-open' : 'sparkles'} class="size-4" />
								{turn.reply.fallback ? 'Panduan bawaan' : 'AI Assist'}
							</p>
							{#if turn.reply.fallback}<p class="mt-2 text-xs text-slate-600 dark:text-zinc-400">
									{turn.reply.fallback}
								</p>{/if}
							<p class="mt-2 whitespace-pre-line">{turn.reply.answer}</p>
							{#if turn.reply.steps.length}
								<ol
									class="mt-2 list-decimal space-y-2 pl-5 marker:font-bold marker:text-blue-700 dark:marker:text-blue-300"
								>
									{#each turn.reply.steps as step, index (index)}<li class="pl-1">{step}</li>{/each}
								</ol>
							{/if}

							{#if link}
								<p class="mt-3 text-xs font-medium leading-5 text-slate-600 dark:text-zinc-300">
									{menuPath(link)}
								</p>
								{#if link.path !== current?.path || link.moduleId !== moduleId}
									<button
										type="button"
										disabled={navigating || !!pending}
										onclick={() => navigate(link)}
										class="mt-2 flex min-h-11 w-full items-center justify-between gap-2 rounded-xl border border-blue-200 px-3 py-2 text-left text-sm font-semibold text-blue-700 hover:bg-blue-50 dark:border-blue-900 dark:text-blue-300 dark:hover:bg-blue-950/60"
									>
										{#if link.moduleId && link.moduleId !== moduleId}
											Pindah ke {moduleNames[link.moduleId]} dan buka {link.title}
										{:else}
											Buka {link.title}
										{/if}
										<Icon name="right" class="size-4 shrink-0" />
									</button>
								{:else if i === turns.length - 1}
									{@render tools(actions.filter((a) => a.topics.includes(turn.reply.topic ?? '')))}
								{/if}
							{/if}
						</article>
					{/each}
					{#if pending}
						<p
							class="ml-auto w-fit max-w-[90%] rounded-2xl rounded-br-sm bg-blue-600 px-3.5 py-2.5 text-white"
						>
							{pending}
						</p>
						<p class="flex items-center gap-2 text-slate-600 dark:text-zinc-300">
							<span class="loading loading-spinner loading-sm"></span>Menyiapkan jawaban…
						</p>
					{/if}
				</div>
				{#if problem}<p role="alert" class="mt-3 text-sm text-red-700 dark:text-red-300">
						{problem}
					</p>{/if}
				{#if turns.length && !pending && actions.length}
					<details class="mt-4 border-t border-slate-200 dark:border-zinc-700">
						<summary
							class="cursor-pointer py-3 text-sm font-semibold text-blue-700 dark:text-blue-300"
							>Tindakan di {current?.title ?? 'halaman ini'}</summary
						>
						{@render tools(actions)}
					</details>
				{/if}
				{#if pathname !== '/tutorial'}
					<a
						href={videoHref}
						target="_blank"
						rel="noopener"
						class="mt-4 inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-blue-700 hover:underline dark:text-blue-300"
					>
						<Icon name="play" class="size-4" />Buka video tutorial<span class="sr-only"
							>di tab baru</span
						>
					</a>
				{/if}
			</div>

			<footer
				class="border-t border-slate-200 p-4 pb-[max(1rem,env(safe-area-inset-bottom))] dark:border-zinc-700"
			>
				<form
					class="flex items-end gap-2 rounded-2xl border border-slate-300 p-2 focus-within:border-blue-600 focus-within:ring-1 focus-within:ring-blue-600 dark:border-zinc-600"
					onsubmit={(e) => {
						e.preventDefault();
						void ask(draft);
					}}
				>
					<label for="guide-question" class="sr-only">Pertanyaan tentang e-Rapor</label>
					<textarea
						id="guide-question"
						bind:this={composer}
						bind:value={draft}
						rows="2"
						maxlength="600"
						readonly={!!pending}
						placeholder={turns.length ? 'Tanya lebih lanjut…' : 'Tulis pertanyaan tentang e-Rapor…'}
						onkeydown={(e) => {
							if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
								e.preventDefault();
								void ask(draft);
							}
						}}
						class="min-h-11 min-w-0 flex-1 resize-none bg-transparent px-1.5 py-1 text-base leading-6 sm:text-sm"
					></textarea>
					{#if pending}
						<button
							type="button"
							class="min-h-11 rounded-xl px-3 text-sm font-semibold text-blue-700 hover:bg-blue-50 dark:text-blue-300 dark:hover:bg-zinc-800"
							onclick={stop}>Batal</button
						>
					{:else}
						<button
							type="submit"
							disabled={!draft.trim()}
							class="grid size-11 shrink-0 place-items-center rounded-xl bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-45"
							aria-label="Kirim pertanyaan"><Icon name="up" class="size-5" /></button
						>
					{/if}
				</form>
				<p class="mt-2 text-xs leading-5 text-slate-600 dark:text-zinc-400">
					Tinjau perubahan sebelum menyimpan. Jangan tulis nama, nilai murid, atau sandi di sini.
				</p>
			</footer>
		</div>
	</dialog>
{/if}

<style>
	/* The composer already draws a focus ring around the field and send button. */
	#guide-question:focus-visible {
		outline: none !important;
	}
</style>
