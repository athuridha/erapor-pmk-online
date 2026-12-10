<script lang="ts">
	import { goto, invalidate, invalidateAll } from '$app/navigation';
	import Icon from '$lib/components/icon.svelte';
	import TingkatJurusanKelasPicker from '$lib/components/tingkat-jurusan-kelas-picker.svelte';
	import { toast } from '$lib/components/toast.svelte';
	import FormatKelompokEditor from '$lib/components/cetak/FormatKelompokEditor.svelte';
	import PratinjauRaporTable from '$lib/components/cetak/PratinjauRaporTable.svelte';
	import UrutanMapelEditor from '$lib/components/cetak/UrutanMapelEditor.svelte';
	import type {
		EditorSection,
		KelompokConfig,
		KelompokConfigEntry,
		KelompokRow,
		MapelEditorRow
	} from '$lib/components/cetak/urutan-mapel.types';
	import {
		groupMapelForRapor,
		normKelompokLabel,
		terapkanKelompokConfig
	} from '$lib/rapor-kelompok';
	import type { KelompokKelasRapor } from './+page.server';

	let {
		data
	}: {
		data: {
			kelompokList: KelompokKelasRapor[];
			selectedGroupKey: string | null;
			selectedGroup: KelompokKelasRapor | null;
			mapelList: MapelEditorRow[];
			isSmk: boolean;
			labelKelompok?: Array<{
				key: string;
				label: string;
				letter: string;
				jumlahMapel: number;
			}>;
			kelompokRaporConfig?: {
				entries: KelompokConfigEntry[];
				hidden: string[];
			} | null;
		};
	} = $props();

	function bangunBarisKelompok(
		label: Array<{ key: string; label: string; letter: string }>,
		config: KelompokConfig
	): KelompokRow[] {
		const hiddenSet = new Set(config.hidden.map(normKelompokLabel));
		const byKey = new Map<string, KelompokConfigEntry>();
		const byLabel = new Map<string, KelompokConfigEntry>();
		for (const entry of config.entries) {
			if (entry.key) byKey.set(entry.key.trim().toLowerCase(), entry);
			byLabel.set(normKelompokLabel(entry.label), entry);
		}
		return label
			.map((item, index) => {
				const match =
					byKey.get(item.key?.trim().toLowerCase() ?? '') ??
					byLabel.get(normKelompokLabel(item.label));
				const isHidden =
					hiddenSet.has(normKelompokLabel(item.label)) ||
					(match ? hiddenSet.has(normKelompokLabel(match.label)) : false);
				return {
					key: item.key,
					label: match?.label?.trim() || item.label,
					labelAsli: item.label,
					order: match?.order ?? index + 1,
					letter: match?.letter ?? '',
					hidden: isHidden,
					_origIdx: index
				};
			})
			.sort((a, b) => a.order - b.order || a._origIdx - b._origIdx)
			.map(({ _origIdx: _, ...row }, idx) => ({
				...row,
				order: idx + 1
			}));
	}

	function serializeKelompokRows(list: KelompokRow[]): string {
		return JSON.stringify({
			entries: list.map((row, idx) => ({
				key: row.key,
				label: row.label.trim() || row.labelAsli,
				order: idx + 1,
				letter: row.letter.trim().toUpperCase()
			})),
			hidden: list.filter((row) => row.hidden).map((row) => row.labelAsli)
		});
	}

	function signatureKelompok(
		label: Array<{ key?: string; label: string }>,
		config: KelompokConfig
	): string {
		return `${label.map((item) => `${item.key ?? ''}:${item.label}`).join('|')}::${config.entries
			.map((entry) => `${entry.key ?? ''}:${entry.label}:${entry.order}:${entry.letter}`)
			.join('|')}::${config.hidden.join('|')}`;
	}

	// Nilai awal dihitung langsung (bukan lewat $effect) agar ikut ter-render di SSR.
	// svelte-ignore state_referenced_locally
	let kelompokRows = $state<KelompokRow[]>(
		bangunBarisKelompok(
			data.labelKelompok ?? [],
			data.kelompokRaporConfig ?? { entries: [], hidden: [] }
		)
	);
	// svelte-ignore state_referenced_locally
	let kelompokSignature = $state(
		signatureKelompok(
			data.labelKelompok ?? [],
			data.kelompokRaporConfig ?? { entries: [], hidden: [] }
		)
	);

	// Sinkronkan ulang setelah simpan/invalidate (signature berubah).
	$effect(() => {
		const label = data.labelKelompok ?? [];
		const config = data.kelompokRaporConfig ?? { entries: [], hidden: [] };
		const signature = signatureKelompok(label, config);
		if (signature === kelompokSignature) return;
		kelompokSignature = signature;
		kelompokRows = bangunBarisKelompok(label, config);
	});

	const liveKelompokConfig = $derived<KelompokConfig>({
		entries: kelompokRows.map((row, idx) => ({
			key: row.key,
			label: row.label.trim() || row.labelAsli,
			order: idx + 1,
			letter: row.letter.trim().toUpperCase()
		})),
		hidden: kelompokRows.filter((row) => row.hidden).map((row) => row.labelAsli)
	});

	const kelompokPayload = $derived(JSON.stringify(liveKelompokConfig));
	const baselineKelompokPayload = $derived(
		serializeKelompokRows(
			bangunBarisKelompok(
				data.labelKelompok ?? [],
				data.kelompokRaporConfig ?? { entries: [], hidden: [] }
			)
		)
	);
	const hasKelompokChanges = $derived(kelompokPayload !== baselineKelompokPayload);

	let customState = $state.raw<{
		groupKey: string | null;
		listRef: MapelEditorRow[];
		rows: MapelEditorRow[];
	} | null>(null);

	const rows = $derived.by(() => {
		if (
			customState !== null &&
			customState.groupKey === data.selectedGroupKey &&
			customState.listRef === data.mapelList
		) {
			return customState.rows;
		}
		return data.mapelList;
	});

	function updateRows(next: MapelEditorRow[]) {
		customState = {
			groupKey: data.selectedGroupKey,
			listRef: data.mapelList,
			rows: next
		};
	}

	let activeTab = $state<'mapel' | 'kelompok' | 'pratinjau'>('mapel');
	const leftTab = $derived<'mapel' | 'kelompok'>(activeTab === 'kelompok' ? 'kelompok' : 'mapel');

	let applyAll = $state(false);
	let switchingGroup = $state(false);
	let mapelError = $state<string | null>(null);
	let kelompokError = $state<string | null>(null);

	const activeTingkatLabel = $derived(data.selectedGroup?.tingkatLabel ?? null);

	const rowsWithOrder = $derived(
		rows.map((row, idx) => ({
			...row,
			urutan: idx + 1
		}))
	);

	const hiddenNormSet = $derived(new Set(liveKelompokConfig.hidden.map(normKelompokLabel)));

	const rawEditorSections = $derived(
		groupMapelForRapor(rowsWithOrder, {
			isSmk: data.isSmk,
			includeBelumDipetakan: true
		})
	);

	const editorSections = $derived.by<EditorSection[]>(() => {
		const annotated = rawEditorSections.map((section) => ({
			...section,
			labelAsli: section.label,
			isHidden: hiddenNormSet.has(normKelompokLabel(section.label))
		}));
		return terapkanKelompokConfig(annotated, {
			entries: liveKelompokConfig.entries,
			hidden: []
		});
	});

	const rawPreviewSections = $derived(
		groupMapelForRapor(rowsWithOrder, {
			isSmk: data.isSmk,
			includeBelumDipetakan: false
		})
	);

	const previewSections = $derived(terapkanKelompokConfig(rawPreviewSections, liveKelompokConfig));

	const hiddenGroupCount = $derived(
		rawPreviewSections.filter((section) => hiddenNormSet.has(normKelompokLabel(section.label)))
			.length
	);

	const serializedPayload = $derived(
		JSON.stringify(
			rowsWithOrder.map((row) => ({
				rawNama: row.rawNama,
				kelompokRapor: row.kelompokRapor
			}))
		)
	);

	const baselineMapelPayload = $derived(
		JSON.stringify(
			data.mapelList.map((row) => ({
				rawNama: row.rawNama,
				kelompokRapor: row.kelompokRapor
			}))
		)
	);
	const hasMapelChanges = $derived(serializedPayload !== baselineMapelPayload);

	function moveRowWithinGroup(sectionIds: number[], id: number, delta: -1 | 1) {
		const posInSection = sectionIds.indexOf(id);
		const targetPos = posInSection + delta;
		if (posInSection < 0 || targetPos < 0 || targetPos >= sectionIds.length) return;
		const neighborId = sectionIds[targetPos];
		const idxA = rows.findIndex((r) => r.id === id);
		const idxB = rows.findIndex((r) => r.id === neighborId);
		if (idxA < 0 || idxB < 0) return;
		const copy = rows.map((r) => ({ ...r }));
		const tmp = copy[idxA];
		copy[idxA] = copy[idxB];
		copy[idxB] = tmp;
		updateRows(copy);
	}

	function moveRowToPositionInGroup(sectionIds: number[], id: number, targetPosition: number) {
		const currentPos = sectionIds.indexOf(id);
		if (currentPos < 0) return;
		const clampedIdx = Math.max(0, Math.min(sectionIds.length - 1, Math.round(targetPosition) - 1));
		if (currentPos === clampedIdx) return;

		const flatIndices = sectionIds
			.map((sid) => rows.findIndex((r) => r.id === sid))
			.filter((idx) => idx >= 0);
		if (flatIndices.length !== sectionIds.length) return;

		const sectionOrderIds = [...sectionIds];
		const [movedId] = sectionOrderIds.splice(currentPos, 1);
		sectionOrderIds.splice(clampedIdx, 0, movedId);

		const copy = rows.map((r) => ({ ...r }));
		const rowById = new Map(copy.map((r) => [r.id, r]));
		flatIndices.forEach((flatIdx, secIdx) => {
			const targetRow = rowById.get(sectionOrderIds[secIdx]);
			if (targetRow) copy[flatIdx] = targetRow;
		});
		updateRows(copy);
	}

	function reorderFlat(fromIdx: number, toIdx: number) {
		if (fromIdx < 0 || toIdx < 0 || fromIdx === toIdx) return;
		const copy = rows.map((r) => ({ ...r }));
		const [moved] = copy.splice(fromIdx, 1);
		if (!moved) return;
		copy.splice(toIdx, 0, moved);
		updateRows(copy);
	}

	function setKelompok(id: number, value: string) {
		updateRows(rows.map((r) => (r.id === id ? { ...r, kelompokRapor: value || null } : r)));
	}

	function resetMapelDraft() {
		customState = null;
		mapelError = null;
	}

	function moveKelompokRow(index: number, delta: -1 | 1) {
		const target = index + delta;
		if (index < 0 || target < 0 || target >= kelompokRows.length) return;
		const copy = kelompokRows.map((r) => ({ ...r }));
		const tmp = copy[index];
		copy[index] = copy[target];
		copy[target] = tmp;
		kelompokRows = copy.map((r, i) => ({ ...r, order: i + 1 }));
	}

	function resetKelompokDefaults() {
		kelompokRows = (data.labelKelompok ?? []).map((item, idx) => ({
			key: item.key,
			label: item.label,
			labelAsli: item.label,
			order: idx + 1,
			letter: '',
			hidden: false
		}));
	}

	function discardKelompokChanges() {
		kelompokRows = bangunBarisKelompok(
			data.labelKelompok ?? [],
			data.kelompokRaporConfig ?? { entries: [], hidden: [] }
		);
		kelompokError = null;
	}

	async function selectKelompok(key: string) {
		if (!key || key === data.selectedGroupKey) return;
		customState = null;
		mapelError = null;
		switchingGroup = true;
		try {
			await goto(`/cetak/urutan-mapel?kelompok=${encodeURIComponent(key)}`, { keepFocus: true });
		} finally {
			switchingGroup = false;
		}
	}

	function handleTabKeydown(e: KeyboardEvent) {
		if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
		const tablist = (e.currentTarget as HTMLElement | null)?.parentElement;
		if (!tablist) return;
		const visibleTabs = Array.from(
			tablist.querySelectorAll<HTMLButtonElement>('[role="tab"]')
		).filter((btn) => btn.offsetParent !== null);
		if (visibleTabs.length < 2) return;
		const currentIdx = visibleTabs.indexOf(e.currentTarget as HTMLButtonElement);
		if (currentIdx < 0) return;
		e.preventDefault();
		const delta = e.key === 'ArrowRight' ? 1 : -1;
		const nextBtn = visibleTabs[(currentIdx + delta + visibleTabs.length) % visibleTabs.length];
		nextBtn.click();
		nextBtn.focus();
	}
