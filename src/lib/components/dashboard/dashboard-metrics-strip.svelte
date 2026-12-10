<script lang="ts">
	import Icon from '$lib/components/icon.svelte';

	type ActiveModul = 'admin' | 'wali_kelas' | 'guru' | 'pembina_eskul';

	type RombelStat = {
		total: number;
		perFase: Array<{ fase: string | null; label: string; jumlah: number }>;
	};

	type MapelStat = {
		total: number;
		wajib: number;
		mulok: number;
		kokurikuler?: number;
		lainnya: number;
	};

	let {
		activeModul = 'guru',
		rombel,
		muridTotal = 0,
		genderSplit = null,
		mapel,
		mapelBaris = 0,
		ekstrakurikulerTotal = 0,
		totalPegawaiAktif = 0,
		totalGuruMengajar = 0,
		kelengkapanPersen = 0,
		kelasPerluPerhatian = 0
	}: {
		activeModul?: ActiveModul;
		rombel: RombelStat;
		muridTotal?: number;
		genderSplit?: { lakiLaki: number; perempuan: number } | null;
		mapel: MapelStat;
		mapelBaris?: number;
		ekstrakurikulerTotal?: number;
		totalPegawaiAktif?: number;
		totalGuruMengajar?: number;
		kelengkapanPersen?: number;
		kelasPerluPerhatian?: number;
	} = $props();

	const rombelLabel = $derived(
		activeModul === 'admin'
			? 'Total Rombel'
			: activeModul === 'wali_kelas'
				? 'Kelas Perwalian'
				: activeModul === 'pembina_eskul'
					? 'Ekskul Binaan'
					: 'Rombel Diampu'
	);

	const muridLabel = $derived(activeModul === 'pembina_eskul' ? 'Anggota Ekskul' : 'Total Murid');

	const muridDetail = $derived.by(() => {
		if (genderSplit && (genderSplit.lakiLaki > 0 || genderSplit.perempuan > 0)) {
			return `${genderSplit.lakiLaki} laki-laki, ${genderSplit.perempuan} perempuan`;
		}
		if (!muridTotal) {
			return activeModul === 'pembina_eskul' ? 'Belum ada anggota terdaftar' : 'Belum ada murid';
		}
		if (activeModul === 'admin') return 'Terdaftar pada semester aktif';
		if (activeModul === 'wali_kelas') return 'Murid pada kelas binaan Anda';
		if (activeModul === 'pembina_eskul') return 'Peserta ekstrakurikuler aktif';
		return 'Murid pada kelas yang Anda ajar';
	});

	const mapelSummary = $derived.by(() => {
		const parts: string[] = [];
		if (mapel.wajib) parts.push(`${mapel.wajib} Wajib`);
		if (mapel.mulok) parts.push(`${mapel.mulok} Mulok`);
		if (mapel.lainnya) parts.push(`${mapel.lainnya} Pilihan`);
		if (parts.length === 0) return 'Belum ada mata pelajaran';
		const base = parts.join(', ');
		return mapelBaris > mapel.total ? `${base} (${mapelBaris} baris)` : base;
	});

	const isAdmin = $derived(activeModul === 'admin');
	const isPembina = $derived(activeModul === 'pembina_eskul');
</script>

<section
	aria-label="Ringkasan angka utama"
	class="grid grid-cols-1 gap-3.5 sm:grid-cols-2 xl:grid-cols-4"
