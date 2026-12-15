<script lang="ts">
	import { onMount } from 'svelte';

	let {
		onready
	}: {
		onready: (api: { file: () => File | null; tampilkanError: (pesan: string) => void }) => void;
	} = $props();
	let files = $state<FileList>();
	let error = $state('');

	onMount(() => {
		onready({ file: () => files?.[0] ?? null, tampilkanError: (pesan) => (error = pesan) });
	});
</script>

<div class="space-y-2 p-2">
	<label
		for="import-file-input"
		class="block text-xs font-semibold text-slate-700 dark:text-zinc-300"
	>
		Berkas nilai (.xlsx)
	</label>
	<input
		id="import-file-input"
		type="file"
		class="file-input file-input-bordered w-full rounded-xl border-[#7e8b9b] bg-white text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100"
		accept=".xlsx"
		bind:files
		onchange={() => (error = '')}
	/>
	<p class="text-xs leading-relaxed text-slate-500 dark:text-zinc-400">
		Gunakan template dari tombol Unduh. Isi sel putih dengan nilai 0–100. NA dan Akhir dihitung
		otomatis. Sel kosong mempertahankan nilai yang sudah tersimpan.
	</p>
	{#if error}
		<p
			role="alert"
			class="rounded-lg bg-red-50 p-3 text-xs text-red-800 dark:bg-red-950/40 dark:text-red-200"
		>
			{error}
		</p>
	{/if}
</div>
