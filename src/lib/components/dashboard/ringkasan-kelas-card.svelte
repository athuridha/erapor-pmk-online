<script lang="ts">
	import Icon from '$lib/components/icon.svelte';

	interface RingkasanKelas {
		id: number;
		nama: string;
		fase: string | null;
		jurusanId?: number | null;
		jurusanKode?: string | null;
		jurusanNama?: string | null;
		waliKelas: string | null;
		jumlahMurid: number;
		jumlahMapel: number;
		persenNilai: number;
		rataNilai?: number | null;
		muridDenganPresensi?: number;
		perluPerhatian: boolean;
	}

	interface Total {
		totalMurid: number;
		persenNilai: number;
	}

	type StatusFilter = 'semua' | 'perhatian' | 'tuntas' | 'tanpa_wali';
	type SortOption = 'nama' | 'terendah' | 'tertinggi' | 'presensi_terendah';

	let {
		ringkasan,
		daftarKelas,
		sectionId = 'pemantauan-rombel',
		statusFilter = $bindable<StatusFilter>('semua'),
		sortBy = $bindable<SortOption>('nama')
	}: {
		ringkasan: Total;
		daftarKelas: RingkasanKelas[];
		sectionId?: string;
		statusFilter?: StatusFilter;
		sortBy?: SortOption;
	} = $props();

	let searchQuery = $state('');
	let selectedJurusanId = $state<number | null>(null);
	const MOBILE_PAGE_SIZE = 6;
	let mobileLimit = $state(MOBILE_PAGE_SIZE);

	const perluPerhatianCount = $derived(daftarKelas.filter((k) => k.perluPerhatian).length);
	const tuntasCount = $derived(daftarKelas.filter((k) => k.persenNilai >= 80).length);
	const tanpaWaliCount = $derived(daftarKelas.filter((k) => !k.waliKelas).length);

	const ringkasanJurusan = $derived.by(() => {
		const map = new Map<
			number,
			{ id: number; kode: string; nama: string | null; jumlahKelas: number; jumlahMurid: number }
		>();
		for (const k of daftarKelas) {
			if (!k.jurusanId || !k.jurusanKode) continue;
			const prev = map.get(k.jurusanId);
			if (!prev) {
				map.set(k.jurusanId, {
					id: k.jurusanId,
					kode: k.jurusanKode,
					nama: k.jurusanNama ?? null,
					jumlahKelas: 1,
					jumlahMurid: k.jumlahMurid
				});
			} else {
				prev.jumlahKelas += 1;
				prev.jumlahMurid += k.jumlahMurid;
			}
		}
		return [...map.values()].sort((a, b) => a.kode.localeCompare(b.kode, 'id'));
	});

	function presensiPersen(k: RingkasanKelas): number {
		if (!k.jumlahMurid || k.muridDenganPresensi == null) return 0;
		return Math.min(100, Math.round((k.muridDenganPresensi / k.jumlahMurid) * 100));
	}

	const filteredKelas = $derived.by(() => {
		const q = searchQuery.trim().toLowerCase();
		const list = daftarKelas.filter((k) => {
			if (statusFilter === 'perhatian' && !k.perluPerhatian) return false;
			if (statusFilter === 'tuntas' && k.persenNilai < 80) return false;
			if (statusFilter === 'tanpa_wali' && Boolean(k.waliKelas)) return false;
			if (selectedJurusanId != null && k.jurusanId !== selectedJurusanId) return false;
			if (!q) return true;
			return (
				k.nama.toLowerCase().includes(q) ||
				(k.waliKelas ?? '').toLowerCase().includes(q) ||
				(k.jurusanKode ?? '').toLowerCase().includes(q) ||
				(k.jurusanNama ?? '').toLowerCase().includes(q)
			);
		});

		if (sortBy === 'terendah') {
			return [...list].sort(
				(a, b) =>
					a.persenNilai - b.persenNilai ||
					a.nama.localeCompare(b.nama, 'id', { numeric: true, sensitivity: 'base' })
			);
		}
		if (sortBy === 'tertinggi') {
			return [...list].sort(
				(a, b) =>
					b.persenNilai - a.persenNilai ||
					a.nama.localeCompare(b.nama, 'id', { numeric: true, sensitivity: 'base' })
			);
		}
		if (sortBy === 'presensi_terendah') {
			return [...list].sort(
				(a, b) =>
					presensiPersen(a) - presensiPersen(b) ||
					a.nama.localeCompare(b.nama, 'id', { numeric: true, sensitivity: 'base' })
			);
		}
		return list;
	});

	$effect(() => {
		void filteredKelas;
		mobileLimit = MOBILE_PAGE_SIZE;
	});

	function resetFilters() {
		searchQuery = '';
		statusFilter = 'semua';
		selectedJurusanId = null;
		sortBy = 'nama';
	}

	function statusLabel(persen: number) {
		if (persen >= 80) {
			return {
				text: 'Tuntas',
				cls: 'bg-emerald-50 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200',
				bar: 'bg-emerald-600 dark:bg-emerald-500'
			};
		}
		if (persen >= 50) {
			return {
				text: 'Berjalan',
				cls: 'bg-blue-50 text-blue-800 dark:bg-blue-950/60 dark:text-blue-200',
				bar: 'bg-[#2563eb] dark:bg-blue-400'
			};
		}
		return {
			text: 'Perlu perhatian',
			cls: 'bg-amber-50 text-amber-900 dark:bg-amber-950/60 dark:text-amber-200',
			bar: 'bg-amber-500 dark:bg-amber-400'
		};
	}
