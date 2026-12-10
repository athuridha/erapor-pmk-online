<script lang="ts">
	import { enhance } from '$app/forms';
	import { invalidateAll } from '$app/navigation';
	import { page } from '$app/state';
	import Icon from '$lib/components/icon.svelte';
	import PreviewHeader from '$lib/components/cetak/PreviewHeader.svelte';
	import { formatPeriodePkl } from '$lib/components/prakerin/helpers';
	import { toast } from '$lib/components/toast.svelte';
	import { buildPageNumbers } from '$lib/utils/pagination';

	type AnggotaPkl = {
		muridId: number;
		nama: string;
		nis: string | null;
		nisn: string | null;
		sudahDinilai: boolean;
	};

	type KelompokPkl = {
		id: number;
		nama: string;
		kelasNama: string | null;
		fase: string | null;
		perusahaan: string | null;
		lokasi: string | null;
		pembimbing: string | null;
		skPenugasan: string | null;
		tanggalMulai: string | null;
		tanggalSelesai: string | null;
		anggota: AnggotaPkl[];
	};

	type StudentRow = AnggotaPkl & {
		kelompokId: number;
		kelompokNama: string;
		perusahaan: string | null;
		kelasNama: string | null;
	};

	const PER_PAGE = 25;

	let { data } = $props();

	let savingToggle = $state(false);
	let downloadLoading = $state(false);
	let selectedKelompokKey = $state('semua');
	let searchTerm = $state('');
	let currentPage = $state(1);

	// svelte-ignore state_referenced_locally
	let showWatermark = $state<boolean>(data.defaultShowWatermark ?? true);

	const tampilkanPkl = $derived(data.tampilkanPklDiRapor ?? true);
	const academicContext = $derived(data.academicContext ?? null);
	const kelompok = $derived((data.kelompok ?? []) as KelompokPkl[]);

	$effect(() => {
		const queryKelompok = page.url.searchParams.get('kelompok');
		if (!queryKelompok) return;
		if (kelompok.some((item) => String(item.id) === queryKelompok)) {
			selectedKelompokKey = queryKelompok;
		}
	});

	$effect(() => {
		if (
			selectedKelompokKey !== 'semua' &&
			!kelompok.some((item) => String(item.id) === selectedKelompokKey)
		) {
			selectedKelompokKey = 'semua';
		}
	});

	const selectedKelompok = $derived(
		selectedKelompokKey === 'semua'
			? null
			: (kelompok.find((item) => String(item.id) === selectedKelompokKey) ?? null)
	);

	const scopedRows = $derived.by<StudentRow[]>(() => {
		const source = selectedKelompok ? [selectedKelompok] : kelompok;
		const rows: StudentRow[] = [];
		for (const group of source) {
			for (const member of group.anggota) {
				rows.push({
					...member,
					kelompokId: group.id,
					kelompokNama: group.nama,
					perusahaan: group.perusahaan,
					kelasNama: group.kelasNama
				});
			}
		}
		return rows.sort((a, b) => a.nama.localeCompare(b.nama, 'id'));
	});

	const filteredRows = $derived.by(() => {
		const q = searchTerm.trim().toLowerCase();
		if (!q) return scopedRows;
		return scopedRows.filter((row) =>
			[row.nama, row.nisn ?? '', row.nis ?? '', row.kelompokNama, row.perusahaan ?? '']
				.join(' ')
				.toLowerCase()
				.includes(q)
		);
	});

	const totalPages = $derived(Math.max(1, Math.ceil(filteredRows.length / PER_PAGE)));

	$effect(() => {
		if (currentPage > totalPages) {
			currentPage = totalPages;
		}
	});

	const paginatedRows = $derived.by(() => {
		const start = (currentPage - 1) * PER_PAGE;
		return filteredRows.slice(start, start + PER_PAGE);
	});

	const pageNumbers = $derived(buildPageNumbers(currentPage, totalPages));

	const scopedDinilaiCount = $derived(scopedRows.filter((row) => row.sudahDinilai).length);

	const downloadDisabled = $derived(!data.authorized || scopedRows.length === 0 || downloadLoading);

	function pdfUrl(kelompokId: number, muridId?: number) {
		const params = new URLSearchParams({
			kelompok: String(kelompokId),
			bg_logo: showWatermark ? '1' : '0'
		});
		if (muridId) params.set('murid', String(muridId));
		return `/cetak/rapor-pkl.pdf?${params}`;
	}

	function buildBulkPdfUrl() {
		const params = new URLSearchParams({
			bg_logo: showWatermark ? '1' : '0'
		});
		if (selectedKelompok) {
			params.set('kelompok', String(selectedKelompok.id));
		} else if (kelompok.length === 1) {
			params.set('kelompok', String(kelompok[0].id));
		} else {
			params.set('semua', '1');
			if (data.kelasId != null) {
				params.set('kelas_id', String(data.kelasId));
			}
		}
		return `/cetak/rapor-pkl.pdf?${params}`;
	}

	async function handleDownloadSemua() {
		if (downloadDisabled) return;
		downloadLoading = true;
		try {
			const res = await fetch(buildBulkPdfUrl());
			if (!res.ok) {
				const errBody = await res.json().catch(() => ({}));
				throw new Error(errBody?.message || 'Gagal membuat PDF Rapor PKL.');
			}
			const blob = await res.blob();
			const scopeName = selectedKelompok
				? selectedKelompok.nama.replace(/\s+/g, '_')
				: (data.kelasAktifLabel || 'Semua-Kelas').replace(/\s+/g, '_');
			const filename = `Rapor-PKL-${scopeName}-${scopedRows.length}murid.pdf`;
			const blobUrl = URL.createObjectURL(blob);
			const link = document.createElement('a');
			link.href = blobUrl;
			link.download = filename;
			link.click();
			URL.revokeObjectURL(blobUrl);
			toast('PDF Rapor PKL berhasil dibuat!', 'success');
		} catch (err) {
			const message = err instanceof Error ? err.message : 'Gagal membuat PDF Rapor PKL.';
			toast(message, 'error');
		} finally {
			downloadLoading = false;
		}
	}
