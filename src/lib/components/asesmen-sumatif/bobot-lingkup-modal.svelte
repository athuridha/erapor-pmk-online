<script lang="ts">
	import { onMount, untrack } from 'svelte';
	import { deserialize } from '$app/forms';
	import { invalidate } from '$app/navigation';
	import FormEnhance from '$lib/components/form-enhance.svelte';
	import Icon from '$lib/components/icon.svelte';
	import { toast } from '$lib/components/toast.svelte';
	import {
		lingkupWeightSnapshot,
		parseLingkupWeights,
		type FormatifLingkupGroup,
		type FormatifLingkupItem
	} from '$lib/nilai-sumatif-lingkup';

	type Mode = 'auto' | 'manual' | 'ai';
	type Suggestion = { tpId: number; bobot: number; alasan: string };
	let {
		mapelId,
		mapelNama,
		groups,
		focusedKey,
		initialMode,
		close
	}: {
		mapelId: number;
		mapelNama: string;
		groups: FormatifLingkupGroup<FormatifLingkupItem>[];
		focusedKey: string;
		initialMode: Mode;
		close: () => void;
	} = $props();

	let dialog: HTMLDialogElement;
	let mode = $state(untrack(() => initialMode));
	let saving = $state(false);
	let serverError = $state('');
	let aiError = $state('');
	let generating = $state(false);
	let suggestions = $state<Suggestion[]>([]);
	let request: AbortController | undefined;
	const percent = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 2 });
	const snapshot = untrack(() => lingkupWeightSnapshot(groups.flatMap((g) => g.cols)));
	const items = untrack(() =>
		groups.map((g) => ({
			id: Math.min(...g.tpIds),
			name: g.lingkupMateri,
			count: g.tpIds.length,
			current: g.bobot,
			key: g.key
		}))
	);
	let manual = $state(items.map((item) => String(item.current).replace('.', ',')));
	const equal = 100 / items.length;
	const proposals = $derived(items.map((item) => suggestions.find((s) => s.tpId === item.id)));
	const values = $derived(mode === 'ai' ? proposals.map((s) => String(s?.bobot ?? '')) : manual);
	const parsed = $derived(parseLingkupWeights(values));
	const ready = $derived(mode !== 'ai' || suggestions.length > 0);
	const changed = $derived(
		mode === 'auto'
			? groups.some((g) => g.isManual)
			: parsed.error === null && parsed.weights.some((w, i) => w !== items[i].current)
	);
	const valid = $derived(ready && changed && (mode === 'auto' || parsed.error === null));

	onMount(() => {
		dialog.showModal();
		if (mode === 'manual') {
			const selected = dialog.querySelector<HTMLInputElement>('input[data-selected="true"]');
			selected?.focus();
			selected?.select();
		} else {
			dialog.querySelector<HTMLButtonElement>('button[aria-pressed="true"]')?.focus();
		}
		if (mode === 'ai') void generate();
		return () => request?.abort();
	});

	async function generate() {
		if (generating || suggestions.length) return;
		generating = true;
		aiError = '';
		const controller = new AbortController();
		request = controller;
		const timer = setTimeout(() => controller.abort(), 90000);
		const body = new FormData();
		body.set('mapelId', String(mapelId));
		body.set('snapshot', snapshot);
		try {
			const res = await fetch('?/saranBobotLingkup', {
				method: 'POST',
				body,
				signal: controller.signal
			});
			const result = deserialize(await res.text());
			if (result.type === 'success' && Array.isArray(result.data?.saran)) {
				suggestions = result.data.saran;
			} else {
				aiError =
					result.type === 'failure' && typeof result.data?.fail === 'string'
						? result.data.fail
						: 'Saran AI belum tersedia. Coba lagi atau pilih Bagi rata.';
			}
		} catch {
			aiError = 'Belum ada jawaban dari AI. Periksa koneksi atau pilih Bagi rata.';
		} finally {
			clearTimeout(timer);
			generating = false;
		}
	}

	async function saved() {
		close();
		toast('Bobot lingkup tersimpan dan nilai sudah dihitung ulang.', 'success');
		await invalidate('app:asesmen-sumatif');
	}
</script>

