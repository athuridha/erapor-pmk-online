<script lang="ts">
	import FormEnhance from '$lib/components/form-enhance.svelte';
	import Icon from '$lib/components/icon.svelte';
	import type { MapelKelasDiampu } from '$lib/server/mapel-tp';
	import { compareNamaKelas, normalizeKodeJurusan, parseKelasKelompok } from '$lib/tingkat';

	interface Props {
		isOpen: boolean;
		currentMapelId: number;
		mapelNama: string;
		mapelKelasNama: string;
		mapelJurusanKode?: string | null;
		mapelJurusanNama?: string | null;
		tpCount: number;
		kelasDiampuLain: MapelKelasDiampu[];
		onClose: () => void;
		onSuccess: (result?: Record<string, unknown>) => void;
	}

	let {
		isOpen = false,
		currentMapelId,
		mapelNama,
		mapelKelasNama,
		mapelJurusanKode = null,
		mapelJurusanNama = null,
		tpCount,
		kelasDiampuLain = [],
		onClose,
		onSuccess
	}: Props = $props();

	let sourceMapelId = $state<number>(0);
	let selectedIds = $state<number[]>([]);
	let mode = $state<'replace' | 'merge'>('replace');
	let submitting = $state(false);

	const semuaKelas = $derived.by(() => {
		const currentParsed = parseKelasKelompok(mapelKelasNama);
		const currentRawJur = mapelJurusanKode ?? currentParsed.jurusan;
		const rows: Array<{
			mapelId: number;
			kelasNama: string;
			tpCount: number;
			tingkatLabel: string;
			tingkatOrder: number;
			jurusanKode: string | null;
			jurusanNama: string | null;
		}> = [
			{
				mapelId: currentMapelId,
				kelasNama: mapelKelasNama,
				tpCount,
				tingkatLabel: currentParsed.tingkatLabel,
				tingkatOrder: currentParsed.tingkatOrder,
				jurusanKode: currentRawJur ? normalizeKodeJurusan(currentRawJur) : null,
				jurusanNama: mapelJurusanNama ?? null
			}
		];
		for (const item of kelasDiampuLain) {
			if (item.mapelId === currentMapelId) continue;
			const parsed = parseKelasKelompok(item.kelasNama);
			const rawJur = item.jurusanKode ?? parsed.jurusan;
			rows.push({
				mapelId: item.mapelId,
				kelasNama: item.kelasNama,
				tpCount: item.tpCount,
				tingkatLabel: item.tingkatLabel || parsed.tingkatLabel,
				tingkatOrder: parsed.tingkatOrder,
				jurusanKode: rawJur ? normalizeKodeJurusan(rawJur) : null,
				jurusanNama: item.jurusanNama ?? null
			});
		}
		return rows.sort((a, b) => compareNamaKelas(a.kelasNama, b.kelasNama));
	});

	const sourceCandidates = $derived(semuaKelas.filter((k) => k.tpCount > 0));
	const activeSource = $derived(
		semuaKelas.find((k) => k.mapelId === sourceMapelId) ?? sourceCandidates[0] ?? semuaKelas[0]
	);
	const targetOptions = $derived(
		semuaKelas.filter((k) => k.mapelId !== (activeSource?.mapelId ?? currentMapelId))
	);

	function defaultTargetIdsForSource(srcId: number): number[] {
		const src = semuaKelas.find((k) => k.mapelId === srcId);
		const targets = semuaKelas.filter((k) => k.mapelId !== srcId);
		if (!src || targets.length === 0) return [];
		const parallel = targets.filter((k) => {
			if (k.tingkatLabel !== src.tingkatLabel) return false;
			if (src.jurusanKode) return k.jurusanKode === src.jurusanKode;
			return !k.jurusanKode;
		});
		if (parallel.length > 0) return parallel.map((k) => k.mapelId);
		const sameTingkat = targets.filter((k) => k.tingkatLabel === src.tingkatLabel);
		if (sameTingkat.length > 0) return sameTingkat.map((k) => k.mapelId);
		return targets.length <= 3 ? targets.map((k) => k.mapelId) : [];
	}

	const parallelTargets = $derived.by(() => {
		if (!activeSource) return [];
		return targetOptions.filter((k) => {
			if (k.tingkatLabel !== activeSource.tingkatLabel) return false;
			if (activeSource.jurusanKode) return k.jurusanKode === activeSource.jurusanKode;
			return !k.jurusanKode;
		});
	});

	const distinctTargetTingkat = $derived.by(() => {
		const map = new Map<string, number>();
		for (const k of targetOptions) {
			if (!map.has(k.tingkatLabel)) map.set(k.tingkatLabel, k.tingkatOrder);
		}
		return [...map.entries()]
			.sort((a, b) => a[1] - b[1] || a[0].localeCompare(b[0], 'id'))
			.map(([tingkat]) => tingkat);
	});

	const distinctTargetJurusan = $derived.by(() => {
		const map = new Map<string, string | null>();
		for (const k of targetOptions) {
			if (!k.jurusanKode) continue;
			if (!map.has(k.jurusanKode) || (!map.get(k.jurusanKode) && k.jurusanNama)) {
				map.set(k.jurusanKode, k.jurusanNama);
			}
		}
		return [...map.entries()]
			.sort((a, b) => a[0].localeCompare(b[0], 'id'))
			.map(([kode, nama]) => ({ kode, nama }));
	});

	// Saat modal dibuka: pilih kelas aktif bila punya TP, atau otomatis pilih kelas lain yang sudah punya TP.
	let prevOpen = false;
	$effect(() => {
		if (isOpen && !prevOpen) {
			const preferredSource =
				tpCount > 0 ? currentMapelId : (sourceCandidates[0]?.mapelId ?? currentMapelId);
			sourceMapelId = preferredSource;
			selectedIds = defaultTargetIdsForSource(preferredSource);
			submitting = false;
		}
		prevOpen = isOpen;
	});

	function handleSourceChange(nextSourceId: number) {
		sourceMapelId = nextSourceId;
		selectedIds = defaultTargetIdsForSource(nextSourceId);
	}

	function toggleGroupIds(groupIds: number[]) {
		if (groupIds.length === 0) return;
		const allIn = groupIds.every((id) => selectedIds.includes(id));
		if (allIn) {
			const removeSet = new Set(groupIds);
			selectedIds = selectedIds.filter((id) => !removeSet.has(id));
		} else {
			selectedIds = [...new Set([...selectedIds, ...groupIds])];
		}
	}

	const allSelected = $derived(
		targetOptions.length > 0 && selectedIds.length === targetOptions.length
	);

	function toggleSelectAll(checked: boolean) {
		if (checked) {
			selectedIds = targetOptions.map((k) => k.mapelId);
		} else {
			selectedIds = [];
		}
	}

	function toggleId(id: number) {
		if (selectedIds.includes(id)) {
			selectedIds = selectedIds.filter((item) => item !== id);
		} else {
			selectedIds = [...selectedIds, id];
		}
	}
