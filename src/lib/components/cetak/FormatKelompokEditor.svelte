<script lang="ts">
	import { enhance } from '$app/forms';
	import Icon from '$lib/components/icon.svelte';
	import type { KelompokRow } from './urutan-mapel.types';

	let {
		kelompokRows = $bindable<KelompokRow[]>([]),
		kelompokPayload,
		hasChanges,
		errorMessage,
		onMoveKelompok,
		onResetDefaults,
		onDiscardChanges,
		onDismissError,
		onSaved,
		onError
	}: {
		kelompokRows: KelompokRow[];
		kelompokPayload: string;
		hasChanges: boolean;
		errorMessage: string | null;
		onMoveKelompok: (index: number, delta: -1 | 1) => void;
		onResetDefaults: () => void;
		onDiscardChanges: () => void;
		onDismissError: () => void;
		onSaved: (message: string) => Promise<void> | void;
		onError: (message: string) => void;
	} = $props();

	let saving = $state(false);
</script>

<form
	method="POST"
	action="?/simpanKelompok"
	use:enhance={() => {
		saving = true;
		onDismissError();
		return async ({ result }) => {
			saving = false;
			if (result.type === 'success') {
				const msg =
					(result.data as { message?: string } | undefined)?.message ??
					'Format kelompok rapor tersimpan.';
				await onSaved(msg);
			} else if (result.type === 'failure') {
				const msg =
					(result.data as { fail?: string } | undefined)?.fail ??
					'Gagal menyimpan format kelompok rapor. Periksa isian lalu coba lagi.';
				onError(msg);
			} else if (result.type === 'error') {
				onError('Koneksi terganggu saat menyimpan format kelompok. Coba lagi.');
			}
		};
	}}