</script>

<div class="space-y-4">
	<!-- Header & Scope Selector -->
	<div
		class="rounded-2xl border border-slate-200/80 bg-white p-4 sm:p-5 dark:border-zinc-800 dark:bg-zinc-900"
	>
		<div
			class="flex flex-col gap-3 border-b border-slate-200 pb-4 sm:flex-row sm:items-start sm:justify-between dark:border-zinc-800"
		>
			<div class="min-w-0">
				<h1 class="text-xl font-bold tracking-tight text-slate-900 dark:text-zinc-100">
					Urutan &amp; Kelompok Mapel Rapor
				</h1>
				<p class="mt-0.5 text-xs text-slate-600 dark:text-zinc-400">
					Atur urutan mata pelajaran dan format kelompok rapor per tingkat dan jurusan.
				</p>
			</div>

			<div class="flex flex-wrap items-center gap-2 sm:shrink-0">
				{#if hasMapelChanges || hasKelompokChanges}
					<span
						role="status"
						class="inline-flex items-center gap-1.5 rounded-lg border border-amber-400 bg-amber-100 px-2.5 py-1.5 text-xs font-semibold text-amber-900 dark:border-amber-700 dark:bg-amber-950/80 dark:text-amber-200"
					>
						<span aria-hidden="true"><Icon name="alert" class="h-3.5 w-3.5" /></span>
						<span>Perubahan belum disimpan</span>
					</span>
				{/if}

				<a
					href="/cetak"
					class="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-[#7e8b9b] bg-white px-3.5 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-100 active:bg-slate-200 sm:min-h-9 dark:border-zinc-500 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800"
				>
					<span aria-hidden="true"><Icon name="print" class="h-3.5 w-3.5" /></span>
					<span>Buka Halaman Cetak</span>
				</a>
			</div>
		</div>

		{#if data.kelompokList.length > 0}
			<div>
				<TingkatJurusanKelasPicker
					kelompokList={data.kelompokList}
					selectedGroupKey={data.selectedGroupKey}
					{activeTingkatLabel}
					showKelasNamesInJurusan
					disabled={switchingGroup}
					onSelectGroup={(key) => void selectKelompok(key)}
				/>

				{#if data.selectedGroup || switchingGroup}
					<div
						class="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 dark:text-zinc-400"
					>
						{#if data.selectedGroup}
							<span>
								Berlaku untuk:
								<strong class="font-semibold text-slate-900 dark:text-zinc-100">
									{data.selectedGroup.kelasNames.join(', ')}
								</strong>
								{#if data.selectedGroup.jurusanNama}
									<span> ({data.selectedGroup.jurusanNama})</span>
								{/if}
								<span> · {rows.length} mapel</span>
							</span>
						{/if}

						{#if switchingGroup}
							<span
								class="inline-flex items-center gap-1.5 font-medium text-blue-700 dark:text-blue-300"
							>
								<span class="loading loading-spinner loading-xs" aria-hidden="true"></span>
								<span>Memuat daftar mapel...</span>
							</span>
						{/if}
					</div>
				{/if}
			</div>
		{/if}
	</div>

	{#if !data.selectedGroup}
		<div
			class="flex flex-col items-start justify-between gap-3 rounded-2xl border border-amber-300 bg-amber-50 p-4 text-xs text-amber-950 sm:flex-row sm:items-center sm:p-5 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-200"
		>
			<div>
				<p class="text-sm font-bold">Belum ada kelas terdaftar</p>
				<p class="mt-0.5 text-xs text-amber-900 dark:text-amber-300">
					Tambahkan rombongan belajar terlebih dahulu agar urutan mata pelajaran per tingkat dan
					jurusan bisa diatur.
				</p>
			</div>
			<a
				href="/master-data/kelas"
				class="inline-flex min-h-11 shrink-0 items-center rounded-xl bg-blue-600 px-4 text-xs font-semibold text-white transition-colors hover:bg-blue-700 sm:min-h-9"
			>
				Kelola Data Kelas
			</a>
		</div>
	{:else if rows.length === 0}
		<div
			class="rounded-2xl border border-slate-200/80 bg-white p-6 text-center dark:border-zinc-800 dark:bg-zinc-900"
		>
			<p class="text-sm font-bold text-slate-900 dark:text-zinc-100">
				Belum ada mata pelajaran intrakurikuler
			</p>
			<p class="mt-1 text-xs text-slate-600 dark:text-zinc-400">
				Kelompok {data.selectedGroup.label} belum memiliki mata pelajaran intrakurikuler untuk diurutkan.
			</p>
			<a
				href={`/intrakurikuler?kelompok=${encodeURIComponent(data.selectedGroupKey ?? '')}`}
				class="mt-4 inline-flex min-h-11 items-center rounded-xl bg-blue-600 px-4 text-xs font-semibold text-white transition-colors hover:bg-blue-700 sm:min-h-9"
			>
				Tambah Mata Pelajaran
			</a>
		</div>
	{:else}
		<div
			aria-busy={switchingGroup}
			class="grid gap-4 lg:grid-cols-[minmax(0,1.2fr)_minmax(20rem,0.9fr)] lg:items-start xl:grid-cols-[minmax(0,1.35fr)_minmax(24rem,1fr)]"
		>
			<!-- Workspace Editor (Left Column on lg+, Tabbed on <lg) -->
			<div
				class="min-w-0 overflow-hidden rounded-2xl border border-slate-200/80 bg-white dark:border-zinc-800 dark:bg-zinc-900"
			>
				<div
					class="border-b border-slate-200 bg-slate-50/75 px-4 py-2.5 sm:px-5 dark:border-zinc-800 dark:bg-zinc-800/50"
				>
					<div
						role="tablist"
						aria-label="Bagian pengaturan rapor"
						class="grid grid-cols-3 gap-1.5 rounded-xl border border-slate-200 bg-slate-100 p-1 sm:inline-flex dark:border-zinc-700 dark:bg-zinc-900"
					>
						<button
							id="tab-mapel"
							type="button"
							role="tab"
							aria-selected={activeTab === 'mapel'}
							aria-controls="panel-mapel"
							class="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-lg px-2.5 py-1.5 text-center text-xs leading-tight font-semibold transition-colors sm:min-h-8 sm:px-3 {activeTab ===
							'mapel'
								? 'bg-blue-600 text-white'
								: activeTab === 'pratinjau'
									? 'text-slate-700 hover:bg-white lg:bg-blue-600 lg:text-white lg:hover:bg-blue-600 dark:text-zinc-300 dark:hover:bg-zinc-800 lg:dark:bg-blue-600 lg:dark:text-white'
									: 'text-slate-700 hover:bg-white dark:text-zinc-300 dark:hover:bg-zinc-800'}"
							onkeydown={handleTabKeydown}
							onclick={() => (activeTab = 'mapel')}
						>
							<span>Daftar Mapel</span>
							{#if hasMapelChanges}
								<span class="text-[11px] font-bold" aria-label="Ada perubahan belum disimpan"
									>*</span
								>
							{/if}
						</button>

						<button
							id="tab-kelompok"
							type="button"
							role="tab"
							aria-selected={activeTab === 'kelompok'}
							aria-controls="panel-kelompok"
							class="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-lg px-2.5 py-1.5 text-center text-xs leading-tight font-semibold transition-colors sm:min-h-8 sm:px-3 {activeTab ===
							'kelompok'
								? 'bg-blue-600 text-white'
								: 'text-slate-700 hover:bg-white dark:text-zinc-300 dark:hover:bg-zinc-800'}"
							onkeydown={handleTabKeydown}
							onclick={() => (activeTab = 'kelompok')}
						>
							<span>Format Kelompok</span>
							{#if hasKelompokChanges}
								<span class="text-[11px] font-bold" aria-label="Ada perubahan belum disimpan"
									>*</span
								>
							{/if}
						</button>

						<button
							id="tab-pratinjau"
							type="button"
							role="tab"
							aria-selected={activeTab === 'pratinjau'}
							aria-controls="panel-pratinjau"
							class="inline-flex min-h-11 items-center justify-center rounded-lg px-2.5 py-1.5 text-center text-xs leading-tight font-semibold transition-colors sm:min-h-8 sm:px-3 lg:hidden {activeTab ===
							'pratinjau'
								? 'bg-blue-600 text-white'
								: 'text-slate-700 hover:bg-white dark:text-zinc-300 dark:hover:bg-zinc-800'}"
							onkeydown={handleTabKeydown}
							onclick={() => (activeTab = 'pratinjau')}
						>
							Pratinjau Rapor
						</button>
					</div>
				</div>

				{#if activeTab === 'pratinjau'}
					<div
						id="panel-pratinjau"
						role="tabpanel"
						aria-labelledby="tab-pratinjau"
						class="lg:hidden"
					>
						<PratinjauRaporTable
							sections={previewSections}
							groupLabel={data.selectedGroup.label}
							kelasNames={data.selectedGroup.kelasNames}
							{hiddenGroupCount}
							totalMapelCount={rows.length}
						/>
					</div>
				{/if}

				<div
					id={leftTab === 'mapel' ? 'panel-mapel' : 'panel-kelompok'}
					role="tabpanel"
					aria-labelledby={leftTab === 'mapel' ? 'tab-mapel' : 'tab-kelompok'}
					class={activeTab === 'pratinjau' ? 'hidden lg:block' : 'block'}
				>
					{#if leftTab === 'mapel'}
						<UrutanMapelEditor
							sections={editorSections}
							{rows}
							selectedGroup={data.selectedGroup}
							selectedGroupKey={data.selectedGroupKey}
							{serializedPayload}
							bind:applyAll
							showApplyAll={data.kelompokList.length > 1 && rows.length > 0}
							hasChanges={hasMapelChanges}
							errorMessage={mapelError}
							onMoveWithinGroup={moveRowWithinGroup}
							onMoveToPositionInGroup={moveRowToPositionInGroup}
							onSetKelompok={setKelompok}
							onReorderFlat={reorderFlat}
							onResetDraft={resetMapelDraft}
							onDismissError={() => (mapelError = null)}
							onSaved={async (message) => {
								customState = null;
								mapelError = null;
								await invalidate('app:urutan-rapor');
								await invalidate('app:mapel');
								toast({ message, type: 'success' });
							}}
							onError={(message) => {
								mapelError = message;
								toast({ message, type: 'error' });
							}}
						/>
					{:else}
						<FormatKelompokEditor
							bind:kelompokRows
							{kelompokPayload}
							hasChanges={hasKelompokChanges}
							errorMessage={kelompokError}
							onMoveKelompok={moveKelompokRow}
							onResetDefaults={resetKelompokDefaults}
							onDiscardChanges={discardKelompokChanges}
							onDismissError={() => (kelompokError = null)}
							onSaved={async (message) => {
								kelompokError = null;
								await invalidate('app:urutan-rapor');
								await invalidateAll();
								toast({ message, type: 'success' });
							}}
							onError={(message) => {
								kelompokError = message;
								toast({ message, type: 'error' });
							}}
						/>
					{/if}
				</div>
			</div>

			<!-- Persistent Live Rapor Preview (Right Column on lg+) -->
			<div class="hidden min-w-0 lg:sticky lg:top-20 lg:block">
				<PratinjauRaporTable
					sections={previewSections}
					groupLabel={data.selectedGroup.label}
					kelasNames={data.selectedGroup.kelasNames}
					{hiddenGroupCount}
					totalMapelCount={rows.length}
				/>
			</div>
		</div>
	{/if}
</div>
