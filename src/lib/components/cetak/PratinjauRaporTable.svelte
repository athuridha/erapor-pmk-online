<script lang="ts">
	import Icon from '$lib/components/icon.svelte';
	import type { GroupedRaporSection } from '$lib/rapor-kelompok';
	import type { MapelEditorRow } from './urutan-mapel.types';

	let {
		sections,
		groupLabel,
		kelasNames,
		hiddenGroupCount,
		totalMapelCount
	}: {
		sections: GroupedRaporSection<MapelEditorRow>[];
		groupLabel: string;
		kelasNames: string[];
		hiddenGroupCount: number;
		totalMapelCount: number;
	} = $props();
</script>

<section
	aria-label="Pratinjau susunan rapor"
	class="rounded-2xl border border-slate-200/80 bg-white p-4 sm:p-5 dark:border-zinc-800 dark:bg-zinc-900"
>
	<div class="mb-3 flex flex-wrap items-start justify-between gap-2">
		<div class="min-w-0">
			<h2 class="text-sm font-bold text-slate-900 dark:text-zinc-100">Pratinjau Susunan Rapor</h2>
			<p class="mt-0.5 text-xs text-slate-600 dark:text-zinc-400">
				Gambaran tabel nilai saat rapor dicetak.
			</p>
		</div>
		{#if totalMapelCount > 0}
			<span
				class="inline-flex items-center rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-semibold text-slate-700 tabular-nums dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200"
			>
				{totalMapelCount} mapel
			</span>
		{/if}
	</div>

	<div
		class="rounded-xl border border-slate-200/80 bg-slate-100/80 p-3 sm:p-4 dark:border-zinc-800 dark:bg-zinc-950/60"
	>
		<div
			class="rounded-lg border border-slate-300 bg-white p-3.5 text-slate-950 shadow-[0_4px_16px_-6px_rgba(15,23,42,0.12)]"
		>
			<div
				class="mb-2.5 flex flex-wrap items-baseline justify-between gap-2 border-b border-slate-300 pb-2"
			>
				<span class="text-[11px] font-bold tracking-wide text-slate-900 uppercase">
					Capaian Hasil Belajar
				</span>
				<span class="text-[11px] font-medium text-slate-600">
					{groupLabel}{#if kelasNames.length > 0}
						({kelasNames.join(', ')}){/if}
				</span>
			</div>

			<div class="overflow-x-auto">
				<table class="w-full border-collapse text-xs text-slate-950">
					<thead>
						<tr class="bg-slate-100 font-bold">
							<th class="w-11 border border-slate-900 px-2 py-1.5 text-center">No</th>
							<th class="border border-slate-900 px-2.5 py-1.5 text-left">Mata Pelajaran</th>
							<th class="w-14 border border-slate-900 px-2 py-1.5 text-center">Nilai</th>
						</tr>
					</thead>
					<tbody>
						{#each sections as section (section.key)}
							<tr class="bg-slate-50 font-bold uppercase">
								<td colspan="3" class="border border-slate-900 px-2.5 py-1.5">
									{section.letter}. {section.label}
								</td>
							</tr>
							{#each section.items as entry (entry.item.id)}
								<tr>
									<td class="border border-slate-900 px-2 py-1.5 text-center tabular-nums">
										{entry.nomor}
									</td>
									<td class="border border-slate-900 px-2.5 py-1.5 {entry.isSubItem ? 'pl-6' : ''}">
										{entry.item.nama}
									</td>
									<td
										class="border border-slate-900 px-2 py-1.5 text-center font-medium text-slate-600"
									>
										<span aria-label="Belum ada nilai">-</span>
									</td>
								</tr>
							{/each}
						{:else}
							<tr>
								<td
									colspan="3"
									class="border border-slate-900 px-3 py-6 text-center text-xs text-slate-700"
								>
									{#if hiddenGroupCount > 0}
										Semua kelompok sedang disembunyikan. Aktifkan kembali di tab Format Kelompok.
									{:else}
										Belum ada mata pelajaran yang dipetakan untuk rapor.
									{/if}
								</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
		</div>
	</div>

	{#if hiddenGroupCount > 0}
		<p class="mt-3 flex items-center gap-2 text-xs text-slate-600 dark:text-zinc-400">
			<span aria-hidden="true" class="shrink-0">
				<Icon name="eye-off" class="h-3.5 w-3.5" />
			</span>
			<span>
				{hiddenGroupCount} kelompok disembunyikan dan tidak ikut dicetak di rapor.
			</span>
		</p>
	{/if}
</section>
