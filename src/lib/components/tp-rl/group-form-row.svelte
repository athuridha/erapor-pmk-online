<script lang="ts">
	import FormEnhance from '$lib/components/form-enhance.svelte';
	import Icon from '$lib/components/icon.svelte';
	import { isObservasiFormatif } from '$lib/rapor-modes';
	import type { MapelKelasDiampu } from '$lib/server/mapel-tp';
	import { onDestroy, onMount } from 'svelte';
	import TargetKelasSyncPicker from './target-kelas-sync-picker.svelte';
	import type { GroupFormState } from './types';

	interface Props {
		rowNumber: number;
		form: GroupFormState;
		teknikPenilaianList?: Array<{ id: number; nama: string; singkatan: string }>;
		onLingkupMateriInput: (value: string) => void;
		onEntryInput: (index: number, value: string) => void;
		onTeknikInput?: (index: number, value: number | null) => void;
		onReportChoice: (index: number, value: boolean) => void;
		onOpenDeleteEntry: (index: number) => void;
		onSubmitSuccess: () => void;
		onFormRegistered: (formId: string) => void;
		onSubmittingChange: (submitting: boolean) => void;
		kelasDiampuLain?: MapelKelasDiampu[];
		currentKelasNama?: string;
		currentJurusanKode?: string | null;
	}

	let {
		rowNumber,
		form,
		teknikPenilaianList = [],
		onLingkupMateriInput,
		onEntryInput,
		onTeknikInput,
		onReportChoice,
		onOpenDeleteEntry,
		onSubmitSuccess,
		onFormRegistered,
		onSubmittingChange,
		kelasDiampuLain = [],
		currentKelasNama = '',
		currentJurusanKode = null
	}: Props = $props();

	function createFormId() {
		const cryptoApi = typeof globalThis !== 'undefined' ? globalThis.crypto : undefined;
		if (cryptoApi?.randomUUID) {
			try {
				return cryptoApi.randomUUID();
			} catch {
				// Fallback below when insecure context disables randomUUID.
			}
		}
		return `form-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
	}

	const formId = createFormId();

	onMount(() => {
		onFormRegistered(formId);
		onSubmittingChange(false);
	});

	onDestroy(() => {
		onFormRegistered('');
		onSubmittingChange(false);
	});

	function shouldShowDeleteButton(entry: GroupFormState['entries'][number]) {
		if (entry.deleted) return false;
		const trimmedDeskripsi = entry.deskripsi.trim();
		if (form.mode === 'edit') {
			return !(entry.id === undefined && trimmedDeskripsi === '');
		}
		return trimmedDeskripsi.length > 0;
	}
</script>

<tr class="bg-blue-50/35 dark:bg-blue-950/15">
	<td class="w-12 px-3.5 py-4 text-center align-top">
		<div class="flex h-5 items-center justify-center">
			<input
				type="checkbox"
				class="checkbox checkbox-sm rounded border-slate-300 opacity-40 dark:border-zinc-600"
				disabled
				aria-label="Sedang mengisi formulir lingkup materi"
			/>
		</div>
	</td>

	<td
		class="w-12 px-2.5 py-4 text-center align-top text-xs leading-5 font-bold text-blue-600 tabular-nums dark:text-blue-400"
	>
		{rowNumber}
	</td>

	<td class="px-3.5 py-4 align-top" colspan="2">
		<label
			class="mb-1.5 block text-[11px] font-semibold text-slate-700 dark:text-zinc-300"
			for={`lingkup-${formId}`}
		>
			Nama Lingkup Materi
		</label>
		<textarea
			id={`lingkup-${formId}`}
			form={formId}
			class="min-h-28 w-full rounded-xl border border-slate-300 bg-white p-2.5 text-xs leading-relaxed text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:placeholder:text-zinc-500"
			value={form.lingkupMateri}
			name="lingkupMateri"
			placeholder="Contoh: Jaringan Lokal dan Internet"
			required
			oninput={(event) => onLingkupMateriInput((event.currentTarget as HTMLTextAreaElement).value)}
		></textarea>
	</td>

	<td class="px-3.5 py-4 align-top" colspan="2">
		<div class="mb-1.5 text-[11px] font-semibold text-slate-700 dark:text-zinc-300">
			Butir Tujuan Pembelajaran ( Maks. disarankan 95 karakter untuk Dapodik )
		</div>

		<div class="flex flex-col gap-2.5">
			{#each form.entries as entry, entryIndex (`${entry.id ?? 'new'}-${entryIndex}`)}
				{@const teknik = teknikPenilaianList.find((t) => t.id === entry.teknikPenilaianId)}
				{@const showInReport = entry.deskripsiDiRapor ?? !isObservasiFormatif('formatif', teknik)}
				<input
					type="hidden"
					form={formId}
					name={`entries.${entryIndex}.id`}
					value={entry.id ?? ''}
				/>
				{#if entry.deleted}
					<input type="hidden" form={formId} name={`entries.${entryIndex}.deskripsi`} value="" />
				{:else}
					<div
						class="flex flex-col gap-2 rounded-xl border border-slate-200 bg-white p-3 shadow-2xs dark:border-zinc-800 dark:bg-zinc-900"
					>
						<div class="flex items-start gap-2">
							<span
								class="pt-2 text-xs font-semibold text-slate-500 tabular-nums dark:text-zinc-400"
							>
								{entryIndex + 1}.
							</span>
							<textarea
								form={formId}
								class="min-h-20 flex-1 rounded-xl border border-slate-300 bg-white p-2.5 text-xs leading-relaxed text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100 dark:placeholder:text-zinc-500"
								value={entry.deskripsi}
								name={`entries.${entryIndex}.deskripsi`}
								aria-label={`Tujuan pembelajaran ${entryIndex + 1}`}
								placeholder="Tuliskan deskripsi tujuan pembelajaran..."
								required={form.mode === 'create' && entryIndex === 0}
								oninput={(event) =>
									onEntryInput(entryIndex, (event.currentTarget as HTMLTextAreaElement).value)}
							></textarea>
							{#if shouldShowDeleteButton(entry)}
								<button
									type="button"
									class="inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg border border-rose-200 bg-rose-50 text-rose-600 transition-colors hover:bg-rose-100 dark:border-rose-900/60 dark:bg-rose-950/50 dark:text-rose-300 dark:hover:bg-rose-950"
									title="Hapus tujuan pembelajaran ini"
									aria-label={`Hapus tujuan pembelajaran ${entryIndex + 1}`}
									onclick={() => onOpenDeleteEntry(entryIndex)}
								>
									<Icon name="del" class="h-3.5 w-3.5" />
								</button>
							{/if}
						</div>

						<div class="flex flex-wrap items-center justify-between gap-2 pl-5">
							{#if teknikPenilaianList && teknikPenilaianList.length > 0}
								<div class="flex flex-wrap items-center gap-2">
									<label
										class="shrink-0 text-xs font-medium text-slate-600 dark:text-zinc-400"
										for={`tp-teknik-${entryIndex}`}
									>
										Teknik Penilaian:
									</label>
									<div class="relative flex w-56 items-center">
										<select
											id={`tp-teknik-${entryIndex}`}
											form={formId}
											name={`entries.${entryIndex}.teknikPenilaianId`}
											class="h-8 w-full cursor-pointer appearance-none truncate rounded-lg border border-slate-300 bg-white pr-7 pl-2.5 text-xs font-medium text-slate-900 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
											value={entry.teknikPenilaianId ? String(entry.teknikPenilaianId) : ''}
											onchange={(e) => {
												const val = (e.currentTarget as HTMLSelectElement).value;
												onTeknikInput?.(entryIndex, val ? Number(val) : null);
											}}
										>
											<option value="">Pilih Teknik (Opsional)</option>
											{#each teknikPenilaianList as teknik (teknik.id)}
												<option value={String(teknik.id)}>
													{teknik.nama} ({teknik.singkatan})
												</option>
											{/each}
										</select>
										<span
											aria-hidden="true"
											class="pointer-events-none absolute right-2 flex items-center text-slate-400 dark:text-zinc-400"
										>
											<Icon name="down" class="h-3 w-3" />
										</span>
									</div>
								</div>
							{/if}
							<div class="flex flex-wrap items-center gap-2">
								<label
									class="text-xs font-medium text-slate-600 dark:text-zinc-400"
									for={`tp-rapor-${entryIndex}`}
								>
									Masukkan TP ke deskripsi rapor?
								</label>
								<select
									id={`tp-rapor-${entryIndex}`}
									form={formId}
									name={`entries.${entryIndex}.deskripsiDiRapor`}
									class="app-select h-9 w-56 max-w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-medium text-slate-900 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
									value={showInReport ? '1' : '0'}
									onchange={(event) =>
										onReportChoice(entryIndex, event.currentTarget.value === '1')}
								>
									<option value="1">Ya, gunakan deskripsi TP</option>
									<option value="0">Tidak, hanya hitung nilainya</option>
								</select>
							</div>
							<span class="text-[11px] text-slate-500 tabular-nums dark:text-zinc-400">
								{entry.deskripsi.length}/95 karakter
							</span>
						</div>
					</div>
				{/if}
			{/each}
		</div>

		{#if kelasDiampuLain && kelasDiampuLain.length > 0}
			<div class="mt-2.5">
				<TargetKelasSyncPicker
					{formId}
					{kelasDiampuLain}
					{currentKelasNama}
					{currentJurusanKode}
					label="Terapkan juga ke kelas lain"
				/>
			</div>
		{/if}

		<FormEnhance
			id={formId}
			action="?/save"
			onsuccess={onSubmitSuccess}
			submitStateChange={onSubmittingChange}
		>
			{#snippet children({ submitting })}
				<input name="mode" value={form.mode} hidden />
				<button type="submit" class="hidden" aria-hidden="true" disabled={submitting}></button>
			{/snippet}
		</FormEnhance>
	</td>
</tr>
