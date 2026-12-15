<script lang="ts">
	import { onMount, untrack } from 'svelte';
	import { invalidate } from '$app/navigation';
	import FormEnhance from '$lib/components/form-enhance.svelte';
	import Icon from '$lib/components/icon.svelte';
	import { toast } from '$lib/components/toast.svelte';
	import { parseTpWeights, tpShares } from '$lib/nilai-sumatif-lingkup';

	type Column = { id: number; deskripsi: string; bobotTp: number };
	let {
		mapelId,
		tpId,
		lingkup,
		columns,
		close
	}: {
		mapelId: number;
		tpId: number;
		lingkup: string;
		columns: Column[];
		close: () => void;
	} = $props();

	let dialog: HTMLDialogElement;
	let saving = $state(false);
	let serverError = $state('');
	let items = $state(
		untrack(() =>
			columns.map((col) => ({
				id: col.id,
				deskripsi: col.deskripsi,
				value: col.bobotTp ? String(col.bobotTp).replace('.', ',') : ''
			}))
		)
	);
	const result = $derived(parseTpWeights(items));
	const shares = $derived(
		result.error === null
			? tpShares(Array.from(result.weights, ([id, bobotTp]) => ({ id, bobotTp })))
			: null
	);
	const percentage = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 2 });

	onMount(() => {
		dialog.showModal();
		const selected = dialog.querySelector<HTMLInputElement>(`#bobot-tp-${tpId}`);
		selected?.focus();
		selected?.select();
	});

	async function saved() {
		close();
		toast('Bobot TP tersimpan dan nilai sudah dihitung ulang.', 'success');
		await invalidate('app:asesmen-sumatif');
	}
</script>

<dialog
	bind:this={dialog}
	aria-labelledby="judul-bobot-tp"
	oncancel={(event) => (saving ? event.preventDefault() : close())}
	class="m-auto w-[calc(100%-1.5rem)] max-w-lg rounded-2xl bg-white p-0 text-slate-900 shadow-xl backdrop:bg-slate-950/45 dark:bg-zinc-900 dark:text-zinc-100"
>
	<FormEnhance
		action="?/ubahBobotTp"
		class="flex max-h-[88dvh] flex-col"
		onsuccess={saved}
		onfailure={({ data }) =>
			(serverError = String(data?.fail || data?.message || 'Bobot belum tersimpan. Coba lagi.'))}
		submitStateChange={(value) => (saving = value)}
		showToast={false}
		updateAfterSuccess={false}
	>
		{#snippet children({ submitting })}
			<input type="hidden" name="mapelId" value={mapelId} />
			<input type="hidden" name="tpId" value={tpId} />
			<header class="border-b border-slate-200 p-4 dark:border-zinc-700">
				<h3 id="judul-bobot-tp" class="text-base font-bold">Bobot TP formatif</h3>
				<p class="mt-1 text-sm font-medium text-blue-700 dark:text-blue-300">{lingkup}</p>
				<p class="mt-2 text-xs leading-relaxed text-slate-600 dark:text-zinc-300">
					Isi persentase untuk TP yang ingin diatur. Kolom kosong otomatis membagi rata sisa bobot.
				</p>
			</header>

			<div class="min-h-0 divide-y divide-slate-100 overflow-y-auto px-4 dark:divide-zinc-800">
				{#each items as item, index (item.id)}
					{@const auto = !item.value.trim()}
					{@const share = shares?.get(item.id)}
					<div class="flex items-center gap-3 py-3">
						<label for="bobot-tp-{item.id}" class="min-w-0 flex-1 text-xs">
							<span class="font-bold">TP {index + 1}</span>
							<span class="ml-1 text-slate-500 dark:text-zinc-400">
								{auto ? 'Otomatis' : 'Manual'}
							</span>
							<span class="mt-1 block text-slate-600 dark:text-zinc-300">{item.deskripsi}</span>
						</label>
						<div class="relative w-24 shrink-0">
							<input
								id="bobot-tp-{item.id}"
								name="tp.{item.id}"
								type="text"
								inputmode="decimal"
								autocomplete="off"
								aria-label="Bobot TP {index + 1} dalam persen"
								placeholder={share == null ? '—' : percentage.format(share)}
								bind:value={item.value}
								disabled={submitting}
								oninput={() => (serverError = '')}
								onfocus={(event) => event.currentTarget.select()}
								class="h-11 w-full rounded-lg border border-slate-300 bg-transparent pr-7 pl-2 text-right text-base font-semibold tabular-nums placeholder:text-blue-700 focus:border-blue-600 focus:ring-2 focus:ring-blue-500/30 focus:outline-none sm:text-sm dark:border-zinc-600 dark:placeholder:text-blue-300"
							/>
							<span
								class="pointer-events-none absolute inset-y-0 right-2 flex items-center text-sm text-slate-500 dark:text-zinc-400"
								>%</span
							>
						</div>
					</div>
				{/each}
			</div>

			<footer class="space-y-3 border-t border-slate-200 p-4 text-xs dark:border-zinc-700">
				<div class="flex flex-wrap items-center justify-between gap-2">
					<p aria-live="polite" class="min-w-36 flex-1">
						{#if serverError || result.error}
							<span class="text-red-700 dark:text-red-300">{serverError || result.error}</span>
						{:else if result.automatic}
							{percentage.format(result.remaining)}% dibagi rata ke {result.automatic} TP otomatis
						{:else}
							Total bobot 100%
						{/if}
					</p>
					<button
						type="button"
						class="min-h-9 font-semibold text-blue-700 underline underline-offset-2 dark:text-blue-300"
						disabled={submitting}
						onclick={() => {
							for (const item of items) item.value = '';
							serverError = '';
						}}>Otomatis semua</button
					>
				</div>
				<div class="flex justify-end gap-2">
					<button
						type="button"
						disabled={submitting}
						onclick={close}
						class="h-11 rounded-xl border border-slate-300 px-4 font-semibold dark:border-zinc-600"
						>Batal</button
					>
					<button
						type="submit"
						class="inline-flex h-11 items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
						disabled={submitting || result.error !== null}
						aria-disabled={submitting || result.error !== null}
					>
						<Icon name="save" class="h-4 w-4" />
						{submitting ? 'Menyimpan…' : 'Simpan bobot'}
					</button>
				</div>
			</footer>
		{/snippet}
	</FormEnhance>
</dialog>
