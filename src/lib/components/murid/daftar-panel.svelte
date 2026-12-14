<script lang="ts">
	import type { Snippet } from 'svelte';
	import Icon from '$lib/components/icon.svelte';
	let {
		total,
		deskripsi,
		semester,
		statusTabs,
		statusAktif,
		jumlahTerpilih,
		onstatus,
		onbatal,
		actions,
		bulkActions,
		filters,
		children,
		footer
	}: {
		total: number;
		deskripsi: string;
		semester: string | null;
		statusTabs: { key: string; label: string; count: number }[];
		statusAktif: string;
		jumlahTerpilih: number;
		onstatus: (status: string) => void;
		onbatal: () => void;
		actions: Snippet;
		bulkActions: Snippet;
		filters: Snippet;
		children: Snippet;
		footer: Snippet;
	} = $props();
</script>

<section class="murid-panel" aria-labelledby="judul-murid">
	<header class="flex flex-col gap-5 p-5 sm:p-6 xl:flex-row xl:justify-between">
		<div class="min-w-0">
			<div class="flex flex-wrap items-center gap-3">
				<h1
					id="judul-murid"
					class="text-2xl font-bold tracking-tight text-slate-900 dark:text-zinc-100"
				>
					Data Murid
				</h1>
				<span
					class="rounded-md bg-slate-100 px-2 py-1 text-xs font-medium text-slate-600 tabular-nums dark:bg-zinc-800 dark:text-zinc-300"
					>{total} murid</span
				>
			</div>
			<p class="mt-2 text-sm leading-relaxed text-slate-500 dark:text-zinc-400">{deskripsi}</p>
			{#if semester}<p
					class="mt-2 flex items-center gap-1.5 text-xs text-slate-400 dark:text-zinc-500"
				>
					<Icon name="calendar" class="h-3.5 w-3.5" />{semester}
				</p>{/if}
		</div>
		<div class="murid-actions shrink-0">{@render actions()}</div>
	</header>
	<nav class="murid-tabs" aria-label="Status murid">
		{#each statusTabs as tab (tab.key)}<button
				type="button"
				class:active={statusAktif === tab.key}
				aria-pressed={statusAktif === tab.key}
				onclick={() => onstatus(tab.key)}>{tab.label}<span>{tab.count}</span></button
			>{/each}
	</nav>
	<div class="murid-filters px-5 py-5 sm:px-6">{@render filters()}</div>
	{#if jumlahTerpilih}<div
			class="murid-bulk mx-5 mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-blue-200 bg-blue-50 p-3 sm:mx-6 dark:border-blue-900 dark:bg-blue-950/30"
		>
			<div class="flex items-center gap-3">
				<p class="text-sm font-medium text-blue-800 dark:text-blue-200">
					{jumlahTerpilih} murid dipilih
				</p>
				<button
					type="button"
					class="text-xs text-blue-700 underline underline-offset-4 dark:text-blue-300"
					onclick={onbatal}>Batalkan</button
				>
			</div>
			{@render bulkActions()}
		</div>{/if}
	{@render children()}
	<footer
		class="murid-footer flex flex-col gap-3 border-t border-slate-200 px-5 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6 dark:border-zinc-800"
	>
		{@render footer()}
	</footer>
</section>

<style>
	.murid-panel {
		border: 1px solid var(--color-slate-200);
		border-radius: 1rem;
		background: white;
		box-shadow: 0 2px 8px rgb(15 23 42 / 0.025);
	}
	.murid-tabs {
		display: flex;
		gap: 1.5rem;
		overflow-x: auto;
		padding-inline: 1.5rem;
		border-bottom: 1px solid var(--color-slate-200);
	}
	.murid-tabs button {
		display: inline-flex;
		flex-shrink: 0;
		align-items: center;
		gap: 0.5rem;
		padding-block: 0.875rem;
		border-bottom: 2px solid transparent;
		color: var(--color-slate-500);
		font-size: 0.75rem;
		white-space: nowrap;
		cursor: pointer;
	}
	.murid-tabs button:hover {
		color: var(--color-slate-900);
	}
	.murid-tabs button.active {
		color: var(--color-blue-600);
		border-color: var(--color-blue-600);
		font-weight: 600;
	}
	.murid-tabs button span {
		border-radius: 0.25rem;
		padding: 0.125rem 0.375rem;
		background: var(--color-slate-100);
		color: var(--color-slate-500);
		font-size: 0.625rem;
		font-variant-numeric: tabular-nums;
	}
	.murid-tabs button.active span {
		background: var(--color-blue-50);
		color: var(--color-blue-700);
	}
	.murid-filters :global(form) {
		display: grid;
		grid-template-columns: minmax(0, 1fr) repeat(4, auto);
		gap: 0.75rem;
	}
	.murid-filters :global(form > div:not(:first-child)) {
		width: auto;
		max-width: 11rem;
		min-width: 6rem;
	}
	.murid-filters :global(input),
	.murid-filters :global(select) {
		min-height: 2.5rem;
		border-radius: 0.5rem;
		border-color: var(--color-slate-200);
	}
	.murid-actions :global(button),
	.murid-actions :global(a:not(.dropdown-content a)),
	.murid-bulk :global(button) {
		min-height: 2.5rem;
		white-space: nowrap;
	}
	.murid-footer :global(p),
	.murid-footer :global(div) {
		margin-top: 0;
	}
	.murid-footer :global(p) {
		order: -1;
		text-align: left;
	}
	:global([data-theme='dark']) .murid-panel {
		border-color: var(--color-zinc-800);
		background: var(--color-zinc-900);
	}
	:global([data-theme='dark']) .murid-tabs {
		border-color: var(--color-zinc-800);
	}
	:global([data-theme='dark']) .murid-tabs button {
		color: var(--color-zinc-400);
	}
	:global([data-theme='dark']) .murid-tabs button:hover {
		color: var(--color-zinc-100);
	}
	:global([data-theme='dark']) .murid-tabs button.active {
		color: var(--color-blue-400);
		border-color: var(--color-blue-400);
	}
	:global([data-theme='dark']) .murid-tabs button span {
		background: var(--color-zinc-800);
		color: var(--color-zinc-400);
	}
	:global([data-theme='dark']) .murid-tabs button.active span {
		background: var(--color-blue-950);
		color: var(--color-blue-300);
	}
	:global([data-theme='dark']) .murid-filters :global(input),
	:global([data-theme='dark']) .murid-filters :global(select) {
		border-color: var(--color-zinc-700);
	}
	@media (max-width: 1279px) {
		.murid-filters :global(form) {
			grid-template-columns: repeat(4, minmax(0, 1fr));
		}
		.murid-filters :global(form > div:first-child) {
			grid-column: 1 / -1;
		}
		.murid-filters :global(form > div:not(:first-child)) {
			max-width: none;
			min-width: 0;
		}
	}
	@media (max-width: 639px) {
		.murid-tabs {
			padding-inline: 1.25rem;
			gap: 1.25rem;
		}
		.murid-filters :global(form) {
			grid-template-columns: repeat(2, minmax(0, 1fr));
		}
		.murid-filters :global(input),
		.murid-filters :global(select),
		.murid-actions :global(button),
		.murid-actions :global(a:not(.dropdown-content a)),
		.murid-bulk :global(button) {
			min-height: 2.75rem;
		}
		.murid-footer :global(button) {
			min-height: 2.75rem;
			min-width: 2.75rem;
		}
	}
</style>
