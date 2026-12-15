<script lang="ts">
	import { formatNamaPeserta } from '$lib/nama-peserta';
	import Icon from '$lib/components/icon.svelte';
	import { onDestroy } from 'svelte';
	import { searchQueryMarker } from '$lib/utils';
	import { buildPageNumbers } from '$lib/utils/pagination';
	import PreviewFooter from './PreviewFooter.svelte';
	import { periksaRapor } from './PeriksaRapor.svelte';
	import ArsipRapor from './ArsipRapor.svelte';
	import PublishPortalReport from './PublishPortalReport.svelte';

	type DocumentType =
		| 'cover'
		| 'biodata'
		| 'rapor'
		| 'daftar-hadir-rapor'
		| 'rapor-pkl'
		| 'rapor-p5'
		| 'rapor-program-unggulan'
		| 'piagam'
		| 'jurnal-mengajar'
		| 'buku-tamu'
		| 'buku-induk'
		| 'transkrip-nilai';
	type RaporPeriode = 'rts' | 'ras';

	type MuridData = {
		id: number;
		nama: string;
		nis?: string | null;
		nisn?: string | null;
		pklKelompokId?: number;
		p5ProjekIds?: number[];
		programUnggulanIds?: number[];
	};

	type PiagamRankingOption = {
		muridId: number;
		nama: string;
		peringkat: number;
		nilaiRataRata: number | null;
	};

	type MapelJurnalOption = {
		id: number;
		nama: string;
		kelasId: number;
		kelasNama: string | null;
		pengampuNama: string | null;
	};

	let {
		selectedDocument = $bindable(''),
		selectedTemplate = $bindable<'1' | '2'>('1'),
		selectedRaporPeriode = $bindable<RaporPeriode>('ras'),
		daftarHadirPeriode = $bindable<'ras' | 'rts'>('ras'),
		daftarHadirTanggal = $bindable(''),
		daftarHadirIsiOrtu = $bindable<'0' | '1'>('0'),
		selectedTranskripMode = $bindable<'ringkas' | 'rinci'>('ringkas'),
		nomorTranskrip = $bindable(''),
		tanggalTranskrip = $bindable(''),
		pklKelompokOptions = [],
		selectedPklKelompokId = $bindable(''),
		p5ProjekOptions = [],
		selectedP5ProjekId = $bindable(''),
		programUnggulanOptions = [],
		selectedProgramUnggulanId = $bindable(''),
		searchTerm = $bindable(''),
		daftarMurid = [],
		piagamRankingOptions = [],
		muridCount: _muridCount = 0,
		documentOptions = [
			{ value: 'cover', label: 'Cover' },
			{ value: 'biodata', label: 'Biodata' },
			{ value: 'rapor', label: 'Rapor' },
			{ value: 'piagam', label: 'Piagam' }
		],
		onBulkDownload,
		onPreviewJurnal = () => {},
		onPreviewBukuTamu = () => {},
		bukuTamuTanggalMulai = $bindable(''),
		bukuTamuTanggalSelesai = $bindable(''),
		downloadDisabled = false,
		downloadLoading = false,
		canPublishReports = false,
		canArchiveReports = false,
		jurnalTanggalMulai = $bindable(''),
		jurnalTanggalSelesai = $bindable(''),
		jurnalMapelId = $bindable(''),
		daftarMapelJurnal = [],
		showTable = true,
		// preview footer props
		isRaporSelected = false,
		isRaporPklSelected = false,
		isBiodataSelected = false,
		isBukuIndukSelected = false,
		isTranskripSelected = false,
		onBgRefresh = () => {},
		onSetKriteria = () => {},
		kritCukup = 85,
		kritBaik = 95,
		tpMode = 'full-desc',
		onToggleFullTP = () => {},
		kelasId = null,
		showBgLogo = false,
		onToggleBgLogo = () => {},
		showPkl = true,
		onToggleShowPkl = () => {}
	}: {
		selectedDocument: DocumentType | '';
		selectedTemplate: '1' | '2';
		selectedRaporPeriode?: RaporPeriode | '';
		daftarHadirPeriode?: 'ras' | 'rts';
		daftarHadirTanggal?: string;
		daftarHadirIsiOrtu?: '0' | '1';
		selectedTranskripMode?: 'ringkas' | 'rinci';
		nomorTranskrip?: string;
		tanggalTranskrip?: string;
		pklKelompokOptions?: Array<{ id: number; label: string }>;
		selectedPklKelompokId?: string;
		p5ProjekOptions?: Array<{ id: number; label: string }>;
		selectedP5ProjekId?: string;
		programUnggulanOptions?: Array<{ id: number; label: string }>;
		selectedProgramUnggulanId?: string;
		searchTerm: string;
		daftarMurid: MuridData[];
		piagamRankingOptions: PiagamRankingOption[];
		documentOptions?: Array<{ value: DocumentType; label: string }>;
		onBulkDownload: () => void;
		onPreviewJurnal?: () => void;
		onPreviewBukuTamu?: () => void;
		bukuTamuTanggalMulai?: string;
		bukuTamuTanggalSelesai?: string;
		downloadDisabled?: boolean;
		downloadLoading?: boolean;
		canPublishReports?: boolean;
		canArchiveReports?: boolean;
		jurnalTanggalMulai?: string;
		jurnalTanggalSelesai?: string;
		jurnalMapelId?: string;
		daftarMapelJurnal?: MapelJurnalOption[];
		showTable?: boolean;
		muridCount?: number;
		isRaporSelected?: boolean;
		isRaporPklSelected?: boolean;
		isBiodataSelected?: boolean;
		isBukuIndukSelected?: boolean;
		isTranskripSelected?: boolean;
		onBgRefresh?: () => void;
		onSetKriteria?: (cukup: number | null, baik: number | null) => void;
		kritCukup?: number;
		kritBaik?: number;
		tpMode?: 'compact' | 'full-desc';
		onToggleFullTP?: (value: 'compact' | 'full-desc') => void;
		kelasId?: string | number | null;
		showBgLogo?: boolean;
		onToggleBgLogo?: (value: boolean) => void;
		showPkl?: boolean;
		onToggleShowPkl?: (value: boolean) => void;
	} = $props();

	const isPiagamSelected = $derived(selectedDocument === 'piagam');
	const isJurnalMengajar = $derived(selectedDocument === 'jurnal-mengajar');
	const isBukuTamu = $derived(selectedDocument === 'buku-tamu');
	const isDaftarHadirRapor = $derived(selectedDocument === 'daftar-hadir-rapor');
	const hasMurid = $derived(daftarMurid.length > 0);
	const hasPiagamRankingOptions = $derived(piagamRankingOptions.length > 0);

	const previewClass =
		'inline-flex h-8 items-center gap-1.5 rounded-xl bg-blue-600 px-3 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-blue-700';
	const raporOptions = $derived.by(() => {
		const params = new URLSearchParams();
		if (kelasId != null && String(kelasId).trim() !== '') params.set('kelas_id', String(kelasId));
		params.set('full_tp', tpMode === 'compact' ? 'compact' : 'desc');
		params.set('krit_cukup', String(kritCukup));
		params.set('krit_baik', String(kritBaik));
		params.set('show_pkl', showPkl ? '1' : '0');
		if (selectedRaporPeriode) params.set('rapor_periode', selectedRaporPeriode);
		if (showBgLogo) params.set('bg_logo', '1');
		return Array.from(params);
	});

	function buildMuridPreviewHref(muridId: number): string {
		const doc = selectedDocument || 'cover';
		if (doc === 'rapor') return '/cetak/rapor.pdf';
		const entry = daftarMurid.find((m) => m.id === muridId);
		if (doc === 'rapor-pkl') {
			const params = new URLSearchParams();
			const kelompokId =
				entry?.pklKelompokId ?? (selectedPklKelompokId ? Number(selectedPklKelompokId) : null);
			if (kelompokId) params.set('kelompok', String(kelompokId));
			params.set('murid', String(muridId));
			if (kelasId != null && String(kelasId).trim() !== '') {
				params.set('kelas_id', String(kelasId));
			}
			params.set('bg_logo', showBgLogo ? '1' : '0');
			return `/cetak/rapor-pkl.pdf?${params.toString()}`;
		}
		if (doc === 'rapor-p5') {
			const params = new URLSearchParams();
			const projekIds =
				entry?.p5ProjekIds && entry.p5ProjekIds.length > 0
					? entry.p5ProjekIds
					: selectedP5ProjekId
						? [Number(selectedP5ProjekId)]
						: p5ProjekOptions.map((p) => p.id);
			params.set('projek', projekIds.join(','));
			params.set('murid', String(muridId));
			return `/cetak/rapor-p5.pdf?${params.toString()}`;
		}
		if (doc === 'rapor-program-unggulan') {
			const params = new URLSearchParams();
			const programIds =
				entry?.programUnggulanIds && entry.programUnggulanIds.length > 0
					? entry.programUnggulanIds
					: selectedProgramUnggulanId
						? [Number(selectedProgramUnggulanId)]
						: programUnggulanOptions.map((p) => p.id);
			params.set('program', programIds.join(','));
			params.set('murid', String(muridId));
			params.set('bg_logo', showBgLogo ? '1' : '0');
			return `/cetak/rapor-program-unggulan.pdf?${params.toString()}`;
		}
		const params = new URLSearchParams();
		params.set('murid_id', String(muridId));
		if (kelasId != null && String(kelasId).trim() !== '') {
			params.set('kelas_id', String(kelasId));
		}
		if (doc === 'piagam') {
			params.set('template', selectedTemplate);
		}
		if (doc === 'transkrip-nilai') {
			params.set('mode', selectedTranskripMode || 'ringkas');
			if (nomorTranskrip.trim()) params.set('nomor_transkrip', nomorTranskrip.trim());
			if (tanggalTranskrip.trim()) params.set('tanggal_transkrip', tanggalTranskrip.trim());
		}
		if (showBgLogo) {
			params.set('bg_logo', '1');
		}
		return `/cetak/${doc}.pdf?${params.toString()}`;
	}

	const jurnalPreviewHref = $derived.by(() => {
		if (!jurnalTanggalMulai || !jurnalTanggalSelesai) return null;
		const params = new URLSearchParams({
			tanggal_mulai: jurnalTanggalMulai,
			tanggal_selesai: jurnalTanggalSelesai
		});
		if (kelasId != null && String(kelasId).trim() !== '') {
			params.set('kelas_id', String(kelasId));
		}
		if (jurnalMapelId) {
			params.set('mapel_id', jurnalMapelId);
		}
		return `/api/pdf/jurnal-mengajar?${params.toString()}`;
	});
	const bukuTamuPreviewHref = $derived(
		bukuTamuTanggalMulai && bukuTamuTanggalSelesai
			? `/api/pdf/buku-tamu?${new URLSearchParams({ tanggal_mulai: bukuTamuTanggalMulai, tanggal_selesai: bukuTamuTanggalSelesai }).toString()}`
			: null
	);
	const daftarHadirQuery = $derived.by(() => {
		const params = new URLSearchParams();
		if (kelasId != null && String(kelasId).trim() !== '') {
			params.set('kelas_id', String(kelasId));
		}
		params.set('periode', daftarHadirPeriode || 'ras');
		if (daftarHadirTanggal.trim()) params.set('tanggal', daftarHadirTanggal.trim());
		params.set('isi_ortu', daftarHadirIsiOrtu || '0');
		params.set('bg_logo', showBgLogo ? '1' : '0');
		return params;
	});
	const daftarHadirPreviewHref = $derived(
		`/cetak/daftar-hadir-rapor.pdf?${daftarHadirQuery.toString()}`
	);
	const daftarHadirDownloadHref = $derived.by(() => {
		const params = new URLSearchParams(daftarHadirQuery);
		params.set('download', '1');
		return `/cetak/daftar-hadir-rapor.pdf?${params.toString()}`;
	});

	const filteredMurid = $derived.by(() => {
		if (!searchTerm.trim()) return daftarMurid;
		const q = searchTerm.trim().toLowerCase();
		return daftarMurid.filter((m) => m.nama.toLowerCase().includes(q));
	});

	let searchTimer: ReturnType<typeof setTimeout> | undefined;
	let localSearch = $state(searchTerm);

	function handleSearchInput(event: Event) {
		const value = (event.currentTarget as HTMLInputElement).value;
		localSearch = value;
		if (searchTimer) clearTimeout(searchTimer);
		searchTimer = setTimeout(() => {
			searchTimer = undefined;
			searchTerm = value;
			currentPage = 1;
		}, 300);
	}

	function submitSearch(event: Event) {
		event.preventDefault();
		if (searchTimer) {
			clearTimeout(searchTimer);
			searchTimer = undefined;
		}
		searchTerm = localSearch;
		currentPage = 1;
	}

	$effect(() => {
		void selectedDocument;
		currentPage = 1;
	});

	onDestroy(() => {
		if (searchTimer) clearTimeout(searchTimer);
	});

	const PER_PAGE = 10;
	let currentPage = $state(1);

	const filteredPiagamOptions = $derived.by(() => {
		if (!searchTerm.trim()) return piagamRankingOptions;
		const q = searchTerm.trim().toLowerCase();
		return piagamRankingOptions.filter((o) => o.nama.toLowerCase().includes(q));
	});

	const showPiagamTable = $derived(isPiagamSelected && hasPiagamRankingOptions);
	const currentItems = $derived(showPiagamTable ? filteredPiagamOptions : filteredMurid);
	const totalPages = $derived(Math.max(1, Math.ceil(currentItems.length / PER_PAGE)));
	const nomorHalaman = $derived(buildPageNumbers(currentPage, totalPages));

	const paginatedMurid = $derived(
		!showPiagamTable
			? (currentItems as MuridData[]).slice((currentPage - 1) * PER_PAGE, currentPage * PER_PAGE)
			: []
	);
	const paginatedPiagam = $derived(
		showPiagamTable
			? (currentItems as PiagamRankingOption[]).slice(
					(currentPage - 1) * PER_PAGE,
					currentPage * PER_PAGE
				)
			: []
	);

	$effect(() => {
		if (currentItems.length > 0 && currentPage > totalPages) {
			currentPage = totalPages;
		}
	});

	function handlePageClick(pageNumber: number) {
		if (pageNumber === currentPage) return;
		currentPage = pageNumber;
	}

	const showMuridTable = $derived(
		!isJurnalMengajar &&
			!isBukuTamu &&
			!isDaftarHadirRapor &&
			selectedDocument &&
			((isPiagamSelected && hasPiagamRankingOptions) || (showTable && hasMurid))
	);
