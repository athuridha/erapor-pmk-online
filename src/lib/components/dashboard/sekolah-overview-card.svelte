<script lang="ts">
	import Icon from '$lib/components/icon.svelte';

	type ActiveModul = 'admin' | 'wali_kelas' | 'guru' | 'pembina_eskul';

	let {
		sekolah,
		userName = '',
		activeModul = 'guru',
		activeSemesterNama = null,
		kelasAktifLabel = null,
		bellActive = false,
		hariIni = '',
		nextEventMessage = '',
		isTodayHoliday = false,
		tanggalBagiRaport = null,
		now = new Date()
	}: {
		sekolah: Sekolah | null;
		userName?: string;
		activeModul?: ActiveModul;
		activeSemesterNama?: string | null;
		kelasAktifLabel?: string | null;
		bellActive?: boolean;
		hariIni?: string;
		nextEventMessage?: string;
		isTodayHoliday?: boolean;
		tanggalBagiRaport?: string | null;
		now?: Date;
	} = $props();

	const sekolahLogo = $derived(
		sekolah?.id
			? `/sekolah/logo/${sekolah.id}${sekolah.updatedAt ? `?v=${encodeURIComponent(String(sekolah.updatedAt))}` : ''}`
			: '/logo.png'
	);
	const sekolahNama = $derived(sekolah?.nama ?? 'Belum ada sekolah aktif');
	const sekolahNpsn = $derived(sekolah?.npsn ?? '-');

	const greeting = $derived.by(() => {
		const hour = now.getHours();
		if (hour < 11) return 'Selamat pagi';
		if (hour < 15) return 'Selamat siang';
		if (hour < 18) return 'Selamat sore';
		return 'Selamat malam';
	});

	const shortDisplayName = $derived.by(() => {
		const clean = userName.trim();
		if (!clean) return '';
		// Keep given name + title compact if very long, otherwise full name.
		return clean.length > 36 ? clean.split(',')[0].trim() : clean;
	});

	const roleBadge = $derived(
		activeModul === 'admin'
			? 'Mode Administrator'
			: activeModul === 'wali_kelas'
				? 'Modul Wali Kelas'
				: activeModul === 'pembina_eskul'
					? 'Modul Pembina Ekskul'
					: 'Modul Guru Mapel'
	);

	const heroActions = $derived.by(() => {
		if (!sekolah) {
			return {
				primary: {
					label: 'Lengkapi Identitas Sekolah',
					href: '/sekolah',
					icon: 'school' as IconName
				},
				secondary: null
			};
		}
		if (activeModul === 'admin') {
			return {
				primary: { label: 'Kelola Rombel', href: '/master-data/kelas', icon: 'grid' as IconName },
				secondary: { label: 'Buka Pusat Impor', href: '/impor', icon: 'import' as IconName }
			};
		}
		if (activeModul === 'wali_kelas') {
			return {
				primary: {
					label: 'Isi Presensi Kelas',
					href: '/presensi-murid',
					icon: 'check-square' as IconName
				},
				secondary: { label: 'Cetak Rapor', href: '/cetak', icon: 'print' as IconName }
			};
		}
		if (activeModul === 'pembina_eskul') {
			return {
				primary: {
					label: 'Input Nilai Ekskul',
					href: '/nilai-ekstrakurikuler',
					icon: 'pen' as IconName
				},
				secondary: {
					label: 'Kelola TP Ekskul',
					href: '/ekstrakurikuler/tp-ekstra',
					icon: 'layers' as IconName
				}
			};
		}
		return {
			primary: {
				label: 'Input Penilaian Mapel',
				href: '/asesmen-sumatif',
				icon: 'pen' as IconName
			},
			secondary: {
				label: 'Tulis Jurnal Mengajar',
				href: '/jurnal-mengajar',
				icon: 'book-open' as IconName
			}
		};
	});

	const raporCountdown = $derived.by(() => {
		if (!tanggalBagiRaport) return null;
		const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(tanggalBagiRaport.trim());
		if (!match) return null;
		const targetUtc = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
		const todayUtc = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
		const daysLeft = Math.round((targetUtc - todayUtc) / 86_400_000);
		const formatted = new Intl.DateTimeFormat('id-ID', {
			timeZone: 'UTC',
			day: 'numeric',
			month: 'long',
			year: 'numeric'
		}).format(new Date(targetUtc));
		return { daysLeft, formatted };
	});
