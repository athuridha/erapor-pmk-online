<script lang="ts">
	import Icon from '$lib/components/icon.svelte';
	import type { WaliReminderInfo } from '$lib/server/wali-onboarding';

	let {
		info,
		onNavigate,
		onDismissSession,
		onDismissToday
	}: {
		info: WaliReminderInfo;
		onNavigate: () => void;
		onDismissSession: () => void;
		onDismissToday: () => void;
	} = $props();

	const countdownText = $derived.by(() => {
		if (info.hariMenujuRapor === null) {
			return 'Tanggal pembagian rapor pada semester ini belum diatur.';
		}
		if (info.hariMenujuRapor < 0) {
			return `Jadwal pembagian rapor sudah lewat ${Math.abs(info.hariMenujuRapor)} hari.`;
		}
		if (info.hariMenujuRapor === 0) {
			return 'Hari ini jadwal pembagian rapor.';
		}
		if (info.hariMenujuRapor === 1) {
			return 'Pembagian rapor tinggal besok (H-1).';
		}
		return `Pembagian rapor ${info.hariMenujuRapor} hari lagi (H-${info.hariMenujuRapor}).`;
	});

	const bannerClass = $derived.by(() => {
		if (info.isSangatDekatRaport) {
			return 'border-rose-200 bg-rose-50 text-rose-900 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-200';
		}
		if (info.isDekatRaport) {
			return 'border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200';
		}
		return 'border-blue-200 bg-blue-50 text-blue-900 dark:border-blue-900/60 dark:bg-blue-950/40 dark:text-blue-200';
	});
</script>

