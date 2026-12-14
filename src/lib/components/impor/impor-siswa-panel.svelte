<script lang="ts">
	import { formatNamaPeserta } from '$lib/nama-peserta';
	import { invalidate } from '$app/navigation';
	import Icon from '$lib/components/icon.svelte';
	import { toast } from '$lib/components/toast.svelte';

	type KelasItem = { id: number; nama: string; fase?: string | null };
	type AksiBaris = 'baru' | 'ubah' | 'tetap' | 'gagal';
	type BarisPratinjau = {
		no: number;
		nis: string;
		nama: string;
		kelasLabel: string;
		aksi: AksiBaris;
		keterangan: string;
	};
	type Ringkasan = { total: number; baru: number; ubah: number; tetap: number; gagal: number };
	type HasilApply = {
		dibuat: number;
		diubah: number;
		dilewati: number;
		gagal: number;
		pesanGagal: string[];
	};

	interface Props {
		kelasPilihan?: KelasItem[];
	}

	const MAKS_UKURAN = 2 * 1024 * 1024;
	const MAKS_TAMPIL = 200;

	let { kelasPilihan = [] }: Props = $props();

	let fileInput = $state<HTMLInputElement | null>(null);
	let selectedFile = $state<File | null>(null);
	let selectedKelasId = $state('');
	let modeDuplikat = $state<'perbarui' | 'lewati'>('perbarui');
	let loading = $state<'idle' | 'preview' | 'apply'>('idle');
	let errorMessage = $state('');
	let preview = $state<{
		sheetNama: string;
		ringkasan: Ringkasan;
		pratinjau: BarisPratinjau[];
	} | null>(null);
	let hasil = $state<HasilApply | null>(null);
	let filterTab = $state<'diproses' | 'gagal' | 'semua'>('diproses');

	const isBusy = $derived(loading !== 'idle');
	const akanDitulis = $derived(preview ? preview.ringkasan.baru + preview.ringkasan.ubah : 0);
	const filteredRows = $derived.by(() => {
		if (!preview) return [];
		return preview.pratinjau.filter((row) => {
			if (filterTab === 'semua') return true;
			if (filterTab === 'gagal') return row.aksi === 'gagal';
			return row.aksi === 'baru' || row.aksi === 'ubah';
		});
	});
	const visibleRows = $derived(filteredRows.slice(0, MAKS_TAMPIL));

	function badgeClass(aksi: AksiBaris): string {
		if (aksi === 'baru') {
			return 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/50 dark:text-emerald-300';
		}
		if (aksi === 'ubah') {
			return 'border-blue-200 bg-blue-50 text-blue-800 dark:border-blue-900/60 dark:bg-blue-950/50 dark:text-blue-300';
		}
		if (aksi === 'gagal') {
			return 'border-red-200 bg-red-50 text-red-700 dark:border-red-900/60 dark:bg-red-950/50 dark:text-red-300';
		}
		return 'border-slate-200 bg-slate-100 text-slate-700 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-300';
	}

	function labelAksi(aksi: AksiBaris): string {
		if (aksi === 'baru') return 'Baru';
		if (aksi === 'ubah') return 'Perbarui';
		if (aksi === 'gagal') return 'Gagal';
		return 'Tetap';
	}

	function handleFileChange(event: Event) {
		const input = event.currentTarget as HTMLInputElement;
		const file = input.files?.[0] ?? null;
		errorMessage = '';
		preview = null;
		hasil = null;

		if (!file) {
			selectedFile = null;
			return;
		}
		const lower = file.name.toLowerCase();
		if (!lower.endsWith('.xlsx') && !lower.endsWith('.csv')) {
			selectedFile = null;
			input.value = '';
			errorMessage = 'Format berkas belum didukung. Pilih berkas .xlsx atau .csv.';
			return;
		}
		if (file.size > MAKS_UKURAN) {
			selectedFile = null;
			input.value = '';
			errorMessage = 'Ukuran berkas melebihi 2 MB. Bagi data ke beberapa berkas lalu unggah lagi.';
			return;
		}
		selectedFile = file;
	}

	function buildFormData(mode: 'preview' | 'apply'): FormData {
		const fd = new FormData();
		if (selectedFile) fd.append('file', selectedFile);
		fd.append('mode', mode);
		fd.append('modeDuplikat', modeDuplikat);
		if (selectedKelasId) fd.append('defaultKelasId', selectedKelasId);
		return fd;
	}

	async function jalankanPratinjau(event: Event) {
		event.preventDefault();
		if (!selectedFile || isBusy) return;
		loading = 'preview';
		errorMessage = '';
		hasil = null;
		try {
			const res = await fetch('/api/murid/import', {
				method: 'POST',
				body: buildFormData('preview')
			});
			const body = (await res.json().catch(() => null)) as {
				ok?: boolean;
				error?: string;
				sheetNama?: string;
				ringkasan?: Ringkasan;
				pratinjau?: BarisPratinjau[];
			} | null;
			if (!res.ok || !body?.ok || !body.ringkasan || !body.pratinjau) {
				errorMessage = body?.error || 'Berkas gagal diperiksa. Pastikan format sesuai template.';
				return;
			}
			preview = {
				sheetNama: body.sheetNama ?? '',
				ringkasan: body.ringkasan,
				pratinjau: body.pratinjau
			};
			filterTab =
				body.ringkasan.baru + body.ringkasan.ubah > 0
					? 'diproses'
					: body.ringkasan.gagal > 0
						? 'gagal'
						: 'semua';
		} catch {
			errorMessage = 'Koneksi ke server terputus saat memeriksa berkas. Coba lagi.';
		} finally {
			loading = 'idle';
		}
	}

	async function jalankanSimpan() {
		if (!selectedFile || !preview || akanDitulis === 0 || isBusy) return;
		loading = 'apply';
		errorMessage = '';
		try {
			const res = await fetch('/api/murid/import', {
				method: 'POST',
				body: buildFormData('apply')
			});
			const body = (await res.json().catch(() => null)) as {
				ok?: boolean;
				error?: string;
				message?: string;
				hasil?: HasilApply;
			} | null;
			if (!res.ok || !body?.ok || !body.hasil) {
				errorMessage = body?.error || 'Impor siswa gagal disimpan. Periksa berkas lalu coba lagi.';
				return;
			}
			hasil = body.hasil;
			preview = null;
			selectedFile = null;
			if (fileInput) fileInput.value = '';
			await invalidate('app:impor');
			toast({
				message: body.message || 'Data siswa berhasil diimpor.',
				type:
					body.hasil.gagal > 0 && body.hasil.dibuat + body.hasil.diubah === 0 ? 'error' : 'success',
				persist: true
			});
		} catch {
			errorMessage = 'Koneksi ke server terputus saat menyimpan data.';
		} finally {
			loading = 'idle';
		}
	}
