<script lang="ts">
	import { formatNamaPeserta } from '$lib/nama-peserta';
	import { invalidate } from '$app/navigation';
	import { page } from '$app/state';
	import FormEnhance from '$lib/components/form-enhance.svelte';
	import Icon from '$lib/components/icon.svelte';
	import AnggotaModal from '$lib/components/prakerin/AnggotaModal.svelte';
	import KelompokFormModal from '$lib/components/prakerin/KelompokFormModal.svelte';
	import PerusahaanFormModal from '$lib/components/prakerin/PerusahaanFormModal.svelte';
	import TujuanFormModal from '$lib/components/prakerin/TujuanFormModal.svelte';
	import GenerateTujuanPklModal from '$lib/components/prakerin/GenerateTujuanPklModal.svelte';
	import { extractActionError, formatPeriodePkl } from '$lib/components/prakerin/helpers';
	import type {
		KelasLite,
		Kelompok,
		MuridLite,
		PegawaiLite,
		Perusahaan,
		Tujuan
	} from '$lib/components/prakerin/types';

	interface PageData {
		authorized: boolean;
		kelasId: number | null;
		semuaKelasMode: boolean;
		perusahaan: Perusahaan[];
		kelompok: Kelompok[];
		tujuan: Tujuan[];
		muridList: MuridLite[];
		pegawaiList: PegawaiLite[];
		daftarKelas: KelasLite[];
	}

	let { data }: { data: PageData } = $props();

	const canManage = $derived(data.authorized);

	type TabId = 'kelompok' | 'perusahaan' | 'tujuan';
	let activeTab = $state<TabId>('kelompok');
	let tujuanInputEl = $state<HTMLTextAreaElement | null>(null);

	$effect(() => {
		const q = page.url.searchParams.get('tab');
		if (q === 'kelompok' || q === 'perusahaan' || q === 'tujuan') {
			activeTab = q;
		}
	});

	const tabs: Array<{ id: TabId; label: string }> = [
		{ id: 'kelompok', label: 'Kelompok & Penilaian' },
		{ id: 'perusahaan', label: 'Perusahaan Mitra' },
		{ id: 'tujuan', label: 'Tujuan Pembelajaran' }
	];

	function handleTabKeydown(event: KeyboardEvent, index: number) {
		let nextIndex = -1;
		if (event.key === 'ArrowRight') nextIndex = (index + 1) % tabs.length;
		else if (event.key === 'ArrowLeft') nextIndex = (index - 1 + tabs.length) % tabs.length;
		else if (event.key === 'Home') nextIndex = 0;
		else if (event.key === 'End') nextIndex = tabs.length - 1;
		if (nextIndex < 0) return;
		event.preventDefault();
		const targetTab = tabs[nextIndex].id;
		activeTab = targetTab;
		document.getElementById(`pkl-tab-${targetTab}`)?.focus();
	}

	/* ===== filters & search ===== */
	let searchKelompok = $state('');
	let filterKelasId = $state('semua');
	let filterStatus = $state<'semua' | 'kosong' | 'perlu_dinilai' | 'lengkap'>('semua');
	let searchPerusahaan = $state('');
	let deskripsiBaru = $state('');
	let tujuanAddError = $state<string | null>(null);
	let tujuanSubmitting = $state(false);
	let expandedAnggotaIds = $state<Record<number, boolean>>({});

	/* ===== modal state ===== */
	let kelompokModalOpen = $state(false);
	let editingKelompok = $state<Kelompok | null>(null);
	let anggotaModalKelompok = $state<Kelompok | null>(null);
	let perusahaanModalOpen = $state(false);
	let editingPerusahaan = $state<Perusahaan | null>(null);
	let editingTujuan = $state<Tujuan | null>(null);
	let aiTujuanModalOpen = $state(false);

	let confirmDelete = $state<{
		title: string;
		message: string;
		action: string;
		id: number;
	} | null>(null);
	let confirmSubmitting = $state(false);
	let confirmError = $state<string | null>(null);

	const confirmDeleteAction = $derived(confirmDelete?.action ?? '?');
	const confirmDeleteId = $derived(confirmDelete?.id ?? 0);

	/* ===== derived summaries ===== */
	const kelasAktifLabel = $derived.by(() => {
		if (data.semuaKelasMode) {
			return `Semua Kelas (${data.daftarKelas.length} kelas aktif)`;
		}
		const found = data.daftarKelas.find((k) => k.id === data.kelasId);
		return found
			? found.fase
				? `${found.nama} (${found.fase})`
				: found.nama
			: 'Belum ada kelas aktif';
	});

	const totalAnggota = $derived(data.kelompok.reduce((sum, item) => sum + item.anggota.length, 0));
	const totalAnggotaDinilai = $derived(
		data.kelompok.reduce((sum, item) => sum + (item.anggotaDinilaiCount ?? 0), 0)
	);
	const kelompokKosongCount = $derived(
		data.kelompok.filter((item) => item.anggota.length === 0).length
	);

	function resolveKelompokStatus(item: Kelompok): {
		key: 'kosong' | 'perlu_dinilai' | 'lengkap';
		label: string;
		toneClass: string;
		filled: number;
		total: number;
	} {
		const memberCount = item.anggota.length;
		const tujuanCount = data.tujuan.length;
		if (memberCount === 0) {
			return {
				key: 'kosong',
				label: 'Belum ada anggota',
				toneClass:
					'border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/50 dark:text-amber-200',
				filled: 0,
				total: 0
			};
		}
		if (tujuanCount === 0) {
			return {
				key: 'perlu_dinilai',
				label: `${memberCount} anggota siap dinilai`,
				toneClass:
					'border-slate-200 bg-slate-100 text-slate-700 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200',
				filled: 0,
				total: 0
			};
		}
		const total = memberCount * tujuanCount;
		const filled = Math.min(item.selTerisiCount ?? 0, total);
		if (filled >= total) {
			return {
				key: 'lengkap',
				label: 'Nilai lengkap',
				toneClass:
					'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/50 dark:text-emerald-300',
				filled,
				total
			};
		}
		return {
			key: 'perlu_dinilai',
			label: `${item.anggotaDinilaiCount ?? 0}/${memberCount} murid dinilai`,
			toneClass:
				'border-blue-200 bg-blue-50 text-blue-800 dark:border-blue-900/60 dark:bg-blue-950/50 dark:text-blue-300',
			filled,
			total
		};
	}

	const filteredKelompok = $derived.by(() => {
		const q = searchKelompok.trim().toLowerCase();
		return data.kelompok.filter((item) => {
			if (filterKelasId !== 'semua' && String(item.kelasId) !== filterKelasId) return false;
			if (filterStatus !== 'semua' && resolveKelompokStatus(item).key !== filterStatus)
				return false;
			if (!q) return true;
			const haystack = [
				item.nama ?? '',
				item.perusahaan?.nama ?? '',
				item.pembimbing?.nama ?? '',
				item.kelas?.nama ?? '',
				item.lokasi ?? '',
				...item.anggota.map((a) => `${a.murid?.nama ?? ''} ${a.murid?.nisn ?? ''}`)
			]
				.join(' ')
				.toLowerCase();
			return haystack.includes(q);
		});
	});

	const adaFilterKelompokAktif = $derived(
		searchKelompok.trim() !== '' || filterKelasId !== 'semua' || filterStatus !== 'semua'
	);

	const usageCountByPerusahaan = $derived.by(() => {
		const counts = new Map<number, number>();
		for (const item of data.kelompok) {
			if (!item.perusahaanId) continue;
			counts.set(item.perusahaanId, (counts.get(item.perusahaanId) ?? 0) + 1);
		}
		return counts;
	});

	const filteredPerusahaan = $derived.by(() => {
		const q = searchPerusahaan.trim().toLowerCase();
		if (!q) return data.perusahaan;
		return data.perusahaan.filter((p) =>
			[p.nama, p.bidangUsaha ?? '', p.alamat ?? '', p.pembimbing ?? '', p.telepon ?? '']
				.join(' ')
				.toLowerCase()
				.includes(q)
		);
	});

	const needsSetupChecklist = $derived(
		canManage &&
			(data.daftarKelas.length === 0 || data.perusahaan.length === 0 || data.tujuan.length === 0)
	);

	function tabCount(id: TabId): number {
		if (id === 'kelompok') return data.kelompok.length;
		if (id === 'perusahaan') return data.perusahaan.length;
		return data.tujuan.length;
	}

	function bukaTambahKelompok() {
		editingKelompok = null;
		kelompokModalOpen = true;
	}

	function bukaUbahKelompok(item: Kelompok) {
		editingKelompok = item;
		kelompokModalOpen = true;
	}

	function bukaTambahPerusahaan() {
		editingPerusahaan = null;
		perusahaanModalOpen = true;
	}

	function bukaUbahPerusahaan(item: Perusahaan) {
		editingPerusahaan = item;
		perusahaanModalOpen = true;
	}

	function bukaConfirm(title: string, message: string, action: string, id: number) {
		confirmError = null;
		confirmDelete = { title, message, action, id };
	}

	function tutupConfirm() {
		confirmError = null;
		confirmDelete = null;
	}

	function segarkanData() {
		invalidate('app:prakerin');
	}

	function togolAnggotaExpand(id: number) {
		expandedAnggotaIds = {
			...expandedAnggotaIds,
			[id]: !expandedAnggotaIds[id]
		};
	}

	function resetFilterKelompok() {
		searchKelompok = '';
		filterKelasId = 'semua';
		filterStatus = 'semua';
	}
