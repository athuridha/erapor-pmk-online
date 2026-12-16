<script lang="ts">
	import type { Snippet } from 'svelte';
	import Icon from '$lib/components/icon.svelte';
	import { formatNamaPeserta } from '$lib/nama-peserta';
	import { buildPageNumbers } from '$lib/utils/pagination';

	type Row = {
		id: number;
		nama: string;
		nis?: string | null;
		nisn?: string | null;
		pklKelompokId?: number;
		peringkat?: number;
		nilaiRataRata?: number | null;
	};
	let {
		rows,
		searchTerm = $bindable(''),
		isPiagamSelected,
		emptyMessage,
		previewLink,
		downloadButton,
		pklLabels
	}: {
		rows: Row[];
		searchTerm: string;
		isPiagamSelected: boolean;
		emptyMessage: string;
		previewLink: Snippet<[Row]>;
		downloadButton: Snippet;
		pklLabels: { id: number; label: string }[];
	} = $props();

	const query = $derived(searchTerm.trim().toLowerCase());
	const results = $derived(
		!query
			? rows
			: rows.filter((row) =>
					[row.nama, row.nis, row.nisn].some((s) => s?.toLowerCase().includes(query))
				)
	);
	const perPage = 10;
	let current = $state(1);
	let listHeader = $state<HTMLDivElement>();
	const pages = $derived(Math.ceil(results.length / perPage));
	const start = $derived((current - 1) * perPage);
	const visible = $derived(results.slice(start, start + perPage));
	$effect(() => {
		void results;
		current = 1;
	});
	function goToPage(n: number) {
		current = n;
		if (listHeader && listHeader.getBoundingClientRect().top < 0)
			listHeader.scrollIntoView({ block: 'start' });
	}
	function value(row: Row) {
		return isPiagamSelected
			? (row.nilaiRataRata?.toLocaleString('id-ID', {
					minimumFractionDigits: 2,
					maximumFractionDigits: 2
				}) ?? '—')
			: row.nisn || row.nis || '—';
	}
</script>

