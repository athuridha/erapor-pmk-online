<script lang="ts">
	import { onMount } from 'svelte';
	import { deserialize } from '$app/forms';
	import { invalidate } from '$app/navigation';
	import { toast } from '$lib/components/toast.svelte';
	import type { PerubahanNilai } from '$lib/riwayat-nilai';
	import PerbandinganNilai from './PerbandinganNilai.svelte';
	let { mapelIds, locked }: { mapelIds: number[]; locked: boolean } = $props();
	const labels = {
		manual: 'Input manual',
		massal: 'Isi massal',
		excel: 'Impor Excel',
		pulihkan: 'Pemulihan'
	};
	type Group = {
		id: number;
		kelompok: string;
		waktu: string;
		aktor: string;
		jumlah: number;
		sumber: keyof typeof labels;
	};
	type Row = PerubahanNilai & { id: number };
	let groups = $state<Group[]>([]);
	let current = $state<Group | null>(null);
	let rows = $state<Row[]>([]);
	let selection = $state<number[]>([]);
	let busy = $state(false);
	let more = $state(false);
	let problem = $state('');
	async function run(
		action: 'list' | 'detail' | 'restore',
		group: Group | null = null,
		older = false
	) {
		if (busy) return;
		if (
			action === 'restore' &&
			(!selection.length ||
				!window.confirm(
					'Pulihkan ' +
						selection.length +
						' baris ke nilai sebelum perubahan ini? Pemulihan juga dicatat dalam riwayat.'
				))
		)
			return;
		busy = true;
		problem = '';
		const form = new FormData();
		for (const id of mapelIds) form.append('mapelId', String(id));
		if (group) form.set('kelompok', group.kelompok);
		if (older) form.set('sebelum', String(groups.at(-1)?.id));
		if (action === 'restore') for (const id of selection) form.append('id', String(id));
		try {
			const res = await fetch(action === 'restore' ? '?/pulihkanNilai' : '?/riwayatNilai', {
				method: 'POST',
				headers: { Accept: 'application/json', 'x-sveltekit-action': 'true' },
				body: form
			});
			const result = deserialize(await res.text());
			if (result.type !== 'success') {
				problem =
					result.type === 'failure'
						? String(result.data?.fail ?? 'Periksa akses Anda.')
						: 'Tidak dapat memuat riwayat nilai.';
				return;
			}
			if (action === 'list') {
				const list = result.data?.list as Group[];
				groups = older ? [...groups, ...list] : list;
				more = list.length === 15;
			} else if (action === 'detail') {
				current = group;
				rows = result.data?.rows as Row[];
				selection = [];
			} else {
				toast(String(result.data?.message), 'success');
				current = null;
				rows = [];
				selection = [];
				groups = [];
				more = false;
				await invalidate('app:asesmen-sumatif');
				busy = false;
				await run('list');
			}
		} catch {
			problem = 'Periksa koneksi, lalu muat ulang riwayat sebelum mencoba lagi.';
		} finally {
			busy = false;
		}
	}
	onMount(() => {
		void run('list');
	});
	const date = (v: string) =>
		new Date(v).toLocaleString('id-ID', {
			dateStyle: 'medium',
			timeStyle: 'short',
			timeZone: 'Asia/Jakarta'
		});
</script>

<div class="space-y-3 text-sm">
	{#if current}
		<button
			class="text-blue-600 dark:text-blue-300"
			type="button"
			disabled={busy}
			onclick={() => {
				current = null;
				problem = '';
			}}>← Semua perubahan</button
		>
		<p class="font-semibold">
			{labels[current.sumber]} · {current.aktor} · {date(current.waktu)} WIB
		</p>
		<p class="text-xs">Nilai sebelum → sesudah. Pilih murid untuk memulihkan nilai sebelumnya.</p>
		<label class="flex items-center gap-2 font-semibold"
			><input
				type="checkbox"
				class="checkbox checkbox-sm"
				checked={rows.length > 0 && selection.length === rows.length}
				disabled={busy || locked}
				onchange={(e) => (selection = e.currentTarget.checked ? rows.map((r) => r.id) : [])}
			/>Pilih semua ({rows.length})</label
		>
		<div class="max-h-72 space-y-2 overflow-y-auto">
			{#each rows as row (row.id)}
				<div class="flex items-start gap-2">
					<input
						type="checkbox"
						class="checkbox checkbox-sm mt-3"
						aria-label={'Pulihkan ' + row.nama}
						disabled={busy || locked}
						bind:group={selection}
						value={row.id}
					/>
					<div class="min-w-0 flex-1"><PerbandinganNilai rows={[row]} /></div>
				</div>
			{/each}
		</div>
		{#if locked}<p>Nilai terkunci. Hubungi operator untuk memulihkan nilai.</p>{:else}
			<button
				type="button"
				class="btn btn-primary btn-sm"
				disabled={!selection.length || busy}
				onclick={() => run('restore', current)}
				>{current.sumber === 'excel' && selection.length === rows.length
					? 'Batalkan impor mapel ini'
					: 'Pulihkan nilai'} ({selection.length})</button
			>
		{/if}
	{:else}
		<p class="text-xs text-slate-500 dark:text-zinc-400">
			Pilih waktu penyimpanan untuk memeriksa perubahan per murid.
		</p>
		{#each groups as g (g.kelompok)}
			<button
				class="block w-full rounded-xl border border-slate-200 p-3 text-left hover:bg-slate-50 dark:border-zinc-700 dark:hover:bg-zinc-800"
				type="button"
				disabled={busy}
				onclick={() => run('detail', g)}
			>
				<strong>{labels[g.sumber]} · {g.jumlah} baris</strong><span class="mt-1 block text-xs"
					>{g.aktor} · {date(g.waktu)} WIB</span
				></button
			>
		{:else}
			{#if !busy && !problem}<p>
					Belum ada perubahan yang tercatat sejak fitur riwayat diaktifkan.
				</p>{/if}
		{/each}
		{#if more}<button
				type="button"
				class="btn btn-sm"
				disabled={busy}
				onclick={() => run('list', null, true)}>Muat riwayat sebelumnya</button
			>{/if}
	{/if}
	{#if busy}<p role="status">Memproses…</p>{/if}
	{#if problem}<p role="alert" class="text-red-600 dark:text-red-300">{problem}</p>{/if}
</div>