<dialog
	bind:this={dialog}
	aria-labelledby="lingkup-title"
	oncancel={(e) => (saving ? e.preventDefault() : close())}
	class="m-auto w-[calc(100%-1.25rem)] max-w-xl rounded-2xl bg-white p-0 text-slate-900 shadow-xl backdrop:bg-slate-950/45 dark:bg-zinc-900 dark:text-zinc-100"
>
	<FormEnhance
		action="?/ubahBobotLingkup"
		class="flex max-h-[90dvh] flex-col text-sm"
		onsuccess={saved}
		onfailure={({ data }) =>
			(serverError = String(data?.fail || 'Gagal menyimpan bobot. Coba lagi.'))}
		submitStateChange={(value) => (saving = value)}
		showToast={false}
		updateAfterSuccess={false}
	>
		{#snippet children({ submitting })}
			<input type="hidden" name="mapelId" value={mapelId} />
			<input type="hidden" name="snapshot" value={snapshot} />
			{#if mode === 'auto'}<input type="hidden" name="reset" value="1" />{/if}
			<header class="border-b border-slate-200 p-4 dark:border-zinc-700">
				<h2 id="lingkup-title" class="text-base font-bold">Bobot lingkup formatif</h2>
				<p class="mt-0.5 text-sm text-slate-600 dark:text-zinc-300">
					{mapelNama} · {items.length} lingkup
				</p>
				<div
					class="mt-3 grid grid-cols-3 gap-1 rounded-xl bg-slate-100 p-1 text-xs font-semibold dark:bg-zinc-800"
					role="group"
					aria-label="Cara membagi bobot"
				>
					{#each ['auto', 'ai', 'manual'] as choice (choice)}
						<button
							type="button"
							class="flex min-h-10 items-center justify-center gap-1 rounded-lg px-1 aria-pressed:bg-white aria-pressed:text-blue-700 aria-pressed:shadow-sm hover:text-blue-600 dark:aria-pressed:bg-zinc-700 dark:aria-pressed:text-blue-300"
							aria-pressed={mode === choice}
							disabled={submitting || (choice === 'ai' && items.length < 2)}
							onclick={() => {
								mode = choice as Mode;
								if (mode === 'ai') void generate();
							}}
						>
							{#if choice === 'ai'}<Icon name="sparkles" class="size-3.5" />Saran AI{:else if choice === 'auto'}Bagi
								rata{:else}Manual{/if}
						</button>
					{/each}
				</div>
				<div class="mt-2.5 text-xs leading-5 text-slate-600 dark:text-zinc-300">
					{#if mode === 'auto'}
						Bobot dibagi rata dan menyesuaikan otomatis saat jumlah lingkup berubah. Angka di tabel
						dibulatkan.
					{:else if mode === 'ai'}
						AI meninjau materi dan TP tanpa data murid. Sesuaikan saran dengan pembelajaran di
						kelas.
					{:else}
						Isi persentase tiap lingkup hingga totalnya 100%.
					{/if}
				</div>
			</header>
			<div class="min-h-0 overflow-y-auto overscroll-contain">
				{#if mode === 'ai' && generating}
					<p role="status" class="flex items-center justify-center gap-2 px-4 py-8 text-sm">
						<span class="loading loading-spinner loading-sm"></span>AI sedang meninjau {items.length}
						lingkup…
					</p>
				{:else if mode === 'ai' && aiError}
					<div class="p-4">
						<p role="alert">{aiError}</p>
						<button
							type="button"
							class="mt-2 min-h-10 font-semibold text-blue-700 dark:text-blue-300"
							onclick={generate}>Coba lagi</button
						>
					</div>
				{:else}
					<div
						class="sticky top-0 z-10 flex items-center gap-2 bg-slate-50 px-4 py-2 text-right text-xs font-semibold text-slate-600 dark:bg-zinc-800 dark:text-zinc-300"
					>
						<span class="flex-1 text-left">Lingkup materi</span><span class="w-16">Saat ini</span
						><span class="w-20">{mode === 'ai' ? 'Saran AI' : 'Usulan'}</span>
					</div>
					{#each items as item, i (item.id)}
						<div class="border-b border-slate-100 px-4 py-3 last:border-0 dark:border-zinc-800">
							<div class="flex items-center gap-2 text-right tabular-nums">
								<div class="min-w-0 flex-1 text-left text-[13px] leading-5 wrap-anywhere">
									<span class="font-semibold">{item.name}</span>
									<span class="ml-1 inline-block text-xs text-slate-500 dark:text-zinc-400"
										>{item.count} TP</span
									>
								</div>
								<span
									class="w-16 shrink-0 text-xs {item.current === 0
										? 'font-semibold text-amber-700 dark:text-amber-400'
										: 'text-slate-600 dark:text-zinc-300'}">{percent.format(item.current)}%</span
								>
								{#if mode === 'manual'}
									<label class="relative w-20 shrink-0">
										<input
											aria-label={'Bobot ' + item.name + ' (%)'}
											data-selected={item.key === focusedKey}
											class="min-h-10 w-full scroll-mt-10 rounded-lg border border-slate-400 bg-transparent pr-5 pl-1 text-right text-base focus:border-blue-600 dark:border-zinc-600"
											name={'bobot.' + item.id}
											inputmode="decimal"
											required
											bind:value={manual[i]}
											readonly={submitting}
										/>
										<span
											class="pointer-events-none absolute top-1/2 right-1.5 -translate-y-1/2 text-xs"
											>%</span
										>
									</label>
								{:else}
									<span class="w-20 shrink-0 font-semibold text-blue-700 dark:text-blue-300"
										>{percent.format(mode === 'auto' ? equal : (proposals[i]?.bobot ?? 0))}%</span
									>
									{#if mode === 'ai'}<input
											type="hidden"
											name={'bobot.' + item.id}
											value={proposals[i]?.bobot}
										/>{/if}
								{/if}
							</div>
							{#if mode === 'ai'}<p
									class="mt-1 text-xs leading-5 wrap-anywhere text-slate-600 dark:text-zinc-300"
								>
									{proposals[i]?.alasan}
								</p>{/if}
						</div>
					{/each}
				{/if}
			</div>
			<footer class="border-t border-slate-200 p-4 dark:border-zinc-700">
				{#if ready}
					<div class="flex items-center justify-between gap-2 text-xs font-semibold">
						{#if mode !== 'auto' && parsed.error}
							<p class="text-red-700 dark:text-red-300">{parsed.error}</p>
						{:else if !changed}
							<span>Belum ada perubahan bobot.</span>
						{:else if mode === 'manual' && parsed.error === null}
							<span
								>Total usulan {percent.format(parsed.total)}%
								{#if parsed.weights.includes(0)}
									· Ada lingkup berbobot 0%{/if}
							</span>
						{:else}
							<span>Total usulan 100%</span>
						{/if}
						{#if mode === 'ai'}
							<button
								type="button"
								class="py-1 text-blue-700 dark:text-blue-300"
								disabled={submitting}
								onclick={() => {
									manual = [...values];
									mode = 'manual';
								}}>Edit saran</button
							>
						{/if}
					</div>
					<p class="mt-1.5 text-xs leading-5 text-slate-600 dark:text-zinc-300">
						Nilai formatif dan akhir bisa berubah setelah disimpan. Nilai tiap TP dan bobot F, S, AS
						tetap.
					</p>
				{/if}
				{#if serverError}<p role="alert" class="mt-1 text-xs text-red-700 dark:text-red-300">
						{serverError}
					</p>{/if}
				<div class="mt-3 flex justify-end gap-2 font-semibold">
					<button
						type="button"
						disabled={submitting}
						class="min-h-11 rounded-xl border border-slate-300 px-4 dark:border-zinc-600"
						onclick={close}>Batal</button
					>
					<button
						type="submit"
						disabled={submitting || !valid}
						class="min-h-11 rounded-xl bg-blue-600 px-4 text-white hover:bg-blue-700 disabled:opacity-50"
					>
						{submitting
							? 'Menyimpan…'
							: mode === 'auto'
								? 'Terapkan bagi rata'
								: mode === 'ai'
									? 'Terapkan saran AI'
									: 'Simpan bobot'}
					</button>
				</div>
			</footer>
		{/snippet}
	</FormEnhance>
</dialog>
