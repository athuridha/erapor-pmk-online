<script lang="ts">
	import { page } from '$app/state';
	import Icon from '$lib/components/icon.svelte';
	import { groupKelasByJurusan } from '$lib/tingkat';
	import PilihanPenilaian from './pilihan-penilaian.svelte';

	type Kelas = { id?: number; nama?: string; fase?: string | null };
	type Mode = 'matriks' | 'ringkas';
	let {
		kelas,
		mapel,
		mapelList,
		count,
		canEdit,
		canSetWeights,
		locked,
		mode = $bindable(),
		change,
		weights,
		download,
		history,
		upload
	}: {
		kelas?: Kelas | null;
		mapel: string | null;
		mapelList: { value: string; nama: string }[];
		count: number;
		canEdit: boolean;
		canSetWeights: boolean;
		locked: boolean;
		mode: Mode;
		change: (key: 'kelas' | 'mapel_id', value: string) => void;
		weights: () => void;
		download: () => void;
		history: () => void;
		upload: () => void;
	} = $props();

	const classes = $derived.by(() => {
		const groups = groupKelasByJurusan(page.data.kelasKontenPilihan ?? []);
		const options = groups.flatMap((group) =>
			group.items.map((item) => ({
				value: String(item.id),
				nama: item.nama,
				detail: item.fase,
				group: groups.length > 1 ? group.label : undefined
			}))
		);
		if (kelas?.id && !options.some((item) => item.value === String(kelas.id))) {
			options.unshift({
				value: String(kelas.id),
				nama: kelas.nama ?? 'Kelas aktif',
				detail: kelas.fase ?? null,
				group: undefined
			});
		}
		return options;
	});
	const ready = $derived(!!kelas?.id && !!mapel && count > 0);
	const modes = [
		{ key: 'matriks', name: 'Matriks', icon: 'table' },
		{ key: 'ringkas', name: 'Ringkasan', icon: 'edit' }
	] as const;
	const tools = $derived([
		{
			label: 'Bobot Mapel',
			icon: 'gear',
			disabled: !canEdit || !canSetWeights || locked,
			action: weights,
			title: locked ? 'Nilai sudah dikunci' : 'Atur bobot nilai'
		},
		{
			label: 'Unduh',
			icon: 'download',
			disabled: !canEdit,
			action: download,
			title: 'Unduh template Excel beserta nilai yang sudah tersimpan'
		},
		{
			label: 'Riwayat',
			icon: 'history',
			disabled: false,
			action: history,
			title: 'Lihat riwayat nilai'
		},
		{
			label: 'Impor',
			icon: 'import',
			disabled: !canEdit || locked,
			action: upload,
			title: locked ? 'Nilai sudah dikunci' : 'Impor nilai dari Excel'
		}
	] as const);
</script>

<div class="@container">
	<header
		class="grid items-start gap-3 @lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] @4xl:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)_minmax(0,1.5fr)] @4xl:gap-5"
	>
		<div class="min-w-0 self-center @lg:col-span-2 @4xl:col-span-1">
			<h1 class="text-lg font-bold tracking-tight text-slate-900 sm:text-xl dark:text-zinc-100">
				Penilaian
			</h1>
			<p class="mt-0.5 text-sm leading-5 text-slate-600 dark:text-zinc-400" role="status">
				{#if !classes.length}
					Belum ada kelas yang tersedia untuk akun ini.
				{:else if !kelas?.id}
					Pilih kelas untuk melihat mata pelajaran.
				{:else if !mapelList.length}
					Belum ada mata pelajaran yang tersedia di {kelas.nama}. Periksa menu Intrakurikuler.
				{:else if !mapel}
					Pilih mata pelajaran untuk melihat nilai.
				{:else if !count}
					Belum ada murid di {kelas.nama}. Periksa menu Data Murid.
				{:else}
					{count} murid di {kelas.nama}
				{/if}
			</p>
		</div>
		<PilihanPenilaian
			label="Kelas"
			icon="users"
			options={classes}
			value={kelas?.id ? String(kelas.id) : null}
			placeholder={classes.length ? 'Pilih kelas' : 'Tidak ada kelas'}
			disabled={!classes.length}
			choose={(value) => change('kelas', value)}
		/>
		<PilihanPenilaian
			label="Mata pelajaran"
			icon="book-open"
			options={mapelList}
			value={mapel}
			placeholder={!kelas?.id
				? 'Pilih kelas dahulu'
				: mapelList.length
					? 'Pilih mata pelajaran'
					: 'Tidak ada mata pelajaran'}
			disabled={!kelas?.id || !mapelList.length}
			choose={(value) => change('mapel_id', value)}
		/>
	</header>
	{#if ready}
		<div
			class="mt-4 flex flex-col gap-2 border-t border-slate-200 pt-3 @2xl:flex-row @2xl:items-center @2xl:justify-between dark:border-zinc-800"
		>
			<div
				role="group"
				aria-label="Tampilan penilaian"
				class="grid grid-cols-2 gap-0.5 rounded-xl border border-slate-200 bg-slate-100 p-0.5 @2xl:flex dark:border-zinc-700 dark:bg-zinc-800"
			>
				{#each modes as item (item.key)}
					<button
						type="button"
						class="inline-flex h-11 items-center justify-center gap-1.5 rounded-lg px-3 text-xs font-semibold text-slate-600 transition-colors hover:text-blue-700 aria-pressed:bg-blue-600 aria-pressed:text-white aria-pressed:shadow-sm @2xl:h-8 dark:text-zinc-300 dark:hover:text-blue-300 dark:aria-pressed:text-white"
						aria-pressed={mode === item.key}
						onclick={() => (mode = item.key)}
					>
						<Icon name={item.icon} class="size-4" />{item.name}
					</button>
				{/each}
			</div>
			<div
				role="group"
				aria-label="Alat penilaian"
				class="grid grid-cols-4 gap-1.5 @lg:gap-2 @2xl:flex"
			>
				{#each tools as tool (tool.label)}
					<button
						type="button"
						class="inline-flex min-h-12 flex-col items-center justify-center gap-1 rounded-lg border border-slate-300 bg-white px-1 text-xs @lg:min-h-11 @lg:flex-row @lg:gap-1.5 @lg:px-2 font-semibold text-slate-700 transition-colors enabled:hover:border-blue-300 enabled:hover:bg-blue-50 enabled:hover:text-blue-700 disabled:cursor-not-allowed disabled:opacity-50 @2xl:min-h-9 @2xl:px-3 dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100 dark:enabled:hover:border-blue-800 dark:enabled:hover:bg-blue-950 dark:enabled:hover:text-blue-300"
						disabled={tool.disabled}
						aria-disabled={tool.disabled}
						title={tool.title}
						onclick={tool.action}
					>
						<Icon name={tool.icon} class="size-4 shrink-0" />{#if tool.icon === 'gear'}<span
								class="@lg:hidden">Bobot</span
							><span class="hidden @lg:inline">{tool.label}</span>{:else}{tool.label}{/if}
					</button>
				{/each}
			</div>
		</div>
	{/if}
</div>