<div class="space-y-4">
	<header class="border-b border-slate-100 pb-3 dark:border-zinc-800">
		<div class="flex items-start gap-2.5">
			<div
				class="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl {info.isDekatRaport
					? 'bg-amber-100 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300'
					: 'bg-blue-100 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300'}"
			>
				<Icon name={info.isDekatRaport ? 'warning' : 'calendar'} class="h-4 w-4" />
			</div>
			<div class="min-w-0">
				<h2 class="text-base font-bold text-slate-900 dark:text-zinc-100">
					{info.isDekatRaport ? 'Pengingat Menjelang Pembagian Rapor' : 'Pengingat Wali Kelas'}
				</h2>
				<p class="mt-0.5 text-xs text-slate-500 dark:text-zinc-400">
					{info.semesterLabel
						? `Semester aktif: ${info.semesterLabel}`
						: 'Mohon luangkan waktu untuk mengecek data siswa dan kelengkapan nilai kelas Anda.'}
				</p>
			</div>
		</div>
	</header>

	<div class="rounded-xl border px-3.5 py-2.5 text-xs {bannerClass}">
		<div class="flex flex-wrap items-center justify-between gap-2">
			<span class="font-semibold">{countdownText}</span>
			{#if info.tanggalBagiRaportFormatted}
				<span
					class="rounded-md bg-white/80 px-2 py-0.5 font-semibold text-slate-800 dark:bg-zinc-900/80 dark:text-zinc-100"
				>
					{info.tanggalBagiRaportFormatted}
				</span>
			{/if}
		</div>
	</div>

	<div class="space-y-2.5">
		<div
			class="rounded-xl border border-slate-200 bg-white p-3 dark:border-zinc-800 dark:bg-zinc-900/60"
		>
			<div class="flex items-start justify-between gap-3">
				<div class="min-w-0">
					<div
						class="flex items-center gap-1.5 text-xs font-semibold text-slate-900 dark:text-zinc-100"
					>
						<Icon name="users" class="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
						<span>1. Cek Terus Data Siswa</span>
					</div>
					<p class="mt-1 text-xs text-slate-500 dark:text-zinc-400">
						Pastikan nama lengkap, NIS/NISN, foto, status keaktifan, dan data orang tua/wali sudah
						benar agar tidak terjadi kesalahan cetak di biodata dan rapor.
					</p>
				</div>
				<a
					href="/master-data/murid"
					class="inline-flex shrink-0 items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100 dark:hover:bg-zinc-700"
					onclick={onNavigate}
				>
					Data Murid
					<Icon name="right" class="h-3.5 w-3.5" />
				</a>
			</div>
		</div>

		<div
			class="rounded-xl border border-slate-200 bg-white p-3 dark:border-zinc-800 dark:bg-zinc-900/60"
		>
			<div class="flex items-start justify-between gap-3">
				<div class="min-w-0">
					<div
						class="flex items-center gap-1.5 text-xs font-semibold text-slate-900 dark:text-zinc-100"
					>
						<Icon name="bar-chart" class="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
						<span>2. Cek Nilai &amp; Kelengkapan Rapor</span>
					</div>
					<p class="mt-1 text-xs text-slate-500 dark:text-zinc-400">
						{#if info.isDekatRaport}
							Tanggal pembagian rapor sudah dekat. Pastikan semua nilai mata pelajaran, nilai
							kokurikuler, kehadiran, dan catatan wali kelas sudah terisi sebelum kunci nilai dan
							cetak rapor.
						{:else}
							Pantau rekap nilai mata pelajaran, nilai kokurikuler, ketidakhadiran, dan catatan wali
							kelas secara berkala agar nilai yang masih kosong bisa segera dilengkapi.
						{/if}
					</p>
				</div>
				<div class="flex shrink-0 flex-col gap-1.5 sm:flex-row">
					<a
						href="/nilai-akhir"
						class="inline-flex items-center justify-center gap-1 rounded-lg bg-blue-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 dark:bg-blue-500 dark:hover:bg-blue-600"
						onclick={onNavigate}
					>
						Cek Nilai
					</a>
					<a
						href="/legger"
						class="inline-flex items-center justify-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100 dark:hover:bg-zinc-700"
						onclick={onNavigate}
					>
						Legger
					</a>
				</div>
			</div>
		</div>

		{#if info.signatureMissing}
			<div
				class="rounded-xl border border-slate-200 bg-white p-3 dark:border-zinc-800 dark:bg-zinc-900/60"
			>
				<div class="flex items-start justify-between gap-3">
					<div class="min-w-0">
						<div
							class="flex items-center gap-1.5 text-xs font-semibold text-slate-900 dark:text-zinc-100"
						>
							<Icon name="pen" class="h-3.5 w-3.5 text-slate-600 dark:text-zinc-300" />
							<span>3. Tanda Tangan Rapor (Opsional)</span>
						</div>
						<p class="mt-1 text-xs text-slate-500 dark:text-zinc-400">
							Jika ingin tanda tangan tampil otomatis di PDF rapor dan piagam, Anda dapat
							mengunggahnya kapan saja tanpa menghambat pengisian nilai.
						</p>
					</div>
					<a
						href="/tanda-tangan"
						class="inline-flex shrink-0 items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100 dark:hover:bg-zinc-700"
						onclick={onNavigate}
					>
						Tanda Tangan
						<Icon name="right" class="h-3.5 w-3.5" />
					</a>
				</div>
			</div>
		{/if}
	</div>

	<footer
		class="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3 dark:border-zinc-800"
	>
		{#if info.isDekatRaport}
			<a
				href="/cetak"
				class="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800"
				onclick={onNavigate}
			>
				<Icon name="print" class="h-3.5 w-3.5" />
				Buka Halaman Cetak
			</a>
		{:else}
			<span class="text-[11px] text-slate-500 dark:text-zinc-400">
				Pengingat ini tampil satu kali per hari.
			</span>
		{/if}

		<div class="ml-auto flex items-center gap-2">
			{#if info.isDekatRaport}
				<button
					type="button"
					class="rounded-xl px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-100 dark:text-zinc-300 dark:hover:bg-zinc-800"
					onclick={onDismissToday}
				>
					Sudah dicek hari ini
				</button>
			{/if}
			<button
				type="button"
				class="inline-flex items-center gap-1 rounded-xl border border-[#7e8b9b] bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800"
				onclick={onDismissSession}
			>
				<Icon name="check" class="h-3.5 w-3.5" />
				{info.isDekatRaport ? 'Ingatkan lagi nanti' : 'Mengerti'}
			</button>
		</div>
	</footer>
</div>
