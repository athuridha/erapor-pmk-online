<script lang="ts">
	import Icon from '$lib/components/icon.svelte';

	export interface KelompokPickerItem {
		key: string;
		tingkatLabel: string;
		tingkatOrder: number;
		jurusan: string | null;
		jurusanNama?: string | null;
		kelasIds: number[];
		kelasNames: string[];
	}

	export interface KelasPickerItem {
		id: number;
		nama: string;
		fase?: string | null;
	}

	let {
		kelompokList = [],
		selectedGroupKey = null,
		activeTingkatLabel = null,
		includeSemua = false,
		semuaLabel = 'Semua Kelas',
		kelasList = null,
		selectedKelasId = null,
		showKelasNamesInJurusan = false,
		disabled = false,
		onSelectGroup,
		onSelectKelas
	}: {
		kelompokList: KelompokPickerItem[];
		selectedGroupKey?: string | null;
		activeTingkatLabel?: string | null;
		includeSemua?: boolean;
		semuaLabel?: string;
		kelasList?: KelasPickerItem[] | null;
		selectedKelasId?: number | null;
		showKelasNamesInJurusan?: boolean;
		disabled?: boolean;
		onSelectGroup?: (key: string) => void;
		onSelectKelas?: (id: number) => void;
	} = $props();

	const uid = $props.id();
	const tingkatSelectId = `${uid}-tingkat`;
	const jurusanSelectId = `${uid}-jurusan`;
	const kelasSelectId = `${uid}-kelas`;

	const isSemuaActive = $derived(includeSemua && selectedGroupKey === 'semua');

	const tingkatTabs = $derived.by(() => {
		const map = new Map<string, { label: string; order: number; groups: KelompokPickerItem[] }>();
		for (const g of kelompokList) {
			let entry = map.get(g.tingkatLabel);
			if (!entry) {
				entry = { label: g.tingkatLabel, order: g.tingkatOrder, groups: [] };
				map.set(g.tingkatLabel, entry);
			}
			entry.groups.push(g);
		}
		return [...map.values()].sort((a, b) => a.order - b.order);
	});

	const selectedGroup = $derived(
		selectedGroupKey && selectedGroupKey !== 'semua'
			? (kelompokList.find((g) => g.key === selectedGroupKey) ?? null)
			: null
	);

	const resolvedTingkat = $derived.by(() => {
		if (isSemuaActive) return '__semua__';
		return activeTingkatLabel ?? selectedGroup?.tingkatLabel ?? tingkatTabs[0]?.label ?? '';
	});

	const jurusanInActiveTingkat = $derived.by(() => {
		if (isSemuaActive) return [];
		return tingkatTabs.find((t) => t.label === resolvedTingkat)?.groups ?? [];
	});

	const showJurusan = $derived(
		!isSemuaActive &&
			jurusanInActiveTingkat.length > 0 &&
			(showKelasNamesInJurusan || jurusanInActiveTingkat.some((g) => Boolean(g.jurusan)))
	);

	const kelasInActiveJurusan = $derived.by(() => {
		if (!kelasList) return [];
		if (!selectedGroup) return kelasList;
		const idSet = new Set(selectedGroup.kelasIds);
		return kelasList.filter((k) => idSet.has(k.id));
	});

	const showKelas = $derived(
		Boolean(kelasList && kelasInActiveJurusan.length > 0 && !isSemuaActive)
	);

	function formatJurusanOption(g: KelompokPickerItem): string {
		const base = g.jurusan
			? g.jurusanNama
				? `${g.jurusan} - ${g.jurusanNama}`
				: g.jurusan
			: 'Umum';
		if (showKelasNamesInJurusan && g.kelasNames.length > 0) {
			return `${base} (${g.kelasNames.join(', ')})`;
		}
		return base;
	}

	function handleTingkatChange(value: string) {
		if (value === '__semua__') {
			onSelectGroup?.('semua');
			return;
		}
		const targetBucket = tingkatTabs.find((t) => t.label === value);
		if (!targetBucket || targetBucket.groups.length === 0) return;

		// Preserve active jurusan when switching grade level if available.
		const currentJurusan = selectedGroup?.jurusan ?? null;
		const targetGroup =
			(currentJurusan ? targetBucket.groups.find((g) => g.jurusan === currentJurusan) : null) ??
			targetBucket.groups[0];

		if (!targetGroup) return;
		if (onSelectKelas && targetGroup.kelasIds[0]) {
			onSelectKelas(targetGroup.kelasIds[0]);
		} else {
			onSelectGroup?.(targetGroup.key);
		}
	}

	function handleJurusanChange(groupKey: string) {
		const targetGroup = jurusanInActiveTingkat.find((g) => g.key === groupKey);
		if (!targetGroup) return;
		if (onSelectKelas && targetGroup.kelasIds[0]) {
			onSelectKelas(targetGroup.kelasIds[0]);
		} else {
			onSelectGroup?.(targetGroup.key);
		}
	}

	function handleKelasChange(rawId: string) {
		const id = Number(rawId);
		if (Number.isInteger(id) && id > 0) {
			onSelectKelas?.(id);
		}
	}
