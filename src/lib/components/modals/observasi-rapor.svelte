<script lang="ts" module>
	export type ReviewScope = { sekolahId: number; semesterId: number; admin: boolean };
	type Observation = {
		id: number;
		kelas: string;
		mapel: string;
		pengampu: string | null;
		lingkup: string;
		deskripsi: string;
		revision: string;
	};
	export type ObservationReview = ReviewScope & {
		items: Observation[];
		source: 'ai' | 'local' | 'mixed';
	};
	export async function reviewObservations(
		scope: ReviewScope,
		signal: AbortSignal
	): Promise<ObservationReview | null> {
		const { sekolahId, semesterId } = scope;
		const res = await fetch('/api/observasi-rapor', {
			method: 'POST',
			signal,
			headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
			body: JSON.stringify({ action: 'periksa', sekolahId, semesterId })
		});
		if (!res.ok) return null;
		const { items, source } = await res.json();
		return items?.length ? { ...scope, items, source } : null;
	}
</script>

<script lang="ts">
	import { invalidateAll } from '$app/navigation';
	import { hideModal } from '$lib/components/global-modal.svelte';
	import { toast } from '$lib/components/toast.svelte';
	import { onDestroy } from 'svelte';

	let { items, source, admin, sekolahId, semesterId }: ObservationReview = $props();
	let selected = $state<number[]>([]);
	let query = $state('');
	let saving = $state(false);
	let message = $state('');
	let mounted = true;
	onDestroy(() => {
		mounted = false;
	});
	const filtered = $derived(
		items.filter((item) =>
			[item.kelas, item.mapel, item.pengampu, item.lingkup, item.deskripsi]
				.join(' ')
				.toLowerCase()
				.includes(query.trim().toLowerCase())
		)
	);

	async function apply() {
		if (saving || !selected.length || selected.length > 80) return;
		saving = true;
		message = '';
		const choices = items
			.filter((item) => selected.includes(item.id))
			.map(({ id, revision }) => ({ id, revision }));
		try {
			const res = await fetch('/api/observasi-rapor', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
				body: JSON.stringify({ action: 'sembunyikan', sekolahId, semesterId, items: choices })
			});
			const result = await res.json();
			if (!res.ok || result.saved !== choices.length) {
				message = result.message || 'Perubahan belum tersimpan. Coba lagi.';
				return;
			}
			if (mounted) {
				hideModal();
				toast(
					'Deskripsi ' + result.saved + ' TP disembunyikan dari rapor. Nilai tetap sama.',
					'success'
				);
				void invalidateAll();
			}
		} catch {
			message = 'Status penyimpanan belum diketahui. Periksa kembali di menu Penilaian.';
		} finally {
			saving = false;
		}
	}
</script>

<div class="space-y-3 text-sm">
	<p class="leading-relaxed">
		{source === 'ai'
			? 'AI menemukan'
			: source === 'mixed'
				? 'AI dan pemeriksaan kata kunci menemukan'
				: 'Pemeriksaan kata kunci menemukan'}
		<strong>{items.length} TP Observasi</strong> yang mungkin menilai sikap atau karakter. Centang TP
		yang deskripsinya ingin disembunyikan dari rapor.
	</p>
	{#if items.length > 4}
		<input
			class="input input-bordered w-full text-sm"
			type="search"
			aria-label="Cari TP Observasi"
			placeholder={admin ? 'Cari kelas, mapel, guru, atau TP' : 'Cari kelas, mapel, atau TP'}
			bind:value={query}
		/>
	{/if}
	<fieldset
		disabled={saving}
		class="max-h-[38dvh] min-w-0 divide-y divide-slate-200 overflow-y-auto rounded-xl border border-slate-200 dark:divide-zinc-700 dark:border-zinc-700"
	>
		<legend class="sr-only">Pilih deskripsi TP yang ingin disembunyikan</legend>
		{#each filtered as item (item.id)}
			<label
				class="flex cursor-pointer items-start gap-3 p-3 hover:bg-slate-50 has-checked:bg-blue-50 dark:hover:bg-zinc-800 dark:has-checked:bg-blue-950/40"
			>
				<input
					type="checkbox"
					class="checkbox checkbox-primary checkbox-sm mt-0.5 shrink-0"
					value={item.id}
					checked={selected.includes(item.id)}
					onchange={(e) =>
						(selected = e.currentTarget.checked
							? [...selected, item.id]
							: selected.filter((id) => id !== item.id))}
				/>
				<span class="min-w-0 space-y-1 wrap-anywhere">
					<strong class="block">{item.kelas} · {item.mapel}</strong>
					{#if admin && item.pengampu}<span class="block text-xs text-slate-600 dark:text-zinc-300"
							>{item.pengampu}</span
						>{/if}
					<span class="block text-xs text-slate-500 dark:text-zinc-400">{item.lingkup}</span>
					<span class="block leading-snug">{item.deskripsi}</span>
				</span>
			</label>
		{:else}
			<p class="p-3">Tidak ada TP yang cocok dengan pencarian.</p>
		{/each}
	</fieldset>
	<p class="text-xs leading-relaxed text-slate-600 dark:text-zinc-300">
		Berlaku untuk semua murid di kelas dan mapel yang dipilih. Nilai dan bobot tetap sama. Bisa
		diubah lagi di menu Penilaian.
	</p>
	{#if message}<p role="alert" class="text-red-600 dark:text-red-300">{message}</p>{/if}
	{#if selected.length > 80}<p role="alert">Pilih maksimal 80 TP sekali simpan.</p>{/if}
	<div
		class="flex flex-wrap items-center justify-end gap-2 border-t border-slate-200 pt-3 dark:border-zinc-700"
	>
		<button type="button" class="btn btn-ghost min-h-11" disabled={saving} onclick={hideModal}
			>Nanti</button
		>
		<button
			type="button"
			class="btn btn-primary min-h-11 disabled:opacity-50"
			disabled={saving || !selected.length || selected.length > 80}
			onclick={apply}
		>
			{saving ? 'Menyimpan…' : 'Sembunyikan deskripsi (' + selected.length + ')'}
		</button>
	</div>
</div>
