<script lang="ts">
	import { onMount } from 'svelte';
	import Icon from '$lib/components/icon.svelte';
	import { compareNamaKelas, parseKelasKelompok } from '$lib/tingkat';

	let {
		currentMapelId = 0,
		mapelDisplayName,
		mapelKelasNama,
		kelasAktifLabel,
		lingkupCount = 0,
		tpCount = 0,
		totalBobot = 0,
		selectedCount = 0,
		importTooltip,
		isImportDisabled,
		onOpenImport,
		showAgamaSelect,
		isAgamaSelectLocked = false,
		agamaSelectId,
		agamaOptions,
		selectedAgamaId,
		onAgamaChange,
		onAgamaElementMounted,
		onBack,
		onSelectKelasMapel,
		handlePrimaryActionClick,
		isTambahTpDisabled,
		tambahTpTooltip,
		onGenerate,
		isGenerateDisabled = false,
		generateTooltip = undefined,
		hasSelection,
		isInteractionLocked,
		isCreateModeActive,
		isEditModeActive,
		submitActiveForm,
		activeFormId,
		isFormSubmitting,
		isEditingBobot,
		hasGroups,
		toggleBobotEditing,
		kelasDiampuLain = []
	} = $props();

	let agamaEl = $state<HTMLSelectElement | null>(null);
	const uid = $props.id();
	const kelasSelectId = `${uid}-kelas`;

	const semuaKelasMapel = $derived.by(() => {
		const list: Array<{ mapelId: number; kelasNama: string; tpCount: number; isCurrent: boolean }> =
			[];
		if (currentMapelId && mapelKelasNama) {
			list.push({
				mapelId: currentMapelId,
				kelasNama: mapelKelasNama,
				tpCount,
				isCurrent: true
			});
		}
		for (const item of kelasDiampuLain as Array<{
			mapelId: number;
			kelasNama: string;
			tpCount?: number;
		}>) {
			if (item.mapelId === currentMapelId) continue;
			list.push({
				mapelId: item.mapelId,
				kelasNama: item.kelasNama,
				tpCount: item.tpCount ?? 0,
				isCurrent: false
			});
		}
		return list.sort((a, b) => compareNamaKelas(a.kelasNama, b.kelasNama));
	});

	const kelasGroups = $derived.by(() => {
		const map = new Map<string, { label: string; order: number; items: typeof semuaKelasMapel }>();
		for (const item of semuaKelasMapel) {
			const parsed = parseKelasKelompok(item.kelasNama);
			let group = map.get(parsed.tingkatLabel);
			if (!group) {
				group = { label: parsed.tingkatLabel, order: parsed.tingkatOrder, items: [] };
				map.set(parsed.tingkatLabel, group);
			}
			group.items.push(item);
		}
		return [...map.values()].sort(
			(a, b) => a.order - b.order || a.label.localeCompare(b.label, 'id')
		);
	});

	const useKelasOptgroups = $derived(kelasGroups.length > 1);

	const bobotGenapSeratus = $derived(Math.abs(totalBobot - 100) <= 0.01);
	const totalBobotLabel = $derived(
		Number.isInteger(Math.round(totalBobot * 100) / 100)
			? String(Math.round(totalBobot))
			: totalBobot.toFixed(1).replace('.', ',')
	);

	onMount(() => {
		if (onAgamaElementMounted && agamaEl) onAgamaElementMounted(agamaEl as HTMLSelectElement);
	});

	$effect(() => {
		if (!agamaEl) return;
		const el = agamaEl as HTMLSelectElement;
		el.disabled = Boolean(isAgamaSelectLocked);
		if (isAgamaSelectLocked) {
			el.setAttribute('aria-disabled', 'true');
			el.classList.add('opacity-50', 'pointer-events-none');
		} else {
			el.removeAttribute('aria-disabled');
			el.classList.remove('opacity-50', 'pointer-events-none');
		}
	});
</script>