</script>

<div class="space-y-4">
	{#if !data.authorized}
		<div
			role="alert"
			class="flex items-center gap-2.5 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/40 dark:text-amber-200"
		>
			<span aria-hidden="true"
				><Icon name="lock" class="h-4 w-4 shrink-0 text-amber-700 dark:text-amber-400" /></span
			>
			<span>Anda tidak memiliki izin untuk mengelola PKL (Prakerin).</span>
		</div>
	{/if}

	<!-- ==================== Header Ruang Kerja + Ringkasan ==================== -->
	<section
		class="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-[0_2px_10px_-4px_rgba(15,23,42,0.06)] sm:p-5 dark:border-zinc-800 dark:bg-zinc-900"
	>
		<div class="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
			<div class="min-w-0">
				<div class="flex flex-wrap items-center gap-2">
					<h1 class="text-xl font-bold tracking-tight text-slate-900 dark:text-zinc-100">
						PKL (Prakerin)
					</h1>
					<span
						class="inline-flex items-center rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 text-[11px] font-medium text-slate-700 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200"
					>
						{kelasAktifLabel}
					</span>
				</div>
				<p class="mt-1 text-xs text-slate-600 dark:text-zinc-400">
					Atur penempatan kelompok, perusahaan mitra, dan tujuan penilaian praktik kerja lapangan.
				</p>
			</div>

			<div class="flex flex-wrap items-center gap-2">
				<a
					href="/cetak?doc=rapor-pkl"
					class="inline-flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-xl border border-[#7e8b9b] bg-white px-3.5 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 sm:min-h-9 sm:flex-initial dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800"
				>
					<span aria-hidden="true"><Icon name="print" class="h-3.5 w-3.5" /></span>
					<span>Cetak Rapor PKL</span>
				</a>
				<button
					type="button"
					class="inline-flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-xl bg-blue-600 px-3.5 text-xs font-semibold text-white transition-colors hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:cursor-not-allowed disabled:opacity-50 sm:min-h-9 sm:flex-initial"
					disabled={!canManage || data.daftarKelas.length === 0}
					aria-disabled={!canManage || data.daftarKelas.length === 0}
					onclick={bukaTambahKelompok}
					title={!canManage
						? 'Anda tidak memiliki izin'
						: data.daftarKelas.length === 0
							? 'Buat kelas pada semester aktif terlebih dahulu'
							: 'Buat kelompok PKL baru'}
				>
					<span aria-hidden="true"><Icon name="plus" class="h-3.5 w-3.5" /></span>
					<span>Tambah Kelompok</span>
				</button>
			</div>
		</div>

		<!-- Strip ringkas 4 kolom -->
		<dl
			class="mt-4 grid grid-cols-2 divide-y divide-slate-200/80 overflow-hidden rounded-xl border border-slate-200/80 bg-slate-50/70 sm:grid-cols-4 sm:divide-x sm:divide-y-0 dark:divide-zinc-800 dark:border-zinc-800 dark:bg-zinc-950/60"
		>
			<div class="p-3">
				<dt class="text-[11px] font-medium text-slate-600 dark:text-zinc-400">Kelompok PKL</dt>
				<dd class="mt-0.5 flex items-baseline gap-2">
					<span class="text-lg font-bold text-slate-900 tabular-nums dark:text-zinc-100">
						{data.kelompok.length}
					</span>
					<span class="text-[11px] text-slate-600 dark:text-zinc-400">
						{#if data.kelompok.length === 0}
							Belum dibuat
						{:else if kelompokKosongCount > 0}
							{kelompokKosongCount} tanpa anggota
						{:else}
							Semua terisi anggota
						{/if}
					</span>
				</dd>
			</div>
			<div class="p-3">
				<dt class="text-[11px] font-medium text-slate-600 dark:text-zinc-400">Peserta Terdaftar</dt>
				<dd class="mt-0.5 flex items-baseline gap-2">
					<span class="text-lg font-bold text-slate-900 tabular-nums dark:text-zinc-100">
						{totalAnggota}
					</span>
					<span class="text-[11px] text-slate-600 dark:text-zinc-400">
						{#if totalAnggota === 0}
							Belum ada peserta
						{:else if data.tujuan.length > 0}
							{totalAnggotaDinilai} mulai dinilai
						{:else}
							Menunggu tujuan nilai
						{/if}
					</span>
				</dd>
			</div>
			<div class="p-3">
				<dt class="text-[11px] font-medium text-slate-600 dark:text-zinc-400">Perusahaan Mitra</dt>
				<dd class="mt-0.5 flex items-baseline gap-2">
					<span class="text-lg font-bold text-slate-900 tabular-nums dark:text-zinc-100">
						{data.perusahaan.length}
					</span>
					<span class="text-[11px] text-slate-600 dark:text-zinc-400">
						{data.perusahaan.length === 0 ? 'Perlu dilengkapi' : 'Mitra industri'}
					</span>
				</dd>
			</div>
			<div class="p-3">
				<dt class="text-[11px] font-medium text-slate-600 dark:text-zinc-400">Tujuan Penilaian</dt>
				<dd class="mt-0.5 flex items-baseline gap-2">
					<span class="text-lg font-bold text-slate-900 tabular-nums dark:text-zinc-100">
						{data.tujuan.length}
					</span>
					<span class="text-[11px] text-slate-600 dark:text-zinc-400">
						{data.tujuan.length === 0 ? 'Belum ditetapkan' : 'Capaian kompetensi'}
					</span>
				</dd>
			</div>
		</dl>

		{#if needsSetupChecklist}
			<div
				class="mt-3 flex flex-col gap-2 rounded-xl border border-amber-200 bg-amber-50/80 px-3.5 py-2.5 text-xs text-amber-950 sm:flex-row sm:items-center sm:justify-between dark:border-amber-900/50 dark:bg-amber-950/35 dark:text-amber-100"
			>
				<div class="flex items-start gap-2">
					<span aria-hidden="true" class="mt-0.5 shrink-0 text-amber-700 dark:text-amber-400">
						<Icon name="warning" class="h-4 w-4" />
					</span>
					<div>
						<p class="font-semibold">Prasyarat input nilai PKL belum lengkap:</p>
						<p class="mt-0.5 text-[11px] text-amber-900/90 dark:text-amber-200/90">
							{#if data.daftarKelas.length === 0}
								Belum ada rombongan kelas aktif pada semester ini.
							{:else if data.perusahaan.length === 0 && data.tujuan.length === 0}
								Tambahkan perusahaan mitra dan tujuan pembelajaran agar penempatan serta rapor PKL
								siap digunakan.
							{:else if data.perusahaan.length === 0}
								Tambahkan perusahaan mitra agar kelompok PKL bisa ditautkan ke DUDI.
							{:else}
								Tambahkan minimal satu tujuan pembelajaran untuk membuka lembar input nilai.
							{/if}
						</p>
					</div>
				</div>
				<div class="flex flex-wrap gap-2">
					{#if data.perusahaan.length === 0}
						<button
							type="button"
							class="inline-flex min-h-9 items-center gap-1 rounded-lg border border-amber-300 bg-white px-2.5 text-[11px] font-semibold text-amber-950 transition-colors hover:bg-amber-100 focus-visible:outline-2 focus-visible:outline-blue-600 dark:border-amber-800 dark:bg-zinc-900 dark:text-amber-100 dark:hover:bg-amber-950"
							onclick={() => {
								activeTab = 'perusahaan';
								bukaTambahPerusahaan();
							}}
						>
							<span aria-hidden="true"><Icon name="plus" class="h-3 w-3" /></span>
							<span>Tambah Perusahaan</span>
						</button>
					{/if}
					{#if data.tujuan.length === 0}
						<button
							type="button"
							class="inline-flex min-h-9 items-center gap-1 rounded-lg border border-amber-300 bg-white px-2.5 text-[11px] font-semibold text-amber-950 transition-colors hover:bg-amber-100 focus-visible:outline-2 focus-visible:outline-blue-600 dark:border-amber-800 dark:bg-zinc-900 dark:text-amber-100 dark:hover:bg-amber-950"
							onclick={() => {
								activeTab = 'tujuan';
								requestAnimationFrame(() => tujuanInputEl?.focus());
							}}
						>
							<span aria-hidden="true"><Icon name="plus" class="h-3 w-3" /></span>
							<span>Atur Tujuan PKL</span>
						</button>
					{/if}
				</div>
			</div>
		{/if}
	</section>

	<!-- ==================== Navigasi Tab ==================== -->
	<div
		role="tablist"
		aria-label="Bagian pengelolaan PKL"
		class="flex flex-wrap gap-1.5 rounded-2xl border border-slate-200/80 bg-white p-1.5 shadow-[0_2px_10px_-4px_rgba(15,23,42,0.05)] dark:border-zinc-800 dark:bg-zinc-900"
	>
		{#each tabs as tab, idx (tab.id)}
			{@const selected = activeTab === tab.id}
			<button
				id="pkl-tab-{tab.id}"
				type="button"
				role="tab"
				aria-selected={selected}
				aria-controls="pkl-panel-{tab.id}"
				tabindex={selected ? 0 : -1}
				onclick={() => (activeTab = tab.id)}
				onkeydown={(event) => handleTabKeydown(event, idx)}
				class={`inline-flex min-h-11 shrink-0 items-center gap-2 rounded-xl px-3.5 text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 sm:min-h-9 ${
					selected
						? 'bg-blue-600 text-white shadow-xs'
						: 'text-slate-700 hover:bg-slate-100 hover:text-slate-900 dark:text-zinc-300 dark:hover:bg-zinc-800 dark:hover:text-zinc-100'
				}`}
			>
				<span>{tab.label}</span>
				<span
					class={`rounded-full px-2 py-0.5 text-[11px] tabular-nums ${
						selected
							? 'bg-white/20 text-white'
							: 'bg-slate-200/80 text-slate-700 dark:bg-zinc-800 dark:text-zinc-300'
					}`}
				>
					{tabCount(tab.id)}
				</span>
			</button>
		{/each}
	</div>

	<!-- ==================== Tab 1: Kelompok & Penilaian ==================== -->
	{#if activeTab === 'kelompok'}
		<div
			id="pkl-panel-kelompok"
			role="tabpanel"
			aria-labelledby="pkl-tab-kelompok"
			class="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-[0_2px_10px_-4px_rgba(15,23,42,0.06)] sm:p-5 dark:border-zinc-800 dark:bg-zinc-900"
		>
			<!-- Bar Filter -->
			<div
				class="flex flex-col gap-2.5 border-b border-slate-200/70 pb-4 md:flex-row md:items-center md:justify-between dark:border-zinc-800"
			>
				<div class="flex flex-1 flex-col gap-2 sm:flex-row sm:items-center">
					<div class="relative flex-1 sm:max-w-xs">
						<label for="pkl-search-kelompok" class="sr-only"
							>Cari kelompok, perusahaan, atau murid</label
						>
						<span
							aria-hidden="true"
							class="pointer-events-none absolute inset-y-0 left-3 flex items-center text-slate-500 dark:text-zinc-400"
						>
							<Icon name="search" class="h-3.5 w-3.5" />
						</span>
						<input
							id="pkl-search-kelompok"
							type="search"
							class="h-11 w-full rounded-xl border border-[#7e8b9b] bg-white pr-3 pl-8 text-xs text-slate-900 placeholder:text-slate-500 focus-visible:border-blue-600 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 sm:h-9 dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100 dark:placeholder:text-zinc-400"
							placeholder="Cari kelompok, DUDI, atau murid..."
							bind:value={searchKelompok}
						/>
					</div>

					{#if data.semuaKelasMode && data.daftarKelas.length > 1}
						<div class="relative sm:w-44">
							<label for="pkl-filter-kelas" class="sr-only">Filter kelas</label>
							<select
								id="pkl-filter-kelas"
								class="h-11 w-full appearance-none truncate rounded-xl border border-[#7e8b9b] bg-white pr-8 pl-3 text-xs font-medium text-slate-800 focus-visible:border-blue-600 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 sm:h-9 dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100"
								bind:value={filterKelasId}
							>
								<option value="semua">Semua kelas</option>
								{#each data.daftarKelas as kelas (kelas.id)}
									<option value={String(kelas.id)}>{kelas.nama}</option>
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

					<div class="relative sm:w-44">
						<label for="pkl-filter-status" class="sr-only">Filter status kelompok</label>
						<select
							id="pkl-filter-status"
							class="h-11 w-full appearance-none truncate rounded-xl border border-[#7e8b9b] bg-white pr-8 pl-3 text-xs font-medium text-slate-800 focus-visible:border-blue-600 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 sm:h-9 dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100"
							bind:value={filterStatus}
						>
							<option value="semua">Semua status</option>
							<option value="kosong">Belum ada anggota</option>
							<option value="perlu_dinilai">Perlu dinilai</option>
							<option value="lengkap">Nilai lengkap</option>
						</select>
						<span
							aria-hidden="true"
							class="pointer-events-none absolute inset-y-0 right-2.5 flex items-center text-slate-500 dark:text-zinc-400"
						>
							<Icon name="down" class="h-3.5 w-3.5" />
						</span>
					</div>
				</div>

				<div
					class="flex items-center justify-between gap-2 text-xs text-slate-600 dark:text-zinc-400"
				>
					<span>
						Menampilkan <strong class="font-semibold text-slate-900 tabular-nums dark:text-zinc-100"
							>{filteredKelompok.length}</strong
						>
						dari {data.kelompok.length} kelompok
					</span>
					{#if adaFilterKelompokAktif}
						<button
							type="button"
							class="font-semibold text-blue-700 hover:underline focus-visible:rounded focus-visible:outline-2 focus-visible:outline-blue-600 dark:text-blue-400"
							onclick={resetFilterKelompok}
						>
							Reset
						</button>
					{/if}
				</div>
			</div>

			{#if data.kelompok.length === 0}
				<div
					class="mt-4 flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-300 bg-slate-50/70 px-6 py-10 text-center dark:border-zinc-700 dark:bg-zinc-950/50"
				>
					<span
						aria-hidden="true"
						class="flex h-11 w-11 items-center justify-center rounded-2xl bg-blue-50 text-blue-600 dark:bg-blue-950/60 dark:text-blue-400"
					>
						<Icon name="briefcase" class="h-5 w-5" />
					</span>
					<h2 class="mt-3 text-sm font-bold text-slate-900 dark:text-zinc-100">
						Belum ada kelompok PKL untuk {kelasAktifLabel}
					</h2>
					<p class="mt-1 max-w-md text-xs text-slate-600 dark:text-zinc-400">
						Mulai dengan membuat kelompok penempatan sesuai perusahaan mitra, lalu pilih anggota
						murid dan guru pembimbingnya.
					</p>
					{#if canManage && data.daftarKelas.length > 0}
						<div class="mt-4 flex flex-wrap justify-center gap-2">
							<button
								type="button"
								class="inline-flex min-h-11 items-center gap-1.5 rounded-xl bg-blue-600 px-4 text-xs font-semibold text-white transition-colors hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 sm:min-h-9"
								onclick={bukaTambahKelompok}
							>
								<span aria-hidden="true"><Icon name="plus" class="h-3.5 w-3.5" /></span>
								<span>Buat Kelompok Pertama</span>
							</button>
							{#if data.perusahaan.length === 0}
								<button
									type="button"
									class="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-[#7e8b9b] bg-white px-4 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 sm:min-h-9 dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800"
									onclick={() => {
										activeTab = 'perusahaan';
										bukaTambahPerusahaan();
									}}
								>
									<span>Tambah Perusahaan Dulu</span>
								</button>
							{/if}
						</div>
					{/if}
				</div>
			{:else if filteredKelompok.length === 0}
				<div
					class="mt-4 flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-300 bg-slate-50/70 px-6 py-10 text-center dark:border-zinc-700 dark:bg-zinc-950/50"
				>
					<p class="text-sm font-semibold text-slate-800 dark:text-zinc-100">
						Tidak ada kelompok yang cocok dengan filter
					</p>
					<p class="mt-1 text-xs text-slate-600 dark:text-zinc-400">
						Coba ubah kata kunci pencarian atau setel ulang filter status dan kelas.
					</p>
					<button
						type="button"
						class="mt-3 inline-flex min-h-10 items-center rounded-xl border border-[#7e8b9b] bg-white px-3.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-blue-600 sm:min-h-9 dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800"
						onclick={resetFilterKelompok}
					>
						Reset Filter
					</button>
				</div>
			{:else}
				<div class="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
					{#each filteredKelompok as item (item.id)}
						{@const status = resolveKelompokStatus(item)}
						{@const expanded = Boolean(expandedAnggotaIds[item.id])}
						{@const visibleMembers = expanded ? item.anggota : item.anggota.slice(0, 5)}
						{@const hiddenMemberCount = item.anggota.length - visibleMembers.length}
						{@const pct = status.total > 0 ? Math.round((status.filled / status.total) * 100) : 0}
						<article
							class="flex min-w-0 flex-col justify-between rounded-2xl border border-slate-200/80 bg-slate-50/55 p-4 transition-colors hover:border-slate-300 dark:border-zinc-800 dark:bg-zinc-950/50 dark:hover:border-zinc-700"
						>
							<div class="min-w-0">
								<!-- Header Kartu -->
								<div class="flex items-start justify-between gap-2">
									<div class="min-w-0">
										<div class="flex flex-wrap items-center gap-1.5">
											<h3 class="truncate text-sm font-bold text-slate-900 dark:text-zinc-100">
												{item.nama || `Kelompok #${item.id}`}
											</h3>
											{#if item.kelas?.nama}
												<span
													class="rounded-md bg-blue-50 px-2 py-0.5 text-[11px] font-semibold text-blue-700 dark:bg-blue-950/60 dark:text-blue-300"
												>
													{item.kelas.nama}
												</span>
											{/if}
											<span
												class={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${status.toneClass}`}
											>
												{status.label}
											</span>
										</div>
										<p class="mt-1 truncate text-xs font-medium text-slate-800 dark:text-zinc-200">
											{item.perusahaan?.nama ?? 'Perusahaan mitra belum ditautkan'}
										</p>
									</div>

									<div class="flex shrink-0 items-center gap-1">
										<button
											type="button"
											class="inline-flex h-10 w-10 items-center justify-center rounded-xl text-slate-600 transition-colors hover:bg-slate-200/70 hover:text-slate-900 focus-visible:outline-2 focus-visible:outline-blue-600 disabled:cursor-not-allowed disabled:opacity-40 sm:h-8 sm:w-8 dark:text-zinc-300 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
											disabled={!canManage}
											aria-disabled={!canManage}
											aria-label={`Ubah ${item.nama || `Kelompok ${item.id}`}`}
											title={!canManage ? 'Anda tidak memiliki izin' : 'Ubah data kelompok'}
											onclick={() => bukaUbahKelompok(item)}
										>
											<span aria-hidden="true"><Icon name="edit" class="h-3.5 w-3.5" /></span>
										</button>
										<button
											type="button"
											class="inline-flex h-10 w-10 items-center justify-center rounded-xl text-rose-700 transition-colors hover:bg-rose-50 focus-visible:outline-2 focus-visible:outline-blue-600 disabled:cursor-not-allowed disabled:opacity-40 sm:h-8 sm:w-8 dark:text-rose-400 dark:hover:bg-rose-950/50"
											disabled={!canManage}
											aria-disabled={!canManage}
											aria-label={`Hapus ${item.nama || `Kelompok ${item.id}`}`}
											title={!canManage
												? 'Anda tidak memiliki izin untuk menghapus'
												: 'Hapus kelompok'}
											onclick={() =>
												bukaConfirm(
													'Hapus Kelompok PKL',
													`Yakin ingin menghapus kelompok "${item.nama ?? `Kelompok #${item.id}`}"? Daftar anggota kelompok ini ikut terhapus.`,
													'?/hapusKelompok',
													item.id
												)}
										>
											<span aria-hidden="true"><Icon name="del" class="h-3.5 w-3.5" /></span>
										</button>
									</div>
								</div>

								<!-- Metadata Ringkas 2 Kolom -->
								<dl class="mt-3 grid grid-cols-1 gap-x-4 gap-y-1.5 text-xs sm:grid-cols-2">
									<div class="min-w-0">
										<dt class="text-[11px] font-medium text-slate-600 dark:text-zinc-400">
											Pembimbing Sekolah
										</dt>
										<dd class="truncate font-medium text-slate-900 dark:text-zinc-100">
											{item.pembimbing?.nama ?? 'Belum ditentukan'}
										</dd>
									</div>
									<div class="min-w-0">
										<dt class="text-[11px] font-medium text-slate-600 dark:text-zinc-400">
											Periode Pelaksanaan
										</dt>
										<dd class="truncate font-medium text-slate-900 dark:text-zinc-100">
											{formatPeriodePkl(item.tanggalMulai, item.tanggalSelesai)}
										</dd>
									</div>
									{#if item.lokasi || item.skPenugasan}
										<div class="min-w-0">
											<dt class="text-[11px] font-medium text-slate-600 dark:text-zinc-400">
												Lokasi
											</dt>
											<dd class="truncate text-slate-800 dark:text-zinc-200">
												{item.lokasi ?? '-'}
											</dd>
										</div>
										<div class="min-w-0">
											<dt class="text-[11px] font-medium text-slate-600 dark:text-zinc-400">
												SK Penugasan
											</dt>
											<dd class="truncate text-slate-800 dark:text-zinc-200">
												{item.skPenugasan ?? '-'}
											</dd>
										</div>
									{/if}
								</dl>

								{#if status.total > 0}
									<div class="mt-3">
										<div
											class="mb-1 flex items-center justify-between text-[11px] text-slate-600 dark:text-zinc-400"
										>
											<span>Progres nilai kompetensi</span>
											<span class="font-semibold text-slate-800 tabular-nums dark:text-zinc-200">
												{status.filled}/{status.total} aspek ({pct}%)
											</span>
										</div>
										<div
											class="h-1.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-zinc-800"
										>
											<div
												class={`h-full rounded-full transition-all ${
													status.key === 'lengkap' ? 'bg-emerald-600' : 'bg-blue-600'
												}`}
												style={`width: ${pct}%`}
											></div>
										</div>
									</div>
								{/if}

								<!-- Pratinjau Anggota -->
								<div class="mt-3 border-t border-slate-200/80 pt-3 dark:border-zinc-800">
									<div class="mb-2 flex items-center justify-between">
										<p
											class="text-[11px] font-semibold tracking-wide text-slate-600 uppercase dark:text-zinc-400"
										>
											Peserta ({item.anggota.length})
										</p>
										{#if item.anggota.length > 5}
											<button
												type="button"
												class="text-[11px] font-semibold text-blue-700 hover:underline focus-visible:rounded focus-visible:outline-2 focus-visible:outline-blue-600 dark:text-blue-400"
												onclick={() => togolAnggotaExpand(item.id)}
											>
												{expanded ? 'Ringkas' : `Lihat semua (${item.anggota.length})`}
											</button>
										{/if}
									</div>

									{#if item.anggota.length === 0}
										<p class="text-xs text-slate-600 dark:text-zinc-400">
											Belum ada murid ditempatkan di kelompok ini.
										</p>
									{:else}
										<ul class="flex flex-wrap gap-1.5">
											{#each visibleMembers as anggota (anggota.id)}
												<li
													class="inline-flex max-w-full items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] text-slate-800 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200"
												>
													<span class="truncate font-medium">
														{formatNamaPeserta(anggota.murid?.nama) || `Murid #${anggota.muridId}`}
													</span>
													{#if anggota.murid?.nisn}
														<span class="shrink-0 text-slate-600 tabular-nums dark:text-zinc-400">
															· {anggota.murid.nisn}
														</span>
													{/if}
												</li>
											{/each}
											{#if hiddenMemberCount > 0}
												<li>
													<button
														type="button"
														class="inline-flex items-center rounded-lg border border-dashed border-slate-300 bg-white px-2 py-1 text-[11px] font-semibold text-blue-700 hover:border-blue-400 hover:bg-blue-50 focus-visible:outline-2 focus-visible:outline-blue-600 dark:border-zinc-700 dark:bg-zinc-900 dark:text-blue-400"
														onclick={() => togolAnggotaExpand(item.id)}
													>
														+{hiddenMemberCount} lainnya
													</button>
												</li>
											{/if}
										</ul>
									{/if}
								</div>
							</div>

							<!-- Aksi Kartu -->
							<div
								class="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-slate-200/80 pt-3 dark:border-zinc-800"
							>
								<button
									type="button"
									class="inline-flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-xl border border-[#7e8b9b] bg-white px-3 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:cursor-not-allowed disabled:opacity-50 sm:min-h-9 sm:flex-initial dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800"
									disabled={!canManage}
									aria-disabled={!canManage}
									onclick={() => (anggotaModalKelompok = item)}
									title={!canManage ? 'Anda tidak memiliki izin' : 'Kelola anggota kelompok'}
								>
									<span aria-hidden="true"><Icon name="users" class="h-3.5 w-3.5" /></span>
									<span>Kelola Anggota</span>
								</button>

								<div class="flex flex-1 items-center justify-end gap-2 sm:flex-initial">
									<a
										href={`/cetak/rapor-pkl.pdf?kelompok=${item.id}`}
										target="_blank"
										rel="noopener noreferrer"
										class="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl border border-[#7e8b9b] bg-white px-3 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 sm:min-h-9 dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800"
										title="Unduh/cetak PDF Rapor PKL kelompok ini"
										aria-label={`Cetak PDF Rapor PKL ${item.nama || `Kelompok ${item.id}`}`}
									>
										<span aria-hidden="true"><Icon name="print" class="h-3.5 w-3.5" /></span>
										<span class="hidden sm:inline">Cetak</span>
									</a>

									<a
										href={`/prakerin/nilais?kelompok=${item.id}`}
										class="inline-flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-xl bg-blue-600 px-3.5 text-xs font-semibold text-white transition-colors hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 sm:min-h-9 sm:flex-initial"
										title="Input nilai PKL kelompok ini"
									>
										<span aria-hidden="true"><Icon name="book" class="h-3.5 w-3.5" /></span>
										<span>Input Nilai</span>
									</a>
								</div>
							</div>
						</article>
					{/each}
				</div>
			{/if}
		</div>

		<!-- ==================== Tab 2: Perusahaan Mitra ==================== -->
	{:else if activeTab === 'perusahaan'}
		<div
			id="pkl-panel-perusahaan"
			role="tabpanel"
			aria-labelledby="pkl-tab-perusahaan"
			class="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-[0_2px_10px_-4px_rgba(15,23,42,0.06)] sm:p-5 dark:border-zinc-800 dark:bg-zinc-900"
		>
			<div
				class="flex flex-col gap-3 border-b border-slate-200/70 pb-4 sm:flex-row sm:items-center sm:justify-between dark:border-zinc-800"
			>
				<div class="relative flex-1 sm:max-w-xs">
					<label for="pkl-search-perusahaan" class="sr-only">Cari perusahaan mitra</label>
					<span
						aria-hidden="true"
						class="pointer-events-none absolute inset-y-0 left-3 flex items-center text-slate-500 dark:text-zinc-400"
					>
						<Icon name="search" class="h-3.5 w-3.5" />
					</span>
					<input
						id="pkl-search-perusahaan"
						type="search"
						class="h-11 w-full rounded-xl border border-[#7e8b9b] bg-white pr-3 pl-8 text-xs text-slate-900 placeholder:text-slate-500 focus-visible:border-blue-600 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 sm:h-9 dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100 dark:placeholder:text-zinc-400"
						placeholder="Cari nama perusahaan, bidang, PIC..."
						bind:value={searchPerusahaan}
					/>
				</div>

				<button
					type="button"
					class="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl bg-blue-600 px-3.5 text-xs font-semibold text-white transition-colors hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:cursor-not-allowed disabled:opacity-50 sm:min-h-9"
					disabled={!canManage}
					aria-disabled={!canManage}
					onclick={bukaTambahPerusahaan}
					title={!canManage ? 'Anda tidak memiliki izin' : 'Tambah perusahaan mitra baru'}
				>
					<span aria-hidden="true"><Icon name="plus" class="h-3.5 w-3.5" /></span>
					<span>Tambah Perusahaan</span>
				</button>
			</div>

			{#if data.perusahaan.length === 0}
				<div
					class="mt-4 flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-300 bg-slate-50/70 px-6 py-10 text-center dark:border-zinc-700 dark:bg-zinc-950/50"
				>
					<span
						aria-hidden="true"
						class="flex h-11 w-11 items-center justify-center rounded-2xl bg-blue-50 text-blue-600 dark:bg-blue-950/60 dark:text-blue-400"
					>
						<Icon name="briefcase" class="h-5 w-5" />
					</span>
					<h2 class="mt-3 text-sm font-bold text-slate-900 dark:text-zinc-100">
						Belum ada perusahaan mitra terdaftar
					</h2>
					<p class="mt-1 max-w-md text-xs text-slate-600 dark:text-zinc-400">
						Tambahkan dunia usaha / dunia industri (DUDI) agar muncul saat Anda membuat kelompok
						PKL.
					</p>
					{#if canManage}
						<button
							type="button"
							class="mt-4 inline-flex min-h-11 items-center gap-1.5 rounded-xl bg-blue-600 px-4 text-xs font-semibold text-white transition-colors hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 sm:min-h-9"
							onclick={bukaTambahPerusahaan}
						>
							<span aria-hidden="true"><Icon name="plus" class="h-3.5 w-3.5" /></span>
							<span>Tambah Perusahaan Pertama</span>
						</button>
					{/if}
				</div>
			{:else if filteredPerusahaan.length === 0}
				<div
					class="mt-4 rounded-xl border border-dashed border-slate-300 bg-slate-50/70 px-6 py-8 text-center text-xs text-slate-600 dark:border-zinc-700 dark:bg-zinc-950/50 dark:text-zinc-400"
				>
					Tidak ada perusahaan yang cocok dengan kata kunci "{searchPerusahaan}".
				</div>
			{:else}
				<!-- Kartu Mobile (< md) -->
				<div class="mt-4 space-y-2.5 md:hidden">
					{#each filteredPerusahaan as p (p.id)}
						{@const dipakai = usageCountByPerusahaan.get(p.id) ?? 0}
						<article
							class="rounded-xl border border-slate-200 bg-slate-50/60 p-3.5 dark:border-zinc-800 dark:bg-zinc-950/50"
						>
							<div class="flex items-start justify-between gap-2">
								<div class="min-w-0">
									<h3 class="text-xs font-bold text-slate-900 dark:text-zinc-100">{p.nama}</h3>
									{#if p.bidangUsaha}
										<p class="mt-0.5 text-[11px] font-medium text-slate-600 dark:text-zinc-400">
											{p.bidangUsaha}
										</p>
									{/if}
								</div>
								<span
									class="shrink-0 rounded-full border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-700 tabular-nums dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300"
								>
									{dipakai > 0 ? `Dipakai ${dipakai} klp` : 'Belum dipakai'}
								</span>
							</div>

							<dl class="mt-2.5 space-y-1 text-[11px] text-slate-700 dark:text-zinc-300">
								<div>
									<dt class="inline font-semibold text-slate-600 dark:text-zinc-400">Alamat:</dt>
									<dd class="inline">{p.alamat ?? '-'}</dd>
								</div>
								<div>
									<dt class="inline font-semibold text-slate-600 dark:text-zinc-400">PIC:</dt>
									<dd class="inline">
										{p.pembimbing ?? '-'}{p.telepon ? ` (${p.telepon})` : ''}
									</dd>
								</div>
							</dl>

							<div class="mt-3 flex gap-2 border-t border-slate-200/80 pt-2.5 dark:border-zinc-800">
								<button
									type="button"
									class="inline-flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-xl border border-[#7e8b9b] bg-white px-3 text-xs font-semibold text-slate-800 hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-blue-600 disabled:cursor-not-allowed disabled:opacity-40 dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100"
									disabled={!canManage}
									aria-disabled={!canManage}
									onclick={() => bukaUbahPerusahaan(p)}
								>
									<span aria-hidden="true"><Icon name="edit" class="h-3.5 w-3.5" /></span>
									<span>Ubah</span>
								</button>
								<button
									type="button"
									class="inline-flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-xl border border-rose-300 bg-white px-3 text-xs font-semibold text-rose-700 hover:bg-rose-50 focus-visible:outline-2 focus-visible:outline-blue-600 disabled:cursor-not-allowed disabled:opacity-40 dark:border-rose-900/60 dark:bg-zinc-900 dark:text-rose-400"
									disabled={!canManage || dipakai > 0}
									aria-disabled={!canManage || dipakai > 0}
									title={!canManage
										? 'Anda tidak memiliki izin'
										: dipakai > 0
											? `Masih dipakai oleh ${dipakai} kelompok PKL`
											: 'Hapus perusahaan'}
									onclick={() =>
										bukaConfirm(
											'Hapus Perusahaan Mitra',
											`Yakin ingin menghapus perusahaan "${p.nama}"?`,
											'?/hapusPerusahaan',
											p.id
										)}
								>
									<span aria-hidden="true"><Icon name="del" class="h-3.5 w-3.5" /></span>
									<span>Hapus</span>
								</button>
							</div>
						</article>
					{/each}
				</div>

				<!-- Tabel Desktop (>= md) -->
				<div class="mt-4 hidden overflow-x-auto md:block">
					<table class="w-full text-left text-xs">
						<thead>
							<tr
								class="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold tracking-wider text-slate-600 uppercase dark:border-zinc-800 dark:bg-zinc-800/50 dark:text-zinc-300"
							>
								<th class="px-3 py-2.5">Perusahaan</th>
								<th class="px-3 py-2.5">Bidang Usaha</th>
								<th class="px-3 py-2.5">Pembimbing Lapangan</th>
								<th class="px-3 py-2.5">Alamat</th>
								<th class="px-3 py-2.5">Kelompok</th>
								<th class="w-28 px-3 py-2.5 text-right">Aksi</th>
							</tr>
						</thead>
						<tbody class="divide-y divide-slate-200/70 dark:divide-zinc-800">
							{#each filteredPerusahaan as p (p.id)}
								{@const dipakai = usageCountByPerusahaan.get(p.id) ?? 0}
								<tr class="hover:bg-slate-50/70 dark:hover:bg-zinc-800/40">
									<td class="px-3 py-2.5 font-semibold text-slate-900 dark:text-zinc-100">
										{p.nama}
									</td>
									<td class="px-3 py-2.5 text-slate-700 dark:text-zinc-300">
										{p.bidangUsaha ?? '-'}
									</td>
									<td class="px-3 py-2.5 text-slate-700 dark:text-zinc-300">
										<div>{p.pembimbing ?? '-'}</div>
										{#if p.telepon}
											<div class="text-[11px] text-slate-600 tabular-nums dark:text-zinc-400">
												{p.telepon}
											</div>
										{/if}
									</td>
									<td class="max-w-xs px-3 py-2.5 text-slate-700 dark:text-zinc-300">
										<p class="line-clamp-2">{p.alamat ?? '-'}</p>
									</td>
									<td class="px-3 py-2.5 text-slate-700 tabular-nums dark:text-zinc-300">
										{dipakai > 0 ? `${dipakai} kelompok` : 'Belum dipakai'}
									</td>
									<td class="px-3 py-2.5 text-right">
										<div class="inline-flex items-center justify-end gap-1">
											<button
												type="button"
												class="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-600 transition-colors hover:bg-slate-200/70 hover:text-slate-900 focus-visible:outline-2 focus-visible:outline-blue-600 disabled:cursor-not-allowed disabled:opacity-40 dark:text-zinc-300 dark:hover:bg-zinc-700"
												disabled={!canManage}
												aria-disabled={!canManage}
												aria-label={`Ubah ${p.nama}`}
												title={!canManage ? 'Anda tidak memiliki izin' : 'Ubah perusahaan'}
												onclick={() => bukaUbahPerusahaan(p)}
											>
												<span aria-hidden="true"><Icon name="edit" class="h-3.5 w-3.5" /></span>
											</button>
											<button
												type="button"
												class="inline-flex h-8 w-8 items-center justify-center rounded-lg text-rose-700 transition-colors hover:bg-rose-50 focus-visible:outline-2 focus-visible:outline-blue-600 disabled:cursor-not-allowed disabled:opacity-40 dark:text-rose-400 dark:hover:bg-rose-950/50"
												disabled={!canManage || dipakai > 0}
												aria-disabled={!canManage || dipakai > 0}
												aria-label={`Hapus ${p.nama}`}
												title={!canManage
													? 'Anda tidak memiliki izin'
													: dipakai > 0
														? `Masih dipakai oleh ${dipakai} kelompok PKL`
														: 'Hapus perusahaan'}
												onclick={() =>
													bukaConfirm(
														'Hapus Perusahaan Mitra',
														`Yakin ingin menghapus perusahaan "${p.nama}"?`,
														'?/hapusPerusahaan',
														p.id
													)}
											>
												<span aria-hidden="true"><Icon name="del" class="h-3.5 w-3.5" /></span>
											</button>
										</div>
									</td>
								</tr>
							{/each}
						</tbody>
					</table>
				</div>
			{/if}
		</div>

		<!-- ==================== Tab 3: Tujuan Pembelajaran ==================== -->
	{:else}
		<div
			id="pkl-panel-tujuan"
			role="tabpanel"
			aria-labelledby="pkl-tab-tujuan"
			class="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-[0_2px_10px_-4px_rgba(15,23,42,0.06)] sm:p-5 dark:border-zinc-800 dark:bg-zinc-900"
		>
			<div class="border-b border-slate-200/70 pb-4 dark:border-zinc-800">
				<div class="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
					<div>
						<h2 class="text-sm font-bold text-slate-900 dark:text-zinc-100">
							Tujuan Pembelajaran PKL
						</h2>
						<p class="mt-0.5 text-xs text-slate-600 dark:text-zinc-400">
							Daftar aspek capaian yang dinilai pembimbing untuk seluruh kelompok pada rapor PKL.
						</p>
					</div>
					<button
						type="button"
						class="inline-flex min-h-11 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-[#7e8b9b] bg-white px-3.5 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:cursor-not-allowed disabled:opacity-50 sm:min-h-9 dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800"
						onclick={() => (aiTujuanModalOpen = true)}
						disabled={!canManage}
						aria-disabled={!canManage}
						title={!canManage
							? 'Anda tidak memiliki izin'
							: 'Susun daftar tujuan pembelajaran PKL dengan AI'}
					>
						<Icon name="sparkles" class="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
						<span>Buat Tujuan dengan AI</span>
					</button>
				</div>

				{#if tujuanAddError}
					<div
						role="alert"
						class="mt-3 flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-900 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-200"
					>
						<span aria-hidden="true" class="mt-0.5 shrink-0 text-rose-600 dark:text-rose-400">
							<Icon name="error" class="h-4 w-4" />
						</span>
						<span>{tujuanAddError}</span>
					</div>
				{/if}

				<FormEnhance
					id="form-tambah-tujuan"
					action="?/tambahTujuan"
					class="mt-3 flex flex-col gap-2 sm:flex-row sm:items-end"
					submitStateChange={(v) => (tujuanSubmitting = v)}
					onsuccess={() => {
						tujuanAddError = null;
						deskripsiBaru = '';
						segarkanData();
					}}
					onfailure={({ data: payload }) => {
						tujuanAddError = extractActionError(payload, 'Gagal menambahkan tujuan pembelajaran.');
					}}
				>
					<div class="flex-1">
						<label
							for="pkl-tambah-tujuan-deskripsi"
							class="mb-1 block text-xs font-semibold text-slate-800 dark:text-zinc-200"
						>
							Tambah Tujuan Pembelajaran Baru
						</label>
						<textarea
							bind:this={tujuanInputEl}
							id="pkl-tambah-tujuan-deskripsi"
							name="deskripsi"
							rows="2"
							class="w-full rounded-xl border border-[#7e8b9b] bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-500 focus-visible:border-blue-600 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:cursor-not-allowed disabled:opacity-60 dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100 dark:placeholder:text-zinc-400"
							placeholder="Contoh: Menerapkan prosedur keselamatan kerja dan etika profesi di tempat kerja"
							bind:value={deskripsiBaru}
							disabled={!canManage || tujuanSubmitting}
							required></textarea>
					</div>
					<button
						type="submit"
						class="inline-flex min-h-11 shrink-0 items-center justify-center gap-1.5 rounded-xl px-4 text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:cursor-not-allowed sm:min-h-9 {tujuanSubmitting
							? 'bg-blue-700 text-white'
							: 'bg-blue-600 text-white hover:bg-blue-700 disabled:bg-slate-200 disabled:text-slate-600 dark:disabled:bg-zinc-800 dark:disabled:text-zinc-400'}"
						disabled={!canManage || tujuanSubmitting || !deskripsiBaru.trim()}
						aria-disabled={!canManage || tujuanSubmitting || !deskripsiBaru.trim()}
					>
						{#if tujuanSubmitting}
							<span class="loading loading-spinner loading-xs" aria-hidden="true"></span>
							<span>Menyimpan...</span>
						{:else}
							<span aria-hidden="true"><Icon name="plus" class="h-3.5 w-3.5" /></span>
							<span>Tambah Tujuan</span>
						{/if}
					</button>
				</FormEnhance>
			</div>

			{#if data.tujuan.length === 0}
				<div
					class="mt-4 flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-300 bg-slate-50/70 px-6 py-10 text-center dark:border-zinc-700 dark:bg-zinc-950/50"
				>
					<span
						aria-hidden="true"
						class="flex h-11 w-11 items-center justify-center rounded-2xl bg-blue-50 text-blue-600 dark:bg-blue-950/60 dark:text-blue-400"
					>
						<Icon name="check-square" class="h-5 w-5" />
					</span>
					<h3 class="mt-3 text-sm font-bold text-slate-900 dark:text-zinc-100">
						Belum ada tujuan pembelajaran
					</h3>
					<p class="mt-1 max-w-md text-xs text-slate-600 dark:text-zinc-400">
						Isi formulir di atas untuk menambahkan aspek capaian pembelajaran PKL pertama Anda.
					</p>
				</div>
			{:else}
				<!-- Kartu Mobile (< md) -->
				<div class="mt-4 space-y-2.5 md:hidden">
					{#each data.tujuan as item, index (item.id)}
						<article
							class="rounded-xl border border-slate-200 bg-slate-50/60 p-3.5 dark:border-zinc-800 dark:bg-zinc-950/50"
						>
							<div class="flex items-start justify-between gap-2">
								<span
									class="inline-flex h-6 min-w-6 items-center justify-center rounded-lg bg-blue-50 px-2 text-[11px] font-bold text-blue-700 tabular-nums dark:bg-blue-950/60 dark:text-blue-300"
								>
									#{item.urutan ?? index + 1}
								</span>
								<div class="flex shrink-0 items-center gap-1">
									<button
										type="button"
										class="inline-flex h-10 w-10 items-center justify-center rounded-xl text-slate-600 hover:bg-slate-200/70 focus-visible:outline-2 focus-visible:outline-blue-600 disabled:cursor-not-allowed disabled:opacity-40 dark:text-zinc-300"
										disabled={!canManage}
										aria-disabled={!canManage}
										aria-label={`Ubah tujuan ${item.urutan ?? index + 1}`}
										onclick={() => (editingTujuan = item)}
									>
										<span aria-hidden="true"><Icon name="edit" class="h-3.5 w-3.5" /></span>
									</button>
									<button
										type="button"
										class="inline-flex h-10 w-10 items-center justify-center rounded-xl text-rose-700 hover:bg-rose-50 focus-visible:outline-2 focus-visible:outline-blue-600 disabled:cursor-not-allowed disabled:opacity-40 dark:text-rose-400"
										disabled={!canManage}
										aria-disabled={!canManage}
										aria-label={`Hapus tujuan ${item.urutan ?? index + 1}`}
										onclick={() =>
											bukaConfirm(
												'Hapus Tujuan Pembelajaran',
												`Yakin ingin menghapus tujuan nomor ${item.urutan ?? index + 1}? Nilai murid untuk aspek ini juga ikut terhapus.`,
												'?/hapusTujuan',
												item.id
											)}
									>
										<span aria-hidden="true"><Icon name="del" class="h-3.5 w-3.5" /></span>
									</button>
								</div>
							</div>
							<p class="mt-2 text-xs leading-relaxed text-slate-800 dark:text-zinc-200">
								{item.deskripsi}
							</p>
						</article>
					{/each}
				</div>

				<!-- Tabel Desktop (>= md) -->
				<div class="mt-4 hidden overflow-x-auto md:block">
					<table class="w-full text-left text-xs">
						<thead>
							<tr
								class="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold tracking-wider text-slate-600 uppercase dark:border-zinc-800 dark:bg-zinc-800/50 dark:text-zinc-300"
							>
								<th class="w-20 px-3 py-2.5">Urutan</th>
								<th class="px-3 py-2.5">Deskripsi Tujuan Pembelajaran</th>
								<th class="w-28 px-3 py-2.5 text-right">Aksi</th>
							</tr>
						</thead>
						<tbody class="divide-y divide-slate-200/70 dark:divide-zinc-800">
							{#each data.tujuan as item, index (item.id)}
								<tr class="hover:bg-slate-50/70 dark:hover:bg-zinc-800/40">
									<td
										class="px-3 py-2.5 font-semibold text-slate-700 tabular-nums dark:text-zinc-300"
									>
										#{item.urutan ?? index + 1}
									</td>
									<td class="px-3 py-2.5 leading-relaxed text-slate-900 dark:text-zinc-100">
										{item.deskripsi}
									</td>
									<td class="px-3 py-2.5 text-right">
										<div class="inline-flex items-center justify-end gap-1">
											<button
												type="button"
												class="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-600 transition-colors hover:bg-slate-200/70 hover:text-slate-900 focus-visible:outline-2 focus-visible:outline-blue-600 disabled:cursor-not-allowed disabled:opacity-40 dark:text-zinc-300 dark:hover:bg-zinc-700"
												disabled={!canManage}
												aria-disabled={!canManage}
												aria-label={`Ubah tujuan ${item.urutan ?? index + 1}`}
												title={!canManage ? 'Anda tidak memiliki izin' : 'Ubah tujuan'}
												onclick={() => (editingTujuan = item)}
											>
												<span aria-hidden="true"><Icon name="edit" class="h-3.5 w-3.5" /></span>
											</button>
											<button
												type="button"
												class="inline-flex h-8 w-8 items-center justify-center rounded-lg text-rose-700 transition-colors hover:bg-rose-50 focus-visible:outline-2 focus-visible:outline-blue-600 disabled:cursor-not-allowed disabled:opacity-40 dark:text-rose-400 dark:hover:bg-rose-950/50"
												disabled={!canManage}
												aria-disabled={!canManage}
												aria-label={`Hapus tujuan ${item.urutan ?? index + 1}`}
												title={!canManage ? 'Anda tidak memiliki izin' : 'Hapus tujuan'}
												onclick={() =>
													bukaConfirm(
														'Hapus Tujuan Pembelajaran',
														`Yakin ingin menghapus tujuan nomor ${item.urutan ?? index + 1}? Nilai murid untuk aspek ini juga ikut terhapus.`,
														'?/hapusTujuan',
														item.id
													)}
											>
												<span aria-hidden="true"><Icon name="del" class="h-3.5 w-3.5" /></span>
											</button>
										</div>
									</td>
								</tr>
							{/each}
						</tbody>
					</table>
				</div>
			{/if}
		</div>
	{/if}
</div>

<!-- ==================== Modal Kelompok, Anggota, Perusahaan, Tujuan ==================== -->
<KelompokFormModal
	open={kelompokModalOpen}
	kelompok={editingKelompok}
	defaultKelasId={data.kelasId}
	daftarKelas={data.daftarKelas}
	perusahaan={data.perusahaan}
	pegawaiList={data.pegawaiList}
	onClose={() => {
		kelompokModalOpen = false;
		editingKelompok = null;
	}}
	onSaved={() => {
		kelompokModalOpen = false;
		editingKelompok = null;
		segarkanData();
	}}
	onOpenPerusahaanTab={() => {
		activeTab = 'perusahaan';
		bukaTambahPerusahaan();
	}}
/>

<AnggotaModal
	kelompok={anggotaModalKelompok}
	muridList={data.muridList}
	allKelompok={data.kelompok}
	onClose={() => (anggotaModalKelompok = null)}
	onSaved={() => {
		anggotaModalKelompok = null;
		segarkanData();
	}}
/>

<PerusahaanFormModal
	open={perusahaanModalOpen}
	perusahaan={editingPerusahaan}
	onClose={() => {
		perusahaanModalOpen = false;
		editingPerusahaan = null;
	}}
	onSaved={() => {
		perusahaanModalOpen = false;
		editingPerusahaan = null;
		segarkanData();
	}}
/>

<TujuanFormModal
	tujuan={editingTujuan}
	onClose={() => (editingTujuan = null)}
	onSaved={() => {
		editingTujuan = null;
		segarkanData();
	}}
/>

<GenerateTujuanPklModal
	bind:open={aiTujuanModalOpen}
	onSaved={() => {
		segarkanData();
	}}
/>

<!-- ==================== Dialog Konfirmasi Hapus ==================== -->
<svelte:window
	onkeydown={(event) => {
		if (confirmDelete && event.key === 'Escape') tutupConfirm();
	}}
/>

{#if confirmDelete}
	<div
		class="modal modal-open bg-slate-950/45 backdrop-blur-[2px]"
		tabindex="-1"
		role="dialog"
		aria-modal="true"
		aria-labelledby="pkl-confirm-modal-title"
		onkeydown={(event) => {
			if (event.key === 'Escape') tutupConfirm();
		}}
	>
		<dialog
			class="modal-box relative z-10 w-full max-w-md rounded-2xl border border-slate-200/80 bg-white p-5 text-slate-900 shadow-2xl dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-100"
			open
		>
			<div class="flex items-start gap-3">
				<span
					aria-hidden="true"
					class="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-400"
				>
					<Icon name="warning" class="h-5 w-5" />
				</span>
				<div class="min-w-0">
					<h2
						id="pkl-confirm-modal-title"
						class="text-base font-bold text-slate-900 dark:text-zinc-100"
					>
						{confirmDelete.title}
					</h2>
					<p class="mt-1 text-xs leading-relaxed text-slate-600 dark:text-zinc-400">
						{confirmDelete.message}
					</p>
				</div>
			</div>

			{#if confirmError}
				<div
					role="alert"
					class="mt-3 flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-900 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-200"
				>
					<span aria-hidden="true" class="mt-0.5 shrink-0 text-rose-600 dark:text-rose-400">
						<Icon name="error" class="h-4 w-4" />
					</span>
					<span>{confirmError}</span>
				</div>
			{/if}

			<FormEnhance
				id="form-pkl-confirm-delete"
				action={confirmDeleteAction}
				submitStateChange={(v) => (confirmSubmitting = v)}
				onsuccess={() => {
					tutupConfirm();
					segarkanData();
				}}
				onfailure={({ data: payload }) => {
					confirmError = extractActionError(payload, 'Data gagal dihapus.');
				}}
			>
				<input type="hidden" name="id" value={confirmDeleteId} />
			</FormEnhance>

			<div class="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
				<button
					type="button"
					class="inline-flex min-h-11 items-center justify-center rounded-xl border border-[#7e8b9b] bg-white px-4 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 sm:min-h-9 dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800"
					onclick={tutupConfirm}
				>
					Batal
				</button>
				<button
					type="submit"
					form="form-pkl-confirm-delete"
					class="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl bg-rose-700 px-4 text-xs font-semibold text-white transition-colors hover:bg-rose-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:cursor-not-allowed disabled:opacity-50 sm:min-h-9"
					disabled={confirmSubmitting}
					aria-busy={confirmSubmitting}
				>
					{#if confirmSubmitting}
						<span class="loading loading-spinner loading-xs" aria-hidden="true"></span>
						<span>Menghapus...</span>
					{:else}
						<span>Ya, Hapus</span>
					{/if}
				</button>
			</div>
		</dialog>
		<form method="dialog" class="modal-backdrop bg-transparent">
			<button
				type="submit"
				aria-label="Tutup dialog"
				onclick={(event) => {
					event.preventDefault();
					tutupConfirm();
				}}
			>
				tutup
			</button>
		</form>
	</div>
{/if}
