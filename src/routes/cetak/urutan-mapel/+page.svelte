<script lang="ts">
	import { enhance } from '$app/forms';
	import { goto, invalidate } from '$app/navigation';
	import Icon from '$lib/components/icon.svelte';
	import { toast } from '$lib/components/toast.svelte';
	import { groupMapelForRapor } from '$lib/rapor-kelompok';
	import { jenisMapel } from '$lib/statics';
	import type { KelompokKelasRapor } from './+page.server';

	type MapelEditorRow = {
		id: number;
		nama: string;
		rawNama: string;
		kode: string | null;
		jenis: MataPelajaran['jenis'];
		kelompokRapor: string | null;
		urutan: number | null;
		dapodikPembelajaranId: string | null;
		dapodikIndukPembelajaranId: string | null;
	};

	let {
		data
	}: {
		data: {
			kelompokList: KelompokKelasRapor[];
			selectedGroupKey: string | null;
			selectedGroup: KelompokKelasRapor | null;
			mapelList: MapelEditorRow[];
			isSmk: boolean;
		};
	} = $props();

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

	let dragIndex = $state<number | null>(null);
	let applyAll = $state(false);
	let saving = $state(false);

	const tingkatTabs = $derived.by(() => {
		const map = new Map<string, { label: string; order: number; groups: KelompokKelasRapor[] }>();
		for (const g of data.kelompokList) {
			let entry = map.get(g.tingkatLabel);
			if (!entry) {
				entry = { label: g.tingkatLabel, order: g.tingkatOrder, groups: [] };
				map.set(g.tingkatLabel, entry);
			}
			entry.groups.push(g);
		}
		return [...map.values()].sort((a, b) => a.order - b.order);
	});

	const activeTingkatLabel = $derived(
		data.selectedGroup?.tingkatLabel ?? tingkatTabs[0]?.label ?? null
	);
	const jurusanInActiveTingkat = $derived(
		tingkatTabs.find((t) => t.label === activeTingkatLabel)?.groups ?? []
	);

	const rowsWithOrder = $derived(
		rows.map((row, idx) => ({
			...row,
			urutan: idx + 1
		}))
	);

	const groupedSections = $derived(
		groupMapelForRapor(rowsWithOrder, {
			isSmk: data.isSmk,
			includeBelumDipetakan: true
		})
	);

	const previewSections = $derived(
		groupMapelForRapor(rowsWithOrder, {
			isSmk: data.isSmk,
			includeBelumDipetakan: false
		})
	);

	const serializedPayload = $derived(
		JSON.stringify(
			rowsWithOrder.map((row) => ({
				rawNama: row.rawNama,
				kelompokRapor: row.kelompokRapor
			}))
		)
	);

	const kelompokPresets = ['Umum', 'Kejuruan', 'Mata Pelajaran Pilihan', 'Muatan Lokal'];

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

	function setKelompok(id: number, value: string) {
		updateRows(rows.map((r) => (r.id === id ? { ...r, kelompokRapor: value || null } : r)));
	}

	function handleDragStart(idx: number, e: DragEvent) {
		dragIndex = idx;
		e.dataTransfer?.setData('text/plain', String(idx));
		if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
	}

	function handleDrop(targetIdx: number) {
		if (dragIndex === null || dragIndex === targetIdx) {
			dragIndex = null;
			return;
		}
		const copy = rows.map((r) => ({ ...r }));
		const [moved] = copy.splice(dragIndex, 1);
		copy.splice(targetIdx, 0, moved);
		updateRows(copy);
		dragIndex = null;
	}

	async function selectKelompok(key: string) {
		if (!key || key === data.selectedGroupKey) return;
		customState = null;
		await goto(`/cetak/urutan-mapel?kelompok=${encodeURIComponent(key)}`, { keepFocus: true });
	}

	async function selectTingkat(tingkatLabel: string) {
		const match = data.kelompokList.find((g) => g.tingkatLabel === tingkatLabel);
		if (match) await selectKelompok(match.key);
	}
</script>

