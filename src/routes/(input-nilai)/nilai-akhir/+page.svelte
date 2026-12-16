<script lang="ts">
	import { formatNamaPeserta } from '$lib/nama-peserta';
	import SvelteURLSearchParams from '$lib/svelte-helpers/url-search-params';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import Icon from '$lib/components/icon.svelte';
	import { modalRoute, searchQueryMarker } from '$lib/utils';
	import { onDestroy } from 'svelte';
	import LegerDownload from '$lib/components/LegerDownload.svelte';
	import KirimDapodikPage from './kirim-dapodik/+page.svelte';
	import { isAdminUser } from '../../pengguna/permissions';
	import { groupKelasByJurusan } from '$lib/tingkat';

	let { data } = $props();
	// svelte-ignore state_referenced_locally
	let searchTerm = $state(data.page.search ?? '');
	let searchTimer: ReturnType<typeof setTimeout> | undefined;

	const isGuruMode = $derived(Boolean(data.isGuruMode));
	const daftarNilai = $derived(data.daftarNilai ?? []);
	const guruNilaiList = $derived(data.guruNilaiList ?? []);
	const mapelList = $derived(data.mapelList ?? []);
	const selectedMapelValue = $derived(data.selectedMapelValue ?? '');
	const selectedMapel = $derived(data.selectedMapel ?? null);
	const guruSummary = $derived(
		data.guruSummary ?? {
			totalMurid: 0,
			totalDinilai: 0,
			rataRata: null,
			totalTuntas: 0,
			totalBelumTuntas: 0,
			tertinggi: null,
			terendah: null,
			kkm: 75
		}
	);
	const hasUts = $derived(guruNilaiList.some((m) => m.nilaiUts !== undefined));
	const hasRows = $derived(isGuruMode ? guruNilaiList.length > 0 : daftarNilai.length > 0);
	const currentPage = $derived(data.page.currentPage ?? 1);
	const totalPages = $derived(Math.max(1, data.page.totalPages ?? 1));
	const pages = $derived.by(() => Array.from({ length: totalPages }, (_, index) => index + 1));
	const summary = $derived.by(() => {
		const s = (data.summary ?? {}) as Record<string, unknown>;
		const getNum = (k: string) => Number((s[k] ?? 0) as unknown) || 0;
		return {
			totalMurid: getNum('totalMurid'),
			totalMuridDinilai: getNum('totalMuridDinilai'),
			totalMapel: getNum('totalMapel'),
			totalEkstrakurikuler: getNum('totalEkstrakurikuler'),
			totalKokurikuler: getNum('totalKokurikuler')
		};
	});
	const kelasAktif = $derived(page.data.kelasAktif ?? null);
	const kelasPilihan = $derived(
		(
			(
				page.data as {
					kelasPicker?: {
						pilihan?: Array<{
							id: number;
							nama: string;
							fase: string | null;
							jurusan?: { id?: number | null; kode?: string | null; nama?: string | null } | null;
						}>;
					};
					daftarKelas?: Array<{
						id: number;
						nama: string;
						fase: string | null;
						jurusan?: { id?: number | null; kode?: string | null; nama?: string | null } | null;
					}>;
				}
			).kelasPicker?.pilihan ??
			(
				page.data as {
					daftarKelas?: Array<{
						id: number;
						nama: string;
						fase: string | null;
						jurusan?: { id?: number | null; kode?: string | null; nama?: string | null } | null;
					}>;
				}
			).daftarKelas ??
			[]
		).slice()
	);
	const groupedKelas = $derived(groupKelasByJurusan(kelasPilihan));
	const useKelasOptgroups = $derived(
		groupedKelas.length > 1 || (groupedKelas.length === 1 && groupedKelas[0].kode != null)
	);
	const isAdmin = isAdminUser(
		page.data.user as { type?: string; operatorLevel?: string | null } | null | undefined
	);
	const kelasAktifLabel = $derived.by(() => {
		if (!kelasAktif) return null;
		return kelasAktif.fase ? `${kelasAktif.nama} - ${kelasAktif.fase}` : kelasAktif.nama;
	});

	async function handleGuruKelasChange(event: Event) {
		const val = (event.currentTarget as HTMLSelectElement).value;
		const params = new SvelteURLSearchParams(page.url.search);
		if (val) params.set('kelas_id', val);
		else params.delete('kelas_id');
		params.delete('mapel_id');
		params.delete('page');
		const q = params.toString();
		await goto(`${page.url.pathname}${q ? `?${q}` : ''}`, { keepFocus: true, noScroll: true });
	}

	async function handleGuruMapelChange(event: Event) {
		const val = (event.currentTarget as HTMLSelectElement).value;
		const params = new SvelteURLSearchParams(page.url.search);
		if (val) params.set('mapel_id', val);
		else params.delete('mapel_id');
		params.delete('page');
		const q = params.toString();
		await goto(`${page.url.pathname}${q ? `?${q}` : ''}`, { keepFocus: true, noScroll: true });
	}

	$effect(() => {
		if (searchTimer) return;
		const latestSearchTerm = data.page.search ?? '';
		if (searchTerm !== latestSearchTerm) {
			searchTerm = latestSearchTerm;
		}
	});

	function buildSearchUrl(rawValue: string) {
		const params = new SvelteURLSearchParams(page.url.search);
		const cleaned = rawValue.trim();
		const current = params.get('q') ?? '';
		const searchChanged = cleaned !== current;
		if (cleaned) {
			params.set('q', cleaned);
		} else {
			params.delete('q');
		}
		if (searchChanged) {
			params.delete('page');
		}
		const nextQuery = params.toString();
		const nextUrl = `${page.url.pathname}${nextQuery ? `?${nextQuery}` : ''}`;
		const currentUrl = `${page.url.pathname}${page.url.search}`;
		if (nextUrl === currentUrl) {
			return null;
		}
		return nextUrl;
	}

	async function applySearch(rawValue: string) {
		const target = buildSearchUrl(rawValue);
		if (!target) return;
		searchTimer = undefined;
		await goto(target, { replaceState: true, keepFocus: true });
	}

	function handleSearchInput(event: Event) {
		const value = (event.currentTarget as HTMLInputElement).value;
		searchTerm = value;
		if (searchTimer) {
			clearTimeout(searchTimer);
		}
		searchTimer = setTimeout(() => {
			searchTimer = undefined;
			void applySearch(value);
		}, 400);
	}

	function submitSearch(event: Event) {
		event.preventDefault();
		if (searchTimer) {
			clearTimeout(searchTimer);
		}
		searchTimer = undefined;
		void applySearch(searchTerm);
	}

	function buildPageUrl(pageNumber: number) {
		const params = new SvelteURLSearchParams(page.url.search);
		const sanitized = pageNumber < 1 ? 1 : pageNumber;
		if (sanitized <= 1) {
			params.delete('page');
		} else {
			params.set('page', String(sanitized));
		}
		const nextQuery = params.toString();
		const nextUrl = `${page.url.pathname}${nextQuery ? `?${nextQuery}` : ''}`;
		const currentUrl = `${page.url.pathname}${page.url.search}`;
		if (nextUrl === currentUrl) {
			return null;
		}
		return nextUrl;
	}

	async function gotoPage(pageNumber: number) {
		const target = buildPageUrl(pageNumber);
		if (!target) return;
		await goto(target, { replaceState: true, keepFocus: true });
	}

	function handlePageClick(pageNumber: number) {
		if (pageNumber === currentPage) return;
		void gotoPage(pageNumber);
	}

	function formatScore(value: number | null) {
		if (value == null) return '&mdash;';
		return value.toLocaleString('id-ID', {
			minimumFractionDigits: 2,
			maximumFractionDigits: 2
		});
	}

	onDestroy(() => {
		if (searchTimer) {
			clearTimeout(searchTimer);
		}
		searchTimer = undefined;
	});
