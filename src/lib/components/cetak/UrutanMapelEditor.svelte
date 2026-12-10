<script lang="ts">
	import { enhance } from '$app/forms';
	import { tick } from 'svelte';
	import Icon from '$lib/components/icon.svelte';
	import { jenisMapel } from '$lib/statics';
	import type { KelompokKelasRapor } from '../../../routes/cetak/urutan-mapel/+page.server';
	import type { EditorSection, MapelEditorRow } from './urutan-mapel.types';

	let {
		sections,
		rows,
		selectedGroup,
		selectedGroupKey,
		serializedPayload,
		applyAll = $bindable(false),
		showApplyAll,
		hasChanges,
		errorMessage,
		onMoveWithinGroup,
		onMoveToPositionInGroup,
		onSetKelompok,
		onReorderFlat,
		onResetDraft,
		onDismissError,
		onSaved,
		onError
	}: {
		sections: EditorSection[];
		rows: MapelEditorRow[];
		selectedGroup: KelompokKelasRapor;
		selectedGroupKey: string | null;
		serializedPayload: string;
		applyAll: boolean;
		showApplyAll: boolean;
		hasChanges: boolean;
		errorMessage: string | null;
		onMoveWithinGroup: (sectionIds: number[], id: number, delta: -1 | 1) => void;
		onMoveToPositionInGroup: (sectionIds: number[], id: number, targetPosition: number) => void;
		onSetKelompok: (id: number, value: string) => void;
		onReorderFlat: (fromIdx: number, toIdx: number) => void;
		onResetDraft: () => void;
		onDismissError: () => void;
		onSaved: (message: string) => Promise<void> | void;
		onError: (message: string) => void;
	} = $props();

	const STANDARD_PRESETS = ['Umum', 'Kejuruan', 'Mata Pelajaran Pilihan', 'Muatan Lokal'] as const;

	let saving = $state(false);
	let dragIndex = $state<number | null>(null);
	let dragOverIndex = $state<number | null>(null);
	let editingCustomIds = $state<Record<number, boolean>>({});

	const customOptions = $derived.by(() => {
		const seen = new Set(STANDARD_PRESETS.map((p) => p.toLowerCase()));
		const result: string[] = [];
		for (const row of rows) {
			const val = row.kelompokRapor?.trim();
			if (!val) continue;
			const lower = val.toLowerCase();
			if (seen.has(lower)) continue;
			seen.add(lower);
			result.push(val);
		}
		return result;
	});

	function resolveSelectValue(kelompokRapor: string | null): string {
		const trimmed = kelompokRapor?.trim() ?? '';
		if (!trimmed) return '';
		const presetMatch = STANDARD_PRESETS.find((p) => p.toLowerCase() === trimmed.toLowerCase());
		if (presetMatch) return presetMatch;
		const customMatch = customOptions.find((c) => c.toLowerCase() === trimmed.toLowerCase());
		return customMatch ?? trimmed;
	}

	async function handleSelectChange(id: number, value: string) {
		if (value === '__custom__') {
			editingCustomIds = { ...editingCustomIds, [id]: true };
			await tick();
			document.getElementById(`kelompok-kustom-${id}`)?.focus();
			return;
		}
		onSetKelompok(id, value);
	}

	function exitCustomMode(id: number) {
		const next = { ...editingCustomIds };
		delete next[id];
		editingCustomIds = next;
	}

	function handleDragStart(idx: number, e: DragEvent) {
		dragIndex = idx;
		dragOverIndex = idx;
		e.dataTransfer?.setData('text/plain', String(idx));
		if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
	}

	function handleDragOver(idx: number, e: DragEvent) {
		e.preventDefault();
		if (dragOverIndex !== idx) dragOverIndex = idx;
	}

	function handleDrop(targetIdx: number, e: DragEvent) {
		e.preventDefault();
		if (dragIndex !== null && dragIndex !== targetIdx) {
			onReorderFlat(dragIndex, targetIdx);
		}
		dragIndex = null;
		dragOverIndex = null;
	}

	function handleDragEnd() {
		dragIndex = null;
		dragOverIndex = null;
	}
</script>

