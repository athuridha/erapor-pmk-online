<script lang="ts">
	import { formatNamaPeserta } from '$lib/nama-peserta';
	import Icon from '$lib/components/icon.svelte';
	import FormEnhance from '$lib/components/form-enhance.svelte';
	import { showModal } from '$lib/components/global-modal.svelte';
	import ImportRaporModal from '$lib/components/absen/import-rapor-modal.svelte';
	import { toast } from '$lib/components/toast.svelte';
	import { searchQueryMarker } from '$lib/utils';

	type RaporRow = {
		id: number;
		no: number;
		nama: string;
		hadir: number;
		sakit: number;
		izin: number;
		alfa: number;
		overridden: boolean;
	};

	type DraftCount = {
		sakit: string;
		izin: string;
		alfa: string;
	};

	let {
		rows,
		search,
		canEdit,
		tableReady,
		kelasId = null,
		totalHariBelajar = 0,
		dateRangeWarning = '',
		onUpdateSuccess
	}: {
		rows: RaporRow[];
		search: string | null;
		canEdit: boolean;
		tableReady: boolean;
		kelasId?: number | null;
		totalHariBelajar?: number;
		dateRangeWarning?: string;
		onUpdateSuccess: () => void | Promise<void>;
	} = $props();

	let drafts = $state<Record<number, DraftCount>>({});
	let lastSnapshotKey = $state('');
	let bulkSubmitting = $state(false);
	let resettingKelas = $state(false);
	let downloadingTemplate = $state(false);
	let importingExcel = $state(false);
	let resetKelasSubmitBtn: HTMLButtonElement | undefined = $state();

	const bulkFormId = 'rapor-bulk-save-form';

	const rowsSnapshotKey = $derived(
		rows.map((r) => `${r.id}:${r.sakit}:${r.izin}:${r.alfa}:${r.overridden ? 1 : 0}`).join('|')
	);

	$effect(() => {
		if (rowsSnapshotKey !== lastSnapshotKey) {
			const next: Record<number, DraftCount> = {};
			for (const r of rows) {
				next[r.id] = {
					sakit: String(r.sakit),
					izin: String(r.izin),
					alfa: String(r.alfa)
				};
			}
			drafts = next;
			lastSnapshotKey = rowsSnapshotKey;
		}
	});

	function parseDraftNumber(raw: string | undefined): number {
		if (!raw || !raw.trim()) return 0;
		const parsed = Math.floor(Number(raw));
		return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
	}

	function updateDraftField(muridId: number, field: keyof DraftCount, rawValue: string) {
		const cleaned = rawValue.replace(/[^\d]/g, '');
		const current = drafts[muridId] ?? { sakit: '0', izin: '0', alfa: '0' };
		drafts = {
			...drafts,
			[muridId]: {
				...current,
				[field]: cleaned
			}
		};
	}

	function normalizeDraftOnBlur(muridId: number, field: keyof DraftCount) {
		const current = drafts[muridId];
		if (!current) return;
		const normalized = String(parseDraftNumber(current[field]));
		if (current[field] !== normalized) {
			drafts = {
				...drafts,
				[muridId]: {
					...current,
					[field]: normalized
				}
			};
		}
	}

	function isRowDirty(row: RaporRow): boolean {
		const draft = drafts[row.id];
		if (!draft) return false;
		return (
			parseDraftNumber(draft.sakit) !== row.sakit ||
			parseDraftNumber(draft.izin) !== row.izin ||
			parseDraftNumber(draft.alfa) !== row.alfa
		);
	}

	const dirtyEntries = $derived.by(() =>
		rows
			.filter((row) => isRowDirty(row))
			.map((row) => {
				const draft = drafts[row.id]!;
				return {
					muridId: row.id,
					sakit: parseDraftNumber(draft.sakit),
					izin: parseDraftNumber(draft.izin),
					alfa: parseDraftNumber(draft.alfa)
				};
			})
	);

	const dirtyPayload = $derived(JSON.stringify(dirtyEntries));
	const overriddenCount = $derived(rows.filter((r) => r.overridden).length);
	const canInteract = $derived(canEdit && tableReady && kelasId != null);

	function discardDraftChanges() {
		const next: Record<number, DraftCount> = {};
		for (const r of rows) {
			next[r.id] = {
				sakit: String(r.sakit),
				izin: String(r.izin),
				alfa: String(r.alfa)
			};
		}
		drafts = next;
	}

	async function handleDownloadTemplate() {
		if (!kelasId || downloadingTemplate) return;
		downloadingTemplate = true;
		try {
			const formData = new FormData();
			formData.append('kelasId', String(kelasId));
			const response = await fetch('/api/absen/rapor/template', {
				method: 'POST',
				body: formData
			});
			if (!response.ok) {
				const errJson = (await response.json().catch(() => null)) as { message?: string } | null;
				toast(errJson?.message ?? 'Gagal mengunduh template Excel', 'error');
				return;
			}

			const blob = await response.blob();
			const objectUrl = window.URL.createObjectURL(blob);
			const link = document.createElement('a');
			link.href = objectUrl;

			const disposition = response.headers.get('content-disposition');
			let filename = 'Template-Ketidakhadiran.xlsx';
			if (disposition) {
				const match = disposition.match(/filename="?([^";\n]+)"?/i);
				if (match?.[1]) filename = match[1];
			}

			link.download = filename;
			document.body.appendChild(link);
			link.click();
			window.URL.revokeObjectURL(objectUrl);
			document.body.removeChild(link);
			toast('Template ketidakhadiran berhasil diunduh', 'success');
		} catch (err) {
			console.error(err);
			toast('Terjadi kesalahan saat mengunduh template', 'error');
		} finally {
			downloadingTemplate = false;
		}
	}

	function openImportModal() {
		if (!canInteract) return;
		let uploader: () => File | null = () => null;

		showModal({
			title: 'Impor Ketidakhadiran dari Excel',
			body: ImportRaporModal,
			bodyProps: {
				setUploader: (fn: () => File | null) => {
					uploader = fn;
				}
			},
			onPositive: {
				label: 'Impor',
				icon: 'import',
				action: async ({ close }) => {
					const file = uploader();
					if (!file) {
						toast('Pilih file Excel (.xlsx) terlebih dahulu.', 'error');
						return;
					}
					if (!file.name.toLowerCase().endsWith('.xlsx')) {
						toast('Hanya file berformat .xlsx yang didukung.', 'error');
						return;
					}

					importingExcel = true;
					try {
						const formData = new FormData();
						formData.append('kelasId', String(kelasId));
						formData.append('file', file);

						const response = await fetch('/api/absen/rapor/import', {
							method: 'POST',
							body: formData
						});
						const result = (await response.json().catch(() => null)) as {
							success?: boolean;
							message?: string;
						} | null;

						if (!response.ok || !result?.success) {
							toast(result?.message ?? 'Gagal mengimpor ketidakhadiran.', 'error');
							return;
						}

						toast(result.message ?? 'Ketidakhadiran berhasil diimpor', 'success');
						close();
						await onUpdateSuccess();
					} catch (err) {
						console.error(err);
						toast('Terjadi kesalahan saat mengimpor file Excel.', 'error');
					} finally {
						importingExcel = false;
					}
				}
			},
			onNeutral: { label: 'Batal', icon: 'close' },
			spreadActions: true,
			dismissible: true
		});
	}

	function confirmResetKelas() {
		if (!canInteract || overriddenCount === 0 || resettingKelas) return;
		showModal({
			title: 'Reset Isian Manual Kelas',
			body: 'Semua angka Sakit, Izin, dan Alfa yang diisi manual di kelas ini akan dikembalikan ke hasil perhitungan harian.',
			onPositive: {
				label: 'Reset Semua',
				class: 'btn-warning',
				action: ({ close }) => {
					close();
					resetKelasSubmitBtn?.click();
				}
			},
			onNegative: { label: 'Batal' },
			dismissible: true
		});
	}