<div class="@container/list">
	<div class="scroll-mt-20 p-4 @lg/list:p-5" bind:this={listHeader}>
		<div class="flex flex-wrap items-center justify-between gap-x-1 gap-y-3">
			<h2 class="flex items-center gap-2 text-base font-semibold tracking-tight @lg/list:text-lg">
				{isPiagamSelected ? 'Penerima piagam' : 'Daftar murid'}
				<span
					class="rounded-md bg-blue-50 px-2 py-0.5 text-xs font-semibold text-blue-700 tabular-nums dark:bg-blue-500/15 dark:text-blue-300"
					>{rows.length}</span
				>
			</h2>
			{#if rows.length}{@render downloadButton()}{/if}
		</div>
		{#if rows.length}
			<div class="relative mt-4 flex items-center">
				<span class="pointer-events-none absolute left-3 text-slate-500 dark:text-zinc-400"
					><Icon name="search" class="size-[18px]" /></span
				>
				<input
					class="h-11 w-full min-w-0 rounded-xl border border-slate-300 bg-white px-10 text-sm placeholder:text-slate-500 focus:border-blue-500 focus:ring-2 focus:ring-blue-500/15 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950/50 dark:placeholder:text-zinc-400"
					type="text"
					aria-label="Cari murid"
					placeholder={isPiagamSelected ? 'Cari nama murid' : 'Cari nama, NIS, atau NISN'}
					bind:value={searchTerm}
				/>
				{#if searchTerm}
					<button
						class="absolute right-0 grid size-11 place-items-center text-slate-500 hover:text-blue-600"
						type="button"
						aria-label="Hapus pencarian"
						onclick={() => (searchTerm = '')}><Icon name="close" class="size-4" /></button
					>
				{/if}
			</div>
		{/if}
	</div>
	{#if !results.length}
		<div
			class="grid min-h-52 justify-items-center gap-3 border-t border-slate-200 px-4 py-12 text-center text-sm text-slate-600 dark:border-zinc-800 dark:text-zinc-300"
			role="status"
		>
			<Icon name={rows.length ? 'search' : 'users'} class="size-8 text-slate-400" />
			{#if rows.length}
				<p>Tidak ada murid yang cocok.</p>
				<button
					type="button"
					class="min-h-11 font-semibold text-blue-600 dark:text-blue-300"
					onclick={() => (searchTerm = '')}>Tampilkan semua murid</button
				>
			{:else}<p>{emptyMessage}</p>{/if}
		</div>
	{:else}
		<table class="w-full table-fixed text-left text-sm">
			<thead
				class="border-y border-slate-200 bg-slate-50 text-xs text-slate-600 dark:border-zinc-800 dark:bg-zinc-800/60 dark:text-zinc-300"
			>
				<tr>
					<th
						class="hidden {isPiagamSelected
							? 'w-20'
							: 'w-14'} py-3 text-center font-semibold @lg/list:table-cell"
						>{isPiagamSelected ? 'Peringkat' : 'No.'}</th
					>
					<th class="py-3 pl-4 font-semibold @lg/list:pl-1">Nama murid</th>
					<th class="hidden w-32 py-3 font-semibold @lg/list:table-cell"
						>{isPiagamSelected ? 'Rata-rata' : 'NISN / NIS'}</th
					>
					<th class="w-24 py-3 pr-4 text-right font-semibold @lg/list:w-36 @lg/list:pr-7"
						>Dokumen</th
					>
				</tr>
			</thead>
			<tbody class="divide-y divide-slate-100 dark:divide-zinc-800">
				{#each visible as row, i (row.id + '-' + (row.pklKelompokId ?? ''))}
					<tr
						class="transition-colors hover:bg-blue-50/40 focus-within:bg-blue-50/40 dark:hover:bg-zinc-800/50 dark:focus-within:bg-zinc-800/50"
					>
						<td
							class="hidden text-center text-[13px] text-slate-500 tabular-nums @lg/list:table-cell dark:text-zinc-400"
							>{row.peringkat ?? start + i + 1}</td
						>
						<td
							class="py-3 pr-2 pl-4 text-[13px] leading-5 font-semibold wrap-anywhere @lg/list:pl-1"
						>
							{formatNamaPeserta(row.nama)}
							{#if row.pklKelompokId}<span
									class="block text-xs font-normal text-slate-500 dark:text-zinc-400"
									>{pklLabels.find((item) => item.id === row.pklKelompokId)?.label}</span
								>{/if}
							<span
								class="mt-0.5 block text-xs font-normal text-slate-500 tabular-nums @lg/list:hidden dark:text-zinc-400"
							>
								{#if isPiagamSelected}Peringkat {row.peringkat} · Rata-rata{:else}{row.nisn
										? 'NISN'
										: 'NIS'}{/if}
								{value(row)}
							</span>
						</td>
						<td
							class="hidden text-[13px] text-slate-600 tabular-nums @lg/list:table-cell dark:text-zinc-400"
							>{value(row)}</td
						>
						<td class="py-1 pr-2 text-right @lg/list:pr-4">{@render previewLink(row)}</td>
					</tr>
				{/each}
			</tbody>
		</table>
		<div
			class="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 px-4 py-3 text-xs text-slate-600 tabular-nums @lg/list:px-5 dark:border-zinc-800 dark:text-zinc-400"
		>
			<span aria-live="polite"
				>{start + 1}–{start + visible.length} dari {results.length} murid</span
			>
			{#if pages > 1}
				<nav aria-label="Halaman daftar murid" class="flex items-center gap-1">
					<button
						type="button"
						disabled={current === 1}
						onclick={() => goToPage(current - 1)}
						aria-label="Halaman sebelumnya"><Icon name="left" class="size-4" /></button
					>
					<span class="px-1 @lg/list:hidden">{current} / {pages}</span>
					<div class="hidden items-center gap-1 @lg/list:flex">
						{#each buildPageNumbers(current, pages, 5) as n, i (i)}
							{#if n === '…'}<span>…</span>{:else}<button
									type="button"
									aria-current={n === current ? 'page' : undefined}
									onclick={() => goToPage(n)}>{n}</button
								>{/if}
						{/each}
					</div>
					<button
						type="button"
						disabled={current === pages}
						onclick={() => goToPage(current + 1)}
						aria-label="Halaman berikutnya"><Icon name="right" class="size-4" /></button
					>
				</nav>
			{/if}
		</div>
	{/if}
</div>

<style>
	nav button {
		display: grid;
		place-items: center;
		width: 2.5rem;
		height: 2.75rem;
		border-radius: 0.625rem;
	}
	nav button:hover:not(:disabled) {
		background: rgba(59, 130, 246, 0.11);
	}
	nav button[aria-current='page'] {
		background: #2563eb;
		color: white;
	}
	nav button:disabled {
		opacity: 0.4;
	}
</style>
