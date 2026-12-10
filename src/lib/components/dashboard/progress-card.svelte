<script lang="ts">
	import Icon from '$lib/components/icon.svelte';

	type ProgressItem = {
		percentage: number;
		completed: number;
		total: number;
	};

	let {
		progress,
		nilaiSumatifKosong = false,
		activeModul = 'guru'
	}: {
		progress: {
			akademik: ProgressItem;
			absensi?: ProgressItem;
			ekstrakurikuler: ProgressItem;
			kokurikuler: ProgressItem;
		};
		nilaiSumatifKosong?: boolean;
		activeModul?: 'admin' | 'wali_kelas' | 'guru' | 'pembina_eskul';
	} = $props();

	const rows = $derived.by(() => {
		const list: Array<{
			id: string;
			label: string;
			href: string;
			item: ProgressItem;
			unit: string;
			barClass: string;
		}> = [];

		if (activeModul !== 'pembina_eskul') {
			list.push({
				id: 'progress-akademik',
				label: 'Nilai Intrakurikuler',
				href: '/asesmen-sumatif',
				item: progress.akademik,
				unit: 'penilaian',
				barClass: 'bg-emerald-600 dark:bg-emerald-500'
			});

			if (progress.absensi && progress.absensi.total > 0) {
				list.push({
					id: 'progress-absensi',
					label: 'Presensi Murid',
					href: '/presensi-murid',
					item: progress.absensi,
					unit: 'murid',
					barClass: 'bg-[#2563eb] dark:bg-blue-400'
				});
			}

			list.push({
				id: 'progress-kokur',
				label: 'Nilai Kokurikuler',
				href: '/asesmen-kokurikuler',
				item: progress.kokurikuler,
				unit: 'murid',
				barClass: 'bg-teal-600 dark:bg-teal-400'
			});
		}

		list.push({
			id: 'progress-ekskul',
			label: 'Nilai Ekstrakurikuler',
			href: '/nilai-ekstrakurikuler',
			item: progress.ekstrakurikuler,
			unit: 'murid',
			barClass: 'bg-sky-600 dark:bg-sky-400'
		});

		return list;
	});

	const overallPercentage = $derived.by(() => {
		const activeRows = rows.filter((r) => r.item.total > 0);
		if (activeRows.length === 0) return 0;
		const sum = activeRows.reduce((acc, r) => acc + r.item.percentage, 0);
		return Math.round(sum / activeRows.length);
	});

	const ringRadius = 24;
	const ringCircumference = 2 * Math.PI * ringRadius;
	const ringOffset = $derived(ringCircumference - (overallPercentage / 100) * ringCircumference);
</script>

<section
	class="rounded-2xl border border-slate-200/85 bg-white shadow-[0_2px_10px_-4px_rgba(15,23,42,0.06)] dark:border-zinc-800 dark:bg-zinc-900"
>
	<div
		class="flex items-center justify-between gap-3 border-b border-slate-200/80 px-4 py-4 sm:px-5 dark:border-zinc-800"
	>
		<div class="min-w-0">
			<h2 class="text-base font-bold tracking-tight text-slate-900 dark:text-zinc-100">
				Kesiapan Pengisian Rapor
			</h2>
			<p class="mt-0.5 text-xs text-slate-600 dark:text-zinc-400">
				Klik tiap komponen untuk langsung melengkapi data.
			</p>
		</div>

		<div class="relative flex h-14 w-14 shrink-0 items-center justify-center" aria-hidden="true">
			<svg class="h-14 w-14 -rotate-90" viewBox="0 0 60 60">
				<circle
					cx="30"
					cy="30"
					r={ringRadius}
					fill="none"
					stroke-width="5.5"
					class="stroke-slate-100 dark:stroke-zinc-800"
				/>
				<circle
					cx="30"
					cy="30"
					r={ringRadius}
					fill="none"
					stroke-width="5.5"
					stroke-linecap="round"
					stroke-dasharray={ringCircumference}
					stroke-dashoffset={ringOffset}
					class={overallPercentage >= 80
						? 'stroke-emerald-600 transition-all duration-300 dark:stroke-emerald-500'
						: 'stroke-[#2563eb] transition-all duration-300 dark:stroke-blue-400'}
				/>
			</svg>
			<span class="absolute text-xs font-bold text-slate-900 tabular-nums dark:text-zinc-100">
				{overallPercentage}%
			</span>
		</div>
	</div>

	<div class="divide-y divide-slate-100 p-2 sm:p-3 dark:divide-zinc-800/80">
		{#each rows as row (row.id)}
			<a
				href={row.href}
				class="group block rounded-xl px-2.5 py-3 transition-colors hover:bg-slate-50 dark:hover:bg-zinc-800/50"
			>
				<div class="mb-1.5 flex items-center justify-between gap-2 text-xs">
					<span
						id={row.id}
						class="font-semibold text-slate-800 group-hover:text-[#2563eb] dark:text-zinc-200 dark:group-hover:text-blue-400"
					>
						{row.label}
					</span>
					<span
						class="flex items-center gap-1 font-bold text-slate-900 tabular-nums dark:text-zinc-100"
					>
						<span>{row.item.percentage}%</span>
						<span
							aria-hidden="true"
							class="text-slate-400 transition-transform group-hover:translate-x-0.5 group-hover:text-[#2563eb] dark:text-zinc-500 dark:group-hover:text-blue-400"
						>
							<Icon name="right" class="h-3 w-3" />
						</span>
					</span>
				</div>
				<div
					class="h-2 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-zinc-800"
					role="progressbar"
					aria-labelledby={row.id}
					aria-valuenow={row.item.percentage}
					aria-valuemin={0}
					aria-valuemax={100}
				>
					<div
						class="h-full rounded-full transition-all {row.barClass} {row.item.completed > 0 &&
						row.item.percentage === 0
							? 'min-w-1.5'
							: ''}"
						style="width: {row.item.percentage}%"
					></div>
				</div>
				<p class="mt-1.5 text-[11px] text-slate-600 tabular-nums dark:text-zinc-400">
					{row.item.completed} dari {row.item.total}
					{row.unit} terisi
				</p>
			</a>
		{/each}
	</div>

	{#if nilaiSumatifKosong}
		<div class="px-4 pb-4 sm:px-5">
			<p
				class="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700 dark:border-zinc-800 dark:bg-zinc-800/60 dark:text-zinc-300"
			>
				Belum ada nilai sumatif terisi pada semester ini.
			</p>
		</div>
	{/if}
</section>
