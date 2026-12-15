<script lang="ts">
	import type { PerubahanNilai } from '$lib/riwayat-nilai';
	let { rows }: { rows: PerubahanNilai[] } = $props();
</script>

<div
	class="max-h-72 divide-y divide-slate-200 overflow-y-auto rounded-xl border border-slate-200 text-sm dark:divide-zinc-700 dark:border-zinc-700"
>
	{#each rows as row, i (i)}
		<details class="p-3">
			<summary class="cursor-pointer">
				<span class="font-semibold">{row.nama}</span>
				<span class="float-right ml-2 font-semibold tabular-nums"
					>{row.lama ?? '—'} →
					<span class="text-blue-700 dark:text-blue-300">{row.baru ?? '—'}</span></span
				>
				<span class="mt-1 block text-xs text-slate-500 dark:text-zinc-400"
					>{row.mapel} · {row.rincian.length} perubahan</span
				>
			</summary>
			{#each row.rincian as cell, j (j)}
				<div class="mt-2 flex justify-between gap-2 text-xs">
					<span>{cell.label}</span><span class="shrink-0 tabular-nums"
						>{cell.lama ?? '—'} → <strong>{cell.baru ?? '—'}</strong></span
					>
				</div>
			{/each}
		</details>
	{/each}
</div>