<div class="space-y-4">
	<div
		class="rounded-2xl border border-slate-200/75 bg-white p-4 shadow-[0_2px_10px_-4px_rgba(15,23,42,0.06)] sm:p-5 dark:border-zinc-800 dark:bg-zinc-900"
	>
		<div
			class="flex flex-col gap-3 border-b border-slate-200 pb-4 lg:flex-row lg:items-center lg:justify-between dark:border-zinc-800"
		>
			<div>
				<h1 class="text-xl font-bold tracking-tight text-slate-900 dark:text-zinc-100">
					Urutan &amp; Kelompok Mapel Rapor
				</h1>
				<p class="mt-0.5 text-xs text-slate-600 dark:text-zinc-400">
					Atur kelompok mata pelajaran (Umum, Kejuruan, Muatan Lokal, atau kustom) per tingkat kelas
					dan jurusan.
				</p>
			</div>

			<form
				method="POST"
				action="?/simpan"
				class="flex items-center gap-2"
				use:enhance={() => {
					saving = true;
					return async ({ result }) => {
						saving = false;
						if (result.type === 'success') {
							customState = null;
							await invalidate('app:urutan-rapor');
							await invalidate('app:mapel');
							toast({
								message:
									(result.data as { success?: string } | undefined)?.success ??
									'Pengaturan rapor tersimpan.',
								type: 'success'
							});
						} else if (result.type === 'failure') {
							toast({
								message:
									(result.data as { fail?: string } | undefined)?.fail ??
									'Gagal menyimpan pengaturan rapor.',
								type: 'error'
							});
						}
					};
				}}
			>
				<input type="hidden" name="groupKey" value={data.selectedGroupKey ?? ''} />
				<input type="hidden" name="items" value={serializedPayload} />
				<input type="hidden" name="applyAll" value={applyAll ? '1' : '0'} />

				<button
					type="submit"
					class="inline-flex h-9 items-center gap-1.5 rounded-xl bg-blue-600 px-4 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-blue-500 dark:hover:bg-blue-600"
					disabled={saving || !data.selectedGroup || rows.length === 0}
				>
					{#if saving}
						<span class="loading loading-spinner loading-xs" aria-hidden="true"></span>
					{:else}
						<Icon name="save" class="h-3.5 w-3.5" />
					{/if}
					Simpan Urutan Rapor
				</button>
			</form>
		</div>

		{#if data.kelompokList.length > 0}
			<div class="mt-3 space-y-2.5">
				<div class="flex flex-wrap items-center gap-2">
					<span class="text-xs font-semibold text-slate-600 dark:text-zinc-400">Tingkat:</span>
					<div class="flex flex-wrap gap-1.5">
						{#each tingkatTabs as t (t.label)}
							<button
								type="button"
								class="inline-flex h-8 items-center rounded-xl border px-3 text-xs font-semibold transition-colors {activeTingkatLabel ===
								t.label
									? 'border-blue-600 bg-blue-600 text-white shadow-sm'
									: 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800'}"
								onclick={() => selectTingkat(t.label)}
							>
								Kelas {t.label}
							</button>
						{/each}
					</div>
				</div>

				{#if jurusanInActiveTingkat.length > 0}
					<div class="flex flex-wrap items-center gap-2">
						<span class="text-xs font-semibold text-slate-600 dark:text-zinc-400">Jurusan:</span>
						<div class="flex flex-wrap gap-1.5">
							{#each jurusanInActiveTingkat as g (g.key)}
								<button
									type="button"
									title={g.jurusanNama ?? undefined}
									class="inline-flex h-8 items-center gap-1.5 rounded-xl border px-3 text-xs font-semibold transition-colors {data.selectedGroupKey ===
									g.key
										? 'border-blue-600 bg-blue-50 text-blue-700 dark:border-blue-400 dark:bg-blue-950/60 dark:text-blue-200'
										: 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800'}"
									onclick={() => selectKelompok(g.key)}
								>
									<span>{g.jurusan ?? 'Umum'}</span>
									<span class="text-[11px] font-normal opacity-75">
										({g.kelasNames.join(', ')})
									</span>
								</button>
							{/each}
						</div>
					</div>
				{/if}

				{#if data.selectedGroup}
					<div class="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs">
						<span class="text-slate-600 dark:text-zinc-400">
							Berlaku untuk kelas:
							<strong class="text-slate-900 dark:text-zinc-100">
								{data.selectedGroup.kelasNames.join(', ')}
							</strong>
							{#if data.selectedGroup.jurusanNama}
								<span> ({data.selectedGroup.jurusanNama})</span>
							{/if}
						</span>
						{#if data.kelompokList.length > 1 && rows.length > 0}
							<label
								class="inline-flex cursor-pointer items-center gap-2 text-xs text-slate-700 dark:text-zinc-300"
							>
								<input type="checkbox" class="checkbox checkbox-xs" bind:checked={applyAll} />
								<span>Terapkan juga ke seluruh tingkat &amp; jurusan lain</span>
							</label>
						{/if}
					</div>
				{/if}
			</div>
		{/if}
	</div>

	{#if !data.selectedGroup}
		<div
			class="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200"
		>
			Belum ada kelas terdaftar di sekolah ini.
		</div>
	{:else if rows.length === 0}
		<div
			class="rounded-2xl border border-slate-200 bg-white p-6 text-center text-xs text-slate-500 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400"
		>
			Belum ada mata pelajaran intrakurikuler pada {data.selectedGroup.label}. Tambahkan mata
			pelajaran di menu
			<a
				href={`/intrakurikuler?kelompok=${encodeURIComponent(data.selectedGroupKey ?? '')}`}
				class="font-semibold text-blue-600 underline">Intrakurikuler</a
			>.
		</div>
	{:else}
		<div class="grid gap-4 xl:grid-cols-[1.35fr_1fr] xl:items-start">
			<!-- Editor Kelompok & Urutan -->
			<div
				class="overflow-hidden rounded-2xl border border-slate-200/75 bg-white shadow-[0_2px_10px_-4px_rgba(15,23,42,0.06)] dark:border-zinc-800 dark:bg-zinc-900"
			>
				<div
					class="border-b border-slate-200 bg-slate-50/75 px-4 py-3 dark:border-zinc-800 dark:bg-zinc-800/50"
				>
					<h2 class="text-sm font-bold text-slate-900 dark:text-zinc-100">
						Daftar Mapel &amp; Kelompok Rapor ({data.selectedGroup.label})
					</h2>
					<p class="mt-0.5 text-[11px] text-slate-500 dark:text-zinc-400">
						Geser baris atau gunakan tombol panah untuk mengurutkan, lalu ketik atau pilih kelompok
						rapor per mapel.
					</p>
				</div>

				<div class="divide-y divide-slate-200 dark:divide-zinc-800">
					{#each groupedSections as section (section.key)}
						{@const sectionIds = section.items.map((e) => e.item.id)}
						<div class="bg-slate-100/90 px-4 py-2 dark:bg-zinc-800/90">
							<span
								class="text-xs font-bold uppercase tracking-wide text-slate-800 dark:text-zinc-100"
							>
								{section.letter}. {section.label}
							</span>
						</div>

						{#each section.items as entry, idxInSection (entry.item.id)}
							{@const flatIdx = rows.findIndex((r) => r.id === entry.item.id)}
							<div
								draggable="true"
								role="listitem"
								class="flex flex-col gap-2.5 px-4 py-3 transition-colors hover:bg-slate-50/70 sm:flex-row sm:items-center sm:justify-between dark:hover:bg-zinc-800/40 {dragIndex ===
								flatIdx
									? 'opacity-40'
									: ''}"
								ondragstart={(e) => handleDragStart(flatIdx, e)}
								ondragover={(e) => e.preventDefault()}
								ondragend={() => (dragIndex = null)}
								ondrop={() => handleDrop(flatIdx)}
							>
								<div class="flex min-w-0 items-start gap-2.5">
									<div class="flex shrink-0 items-center gap-1 pt-0.5">
										<span
											class="cursor-grab text-slate-400 hover:text-slate-600 dark:text-zinc-500"
											title="Tarik untuk mengurutkan"
										>
											<Icon name="chevron-up-down" class="h-4 w-4" />
										</span>
										<button
											type="button"
											class="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 disabled:opacity-40 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300"
											title="Geser naik"
											aria-label={`Geser ${entry.item.nama} ke atas`}
											disabled={idxInSection <= 0}
											onclick={() => moveRowWithinGroup(sectionIds, entry.item.id, -1)}
										>
											<Icon name="up" class="h-3.5 w-3.5" />
										</button>
										<button
											type="button"
											class="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 disabled:opacity-40 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300"
											title="Geser turun"
											aria-label={`Geser ${entry.item.nama} ke bawah`}
											disabled={idxInSection >= sectionIds.length - 1}
											onclick={() => moveRowWithinGroup(sectionIds, entry.item.id, 1)}
										>
											<Icon name="down" class="h-3.5 w-3.5" />
										</button>
									</div>

									<div class="min-w-0">
										<div class="flex items-center gap-1.5">
											<span
												class="inline-flex h-5 min-w-5 items-center justify-center rounded-md bg-blue-50 px-1.5 text-[11px] font-bold text-blue-700 tabular-nums dark:bg-blue-950/60 dark:text-blue-300"
											>
												{entry.nomor}
											</span>
											<span
												class="truncate text-xs font-semibold text-slate-900 dark:text-zinc-100"
											>
												{entry.item.nama}
											</span>
										</div>
										<div class="mt-0.5 text-[11px] text-slate-500 dark:text-zinc-400">
											Jenis dasar: {jenisMapel[entry.item.jenis ?? 'wajib']}
											{#if entry.item.kode}
												<span> · {entry.item.kode}</span>
											{/if}
										</div>
									</div>
								</div>

								<div class="flex flex-col gap-1 sm:w-64 sm:shrink-0">
									<input
										type="text"
										class="h-8 w-full rounded-xl border border-[#7e8b9b] bg-white px-2.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
										placeholder="Ikuti jenis mapel"
										value={entry.item.kelompokRapor ?? ''}
										oninput={(e) => setKelompok(entry.item.id, e.currentTarget.value)}
									/>
									<div class="flex flex-wrap gap-1">
										{#each kelompokPresets as preset (preset)}
											<button
												type="button"
												class="rounded-md border px-1.5 py-0.5 text-[10px] font-medium transition-colors {(
													entry.item.kelompokRapor ?? ''
												)
													.trim()
													.toLowerCase() === preset.toLowerCase()
													? 'border-blue-600 bg-blue-50 text-blue-700 dark:border-blue-400 dark:bg-blue-950/50 dark:text-blue-300'
													: 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-400'}"
												onclick={() => setKelompok(entry.item.id, preset)}
											>
												{preset}
											</button>
										{/each}
										{#if entry.item.kelompokRapor}
											<button
												type="button"
												class="rounded-md px-1.5 py-0.5 text-[10px] font-medium text-slate-500 hover:bg-slate-100 dark:text-zinc-400"
												onclick={() => setKelompok(entry.item.id, '')}
											>
												Reset
											</button>
										{/if}
									</div>
								</div>
							</div>
						{/each}
					{/each}
				</div>
			</div>

			<!-- Live Pratinjau Format Rapor -->
			<div
				class="rounded-2xl border border-slate-200/75 bg-white p-4 shadow-[0_2px_10px_-4px_rgba(15,23,42,0.06)] xl:sticky xl:top-20 dark:border-zinc-800 dark:bg-zinc-900"
			>
				<div class="mb-3 flex items-center justify-between gap-2">
					<div>
						<h2 class="text-sm font-bold text-slate-900 dark:text-zinc-100">
							Pratinjau Susunan Rapor
						</h2>
						<p class="text-[11px] text-slate-500 dark:text-zinc-400">
							Tampilan pengelompokan mapel saat dicetak (A. Umum, B. Kejuruan, dst.).
						</p>
					</div>
					<a
						href="/cetak"
						class="inline-flex h-8 shrink-0 items-center gap-1 rounded-xl border border-[#7e8b9b] bg-white px-2.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800"
					>
						<Icon name="print" class="h-3.5 w-3.5" />
						Halaman Cetak
					</a>
				</div>

				<div class="overflow-hidden rounded-lg border border-slate-900 bg-white text-black">
					<table class="w-full border-collapse text-[11px]">
						<thead>
							<tr class="bg-slate-100 font-bold">
								<th class="w-10 border border-slate-900 px-2 py-1.5 text-center">No</th>
								<th class="border border-slate-900 px-2 py-1.5 text-left">Mata Pelajaran</th>
								<th class="w-16 border border-slate-900 px-2 py-1.5 text-center">Nilai</th>
							</tr>
						</thead>
						<tbody>
							{#each previewSections as section (section.key)}
								<tr class="bg-slate-50 font-bold uppercase">
									<td colspan="3" class="border border-slate-900 px-2 py-1.5">
										{section.letter}. {section.label}
									</td>
								</tr>
								{#each section.items as entry (entry.item.id)}
									<tr>
										<td class="border border-slate-900 px-2 py-1 text-center tabular-nums">
											{entry.nomor}
										</td>
										<td class="border border-slate-900 px-2 py-1 {entry.isSubItem ? 'pl-5' : ''}">
											{entry.item.nama}
										</td>
										<td class="border border-slate-900 px-2 py-1 text-center text-slate-400">
											—
										</td>
									</tr>
								{/each}
							{:else}
								<tr>
									<td
										colspan="3"
										class="border border-slate-900 px-2 py-4 text-center text-slate-500"
									>
										Belum ada mapel yang dipetakan untuk rapor.
									</td>
								</tr>
							{/each}
						</tbody>
					</table>
				</div>
			</div>
		</div>
	{/if}
</div>
