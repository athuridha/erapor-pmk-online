<script lang="ts">
	import Changelog from './changelog.svelte';
	import type { mapelUntukDitinjau } from '$lib/server/bobot-merdeka';

	type Subject = Awaited<ReturnType<typeof mapelUntukDitinjau>>[number];
	let {
		subjects,
		withChangelog,
		onSelect,
		switchModule
	}: {
		subjects: Subject[];
		withChangelog: boolean;
		onSelect: (subject: Subject) => void;
		switchModule: boolean;
	} = $props();
	let selected = $state(0);
</script>

{#if withChangelog}
	<Changelog />
	<h4 class="mt-4 mb-1 border-t border-slate-200 pt-3 font-semibold dark:border-zinc-700">
		Periksa nilai Sumatif
	</h4>
{/if}

<p class="leading-relaxed">
	Periksa nilai <strong>Sumatif (S)</strong> pada mapel yang sudah diisi. Gunakan hasil ujian praktik,
	tes tertulis, atau proyek yang mengukur satu atau beberapa TP.
</p>

<fieldset class="my-4">
	{#if subjects.length > 1}
		<legend class="mb-2 text-sm font-semibold">Pilih kelas dan mata pelajaran</legend>
	{/if}
	<div
		class="divide-y divide-slate-200 overflow-hidden rounded-xl border border-slate-200 dark:divide-zinc-700 dark:border-zinc-700"
	>
		{#each subjects as subject, index (subject.id)}
			<label
				class="flex items-center gap-3 px-3 py-3 has-[input]:cursor-pointer has-checked:bg-blue-50 dark:has-checked:bg-blue-950/40"
			>
				{#if subjects.length > 1}
					<input
						type="radio"
						class="radio radio-primary radio-sm shrink-0"
						name="reviewSubject"
						bind:group={selected}
						value={index}
						onchange={() => onSelect(subject)}
					/>
				{/if}
				<span class="min-w-0">
					<span class="block font-semibold text-slate-900 dark:text-zinc-100"
						>{subject.kelas} · {subject.nama}</span
					>
					<span class="mt-1 block text-xs text-slate-600 tabular-nums dark:text-zinc-300">
						F {subject.bobot.lingkup}% · S {subject.bobot.sts}% · AS {subject.bobot.sas}%
					</span>
				</span>
			</label>
		{/each}
	</div>
</fieldset>
<p class="leading-relaxed">
	Latihan untuk umpan balik masuk Formatif (F). Jika nilai beberapa TP sama, cocokkan dengan hasil
	kerja murid.
</p>
<p class="mt-2 leading-relaxed">Membuka halaman penilaian tidak mengubah nilai.</p>
{#if switchModule}
	<p class="mt-2 text-xs text-slate-500 dark:text-zinc-400">
		Halaman penilaian akan dibuka di modul Guru.
	</p>
{/if}