</script>

{#if tingkatTabs.length > 0 || showKelas}
	<div class="mt-3.5 grid grid-cols-1 gap-2.5 sm:flex sm:flex-wrap sm:items-end sm:gap-3">
		{#if tingkatTabs.length > 0}
			<div class="min-w-0 sm:w-40">
				<label
					for={tingkatSelectId}
					class="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-zinc-400"
				>
					Tingkat
				</label>
				<div class="relative flex items-center">
					<select
						id={tingkatSelectId}
						class="min-h-11 w-full cursor-pointer appearance-none truncate rounded-xl border border-[#7e8b9b] bg-white pr-8 pl-3 text-xs font-semibold text-slate-900 transition-colors hover:border-slate-500 focus:border-blue-600 focus:ring-2 focus:ring-blue-600/20 focus:outline-none disabled:cursor-not-allowed disabled:opacity-60 sm:min-h-9 dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:border-zinc-500 dark:focus:border-blue-400"
						value={resolvedTingkat}
						{disabled}
						onchange={(e) => handleTingkatChange((e.currentTarget as HTMLSelectElement).value)}
					>
						{#each tingkatTabs as t (t.label)}
							<option value={t.label}>Kelas {t.label}</option>
						{/each}
						{#if includeSemua}
							<option value="__semua__">{semuaLabel}</option>
						{/if}
					</select>
					<span
						aria-hidden="true"
						class="pointer-events-none absolute right-2.5 flex items-center text-slate-500 dark:text-zinc-400"
					>
						<Icon name="down" class="h-3.5 w-3.5" />
					</span>
				</div>
			</div>
		{/if}

		{#if showJurusan}
			<div class="min-w-0 sm:min-w-52 sm:flex-1 sm:max-w-xs">
				<label
					for={jurusanSelectId}
					class="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-zinc-400"
				>
					Jurusan
				</label>
				<div class="relative flex items-center">
					<select
						id={jurusanSelectId}
						class="min-h-11 w-full cursor-pointer appearance-none truncate rounded-xl border border-[#7e8b9b] bg-white pr-8 pl-3 text-xs font-semibold text-slate-900 transition-colors hover:border-slate-500 focus:border-blue-600 focus:ring-2 focus:ring-blue-600/20 focus:outline-none disabled:cursor-not-allowed disabled:opacity-60 sm:min-h-9 dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:border-zinc-500 dark:focus:border-blue-400"
						value={selectedGroupKey ?? jurusanInActiveTingkat[0]?.key ?? ''}
						{disabled}
						onchange={(e) => handleJurusanChange((e.currentTarget as HTMLSelectElement).value)}
					>
						{#each jurusanInActiveTingkat as g (g.key)}
							<option value={g.key}>{formatJurusanOption(g)}</option>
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
		{/if}

		{#if showKelas}
			<div class="min-w-0 sm:w-44">
				<label
					for={kelasSelectId}
					class="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-zinc-400"
				>
					Kelas
				</label>
				<div class="relative flex items-center">
					<select
						id={kelasSelectId}
						class="min-h-11 w-full cursor-pointer appearance-none truncate rounded-xl border border-[#7e8b9b] bg-white pr-8 pl-3 text-xs font-semibold text-slate-900 transition-colors hover:border-slate-500 focus:border-blue-600 focus:ring-2 focus:ring-blue-600/20 focus:outline-none disabled:cursor-not-allowed disabled:opacity-60 sm:min-h-9 dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:border-zinc-500 dark:focus:border-blue-400"
						value={selectedKelasId
							? String(selectedKelasId)
							: String(kelasInActiveJurusan[0]?.id ?? '')}
						{disabled}
						onchange={(e) => handleKelasChange((e.currentTarget as HTMLSelectElement).value)}
					>
						{#each kelasInActiveJurusan as k (k.id)}
							<option value={String(k.id)}>{k.nama}</option>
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
		{/if}
	</div>
{/if}
