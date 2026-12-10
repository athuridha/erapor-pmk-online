<script lang="ts">
	import Icon from '$lib/components/icon.svelte';

	type ActiveModul = 'admin' | 'wali_kelas' | 'guru' | 'pembina_eskul';

	type MapelDiampuItem = {
		id: number;
		nama: string;
		kode: string | null;
		jenis: string | null;
		kelasId: number;
		kelasNama: string;
		fase: string | null;
	};

	type EskulBinaanItem = {
		id: number;
		nama: string;
		semuaKelas: number;
		jumlahAnggota: number;
	};

	type TodayPeriod = {
		jamKe: number;
		start: string;
		end: string;
		label: string;
		kode: string;
		isCurrent: boolean;
		isPast: boolean;
	};

	let {
		activeModul = 'guru',
		kelasAktif = null,
		muridTotal = 0,
		mapelDiampu = [],
		eskulBinaan = [],
		todaySchedule = [],
		isTodayHoliday = false
	}: {
		activeModul?: ActiveModul;
		kelasAktif?: {
			id?: number;
			nama: string;
			fase?: string | null;
			jurusan?: { kode?: string | null; nama?: string | null } | null;
		} | null;
		muridTotal?: number;
		mapelDiampu?: MapelDiampuItem[];
		eskulBinaan?: EskulBinaanItem[];
		todaySchedule?: TodayPeriod[];
		isTodayHoliday?: boolean;
	} = $props();

	const jenisLabel = (jenis: string | null) => {
		if (jenis === 'mulok') return 'Mulok';
		if (jenis === 'pilihan') return 'Pilihan';
		return 'Wajib';
	};
</script>

