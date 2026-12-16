<script lang="ts">
	import { formatNamaPeserta } from '$lib/nama-peserta';
	import Icon from '$lib/components/icon.svelte';
	import KelasPickerLokal from '$lib/components/kelas-picker-lokal.svelte';
	import MuridPrintList from './MuridPrintList.svelte';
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
		selectedDocument = $bindable(),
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
		documentOptions = [
			{ value: 'cover', label: 'Cover' },
			{ value: 'biodata', label: 'Biodata' },
			{ value: 'rapor', label: 'Rapor' },
			{ value: 'piagam', label: 'Piagam' }
		],
		onBulkDownload,
		bukuTamuTanggalMulai = $bindable(''),
		bukuTamuTanggalSelesai = $bindable(''),
		downloadDisabled = false,
		downloadLoading = false,
		downloadProgress = '',
		canPublishReports = false,
		canArchiveReports = false,
		jurnalTanggalMulai = $bindable(''),
		jurnalTanggalSelesai = $bindable(''),
		jurnalMapelId = $bindable(''),
		daftarMapelJurnal = [],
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
		selectedDocument: DocumentType;
		selectedTemplate: '1' | '2';
		selectedRaporPeriode?: RaporPeriode;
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
		bukuTamuTanggalMulai?: string;
		bukuTamuTanggalSelesai?: string;
		downloadDisabled?: boolean;
		downloadLoading?: boolean;
		downloadProgress?: string;
		canPublishReports?: boolean;
		canArchiveReports?: boolean;
		jurnalTanggalMulai?: string;
		jurnalTanggalSelesai?: string;
		jurnalMapelId?: string;
		daftarMapelJurnal?: MapelJurnalOption[];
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
	const isRaporSelected = $derived(selectedDocument === 'rapor');
	const canWatermark = $derived(
		[
			'rapor',
			'biodata',
			'rapor-pkl',
			'rapor-program-unggulan',
			'daftar-hadir-rapor',
			'transkrip-nilai',
			'buku-induk'
		].includes(selectedDocument)
	);
	const previewClass =
		'print-preview inline-flex min-h-11 items-center justify-center gap-2 rounded-lg px-2.5 text-[13px] font-semibold text-blue-700 transition hover:bg-blue-50 focus-visible:ring-2 focus-visible:ring-blue-500 dark:text-blue-300 dark:hover:bg-blue-950/50';
	const primary =
		'inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 text-sm font-semibold text-white shadow-xs transition hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-500 disabled:cursor-not-allowed disabled:opacity-50';
	const panel =
		'min-w-0 rounded-2xl border border-slate-200 bg-white shadow-[0_2px_10px_-4px_rgba(15,23,42,0.06)] dark:border-zinc-800 dark:bg-zinc-900';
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

	function buildMuridPreviewHref(entry: MuridData): string {
		const doc = selectedDocument;
		const muridId = entry.id;
		if (doc === 'rapor-pkl') {
			const params = new URLSearchParams();
			const kelompokId =
				entry.pklKelompokId ?? (selectedPklKelompokId ? Number(selectedPklKelompokId) : null);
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
				entry.p5ProjekIds && entry.p5ProjekIds.length > 0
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
				entry.programUnggulanIds && entry.programUnggulanIds.length > 0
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

	const documentLabel = $derived(
		documentOptions.find((option) => option.value === selectedDocument)?.label
	);
	const startDate = $derived(isJurnalMengajar ? jurnalTanggalMulai : bukuTamuTanggalMulai);
	const endDate = $derived(isJurnalMengajar ? jurnalTanggalSelesai : bukuTamuTanggalSelesai);
	const dateError = $derived(
		!startDate || !endDate
			? 'Pilih tanggal mulai dan selesai.'
			: startDate > endDate
				? 'Tanggal selesai harus sama atau setelah tanggal mulai.'
				: ''
	);
	const previewHref = $derived(
		isDaftarHadirRapor
			? hasMurid
				? daftarHadirPreviewHref
				: null
			: dateError
				? null
				: isJurnalMengajar
					? jurnalPreviewHref
					: bukuTamuPreviewHref
	);
	function dateLabel(date: string) {
		return new Date(date + 'T00:00:00').toLocaleDateString('id-ID', {
			day: 'numeric',
			month: 'short',
			year: 'numeric'
		});
	}
	const rows = $derived(
		isPiagamSelected
			? piagamRankingOptions.map(({ muridId, ...item }) => ({ ...item, id: muridId }))
			: daftarMurid
	);
	const emptyMessage = $derived.by(() => {
		switch (selectedDocument) {
			case 'piagam':
				return !kelasId
					? 'Pilih kelas untuk melihat peringkat.'
					: 'Belum ada peringkat untuk kelas ini.';
			case 'rapor-pkl':
				return 'Belum ada anggota PKL untuk pilihan ini.';
			case 'rapor-p5':
				return 'Belum ada peserta projek P5 untuk pilihan ini.';
			case 'rapor-program-unggulan':
				return 'Belum ada peserta program untuk pilihan ini.';
			default:
				return 'Belum ada murid di kelas ini.';
		}
	});
	function downloadAll() {
		if (!isRaporSelected) return onBulkDownload();
		periksaRapor({
			ids: daftarMurid.map((m) => m.id),
			periode: selectedRaporPeriode,
			kelasId,
			label: 'Unduh PDF',
			lanjut: onBulkDownload
		});
	}
</script>

{#snippet caret()}
	<span
		class="pointer-events-none absolute inset-y-0 right-3 flex items-center text-slate-500 dark:text-zinc-400"
		aria-hidden="true"
	>
		<Icon name="down" class="size-4" />
	</span>
{/snippet}

{#snippet periodPicker(value: RaporPeriode, change: (next: RaporPeriode) => void)}
	<fieldset class="min-w-0">
		<legend class="mb-1.5 text-sm font-medium">Periode rapor</legend>
		<div class="grid grid-cols-2 gap-1 rounded-xl bg-slate-100 p-1 dark:bg-zinc-800">
			{#each ['rts', 'ras'] as period (period)}
				<button
					type="button"
					class="min-h-10 rounded-lg px-1 text-[13px] font-semibold transition {value === period
						? 'bg-white text-blue-700 shadow-sm dark:bg-zinc-700 dark:text-blue-300'
						: 'text-slate-600 hover:text-slate-950 dark:text-zinc-400 dark:hover:text-white'}"
					aria-pressed={value === period}
					onclick={() => change(period as RaporPeriode)}
				>
					{period === 'rts' ? 'Tengah' : 'Akhir'} semester
				</button>
			{/each}
		</div>
	</fieldset>
{/snippet}

{#snippet previewLink(murid: MuridData)}
	{@const title =
		'Pratinjau ' + documentLabel + ' untuk ' + formatNamaPeserta(murid.nama) + ' di tab baru'}
	{#if isRaporSelected}
		<form
			method="POST"
			action="/cetak/rapor.pdf"
			target="_blank"
			rel="noopener"
			data-sveltekit-reload
			onsubmit={(event) => {
				event.preventDefault();
				const form = event.currentTarget;
				periksaRapor({
					ids: [murid.id],
					periode: selectedRaporPeriode,
					kelasId,
					label: 'Buka pratinjau',
					lanjut: () => form.submit()
				});
			}}
		>
			<input type="hidden" name="murid_id" value={murid.id} />
			{#each raporOptions as [name, value] (name)}
				<input type="hidden" {name} {value} />
			{/each}
			<button type="submit" class={previewClass} {title} aria-label={title}>
				<Icon name="eye" class="size-[18px]" /><span>Pratinjau</span>
			</button>
		</form>
	{:else}
		<a
			class={previewClass}
			href={buildMuridPreviewHref(murid)}
			target="_blank"
			rel="noopener noreferrer"
			{title}
			aria-label={title}
		>
			<Icon name="eye" class="size-[18px]" /><span>Pratinjau</span>
		</a>
	{/if}
{/snippet}

<div class="@container/print text-slate-900 dark:text-zinc-100">
	<div class="workspace">
		<section aria-label="Pengaturan cetak" class="settings {panel}">
			<h2
				class="settings-title flex items-center gap-2.5 border-b border-slate-200 px-5 py-4 text-base font-semibold tracking-tight dark:border-zinc-800"
			>
				<Icon name="gear" class="size-[18px] text-blue-600 dark:text-blue-400" />Pengaturan cetak
			</h2>
			<div class="fields flex flex-col gap-4 p-4 sm:p-5">
				{#if !isBukuTamu}
					<KelasPickerLokal variant="field" />
				{/if}
				<label
					>Jenis dokumen
					<span class="relative block">
						<select class="app-select" bind:value={selectedDocument}>
							{#each documentOptions as option (option.value)}
								<option value={option.value}>{option.label}</option>
							{/each}
						</select>
						{@render caret()}
					</span>
				</label>
				{#if isRaporSelected}
					{@render periodPicker(selectedRaporPeriode, (next) => (selectedRaporPeriode = next))}
				{:else if isDaftarHadirRapor}
					{@render periodPicker(daftarHadirPeriode, (next) => (daftarHadirPeriode = next))}
					<label>Tanggal pengambilan<input type="date" bind:value={daftarHadirTanggal} /></label>
					<label
						>Nama orang tua atau wali
						<span class="relative block">
							<select class="app-select" bind:value={daftarHadirIsiOrtu}>
								<option value="0">Kosong untuk ditulis tangan</option>
								<option value="1">Isi otomatis</option>
							</select>
							{@render caret()}
						</span>
					</label>
				{:else if isPiagamSelected}
					<label
						>Templat piagam
						<span class="relative block">
							<select class="app-select" bind:value={selectedTemplate}>
								<option value="1">Templat 1</option>
								<option value="2">Templat 2</option>
							</select>
							{@render caret()}
						</span>
					</label>
				{:else if selectedDocument === 'transkrip-nilai'}
					<label
						>Isi transkrip
						<span class="relative block">
							<select class="app-select" bind:value={selectedTranskripMode}>
								<option value="ringkas">Ringkas (nilai akhir)</option>
								<option value="rinci">Rinci (per semester)</option>
							</select>
							{@render caret()}
						</span>
					</label>
					<label
						>Nomor transkrip<input
							type="text"
							bind:value={nomorTranskrip}
							placeholder="Opsional"
						/></label
					>
					<label
						>Tanggal transkrip (opsional)<input type="date" bind:value={tanggalTranskrip} /></label
					>
				{:else if selectedDocument === 'rapor-pkl'}
					<label
						>Kelompok PKL
						<span class="relative block">
							<select class="app-select" bind:value={selectedPklKelompokId}>
								<option value="">Semua kelompok ({pklKelompokOptions.length})</option>
								{#each pklKelompokOptions as item (item.id)}<option value={String(item.id)}
										>{item.label}</option
									>{/each}
							</select>
							{@render caret()}
						</span>
					</label>
				{:else if selectedDocument === 'rapor-p5'}
					<label
						>Projek P5
						<span class="relative block">
							<select class="app-select" bind:value={selectedP5ProjekId}>
								<option value="">Semua projek ({p5ProjekOptions.length})</option>
								{#each p5ProjekOptions as item (item.id)}<option value={String(item.id)}
										>{item.label}</option
									>{/each}
							</select>
							{@render caret()}
						</span>
					</label>
				{:else if selectedDocument === 'rapor-program-unggulan'}
					<label
						>Program unggulan
						<span class="relative block">
							<select class="app-select" bind:value={selectedProgramUnggulanId}>
								<option value="">Semua program ({programUnggulanOptions.length})</option>
								{#each programUnggulanOptions as item (item.id)}<option value={String(item.id)}
										>{item.label}</option
									>{/each}
							</select>
							{@render caret()}
						</span>
					</label>
				{:else if isJurnalMengajar}
					<label
						>Mata pelajaran
						<span class="relative block">
							<select class="app-select" bind:value={jurnalMapelId}>
								<option value="">Semua mata pelajaran</option>
								{#each daftarMapelJurnal as mapel (mapel.id)}
									<option value={String(mapel.id)}
										>{mapel.nama}{!kelasId && mapel.kelasNama
											? ' · ' + mapel.kelasNama
											: ''}{mapel.pengampuNama ? ' · ' + mapel.pengampuNama : ''}</option
									>
								{/each}
							</select>
							{@render caret()}
						</span>
					</label>
					<label>Tanggal mulai<input type="date" bind:value={jurnalTanggalMulai} /></label>
					<label
						>Tanggal selesai<input
							type="date"
							bind:value={jurnalTanggalSelesai}
							min={jurnalTanggalMulai}
						/></label
					>
				{:else if isBukuTamu}
					<label>Tanggal mulai<input type="date" bind:value={bukuTamuTanggalMulai} /></label>
					<label
						>Tanggal selesai<input
							type="date"
							bind:value={bukuTamuTanggalSelesai}
							min={bukuTamuTanggalMulai}
						/></label
					>
				{/if}
				{#if canWatermark || isPiagamSelected}
					<PreviewFooter
						{isPiagamSelected}
						{selectedTemplate}
						{isRaporSelected}
						{canWatermark}
						{tpMode}
						{onToggleFullTP}
						{onSetKriteria}
						{kritCukup}
						{kritBaik}
						{kelasId}
						{showBgLogo}
						{onToggleBgLogo}
						{showPkl}
						{onToggleShowPkl}
					/>
				{/if}
			</div>
		</section>

		<section class="result {panel}" aria-label={documentLabel}>
			{#if isJurnalMengajar || isBukuTamu || isDaftarHadirRapor}
				<div class="space-y-5 p-5 sm:p-6">
					<div class="flex items-center gap-3">
						<span
							class="grid size-11 shrink-0 place-items-center rounded-xl bg-blue-50 text-blue-600 dark:bg-blue-500/15 dark:text-blue-300"
						>
							<Icon name={isDaftarHadirRapor ? 'table' : 'book-open'} class="size-5" />
						</span>
						<h2 class="text-lg leading-snug font-semibold tracking-tight">{documentLabel}</h2>
					</div>
					{#if previewHref}
						<dl
							class="divide-y divide-slate-200 border-y border-slate-200 text-sm dark:divide-zinc-800 dark:border-zinc-800"
						>
							{#if isDaftarHadirRapor}
								<div>
									<dt>Periode</dt>
									<dd>{daftarHadirPeriode === 'ras' ? 'Akhir' : 'Tengah'} semester</dd>
								</div>
								<div>
									<dt>Pengambilan</dt>
									<dd>
										{daftarHadirTanggal ? dateLabel(daftarHadirTanggal) : 'Sesuai jadwal rapor'}
									</dd>
								</div>
								<div>
									<dt>Jumlah murid</dt>
									<dd>{daftarMurid.length}</dd>
								</div>
								<div>
									<dt>Nama orang tua</dt>
									<dd>{daftarHadirIsiOrtu === '1' ? 'Isi otomatis' : 'Tulis tangan'}</dd>
								</div>
							{:else}
								{#if isJurnalMengajar}
									<div>
										<dt>Mata pelajaran</dt>
										<dd>
											{daftarMapelJurnal.find((mapel) => String(mapel.id) === jurnalMapelId)
												?.nama ?? 'Semua mata pelajaran'}
										</dd>
									</div>
								{/if}
								<div>
									<dt>Rentang tanggal</dt>
									<dd>{dateLabel(startDate)} – {dateLabel(endDate)}</dd>
								</div>
							{/if}
						</dl>
						<div class="flex flex-wrap gap-2">
							<a href={previewHref} class={primary} target="_blank" rel="noopener noreferrer"
								><Icon name="eye" class="size-4.5" />Pratinjau PDF</a
							>
							{#if isDaftarHadirRapor}
								<a
									class="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-slate-300 px-4 text-sm font-semibold transition hover:bg-slate-50 dark:border-zinc-700 dark:hover:bg-zinc-800"
									href={daftarHadirDownloadHref}
									download><Icon name="download" class="size-4.5" />Unduh PDF</a
								>
							{/if}
						</div>
					{:else}
						<p role="status" class="text-sm text-slate-600 dark:text-zinc-300">
							{isDaftarHadirRapor ? emptyMessage : dateError}
						</p>
					{/if}
				</div>
			{:else}
				{#snippet downloadButton()}
					<button
						class="bulk {primary}"
						type="button"
						disabled={downloadDisabled}
						aria-disabled={downloadDisabled}
						onclick={downloadAll}
					>
						{#if downloadLoading}<span class="loading loading-spinner loading-sm"></span>Menyiapkan
							PDF{downloadProgress ? ' ' + downloadProgress : '…'}
						{:else}<Icon name="download" class="size-4.5" />Unduh semua ({rows.length}){/if}
					</button>
				{/snippet}
				{#key selectedDocument}
					<MuridPrintList
						{rows}
						{emptyMessage}
						{isPiagamSelected}
						{previewLink}
						{downloadButton}
						bind:searchTerm
						pklLabels={pklKelompokOptions}
					/>
				{/key}
			{/if}
		</section>

		{#if canArchiveReports && isRaporSelected}
			<div class="reports {panel}">
				{#if hasMurid}
					{#key String(kelasId) + '-' + selectedRaporPeriode}
						<PublishPortalReport
							{canPublishReports}
							students={daftarMurid}
							options={raporOptions}
							disabled={downloadLoading}
						/>
					{/key}
				{/if}
				<ArsipRapor />
			</div>
		{/if}
	</div>
</div>

<style>
	.workspace {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: 1rem;
		align-items: start;
	}
	@container print (width >= 49rem) {
		.workspace {
			grid-template-columns: clamp(19rem, 30%, 22rem) minmax(0, 1fr);
			grid-template-rows: auto 1fr;
			gap: 1.25rem;
		}
		.result {
			grid-column: 2;
			grid-row: 1/3;
		}
		.reports {
			grid-column: 1;
		}
	}
	@container print (width < 49rem) {
		.settings-title {
			display: none;
		}
		.fields {
			gap: 0.75rem;
		}
	}
	@container print (35rem <= width < 49rem) {
		.fields {
			display: grid;
			grid-template-columns: repeat(2, minmax(0, 1fr));
			align-items: start;
		}
		.fields > :global(:nth-child(n + 3)),
		.fields > label:only-child {
			grid-column: 1/-1;
		}
	}
	@container print (width < 25rem) {
		.bulk {
			width: 100%;
		}
	}
	@container list (width < 32rem) {
		.print-preview span {
			display: none;
		}
		.print-preview {
			width: 2.75rem;
			background: rgb(59 130 246 / 9%);
			border-radius: 0.75rem;
		}
	}
	.fields > label {
		display: flex;
		flex-direction: column;
		gap: 0.375rem;
		font-size: 0.875rem;
		font-weight: 500;
		line-height: 1.25rem;
	}
	.fields :global(select),
	.fields input {
		width: 100%;
		min-width: 0;
		height: 2.75rem;
		padding: 0 0.75rem;
		font-weight: 500;
		font-size: 0.875rem;
		color: inherit;
		background-color: transparent;
		border: 1px solid #cbd5e1;
		border-radius: 0.6875rem;
		transition:
			border-color 0.15s,
			box-shadow 0.15s;
	}
	.fields :global(select) {
		padding-right: 2.125rem;
		text-overflow: ellipsis;
	}
	:global([data-theme='dark']) .fields :global(select),
	:global([data-theme='dark']) .fields input {
		border-color: #52525b;
		background-color: #18181b;
		color-scheme: dark;
	}
	.fields :global(select:hover),
	.fields input:hover {
		border-color: #94a3b8;
	}
	.fields :global(select:focus),
	.fields input:focus {
		outline: none;
		border-color: #3b82f6;
		box-shadow: 0 0 0 3px rgb(59 130 246 / 14%);
	}
	dl div {
		display: flex;
		flex-wrap: wrap;
		justify-content: space-between;
		gap: 0.375rem 0.75rem;
		padding: 0.875rem 0;
	}
	dt {
		color: #475569;
	}
	:global([data-theme='dark']) dt {
		color: #a1a1aa;
	}
	dd {
		font-weight: 600;
		overflow-wrap: anywhere;
	}
</style>