</script>

{#if !kelasAktif}
	<div
		class="mb-5 flex items-center gap-2.5 rounded-2xl border border-amber-200/80 bg-amber-50/90 px-4 py-3 text-xs text-amber-950 dark:border-amber-900/60 dark:bg-amber-950/35 dark:text-amber-200"
	>
		<Icon name="warning" class="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
		<span>Pilih kelas aktif di bagian atas sebelum melihat rekapitulasi nilai akhir.</span>
	</div>
{/if}

<div
	class="rounded-2xl border border-slate-200/75 bg-white p-4 shadow-[0_2px_10px_-4px_rgba(15,23,42,0.06)] sm:p-5 dark:border-zinc-800 dark:bg-zinc-900"
>
	<div class="mb-4 border-b border-slate-100 pb-4 dark:border-zinc-800">
		<div class="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
			<div>
				<h1 class="text-xl font-bold tracking-tight text-slate-900 dark:text-zinc-100">
					{isGuruMode ? 'Nilai Akhir Mata Pelajaran' : 'Rekapitulasi Nilai Akhir'}
				</h1>
				{#if isGuruMode}
					<p class="mt-0.5 block text-xs text-slate-500 dark:text-zinc-400">
						{#if kelasAktifLabel && selectedMapel}
							{kelasAktifLabel} · {selectedMapel.nama} · KKM {guruSummary.kkm}
						{:else if kelasAktifLabel}
							{kelasAktifLabel}
						{:else}
							Pilih kelas dan mata pelajaran yang diampu.
						{/if}
					</p>
				{:else if kelasAktifLabel}
					<p class="mt-0.5 block text-xs text-slate-500 dark:text-zinc-400">{kelasAktifLabel}</p>
				{/if}
			</div>
			{#if isGuruMode && kelasAktif?.id && selectedMapelValue}
				<a
					class="inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-xl bg-blue-600 px-3.5 text-xs font-semibold text-white transition-colors hover:bg-blue-700 max-sm:w-full dark:bg-blue-500 dark:hover:bg-blue-600"
					href={`/asesmen-sumatif?kelas=${kelasAktif.id}&mapel_id=${encodeURIComponent(selectedMapelValue)}`}
				>
					<Icon name="edit" class="h-3.5 w-3.5" />
					Input / Edit Nilai
				</a>
			{/if}
		</div>

		{#if isGuruMode}
			<div class="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
				<div>
					<label
						for="guru-nilai-kelas"
						class="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-zinc-400"
					>
						Pilih Kelas
					</label>
					<div class="relative flex items-center">
						<select
							id="guru-nilai-kelas"
							class="h-10 w-full appearance-none truncate rounded-xl border border-[#7e8b9b] bg-white pr-8 pl-3 text-xs font-semibold text-slate-900 focus:border-blue-600 focus:outline-none sm:h-9 dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100"
							value={String(kelasAktif?.id ?? '')}
							onchange={handleGuruKelasChange}
							disabled={kelasPilihan.length === 0}
						>
							{#if kelasPilihan.length === 0}
								<option value="">Belum ada kelas diampu</option>
							{:else if useKelasOptgroups}
								{#each groupedKelas as grp (grp.key)}
									<optgroup label={grp.label}>
										{#each grp.items as k (k.id)}
											<option value={String(k.id)}>
												{k.nama}{k.fase ? ` - ${k.fase}` : ''}
											</option>
										{/each}
									</optgroup>
								{/each}
							{:else}
								{#each kelasPilihan as k (k.id)}
									<option value={String(k.id)}>
										{k.nama}{k.fase ? ` - ${k.fase}` : ''}
									</option>
								{/each}
							{/if}
						</select>
						<span
							aria-hidden="true"
							class="pointer-events-none absolute right-2.5 flex items-center text-slate-400 dark:text-zinc-400"
						>
							<Icon name="down" class="h-3.5 w-3.5" />
						</span>
					</div>
				</div>

				<div>
					<label
						for="guru-nilai-mapel"
						class="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-zinc-400"
					>
						Pilih Mata Pelajaran
					</label>
					<div class="relative flex items-center">
						<select
							id="guru-nilai-mapel"
							class="h-10 w-full appearance-none truncate rounded-xl border border-[#7e8b9b] bg-white pr-8 pl-3 text-xs font-semibold text-slate-900 focus:border-blue-600 focus:outline-none sm:h-9 dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100"
							value={selectedMapelValue}
							onchange={handleGuruMapelChange}
							disabled={mapelList.length === 0}
						>
							{#if mapelList.length === 0}
								<option value="">Belum ada mapel diampu di kelas ini</option>
							{:else}
								{#each mapelList as m (m.value)}
									<option value={m.value}>{m.nama}</option>
								{/each}
							{/if}
						</select>
						<span
							aria-hidden="true"
							class="pointer-events-none absolute right-2.5 flex items-center text-slate-400 dark:text-zinc-400"
						>
							<Icon name="down" class="h-3.5 w-3.5" />
						</span>
					</div>
				</div>
			</div>
		{:else}
			<div class="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
				<LegerDownload kelasId={kelasAktif?.id ?? null} />
				<div class="flex flex-col gap-2 sm:flex-row sm:items-center">
					{#if isAdmin}
						<a
							class="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl border border-[#7e8b9b] bg-white px-3.5 text-xs font-semibold text-slate-700 shadow-2xs transition-colors hover:bg-slate-50 max-sm:w-full dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800"
							href="/nilai-akhir/impor-nilai"
						>
							<Icon name="import" class="h-4 w-4" />
							Impor Nilai
						</a>
					{/if}
					<a
						class="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl border border-[#7e8b9b] bg-white px-3.5 text-xs font-semibold text-slate-700 shadow-2xs transition-colors hover:bg-slate-50 max-sm:w-full dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800"
						href="/nilai-akhir/rekap-keseluruhan"
					>
						<Icon name="chart" class="h-4 w-4" />
						Rekap Keseluruhan
					</a>
					{#if kelasAktif && isAdmin}
						<a
							class="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl bg-blue-600 px-3.5 text-xs font-semibold text-white transition-colors hover:bg-blue-700 max-sm:w-full dark:bg-blue-500 dark:hover:bg-blue-600"
							href="/nilai-akhir/kirim-dapodik"
							use:modalRoute={'kirim-dapodik'}
						>
							<Icon name="dapodik" class="h-4 w-4" />
							Kirim ke Dapodik
						</a>
					{/if}
				</div>
			</div>
		{/if}
	</div>

	{#if isGuruMode}
		<div class="grid grid-cols-2 gap-3 sm:grid-cols-4">
			<div
				class="rounded-xl border border-slate-200/70 bg-slate-50/75 px-3.5 py-3 dark:border-zinc-800 dark:bg-zinc-800/45"
			>
				<div class="text-[11px] font-medium text-slate-500 dark:text-zinc-400">Jumlah Murid</div>
				<div class="mt-0.5 text-xl font-bold text-slate-900 tabular-nums dark:text-zinc-100">
					{guruSummary.totalMurid}
				</div>
				<div class="mt-0.5 text-[11px] text-slate-500 tabular-nums dark:text-zinc-400">
					{guruSummary.totalDinilai} sudah dinilai
				</div>
			</div>
			<div
				class="rounded-xl border border-slate-200/70 bg-slate-50/75 px-3.5 py-3 dark:border-zinc-800 dark:bg-zinc-800/45"
			>
				<div class="text-[11px] font-medium text-slate-500 dark:text-zinc-400">Rata-rata Mapel</div>
				<div class="mt-0.5 text-xl font-bold text-slate-900 tabular-nums dark:text-zinc-100">
					{@html formatScore(guruSummary.rataRata)}
				</div>
				<div class="mt-0.5 text-[11px] text-slate-500 dark:text-zinc-400">
					KKM {guruSummary.kkm}
				</div>
			</div>
			<div
				class="rounded-xl border border-slate-200/70 bg-slate-50/75 px-3.5 py-3 dark:border-zinc-800 dark:bg-zinc-800/45"
			>
				<div class="text-[11px] font-medium text-slate-500 dark:text-zinc-400">Tuntas</div>
				<div class="mt-0.5 text-xl font-bold text-emerald-700 tabular-nums dark:text-emerald-400">
					{guruSummary.totalTuntas}
				</div>
				<div class="mt-0.5 text-[11px] text-slate-500 tabular-nums dark:text-zinc-400">
					{guruSummary.totalBelumTuntas} belum tuntas
				</div>
			</div>
			<div
				class="rounded-xl border border-slate-200/70 bg-slate-50/75 px-3.5 py-3 dark:border-zinc-800 dark:bg-zinc-800/45"
			>
				<div class="text-[11px] font-medium text-slate-500 dark:text-zinc-400">
					Tertinggi / Terendah
				</div>
				<div class="mt-0.5 text-xl font-bold text-slate-900 tabular-nums dark:text-zinc-100">
					{@html formatScore(guruSummary.tertinggi)}
				</div>
				<div class="mt-0.5 text-[11px] text-slate-500 tabular-nums dark:text-zinc-400">
					Terendah {@html formatScore(guruSummary.terendah)}
				</div>
			</div>
		</div>
	{:else}
		<div class="grid grid-cols-2 gap-3 sm:grid-cols-4">
			<div
				class="rounded-xl border border-slate-200/70 bg-slate-50/75 px-3.5 py-3 dark:border-zinc-800 dark:bg-zinc-800/45"
			>
				<div class="text-[11px] font-medium text-slate-500 dark:text-zinc-400">Jumlah Murid</div>
				<div class="mt-0.5 text-xl font-bold text-slate-900 tabular-nums dark:text-zinc-100">
					{summary.totalMurid}
				</div>
				<div class="mt-0.5 text-[11px] text-slate-500 tabular-nums dark:text-zinc-400">
					{summary.totalMuridDinilai} sudah dinilai
				</div>
			</div>
			<div
				class="rounded-xl border border-slate-200/70 bg-slate-50/75 px-3.5 py-3 dark:border-zinc-800 dark:bg-zinc-800/45"
			>
				<div class="text-[11px] font-medium text-slate-500 dark:text-zinc-400">Mapel Per Kelas</div>
				<div class="mt-0.5 text-xl font-bold text-slate-900 tabular-nums dark:text-zinc-100">
					{summary.totalMapel}
				</div>
				<div class="mt-0.5 text-[11px] text-slate-500 dark:text-zinc-400">
					Menghitung rata-rata per murid
				</div>
			</div>

			<div
				class="rounded-xl border border-slate-200/70 bg-slate-50/75 px-3.5 py-3 dark:border-zinc-800 dark:bg-zinc-800/45"
			>
				<div class="text-[11px] font-medium text-slate-500 dark:text-zinc-400">Kokurikuler</div>
				<div class="mt-0.5 text-xl font-bold text-slate-900 tabular-nums dark:text-zinc-100">
					{summary.totalKokurikuler}
				</div>
				<div class="mt-0.5 text-[11px] text-slate-500 dark:text-zinc-400">
					Jumlah kegiatan kokurikuler
				</div>
			</div>

			<div
				class="rounded-xl border border-slate-200/70 bg-slate-50/75 px-3.5 py-3 dark:border-zinc-800 dark:bg-zinc-800/45"
			>
				<div class="text-[11px] font-medium text-slate-500 dark:text-zinc-400">Ekstrakurikuler</div>
				<div class="mt-0.5 text-xl font-bold text-slate-900 tabular-nums dark:text-zinc-100">
					{summary.totalEkstrakurikuler}
				</div>
				<div class="mt-0.5 text-[11px] text-slate-500 dark:text-zinc-400">
					Jumlah kegiatan ekstrakurikuler
				</div>
			</div>
		</div>
	{/if}

	<form
		class="mt-4 flex flex-col gap-2 sm:flex-row"
		data-sveltekit-keepfocus
		data-sveltekit-replacestate
		onsubmit={submitSearch}
	>
		<!-- Cari nama murid -->
		<div class="relative w-full">
			<span
				class="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-slate-400 dark:text-zinc-500"
			>
				<Icon name="search" class="h-4 w-4" />
			</span>
			<input
				type="search"
				name="q"
				class="h-9 w-full rounded-xl border border-[#7e8b9b] bg-white pr-3 pl-9 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100 dark:placeholder:text-zinc-400 dark:focus:border-blue-400"
				value={searchTerm}
				spellcheck="false"
				placeholder="Cari nama murid..."
				autocomplete="name"
				oninput={handleSearchInput}
			/>
		</div>
	</form>

	<div
		class="mt-4 overflow-x-auto rounded-xl border border-slate-200/80 bg-white dark:border-zinc-800 dark:bg-zinc-900"
	>
		{#if isGuruMode}
			<table class="w-full border-collapse text-xs">
				<thead>
					<tr
						class="border-b border-slate-200/80 bg-slate-50/80 text-left font-semibold text-slate-600 dark:border-zinc-800 dark:bg-zinc-800/80 dark:text-zinc-300"
					>
						<th style="width: 56px; min-width: 44px;" class="px-3 py-2.5">Peringkat</th>
						<th class="w-full px-3 py-2.5" style="min-width: 160px;">Nama Peserta Didik</th>
						<th style="min-width: 92px;" class="px-3 py-2.5 text-right">Formatif (F)</th>
						<th style="min-width: 92px;" class="px-3 py-2.5 text-right">Sumatif (S)</th
						>{#if hasUts}<th class="min-w-24 px-3 py-2.5 text-right">STS / UTS</th>{/if}
						<th style="min-width: 96px;" class="px-3 py-2.5 text-right">Sumatif AS</th>
						<th style="min-width: 112px;" class="px-3 py-2.5 text-right">Nilai Akhir</th>
						<th style="min-width: 116px;" class="px-3 py-2.5 text-center">Status</th>
					</tr>
				</thead>
				<tbody class="divide-y divide-slate-100 dark:divide-zinc-800/80">
					{#if hasRows}
						{#each guruNilaiList as murid (murid.id)}
							{@const hasRevisi = murid.nilaiRevisi != null}
							<tr class="transition-colors hover:bg-slate-50/80 dark:hover:bg-zinc-800/40">
								<td
									class="px-3 py-2.5 font-semibold text-slate-700 tabular-nums dark:text-zinc-300"
								>
									{murid.peringkat}
								</td>
								<td class="px-3 py-2.5 font-medium text-slate-900 dark:text-zinc-100">
									<div>
										{@html searchQueryMarker(data.page.search, formatNamaPeserta(murid.nama))}
									</div>
									{#if murid.agamaLabel}
										<div class="text-[10px] font-normal text-slate-500 dark:text-zinc-400">
											{murid.agamaLabel}
										</div>
									{/if}
								</td>
								<td
									class="px-3 py-2.5 text-right font-mono text-slate-700 tabular-nums dark:text-zinc-300"
								>
									{@html formatScore(murid.naLingkup)}
								</td>
								<td
									class="px-3 py-2.5 text-right font-mono text-slate-700 tabular-nums dark:text-zinc-300"
								>
									{@html formatScore(murid.sts)}
								</td>{#if hasUts}<td class="px-3 py-2.5 text-right tabular-nums"
										>{@html formatScore(murid.nilaiUts ?? null)}</td
									>{/if}
								<td
									class="px-3 py-2.5 text-right font-mono text-slate-700 tabular-nums dark:text-zinc-300"
								>
									{@html formatScore(murid.sas)}
								</td>
								<td class="px-3 py-2.5 text-right font-mono font-bold tabular-nums">
									<div class="inline-flex items-center justify-end gap-1.5">
										{#if hasRevisi && murid.nilaiAkhirAsli != null}
											<span
												class="text-[11px] font-normal text-slate-400 line-through dark:text-zinc-500"
											>
												{@html formatScore(murid.nilaiAkhirAsli)}
											</span>
										{/if}
										<span
											class={murid.nilaiAkhir == null
												? 'text-slate-400 dark:text-zinc-500'
												: murid.tuntas
													? 'text-teal-700 dark:text-teal-300'
													: 'text-amber-700 dark:text-amber-300'}
										>
											{@html formatScore(murid.nilaiAkhir)}
										</span>
										{#if hasRevisi}
											<span
												class="rounded bg-blue-50 px-1 py-0.5 text-[10px] font-semibold text-blue-700 dark:bg-blue-950/60 dark:text-blue-300"
											>
												Revisi
											</span>
										{/if}
									</div>
								</td>
								<td class="px-3 py-2.5 text-center">
									{#if murid.tuntas === true}
										<span
											class="inline-flex rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300"
										>
											Tuntas
										</span>
									{:else if murid.tuntas === false}
										<span
											class="inline-flex rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-700 dark:bg-amber-950/50 dark:text-amber-300"
										>
											Belum Tuntas
										</span>
									{:else}
										<span
											class="inline-flex rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-500 dark:bg-zinc-800 dark:text-zinc-400"
										>
											Belum Dinilai
										</span>
									{/if}
								</td>
							</tr>
						{/each}
					{:else}
						<tr>
							<td
								class="p-8 text-center text-xs italic text-slate-500 dark:text-zinc-400"
								colspan={hasUts ? 8 : 7}
							>
								{#if mapelList.length === 0}
									Belum ada mata pelajaran yang diampu pada kelas ini.
								{:else}
									Belum ada data nilai akhir untuk mata pelajaran ini.
								{/if}
							</td>
						</tr>
					{/if}
				</tbody>
			</table>
		{:else}
			<table class="w-full border-collapse text-xs">
				<thead>
					<tr
						class="border-b border-slate-200/80 bg-slate-50/80 text-left font-semibold text-slate-600 dark:border-zinc-800 dark:bg-zinc-800/80 dark:text-zinc-300"
					>
						<th style="width: 56px; min-width: 44px;" class="px-3 py-2.5">Peringkat</th>
						<th class="w-full px-3 py-2.5" style="min-width: 140px;">Nama</th>
						<th style="min-width: 150px;" class="px-3 py-2.5">Rata-rata Intrakurikuler</th>
						<th style="min-width: 130px;" class="px-3 py-2.5">Rata-rata Kokurikuler</th>
						<th style="min-width: 130px;" class="px-3 py-2.5">Rata-rata Ekstrakurikuler</th>
					</tr>
				</thead>
				<tbody class="divide-y divide-slate-100 dark:divide-zinc-800/80">
					{#if hasRows}
						{#each daftarNilai as murid (murid.id)}
							{@const namaPeserta = formatNamaPeserta(murid.nama)}
							<tr class="transition-colors hover:bg-slate-50/80 dark:hover:bg-zinc-800/40">
								<td
									class="px-3 py-2.5 font-semibold tabular-nums text-slate-700 dark:text-zinc-300"
								>
									{murid.peringkat}
								</td>
								<td class="px-3 py-2.5 font-medium text-slate-900 dark:text-zinc-100">
									{@html searchQueryMarker(data.page.search, namaPeserta)}
								</td>
								<td class="px-3 py-2.5">
									<a
										class="inline-flex h-8 items-center gap-2.5 rounded-xl border border-slate-200 bg-slate-50/80 px-3 text-xs font-semibold whitespace-nowrap text-slate-800 transition-colors hover:border-blue-200 hover:bg-blue-50/60 hover:text-blue-700 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:border-blue-800 dark:hover:bg-blue-950/40 dark:hover:text-blue-300"
										title={`Lihat nilai akhir ${namaPeserta}`}
										href={murid.detailHref}
									>
										<Icon name="eye" class="h-3.5 w-3.5 shrink-0" />
										<span class="tabular-nums">{@html formatScore(murid.nilaiRataRata)}</span>
										<span class="font-normal text-slate-500 tabular-nums dark:text-zinc-400">
											{murid.jumlahMapelDinilai}{#if murid.totalMapelRelevan}&nbsp;/&nbsp;{murid.totalMapelRelevan}{/if}
										</span>
									</a>
								</td>
								<td class="px-3 py-2.5">
									<a
										class="inline-flex h-8 items-center gap-2.5 rounded-xl border border-slate-200 bg-slate-50/80 px-3 text-xs font-semibold whitespace-nowrap text-slate-800 transition-colors hover:border-blue-200 hover:bg-blue-50/60 hover:text-blue-700 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:border-blue-800 dark:hover:bg-blue-950/40 dark:hover:text-blue-300"
										title={`Lihat nilai akhir kokurikuler ${namaPeserta}`}
										href={murid.kokDetailHref ??
											`/nilai-akhir/nilai-kokurikuler?murid_id=${murid.id}`}
									>
										<Icon name="eye" class="h-3.5 w-3.5 shrink-0" />
										<span class="whitespace-nowrap">{murid.kriteriaKokurikuler ?? '-'}</span>
										<span class="font-normal text-slate-500 tabular-nums dark:text-zinc-400">
											{murid.jumlahKokurikulerDinilai}{#if murid.totalKokurikulerRelevan}&nbsp;/&nbsp;{murid.totalKokurikulerRelevan}{/if}
										</span>
									</a>
								</td>
								<td class="px-3 py-2.5">
									<a
										class="inline-flex h-8 items-center gap-2.5 rounded-xl border border-slate-200 bg-slate-50/80 px-3 text-xs font-semibold whitespace-nowrap text-slate-800 transition-colors hover:border-blue-200 hover:bg-blue-50/60 hover:text-blue-700 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:border-blue-800 dark:hover:bg-blue-950/40 dark:hover:text-blue-300"
										title={`Lihat nilai akhir ekstrakurikuler ${namaPeserta}`}
										href={murid.eksDetailHref ?? `/nilai-akhir/nilai-ekstra?murid_id=${murid.id}`}
									>
										<Icon name="eye" class="h-3.5 w-3.5 shrink-0" />
										<span class="whitespace-nowrap">{murid.kriteriaEkstrakurikuler ?? '-'}</span>
										<span class="font-normal text-slate-500 tabular-nums dark:text-zinc-400">
											{murid.jumlahEkstrakurikulerDinilai}{#if murid.totalEkstrakurikulerRelevan}&nbsp;/&nbsp;{murid.totalEkstrakurikulerRelevan}{/if}
										</span>
									</a>
								</td>
							</tr>
						{/each}
					{:else}
						<tr>
							<td
								class="p-8 text-center text-xs italic text-slate-500 dark:text-zinc-400"
								colspan="5"
							>
								Belum ada data nilai akhir untuk ditampilkan.
							</td>
						</tr>
					{/if}
				</tbody>
			</table>
		{/if}
	</div>

	{#if pages.length > 1}
		<div class="mt-4 flex flex-wrap items-center justify-center gap-1">
			{#each pages as pageNumber (pageNumber)}
				<button
					type="button"
					class="inline-flex h-8 min-w-8 items-center justify-center rounded-xl border px-2.5 text-xs font-semibold tabular-nums transition-colors disabled:opacity-60 {pageNumber ===
					currentPage
						? 'border-blue-600 bg-blue-600 text-white dark:border-blue-500 dark:bg-blue-500'
						: 'border-[#7e8b9b] bg-white text-slate-700 hover:bg-slate-50 dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800'}"
					disabled={pageNumber === currentPage && totalPages === 1}
					onclick={() => handlePageClick(pageNumber)}
				>
					{pageNumber}
				</button>
			{/each}
		</div>
	{/if}
</div>

{#if page.state.modal?.name === 'kirim-dapodik'}
	<dialog
		class="modal bg-slate-950/45 backdrop-blur-[2px]"
		onclose={() => history.back()}
		onclick={(e) => {
			const rect = e.currentTarget.querySelector('.modal-box')?.getBoundingClientRect();
			if (
				rect &&
				(e.clientX < rect.left ||
					e.clientX > rect.right ||
					e.clientY < rect.top ||
					e.clientY > rect.bottom)
			) {
				e.currentTarget.close();
			}
		}}
		open
	>
		<div
			class="modal-box flex max-h-[90vh] flex-col rounded-2xl border border-slate-200/80 bg-white p-5 text-slate-900 shadow-2xl sm:w-full sm:max-w-xl dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-100"
		>
			<KirimDapodikPage data={page.state.modal?.data} />
		</div>
		<form method="dialog" class="modal-backdrop bg-transparent">
			<button>close</button>
		</form>
	</dialog>
{/if}