>
	<input type="hidden" name="kelompok" value={kelompokPayload} />

	<div class="border-b border-slate-200 px-4 py-3 sm:px-5 dark:border-zinc-800">
		<div class="flex flex-wrap items-center justify-between gap-2">
			<h2 class="text-sm font-bold text-slate-900 dark:text-zinc-100">Format Kelompok Rapor</h2>
			<span class="text-xs font-medium text-slate-600 tabular-nums dark:text-zinc-400">
				{kelompokRows.length} kelompok
			</span>
		</div>
		<p class="mt-1 flex items-start gap-2 text-xs text-slate-600 dark:text-zinc-400">
			<span aria-hidden="true" class="mt-0.5 shrink-0 text-blue-600 dark:text-blue-400">
				<Icon name="info" class="h-3.5 w-3.5" />
			</span>
			<span>
				Berlaku untuk seluruh kelas di sekolah ini. Sesuaikan nama, urutan, dan huruf kelompok agar
				selaras dengan format Dapodik. Kosongkan huruf untuk penomoran otomatis A, B, C.
			</span>
		</p>
	</div>

	{#if errorMessage}
		<div
			role="alert"
			class="mx-4 mt-3 flex items-start justify-between gap-3 rounded-xl border border-red-300 bg-red-50 px-3.5 py-2.5 text-xs text-red-900 sm:mx-5 dark:border-red-800 dark:bg-red-950/60 dark:text-red-200"
		>
			<div class="flex items-start gap-2">
				<span aria-hidden="true" class="mt-0.5 shrink-0">
					<Icon name="alert" class="h-4 w-4" />
				</span>
				<div>
					<p class="font-semibold">{errorMessage}</p>
					<p class="mt-0.5 text-red-800 dark:text-red-300">
						Periksa nama atau huruf kelompok, lalu simpan ulang.
					</p>
				</div>
			</div>
			<button
				type="button"
				class="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-red-800 transition-colors hover:bg-red-100 dark:text-red-200 dark:hover:bg-red-900/50"
				aria-label="Tutup pesan kesalahan"
				onclick={onDismissError}
			>
				<span aria-hidden="true"><Icon name="close" class="h-3.5 w-3.5" /></span>
			</button>
		</div>
	{/if}

	<div class="space-y-2.5 p-4 sm:p-5">
		{#each kelompokRows as row, idx (row.key || row.labelAsli)}
			<div
				class="flex flex-col gap-3 rounded-xl border p-3 transition-colors md:flex-row md:items-start md:justify-between {row.hidden
					? 'border-dashed border-amber-400 bg-amber-50/40 dark:border-amber-700 dark:bg-amber-950/20'
					: 'border-slate-200 bg-white dark:border-zinc-800 dark:bg-zinc-900/60'}"
			>
				<div class="flex items-center gap-2 md:pt-5">
					<span
						class="inline-flex h-8 min-w-8 items-center justify-center rounded-lg bg-slate-100 px-2 text-xs font-bold text-slate-700 tabular-nums dark:bg-zinc-800 dark:text-zinc-200"
					>
						#{idx + 1}
					</span>
					<button
						type="button"
						class="inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg border border-[#7e8b9b] bg-white text-slate-700 transition-colors hover:bg-slate-100 active:bg-slate-200 disabled:opacity-40 sm:h-8 sm:min-h-8 sm:w-8 sm:min-w-8 dark:border-zinc-500 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800"
						title="Geser kelompok naik"
						aria-label={`Geser kelompok ${row.label || row.labelAsli} ke atas`}
						disabled={idx <= 0}
						onclick={() => onMoveKelompok(idx, -1)}
					>
						<span aria-hidden="true"><Icon name="up" class="h-3.5 w-3.5" /></span>
					</button>
					<button
						type="button"
						class="inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg border border-[#7e8b9b] bg-white text-slate-700 transition-colors hover:bg-slate-100 active:bg-slate-200 disabled:opacity-40 sm:h-8 sm:min-h-8 sm:w-8 sm:min-w-8 dark:border-zinc-500 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800"
						title="Geser kelompok turun"
						aria-label={`Geser kelompok ${row.label || row.labelAsli} ke bawah`}
						disabled={idx >= kelompokRows.length - 1}
						onclick={() => onMoveKelompok(idx, 1)}
					>
						<span aria-hidden="true"><Icon name="down" class="h-3.5 w-3.5" /></span>
					</button>
				</div>

				<div class="grid min-w-0 flex-1 gap-3 sm:grid-cols-[4.5rem_minmax(0,1fr)]">
					<div class="flex flex-col gap-1">
						<label
							for={`huruf-kelompok-${idx}`}
							class="text-xs font-semibold text-slate-700 dark:text-zinc-300"
						>
							Huruf
						</label>
						<input
							id={`huruf-kelompok-${idx}`}
							type="text"
							maxlength="1"
							class="min-h-11 w-full rounded-xl border border-[#7e8b9b] bg-white px-2 text-center text-sm font-bold text-slate-900 uppercase placeholder:text-slate-500 focus:border-blue-600 sm:h-9 sm:min-h-9 sm:text-xs dark:border-zinc-500 dark:bg-zinc-900 dark:text-zinc-100 dark:placeholder:text-zinc-400 dark:focus:border-blue-400"
							bind:value={row.letter}
							placeholder={String.fromCharCode(65 + idx)}
						/>
					</div>

					<div class="flex min-w-0 flex-col gap-1">
						<label
							for={`nama-kelompok-${idx}`}
							class="text-xs font-semibold text-slate-700 dark:text-zinc-300"
						>
							Nama kelompok di rapor
						</label>
						<input
							id={`nama-kelompok-${idx}`}
							type="text"
							maxlength="120"
							class="min-h-11 w-full rounded-xl border border-[#7e8b9b] bg-white px-3 text-sm font-medium text-slate-900 placeholder:text-slate-500 focus:border-blue-600 sm:h-9 sm:min-h-9 sm:text-xs dark:border-zinc-500 dark:bg-zinc-900 dark:text-zinc-100 dark:placeholder:text-zinc-400 dark:focus:border-blue-400"
							bind:value={row.label}
							placeholder={row.labelAsli}
						/>
						{#if row.label.trim() !== row.labelAsli}
							<div
								class="flex flex-wrap items-center gap-2 text-xs text-slate-600 dark:text-zinc-400"
							>
								<span>Bawaan: {row.labelAsli}</span>
								<button
									type="button"
									class="font-semibold text-blue-600 underline hover:text-blue-700 dark:text-blue-400 dark:hover:text-blue-300"
									onclick={() => (row.label = row.labelAsli)}
								>
									Kembalikan
								</button>
							</div>
						{/if}
					</div>
				</div>

				<div class="flex shrink-0 flex-col gap-1 md:pt-5">
					<button
						type="button"
						aria-pressed={!row.hidden}
						class="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl border px-3 text-xs font-semibold transition-colors sm:h-9 sm:min-h-9 {row.hidden
							? 'border-amber-400 bg-amber-100 text-amber-900 hover:bg-amber-200/70 dark:border-amber-700 dark:bg-amber-950/80 dark:text-amber-200 dark:hover:bg-amber-900/70'
							: 'border-[#7e8b9b] bg-white text-slate-800 hover:bg-slate-100 active:bg-slate-200 dark:border-zinc-500 dark:bg-zinc-800 dark:text-zinc-100 dark:hover:bg-zinc-700'}"
						onclick={() => (row.hidden = !row.hidden)}
					>
						{#if row.hidden}
							<span aria-hidden="true"><Icon name="eye-off" class="h-3.5 w-3.5" /></span>
							<span>Disembunyikan</span>
						{:else}
							<span aria-hidden="true"><Icon name="eye" class="h-3.5 w-3.5" /></span>
							<span>Tampil</span>
						{/if}
					</button>
				</div>
			</div>
		{:else}
			<div
				class="rounded-xl border border-slate-200 bg-slate-50 px-4 py-6 text-center text-xs text-slate-600 dark:border-zinc-800 dark:bg-zinc-800/40 dark:text-zinc-400"
			>
				Kelompok rapor akan muncul otomatis setelah mata pelajaran tersedia pada kelas terpilih.
			</div>
		{/each}
	</div>

	<div
		class="flex flex-col gap-3 border-t border-slate-200 bg-slate-50/80 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between sm:px-5 dark:border-zinc-800 dark:bg-zinc-900/80"
	>
		<div>
			{#if kelompokRows.length > 0}
				<button
					type="button"
					class="inline-flex min-h-11 items-center justify-center rounded-xl border border-[#7e8b9b] bg-white px-3.5 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-100 active:bg-slate-200 sm:min-h-9 dark:border-zinc-500 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800"
					disabled={saving}
					onclick={onResetDefaults}
				>
					Reset ke Bawaan
				</button>
			{/if}
		</div>

		<div class="flex flex-wrap items-center justify-end gap-2">
			{#if hasChanges}
				<button
					type="button"
					class="inline-flex min-h-11 items-center justify-center rounded-xl border border-[#7e8b9b] bg-white px-3.5 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-100 active:bg-slate-200 sm:min-h-9 dark:border-zinc-500 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800"
					disabled={saving}
					onclick={onDiscardChanges}
				>
					Batalkan
				</button>
			{/if}
			<button
				type="submit"
				class="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl bg-blue-600 px-4 text-xs font-semibold text-white transition-colors hover:bg-blue-700 active:bg-blue-800 disabled:opacity-50 sm:min-h-9"
				disabled={saving || kelompokRows.length === 0}
			>
				{#if saving}
					<span class="loading loading-spinner loading-xs" aria-hidden="true"></span>
					<span>Menyimpan...</span>
				{:else}
					<span aria-hidden="true"><Icon name="save" class="h-3.5 w-3.5" /></span>
					<span>Simpan Format Kelompok</span>
				{/if}
			</button>
		</div>
	</div>
</form>
