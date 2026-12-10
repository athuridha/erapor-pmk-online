<script lang="ts">
	import FormEnhance from '$lib/components/form-enhance.svelte';
	import Icon from '$lib/components/icon.svelte';
	import { extractActionError } from './helpers';
	import type { Perusahaan } from './types';

	let {
		open = false,
		perusahaan = null,
		onClose,
		onSaved
	}: {
		open: boolean;
		perusahaan: Perusahaan | null;
		onClose: () => void;
		onSaved: () => void;
	} = $props();

	let submitting = $state(false);
	let errorMessage = $state<string | null>(null);

	let namaVal = $state('');
	let alamatVal = $state('');
	let bidangVal = $state('');
	let pembimbingVal = $state('');
	let teleponVal = $state('');

	const isEdit = $derived(perusahaan !== null);
	const action = $derived(isEdit ? '?/ubahPerusahaan' : '?/tambahPerusahaan');

	$effect(() => {
		if (!open) {
			errorMessage = null;
			return;
		}
		if (perusahaan) {
			namaVal = perusahaan.nama ?? '';
			alamatVal = perusahaan.alamat ?? '';
			bidangVal = perusahaan.bidangUsaha ?? '';
			pembimbingVal = perusahaan.pembimbing ?? '';
			teleponVal = perusahaan.telepon ?? '';
		} else {
			namaVal = '';
			alamatVal = '';
			bidangVal = '';
			pembimbingVal = '';
			teleponVal = '';
		}
		errorMessage = null;
	});

	const inputClass =
		'h-11 w-full rounded-xl border border-[#7e8b9b] bg-white px-3 text-xs text-slate-900 placeholder:text-slate-500 focus-visible:border-blue-600 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 sm:h-9 dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100 dark:placeholder:text-zinc-400';
</script>

<svelte:window
	onkeydown={(event) => {
		if (open && event.key === 'Escape') onClose();
	}}
/>