</script>

<div class="space-y-4">
	<div
		class="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-blue-200/80 bg-blue-50/75 px-3.5 py-3 text-xs dark:border-blue-900/60 dark:bg-blue-950/35"
	>
		<div class="space-y-0.5 text-slate-700 dark:text-zinc-200">
			<p class="font-semibold text-slate-900 dark:text-zinc-100">
				Template, Unduh Murid, dan Ekspor Dapodik
			</p>
			<p class="text-[11px] leading-relaxed text-slate-600 dark:text-zinc-400">
				Kolom wajib: <strong>NIS</strong> (atau NIPD), <strong>Nama</strong>, dan
				<strong>JK (L/P)</strong>. Bisa memakai berkas `.xlsx` maupun `.csv` hingga 2 MB.
			</p>
		</div>
		<a
			href="/api/murid/import/template"
			download="Template Impor Siswa.xlsx"
			class="inline-flex min-h-[44px] shrink-0 cursor-pointer items-center gap-1.5 rounded-xl border border-blue-300 bg-white px-3 text-xs font-semibold text-blue-700 shadow-2xs transition-colors hover:bg-blue-50 focus-visible:ring-2 focus-visible:ring-blue-500/40 focus-visible:outline-none sm:h-9 sm:min-h-0 dark:border-blue-800 dark:bg-zinc-900 dark:text-blue-300 dark:hover:bg-zinc-800"
		>
			<span aria-hidden="true"><Icon name="download" class="h-3.5 w-3.5" /></span>
			Unduh Template Siswa
		</a>
	</div>

	{#if errorMessage}
		<div
			role="alert"
			class="flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800 dark:border-red-900/60 dark:bg-red-950/50 dark:text-red-200"
		>
			<span aria-hidden="true"
				><Icon
					name="warning"
					class="mt-0.5 h-4 w-4 shrink-0 text-red-600 dark:text-red-400"
				/></span
			>
			<span>{errorMessage}</span>
		</div>
	{/if}

	{#if hasil}
		<div
			role="status"
			class="space-y-2 rounded-xl border px-4 py-3 text-xs {hasil.gagal
				? 'border-amber-200 bg-amber-50/80 text-amber-950 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-100'
				: 'border-emerald-200 bg-emerald-50/80 text-emerald-950 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-100'}"
		>
			<p class="font-semibold">
				Selesai: {hasil.dibuat} siswa baru, {hasil.diubah} diperbarui, {hasil.dilewati} dilewati{hasil.gagal
					? `, ${hasil.gagal} gagal`
					: ''}.
			</p>
			{#if hasil.pesanGagal.length > 0}
				<ul class="list-disc space-y-1 pl-5 text-[11px]">
					{#each hasil.pesanGagal.slice(0, 8) as pesan, idx (idx)}
						<li>{pesan}</li>
					{/each}
				</ul>
			{/if}
		</div>
	{/if}

	<form class="space-y-3.5" onsubmit={jalankanPratinjau}>
		<div>
			<label
				for="pusat-impor-siswa-file"
				class="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-zinc-300"
			>
				Berkas Excel (.xlsx) atau CSV (.csv)
			</label>
			<input
				id="pusat-impor-siswa-file"
				bind:this={fileInput}
				type="file"
				accept=".xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"
				onchange={handleFileChange}
				disabled={isBusy}
				class="file-input file-input-bordered min-h-[44px] w-full cursor-pointer rounded-xl border-[#7e8b9b] bg-white text-xs text-slate-900 focus:border-blue-600 focus-visible:ring-2 focus-visible:ring-blue-500/40 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-60 sm:min-h-0 dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100"
			/>
		</div>

		<div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
			<div>
				<label
					for="pusat-impor-siswa-kelas"
					class="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-zinc-300"
				>
					Kelas bawaan (jika kolom Kelas kosong)
				</label>
				<div class="relative flex items-center">
					<select
						id="pusat-impor-siswa-kelas"
						bind:value={selectedKelasId}
						onchange={() => (preview = null)}
						disabled={isBusy}
						class="min-h-[44px] w-full cursor-pointer appearance-none rounded-xl border border-[#7e8b9b] bg-white pr-8 pl-3 text-xs font-medium text-slate-900 focus:border-blue-600 focus-visible:ring-2 focus-visible:ring-blue-500/40 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-60 sm:h-9 sm:min-h-0 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
					>
						<option value="">Masukkan ke Belum Ada Kelas</option>
						{#each kelasPilihan as kelas (kelas.id)}
							<option value={String(kelas.id)}>
								{kelas.nama}{kelas.fase ? ` (${kelas.fase})` : ''}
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
			</div>

			<div>
				<label
					for="pusat-impor-siswa-duplikat"
					class="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-zinc-300"
				>
					Jika NIS sudah terdaftar
				</label>
				<div class="relative flex items-center">
					<select
						id="pusat-impor-siswa-duplikat"
						bind:value={modeDuplikat}
						onchange={() => (preview = null)}
						disabled={isBusy}
						class="min-h-[44px] w-full cursor-pointer appearance-none rounded-xl border border-[#7e8b9b] bg-white pr-8 pl-3 text-xs font-medium text-slate-900 focus:border-blue-600 focus-visible:ring-2 focus-visible:ring-blue-500/40 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-60 sm:h-9 sm:min-h-0 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
					>
						<option value="perbarui">Perbarui data yang diisi di berkas</option>
						<option value="lewati">Lewati, hanya tambahkan siswa baru</option>
					</select>
					<span
						aria-hidden="true"
						class="pointer-events-none absolute right-2.5 flex items-center text-slate-500 dark:text-zinc-400"
					>
						<Icon name="down" class="h-3.5 w-3.5" />
					</span>
				</div>
			</div>
		</div>

		<div class="flex flex-wrap items-center justify-end gap-2">
			<button
				type="submit"
				class="inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-xl bg-blue-600 px-4 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-blue-700 focus-visible:ring-2 focus-visible:ring-blue-500/40 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50 sm:h-9 sm:min-h-0"
				disabled={isBusy || !selectedFile}
				aria-disabled={isBusy || !selectedFile}
			>
				{#if loading === 'preview'}
					<span class="loading loading-spinner loading-xs" aria-hidden="true"></span>
					Memeriksa berkas...
				{:else}
					<span aria-hidden="true"><Icon name="eye" class="h-3.5 w-3.5" /></span>
					Pratinjau Data
				{/if}
			</button>
		</div>
	</form>

	{#if preview}
		<div class="space-y-3 border-t border-slate-200/80 pt-4 dark:border-zinc-800">
			<div class="flex flex-wrap items-center justify-between gap-2">
				<div class="flex flex-wrap gap-1.5 text-xs tabular-nums">
					<span
						class="inline-flex items-center rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1 font-semibold text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/50 dark:text-emerald-300"
					>
						{preview.ringkasan.baru} baru
					</span>
					<span
						class="inline-flex items-center rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-1 font-semibold text-blue-800 dark:border-blue-900/60 dark:bg-blue-950/50 dark:text-blue-300"
					>
						{preview.ringkasan.ubah} diperbarui
					</span>
					<span
						class="inline-flex items-center rounded-lg border border-slate-200 bg-slate-100 px-2.5 py-1 font-medium text-slate-700 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-300"
					>
						{preview.ringkasan.tetap} tetap
					</span>
					{#if preview.ringkasan.gagal > 0}
						<span
							class="inline-flex items-center rounded-lg border border-red-200 bg-red-50 px-2.5 py-1 font-semibold text-red-700 dark:border-red-900/60 dark:bg-red-950/50 dark:text-red-300"
						>
							{preview.ringkasan.gagal} gagal
						</span>
					{/if}
				</div>

				<div
					role="group"
					aria-label="Saring baris pratinjau siswa"
					class="inline-flex rounded-xl border border-slate-200 bg-slate-50 p-0.5 text-xs dark:border-zinc-700 dark:bg-zinc-800"
				>
					<button
						type="button"
						class="cursor-pointer rounded-lg px-2.5 py-1 font-semibold transition-colors {filterTab ===
						'diproses'
							? 'bg-blue-600 text-white'
							: 'text-slate-700 hover:text-slate-900 dark:text-zinc-300 dark:hover:text-white'}"
						onclick={() => (filterTab = 'diproses')}
					>
						Diproses ({akanDitulis})
					</button>
					<button
						type="button"
						class="cursor-pointer rounded-lg px-2.5 py-1 font-semibold transition-colors {filterTab ===
						'gagal'
							? 'bg-blue-600 text-white'
							: 'text-slate-700 hover:text-slate-900 dark:text-zinc-300 dark:hover:text-white'}"
						onclick={() => (filterTab = 'gagal')}
					>
						Gagal ({preview.ringkasan.gagal})
					</button>
					<button
						type="button"
						class="cursor-pointer rounded-lg px-2.5 py-1 font-semibold transition-colors {filterTab ===
						'semua'
							? 'bg-blue-600 text-white'
							: 'text-slate-700 hover:text-slate-900 dark:text-zinc-300 dark:hover:text-white'}"
						onclick={() => (filterTab = 'semua')}
					>
						Semua ({preview.ringkasan.total})
					</button>
				</div>
			</div>

			{#if visibleRows.length === 0}
				<p class="py-3 text-xs text-slate-600 dark:text-zinc-400">
					{filterTab === 'gagal'
						? 'Tidak ada baris yang gagal validasi.'
						: 'Tidak ada baris yang perlu ditulis.'}
				</p>
			{:else}
				<div
					class="max-h-72 overflow-auto rounded-xl border border-slate-200/80 bg-white dark:border-zinc-800 dark:bg-zinc-900"
				>
					<table class="w-full border-collapse text-xs">
						<thead class="sticky top-0 z-10">
							<tr
								class="border-b border-slate-200 bg-slate-50 text-left font-semibold text-slate-700 dark:border-zinc-800 dark:bg-zinc-800 dark:text-zinc-300"
							>
								<th class="w-12 px-3 py-2">Baris</th>
								<th class="w-24 px-3 py-2">Status</th>
								<th class="min-w-44 px-3 py-2">NIS &amp; Nama</th>
								<th class="px-3 py-2 whitespace-nowrap">Kelas</th>
								<th class="min-w-40 px-3 py-2">Keterangan</th>
							</tr>
						</thead>
						<tbody class="divide-y divide-slate-100 dark:divide-zinc-800/80">
							{#each visibleRows as row (`${row.no}-${row.nis}`)}
								<tr class="hover:bg-slate-50/70 dark:hover:bg-zinc-800/40">
									<td class="px-3 py-2 font-mono text-slate-600 tabular-nums dark:text-zinc-400">
										{row.no}
									</td>
									<td class="px-3 py-2">
										<span
											class="inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-semibold {badgeClass(
												row.aksi
											)}"
										>
											{labelAksi(row.aksi)}
										</span>
									</td>
									<td class="px-3 py-2">
										<div class="font-semibold text-slate-900 dark:text-zinc-100">
											{formatNamaPeserta(row.nama)}
										</div>
										<div class="text-[11px] text-slate-600 tabular-nums dark:text-zinc-400">
											NIS: {row.nis}
										</div>
									</td>
									<td class="px-3 py-2 whitespace-nowrap text-slate-700 dark:text-zinc-300">
										{row.kelasLabel}
									</td>
									<td class="px-3 py-2 text-slate-600 dark:text-zinc-300">{row.keterangan}</td>
								</tr>
							{/each}
						</tbody>
					</table>
				</div>
				{#if filteredRows.length > visibleRows.length}
					<p class="text-[11px] text-slate-600 dark:text-zinc-400">
						Menampilkan {visibleRows.length} dari {filteredRows.length} baris. Seluruh baris valid tetap
						diproses saat disimpan.
					</p>
				{/if}
			{/if}

			<div class="flex flex-wrap items-center justify-between gap-2 pt-1">
				<span class="text-xs text-slate-600 dark:text-zinc-400">
					Siap menyimpan {akanDitulis} siswa ke semester aktif.
				</span>
				<button
					type="button"
					onclick={jalankanSimpan}
					disabled={isBusy || akanDitulis === 0}
					aria-disabled={isBusy || akanDitulis === 0}
					class="inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-xl bg-blue-600 px-4 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-blue-700 focus-visible:ring-2 focus-visible:ring-blue-500/40 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50 sm:h-9 sm:min-h-0"
				>
					{#if loading === 'apply'}
						<span class="loading loading-spinner loading-xs" aria-hidden="true"></span>
						Menyimpan data...
					{:else}
						<span aria-hidden="true"><Icon name="check" class="h-3.5 w-3.5" /></span>
						Impor {akanDitulis} Siswa
					{/if}
				</button>
			</div>
		</div>
	{/if}
</div>
