<script lang="ts">
	import Icon from '$lib/components/icon.svelte';
	import type { MapelKelasDiampu } from '$lib/server/mapel-tp';
	import { normalizeKodeJurusan, parseKelasKelompok } from '$lib/tingkat';

	interface Props {
		kelasDiampuLain: MapelKelasDiampu[];
		currentKelasNama?: string;
		currentJurusanKode?: string | null;
		formId?: string;
		label?: string;
		tone?: 'blue' | 'slate';
		selectedIds?: number[];
		enabled?: boolean;
	}

	let {
		kelasDiampuLain = [],
		currentKelasNama = '',
		currentJurusanKode = null,
		formId = undefined,
		label = 'Sinkronkan juga ke kelas lain',
		tone = 'blue',
		selectedIds = $bindable<number[]>([]),
		enabled = $bindable<boolean>(false)
	}: Props = $props();

	let expanded = $state(false);
	let initialized = false;

	const currentMeta = $derived.by(() => {
		const parsed = parseKelasKelompok(currentKelasNama ?? '');
		const rawJur = currentJurusanKode ?? parsed.jurusan;
		return {
			tingkatLabel: parsed.tingkatLabel,
			jurusanKode: rawJur ? normalizeKodeJurusan(rawJur) : null
		};
	});

	const enrichedTargets = $derived(
		kelasDiampuLain.map((k) => {
			const parsed = parseKelasKelompok(k.kelasNama);
			const rawJur = k.jurusanKode ?? parsed.jurusan;
			const jurusanKode = rawJur ? normalizeKodeJurusan(rawJur) : null;
			return {
				...k,
				tingkatLabel: k.tingkatLabel || parsed.tingkatLabel,
				jurusanKode
			};
		})
	);

	const parallelTargets = $derived(
		enrichedTargets.filter((k) => {
			if (!currentKelasNama) return false;
			if (k.tingkatLabel !== currentMeta.tingkatLabel) return false;
			if (currentMeta.jurusanKode) return k.jurusanKode === currentMeta.jurusanKode;
			return !k.jurusanKode;
		})
	);

	const distinctTingkat = $derived.by(() => {
		const order = new Map<string, number>();
		for (const k of enrichedTargets) {
			const parsed = parseKelasKelompok(k.kelasNama);
			if (!order.has(k.tingkatLabel)) order.set(k.tingkatLabel, parsed.tingkatOrder);
		}
		return [...order.entries()]
			.sort((a, b) => a[1] - b[1] || a[0].localeCompare(b[0], 'id'))
			.map(([tingkat]) => tingkat);
	});

	const distinctJurusan = $derived.by(() => {
		const map = new Map<string, string | null>();
		for (const k of enrichedTargets) {
			if (!k.jurusanKode) continue;
			if (!map.has(k.jurusanKode) || (!map.get(k.jurusanKode) && k.jurusanNama)) {
				map.set(k.jurusanKode, k.jurusanNama ?? null);
			}
		}
		return [...map.entries()]
			.sort((a, b) => a[0].localeCompare(b[0], 'id'))
			.map(([kode, nama]) => ({ kode, nama }));
	});

	$effect(() => {
		if (initialized || enrichedTargets.length === 0) return;
		initialized = true;
		if (parallelTargets.length > 0) {
			enabled = true;
			selectedIds = parallelTargets.map((k) => k.mapelId);
		} else {
			enabled = false;
			selectedIds = [];
		}
	});

	function setSelection(nextIds: number[]) {
		const unique = [...new Set(nextIds)];
		selectedIds = unique;
		if (unique.length > 0) enabled = true;
	}

	function toggleOne(mapelId: number) {
		if (selectedIds.includes(mapelId)) {
			const next = selectedIds.filter((id) => id !== mapelId);
			selectedIds = next;
			if (next.length === 0) enabled = false;
		} else {
			setSelection([...selectedIds, mapelId]);
		}
	}

	function toggleGroupIds(groupIds: number[]) {
		if (groupIds.length === 0) return;
		const allIn = groupIds.every((id) => selectedIds.includes(id));
		if (allIn) {
			const removeSet = new Set(groupIds);
			const next = selectedIds.filter((id) => !removeSet.has(id));
			selectedIds = next;
			if (next.length === 0) enabled = false;
		} else {
			setSelection([...selectedIds, ...groupIds]);
		}
	}

	function handleMasterToggle(checked: boolean) {
		enabled = checked;
		if (checked) {
			expanded = true;
			if (selectedIds.length === 0) {
				selectedIds =
					parallelTargets.length > 0
						? parallelTargets.map((k) => k.mapelId)
						: enrichedTargets.map((k) => k.mapelId);
			}
		}
	}

	const selectedCount = $derived(enabled ? selectedIds.length : 0);
	const boxClass = $derived(
		tone === 'slate'
			? 'border-slate-200 bg-slate-50 dark:border-zinc-700 dark:bg-zinc-800/60'
			: 'border-blue-200/80 bg-blue-50/70 dark:border-blue-900/60 dark:bg-blue-950/35'
	);
