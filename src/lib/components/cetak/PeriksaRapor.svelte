<script lang="ts" module>
	import { showModal, hideModal } from '$lib/components/global-modal.svelte';
	import PeriksaRapor from './PeriksaRapor.svelte';
	type Props = {
		ids: number[];
		periode: string;
		kelasId?: number | string | null;
		label: string;
		info?: string;
		lanjut: () => void;
	};
	export function periksaRapor(props: Props) {
		showModal({
			title: 'Periksa rapor ' + (props.periode === 'rts' ? 'tengah semester' : 'akhir semester'),
			body: PeriksaRapor,
			bodyProps: props,
			dismissible: true
		});
	}
</script>

<script lang="ts">
	import { onMount } from 'svelte';
	import type { HasilCekRapor } from '$lib/validasi-rapor';
	let { ids, periode, kelasId, label, info, lanjut }: Props = $props();
	let flagged = $state<HasilCekRapor[]>([]);
	let checked = $state(0);
	let issue = $state('');
	let accepted = $state(false);
	onMount(() => {
		const controller = new AbortController();
		async function check() {
			for (let i = 0; i < ids.length; i += 150) {
				const batch = ids.slice(i, i + 150);
				const res = await fetch('/cetak/rapor/periksa', {
					method: 'POST',
					signal: controller.signal,
					headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
					body: JSON.stringify({ ids: batch, periode, kelasId })
				});
				const result = await res.json();
				if (!res.ok || result.rows?.length !== batch.length)
					throw new Error(result.message || 'Pemeriksaan belum selesai.');
				flagged.push(...result.rows.filter((row: HasilCekRapor) => row.catatan.length));
				checked += batch.length;
			}
		}
		void check().catch((e) => {
			if (!controller.signal.aborted)
				issue =
					e instanceof Error && !(e instanceof SyntaxError)
						? e.message
						: 'Sesi berakhir atau server tidak tersedia. Muat ulang halaman.';
		});
		return () => controller.abort();
	});
</script>

<div class="space-y-3 text-sm">
	{#if issue}<p role="alert" class="text-red-600 dark:text-red-300">{issue}</p>
	{:else if checked < ids.length}
		<p role="status">Memeriksa identitas, nilai, dan kelengkapan rapor… {checked}/{ids.length}</p>
		<progress class="progress progress-primary" max={ids.length} value={checked}></progress>
	{:else}
		<div class="flex flex-wrap gap-2 font-semibold">
			<span
				class="rounded-lg bg-emerald-50 px-3 py-2 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200"
				>{checked - flagged.length} tanpa temuan</span
			>
			{#if flagged.length}<span
					class="rounded-lg bg-amber-50 px-3 py-2 text-amber-900 dark:bg-amber-950 dark:text-amber-200"
					>{flagged.length} perlu diperiksa</span
				>{/if}
		</div>
		{#if flagged.length}
			<div class="max-h-72 divide-y divide-slate-200 overflow-auto dark:divide-zinc-700">
				{#each flagged as row (row.id)}
					<div class="py-2">
						<strong>{row.nama} · {row.kelas}</strong>
						<ul class="mt-1 list-disc space-y-1 pl-5 text-xs leading-relaxed">
							{#each row.catatan as note (note)}<li>{note}</li>{/each}
						</ul>
					</div>
				{/each}
			</div>
		{/if}
		{#if info}<p>{info}</p>{/if}
		{#if flagged.length && info}
			<label class="flex items-start gap-2"
				><input type="checkbox" class="checkbox checkbox-sm" bind:checked={accepted} />Saya sudah
				meninjau temuan dan ingin melanjutkan finalisasi.</label
			>
		{/if}
	{/if}
	<div class="flex flex-wrap justify-end gap-2">
		<button class="btn btn-sm btn-ghost" type="button" onclick={hideModal}>Kembali</button>
		{#if !issue && checked === ids.length && checked > 0}
			<button
				class="btn btn-sm btn-primary min-h-10"
				type="button"
				disabled={!!info && !!flagged.length && !accepted}
				onclick={() => {
					const proceed = lanjut;
					hideModal();
					proceed();
				}}>{label}</button
			>
		{/if}
	</div>
</div>