</script>

{#if isOpen}
	<dialog class="modal modal-open bg-slate-950/45 backdrop-blur-[2px]">
		<div
			class="modal-box max-w-lg rounded-2xl border border-slate-200/80 bg-white p-5 text-slate-900 shadow-2xl dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-100"
		>
			<div
				class="flex items-start justify-between gap-3 border-b border-slate-200/70 pb-3 dark:border-zinc-800"
			>
				<div>
					<h3
						class="flex items-center gap-2 text-base font-semibold tracking-tight text-slate-900 dark:text-zinc-100"
					>
						<Icon name="repeat" class="h-4 w-4 text-blue-600 dark:text-blue-400" />
						Clone / Sinkronkan TP Antar Kelas
					</h3>
					<p class="mt-0.5 text-xs text-slate-500 dark:text-zinc-400">
						Salin penuh Tujuan Pembelajaran <strong>{mapelNama}</strong> dari kelas sumber ke kelas lainnya.
					</p>
				</div>
				<button
					type="button"
					class="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700 disabled:opacity-50 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
					onclick={onClose}
					disabled={submitting}
					aria-label="Tutup"
				>
					<Icon name="close" class="h-4 w-4" />
				</button>
			</div>

			<div class="mt-4 space-y-4">
				{#if sourceCandidates.length === 0}
					<div
						class="flex items-center gap-2.5 rounded-xl border border-amber-200/80 bg-amber-50/80 px-3.5 py-2.5 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200"
					>
						<Icon name="info" class="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
						<span
							>Belum ada kelas yang memiliki Tujuan Pembelajaran untuk mata pelajaran ini. Buat TP
							terlebih dahulu pada salah satu kelas.</span
						>
					</div>
				{:else if targetOptions.length === 0}
					<div
						class="flex items-center gap-2.5 rounded-xl border border-blue-200/80 bg-blue-50/80 px-3.5 py-2.5 text-xs text-blue-900 dark:border-blue-900/60 dark:bg-blue-950/40 dark:text-blue-200"
					>
						<Icon name="info" class="h-4 w-4 shrink-0 text-blue-600 dark:text-blue-400" />
						<span>Tidak ditemukan kelas tujuan lain untuk mata pelajaran ini.</span>
					</div>
				{:else}
					<FormEnhance
						id="form-sync-tp"
						action="?/sync_all"
						showToast={true}
						onsuccess={({ data }) => onSuccess(data)}
						submitStateChange={(val) => (submitting = val)}
					>
						<input
							type="hidden"
							name="sourceMapelId"
							value={activeSource?.mapelId ?? currentMapelId}
						/>
						{#each selectedIds as targetId (targetId)}
							<input type="hidden" name="targetMapelIds" value={targetId} />
						{/each}
						<input type="hidden" name="mode" value={mode} />

						<div class="space-y-4">
							<!-- Pilihan Kelas Sumber -->
							<div class="space-y-1.5">
								<label
									for="sync-source-select"
									class="block text-xs font-semibold text-slate-800 dark:text-zinc-200"
								>
									Kelas Sumber (TP yang akan disalin):
								</label>
								<div class="relative flex items-center">
									<select
										id="sync-source-select"
										class="h-9 w-full cursor-pointer appearance-none rounded-xl border border-slate-300 bg-white pr-8 pl-3 text-xs font-semibold text-slate-900 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
										value={String(activeSource?.mapelId ?? currentMapelId)}
										onchange={(e) =>
											handleSourceChange(Number((e.currentTarget as HTMLSelectElement).value))}
									>
										{#each sourceCandidates as src (src.mapelId)}
											<option value={String(src.mapelId)}>
												{src.kelasNama}{src.jurusanKode ? ` [${src.jurusanKode}]` : ''} ({src.tpCount}
												TP){src.mapelId === currentMapelId ? ' - Kelas dibuka' : ''}
											</option>
										{/each}
									</select>
									<span
										aria-hidden="true"
										class="pointer-events-none absolute right-2.5 flex items-center text-slate-500 dark:text-zinc-400"
									>
										<Icon name="down" class="h-3.5 w-3.5" />
									</span>
								</div>
							</div>

							<!-- Pilihan Kelas Tujuan -->
							<div class="space-y-2">
								<div class="flex flex-wrap items-center justify-between gap-2">
									<span class="text-xs font-semibold text-slate-800 dark:text-zinc-200">
										Pilih Kelas Tujuan ({selectedIds.length} dari {targetOptions.length} kelas):
									</span>
									<div class="flex items-center gap-1">
										<button
											type="button"
											class="rounded-lg px-2 py-1 text-[11px] font-medium text-blue-600 transition-colors hover:bg-blue-50 dark:text-blue-400 dark:hover:bg-blue-950/50"
											onclick={() => toggleSelectAll(!allSelected)}
										>
											{allSelected ? 'Kosongkan' : 'Pilih Semua'}
										</button>
									</div>
								</div>

								{#if targetOptions.length > 1}
									<div class="flex flex-wrap items-center gap-1">
										{#if parallelTargets.length > 0 && activeSource}
											{@const pIds = parallelTargets.map((k) => k.mapelId)}
											{@const isPActive = pIds.every((id) => selectedIds.includes(id))}
											<button
												type="button"
												class="inline-flex h-6 items-center rounded-md border px-2 text-[11px] font-semibold transition-colors {isPActive
													? 'border-blue-600 bg-blue-600 text-white'
													: 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200'}"
												onclick={() => (selectedIds = pIds)}
											>
												Paralel ({activeSource.tingkatLabel}{activeSource.jurusanKode
													? ` ${activeSource.jurusanKode}`
													: ''})
											</button>
										{/if}
										{#each distinctTargetTingkat as tingkat (tingkat)}
											{@const tIds = targetOptions
												.filter((k) => k.tingkatLabel === tingkat)
												.map((k) => k.mapelId)}
											{@const isTActive =
												tIds.length > 0 && tIds.every((id) => selectedIds.includes(id))}
											<button
												type="button"
												class="inline-flex h-6 items-center rounded-md border px-2 text-[11px] font-semibold transition-colors {isTActive
													? 'border-blue-600 bg-blue-100 text-blue-800 dark:border-blue-500 dark:bg-blue-950/70 dark:text-blue-200'
													: 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200'}"
												onclick={() => toggleGroupIds(tIds)}
											>
												Kls {tingkat}
											</button>
										{/each}
										{#each distinctTargetJurusan as jur (jur.kode)}
											{@const jIds = targetOptions
												.filter((k) => k.jurusanKode === jur.kode)
												.map((k) => k.mapelId)}
											{@const isJActive =
												jIds.length > 0 && jIds.every((id) => selectedIds.includes(id))}
											<button
												type="button"
												title={jur.nama ?? undefined}
												class="inline-flex h-6 items-center rounded-md border px-2 text-[11px] font-semibold transition-colors {isJActive
													? 'border-blue-600 bg-blue-100 text-blue-800 dark:border-blue-500 dark:bg-blue-950/70 dark:text-blue-200'
													: 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200'}"
												onclick={() => toggleGroupIds(jIds)}
											>
												{jur.kode}
											</button>
										{/each}
									</div>
								{/if}

								<div
									class="max-h-52 space-y-1.5 overflow-y-auto rounded-xl border border-slate-200/80 bg-slate-50/40 p-2 dark:border-zinc-800 dark:bg-zinc-900/50"
								>
									{#each targetOptions as target (target.mapelId)}
										{@const isChecked = selectedIds.includes(target.mapelId)}
										<label
											class="flex cursor-pointer items-center justify-between rounded-lg border p-2 transition-colors {isChecked
												? 'border-blue-200 bg-blue-50/75 dark:border-blue-900/60 dark:bg-blue-950/35'
												: 'border-transparent hover:bg-slate-100/70 dark:hover:bg-zinc-800/60'}"
										>
											<div class="flex items-center gap-2.5">
												<input
													type="checkbox"
													checked={isChecked}
													onchange={() => toggleId(target.mapelId)}
													class="checkbox checkbox-sm rounded border-[#7e8b9b] checked:border-blue-600 checked:bg-blue-600 checked:text-white dark:border-zinc-600"
												/>
												<span class="text-xs font-semibold text-slate-800 dark:text-zinc-100">
													{target.kelasNama}
													{#if target.jurusanKode}
														<span
															title={target.jurusanNama ?? undefined}
															class="ml-1 inline-flex items-center rounded bg-slate-200/80 px-1.5 py-0.5 text-[10px] font-semibold text-slate-700 dark:bg-zinc-700 dark:text-zinc-200"
															>{target.jurusanKode}</span
														>
													{/if}
													{#if target.mapelId === currentMapelId}
														<span
															class="ml-1 text-[10px] font-normal text-blue-600 dark:text-blue-400"
															>(Kelas dibuka)</span
														>
													{/if}
												</span>
											</div>
											<span class="text-[11px]">
												{#if target.tpCount > 0}
													<span class="font-medium text-emerald-600 dark:text-emerald-400"
														>{target.tpCount} TP ada</span
													>
												{:else}
													<span class="text-slate-400 dark:text-zinc-500">Belum ada TP</span>
												{/if}
											</span>
										</label>
									{/each}
								</div>
							</div>

							<!-- Metode Sinkronisasi -->
							<div class="space-y-2 border-t border-slate-200/70 pt-3 dark:border-zinc-800">
								<span class="block text-xs font-semibold text-slate-800 dark:text-zinc-200"
									>Metode Clone:</span
								>
								<div class="grid grid-cols-1 gap-2 sm:grid-cols-2">
									<label
										class="flex cursor-pointer items-start gap-2 rounded-xl border p-2.5 text-xs transition-colors {mode ===
										'replace'
											? 'border-blue-500 bg-blue-50/75 text-blue-900 dark:border-blue-600 dark:bg-blue-950/40 dark:text-blue-200'
											: 'border-slate-200/80 text-slate-700 hover:bg-slate-50 dark:border-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-800/50'}"
									>
										<input
											type="radio"
											value="replace"
											checked={mode === 'replace'}
											onchange={() => (mode = 'replace')}
											class="radio radio-xs mt-0.5 border-[#7e8b9b] text-blue-600 checked:border-blue-600 checked:bg-blue-600 dark:border-zinc-600"
										/>
										<div>
											<div class="font-semibold">Clone Penuh (Timpa)</div>
											<div class="mt-0.5 text-[11px] leading-snug font-normal opacity-80">
												Samakan seluruh isi, urutan, teknik, dan bobot TP dengan kelas sumber.
											</div>
										</div>
									</label>

									<label
										class="flex cursor-pointer items-start gap-2 rounded-xl border p-2.5 text-xs transition-colors {mode ===
										'merge'
											? 'border-blue-500 bg-blue-50/75 text-blue-900 dark:border-blue-600 dark:bg-blue-950/40 dark:text-blue-200'
											: 'border-slate-200/80 text-slate-700 hover:bg-slate-50 dark:border-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-800/50'}"
									>
										<input
											type="radio"
											value="merge"
											checked={mode === 'merge'}
											onchange={() => (mode = 'merge')}
											class="radio radio-xs mt-0.5 border-[#7e8b9b] text-blue-600 checked:border-blue-600 checked:bg-blue-600 dark:border-zinc-600"
										/>
										<div>
											<div class="font-semibold">Gabungkan</div>
											<div class="mt-0.5 text-[11px] leading-snug font-normal opacity-80">
												Tambahkan TP yang belum ada tanpa menghapus TP ekstra di kelas tujuan.
											</div>
										</div>
									</label>
								</div>
							</div>
						</div>
					</FormEnhance>
				{/if}
			</div>

			<div
				class="mt-5 flex items-center justify-between gap-2 border-t border-slate-200/70 pt-3 dark:border-zinc-800"
			>
				<button
					type="button"
					class="inline-flex h-9 items-center justify-center rounded-xl border border-[#7e8b9b] bg-white px-4 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50 dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800"
					onclick={onClose}
					disabled={submitting}
				>
					Batal
				</button>
				<button
					type="submit"
					form="form-sync-tp"
					class="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl bg-blue-600 px-4 text-xs font-medium text-white shadow-sm transition-colors hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
					disabled={submitting ||
						selectedIds.length === 0 ||
						sourceCandidates.length === 0 ||
						(activeSource?.tpCount ?? 0) === 0}
				>
					{#if submitting}
						<span class="loading loading-spinner loading-xs"></span>
						<span>Menyinkronkan…</span>
					{:else}
						<Icon name="repeat" class="h-3.5 w-3.5" />
						<span>Clone ke {selectedIds.length} Kelas</span>
					{/if}
				</button>
			</div>
		</div>
		<button
			type="button"
			class="modal-backdrop bg-transparent"
			onclick={onClose}
			aria-label="Tutup modal"
		></button>
	</dialog>
{/if}