</script>

{#if kelasDiampuLain.length > 0}
	<div class="rounded-xl border p-2.5 text-xs {boxClass}">
		<div class="flex flex-wrap items-center justify-between gap-2">
			<label class="flex cursor-pointer items-center gap-2">
				<input
					type="checkbox"
					checked={enabled}
					onchange={(e) => handleMasterToggle((e.currentTarget as HTMLInputElement).checked)}
					class="checkbox checkbox-xs cursor-pointer rounded border-slate-300 checked:border-blue-600 checked:bg-blue-600 checked:text-white dark:border-zinc-600"
				/>
				<span class="font-semibold text-slate-800 dark:text-zinc-100">
					{label}
					<span class="font-normal text-slate-600 dark:text-zinc-400">
						({selectedCount} dari {enrichedTargets.length} kelas)
					</span>
				</span>
			</label>
			<button
				type="button"
				class="inline-flex items-center gap-1 rounded-lg px-2 py-0.5 text-[11px] font-semibold text-blue-700 hover:bg-blue-100/70 dark:text-blue-300 dark:hover:bg-blue-900/40"
				onclick={() => (expanded = !expanded)}
			>
				<span>{expanded ? 'Sembunyikan' : 'Pilih kelas'}</span>
				<Icon name={expanded ? 'up' : 'down'} class="h-3 w-3" />
			</button>
		</div>

		{#if enabled}
			<input type="hidden" name="terapkanSemuaKelas" value="1" form={formId} />
			{#each selectedIds as targetId (targetId)}
				<input type="hidden" name="targetMapelIds" value={targetId} form={formId} />
			{/each}
		{/if}

		{#if expanded || enabled}
			<div class="mt-2.5 space-y-2 border-t border-slate-200/70 pt-2 dark:border-zinc-700/70">
				<div class="flex flex-wrap items-center gap-1">
					{#if parallelTargets.length > 0}
						{@const pIds = parallelTargets.map((k) => k.mapelId)}
						{@const isPActive = pIds.every((id) => selectedIds.includes(id))}
						<button
							type="button"
							class="inline-flex h-6 items-center rounded-md border px-2 text-[11px] font-semibold transition-colors {isPActive
								? 'border-blue-600 bg-blue-600 text-white'
								: 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200'}"
							onclick={() => setSelection(pIds)}
						>
							Paralel ({currentMeta.tingkatLabel}{currentMeta.jurusanKode
								? ` ${currentMeta.jurusanKode}`
								: ''})
						</button>
					{/if}
					{#each distinctTingkat as tingkat (tingkat)}
						{@const tIds = enrichedTargets
							.filter((k) => k.tingkatLabel === tingkat)
							.map((k) => k.mapelId)}
						{@const isTActive = tIds.length > 0 && tIds.every((id) => selectedIds.includes(id))}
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
					{#each distinctJurusan as jur (jur.kode)}
						{@const jIds = enrichedTargets
							.filter((k) => k.jurusanKode === jur.kode)
							.map((k) => k.mapelId)}
						{@const isJActive = jIds.length > 0 && jIds.every((id) => selectedIds.includes(id))}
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
					<button
						type="button"
						class="inline-flex h-6 items-center rounded-md border border-slate-300 bg-white px-2 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200"
						onclick={() => setSelection(enrichedTargets.map((k) => k.mapelId))}
					>
						Semua
					</button>
					<button
						type="button"
						class="inline-flex h-6 items-center rounded-md px-2 text-[11px] font-semibold text-slate-600 hover:bg-slate-200/70 dark:text-zinc-400 dark:hover:bg-zinc-800"
						onclick={() => {
							selectedIds = [];
							enabled = false;
						}}
					>
						Kosongkan
					</button>
				</div>

				<div
					class="grid max-h-36 grid-cols-2 gap-1.5 overflow-y-auto rounded-lg border border-slate-200/80 bg-white p-2 sm:grid-cols-3 dark:border-zinc-700 dark:bg-zinc-900"
				>
					{#each enrichedTargets as target (target.mapelId)}
						{@const isChecked = enabled && selectedIds.includes(target.mapelId)}
						<label
							class="flex cursor-pointer items-center gap-1.5 rounded-md px-1.5 py-1 text-[11px] font-medium transition-colors {isChecked
								? 'bg-blue-50 text-blue-900 dark:bg-blue-950/50 dark:text-blue-200'
								: 'text-slate-700 hover:bg-slate-50 dark:text-zinc-300 dark:hover:bg-zinc-800'}"
						>
							<input
								type="checkbox"
								checked={isChecked}
								onchange={() => toggleOne(target.mapelId)}
								class="checkbox checkbox-xs rounded border-slate-300 checked:border-blue-600 checked:bg-blue-600 checked:text-white dark:border-zinc-600"
							/>
							<span class="truncate">{target.kelasNama}</span>
						</label>
					{/each}
				</div>
			</div>
		{/if}
	</div>
{/if}