</script>

{#if dateRangeWarning}
	<div
		class="mt-4 flex items-center gap-2.5 rounded-xl border border-sky-200/80 bg-sky-50/80 px-4 py-2.5 text-xs text-sky-950 dark:border-sky-900/60 dark:bg-sky-950/35 dark:text-sky-200"
	>
		<Icon name="info" class="h-4 w-4 shrink-0 text-sky-600 dark:text-sky-400" />
		<span>{dateRangeWarning}</span>
	</div>
{/if}

<div
	class="mt-4 flex flex-col gap-2.5 rounded-xl border border-slate-200/80 bg-slate-50/70 p-3 sm:flex-row sm:items-center sm:justify-between dark:border-zinc-800 dark:bg-zinc-800/40"
>
	<div class="flex flex-wrap items-center gap-2 text-xs text-slate-600 dark:text-zinc-300">
		<span>
			<strong class="font-semibold text-slate-900 tabular-nums dark:text-zinc-100"
				>{rows.length}</strong
			> murid
		</span>
		<span class="text-slate-300 dark:text-zinc-700">·</span>
		<span>
			<strong class="font-semibold text-emerald-700 tabular-nums dark:text-emerald-400"
				>{overriddenCount}</strong
			> isian manual
		</span>
		{#if totalHariBelajar > 0}
			<span class="text-slate-300 dark:text-zinc-700">·</span>
			<span class="tabular-nums">{totalHariBelajar} hari belajar</span>
		{/if}
		{#if dirtyEntries.length > 0}
			<span
				class="inline-flex items-center rounded-full bg-blue-100 px-2 py-0.5 text-[11px] font-semibold text-blue-800 tabular-nums dark:bg-blue-950/70 dark:text-blue-200"
			>
				{dirtyEntries.length} baris belum disimpan
			</span>
		{/if}
	</div>

	<div class="flex flex-wrap items-center gap-2">
		<button
			type="button"
			class="inline-flex h-8 items-center justify-center gap-1.5 rounded-xl border border-[#7e8b9b] bg-white px-3 text-xs font-semibold text-slate-700 shadow-2xs transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50 dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800"
			onclick={handleDownloadTemplate}
			disabled={!canInteract || downloadingTemplate}
		>
			{#if downloadingTemplate}
				<span class="loading loading-spinner loading-xs" aria-hidden="true"></span>
			{:else}
				<Icon name="download" class="h-3.5 w-3.5" />
			{/if}
			Unduh Template
		</button>
		<button
			type="button"
			class="inline-flex h-8 items-center justify-center gap-1.5 rounded-xl border border-[#7e8b9b] bg-white px-3 text-xs font-semibold text-slate-700 shadow-2xs transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50 dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800"
			onclick={openImportModal}
			disabled={!canInteract || importingExcel}
		>
			{#if importingExcel}
				<span class="loading loading-spinner loading-xs" aria-hidden="true"></span>
			{:else}
				<Icon name="import" class="h-3.5 w-3.5" />
			{/if}
			Impor Excel
		</button>
		{#if overriddenCount > 0}
			<button
				type="button"
				class="inline-flex h-8 items-center justify-center gap-1.5 rounded-xl border border-amber-300 bg-amber-50 px-3 text-xs font-semibold text-amber-800 transition-colors hover:bg-amber-100 disabled:cursor-not-allowed disabled:opacity-50 dark:border-amber-900/60 dark:bg-amber-950/50 dark:text-amber-300 dark:hover:bg-amber-950"
				onclick={confirmResetKelas}
				disabled={!canInteract || resettingKelas || bulkSubmitting}
			>
				{#if resettingKelas}
					<span class="loading loading-spinner loading-xs" aria-hidden="true"></span>
				{:else}
					<Icon name="repeat" class="h-3.5 w-3.5" />
				{/if}
				Reset Manual
			</button>
		{/if}
		{#if dirtyEntries.length > 0}
			<button
				type="button"
				class="inline-flex h-8 items-center justify-center rounded-xl border border-[#7e8b9b] bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800"
				onclick={discardDraftChanges}
				disabled={bulkSubmitting}
			>
				Batal Ubah
			</button>
		{/if}
		<button
			type="submit"
			form={bulkFormId}
			class="inline-flex h-8 items-center justify-center gap-1.5 rounded-xl bg-blue-600 px-3.5 text-xs font-semibold text-white transition-colors hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-blue-500 dark:hover:bg-blue-600"
			disabled={!canInteract || dirtyEntries.length === 0 || bulkSubmitting}
			aria-disabled={!canInteract || dirtyEntries.length === 0 || bulkSubmitting}
			title={!canEdit
				? 'Anda tidak memiliki izin untuk mengubah ketidakhadiran'
				: dirtyEntries.length === 0
					? 'Ubah angka Sakit, Izin, atau Alfa pada tabel terlebih dahulu'
					: `Simpan ${dirtyEntries.length} baris yang diubah`}
		>
			{#if bulkSubmitting}
				<span class="loading loading-spinner loading-xs" aria-hidden="true"></span>
			{:else}
				<Icon name="save" class="h-3.5 w-3.5" />
			{/if}
			{dirtyEntries.length > 0 ? `Simpan Perubahan (${dirtyEntries.length})` : 'Simpan Perubahan'}
		</button>
	</div>
</div>

<FormEnhance
	id={bulkFormId}
	action="?/simpanRaporMassal"
	submitStateChange={(v) => (bulkSubmitting = v)}
	onsuccess={onUpdateSuccess}
	showToast
>
	<input type="hidden" name="kelasId" value={kelasId ?? ''} />
	<input type="hidden" name="entries" value={dirtyPayload} />
</FormEnhance>

<FormEnhance
	action="?/resetRaporKelas"
	submitStateChange={(v) => (resettingKelas = v)}
	onsuccess={onUpdateSuccess}
	showToast
>
	<input type="hidden" name="kelasId" value={kelasId ?? ''} />
	<button type="submit" class="hidden" aria-hidden="true" bind:this={resetKelasSubmitBtn}></button>
</FormEnhance>

<div
	class="mt-3 overflow-x-auto rounded-xl border border-slate-200/80 bg-white dark:border-zinc-800 dark:bg-zinc-900"
>
	<table class="w-full border-collapse text-xs">
		<thead>
			<tr
				class="border-b border-slate-200/80 bg-slate-50/80 text-left font-semibold text-slate-600 dark:border-zinc-800 dark:bg-zinc-800/80 dark:text-zinc-300"
			>
				<th class="w-12 min-w-10 px-3.5 py-2.5 text-center">No</th>
				<th class="w-full min-w-44 px-3.5 py-2.5">Nama Murid</th>
				<th class="min-w-20 px-3 py-2.5 text-center">Sumber</th>
				<th class="min-w-16 px-3 py-2.5 text-center">Hadir</th>
				<th class="min-w-22 px-3 py-2.5 text-center">Sakit</th>
				<th class="min-w-22 px-3 py-2.5 text-center">Izin</th>
				<th class="min-w-24 px-3 py-2.5 text-center">Alfa (TK)</th>
				<th class="min-w-16 px-3 py-2.5 text-center">Reset</th>
			</tr>
		</thead>
		<tbody class="divide-y divide-slate-100 dark:divide-zinc-800/80">
			{#each rows as row (row.id)}
				{@const namaPeserta = formatNamaPeserta(row.nama)}
				{@const dirty = isRowDirty(row)}
				{@const draft = drafts[row.id] ?? {
					sakit: String(row.sakit),
					izin: String(row.izin),
					alfa: String(row.alfa)
				}}
				{@const resetFormId = `rapor-reset-form-${row.id}`}
				<tr
					class="transition-colors {dirty
						? 'bg-blue-50/45 dark:bg-blue-950/20'
						: 'hover:bg-slate-50/70 dark:hover:bg-zinc-800/40'}"
				>
					<td class="px-3.5 py-2 text-center text-slate-500 tabular-nums dark:text-zinc-400">
						{row.no}
					</td>
					<td class="px-3.5 py-2 font-medium text-slate-900 dark:text-zinc-100">
						{@html searchQueryMarker(search, namaPeserta)}
					</td>
					<td class="px-3 py-2 text-center">
						{#if row.overridden}
							<span
								class="inline-flex items-center rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300"
							>
								Manual
							</span>
						{:else}
							<span
								class="inline-flex items-center rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600 dark:bg-zinc-800 dark:text-zinc-400"
							>
								Otomatis
							</span>
						{/if}
					</td>
					<td
						class="px-3 py-2 text-center font-semibold text-slate-700 tabular-nums dark:text-zinc-200"
					>
						{row.hadir > 0 ? row.hadir : '-'}
					</td>
					<td class="px-3 py-2 text-center">
						{#if canInteract}
							<input
								type="number"
								inputmode="numeric"
								min="0"
								step="1"
								aria-label="Jumlah sakit {namaPeserta}"
								class="h-8 w-16 rounded-lg border bg-white px-2 text-center text-xs font-medium text-slate-900 tabular-nums focus:border-blue-600 focus:outline-none dark:bg-zinc-900 dark:text-zinc-100 {dirty
									? 'border-blue-400 ring-1 ring-blue-200 dark:border-blue-500 dark:ring-blue-900/50'
									: 'border-[#7e8b9b] dark:border-zinc-600'}"
								value={draft.sakit}
								oninput={(e) =>
									updateDraftField(row.id, 'sakit', (e.currentTarget as HTMLInputElement).value)}
								onblur={() => normalizeDraftOnBlur(row.id, 'sakit')}
								disabled={bulkSubmitting}
							/>
						{:else}
							<span class="tabular-nums text-slate-700 dark:text-zinc-200">{row.sakit}</span>
						{/if}
					</td>
					<td class="px-3 py-2 text-center">
						{#if canInteract}
							<input
								type="number"
								inputmode="numeric"
								min="0"
								step="1"
								aria-label="Jumlah izin {namaPeserta}"
								class="h-8 w-16 rounded-lg border bg-white px-2 text-center text-xs font-medium text-slate-900 tabular-nums focus:border-blue-600 focus:outline-none dark:bg-zinc-900 dark:text-zinc-100 {dirty
									? 'border-blue-400 ring-1 ring-blue-200 dark:border-blue-500 dark:ring-blue-900/50'
									: 'border-[#7e8b9b] dark:border-zinc-600'}"
								value={draft.izin}
								oninput={(e) =>
									updateDraftField(row.id, 'izin', (e.currentTarget as HTMLInputElement).value)}
								onblur={() => normalizeDraftOnBlur(row.id, 'izin')}
								disabled={bulkSubmitting}
							/>
						{:else}
							<span class="tabular-nums text-slate-700 dark:text-zinc-200">{row.izin}</span>
						{/if}
					</td>
					<td class="px-3 py-2 text-center">
						{#if canInteract}
							<input
								type="number"
								inputmode="numeric"
								min="0"
								step="1"
								aria-label="Jumlah alfa {namaPeserta}"
								class="h-8 w-16 rounded-lg border bg-white px-2 text-center text-xs font-medium text-slate-900 tabular-nums focus:border-blue-600 focus:outline-none dark:bg-zinc-900 dark:text-zinc-100 {dirty
									? 'border-blue-400 ring-1 ring-blue-200 dark:border-blue-500 dark:ring-blue-900/50'
									: 'border-[#7e8b9b] dark:border-zinc-600'}"
								value={draft.alfa}
								oninput={(e) =>
									updateDraftField(row.id, 'alfa', (e.currentTarget as HTMLInputElement).value)}
								onblur={() => normalizeDraftOnBlur(row.id, 'alfa')}
								disabled={bulkSubmitting}
							/>
						{:else}
							<span class="tabular-nums text-slate-700 dark:text-zinc-200">{row.alfa}</span>
						{/if}
					</td>
					<td class="px-3 py-2 text-center">
						<FormEnhance
							id={resetFormId}
							action="?/resetRapor"
							onsuccess={onUpdateSuccess}
							showToast
						>
							<input type="hidden" name="muridId" value={row.id} />
						</FormEnhance>
						<button
							type="submit"
							class="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-amber-200/80 bg-amber-50 text-amber-700 transition-colors hover:bg-amber-100 disabled:cursor-not-allowed disabled:opacity-40 dark:border-amber-900/50 dark:bg-amber-950/50 dark:text-amber-300 dark:hover:bg-amber-950"
							aria-label="Reset ke perhitungan otomatis untuk {namaPeserta}"
							title={row.overridden
								? 'Kembalikan ke perhitungan otomatis'
								: 'Sudah memakai perhitungan otomatis'}
							form={resetFormId}
							disabled={!canInteract || !row.overridden || bulkSubmitting}
							aria-disabled={!canInteract || !row.overridden || bulkSubmitting}
						>
							<Icon name="repeat" class="h-3.5 w-3.5" />
						</button>
					</td>
				</tr>
			{/each}
		</tbody>
	</table>
</div>

<style>
	:global(form#rapor-bulk-save-form),
	:global(form[id^='rapor-reset-form-']) {
		display: contents;
	}
</style>