>
	<!-- Metric 1: Rombel / Ekskul Binaan -->
	<div
		class="flex flex-col justify-between rounded-2xl border border-slate-200/85 bg-white p-4 shadow-[0_2px_10px_-4px_rgba(15,23,42,0.05)] dark:border-zinc-800 dark:bg-zinc-900"
	>
		<div class="flex items-start justify-between gap-2">
			<span class="text-xs font-semibold text-slate-600 dark:text-zinc-400">{rombelLabel}</span>
			<span
				aria-hidden="true"
				class="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300"
			>
				<Icon name="grid" class="h-4 w-4" />
			</span>
		</div>
		<p
			class="mt-2 text-3xl leading-none font-bold tracking-tight text-slate-900 tabular-nums dark:text-zinc-50"
		>
			{rombel.total}
		</p>
		<div class="mt-3 flex flex-wrap gap-1.5">
			{#if rombel.perFase.length > 0}
				{#each rombel.perFase as badge (badge.label)}
					<span
						class="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-700 tabular-nums dark:bg-zinc-800 dark:text-zinc-300"
					>
						{badge.jumlah}
						{badge.label}
					</span>
				{/each}
			{:else}
				<span class="text-xs text-slate-600 dark:text-zinc-400">Belum ada rombel aktif</span>
			{/if}
		</div>
	</div>

	<!-- Metric 2: Murid / Anggota -->
	<div
		class="flex flex-col justify-between rounded-2xl border border-slate-200/85 bg-white p-4 shadow-[0_2px_10px_-4px_rgba(15,23,42,0.05)] dark:border-zinc-800 dark:bg-zinc-900"
	>
		<div class="flex items-start justify-between gap-2">
			<span class="text-xs font-semibold text-slate-600 dark:text-zinc-400">{muridLabel}</span>
			<span
				aria-hidden="true"
				class="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-teal-50 text-teal-700 dark:bg-teal-950/60 dark:text-teal-300"
			>
				<Icon name="users" class="h-4 w-4" />
			</span>
		</div>
		<p
			class="mt-2 text-3xl leading-none font-bold tracking-tight text-slate-900 tabular-nums dark:text-zinc-50"
		>
			{muridTotal}
		</p>
		<p class="mt-3 text-xs leading-snug text-slate-600 tabular-nums dark:text-zinc-400">
			{muridDetail}
		</p>
	</div>

	<!-- Metric 3: Guru & Mapel (Admin) / Mapel Intrakurikuler (Guru & Wali) / Progres Penilaian (Pembina) -->
	{#if isPembina}
		<div
			class="flex flex-col justify-between rounded-2xl border border-slate-200/85 bg-white p-4 shadow-[0_2px_10px_-4px_rgba(15,23,42,0.05)] dark:border-zinc-800 dark:bg-zinc-900"
		>
			<div class="flex items-start justify-between gap-2">
				<span class="text-xs font-semibold text-slate-600 dark:text-zinc-400">
					Progres Penilaian Ekskul
				</span>
				<span
					aria-hidden="true"
					class="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300"
				>
					<Icon name="chart" class="h-4 w-4" />
				</span>
			</div>
			<p
				class="mt-2 text-3xl leading-none font-bold tracking-tight text-slate-900 tabular-nums dark:text-zinc-50"
			>
				{kelengkapanPersen}%
			</p>
			<p class="mt-3 text-xs leading-snug text-slate-600 dark:text-zinc-400">
				Capaian input nilai anggota semester ini
			</p>
		</div>
	{:else if isAdmin && totalPegawaiAktif > 0}
		<div
			class="flex flex-col justify-between rounded-2xl border border-slate-200/85 bg-white p-4 shadow-[0_2px_10px_-4px_rgba(15,23,42,0.05)] dark:border-zinc-800 dark:bg-zinc-900"
		>
			<div class="flex items-start justify-between gap-2">
				<span class="text-xs font-semibold text-slate-600 dark:text-zinc-400">
					Guru &amp; Kurikulum
				</span>
				<span
					aria-hidden="true"
					class="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-700 dark:bg-zinc-800 dark:text-zinc-300"
				>
					<Icon name="book-open" class="h-4 w-4" />
				</span>
			</div>
			<div class="mt-2 flex items-baseline gap-2.5">
				<span
					class="text-3xl leading-none font-bold tracking-tight text-slate-900 tabular-nums dark:text-zinc-50"
				>
					{totalPegawaiAktif}
				</span>
				<span class="text-xs font-medium text-slate-600 dark:text-zinc-400">guru aktif</span>
			</div>
			<p class="mt-3 text-xs leading-snug text-slate-600 tabular-nums dark:text-zinc-400">
				{mapel.total} mapel unik &bull; {totalGuruMengajar} pengampu aktif
			</p>
		</div>
	{:else}
		<div
			class="flex flex-col justify-between rounded-2xl border border-slate-200/85 bg-white p-4 shadow-[0_2px_10px_-4px_rgba(15,23,42,0.05)] dark:border-zinc-800 dark:bg-zinc-900"
		>
			<div class="flex items-start justify-between gap-2">
				<span class="text-xs font-semibold text-slate-600 dark:text-zinc-400">
					Mapel Intrakurikuler
				</span>
				<span
					aria-hidden="true"
					class="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-700 dark:bg-zinc-800 dark:text-zinc-300"
				>
					<Icon name="book-open" class="h-4 w-4" />
				</span>
			</div>
			<p
				class="mt-2 text-3xl leading-none font-bold tracking-tight text-slate-900 tabular-nums dark:text-zinc-50"
			>
				{mapel.total}
			</p>
			<p class="mt-3 text-xs leading-snug text-slate-600 dark:text-zinc-400">{mapelSummary}</p>
		</div>
	{/if}

	<!-- Metric 4: Kesiapan Nilai Sumatif (Admin) or Ekskul & Kokurikuler -->
	{#if isAdmin}
		<div
			class="flex flex-col justify-between rounded-2xl border border-slate-200/85 bg-white p-4 shadow-[0_2px_10px_-4px_rgba(15,23,42,0.05)] dark:border-zinc-800 dark:bg-zinc-900"
		>
			<div class="flex items-start justify-between gap-2">
				<span class="text-xs font-semibold text-slate-600 dark:text-zinc-400">
					Kelengkapan Nilai
				</span>
				<span
					aria-hidden="true"
					class="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg {kelasPerluPerhatian >
					0
						? 'bg-amber-50 text-amber-800 dark:bg-amber-950/60 dark:text-amber-200'
						: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'}"
				>
					<Icon name={kelasPerluPerhatian > 0 ? 'warning' : 'check-square'} class="h-4 w-4" />
				</span>
			</div>
			<div class="mt-2 flex items-baseline justify-between gap-2">
				<p
					class="text-3xl leading-none font-bold tracking-tight text-slate-900 tabular-nums dark:text-zinc-50"
				>
					{kelengkapanPersen}%
				</p>
				{#if kelasPerluPerhatian > 0}
					<span
						class="rounded-full bg-rose-50 px-2 py-0.5 text-[11px] font-semibold text-rose-800 tabular-nums dark:bg-rose-950/60 dark:text-rose-200"
					>
						{kelasPerluPerhatian} kelas &lt; 50%
					</span>
				{:else}
					<span
						class="rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200"
					>
						Terkendali
					</span>
				{/if}
			</div>
			<p class="mt-3 text-xs leading-snug text-slate-600 tabular-nums dark:text-zinc-400">
				{ekstrakurikulerTotal} ekskul &bull; {mapel.kokurikuler ?? 0} kokurikuler aktif
			</p>
		</div>
	{:else}
		<div
			class="flex flex-col justify-between rounded-2xl border border-slate-200/85 bg-white p-4 shadow-[0_2px_10px_-4px_rgba(15,23,42,0.05)] dark:border-zinc-800 dark:bg-zinc-900"
		>
			<div class="flex items-start justify-between gap-2">
				<span class="text-xs font-semibold text-slate-600 dark:text-zinc-400">
					Ekskul &amp; Kokurikuler
				</span>
				<span
					aria-hidden="true"
					class="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300"
				>
					<Icon name="check-square" class="h-4 w-4" />
				</span>
			</div>
			<div class="mt-2 flex flex-wrap items-baseline gap-x-3 gap-y-1">
				<div>
					<span
						class="text-3xl leading-none font-bold tracking-tight text-slate-900 tabular-nums dark:text-zinc-50"
					>
						{ekstrakurikulerTotal}
					</span>
					<span class="ml-1 text-xs font-medium text-slate-600 dark:text-zinc-400">ekskul</span>
				</div>
				{#if !isPembina}
					<span aria-hidden="true" class="text-slate-300 dark:text-zinc-700">&bull;</span>
					<div>
						<span
							class="text-3xl leading-none font-bold tracking-tight text-slate-900 tabular-nums dark:text-zinc-50"
						>
							{mapel.kokurikuler ?? 0}
						</span>
						<span class="ml-1 text-xs font-medium text-slate-600 dark:text-zinc-400">
							kokurikuler
						</span>
					</div>
				{/if}
			</div>
			<p class="mt-3 text-xs leading-snug text-slate-600 dark:text-zinc-400">
				{ekstrakurikulerTotal || mapel.kokurikuler
					? 'Aktif pada semester berjalan'
					: 'Belum ada kegiatan terdaftar'}
			</p>
		</div>
	{/if}
</section>