</script>

<section
	id={sectionId}
	class="scroll-mt-20 rounded-2xl border border-slate-200/85 bg-white shadow-[0_2px_10px_-4px_rgba(15,23,42,0.06)] dark:border-zinc-800 dark:bg-zinc-900"
>
	<div
		class="flex items-center justify-between gap-2.5 border-b border-slate-200/80 px-4 py-3 sm:flex-wrap sm:items-start sm:gap-3 sm:px-5 sm:py-4 dark:border-zinc-800"
	>
		<div class="min-w-0">
			<h2 class="text-base font-bold tracking-tight text-slate-900 dark:text-zinc-100">
				<span class="sm:hidden">Pantau Rombel</span>
				<span class="hidden sm:inline">Pemantauan Rombel &amp; Nilai</span>
			</h2>
			<p class="mt-0.5 hidden text-xs text-slate-600 sm:block dark:text-zinc-400">
				Pantau kelengkapan nilai sumatif per kelas, filter jurusan, lalu klik kelas untuk membuka
				detailnya.
			</p>
		</div>
		<a
			href="/master-data/kelas"
			class="inline-flex min-h-11 shrink-0 items-center gap-1 rounded-xl px-1.5 text-xs font-semibold text-blue-800 transition-colors hover:bg-slate-50 sm:min-h-9 sm:gap-1.5 sm:border sm:border-slate-300 sm:bg-white sm:px-3.5 sm:text-slate-800 dark:text-blue-300 dark:hover:bg-zinc-700 dark:sm:border-zinc-700 dark:sm:bg-zinc-800 dark:sm:text-zinc-100"
		>
			<span class="sm:hidden">Kelola</span>
			<span class="hidden sm:inline">Kelola Kelas</span>
			<span aria-hidden="true"><Icon name="right" class="h-3.5 w-3.5" /></span>
		</a>
	</div>

	<div class="space-y-4 p-4 sm:p-5">
		{#if daftarKelas.length > 0}
			<!-- Search, status tabs, and sort -->
			<div class="flex flex-col gap-2.5">
				<div class="relative min-w-0">
					<span
						aria-hidden="true"
						class="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-slate-600 dark:text-zinc-400"
					>
						<Icon name="search" class="h-4 w-4" />
					</span>
					<input
						type="search"
						bind:value={searchQuery}
						aria-label="Cari kelas atau wali kelas"
						placeholder="Cari kelas atau wali"
						class="min-h-11 w-full rounded-xl border border-[#7e8b9b] bg-white pr-11 pl-9 text-base text-slate-900 placeholder:text-slate-600 focus:border-[#2563eb] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563eb] sm:min-h-9 sm:pr-9 sm:text-xs dark:border-zinc-500 dark:bg-zinc-950 dark:text-zinc-100 dark:placeholder:text-zinc-400 dark:focus:border-blue-400 dark:focus-visible:outline-blue-400"
					/>
					{#if searchQuery.trim()}
						<button
							type="button"
							onclick={() => (searchQuery = '')}
							aria-label="Hapus pencarian"
							class="absolute top-1/2 right-0 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-lg text-slate-600 hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#2563eb] sm:right-1.5 sm:h-8 sm:w-8 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100 dark:focus-visible:outline-blue-400"
						>
							<span aria-hidden="true"><Icon name="close-sm" class="h-3.5 w-3.5" /></span>
						</button>
					{/if}
				</div>

				<div class="flex flex-wrap items-center gap-2">
					<div
						class="grid w-full rounded-xl border border-slate-200 bg-slate-50 p-0.5 sm:inline-flex sm:w-auto sm:flex-wrap dark:border-zinc-800 dark:bg-zinc-950 {tanpaWaliCount > 0 ? 'grid-cols-4' : 'grid-cols-3'}"
						role="group"
						aria-label="Filter status kelengkapan kelas"
					>
						<button
							type="button"
							aria-pressed={statusFilter === 'semua'}
							onclick={() => (statusFilter = 'semua')}
							class="min-h-11 rounded-lg px-1 text-xs leading-tight font-semibold sm:px-3 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563eb] sm:min-h-8 dark:focus-visible:outline-blue-400 {statusFilter ===
							'semua'
								? 'bg-white text-slate-900 shadow-2xs dark:bg-zinc-800 dark:text-zinc-100'
								: 'text-slate-600 hover:text-slate-900 dark:text-zinc-400 dark:hover:text-zinc-100'}"
						>
							Semua ({daftarKelas.length})
						</button>
						<button
							type="button"
							aria-pressed={statusFilter === 'perhatian'}
							onclick={() => (statusFilter = 'perhatian')}
							class="min-h-11 rounded-lg px-1 text-xs leading-tight font-semibold sm:px-3 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563eb] sm:min-h-8 dark:focus-visible:outline-blue-400 {statusFilter ===
							'perhatian'
								? 'bg-white text-amber-900 shadow-2xs dark:bg-zinc-800 dark:text-amber-200'
								: 'text-slate-600 hover:text-slate-900 dark:text-zinc-400 dark:hover:text-zinc-100'}"
						>
							&lt; 50% ({perluPerhatianCount})
						</button>
						<button
							type="button"
							aria-pressed={statusFilter === 'tuntas'}
							onclick={() => (statusFilter = 'tuntas')}
							class="min-h-11 rounded-lg px-1 text-xs leading-tight font-semibold sm:px-3 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563eb] sm:min-h-8 dark:focus-visible:outline-blue-400 {statusFilter ===
							'tuntas'
								? 'bg-white text-emerald-800 shadow-2xs dark:bg-zinc-800 dark:text-emerald-200'
								: 'text-slate-600 hover:text-slate-900 dark:text-zinc-400 dark:hover:text-zinc-100'}"
						>
							Tuntas ({tuntasCount})
						</button>
						{#if tanpaWaliCount > 0}
							<button
								type="button"
								aria-pressed={statusFilter === 'tanpa_wali'}
								onclick={() => (statusFilter = 'tanpa_wali')}
								class="min-h-11 rounded-lg px-1 text-xs leading-tight font-semibold sm:px-3 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563eb] sm:min-h-8 dark:focus-visible:outline-blue-400 {statusFilter ===
								'tanpa_wali'
									? 'bg-white text-rose-800 shadow-2xs dark:bg-zinc-800 dark:text-rose-200'
									: 'text-slate-600 hover:text-slate-900 dark:text-zinc-400 dark:hover:text-zinc-100'}"
							>
								Tanpa Wali ({tanpaWaliCount})
							</button>
						{/if}
					</div>

					{#if ringkasanJurusan.length > 0}
						<div class="relative flex min-w-0 flex-1 items-center sm:flex-none">
							<select
								aria-label="Filter jurusan"
								value={selectedJurusanId == null ? '' : String(selectedJurusanId)}
								onchange={(e) => {
									const val = (e.currentTarget as HTMLSelectElement).value;
									selectedJurusanId = val ? Number(val) : null;
								}}
								class="min-h-11 w-full cursor-pointer appearance-none truncate rounded-xl border border-[#7e8b9b] bg-white pr-7 pl-2 text-base font-medium text-slate-800 focus:border-[#2563eb] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563eb] sm:min-h-9 sm:w-auto sm:pr-8 sm:pl-3 sm:text-xs dark:border-zinc-500 dark:bg-zinc-950 dark:text-zinc-100 dark:focus:border-blue-400 dark:focus-visible:outline-blue-400"
							>
								<option value="">Semua Jurusan</option>
								{#each ringkasanJurusan as jur (jur.id)}
									<option value={String(jur.id)}>
										{jur.kode}{jur.nama ? ` (${jur.nama})` : ''} ({jur.jumlahKelas} kls)
									</option>
								{/each}
							</select>
							<span
								aria-hidden="true"
								class="pointer-events-none absolute right-2.5 flex items-center text-slate-600 dark:text-zinc-400"
							>
								<Icon name="down" class="h-3.5 w-3.5" />
							</span>
						</div>
					{/if}

					<div class="relative flex min-w-0 flex-1 items-center sm:flex-none">
						<select
							bind:value={sortBy}
							aria-label="Urutkan daftar kelas"
							class="min-h-11 w-full cursor-pointer appearance-none truncate rounded-xl border border-[#7e8b9b] bg-white pr-7 pl-2 text-base font-medium text-slate-800 focus:border-[#2563eb] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563eb] sm:min-h-9 sm:w-auto sm:pr-8 sm:pl-3 sm:text-xs dark:border-zinc-500 dark:bg-zinc-950 dark:text-zinc-100 dark:focus:border-blue-400 dark:focus-visible:outline-blue-400"
						>
							<option value="nama">Nama kelas</option>
							<option value="terendah">Nilai terendah</option>
							<option value="tertinggi">Nilai tertinggi</option>
							<option value="presensi_terendah">Presensi terendah</option>
						</select>
						<span
							aria-hidden="true"
							class="pointer-events-none absolute right-2.5 flex items-center text-slate-600 dark:text-zinc-400"
						>
							<Icon name="down" class="h-3.5 w-3.5" />
						</span>
					</div>
				</div>
			</div>

			{#if perluPerhatianCount > 0 && statusFilter === 'semua' && !searchQuery && selectedJurusanId === null}
				<div
					class="hidden flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900 sm:flex dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200"
					role="status"
				>
					<div class="flex items-center gap-2">
						<span aria-hidden="true" class="shrink-0 text-amber-700 dark:text-amber-300">
							<Icon name="warning" class="h-4 w-4" />
						</span>
						<span>
							<strong class="font-semibold">
								{perluPerhatianCount} dari {daftarKelas.length} kelas
							</strong>
							masih memiliki kelengkapan nilai sumatif di bawah 50%.
						</span>
					</div>
					<button
						type="button"
						onclick={() => {
							statusFilter = 'perhatian';
							sortBy = 'terendah';
						}}
						class="min-h-9 rounded-lg bg-amber-900 px-3 text-xs font-semibold text-white transition-colors hover:bg-amber-950 sm:min-h-7 dark:bg-amber-800 dark:hover:bg-amber-700"
					>
						Fokuskan
					</button>
				</div>
			{/if}
		{/if}

		{#if daftarKelas.length === 0}
			<div
				class="rounded-xl border border-dashed border-slate-300 p-8 text-center dark:border-zinc-700"
			>
				<p class="text-sm font-semibold text-slate-900 dark:text-zinc-100">
					Belum ada kelas pada semester aktif
				</p>
				<p class="mt-1 text-xs text-slate-600 dark:text-zinc-400">
					Tambahkan rombel di menu Kelola Kelas atau unggah berkas Excel lewat Pusat Impor.
				</p>
				<div class="mt-4 flex flex-wrap justify-center gap-2">
					<a
						href="/master-data/kelas"
						class="inline-flex min-h-11 items-center rounded-xl bg-[#2563eb] px-4 text-xs font-semibold text-white transition-colors hover:bg-[#1d4ed8] sm:min-h-9"
					>
						Tambah Kelas
					</a>
					<a
						href="/impor"
						class="inline-flex min-h-11 items-center rounded-xl border border-slate-300 bg-white px-4 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-50 sm:min-h-9 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
					>
						Buka Pusat Impor
					</a>
				</div>
			</div>
		{:else if filteredKelas.length === 0}
			<div
				class="rounded-xl border border-dashed border-slate-300 p-6 text-center dark:border-zinc-700"
			>
				<p class="text-sm font-semibold text-slate-900 dark:text-zinc-100">
					Tidak ada kelas yang cocok dengan filter
				</p>
				<button
					type="button"
					onclick={resetFilters}
					class="mt-3 inline-flex min-h-11 items-center rounded-xl border border-slate-300 bg-white px-3.5 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-50 sm:min-h-8 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
				>
					Reset Filter
				</button>
			</div>
		{:else}
			<!-- Desktop table -->
			<div class="hidden max-h-[420px] overflow-auto md:block">
				<table class="w-full border-collapse text-left text-xs">
					<thead
						class="sticky top-0 z-10 border-b border-slate-200 bg-white dark:border-zinc-800 dark:bg-zinc-900"
					>
						<tr class="text-xs font-semibold text-slate-600 dark:text-zinc-400">
							<th class="py-2.5 pr-3 pl-2">Kelas</th>
							<th class="px-3 py-2.5">Wali Kelas</th>
							<th class="px-3 py-2.5 text-right">Murid</th>
							<th class="px-3 py-2.5 text-right">Mapel</th>
							<th class="px-3 py-2.5 text-right">Presensi</th>
							<th class="min-w-44 py-2.5 pr-2 pl-3">Kelengkapan Nilai</th>
						</tr>
					</thead>
					<tbody class="divide-y divide-slate-100 dark:divide-zinc-800/80">
						{#each filteredKelas as kelas (kelas.id)}
							{@const st = statusLabel(kelas.persenNilai)}
							{@const pPresensi = presensiPersen(kelas)}
							<tr class="group transition-colors hover:bg-slate-50 dark:hover:bg-zinc-800/45">
								<td class="py-3 pr-3 pl-2">
									<a
										href={`/master-data/kelas/${kelas.id}`}
										class="block font-semibold text-slate-900 group-hover:text-[#2563eb] dark:text-zinc-100 dark:group-hover:text-blue-400"
									>
										{kelas.nama}
									</a>
									{#if kelas.fase || kelas.jurusanKode}
										<div class="mt-0.5 text-[11px] text-slate-600 dark:text-zinc-400">
											{[kelas.fase, kelas.jurusanKode].filter(Boolean).join(' · ')}
										</div>
									{/if}
								</td>
								<td class="px-3 py-3 text-slate-700 dark:text-zinc-300">
									{#if kelas.waliKelas}
										<span>{kelas.waliKelas}</span>
									{:else}
										<a
											href="/wali-kelas"
											class="inline-flex items-center rounded-md bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-900 hover:underline dark:bg-amber-950/60 dark:text-amber-200"
										>
											Belum diatur
										</a>
									{/if}
								</td>
								<td
									class="px-3 py-3 text-right font-semibold text-slate-800 tabular-nums dark:text-zinc-200"
								>
									{kelas.jumlahMurid}
								</td>
								<td
									class="px-3 py-3 text-right font-semibold text-slate-800 tabular-nums dark:text-zinc-200"
								>
									{kelas.jumlahMapel}
								</td>
								<td class="px-3 py-3 text-right tabular-nums">
									<div class="font-semibold text-slate-800 dark:text-zinc-200">
										{pPresensi}%
									</div>
									{#if kelas.muridDenganPresensi != null}
										<div class="text-[11px] text-slate-600 dark:text-zinc-400">
											{kelas.muridDenganPresensi}/{kelas.jumlahMurid}
										</div>
									{/if}
								</td>
								<td class="py-3 pr-2 pl-3">
									<div class="flex items-center gap-2.5">
										<div
											class="h-2 flex-1 overflow-hidden rounded-full bg-slate-100 dark:bg-zinc-800"
											role="progressbar"
											aria-label={`Kelengkapan nilai ${kelas.nama}`}
											aria-valuenow={kelas.persenNilai}
											aria-valuemin={0}
											aria-valuemax={100}
										>
											<div
												class="h-full rounded-full transition-all {st.bar} {kelas.persenNilai > 0
													? 'min-w-1.5'
													: ''}"
												style="width: {kelas.persenNilai}%"
											></div>
										</div>
										<span
											class="w-9 text-right font-bold text-slate-800 tabular-nums dark:text-zinc-200"
										>
											{kelas.persenNilai}%
										</span>
									</div>
									{#if kelas.rataNilai != null}
										<div
											class="mt-0.5 text-right text-[11px] text-slate-600 tabular-nums dark:text-zinc-400"
										>
											Rata-rata {kelas.rataNilai}
										</div>
									{/if}
								</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>

			<div class="md:hidden">
				<p aria-live="polite" class="pb-2 text-xs text-slate-600 dark:text-zinc-400">
					{Math.min(mobileLimit, filteredKelas.length)} dari {filteredKelas.length} kelas
				</p>
				<ul class="divide-y divide-slate-200 border-y border-slate-200 dark:divide-zinc-800 dark:border-zinc-800">
					{#each filteredKelas.slice(0, mobileLimit) as kelas (kelas.id)}
						{@const st = statusLabel(kelas.persenNilai)}
						{@const pPresensi = presensiPersen(kelas)}
						<li>
							<a
								href={`/master-data/kelas/${kelas.id}`}
								class="block min-h-11 px-1 py-3 transition-colors hover:bg-blue-50/55 active:bg-blue-50 focus-visible:outline-offset-[-2px] dark:hover:bg-blue-950/45 dark:active:bg-blue-950/45"
							>
								<div class="flex items-start justify-between gap-2">
									<div class="min-w-0">
										<p class="text-sm leading-snug font-bold text-slate-900 dark:text-zinc-100">{kelas.nama}</p>
										<p class="mt-0.5 text-xs leading-snug text-slate-600 dark:text-zinc-400">
											{kelas.waliKelas ?? 'Wali kelas belum diatur'}
										</p>
									</div>
									<span class="shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold {st.cls}">
										Nilai {kelas.persenNilai}%
									</span>
								</div>
								<div
									class="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 tabular-nums dark:text-zinc-400"
								>
									<span>
										{kelas.jumlahMurid} murid &bull; {kelas.jumlahMapel} mapel &bull; Presensi {pPresensi}%
									</span>
									<span aria-hidden="true" class="text-slate-500 dark:text-zinc-400"><Icon name="right" class="h-4 w-4" /></span>
								</div>
							</a>
						</li>
					{/each}
				</ul>
				{#if filteredKelas.length > mobileLimit}
					<button
						type="button"
						onclick={() => (mobileLimit += MOBILE_PAGE_SIZE)}
						class="mt-3 min-h-11 w-full rounded-xl border border-slate-300 text-sm font-semibold text-blue-800 hover:bg-blue-50 dark:border-zinc-700 dark:text-blue-300 dark:hover:bg-blue-950/40"
					>
						Tampilkan {Math.min(MOBILE_PAGE_SIZE, filteredKelas.length - mobileLimit)} kelas lagi
					</button>
				{/if}
			</div>
		{/if}

		{#if ringkasan.persenNilai === 0 && ringkasan.totalMurid > 0}
			<p class="text-xs text-slate-600 dark:text-zinc-400">
				Belum ada nilai sumatif terisi pada semester aktif. Mulai pengisian di menu
				<a
					href="/asesmen-sumatif"
					class="font-semibold text-[#2563eb] hover:underline dark:text-blue-400"
				>
					Penilaian Mapel
				</a>.
			</p>
		{/if}
	</div>
</section>
