<script lang="ts">
	import { page } from '$app/state';
	import Icon from '$lib/components/icon.svelte';
	import { isAuthorizedUser } from '../../../routes/pengguna/permissions';

	let { newTab = false }: { newTab?: boolean } = $props();
</script>

{#if isAuthorizedUser(['cetak_dokumen'], page.data.user ?? undefined)}
	<a
		href="/cetak/kustomisasi?dokumen=rapor-program-unggulan"
		target={newTab ? '_blank' : undefined}
		rel="noopener"
		class="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-blue-200 bg-blue-50 px-3 text-xs font-semibold text-blue-700 transition-colors hover:bg-blue-100 dark:border-blue-900 dark:bg-blue-950/40 dark:text-blue-300 dark:hover:bg-blue-950"
	>
		<Icon name="image" class="h-4 w-4" />
		Atur kop
	</a>
{/if}
