<script lang="ts">
	import FormEnhance from '$lib/components/form-enhance.svelte';
	import Icon from '$lib/components/icon.svelte';
	import { extractActionError } from './helpers';
	import type { Tujuan } from './types';

	let {
		tujuan = null,
		onClose,
		onSaved
	}: {
		tujuan: Tujuan | null;
		onClose: () => void;
		onSaved: () => void;
	} = $props();

	let submitting = $state(false);
	let errorMessage = $state<string | null>(null);
	let urutanVal = $state('1');
	let deskripsiVal = $state('');

	$effect(() => {
		if (tujuan) {
			urutanVal = String(tujuan.urutan ?? 1);
			deskripsiVal = tujuan.deskripsi ?? '';
			errorMessage = null;
		}
	});
</script>

<svelte:window
	onkeydown={(event) => {
		if (tujuan && event.key === 'Escape') onClose();
	}}
/>

{#if tujuan}
	<div
		class="modal modal-open bg-slate-950/45 backdrop-blur-[2px]"
		tabindex="-1"
		role="dialog"
		aria-modal="true"
		aria-labelledby="pkl-tujuan-modal-title"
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
						id="pkl-tujuan-modal-title"
						class="text-base font-bold text-slate-900 dark:text-zinc-100"
					>
						Ubah Tujuan Pembelajaran PKL
					</h2>
					<p class="mt-0.5 text-xs text-slate-600 dark:text-zinc-400">
						Perubahan langsung tercermin di halaman input nilai tanpa menghapus skor yang sudah ada.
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
				id="form-ubah-tujuan-pkl"
				action="?/ubahTujuan"
				submitStateChange={(v) => (submitting = v)}
				onsuccess={() => {
					errorMessage = null;
					onSaved();
				}}
				onfailure={({ data: payload }) => {
					errorMessage = extractActionError(payload, 'Tujuan pembelajaran gagal diperbarui.');
				}}
			>
				<input type="hidden" name="id" value={tujuan.id} />
				<div class="mt-4 space-y-3.5">
					<div>
						<label
							for="pkl-tujuan-urutan"
							class="mb-1.5 block text-xs font-semibold text-slate-800 dark:text-zinc-200"
						>
							Nomor Urut
						</label>
						<input
							id="pkl-tujuan-urutan"
							type="number"
							name="urutan"
							min="1"
							class="h-11 w-28 rounded-xl border border-[#7e8b9b] bg-white px-3 text-xs text-slate-900 tabular-nums focus-visible:border-blue-600 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 sm:h-9 dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100"
							bind:value={urutanVal}
							required
						/>
					</div>
					<div>
						<label
							for="pkl-tujuan-deskripsi"
							class="mb-1.5 block text-xs font-semibold text-slate-800 dark:text-zinc-200"
						>
							Deskripsi Capaian Pembelajaran PKL <span class="text-rose-600 dark:text-rose-400"
								>*</span
							>
						</label>
						<textarea
							id="pkl-tujuan-deskripsi"
							name="deskripsi"
							rows="3"
							class="w-full rounded-xl border border-[#7e8b9b] bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-500 focus-visible:border-blue-600 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100 dark:placeholder:text-zinc-400"
							bind:value={deskripsiVal}
							required></textarea>
					</div>
				</div>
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
					form="form-ubah-tujuan-pkl"
					class="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl bg-blue-600 px-4 text-xs font-semibold text-white transition-colors hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:cursor-not-allowed disabled:opacity-50 sm:min-h-9"
					disabled={submitting}
					aria-busy={submitting}
				>
					{#if submitting}
						<span class="loading loading-spinner loading-xs" aria-hidden="true"></span>
						<span>Menyimpan...</span>
					{:else}
						<span aria-hidden="true"><Icon name="save" class="h-3.5 w-3.5" /></span>
						<span>Simpan Perubahan</span>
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