<form
	method="POST"
	action="?/simpan"
	use:enhance={() => {
		saving = true;
		onDismissError();
		return async ({ result }) => {
			saving = false;
			if (result.type === 'success') {
				const msg =
					(result.data as { success?: string } | undefined)?.success ??
					'Urutan dan kelompok mapel rapor tersimpan.';
				await onSaved(msg);
			} else if (result.type === 'failure') {
				const msg =
					(result.data as { fail?: string } | undefined)?.fail ??
					'Gagal menyimpan urutan mapel. Periksa isian lalu coba lagi.';
				onError(msg);
			} else if (result.type === 'error') {
				onError('Koneksi terganggu saat menyimpan urutan mapel. Coba lagi.');
			}
		};
	}}
>
	<input type="hidden" name="groupKey" value={selectedGroupKey ?? ''} />
	<input type="hidden" name="items" value={serializedPayload} />
	<input type="hidden" name="applyAll" value={applyAll ? '1' : '0'} />

	<div class="border-b border-slate-200 px-4 py-3 sm:px-5 dark:border-zinc-800">
		<div class="flex flex-wrap items-center justify-between gap-2">
			<h2 class="text-sm font-bold text-slate-900 dark:text-zinc-100">
				Daftar Mapel ({selectedGroup.label})
			</h2>
			<span class="text-xs font-medium text-slate-600 tabular-nums dark:text-zinc-400">
				{rows.length} mata pelajaran
			</span>
		</div>
		<p class="mt-0.5 text-xs text-slate-600 dark:text-zinc-400">
			Tarik baris atau gunakan tombol panah untuk mengurutkan, lalu tentukan kelompok rapor tiap
			mapel.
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
						Periksa koneksi dan susunan mapel, lalu simpan ulang.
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

	<div class="divide-y divide-slate-200 dark:divide-zinc-800">
		{#each sections as section (section.key)}
			{@const sectionIds = section.items.map((e) => e.item.id)}
			{@const topLevelIds = section.items.filter((e) => !e.isSubItem).map((e) => e.item.id)}
			<div>
				<div
					class="flex flex-wrap items-center justify-between gap-2 bg-slate-100 px-4 py-2 sm:px-5 dark:bg-zinc-800/90"
				>
					<div class="flex flex-wrap items-center gap-2">
						<span
							class="text-xs font-bold tracking-wide text-slate-900 uppercase dark:text-zinc-100"
						>
							{section.letter}. {section.label}
						</span>
						{#if section.isHidden}
							<span
								class="inline-flex items-center gap-1 rounded-md border border-amber-400 bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-900 dark:border-amber-700 dark:bg-amber-950/70 dark:text-amber-200"
							>
								<span aria-hidden="true"><Icon name="eye-off" class="h-3 w-3" /></span>
								Disembunyikan di rapor
							</span>
						{/if}
					</div>
					<span class="text-xs font-medium text-slate-600 tabular-nums dark:text-zinc-300">
						{section.items.length} mapel
					</span>
				</div>

				<div role="list" class="divide-y divide-slate-200/80 dark:divide-zinc-800/80">
					{#each section.items as entry, idxInSection (entry.item.id)}
						{@const flatIdx = rows.findIndex((r) => r.id === entry.item.id)}
						{@const isCustomMode = editingCustomIds[entry.item.id] === true}
						{@const isDragSource = dragIndex === flatIdx}
						{@const isDropTarget = dragIndex !== null && dragOverIndex === flatIdx && !isDragSource}
						<div
							draggable="true"
							role="listitem"
							class="flex flex-col gap-3 px-4 py-3 transition-colors sm:px-5 md:flex-row md:items-center md:justify-between {isDragSource
								? 'bg-slate-50 opacity-45 dark:bg-zinc-800/60'
								: isDropTarget
									? 'bg-blue-50/70 ring-2 ring-blue-600/50 ring-inset dark:bg-blue-950/30 dark:ring-blue-400/50'
									: 'hover:bg-slate-50/70 dark:hover:bg-zinc-800/35'}"
							ondragstart={(e) => handleDragStart(flatIdx, e)}
							ondragover={(e) => handleDragOver(flatIdx, e)}
							ondragleave={() => {
								if (dragOverIndex === flatIdx) dragOverIndex = null;
							}}
							ondrop={(e) => handleDrop(flatIdx, e)}
							ondragend={handleDragEnd}
						>
							<div class="flex min-w-0 items-start gap-2.5">
								<div class="flex shrink-0 items-center gap-1.5">
									<span
										class="hidden h-8 w-5 cursor-grab items-center justify-center text-slate-500 hover:text-slate-800 sm:inline-flex dark:text-zinc-400 dark:hover:text-zinc-200"
										title="Tarik untuk mengurutkan"
										aria-hidden="true"
									>
										<Icon name="chevron-up-down" class="h-4 w-4" />
									</span>
									<button
										type="button"
										class="inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg border border-[#7e8b9b] bg-white text-slate-700 transition-colors hover:bg-slate-100 active:bg-slate-200 disabled:opacity-40 sm:h-8 sm:min-h-8 sm:w-8 sm:min-w-8 dark:border-zinc-500 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800 dark:active:bg-zinc-700"
										title="Geser naik"
										aria-label={`Geser ${entry.item.nama} ke atas`}
										disabled={idxInSection <= 0}
										onclick={() => onMoveWithinGroup(sectionIds, entry.item.id, -1)}
									>
										<span aria-hidden="true"><Icon name="up" class="h-3.5 w-3.5" /></span>
									</button>
									<button
										type="button"
										class="inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg border border-[#7e8b9b] bg-white text-slate-700 transition-colors hover:bg-slate-100 active:bg-slate-200 disabled:opacity-40 sm:h-8 sm:min-h-8 sm:w-8 sm:min-w-8 dark:border-zinc-500 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800 dark:active:bg-zinc-700"
										title="Geser turun"
										aria-label={`Geser ${entry.item.nama} ke bawah`}
										disabled={idxInSection >= sectionIds.length - 1}
										onclick={() => onMoveWithinGroup(sectionIds, entry.item.id, 1)}
									>
										<span aria-hidden="true"><Icon name="down" class="h-3.5 w-3.5" /></span>
									</button>
								</div>

								<div class="min-w-0 flex-1 pt-0.5">
									<div class="flex items-center gap-2">
										{#if !entry.isSubItem}
											<input
												type="number"
												min="1"
												max={topLevelIds.length}
												step="1"
												value={entry.nomor}
												aria-label={`Nomor urut ${entry.item.nama}`}
												title="Ketik nomor urut lalu tekan Enter untuk memindahkan tanpa menghapus mapel lain"
												class="h-6 w-12 shrink-0 rounded-md border border-blue-200 bg-blue-50 px-1 text-center text-xs font-bold text-blue-800 tabular-nums focus:border-blue-600 focus:bg-white focus:outline-none dark:border-blue-800 dark:bg-blue-950/70 dark:text-blue-200 dark:focus:border-blue-400 dark:focus:bg-zinc-900"
												onchange={(e) => {
													const nextPos = Math.round(Number(e.currentTarget.value));
													if (Number.isInteger(nextPos) && nextPos >= 1) {
														onMoveToPositionInGroup(topLevelIds, entry.item.id, nextPos);
													}
													e.currentTarget.value = entry.nomor;
												}}
												onkeydown={(e) => {
													if (e.key === 'Enter') {
														e.preventDefault();
														e.currentTarget.blur();
													}
												}}
											/>
										{:else}
											<span
												class="inline-flex h-5 min-w-6 shrink-0 items-center justify-center rounded-md bg-blue-50 px-1.5 text-xs font-bold text-blue-700 tabular-nums dark:bg-blue-950/70 dark:text-blue-300"
											>
												{entry.nomor}
											</span>
										{/if}
										<span
											class="truncate text-sm font-semibold text-slate-900 sm:text-xs dark:text-zinc-100"
										>
											{entry.item.nama}
										</span>
									</div>
									<div class="mt-0.5 text-xs text-slate-600 dark:text-zinc-400">
										Bawaan: {jenisMapel[entry.item.jenis ?? 'wajib']}
										{#if entry.item.kode}
											<span> · {entry.item.kode}</span>
										{/if}
									</div>
								</div>
							</div>

							<div class="flex flex-col gap-1 md:w-60 md:shrink-0">
								<label
									for={isCustomMode
										? `kelompok-kustom-${entry.item.id}`
										: `kelompok-mapel-${entry.item.id}`}
									class="text-xs font-medium text-slate-700 md:sr-only dark:text-zinc-300"
								>
									Kelompok rapor untuk {entry.item.nama}
								</label>

								{#if isCustomMode}
									<div class="flex items-center gap-1.5">
										<input
											id={`kelompok-kustom-${entry.item.id}`}
											type="text"
											maxlength="120"
											class="min-h-11 w-full rounded-xl border border-[#7e8b9b] bg-white px-3 text-sm text-slate-900 placeholder:text-slate-500 focus:border-blue-600 sm:h-9 sm:min-h-9 sm:text-xs dark:border-zinc-500 dark:bg-zinc-900 dark:text-zinc-100 dark:placeholder:text-zinc-400 dark:focus:border-blue-400"
											placeholder="Nama kelompok rapor"
											value={entry.item.kelompokRapor ?? ''}
											oninput={(e) => onSetKelompok(entry.item.id, e.currentTarget.value)}
										/>
										<button
											type="button"
											class="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-xl border border-[#7e8b9b] bg-white text-slate-700 transition-colors hover:bg-slate-100 active:bg-slate-200 sm:h-9 sm:min-h-9 sm:w-9 sm:min-w-9 dark:border-zinc-500 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800"
											title="Kembali ke pilihan kelompok"
											aria-label={`Kembali ke pilihan kelompok untuk ${entry.item.nama}`}
											onclick={() => exitCustomMode(entry.item.id)}
										>
											<span aria-hidden="true"><Icon name="close" class="h-3.5 w-3.5" /></span>
										</button>
									</div>
								{:else}
									<select
										id={`kelompok-mapel-${entry.item.id}`}
										class="app-select min-h-11 w-full rounded-xl border border-[#7e8b9b] bg-white px-3 text-sm font-medium text-slate-900 focus:border-blue-600 sm:h-9 sm:min-h-9 sm:text-xs dark:border-zinc-500 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:border-blue-400"
										value={resolveSelectValue(entry.item.kelompokRapor)}
										onchange={(e) => handleSelectChange(entry.item.id, e.currentTarget.value)}
									>
										<option value="">
											Ikuti bawaan ({jenisMapel[entry.item.jenis ?? 'wajib']})
										</option>
										{#each STANDARD_PRESETS as preset (preset)}
											<option value={preset}>{preset}</option>
										{/each}
										{#each customOptions as customOpt (customOpt)}
											<option value={customOpt}>{customOpt}</option>
										{/each}
										<option value="__custom__">+ Tulis kelompok kustom...</option>
									</select>
								{/if}
							</div>
						</div>
					{/each}
				</div>
			</div>
		{/each}
	</div>

	<div
		class="flex flex-col gap-3 border-t border-slate-200 bg-slate-50/80 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between sm:px-5 dark:border-zinc-800 dark:bg-zinc-900/80"
	>
		<div>
			{#if showApplyAll}
				<label
					class="inline-flex min-h-11 cursor-pointer items-center gap-2.5 text-xs font-medium text-slate-700 sm:min-h-8 dark:text-zinc-300"
				>
					<input type="checkbox" class="checkbox checkbox-xs" bind:checked={applyAll} />
					<span>Terapkan urutan ini ke seluruh tingkat dan jurusan</span>
				</label>
			{/if}
		</div>

		<div class="flex flex-wrap items-center justify-end gap-2">
			{#if hasChanges}
				<button
					type="button"
					class="inline-flex min-h-11 items-center justify-center rounded-xl border border-[#7e8b9b] bg-white px-3.5 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-100 active:bg-slate-200 sm:min-h-9 dark:border-zinc-500 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800"
					disabled={saving}
					onclick={onResetDraft}
				>
					Batalkan
				</button>
			{/if}
			<button
				type="submit"
				class="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl bg-blue-600 px-4 text-xs font-semibold text-white transition-colors hover:bg-blue-700 active:bg-blue-800 disabled:opacity-50 sm:min-h-9"
				disabled={saving || !selectedGroup || rows.length === 0}
			>
				{#if saving}
					<span class="loading loading-spinner loading-xs" aria-hidden="true"></span>
					<span>Menyimpan...</span>
				{:else}
					<span aria-hidden="true"><Icon name="save" class="h-3.5 w-3.5" /></span>
					<span>Simpan Urutan Mapel</span>
				{/if}
			</button>
		</div>
	</div>
</form>
