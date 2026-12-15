<script lang="ts">
	import { deserialize } from '$app/forms';
	import { onDestroy } from 'svelte';
	import Icon from '$lib/components/icon.svelte';

	type Tujuan = { id: number; deskripsi: string; lingkupMateri: string };
	type Saran = { deskripsi: string; teknikId: number | null; contohTugas?: string };
	let {
		mapelId,
		lingkup,
		teknikId,
		teknikList,
		tujuan,
		startOpen,
		disabled,
		onPick
	}: {
		mapelId: number;
		lingkup: string;
		teknikId: string;
		teknikList: { id: number; nama: string; singkatan: string }[];
		tujuan: Tujuan[];
		startOpen: boolean;
		disabled: boolean;
		onPick: (deskripsi: string, lingkup?: string, teknik?: number | null) => void;
	} = $props();

	let tpIds = $state<number[]>([]);
	let fokus = $state('');
	let generating = $state(false);
	let error = $state('');
	let options = $state<Saran[]>([]);
	let pertahankan = $state(false);
	let request: AbortController | undefined;
	let panel: HTMLDetailsElement;
	const chosen = $derived(tujuan.filter((t) => tpIds.includes(t.id)));
	const selected = $derived(chosen.length === 1 ? chosen[0] : undefined);
	const selectedScope = $derived(
		chosen.length && chosen.every((t) => t.lingkupMateri === chosen[0].lingkupMateri)
			? chosen[0].lingkupMateri
			: undefined
	);
	const scope = $derived(JSON.stringify([mapelId, lingkup, teknikId, pertahankan, tpIds, fokus]));
	let generatedFor = $state('');
	const fields =
		'mt-1 w-full min-w-0 rounded-lg border border-slate-400 bg-white px-2.5 py-2 text-sm font-normal text-slate-900 focus:border-blue-600 dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100';
	onDestroy(() => request?.abort());

	function useText(text: string, teknik?: number | null) {
		onPick(text, selectedScope, teknik);
		panel.open = false;
		document.getElementById('col-deskripsi-input')?.focus();
	}

	async function generate() {
		if (disabled || generating) return;
		generating = true;
		generatedFor = scope;
		error = '';
		options = [];
		request = new AbortController();
		const body = new FormData();
		body.set('mapelId', String(mapelId));
		for (const id of tpIds) body.append('tpId', String(id));
		body.set('lingkup', selectedScope || lingkup);
		body.set('teknikId', pertahankan ? teknikId : '');
		body.set('fokus', fokus);
		try {
			const response = await fetch('?/generateSumatif', {
				method: 'POST',
				body,
				signal: request.signal
			});
			const result = deserialize(await response.text());
			if (result.type === 'success' && Array.isArray(result.data?.saran)) {
				options = result.data.saran;
			} else {
				error =
					result.type === 'failure' && typeof result.data?.fail === 'string'
						? result.data.fail
						: 'Gagal membuat deskripsi. Coba lagi atau isi secara manual.';
			}
		} catch {
			if (!request.signal.aborted)
				error = 'Koneksi terputus. Coba lagi atau isi deskripsi secara manual.';
		} finally {
			generating = false;
		}
	}
</script>

<details
	bind:this={panel}
	open={startOpen}
	class="rounded-xl border border-blue-200 bg-blue-50/60 text-xs dark:border-blue-800 dark:bg-blue-950/30"