{#if open}
	<div
		class="modal modal-open bg-slate-950/45 backdrop-blur-[2px]"
		tabindex="-1"
		role="dialog"
		aria-modal="true"
		aria-labelledby="pkl-perusahaan-modal-title"
		onkeydown={(event) => {
			if (event.key === 'Escape') onClose();
		}}
	>
		<dialog
			class="modal-box relative z-10 max-h-[90dvh] w-full max-w-lg overflow-y-auto rounded-2xl border border-slate-200/80 bg-white p-5 text-slate-900 shadow-2xl dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-100"
			open
		>
			<div
				class="flex items-start justify-between gap-3 border-b border-slate-200 pb-3 dark:border-zinc-800"
			>
				<div>
					<h2
						id="pkl-perusahaan-modal-title"
						class="text-base font-bold text-slate-900 dark:text-zinc-100"
					>
						{isEdit ? 'Ubah Perusahaan Mitra' : 'Tambah Perusahaan Mitra'}
					</h2>
					<p class="mt-0.5 text-xs text-slate-600 dark:text-zinc-400">
						Catat profil dunia usaha atau industri tempat murid melaksanakan PKL.
					</p>
				</div>
				<button
					type="button"
					class="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 dark:text-zinc-300 dark:hover:bg-zinc-800"
					onclick={onClose}
					aria-label="Tutup dialog"
				>
					<span aria-hidden="true"><Icon name="close" class="h-4 w-4" /></span>
				</button>
			</div>

			{#if errorMessage}
				<div
					role="alert"
					class="mt-3 flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2.5 text-xs text-rose-900 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-200"
				>
					<span aria-hidden="true" class="mt-0.5 shrink-0 text-rose-600 dark:text-rose-400">
						<Icon name="error" class="h-4 w-4" />
					</span>
					<span>{errorMessage}</span>
				</div>
			{/if}

			<FormEnhance
				id="form-perusahaan-pkl"
				{action}
				submitStateChange={(v) => (submitting = v)}
				onsuccess={() => {
					errorMessage = null;
					onSaved();
				}}
				onfailure={({ data: payload }) => {
					errorMessage = extractActionError(payload, 'Data perusahaan gagal disimpan.');
				}}
			>
				{#snippet children({ invalid })}
					{#if isEdit && perusahaan}
						<input type="hidden" name="id" value={perusahaan.id} />
					{/if}
					<div class="mt-4 space-y-3.5">
						<div>
							<label
								for="pkl-perusahaan-nama"
								class="mb-1.5 block text-xs font-semibold text-slate-800 dark:text-zinc-200"
							>
								Nama Perusahaan <span class="text-rose-600 dark:text-rose-400">*</span>
							</label>
							<input
								id="pkl-perusahaan-nama"
								type="text"
								name="nama"
								class={inputClass}
								placeholder="Contoh: PT Astra Honda Motor"
								bind:value={namaVal}
								required
								autocomplete="off"
								aria-invalid={invalid}
							/>
						</div>
						<div>
							<label
								for="pkl-perusahaan-bidang"
								class="mb-1.5 block text-xs font-semibold text-slate-800 dark:text-zinc-200"
							>
								Bidang Usaha
							</label>
							<input
								id="pkl-perusahaan-bidang"
								type="text"
								name="bidangUsaha"
								class={inputClass}
								placeholder="Contoh: Otomotif, Pengembangan Perangkat Lunak"
								bind:value={bidangVal}
								autocomplete="off"
							/>
						</div>
						<div>
							<label
								for="pkl-perusahaan-alamat"
								class="mb-1.5 block text-xs font-semibold text-slate-800 dark:text-zinc-200"
							>
								Alamat
							</label>
							<input
								id="pkl-perusahaan-alamat"
								type="text"
								name="alamat"
								class={inputClass}
								placeholder="Jalan, kecamatan, kabupaten/kota"
								bind:value={alamatVal}
								autocomplete="off"
							/>
						</div>
						<div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
							<div>
								<label
									for="pkl-perusahaan-pembimbing"
									class="mb-1.5 block text-xs font-semibold text-slate-800 dark:text-zinc-200"
								>
									Pembimbing Lapangan
								</label>
								<input
									id="pkl-perusahaan-pembimbing"
									type="text"
									name="pembimbing"
									class={inputClass}
									placeholder="Nama PIC industri"
									bind:value={pembimbingVal}
									autocomplete="off"
								/>
							</div>
							<div>
								<label
									for="pkl-perusahaan-telepon"
									class="mb-1.5 block text-xs font-semibold text-slate-800 dark:text-zinc-200"
								>
									Telepon
								</label>
								<input
									id="pkl-perusahaan-telepon"
									type="tel"
									name="telepon"
									class={inputClass}
									placeholder="08xx / (0267) xxx"
									bind:value={teleponVal}
								/>
							</div>
						</div>
					</div>
				{/snippet}
			</FormEnhance>

			<div
				class="mt-5 flex flex-col-reverse gap-2 border-t border-slate-200 pt-4 sm:flex-row sm:justify-end dark:border-zinc-800"
			>
				<button
					type="button"
					class="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl border border-[#7e8b9b] bg-white px-4 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 sm:min-h-9 dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800"
					onclick={onClose}
				>
					<span aria-hidden="true"><Icon name="close" class="h-3.5 w-3.5" /></span>
					<span>Batal</span>
				</button>
				<button
					type="submit"
					form="form-perusahaan-pkl"
					class="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl bg-blue-600 px-4 text-xs font-semibold text-white transition-colors hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:cursor-not-allowed disabled:opacity-50 sm:min-h-9"
					disabled={submitting}
					aria-busy={submitting}
				>
					{#if submitting}
						<span class="loading loading-spinner loading-xs" aria-hidden="true"></span>
						<span>Menyimpan...</span>
					{:else}
						<span aria-hidden="true"><Icon name="save" class="h-3.5 w-3.5" /></span>
						<span>{isEdit ? 'Simpan Perubahan' : 'Simpan Perusahaan'}</span>
					{/if}
				</button>
			</div>
		</dialog>
		<form method="dialog" class="modal-backdrop bg-transparent">
			<button
				type="submit"
				aria-label="Tutup dialog"
				onclick={(event) => {
					event.preventDefault();
					onClose();
				}}
			>
				tutup
			</button>
		</form>
	</div>
{/if}
