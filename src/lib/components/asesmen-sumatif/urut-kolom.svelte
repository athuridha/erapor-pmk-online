<script lang="ts">
	import Icon from '$lib/components/icon.svelte';
	import type { UrutanPeserta } from '$lib/nilai-sumatif-peserta';

	let {
		kolom,
		label,
		urutan = $bindable(),
		onchange
	}: {
		kolom: string;
		label: string;
		urutan: UrutanPeserta;
		onchange?: () => void;
	} = $props();

	const aktif = $derived(urutan.kolom === kolom);
	const menurun = $derived(aktif && urutan.arah === 'ascending');
	const petunjuk = $derived(
		kolom === 'nama' ? (menurun ? 'Z–A' : 'A–Z') : menurun ? 'terbesar dulu' : 'terkecil dulu'
	);
</script>

<button
	type="button"
	class="inline-flex min-h-6 w-full cursor-pointer items-center justify-between gap-1 rounded text-left whitespace-nowrap hover:underline focus-visible:outline-2 focus-visible:outline-offset-2"
	title="Urutkan {label}, {petunjuk}"
	aria-label="Urutkan {label}, {petunjuk}"
	onclick={() => {
		urutan = { kolom, arah: menurun ? 'descending' : 'ascending' };
		onchange?.();
	}}
>
	{label}
	<span aria-hidden="true" class:opacity-50={!aktif}>
		{#if aktif}
			<Icon name="down" class={menurun ? 'h-3.5 w-3.5 rotate-180' : 'h-3.5 w-3.5'} />
		{:else}
			<Icon name="chevron-up-down" class="h-3.5 w-3.5" />
		{/if}
	</span>
</button>