<div class="space-y-5">
	{#if activeModul === 'wali_kelas' && kelasAktif}
		<section
			class="rounded-2xl border border-slate-200/85 bg-white p-5 shadow-[0_2px_10px_-4px_rgba(15,23,42,0.06)] dark:border-zinc-800 dark:bg-zinc-900"
		>
			<div class="flex flex-wrap items-start justify-between gap-3">
				<div>
					<span
						class="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200"
					>
						Kelas Perwalian Anda
					</span>
					<h2 class="mt-2 text-lg font-bold tracking-tight text-slate-900 dark:text-zinc-50">
						{kelasAktif.nama}
						{#if kelasAktif.fase}
							<span class="font-medium text-slate-600 dark:text-zinc-400">
								({kelasAktif.fase})
							</span>
						{/if}
					</h2>
					<p class="mt-0.5 text-xs text-slate-600 tabular-nums dark:text-zinc-400">
						{muridTotal} murid terdaftar
						{#if kelasAktif.jurusan?.nama || kelasAktif.jurusan?.kode}
							&bull; {kelasAktif.jurusan.nama ?? kelasAktif.jurusan.kode}
						{/if}
					</p>
				</div>
				<a
					href="/catatan-wali-kelas"
					class="inline-flex min-h-11 items-center gap-1.5 rounded-xl bg-[#2563eb] px-3.5 text-xs font-semibold text-white transition-colors hover:bg-[#1d4ed8] sm:min-h-9"
				>
					<span aria-hidden="true"><Icon name="sparkles" class="h-3.5 w-3.5" /></span>
					<span>Catatan Wali (AI)</span>
				</a>
			</div>

			<div class="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
				<a
					href="/presensi-murid"
					class="flex min-h-11 items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50/80 px-3 text-xs font-semibold text-slate-800 transition-colors hover:border-blue-300 hover:bg-blue-50/50 dark:border-zinc-800 dark:bg-zinc-950/60 dark:text-zinc-100 dark:hover:border-blue-800"
				>
					<span aria-hidden="true"><Icon name="check-square" class="h-3.5 w-3.5" /></span>
					<span>Presensi</span>
				</a>
				<a
					href="/asesmen-kokurikuler"
					class="flex min-h-11 items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50/80 px-3 text-xs font-semibold text-slate-800 transition-colors hover:border-blue-300 hover:bg-blue-50/50 dark:border-zinc-800 dark:bg-zinc-950/60 dark:text-zinc-100 dark:hover:border-blue-800"
				>
					<span aria-hidden="true"><Icon name="layers" class="h-3.5 w-3.5" /></span>
					<span>Kokurikuler</span>
				</a>
				<a
					href="/legger"
					class="flex min-h-11 items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50/80 px-3 text-xs font-semibold text-slate-800 transition-colors hover:border-blue-300 hover:bg-blue-50/50 dark:border-zinc-800 dark:bg-zinc-950/60 dark:text-zinc-100 dark:hover:border-blue-800"
				>
					<span aria-hidden="true"><Icon name="table" class="h-3.5 w-3.5" /></span>
					<span>Legger</span>
				</a>
				<a
					href="/cetak"
					class="flex min-h-11 items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50/80 px-3 text-xs font-semibold text-slate-800 transition-colors hover:border-blue-300 hover:bg-blue-50/50 dark:border-zinc-800 dark:bg-zinc-950/60 dark:text-zinc-100 dark:hover:border-blue-800"
				>
					<span aria-hidden="true"><Icon name="print" class="h-3.5 w-3.5" /></span>
					<span>Cetak Rapor</span>
				</a>
			</div>
		</section>
	{/if}

	{#if activeModul === 'pembina_eskul'}
		<section
			class="rounded-2xl border border-slate-200/85 bg-white shadow-[0_2px_10px_-4px_rgba(15,23,42,0.06)] dark:border-zinc-800 dark:bg-zinc-900"
		>
			<div
				class="flex items-center justify-between gap-2 border-b border-slate-200/80 px-5 py-4 dark:border-zinc-800"
			>
				<div>
					<h2 class="text-base font-bold tracking-tight text-slate-900 dark:text-zinc-100">
						Ekstrakurikuler Binaan Anda
					</h2>
					<p class="mt-0.5 text-xs text-slate-600 dark:text-zinc-400">
						Kelola tujuan pembelajaran dan input penilaian anggota binaan.
					</p>
				</div>
				<a
					href="/ekstrakurikuler/tp-ekstra"
					class="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-800 hover:bg-slate-50 sm:min-h-9 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100"
				>
					<span>Kelola TP</span>
				</a>
			</div>

			<div class="p-4 sm:p-5">
				{#if eskulBinaan.length === 0}
					<div
						class="rounded-xl border border-dashed border-slate-300 p-6 text-center dark:border-zinc-700"
					>
						<p class="text-sm font-semibold text-slate-800 dark:text-zinc-200">
							Belum ada ekstrakurikuler yang ditugaskan
						</p>
						<p class="mt-1 text-xs text-slate-600 dark:text-zinc-400">
							Hubungi operator sekolah untuk menautkan ekstrakurikuler binaan ke akun Anda.
						</p>
					</div>
				{:else}
					<div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
						{#each eskulBinaan as item (item.id)}
							<div
								class="flex flex-col justify-between gap-3 rounded-xl border border-slate-200/80 bg-slate-50/70 p-4 dark:border-zinc-800 dark:bg-zinc-950/60"
							>
								<div>
									<div class="flex items-center justify-between gap-2">
										<h3 class="text-sm font-bold text-slate-900 dark:text-zinc-100">{item.nama}</h3>
										<span
											class="rounded-md bg-blue-50 px-2 py-0.5 text-[11px] font-semibold text-blue-800 dark:bg-blue-950/60 dark:text-blue-200"
										>
											{item.semuaKelas === 1 ? 'Lintas Kelas' : 'Per Kelas'}
										</span>
									</div>
									<p class="mt-1 text-xs text-slate-600 tabular-nums dark:text-zinc-400">
										{item.jumlahAnggota} anggota terdaftar
									</p>
								</div>
								<div class="flex items-center gap-2">
									<a
										href="/nilai-ekstrakurikuler"
										class="inline-flex min-h-10 flex-1 items-center justify-center gap-1.5 rounded-lg bg-[#2563eb] px-3 text-xs font-semibold text-white transition-colors hover:bg-[#1d4ed8]"
									>
										<span>Input Nilai</span>
									</a>
									<a
										href="/ekstrakurikuler/tp-ekstra"
										class="inline-flex min-h-10 items-center justify-center rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
									>
										TP (AI)
									</a>
								</div>
							</div>
						{/each}
					</div>
				{/if}
			</div>
		</section>
	{:else}
		<!-- Guru Mapel & Wali Kelas: Daftar Mata Pelajaran yang Diampu -->
		<section
			class="rounded-2xl border border-slate-200/85 bg-white shadow-[0_2px_10px_-4px_rgba(15,23,42,0.06)] dark:border-zinc-800 dark:bg-zinc-900"
		>
			<div
				class="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/80 px-4 py-4 sm:px-5 dark:border-zinc-800"
			>
				<div>
					<h2 class="text-base font-bold tracking-tight text-slate-900 dark:text-zinc-100">
						Mata Pelajaran yang Anda Ampu
					</h2>
					<p class="mt-0.5 text-xs text-slate-600 dark:text-zinc-400">
						Akses cepat penilaian, tujuan pembelajaran, dan jurnal mengajar per kelas.
					</p>
				</div>
				<a
					href="/intrakurikuler"
					class="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-50 sm:min-h-9 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100 dark:hover:bg-zinc-700"
				>
					<span>Semua Mapel</span>
					<span aria-hidden="true"><Icon name="right" class="h-3.5 w-3.5" /></span>
				</a>
			</div>

			<div class="p-4 sm:p-5">
				{#if mapelDiampu.length === 0}
					<div
						class="rounded-xl border border-dashed border-slate-300 p-6 text-center dark:border-zinc-700"
					>
						<p class="text-sm font-semibold text-slate-900 dark:text-zinc-100">
							Belum ada mata pelajaran terhubung ke akun Anda
						</p>
						<p class="mt-1 text-xs text-slate-600 dark:text-zinc-400">
							Minta operator menetapkan penugasan pengampu mapel pada semester aktif, atau buka menu
							Intrakurikuler.
						</p>
						<a
							href="/intrakurikuler"
							class="mt-3 inline-flex min-h-11 items-center rounded-xl bg-[#2563eb] px-4 text-xs font-semibold text-white transition-colors hover:bg-[#1d4ed8] sm:min-h-9"
						>
							Buka Intrakurikuler
						</a>
					</div>
				{:else}
					<div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
						{#each mapelDiampu as mapel (mapel.id)}
							<div
								class="flex flex-col justify-between gap-3 rounded-xl border border-slate-200/80 bg-slate-50/70 p-3.5 transition-colors hover:border-slate-300 dark:border-zinc-800 dark:bg-zinc-950/60 dark:hover:border-zinc-700"
							>
								<div class="min-w-0">
									<div class="flex items-start justify-between gap-2">
										<h3
											class="line-clamp-2 text-sm leading-snug font-bold text-slate-900 dark:text-zinc-100"
										>
											{mapel.nama}
										</h3>
										<span
											class="shrink-0 rounded-md bg-slate-200/80 px-2 py-0.5 text-[11px] font-semibold text-slate-700 dark:bg-zinc-800 dark:text-zinc-300"
										>
											{jenisLabel(mapel.jenis)}
										</span>
									</div>
									<p class="mt-1 text-xs text-slate-600 dark:text-zinc-400">
										{mapel.kelasNama}
										{#if mapel.fase}
											&bull; {mapel.fase}
										{/if}
										{#if mapel.kode}
											&bull; <span class="font-mono">{mapel.kode}</span>
										{/if}
									</p>
								</div>

								<div class="flex flex-wrap items-center gap-2">
									<a
										href={`/asesmen-sumatif?kelas=${mapel.kelasId}`}
										class="inline-flex min-h-10 flex-1 items-center justify-center gap-1.5 rounded-lg bg-[#2563eb] px-3 text-xs font-semibold text-white transition-colors hover:bg-[#1d4ed8] sm:min-h-8"
									>
										<span aria-hidden="true"><Icon name="pen" class="h-3.5 w-3.5" /></span>
										<span>Nilai</span>
									</a>
									<a
										href={`/jurnal-mengajar?kelas=${mapel.kelasId}`}
										class="inline-flex min-h-10 flex-1 items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-50 sm:min-h-8 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800"
									>
										<span aria-hidden="true"><Icon name="book-open" class="h-3.5 w-3.5" /></span>
										<span>Jurnal</span>
									</a>
								</div>
							</div>
						{/each}
					</div>
				{/if}
			</div>
		</section>
	{/if}

	{#if !isTodayHoliday && todaySchedule.length > 0}
		<section
			class="rounded-2xl border border-slate-200/85 bg-white p-4 shadow-[0_2px_10px_-4px_rgba(15,23,42,0.06)] sm:p-5 dark:border-zinc-800 dark:bg-zinc-900"
		>
			<div class="flex items-center justify-between gap-2">
				<div>
					<h2 class="text-sm font-bold tracking-tight text-slate-900 dark:text-zinc-100">
						Jadwal Kegiatan Hari Ini
					</h2>
					<p class="mt-0.5 text-xs text-slate-600 dark:text-zinc-400">
						Ringkasan jam pelajaran dan kegiatan sekolah berdasarkan pengaturan bel.
					</p>
				</div>
				<a
					href="/akademik/jadwal-pelajaran"
					class="text-xs font-semibold text-[#2563eb] hover:underline dark:text-blue-400"
				>
					Lihat jadwal penuh
				</a>
			</div>

			<div class="mt-3 flex gap-2 overflow-x-auto pb-1">
				{#each todaySchedule as slot (slot.jamKe)}
					<div
						class="min-w-[132px] shrink-0 rounded-xl border px-3 py-2.5 text-xs transition-colors {slot.isCurrent
							? 'border-[#2563eb] bg-blue-50 text-blue-950 dark:border-blue-500 dark:bg-blue-950/60 dark:text-blue-100'
							: slot.isPast
								? 'border-slate-200/70 bg-slate-50/70 text-slate-500 dark:border-zinc-800 dark:bg-zinc-950/40 dark:text-zinc-500'
								: 'border-slate-200 bg-white text-slate-800 dark:border-zinc-800 dark:bg-zinc-950/80 dark:text-zinc-200'}"
					>
						<div class="flex items-center justify-between gap-1.5">
							<span class="font-mono text-[11px] font-semibold tabular-nums">
								{slot.start}-{slot.end}
							</span>
							{#if slot.isCurrent}
								<span
									class="rounded-full bg-[#2563eb] px-1.5 py-0.5 text-[10px] font-bold text-white"
								>
									Kini
								</span>
							{/if}
						</div>
						<p class="mt-1 truncate font-semibold">{slot.label}</p>
					</div>
				{/each}
			</div>
		</section>
	{/if}
</div>