</script>

<section
	class="beranda-enter overflow-hidden rounded-2xl border border-slate-200/85 bg-white shadow-[0_2px_12px_-4px_rgba(15,23,42,0.07)] dark:border-zinc-800 dark:bg-zinc-900"
>
	<div class="grid grid-cols-1 lg:grid-cols-12">
		<div class="flex min-w-0 flex-col justify-between gap-5 p-5 sm:p-6 lg:col-span-7 xl:col-span-8">
			<div>
				<div class="flex flex-wrap items-center gap-2">
					<span
						class="inline-flex items-center gap-1.5 rounded-full bg-blue-50 px-2.5 py-1 text-xs font-semibold text-blue-800 dark:bg-blue-950/60 dark:text-blue-200"
					>
						<span aria-hidden="true" class="h-1.5 w-1.5 rounded-full bg-blue-600 dark:bg-blue-400"
						></span>
						<span>{roleBadge}</span>
					</span>
					{#if activeSemesterNama}
						<span
							class="inline-flex items-center rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-700 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200"
						>
							{activeSemesterNama}
						</span>
					{/if}
					{#if kelasAktifLabel}
						<span
							class="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200"
						>
							<span aria-hidden="true"><Icon name="check" class="h-3 w-3" /></span>
							<span>{kelasAktifLabel}</span>
						</span>
					{/if}
				</div>

				<h1
					class="mt-3 text-2xl leading-tight font-bold tracking-tight text-slate-900 sm:text-[28px] dark:text-zinc-50"
				>
					{#if shortDisplayName}
						{greeting}, {shortDisplayName}
					{:else}
						{greeting}
					{/if}
				</h1>

				<p class="mt-1.5 text-sm leading-relaxed text-slate-600 dark:text-zinc-400">
					{#if sekolah}
						<strong class="font-semibold text-slate-800 dark:text-zinc-200">{sekolahNama}</strong>
						<span class="mx-1.5 text-slate-400 dark:text-zinc-600">&bull;</span>
						<span>NPSN {sekolahNpsn}</span>
					{:else}
						Lengkapi identitas sekolah terlebih dahulu untuk mulai mengelola kelas, penilaian, dan
						rapor.
					{/if}
				</p>
			</div>

			<div class="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
				<div class="flex flex-wrap items-center gap-2.5">
					<a
						href={heroActions.primary.href}
						class="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-[#2563eb] px-4 py-2 text-xs font-semibold text-white transition-all duration-150 hover:-translate-y-0.5 hover:bg-[#1d4ed8] active:translate-y-0 sm:min-h-10 sm:text-sm"
					>
						<span aria-hidden="true"><Icon name={heroActions.primary.icon} class="h-4 w-4" /></span>
						<span>{heroActions.primary.label}</span>
					</a>
					{#if heroActions.secondary}
						<a
							href={heroActions.secondary.href}
							class="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-800 transition-all duration-150 hover:-translate-y-0.5 hover:border-slate-400 hover:bg-slate-50 active:translate-y-0 sm:min-h-10 sm:text-sm dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:border-zinc-600 dark:hover:bg-zinc-800"
						>
							<span aria-hidden="true"
								><Icon name={heroActions.secondary.icon} class="h-4 w-4" /></span
							>
							<span>{heroActions.secondary.label}</span>
						</a>
					{/if}
				</div>

				<div
					class="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600 dark:text-zinc-400"
				>
					<span
						class="inline-flex items-center gap-1.5 font-medium text-slate-700 dark:text-zinc-300"
					>
						<span aria-hidden="true" class="text-slate-500 dark:text-zinc-400">
							<Icon name="calendar" class="h-3.5 w-3.5" />
						</span>
						<span>{hariIni}</span>
					</span>
					{#if bellActive && nextEventMessage}
						<span class="font-semibold text-blue-700 dark:text-blue-300">
							Bel: {nextEventMessage}
						</span>
					{/if}
				</div>
			</div>
		</div>

		<div
			class="relative hidden min-h-[210px] overflow-hidden border-l border-slate-200/80 bg-slate-900 lg:col-span-5 lg:block xl:col-span-4 dark:border-zinc-800"
		>
			<img
				src="/building.webp"
				alt={`Gedung ${sekolahNama}`}
				class="h-full w-full object-cover object-[center_35%] transition-transform duration-500 hover:scale-[1.02]"
				loading="eager"
				decoding="async"
			/>
			<div
				aria-hidden="true"
				class="pointer-events-none absolute inset-0 bg-gradient-to-t from-slate-950/90 via-slate-950/35 to-slate-950/15"
			></div>

			<div class="absolute top-3.5 left-3.5 flex items-center gap-2">
				<span
					class="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-white/25 bg-white/95 p-1.5 shadow-sm"
				>
					<img
						src={sekolahLogo}
						alt={`Logo ${sekolahNama}`}
						width="28"
						height="28"
						class="h-full w-full object-contain"
					/>
				</span>
				<span
					class="rounded-full px-2.5 py-1 text-xs font-semibold backdrop-blur-xs {isTodayHoliday
						? 'bg-amber-950/85 text-amber-100'
						: 'bg-emerald-950/85 text-emerald-100'}"
				>
					{isTodayHoliday ? 'Hari Libur' : 'Hari Belajar Aktif'}
				</span>
			</div>

			<div class="absolute inset-x-0 bottom-0 p-4 text-white">
				{#if raporCountdown && raporCountdown.daysLeft >= 0}
					<p class="text-[11px] font-semibold tracking-wide text-blue-200 uppercase">
						Jadwal Pembagian Rapor
					</p>
					<div class="mt-0.5 flex items-baseline justify-between gap-2">
						<p class="text-lg font-bold tracking-tight tabular-nums">
							{raporCountdown.daysLeft === 0 ? 'Hari ini' : `${raporCountdown.daysLeft} hari lagi`}
						</p>
						<span class="text-xs font-medium text-slate-200">{raporCountdown.formatted}</span>
					</div>
				{:else if raporCountdown}
					<p class="text-[11px] font-semibold tracking-wide text-emerald-200 uppercase">
						Tanggal Rapor Semester
					</p>
					<p class="mt-0.5 text-sm font-semibold text-white">{raporCountdown.formatted}</p>
				{:else}
					<p class="text-[11px] font-semibold tracking-wide text-slate-300 uppercase">
						Kalender Akademik
					</p>
					<p class="mt-0.5 text-sm font-semibold text-white">
						{activeSemesterNama ?? 'Semester Aktif'}
					</p>
				{/if}
			</div>
		</div>
	</div>

	{#if raporCountdown && raporCountdown.daysLeft >= 0}
		<div
			class="flex items-center justify-between gap-3 border-t border-slate-200/80 bg-slate-50 px-5 py-2.5 text-xs lg:hidden dark:border-zinc-800 dark:bg-zinc-950/50"
		>
			<span class="font-semibold text-slate-700 dark:text-zinc-300">Pembagian Rapor</span>
			<span class="font-bold text-blue-700 tabular-nums dark:text-blue-300">
				{raporCountdown.daysLeft === 0 ? 'Hari ini' : `${raporCountdown.daysLeft} hari lagi`}
				<span class="font-normal text-slate-600 dark:text-zinc-400">
					({raporCountdown.formatted})
				</span>
			</span>
		</div>
	{/if}
</section>