</script>

<div class="flex flex-col gap-4">
	<div class="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-end lg:flex-nowrap">
		<div class="relative flex min-w-0 flex-1 items-center">
			<select
				class="h-9 w-full appearance-none truncate rounded-xl border border-[#7e8b9b] bg-white pr-8 pl-3 text-xs font-medium text-slate-900 transition-colors focus:border-blue-600 focus:outline-none dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:border-blue-400"
				bind:value={selectedDocument}
				title="Pilih dokumen yang ingin dipreview"
			>
				<option value="" disabled selected>Pilih dokumen…</option>
				{#each documentOptions as option (option.value)}
					<option value={option.value}>{option.label}</option>
				{/each}
			</select>
			<span
				aria-hidden="true"
				class="pointer-events-none absolute right-2.5 flex items-center text-slate-500 dark:text-zinc-400"
			>
				<Icon name="down" class="h-3.5 w-3.5" />
			</span>
		</div>
		{#if isPiagamSelected}
			<div class="relative flex min-w-0 flex-1 items-center">
				<select
					class="h-9 w-full appearance-none truncate rounded-xl border border-[#7e8b9b] bg-white pr-8 pl-3 text-xs font-medium text-slate-900 transition-colors focus:border-blue-600 focus:outline-none dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:border-blue-400"
					bind:value={selectedTemplate}
					title="Pilih template piagam"
				>
					<option value="1">Template 1</option>
					<option value="2">Template 2</option>
				</select>
				<span
					aria-hidden="true"
					class="pointer-events-none absolute right-2.5 flex items-center text-slate-500 dark:text-zinc-400"
				>
					<Icon name="down" class="h-3.5 w-3.5" />
				</span>
			</div>
		{/if}
		{#if selectedDocument === 'rapor'}
			<div class="relative flex min-w-0 flex-1 items-center">
				<select
					class="h-9 w-full appearance-none truncate rounded-xl border border-[#7e8b9b] bg-white pr-8 pl-3 text-xs font-medium text-slate-900 transition-colors focus:border-blue-600 focus:outline-none dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:border-blue-400"
					bind:value={selectedRaporPeriode}
					title="Pilih periode rapor"
				>
					<option value="" disabled selected>Pilih periode…</option>
					<option value="ras">Rapor Akhir Semester</option>
					<option value="rts">Rapor Tengah Semester</option>
				</select>
				<span
					aria-hidden="true"
					class="pointer-events-none absolute right-2.5 flex items-center text-slate-500 dark:text-zinc-400"
				>
					<Icon name="down" class="h-3.5 w-3.5" />
				</span>
			</div>
		{/if}
		{#if selectedDocument === 'transkrip-nilai'}
			<div class="relative flex min-w-0 flex-1 items-center">
				<select
					class="h-9 w-full appearance-none truncate rounded-xl border border-[#7e8b9b] bg-white pr-8 pl-3 text-xs font-medium text-slate-900 transition-colors focus:border-blue-600 focus:outline-none dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:border-blue-400"
					bind:value={selectedTranskripMode}
					title="Mode tampilan transkrip"
				>
					<option value="ringkas">Ringkas (Nilai Akhir)</option>
					<option value="rinci">Rinci (Per Semester)</option>
				</select>
				<span
					aria-hidden="true"
					class="pointer-events-none absolute right-2.5 flex items-center text-slate-500 dark:text-zinc-400"
				>
					<Icon name="down" class="h-3.5 w-3.5" />
				</span>
			</div>
			<input
				type="text"
				placeholder="Nomor transkrip (opsional)"
				class="h-9 min-w-[160px] flex-1 rounded-xl border border-[#7e8b9b] bg-white px-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100"
				bind:value={nomorTranskrip}
			/>
			<input
				type="date"
				title="Tanggal transkrip (opsional)"
				class="h-9 min-w-[140px] rounded-xl border border-[#7e8b9b] bg-white px-3 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100"
				bind:value={tanggalTranskrip}
			/>
		{/if}
		{#if selectedDocument === 'rapor-pkl'}
			<div class="relative flex min-w-0 flex-1 items-center">
				<select
					class="h-9 w-full appearance-none truncate rounded-xl border border-[#7e8b9b] bg-white pr-8 pl-3 text-xs font-medium text-slate-900 transition-colors focus:border-blue-600 focus:outline-none dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:border-blue-400"
					bind:value={selectedPklKelompokId}
					title="Filter kelompok PKL"
				>
					<option value="">Semua Kelompok PKL ({pklKelompokOptions.length})</option>
					{#each pklKelompokOptions as kel (kel.id)}
						<option value={String(kel.id)}>{kel.label}</option>
					{/each}
				</select>
				<span
					aria-hidden="true"
					class="pointer-events-none absolute right-2.5 flex items-center text-slate-500 dark:text-zinc-400"
				>
					<Icon name="down" class="h-3.5 w-3.5" />
				</span>
			</div>
		{/if}
		{#if selectedDocument === 'rapor-p5'}
			<div class="relative flex min-w-0 flex-1 items-center">
				<select
					class="h-9 w-full appearance-none truncate rounded-xl border border-[#7e8b9b] bg-white pr-8 pl-3 text-xs font-medium text-slate-900 transition-colors focus:border-blue-600 focus:outline-none dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:border-blue-400"
					bind:value={selectedP5ProjekId}
					title="Filter projek P5"
				>
					<option value="">Semua Projek P5 ({p5ProjekOptions.length})</option>
					{#each p5ProjekOptions as proj (proj.id)}
						<option value={String(proj.id)}>{proj.label}</option>
					{/each}
				</select>
				<span
					aria-hidden="true"
					class="pointer-events-none absolute right-2.5 flex items-center text-slate-500 dark:text-zinc-400"
				>
					<Icon name="down" class="h-3.5 w-3.5" />
				</span>
			</div>
		{/if}
		{#if selectedDocument === 'rapor-program-unggulan'}
			<div class="relative flex min-w-0 flex-1 items-center">
				<select
					class="h-9 w-full appearance-none truncate rounded-xl border border-[#7e8b9b] bg-white pr-8 pl-3 text-xs font-medium text-slate-900 transition-colors focus:border-blue-600 focus:outline-none dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:border-blue-400"
					bind:value={selectedProgramUnggulanId}
					title="Filter program unggulan"
				>
					<option value="">Semua Program Unggulan ({programUnggulanOptions.length})</option>
					{#each programUnggulanOptions as prog (prog.id)}
						<option value={String(prog.id)}>{prog.label}</option>
					{/each}
				</select>
				<span
					aria-hidden="true"
					class="pointer-events-none absolute right-2.5 flex items-center text-slate-500 dark:text-zinc-400"
				>
					<Icon name="down" class="h-3.5 w-3.5" />
				</span>
			</div>
		{/if}
		{#if isJurnalMengajar}
			<label class="flex min-w-0 flex-1 flex-col gap-1 lg:flex-[1.5]">
				<span class="text-xs font-semibold text-slate-600 dark:text-zinc-400">Mata pelajaran</span>
				<div class="relative flex w-full min-w-0 items-center">
					<select
						class="h-11 w-full min-w-0 appearance-none overflow-hidden rounded-xl border border-[#7e8b9b] bg-white pr-11 pl-3 text-xs font-medium text-ellipsis whitespace-nowrap text-slate-900 transition-colors focus:border-blue-600 focus:outline-none sm:h-9 dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:border-blue-400"
						bind:value={jurnalMapelId}
						title="Pilih mata pelajaran jurnal mengajar"
					>
						<option value="">Semua mata pelajaran</option>
						{#each daftarMapelJurnal as mapel (mapel.id)}
							<option value={String(mapel.id)}>
								{mapel.nama}{!kelasId && mapel.kelasNama
									? ` (${mapel.kelasNama})`
									: ''}{mapel.pengampuNama ? ` - ${mapel.pengampuNama}` : ''}
							</option>
						{/each}
					</select>
					<span
						aria-hidden="true"
						class="pointer-events-none absolute top-px right-px bottom-px flex items-center rounded-r-[11px] bg-gradient-to-r from-transparent via-white via-35% to-white pr-2.5 pl-4 text-slate-500 dark:via-zinc-900 dark:to-zinc-900 dark:text-zinc-400"
					>
						<Icon name="down" class="h-3.5 w-3.5" />
					</span>
				</div>
			</label>
			<label class="flex min-w-0 flex-1 flex-col gap-1">
				<span class="text-xs font-semibold text-slate-600 dark:text-zinc-400">Tanggal mulai</span>
				<input
					type="date"
					class="h-11 w-full rounded-xl border border-[#7e8b9b] bg-white px-3 text-xs text-slate-900 transition-colors focus:border-blue-600 focus:outline-none sm:h-9 dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:border-blue-400"
					bind:value={jurnalTanggalMulai}
				/>
			</label>
			<label class="flex min-w-0 flex-1 flex-col gap-1">
				<span class="text-xs font-semibold text-slate-600 dark:text-zinc-400">Tanggal selesai</span>
				<input
					type="date"
					class="h-11 w-full rounded-xl border border-[#7e8b9b] bg-white px-3 text-xs text-slate-900 transition-colors focus:border-blue-600 focus:outline-none sm:h-9 dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:border-blue-400"
					bind:value={jurnalTanggalSelesai}
				/>
			</label>
		{/if}
		{#if isBukuTamu}
			<label class="flex min-w-0 flex-1 flex-col gap-1">
				<span class="text-xs font-semibold text-slate-600 dark:text-zinc-400">Tanggal mulai</span>
				<input
					type="date"
					class="h-9 w-full rounded-xl border border-[#7e8b9b] bg-white px-3 text-xs text-slate-900 transition-colors focus:border-blue-600 focus:outline-none dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:border-blue-400"
					value={bukuTamuTanggalMulai}
					onchange={(e) => {
						bukuTamuTanggalMulai = (e.target as HTMLInputElement).value;
					}}
				/>
			</label>
			<label class="flex min-w-0 flex-1 flex-col gap-1">
				<span class="text-xs font-semibold text-slate-600 dark:text-zinc-400">Tanggal selesai</span>
				<input
					type="date"
					class="h-9 w-full rounded-xl border border-[#7e8b9b] bg-white px-3 text-xs text-slate-900 transition-colors focus:border-blue-600 focus:outline-none dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:border-blue-400"
					value={bukuTamuTanggalSelesai}
					onchange={(e) => {
						bukuTamuTanggalSelesai = (e.target as HTMLInputElement).value;
					}}
				/>
			</label>
		{/if}
		{#if isDaftarHadirRapor}
			<div class="relative flex min-w-0 flex-1 items-center">
				<select
					class="h-9 w-full appearance-none truncate rounded-xl border border-[#7e8b9b] bg-white pr-8 pl-3 text-xs font-medium text-slate-900 transition-colors focus:border-blue-600 focus:outline-none dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:border-blue-400"
					bind:value={daftarHadirPeriode}
					title="Pilih periode rapor"
				>
					<option value="ras">Rapor Akhir Semester</option>
					<option value="rts">Rapor Tengah Semester</option>
				</select>
				<span
					aria-hidden="true"
					class="pointer-events-none absolute right-2.5 flex items-center text-slate-500 dark:text-zinc-400"
				>
					<Icon name="down" class="h-3.5 w-3.5" />
				</span>
			</div>
			<input
				type="date"
				title="Tanggal pengambilan rapor"
				class="h-9 min-w-[140px] rounded-xl border border-[#7e8b9b] bg-white px-3 text-xs text-slate-900 transition-colors focus:border-blue-600 focus:outline-none dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:border-blue-400"
				bind:value={daftarHadirTanggal}
			/>
			<div class="relative flex min-w-0 flex-1 items-center">
				<select
					class="h-9 w-full appearance-none truncate rounded-xl border border-[#7e8b9b] bg-white pr-8 pl-3 text-xs font-medium text-slate-900 transition-colors focus:border-blue-600 focus:outline-none dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:border-blue-400"
					bind:value={daftarHadirIsiOrtu}
					title="Pengisian nama orang tua atau wali"
				>
					<option value="0">Nama Ortu: Kosong (tulis tangan)</option>
					<option value="1">Nama Ortu: Isi otomatis</option>
				</select>
				<span
					aria-hidden="true"
					class="pointer-events-none absolute right-2.5 flex items-center text-slate-500 dark:text-zinc-400"
				>
					<Icon name="down" class="h-3.5 w-3.5" />
				</span>
			</div>
		{/if}

		<div class="flex flex-row gap-2 max-sm:flex-col">
			{#if selectedDocument === 'rapor-pkl'}
				<div class="relative flex min-w-0 flex-1 items-center">
					<select
						class="h-9 w-full appearance-none truncate rounded-xl border border-[#7e8b9b] bg-white pr-8 pl-3 text-xs font-medium text-slate-900 transition-colors focus:border-blue-600 focus:outline-none dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:border-blue-400"
						bind:value={selectedPklKelompokId}
						title="Filter kelompok PKL"
					>
						<option value="">Semua Kelompok PKL ({pklKelompokOptions.length})</option>
						{#each pklKelompokOptions as kel (kel.id)}
							<option value={String(kel.id)}>{kel.label}</option>
						{/each}
					</select>
					<span
						aria-hidden="true"
						class="pointer-events-none absolute right-2.5 flex items-center text-slate-500 dark:text-zinc-400"
					>
						<Icon name="down" class="h-3.5 w-3.5" />
					</span>
				</div>
			{/if}
			{#if selectedDocument === 'rapor-p5'}
				<div class="relative flex min-w-0 flex-1 items-center">
					<select
						class="h-9 w-full appearance-none truncate rounded-xl border border-[#7e8b9b] bg-white pr-8 pl-3 text-xs font-medium text-slate-900 transition-colors focus:border-blue-600 focus:outline-none dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:border-blue-400"
						bind:value={selectedP5ProjekId}
						title="Filter projek P5"
					>
						<option value="">Semua Projek P5 ({p5ProjekOptions.length})</option>
						{#each p5ProjekOptions as proj (proj.id)}
							<option value={String(proj.id)}>{proj.label}</option>
						{/each}
					</select>
					<span
						aria-hidden="true"
						class="pointer-events-none absolute right-2.5 flex items-center text-slate-500 dark:text-zinc-400"
					>
						<Icon name="down" class="h-3.5 w-3.5" />
					</span>
				</div>
			{/if}
			{#if isJurnalMengajar}
				{#if jurnalPreviewHref && !downloadLoading}
					<a
						class="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl bg-blue-600 px-3.5 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-blue-700 max-sm:w-full"
						href={jurnalPreviewHref}
						target="_blank"
						rel="noopener noreferrer"
						title="Buka preview Jurnal Mengajar di tab baru"
					>
						<Icon name="eye" class="h-4 w-4" />
						Preview
					</a>
				{:else}
					<button
						class="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl bg-blue-600 px-3.5 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50 max-sm:w-full"
						type="button"
						disabled={!jurnalTanggalMulai || !jurnalTanggalSelesai || downloadLoading}
						aria-disabled={!jurnalTanggalMulai || !jurnalTanggalSelesai || downloadLoading}
						onclick={onPreviewJurnal}
						title={!jurnalTanggalMulai || !jurnalTanggalSelesai
							? 'Pilih rentang tanggal terlebih dahulu'
							: 'Preview Jurnal Mengajar'}
					>
						{#if downloadLoading}
							<span class="loading loading-spinner loading-sm"></span>
						{:else}
							<Icon name="eye" class="h-4 w-4" />
						{/if}
						Preview
					</button>
				{/if}
			{:else if isBukuTamu}
				{#if bukuTamuPreviewHref && !downloadLoading}
					<a
						class="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl bg-blue-600 px-3.5 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-blue-700 max-sm:w-full"
						href={bukuTamuPreviewHref}
						target="_blank"
						rel="noopener noreferrer"
						title="Buka preview Buku Tamu di tab baru"
					>
						<Icon name="eye" class="h-4 w-4" />
						Preview
					</a>
				{:else}
					<button
						class="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl bg-blue-600 px-3.5 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50 max-sm:w-full"
						type="button"
						disabled={!bukuTamuTanggalMulai || !bukuTamuTanggalSelesai || downloadLoading}
						aria-disabled={!bukuTamuTanggalMulai || !bukuTamuTanggalSelesai || downloadLoading}
						onclick={onPreviewBukuTamu}
						title={!bukuTamuTanggalMulai || !bukuTamuTanggalSelesai
							? 'Pilih rentang tanggal terlebih dahulu'
							: 'Preview Buku Tamu'}
					>
						{#if downloadLoading}
							<span class="loading loading-spinner loading-sm"></span>
						{:else}
							<Icon name="eye" class="h-4 w-4" />
						{/if}
						Preview
					</button>
				{/if}
			{:else if isDaftarHadirRapor}
				{#if hasMurid && !downloadLoading}
					<a
						class="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl bg-blue-600 px-3.5 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-blue-700 max-sm:w-full"
						href={daftarHadirPreviewHref}
						target="_blank"
						rel="noopener noreferrer"
						title="Buka preview Daftar Hadir Pengambilan Rapor di tab baru"
					>
						<Icon name="eye" class="h-4 w-4" />
						Preview
					</a>
					<a
						class="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl border border-[#7e8b9b] bg-white px-3.5 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-50 max-sm:w-full dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800"
						href={daftarHadirDownloadHref}
						download
						title="Unduh PDF Daftar Hadir Pengambilan Rapor"
					>
						<Icon name="download" class="h-4 w-4" />
						Unduh PDF
					</a>
				{:else}
					<button
						class="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl bg-blue-600 px-3.5 text-xs font-semibold text-white shadow-sm disabled:cursor-not-allowed disabled:opacity-50 max-sm:w-full"
						type="button"
						disabled
						aria-disabled="true"
					>
						<Icon name="eye" class="h-4 w-4" />
						Preview
					</button>
					<button
						class="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl border border-[#7e8b9b] bg-white px-3.5 text-xs font-semibold text-slate-800 disabled:cursor-not-allowed disabled:opacity-50 max-sm:w-full dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100"
						type="button"
						disabled
						aria-disabled="true"
					>
						<Icon name="download" class="h-4 w-4" />
						Unduh PDF
					</button>
				{/if}
			{:else}
				<button
					class="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl border border-[#7e8b9b] bg-white px-3.5 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50 max-sm:w-full dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800"
					type="button"
					disabled={downloadDisabled}
					aria-disabled={downloadDisabled}
					onclick={() =>
						selectedDocument === 'rapor'
							? periksaRapor({
									ids: daftarMurid.map((m) => m.id),
									periode: selectedRaporPeriode || 'ras',
									kelasId,
									label: 'Unduh PDF',
									lanjut: onBulkDownload
								})
							: onBulkDownload()}
					title="Download semua murid"
				>
					{#if downloadLoading}
						<span class="loading loading-spinner loading-sm"></span>
					{:else}
						<Icon name="download" class="h-4 w-4" />
					{/if}
					Semua
				</button>
			{/if}
		</div>
	</div>

	<PreviewFooter
		{hasMurid}
		muridCount={daftarMurid.length}
		{isPiagamSelected}
		piagamCount={piagamRankingOptions.length}
		{selectedTemplate}
		{onBgRefresh}
		{isRaporSelected}
		{tpMode}
		{onToggleFullTP}
		{onSetKriteria}
		{kritCukup}
		{kritBaik}
		{kelasId}
		{isBiodataSelected}
		{isRaporPklSelected}
		{isBukuIndukSelected}
		{isTranskripSelected}
		{showBgLogo}
		{onToggleBgLogo}
		{showPkl}
		{onToggleShowPkl}
		{isJurnalMengajar}
		{isBukuTamu}
		{isDaftarHadirRapor}
	/>

	{#if canArchiveReports && isRaporSelected}<ArsipRapor />{/if}
	{#if canArchiveReports && isRaporSelected && selectedRaporPeriode && hasMurid}
		{#key String(kelasId) + '-' + selectedRaporPeriode}
			<PublishPortalReport
				{canPublishReports}
				students={daftarMurid}
				options={raporOptions}
				disabled={downloadLoading}
			/>
		{/key}
	{/if}

	{#if showMuridTable}
		<form
			class="flex flex-col gap-2"
			data-sveltekit-keepfocus
			data-sveltekit-replacestate
			autocomplete="off"
			spellcheck="false"
			onsubmit={submitSearch}
		>
			<div class="relative flex items-center">
				<span
					aria-hidden="true"
					class="pointer-events-none absolute left-3 flex items-center text-slate-500 dark:text-zinc-400"
				>
					<Icon name="search" class="h-4 w-4" />
				</span>
				<input
					type="search"
					name="q"
					class="h-9 w-full rounded-xl border border-[#7e8b9b] bg-white pr-3 pl-9 text-xs text-slate-900 transition-colors placeholder:text-slate-500 focus:border-blue-600 focus:outline-none dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100 dark:placeholder:text-zinc-400 dark:focus:border-blue-400"
					value={localSearch}
					placeholder="Cari nama murid..."
					oninput={handleSearchInput}
					autocomplete="off"
				/>
			</div>
		</form>

		{#if currentItems.length === 0}
			<div
				class="flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-3 text-xs text-slate-700 dark:border-zinc-800 dark:bg-zinc-800/70 dark:text-zinc-300"
			>
				<Icon name="info" class="h-4 w-4 shrink-0 text-blue-600 dark:text-blue-400" />
				<span
					>{isPiagamSelected
						? 'Tidak ada peringkat piagam yang cocok dengan pencarian.'
						: 'Tidak ada murid yang cocok dengan pencarian.'}</span
				>
			</div>
		{:else}
			<div
				class="overflow-x-auto rounded-2xl border border-slate-200/80 bg-white dark:border-zinc-800 dark:bg-zinc-900"
			>
				<table class="w-full border-collapse text-xs">
					<thead>
						<tr
							class="border-b border-slate-200/80 bg-slate-50/75 text-left font-semibold text-slate-700 dark:border-zinc-800 dark:bg-zinc-800/60 dark:text-zinc-300"
						>
							<th class="px-3 py-2.5" style="width: 50px; min-width: 40px;">No</th>
							{#if isPiagamSelected}
								<th class="px-3 py-2.5" style="min-width: 80px;">Peringkat</th>
							{/if}
							<th class="w-full px-3 py-2.5" style="min-width: 160px;">Nama</th>
							{#if isPiagamSelected}
								<th class="px-3 py-2.5" style="min-width: 100px;">Nilai Rata-rata</th>
							{:else}
								<th class="px-3 py-2.5" style="min-width: 100px;">NISN</th>
							{/if}
							<th class="px-3 py-2.5 text-center" style="min-width: 120px;">Aksi</th>
						</tr>
					</thead>
					<tbody class="divide-y divide-slate-200/70 dark:divide-zinc-800">
						{#if isPiagamSelected}
							{#each paginatedPiagam as item, i (item.muridId)}
								{@const namaPeserta = formatNamaPeserta(item.nama)}
								<tr class="hover:bg-slate-50/80 dark:hover:bg-zinc-800/40">
									<td class="px-3 py-2.5 text-slate-600 tabular-nums dark:text-zinc-400"
										>{(currentPage - 1) * PER_PAGE + i + 1}</td
									>
									<td
										class="px-3 py-2.5 font-semibold text-slate-900 tabular-nums dark:text-zinc-100"
										>{item.peringkat}</td
									>
									<td class="px-3 py-2.5 font-medium text-slate-900 dark:text-zinc-100"
										>{@html searchQueryMarker(searchTerm || null, namaPeserta)}</td
									>
									<td class="px-3 py-2.5 text-slate-700 tabular-nums dark:text-zinc-300"
										>{item.nilaiRataRata != null
											? item.nilaiRataRata.toLocaleString('id-ID', {
													minimumFractionDigits: 2,
													maximumFractionDigits: 2
												})
											: '-'}</td
									>
									<td class="px-3 py-2.5 text-center">
										<a
											href={buildMuridPreviewHref(item.muridId)}
											target="_blank"
											rel="noopener noreferrer"
											class={previewClass}
											title="Buka preview piagam untuk {namaPeserta} di tab baru"
										>
											<Icon name="eye" class="h-3.5 w-3.5" />
											Preview
										</a>
									</td>
								</tr>
							{/each}
						{:else}
							{#each paginatedMurid as murid, i (murid.id)}
								{@const namaPeserta = formatNamaPeserta(murid.nama)}
								<tr class="hover:bg-slate-50/80 dark:hover:bg-zinc-800/40">
									<td class="px-3 py-2.5 text-slate-600 tabular-nums dark:text-zinc-400"
										>{(currentPage - 1) * PER_PAGE + i + 1}</td
									>
									<td class="px-3 py-2.5 font-medium text-slate-900 dark:text-zinc-100"
										>{@html searchQueryMarker(searchTerm || null, namaPeserta)}</td
									>
									<td class="px-3 py-2.5 text-slate-700 tabular-nums dark:text-zinc-300"
										>{murid.nisn ?? murid.nis ?? '-'}</td
									>
									<td class="px-3 py-2.5 text-center">
										{#if selectedDocument === 'rapor'}
											<form
												method="POST"
												action="/cetak/rapor.pdf"
												onsubmit={(event) => {
													event.preventDefault();
													const form = event.currentTarget;
													periksaRapor({
														ids: [murid.id],
														periode: selectedRaporPeriode || 'ras',
														kelasId,
														label: 'Buka pratinjau',
														lanjut: () => form.submit()
													});
												}}
												target="_blank"
												rel="noopener"
												data-sveltekit-reload
											>
												<input type="hidden" name="murid_id" value={murid.id} />
												{#each raporOptions as [name, value] (name)}
													<input type="hidden" {name} {value} />
												{/each}
												<button
													type="submit"
													class={previewClass}
													title="Buka preview rapor untuk {namaPeserta} di tab baru"
												>
													<Icon name="eye" class="h-3.5 w-3.5" />
													Preview
												</button>
											</form>
										{:else}
											<a
												href={buildMuridPreviewHref(murid.id)}
												target="_blank"
												rel="noopener noreferrer"
												class={previewClass}
												title="Buka preview dokumen untuk {namaPeserta} di tab baru"
											>
												<Icon name="eye" class="h-3.5 w-3.5" />
												Preview
											</a>
										{/if}
									</td>
								</tr>
							{/each}
						{/if}
					</tbody>
				</table>
			</div>
			{#if totalPages > 1}
				<div class="mt-1 flex flex-wrap items-center justify-center gap-1">
					<button
						type="button"
						class="inline-flex h-8 min-w-8 items-center justify-center rounded-lg border border-slate-200 bg-white px-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800"
						disabled={currentPage <= 1}
						onclick={() => handlePageClick(currentPage - 1)}
						aria-label="Halaman sebelumnya"
					>
						&laquo;
					</button>
					{#each nomorHalaman as nomor, index (index)}
						{#if nomor === '…'}
							<span
								class="inline-flex h-8 min-w-8 items-center justify-center text-xs text-slate-400"
								>…</span
							>
						{:else}
							<button
								type="button"
								class="inline-flex h-8 min-w-8 items-center justify-center rounded-lg border px-2 text-xs font-semibold tabular-nums transition-colors {nomor ===
								currentPage
									? 'border-blue-600 bg-blue-600 text-white'
									: 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800'}"
								onclick={() => handlePageClick(nomor)}
								aria-current={nomor === currentPage ? 'page' : undefined}
							>
								{nomor}
							</button>
						{/if}
					{/each}
					<button
						type="button"
						class="inline-flex h-8 min-w-8 items-center justify-center rounded-lg border border-slate-200 bg-white px-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800"
						disabled={currentPage >= totalPages}
						onclick={() => handlePageClick(currentPage + 1)}
						aria-label="Halaman berikutnya"
					>
						&raquo;
					</button>
				</div>
			{/if}
		{/if}
	{/if}

	{#if !selectedDocument}
		<div
			class="flex items-center gap-2 rounded-xl border border-blue-200/80 bg-blue-50/80 px-3.5 py-3 text-xs text-blue-900 dark:border-blue-900/60 dark:bg-blue-950/40 dark:text-blue-200"
		>
			<Icon name="info" class="h-4 w-4 shrink-0 text-blue-600 dark:text-blue-400" />
			<span>Pilih dokumen terlebih dahulu untuk melihat file yang ingin dicetak.</span>
		</div>
	{:else if (!showTable || isJurnalMengajar || isBukuTamu) && !isPiagamSelected}
		<!-- no table shown for jurnal / buku tamu / presensi guru / laporan tpp -->
	{:else if !hasMurid && !isPiagamSelected}
		<div
			class="flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-3 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200"
		>
			<Icon name="alert" class="h-4 w-4 shrink-0" />
			<span>Belum ada murid di kelas ini. Tambahkan murid terlebih dahulu.</span>
		</div>
	{:else if isPiagamSelected && !hasPiagamRankingOptions}
		<div
			class="flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-3 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200"
		>
			<Icon name="alert" class="h-4 w-4 shrink-0" />
			<span>Belum ada data peringkat piagam untuk kelas ini.</span>
		</div>
	{/if}
</div>
