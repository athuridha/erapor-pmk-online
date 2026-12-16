<script lang="ts">
	import { onMount } from 'svelte';
	import Icon from '$lib/components/icon.svelte';
	import type { FormatifLingkupGroup, FormatifLingkupItem } from '$lib/nilai-sumatif-lingkup';

	let {
		groups,
		mapelNama,
		storageKey,
		review
	}: {
		groups: FormatifLingkupGroup<FormatifLingkupItem>[];
		mapelNama: string;
		storageKey: string | null;
		review: (mode: 'auto' | 'ai') => void;
	} = $props();
	const zeroCount = $derived(groups.filter((group) => group.bobot === 0).length);
	const only = $derived(
		zeroCount === groups.length - 1 ? groups.find((group) => group.bobot > 0) : null
	);
	// Store only the reviewed distribution, never student data or draft scores.
	const version = $derived(
		JSON.stringify(groups.map((g) => [g.key, g.tpIds, g.rawBobot, g.bobot]))
	);
	let reviewed = $state<string | null>(null);
	onMount(() => {
		try {
			reviewed = storageKey ? (localStorage.getItem(storageKey) ?? '') : '';
		} catch {
			reviewed = '';
		}
	});
	function acknowledge() {
		reviewed = version;
		try {
			if (storageKey) localStorage.setItem(storageKey, version);
		} catch {
			// In private browsing, the acknowledgement lasts until navigation.
		}
	}
</script>

{#if zeroCount && reviewed !== null && reviewed !== version}
	<aside
		aria-label="Pengingat bobot lingkup"
		class="flex flex-wrap items-center gap-x-5 gap-y-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-950 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-100"
	>
		<div class="flex min-w-0 flex-[1_1_24rem] gap-2.5">
			<Icon name="warning" class="mt-0.5 size-5 shrink-0 text-amber-700 dark:text-amber-400" />
			<div class="min-w-0 wrap-anywhere">
				<h3 class="font-semibold">Bobot lingkup {mapelNama} sudah sesuai?</h3>
				<p class="mt-0.5 text-[13px] leading-5">
					{zeroCount} dari {groups.length} lingkup berbobot 0%.
					{#if only}Hanya <strong>{only.lingkupMateri}</strong> yang mendapat bobot formatif.
					{:else}Periksa apakah semua lingkup yang ingin dinilai sudah mendapat bobot.{/if}
				</p>
			</div>
		</div>
		<div
			class="grid w-full grid-cols-2 gap-2 text-xs font-semibold sm:flex sm:w-auto sm:items-center"
		>
			<button
				type="button"
				onclick={() => review('auto')}
				class="min-h-10 rounded-lg bg-amber-900 px-3 text-white hover:bg-amber-800 dark:bg-amber-300 dark:text-amber-950"
				>Tinjau bobot</button
			>
			<button
				type="button"
				onclick={() => review('ai')}
				class="flex min-h-10 items-center justify-center gap-1.5 rounded-lg border border-amber-300 bg-white px-2 hover:bg-amber-100 dark:border-amber-700 dark:bg-zinc-900 dark:hover:bg-zinc-800"
			>
				<Icon name="sparkles" class="size-4 shrink-0" />Bantu dengan AI
			</button>
			<button
				type="button"
				onclick={acknowledge}
				class="col-span-2 min-h-9 rounded-lg px-2 hover:underline">Sudah sesuai</button
			>
		</div>
	</aside>
{/if}