<div class="mb-4 space-y-3.5 border-b border-slate-200/80 pb-4 dark:border-zinc-800">
	<div class="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
		<div class="flex items-start gap-2.5">
			<button
				class="mt-0.5 inline-flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-xl border border-slate-300 bg-white text-slate-700 transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800"
				type="button"
				onclick={() => onBack?.()}
				aria-label="Kembali ke daftar mata pelajaran"
				title="Kembali"
			>
				<Icon name="left" class="h-4 w-4" />
			</button>

			<div class="min-w-0">
				<div class="flex flex-wrap items-center gap-2">
					<h1 class="text-lg font-bold tracking-tight text-slate-900 sm:text-xl dark:text-zinc-100">
						{mapelDisplayName}
					</h1>
					<span
						class="inline-flex items-center rounded-md border border-blue-200 bg-blue-50 px-2 py-0.5 text-[11px] font-semibold text-blue-800 dark:border-blue-800/70 dark:bg-blue-950/60 dark:text-blue-300"
					>
						{kelasAktifLabel ?? mapelKelasNama}
					</span>
				</div>
				<p class="mt-0.5 text-xs text-slate-600 dark:text-zinc-400">
					Kelola lingkup materi, bobot penilaian sumatif, dan daftar tujuan pembelajaran (TP).
				</p>
			</div>
		</div>

		{#if hasGroups}
			<div
				class="grid grid-cols-3 divide-x divide-slate-200 rounded-xl border border-slate-200/80 bg-slate-50/75 text-xs dark:divide-zinc-800 dark:border-zinc-800 dark:bg-zinc-800/45"
			>
				<div class="px-3 py-2">
					<div class="text-[11px] text-slate-600 dark:text-zinc-400">Lingkup</div>
					<div class="font-bold text-slate-900 tabular-nums dark:text-zinc-100">
						{lingkupCount}
					</div>
				</div>
				<div class="px-3 py-2">
					<div class="text-[11px] text-slate-600 dark:text-zinc-400">Butir TP</div>
					<div class="font-bold text-slate-900 tabular-nums dark:text-zinc-100">
						{tpCount}
					</div>
				</div>
				<div class="px-3 py-2">
					<div class="text-[11px] text-slate-600 dark:text-zinc-400">Total Bobot</div>
					<div
						class="font-bold tabular-nums {bobotGenapSeratus
							? 'text-emerald-700 dark:text-emerald-400'
							: 'text-amber-700 dark:text-amber-400'}"
					>
						{totalBobotLabel}%
					</div>
				</div>
			</div>
		{/if}
	</div>

	{#if semuaKelasMapel.length > 1 && onSelectKelasMapel}
		<div class="flex flex-col gap-1.5 sm:flex-row sm:items-center sm:gap-2.5">
			<label for={kelasSelectId} class="text-xs font-semibold text-slate-600 dark:text-zinc-400">
				Kelas
			</label>
			<div class="relative flex w-full items-center sm:w-64">
				<select
					id={kelasSelectId}
					class="min-h-11 w-full cursor-pointer appearance-none truncate rounded-xl border border-[#7e8b9b] bg-white pr-8 pl-3 text-xs font-semibold text-slate-900 transition-colors hover:border-slate-500 focus:border-blue-600 focus:ring-2 focus:ring-blue-600/20 focus:outline-none disabled:cursor-not-allowed disabled:opacity-60 sm:min-h-9 dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:border-zinc-500 dark:focus:border-blue-400"
					value={String(currentMapelId)}
					disabled={isInteractionLocked}
					aria-disabled={isInteractionLocked}
					title={isInteractionLocked
						? 'Selesaikan atau batalkan perubahan terlebih dahulu untuk berpindah kelas.'
						: 'Pilih kelas'}
					onchange={(e) => {
						const nextId = Number((e.currentTarget as HTMLSelectElement).value);
						if (Number.isInteger(nextId) && nextId > 0 && nextId !== currentMapelId) {
							onSelectKelasMapel(nextId);
						}
					}}
				>
					{#if useKelasOptgroups}
						{#each kelasGroups as grp (grp.label)}
							<optgroup label={`Kelas ${grp.label}`}>
								{#each grp.items as item (item.mapelId)}
									<option value={String(item.mapelId)}>
										{item.kelasNama} ({item.tpCount} TP)
									</option>
								{/each}
							</optgroup>
						{/each}
					{:else}
						{#each semuaKelasMapel as item (item.mapelId)}
							<option value={String(item.mapelId)}>
								{item.kelasNama} ({item.tpCount} TP)
							</option>
						{/each}
					{/if}
				</select>
				<span
					aria-hidden="true"
					class="pointer-events-none absolute right-2.5 flex items-center text-slate-500 dark:text-zinc-400"
				>
					<Icon name="down" class="h-3.5 w-3.5" />
				</span>
			</div>
			<span class="text-[11px] text-slate-500 dark:text-zinc-400">
				{semuaKelasMapel.length} kelas tersedia
			</span>
		</div>
	{/if}

	<div class="flex flex-col gap-2.5 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
		<div class="flex flex-wrap items-center gap-2">
			{#if showAgamaSelect}
				<div class="relative w-full sm:w-56">
					<select
						class="h-9 w-full cursor-pointer appearance-none truncate rounded-xl border border-slate-300 bg-white pr-8 pl-3 text-xs font-medium text-slate-900 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
						id={agamaSelectId}
						bind:this={agamaEl}
						aria-label="Pilih Agama"
						value={selectedAgamaId}
						onchange={(e) => onAgamaChange && onAgamaChange(e)}
						disabled={isAgamaSelectLocked}
						title={isAgamaSelectLocked
							? 'Dipilih dan dikunci sesuai dengan tugas guru mapel agama'
							: undefined}
					>
						<option value="" disabled>Pilih Agama</option>
						{#each agamaOptions as option (option.id)}
							<option value={option.id.toString()}>{option.label}</option>
						{/each}
					</select>
					<span
						aria-hidden="true"
						class="pointer-events-none absolute inset-y-0 right-2.5 flex items-center text-slate-500 dark:text-zinc-400"
					>
						<Icon name="down" class="h-3.5 w-3.5" />
					</span>
				</div>
			{/if}

			<button
				class="inline-flex h-9 cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800"
				type="button"
				onclick={() => onOpenImport && onOpenImport()}
				disabled={isImportDisabled}
				aria-disabled={isImportDisabled}
				title={importTooltip}
			>
				<Icon name="import" class="h-3.5 w-3.5" />
				<span>Impor TP</span>
			</button>

			{#if onGenerate}
				<button
					class="inline-flex h-9 cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-blue-200 bg-blue-50 px-3 text-xs font-semibold text-blue-700 transition-colors hover:bg-blue-100 disabled:cursor-not-allowed disabled:opacity-50 dark:border-blue-900/60 dark:bg-blue-950/50 dark:text-blue-300 dark:hover:bg-blue-950"
					type="button"
					onclick={() => onGenerate && onGenerate()}
					disabled={isGenerateDisabled}
					aria-disabled={isGenerateDisabled}
					title={generateTooltip}
				>
					<Icon name="sparkles" class="h-3.5 w-3.5" />
					<span>Generate</span>
				</button>
			{/if}
		</div>

		<div class="grid grid-cols-2 gap-2 sm:flex sm:items-center">
			{#if !(isCreateModeActive || isEditModeActive)}
				<button
					class="inline-flex h-9 cursor-pointer items-center justify-center gap-1.5 rounded-xl px-3.5 text-xs font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50 {isEditingBobot
						? 'bg-blue-600 text-white shadow-2xs hover:bg-blue-700'
						: 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800'}"
					type="button"
					onclick={() => toggleBobotEditing && toggleBobotEditing()}
					disabled={!hasGroups}
				>
					<Icon name="percent" class="h-3.5 w-3.5" />
					<span>{isEditingBobot ? 'Simpan Bobot' : 'Atur Bobot'}</span>
				</button>
			{/if}

			<button
				class="inline-flex h-9 cursor-pointer items-center justify-center gap-1.5 rounded-xl px-3.5 text-xs font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50 {hasSelection
					? 'border border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100 dark:border-rose-900/60 dark:bg-rose-950/50 dark:text-rose-300 dark:hover:bg-rose-950'
					: isInteractionLocked
						? 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800'
						: 'bg-blue-600 text-white shadow-2xs hover:bg-blue-700'}"
				type="button"
				onclick={() => handlePrimaryActionClick && handlePrimaryActionClick()}
				disabled={isTambahTpDisabled}
				aria-disabled={isTambahTpDisabled}
				title={tambahTpTooltip}
			>
				<Icon
					name={hasSelection ? 'del' : isInteractionLocked ? 'close' : 'plus'}
					class="h-3.5 w-3.5"
				/>
				<span>
					{hasSelection
						? `Hapus (${selectedCount || ''})`.replace(' ()', '')
						: isInteractionLocked
							? 'Batalkan'
							: 'Tambah TP'}
				</span>
			</button>

			{#if isCreateModeActive || isEditModeActive}
				<button
					class="inline-flex h-9 cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-blue-600 px-4 text-xs font-semibold text-white shadow-2xs transition-colors hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
					type="button"
					onclick={() => submitActiveForm && submitActiveForm()}
					disabled={!activeFormId || isFormSubmitting}
					aria-busy={isFormSubmitting}
				>
					<Icon name="save" class="h-3.5 w-3.5" />
					<span>Simpan</span>
				</button>
			{/if}
		</div>
	</div>
</div>