</script>

<div
	class="rounded-2xl border border-slate-200/75 bg-white p-4 shadow-[0_2px_10px_-4px_rgba(15,23,42,0.06)] sm:p-5 dark:border-zinc-800 dark:bg-zinc-900"
>
	<PreviewHeader
		headingTitle="Cetak - Rapor PKL"
		kelasAktifLabel={data.kelasAktifLabel ?? 'Semua Kelas'}
		{academicContext}
	/>

	{#if !data.authorized}
		<div
			role="alert"
			class="flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-3 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200"
		>
			<span aria-hidden="true"><Icon name="lock" class="h-4 w-4 shrink-0" /></span>
			<span>Anda tidak memiliki izin untuk mencetak Rapor PKL.</span>
		</div>
	{:else}
		<div class="flex flex-col gap-4">
			<!-- Baris 1: Pemilih Kelompok + Tombol Unduh Semua -->
			<div class="flex flex-col gap-2 sm:flex-row sm:items-end">
				<div class="relative flex min-w-0 flex-1 items-center">
					<label for="pkl-cetak-kelompok" class="sr-only">Pilih kelompok PKL</label>
					<select
						id="pkl-cetak-kelompok"
						class="h-11 w-full appearance-none truncate rounded-xl border border-[#7e8b9b] bg-white pr-8 pl-3 text-xs font-medium text-slate-900 transition-colors focus:border-blue-600 focus:outline-none sm:h-9 dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:border-blue-400"
						value={selectedKelompokKey}
						onchange={(e) => {
							selectedKelompokKey = e.currentTarget.value;
							currentPage = 1;
						}}
						title="Filter daftar murid berdasarkan kelompok PKL"
					>
						<option value="semua">
							Semua Kelompok ({kelompok.length} kelompok)
						</option>
						{#each kelompok as item (item.id)}
							<option value={String(item.id)}>
								{item.nama}{item.perusahaan ? ` - ${item.perusahaan}` : ''}{!data.kelasId &&
								item.kelasNama
									? ` (${item.kelasNama})`
									: ''}
							</option>
						{/each}
					</select>
					<span
						aria-hidden="true"
						class="pointer-events-none absolute right-2.5 flex items-center text-slate-500 dark:text-zinc-400"
					>
						<Icon name="down" class="h-3.5 w-3.5" />
					</span>
				</div>

				<button
					type="button"
					class="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl border border-[#7e8b9b] bg-white px-3.5 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:cursor-not-allowed disabled:opacity-50 max-sm:w-full sm:min-h-9 dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800"
					disabled={downloadDisabled}
					aria-disabled={downloadDisabled}
					onclick={handleDownloadSemua}
					title={scopedRows.length === 0
						? 'Belum ada murid di kelompok terpilih'
						: 'Unduh PDF Rapor PKL semua murid yang ditampilkan'}
				>
					{#if downloadLoading}
						<span class="loading loading-spinner loading-xs" aria-hidden="true"></span>
						<span>Membuat PDF...</span>
					{:else}
						<span aria-hidden="true"><Icon name="download" class="h-4 w-4" /></span>
						<span>Semua</span>
					{/if}
				</button>
			</div>

			<!-- Baris 2: Ringkasan + Toggle Watermark & Nilai PKL di Rapor -->
			<div class="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
				<div class="min-w-0 text-xs text-slate-600 dark:text-zinc-400">
					<p>
						Terdapat <strong class="font-semibold text-slate-900 tabular-nums dark:text-zinc-100"
							>{scopedRows.length}</strong
						>
						murid{selectedKelompok
							? ` di ${selectedKelompok.nama}`
							: ` dari ${kelompok.length} kelompok`}
						({scopedDinilaiCount} sudah dinilai, {data.jumlahAspek} tujuan pembelajaran). Preview dokumen
						PDF dapat dibuka per murid atau diunduh sekaligus.
					</p>
					{#if selectedKelompok}
						<p class="mt-1 text-[11px] text-slate-600 dark:text-zinc-400">
							Tempat: <span class="font-medium text-slate-800 dark:text-zinc-200"
								>{selectedKelompok.perusahaan ?? '-'}</span
							>
							· Pembimbing:
							<span class="font-medium text-slate-800 dark:text-zinc-200"
								>{selectedKelompok.pembimbing ?? '-'}</span
							>
							· Periode:
							<span class="font-medium text-slate-800 dark:text-zinc-200"
								>{formatPeriodePkl(
									selectedKelompok.tanggalMulai,
									selectedKelompok.tanggalSelesai
								)}</span
							>
						</p>
					{/if}
				</div>

				<div class="flex flex-wrap items-center gap-2 shrink-0">
					<button
						type="button"
						class={`inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-semibold whitespace-nowrap transition-colors focus-visible:outline-2 focus-visible:outline-blue-600 ${
							showWatermark
								? 'border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200'
								: 'border-[#7e8b9b] bg-white text-slate-700 hover:bg-slate-50 dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800'
						}`}
						aria-pressed={showWatermark}
						title={showWatermark
							? 'Nonaktifkan watermark logo pada Rapor PKL'
							: 'Aktifkan watermark logo pada Rapor PKL'}
						onclick={() => (showWatermark = !showWatermark)}
					>
						{showWatermark ? 'Watermark: Aktif' : 'Watermark: Mati'}
					</button>

					{#if data.canConfigureRaporPkl}
						<form
							method="POST"
							action="?/togglePklDiRapor"
							use:enhance={() => {
								savingToggle = true;
								return async ({ result }) => {
									savingToggle = false;
									if (result.type === 'success') {
										await invalidateAll();
										const msg =
											(result.data as { message?: string } | undefined)?.message ??
											'Pengaturan nilai PKL di rapor diperbarui.';
										toast(msg, 'success');
									} else if (result.type === 'failure') {
										const msg =
											(result.data as { fail?: string } | undefined)?.fail ??
											'Gagal mengubah pengaturan nilai PKL.';
										toast(msg, 'error');
									}
								};
							}}
						>
							<input type="hidden" name="tampilkanPkl" value={tampilkanPkl ? '0' : '1'} />
							<button
								type="submit"
								aria-pressed={tampilkanPkl}
								disabled={savingToggle}
								title="Tampilkan atau sembunyikan tabel nilai PKL di rapor semester reguler"
								class={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-semibold whitespace-nowrap transition-colors focus-visible:outline-2 focus-visible:outline-blue-600 disabled:opacity-50 ${
									tampilkanPkl
										? 'border-blue-600 bg-blue-600 text-white hover:bg-blue-700'
										: 'border-[#7e8b9b] bg-white text-slate-800 hover:bg-slate-50 dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800'
								}`}
							>
								{#if savingToggle}
									<span class="loading loading-spinner loading-xs" aria-hidden="true"></span>
									<span>Menyimpan...</span>
								{:else}
									<span aria-hidden="true">
										<Icon name={tampilkanPkl ? 'eye' : 'eye-off'} class="h-3.5 w-3.5" />
									</span>
									<span>{tampilkanPkl ? 'Di Rapor Reguler: Aktif' : 'Di Rapor Reguler: Mati'}</span>
								{/if}
							</button>
						</form>
					{:else}
						<span
							class={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-semibold whitespace-nowrap ${
								tampilkanPkl
									? 'border-blue-200 bg-blue-50 text-blue-800 dark:border-blue-900/60 dark:bg-blue-950/50 dark:text-blue-200'
									: 'border-slate-200 bg-slate-100 text-slate-700 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-300'
							}`}
						>
							<span aria-hidden="true">
								<Icon name={tampilkanPkl ? 'eye' : 'eye-off'} class="h-3.5 w-3.5" />
							</span>
							<span>{tampilkanPkl ? 'Di Rapor Reguler: Aktif' : 'Khusus Rapor PKL'}</span>
						</span>
					{/if}
				</div>
			</div>

			{#if kelompok.length === 0}
				<div
					class="flex flex-col items-center justify-center rounded-2xl border border-dashed border-slate-300 bg-slate-50/70 px-6 py-10 text-center dark:border-zinc-700 dark:bg-zinc-950/50"
				>
					<p class="text-sm font-bold text-slate-900 dark:text-zinc-100">
						Belum ada kelompok PKL untuk {data.kelasAktifLabel ?? 'kelas ini'}
					</p>
					<p class="mt-1 max-w-md text-xs text-slate-600 dark:text-zinc-400">
						Buat kelompok dan tempatkan peserta PKL di menu PKL (Prakerin) terlebih dahulu.
					</p>
					<a
						href="/prakerin"
						class="mt-4 inline-flex min-h-10 items-center gap-1.5 rounded-xl bg-blue-600 px-4 text-xs font-semibold text-white hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-blue-600 sm:min-h-9"
					>
						<span>Kelola Kelompok PKL</span>
					</a>
				</div>
			{:else if scopedRows.length === 0}
				<div
					class="flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-3 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200"
				>
					<span aria-hidden="true"><Icon name="alert" class="h-4 w-4 shrink-0" /></span>
					<span
						>Belum ada murid di kelompok ini. Tambahkan anggota di menu PKL terlebih dahulu.</span
					>
				</div>
			{:else}
				<!-- Baris 3: Pencarian -->
				<div class="relative flex items-center">
					<label for="pkl-cetak-search" class="sr-only">Cari nama murid, NISN, atau kelompok</label>
					<span
						aria-hidden="true"
						class="pointer-events-none absolute left-3 flex items-center text-slate-500 dark:text-zinc-400"
					>
						<Icon name="search" class="h-4 w-4" />
					</span>
					<input
						id="pkl-cetak-search"
						type="search"
						class="h-11 w-full rounded-xl border border-[#7e8b9b] bg-white pr-3 pl-9 text-xs text-slate-900 transition-colors placeholder:text-slate-500 focus:border-blue-600 focus:outline-none sm:h-9 dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100 dark:placeholder:text-zinc-400 dark:focus:border-blue-400"
						value={searchTerm}
						placeholder="Cari nama murid atau kelompok..."
						oninput={(e) => {
							searchTerm = e.currentTarget.value;
							currentPage = 1;
						}}
						autocomplete="off"
					/>
				</div>

				{#if filteredRows.length === 0}
					<div
						class="flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-3 text-xs text-slate-700 dark:border-zinc-800 dark:bg-zinc-800/70 dark:text-zinc-300"
					>
						<span aria-hidden="true">
							<Icon name="info" class="h-4 w-4 shrink-0 text-blue-600 dark:text-blue-400" />
						</span>
						<span>Tidak ada murid yang cocok dengan pencarian.</span>
					</div>
				{:else}
					<!-- Kartu Mobile (< md) -->
					<div class="space-y-2.5 md:hidden">
						{#each paginatedRows as row, idx (`${row.kelompokId}-${row.muridId}`)}
							<article
								class="rounded-2xl border border-slate-200/80 bg-slate-50/55 p-3.5 dark:border-zinc-800 dark:bg-zinc-950/50"
							>
								<div class="flex items-start justify-between gap-2">
									<div class="min-w-0">
										<p class="text-xs font-bold text-slate-900 dark:text-zinc-100">
											{(currentPage - 1) * PER_PAGE + idx + 1}. {row.nama}
										</p>
										<p
											class="mt-0.5 font-mono text-[11px] text-slate-600 tabular-nums dark:text-zinc-400"
										>
											NISN: {row.nisn ?? row.nis ?? '-'}
										</p>
										<p
											class="mt-1 leading-snug break-words text-[11px] text-slate-600 dark:text-zinc-400"
										>
											{row.kelompokNama}{row.perusahaan ? ` - ${row.perusahaan}` : ''}
										</p>
									</div>
									<span
										class={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
											row.sudahDinilai
												? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/50 dark:text-emerald-300'
												: 'border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/50 dark:text-amber-300'
										}`}
									>
										{row.sudahDinilai ? 'Sudah dinilai' : 'Belum dinilai'}
									</span>
								</div>

								<a
									href={pdfUrl(row.kelompokId, row.muridId)}
									target="_blank"
									rel="noopener noreferrer"
									class="mt-3 inline-flex min-h-11 w-full items-center justify-center gap-1.5 rounded-xl bg-blue-600 px-3 text-xs font-semibold text-white transition-colors hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
								>
									<span aria-hidden="true"><Icon name="eye" class="h-3.5 w-3.5" /></span>
									<span>Preview</span>
								</a>
							</article>
						{/each}
					</div>

					<!-- Tabel Desktop (>= md) -->
					<div
						class="hidden overflow-x-auto rounded-2xl border border-slate-200/80 bg-white md:block dark:border-zinc-800 dark:bg-zinc-900"
					>
						<table class="w-full border-collapse text-xs">
							<thead>
								<tr
									class="border-b border-slate-200/80 bg-slate-50/75 text-left font-semibold text-slate-700 dark:border-zinc-800 dark:bg-zinc-800/60 dark:text-zinc-300"
								>
									<th class="px-3 py-2.5" style="width: 50px; min-width: 40px;">No</th>
									<th class="px-3 py-2.5" style="min-width: 180px;">Nama</th>
									{#if !selectedKelompok}
										<th class="px-3 py-2.5" style="min-width: 170px;">Kelompok / Tempat PKL</th>
									{/if}
									<th class="px-3 py-2.5" style="min-width: 110px;">NISN</th>
									<th class="px-3 py-2.5" style="min-width: 115px;">Status Nilai</th>
									<th class="px-3 py-2.5 text-center" style="width: 130px; min-width: 120px;"
										>Aksi</th
									>
								</tr>
							</thead>
							<tbody class="divide-y divide-slate-200/70 dark:divide-zinc-800">
								{#each paginatedRows as row, i (`${row.kelompokId}-${row.muridId}`)}
									<tr class="hover:bg-slate-50/80 dark:hover:bg-zinc-800/40">
										<td class="px-3 py-2.5 text-slate-600 tabular-nums dark:text-zinc-400">
											{(currentPage - 1) * PER_PAGE + i + 1}
										</td>
										<td class="px-3 py-2.5 font-medium text-slate-900 dark:text-zinc-100">
											{row.nama}
										</td>
										{#if !selectedKelompok}
											<td class="px-3 py-2.5 text-slate-700 dark:text-zinc-300">
												<div class="font-medium text-slate-800 dark:text-zinc-200">
													{row.kelompokNama}
												</div>
												{#if row.perusahaan}
													<div class="text-[11px] text-slate-600 dark:text-zinc-400">
														{row.perusahaan}
													</div>
												{/if}
											</td>
										{/if}
										<td
											class="px-3 py-2.5 font-mono text-slate-700 tabular-nums dark:text-zinc-300"
										>
											{row.nisn ?? row.nis ?? '-'}
										</td>
										<td class="px-3 py-2.5">
											{#if row.sudahDinilai}
												<span
													class="inline-flex items-center rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/50 dark:text-emerald-300"
												>
													Sudah dinilai
												</span>
											{:else}
												<span
													class="inline-flex items-center rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/50 dark:text-amber-300"
												>
													Belum dinilai
												</span>
											{/if}
										</td>
										<td class="px-3 py-2.5 text-center">
											<a
												href={pdfUrl(row.kelompokId, row.muridId)}
												target="_blank"
												rel="noopener noreferrer"
												class="inline-flex h-8 items-center gap-1.5 rounded-xl bg-blue-600 px-3 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
												title={`Buka preview Rapor PKL untuk ${row.nama} di tab baru`}
											>
												<span aria-hidden="true"><Icon name="eye" class="h-3.5 w-3.5" /></span>
												<span>Preview</span>
											</a>
										</td>
									</tr>
								{/each}
							</tbody>
						</table>
					</div>

					{#if totalPages > 1}
						<div class="mt-1 flex flex-wrap items-center justify-center gap-1">
							<button
								type="button"
								class="inline-flex h-9 min-w-9 items-center justify-center rounded-lg border border-slate-200 bg-white px-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40 sm:h-8 sm:min-w-8 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800"
								disabled={currentPage <= 1}
								onclick={() => (currentPage = currentPage - 1)}
								aria-label="Halaman sebelumnya"
							>
								&laquo;
							</button>
							{#each pageNumbers as nomor, index (index)}
								{#if nomor === '…'}
									<span
										class="inline-flex h-9 min-w-9 items-center justify-center text-xs text-slate-500 sm:h-8 sm:min-w-8 dark:text-zinc-400"
										>…</span
									>
								{:else}
									<button
										type="button"
										class={`inline-flex h-9 min-w-9 items-center justify-center rounded-lg border px-2 text-xs font-semibold tabular-nums transition-colors sm:h-8 sm:min-w-8 ${
											nomor === currentPage
												? 'border-blue-600 bg-blue-600 text-white'
												: 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800'
										}`}
										onclick={() => (currentPage = nomor)}
										aria-current={nomor === currentPage ? 'page' : undefined}
									>
										{nomor}
									</button>
								{/if}
							{/each}
							<button
								type="button"
								class="inline-flex h-9 min-w-9 items-center justify-center rounded-lg border border-slate-200 bg-white px-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40 sm:h-8 sm:min-w-8 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800"
								disabled={currentPage >= totalPages}
								onclick={() => (currentPage = currentPage + 1)}
								aria-label="Halaman berikutnya"
							>
								&raquo;
							</button>
						</div>
					{/if}
				{/if}
			{/if}
		</div>
	{/if}
</div>