>
	<summary
		class="flex min-h-11 cursor-pointer list-none items-center gap-2 px-3 font-semibold text-blue-800 dark:text-blue-200"
	>
		<Icon name="sparkles" class="size-4" /> Buat Sumatif dari TP dengan AI
		<Icon name="down" class="ml-auto size-4" />
	</summary>
	<div class="space-y-3 px-3 pb-3">
		<p class="leading-relaxed">
			Sumatif (S) mengukur ketercapaian satu atau beberapa TP. Guru bisa memakai ujian praktik, tes
			tertulis, atau proyek.
		</p>
		{#if tujuan.length}
			<fieldset disabled={generating || disabled}>
				<legend class="mb-1 font-semibold">TP yang dinilai dalam satu asesmen</legend>
				<div class="mb-1 flex items-center justify-between gap-2">
					<span
						>{tpIds.length
							? tpIds.length + ' TP dipilih'
							: 'Semua TP (' + tujuan.length + ')'}</span
					>
					{#if tpIds.length}
						<button type="button" class="min-h-8 font-medium underline" onclick={() => (tpIds = [])}
							>Gunakan semua</button
						>
					{/if}
				</div>
				<div
					class="max-h-40 divide-y divide-slate-200 overflow-y-auto rounded-lg border border-slate-300 bg-white dark:divide-zinc-700 dark:border-zinc-600 dark:bg-zinc-900"
				>
					{#each tujuan as tp, i (tp.id)}
						<label
							class="flex cursor-pointer items-start gap-2 p-2.5 leading-relaxed has-checked:bg-blue-50 dark:has-checked:bg-blue-950"
						>
							<input
								type="checkbox"
								name="tp-acuan"
								class="mt-0.5 size-4 shrink-0 accent-blue-600"
								value={tp.id}
								bind:group={tpIds}
							/>
							<span class="min-w-0 break-words"
								><strong class="block">TP {i + 1} · {tp.lingkupMateri}</strong>{tp.deskripsi}</span
							>
						</label>
					{/each}
				</div>
			</fieldset>
			{#if selected}
				<button
					type="button"
					class="font-semibold text-blue-700 underline underline-offset-2 dark:text-blue-300"
					disabled={disabled || generating}
					onclick={() => useText(selected!.deskripsi)}>Gunakan teks TP ini</button
				>
			{/if}
		{/if}
		<label class="block font-medium"
			>Fokus penilaian{tujuan.length ? ' (opsional)' : ''}
			<textarea
				class={fields}
				rows="2"
				maxlength="1500"
				bind:value={fokus}
				disabled={generating || disabled}
				placeholder="Misalnya, ujian praktik membuat tabel biaya servis di Excel"></textarea>
		</label>
		{#if teknikId}
			<label class="flex items-center gap-2 cursor-pointer"
				><input
					type="checkbox"
					class="size-4 accent-blue-600"
					bind:checked={pertahankan}
					disabled={generating || disabled}
				/> Pertahankan teknik yang saya pilih</label
			>
		{/if}
		<p class="leading-relaxed text-slate-600 dark:text-zinc-300">
			{#if !teknikList.length}Belum ada teknik penilaian di sekolah. AI hanya menyarankan deskripsi.
			{:else if !teknikId || !pertahankan}AI memilih teknik penilaian sesuai TP dan fokus penilaian.{/if}
			Hindari menulis nama atau nilai murid.
		</p>
		<button
			type="button"
			class="inline-flex min-h-10 w-full items-center justify-center gap-2 rounded-lg bg-blue-600 px-3 font-semibold text-white hover:bg-blue-700 disabled:opacity-60"
			disabled={disabled || generating || (!tujuan.length && !fokus.trim())}
			aria-disabled={disabled || generating || (!tujuan.length && !fokus.trim())}
			onclick={generate}
		>
			{#if generating}<span class="loading loading-spinner loading-xs"></span>Menyusun deskripsi…
			{:else if options.length && scope === generatedFor}Buat saran lain
			{:else}Buat saran dengan AI{/if}
		</button>
		{#if error && scope === generatedFor}<p role="alert" class="text-red-700 dark:text-red-300">
				{error}
			</p>{/if}
		{#if options.length && scope === generatedFor}
			<p role="status">
				Pilih saran untuk mengisi deskripsi dan teknik. Contoh tugas hanya untuk panduan guru.
			</p>
			{#each options as opsi (opsi.deskripsi)}
				{@const metode = teknikList.find((t) => t.id === opsi.teknikId)}
				<button
					type="button"
					class="block w-full rounded-lg border border-blue-200 bg-white p-3 text-left text-sm leading-relaxed break-words hover:border-blue-500 dark:border-blue-800 dark:bg-zinc-900"
					{disabled}
					onclick={() => useText(opsi.deskripsi, opsi.teknikId)}
				>
					{#if metode}<span class="block text-xs font-semibold text-blue-700 dark:text-blue-300"
							>{metode.nama} ({metode.singkatan})</span
						>{/if}
					{opsi.deskripsi}
					{#if opsi.contohTugas}<span
							class="mt-1.5 block text-xs leading-relaxed text-slate-600 dark:text-zinc-300"
							><strong>Contoh tugas</strong> · {opsi.contohTugas}</span
						>{/if}</button
				>
			{/each}
		{/if}
	</div>
</details>
