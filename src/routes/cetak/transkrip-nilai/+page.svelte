<script lang="ts">
	import Icon from '$lib/components/icon.svelte';
	import PreviewHeader from '$lib/components/cetak/PreviewHeader.svelte';
	import { toast } from '$lib/components/toast.svelte';
	import { buildPageNumbers } from '$lib/utils/pagination';

	type MuridRow = {
		id: number;
		nama: string;
		nis: string | null;
		nisn: string | null;
	};

	const PER_PAGE = 25;

	let { data } = $props();

	let searchTerm = $state('');
	let currentPage = $state(1);
	let downloadLoading = $state(false);
	let mode = $state<'ringkas' | 'rinci'>('ringkas');
	let nomorTranskrip = $state('');
	let tanggalTranskrip = $state('');
	// svelte-ignore state_referenced_locally
	let showBgLogo = $state<boolean>(data.defaultShowWatermark ?? true);

	const academicContext = $derived(data.academicContext ?? null);
	const kelasAktifLabel = $derived(data.kelasAktifLabel ?? null);
	const daftarMurid = $derived((data.daftarMurid ?? []) as MuridRow[]);

	const filteredRows = $derived.by(() => {
		const q = searchTerm.trim().toLowerCase();
		if (!q) return daftarMurid;
		return daftarMurid.filter((m) =>
			[m.nama, m.nis ?? '', m.nisn ?? ''].join(' ').toLowerCase().includes(q)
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
	const downloadDisabled = $derived(downloadLoading || filteredRows.length === 0);

	function buildMuridPdfHref(muridId: number): string {
		const params = new URLSearchParams();
		params.set('murid_id', String(muridId));
		if (data.kelasId != null && String(data.kelasId).trim() !== '') {
			params.set('kelas_id', String(data.kelasId));
		}
		params.set('mode', mode);
		if (nomorTranskrip.trim()) params.set('nomor_transkrip', nomorTranskrip.trim());
		if (tanggalTranskrip.trim()) params.set('tanggal_transkrip', tanggalTranskrip.trim());
		if (showBgLogo) params.set('bg_logo', '1');
		return `/cetak/transkrip-nilai.pdf?${params.toString()}`;
	}

	async function handleDownloadSemua() {
		if (filteredRows.length === 0 || downloadLoading) return;
		downloadLoading = true;
		try {
			const res = await fetch('/api/pdf/bulk', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({
					docType: 'transkrip-nilai',
					muridIds: filteredRows.map((m) => m.id),
					kelasId: data.kelasId ? Number(data.kelasId) : undefined,
					docLabel: 'Transkrip-Nilai',
					kelasLabel: kelasAktifLabel ? kelasAktifLabel.replace(/\s+/g, '') : 'Semua-Kelas',
					bgLogo: showBgLogo,
					transkripMode: mode,
					nomorTranskrip: nomorTranskrip.trim() || undefined,
					tanggalTranskrip: tanggalTranskrip.trim() || undefined
				})
			});
			if (!res.ok) {
				const errBody = await res.json().catch(() => ({}));
				throw new Error(errBody?.message || 'Gagal membuat PDF Transkrip Nilai');
			}
			const blob = await res.blob();
			const filename = `Transkrip-Nilai-${kelasAktifLabel ? kelasAktifLabel.replace(/\s+/g, '') : 'Semua-Kelas'}-${filteredRows.length}murid.pdf`;
			const url = URL.createObjectURL(blob);
			const a = document.createElement('a');
			a.href = url;
			a.download = filename;
			a.click();
			URL.revokeObjectURL(url);
			toast('PDF Transkrip Nilai berhasil diunduh.', 'success');
		} catch (err) {
			console.error('Bulk Transkrip Nilai error:', err);
			toast(err instanceof Error ? err.message : 'Gagal mengunduh PDF Transkrip Nilai.', 'error');
		} finally {
			downloadLoading = false;
		}
	}
</script>

<div
	class="rounded-2xl border border-slate-200/75 bg-white p-4 shadow-[0_2px_10px_-4px_rgba(15,23,42,0.06)] sm:p-5 dark:border-zinc-800 dark:bg-zinc-900"
>
	<PreviewHeader headingTitle="Transkrip Nilai" {kelasAktifLabel} {academicContext} />

	{#if !data.authorized}
		<div
			role="alert"
			class="flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-3 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200"
		>
			<span aria-hidden="true"><Icon name="lock" class="h-4 w-4 shrink-0" /></span>
			<span>Anda tidak memiliki izin untuk mencetak Transkrip Nilai.</span>
		</div>
	{:else}
		<div class="flex flex-col gap-4">
			<div class="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
				<label class="flex flex-col gap-1">
					<span class="text-xs font-semibold text-slate-600 dark:text-zinc-400">Mode Tampilan</span>
					<div class="relative flex items-center">
						<select
							class="h-9 w-full appearance-none truncate rounded-xl border border-[#7e8b9b] bg-white pr-8 pl-3 text-xs font-medium text-slate-900 focus:border-blue-600 focus:outline-none dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100"
							bind:value={mode}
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
				</label>

				<label class="flex flex-col gap-1">
					<span class="text-xs font-semibold text-slate-600 dark:text-zinc-400"
						>Nomor Transkrip (opsional)</span
					>
					<input
						type="text"
						placeholder="Misal: 421/125/SMK/2026"
						class="h-9 w-full rounded-xl border border-[#7e8b9b] bg-white px-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100"
						bind:value={nomorTranskrip}
					/>
				</label>

				<label class="flex flex-col gap-1">
					<span class="text-xs font-semibold text-slate-600 dark:text-zinc-400"
						>Tanggal Transkrip (opsional)</span
					>
					<input
						type="date"
						class="h-9 w-full rounded-xl border border-[#7e8b9b] bg-white px-3 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100"
						bind:value={tanggalTranskrip}
					/>
				</label>

				<div class="flex flex-col justify-end gap-1">
					<span class="text-xs font-semibold text-slate-600 dark:text-zinc-400">Cari Murid</span>
					<div class="relative flex items-center">
						<span
							aria-hidden="true"
							class="pointer-events-none absolute left-3 flex items-center text-slate-400"
						>
							<Icon name="search" class="h-3.5 w-3.5" />
						</span>
						<input
							type="search"
							placeholder="Nama, NIS, atau NISN..."
							class="h-9 w-full rounded-xl border border-[#7e8b9b] bg-white pr-3 pl-8 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100"
							value={searchTerm}
							oninput={(e) => {
								searchTerm = e.currentTarget.value;
								currentPage = 1;
							}}
						/>
					</div>
				</div>
			</div>

			<div class="flex flex-wrap items-center justify-between gap-2">
				<p class="text-xs text-slate-600 dark:text-zinc-400">
					Menghitung rata-rata nilai intrakurikuler peserta didik lintas semester. Pilih mode
					ringkas untuk kolom nilai akhir saja, atau mode rinci untuk melihat nilai setiap semester.
				</p>

				<div class="flex flex-wrap items-center gap-2">
					<button
						type="button"
						class="inline-flex h-9 items-center gap-1.5 rounded-xl border px-3 text-xs font-semibold transition-colors {showBgLogo
							? 'border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200'
							: 'border-[#7e8b9b] bg-white text-slate-700 hover:bg-slate-50 dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800'}"
						aria-pressed={showBgLogo}
						onclick={() => (showBgLogo = !showBgLogo)}
					>
						{showBgLogo ? 'Watermark: Aktif' : 'Watermark: Mati'}
					</button>

					<button
						type="button"
						class="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl bg-blue-600 px-3.5 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
						disabled={downloadDisabled}
						aria-disabled={downloadDisabled}
						onclick={handleDownloadSemua}
					>
						{#if downloadLoading}
							<span class="loading loading-spinner loading-xs" aria-hidden="true"></span>
							<span>Membuat PDF...</span>
						{:else}
							<Icon name="download" class="h-4 w-4" />
							<span>Unduh Semua ({filteredRows.length})</span>
						{/if}
					</button>
				</div>
			</div>

			<div class="overflow-x-auto rounded-xl border border-slate-200 dark:border-zinc-800">
				<table class="table w-full table-sm">
					<thead class="bg-slate-50 text-xs text-slate-700 dark:bg-zinc-800/70 dark:text-zinc-300">
						<tr>
							<th class="w-12 text-center">No</th>
							<th>Nama Peserta Didik</th>
							<th>NIS / NISN</th>
							<th class="w-36 text-right">Aksi</th>
						</tr>
					</thead>
					<tbody class="divide-y divide-slate-100 text-xs dark:divide-zinc-800">
						{#if paginatedRows.length === 0}
							<tr>
								<td colspan="4" class="py-8 text-center text-slate-500 dark:text-zinc-400">
									Tidak ada peserta didik yang sesuai.
								</td>
							</tr>
						{:else}
							{#each paginatedRows as murid, idx (murid.id)}
								<tr class="hover:bg-slate-50/70 dark:hover:bg-zinc-800/40">
									<td class="text-center text-slate-500 tabular-nums dark:text-zinc-400">
										{(currentPage - 1) * PER_PAGE + idx + 1}
									</td>
									<td class="font-semibold text-slate-900 dark:text-zinc-100">
										{murid.nama}
									</td>
									<td class="text-slate-600 tabular-nums dark:text-zinc-400">
										{murid.nis || '-'} / {murid.nisn || '-'}
									</td>
									<td class="text-right">
										<a
											href={buildMuridPdfHref(murid.id)}
											target="_blank"
											rel="noopener"
											class="inline-flex h-8 items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-3 text-xs font-semibold text-blue-700 transition-colors hover:bg-blue-100 dark:border-blue-900/60 dark:bg-blue-950/50 dark:text-blue-300 dark:hover:bg-blue-950"
										>
											<Icon name="print" class="h-3.5 w-3.5" />
											Cetak PDF
										</a>
									</td>
								</tr>
							{/each}
						{/if}
					</tbody>
				</table>
			</div>

			{#if totalPages > 1}
				<div class="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs">
					<span class="text-slate-500 dark:text-zinc-400">
						Halaman {currentPage} dari {totalPages}
					</span>
					<div class="flex flex-wrap items-center gap-1">
						{#each pageNumbers as p, i (i)}
							{#if p === '…'}
								<span class="px-1.5 text-slate-400">…</span>
							{:else}
								<button
									type="button"
									class="inline-flex h-8 min-w-8 items-center justify-center rounded-lg border px-2 text-xs font-semibold transition-colors {currentPage ===
									p
										? 'border-blue-600 bg-blue-600 text-white'
										: 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200'}"
									onclick={() => (currentPage = Number(p))}
								>
									{p}
								</button>
							{/if}
						{/each}
					</div>
				</div>
			{/if}
		</div>
	{/if}
</div>
