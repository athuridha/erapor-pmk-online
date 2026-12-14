<script lang="ts">
	import { formatNamaPeserta } from '$lib/nama-peserta';
	import { invalidate } from '$app/navigation';
	import Icon from '$lib/components/icon.svelte';
	import { toast } from '$lib/components/toast.svelte';

	type KelasItem = {
		id: number;
		nama: string;
		fase?: string | null;
	};

	type AksiBaris = 'baru' | 'ubah' | 'tetap' | 'gagal';

	type BarisPratinjau = {
		no: number;
		nis: string;
		nama: string;
		kelasLabel: string;
		aksi: AksiBaris;
		keterangan: string;
	};

	type RingkasanImpor = {
		total: number;
		baru: number;
		ubah: number;
		tetap: number;
		gagal: number;
	};

	type PreviewPayload = {
		sheetNama: string;
		kolomTerdeteksi: string[];
		ringkasan: RingkasanImpor;
		pratinjau: BarisPratinjau[];
	};

	type ApplyResult = {
		dibuat: number;
		diubah: number;
		dilewati: number;
		gagal: number;
		pesanGagal: string[];
	};

	interface Props {
		isOpen?: boolean;
		kelasPilihan?: KelasItem[];
		defaultKelasId?: number | null;
		activeSemesterLabel?: string | null;
		onSuccess?: () => void;
	}

	const MAKS_UKURAN = 2 * 1024 * 1024;
	const MAKS_TAMPIL_BARIS = 200;

	let {
		isOpen = $bindable(false),
		kelasPilihan = [],
		defaultKelasId = null,
		activeSemesterLabel = null,
		onSuccess
	}: Props = $props();

	let fileInput = $state<HTMLInputElement | null>(null);
	let selectedFile = $state<File | null>(null);
	let selectedKelasId = $state('');
	let modeDuplikat = $state<'perbarui' | 'lewati'>('perbarui');
	let loadingMode = $state<'idle' | 'preview' | 'apply'>('idle');
	let errorMessage = $state('');
	let preview = $state<PreviewPayload | null>(null);
	let applyResult = $state<ApplyResult | null>(null);
	let filterTab = $state<'diproses' | 'gagal' | 'semua'>('diproses');

	const isBusy = $derived(loadingMode !== 'idle');
	const akanDitulis = $derived(preview ? preview.ringkasan.baru + preview.ringkasan.ubah : 0);

	const filteredRows = $derived.by(() => {
		if (!preview) return [];
		return preview.pratinjau.filter((row) => {
			if (filterTab === 'semua') return true;
			if (filterTab === 'gagal') return row.aksi === 'gagal';
			return row.aksi === 'baru' || row.aksi === 'ubah';
		});
	});

	const visibleRows = $derived(filteredRows.slice(0, MAKS_TAMPIL_BARIS));
	const hiddenRowCount = $derived(Math.max(0, filteredRows.length - visibleRows.length));

	const selectedKelasNama = $derived.by(() => {
		if (!selectedKelasId) return 'Belum Ada Kelas';
		const found = kelasPilihan.find((k) => String(k.id) === selectedKelasId);
		return found ? found.nama : 'Belum Ada Kelas';
	});

	let prevOpen = false;
	$effect(() => {
		if (isOpen && !prevOpen) {
			selectedFile = null;
			selectedKelasId =
				defaultKelasId && kelasPilihan.some((k) => k.id === defaultKelasId)
					? String(defaultKelasId)
					: '';
			modeDuplikat = 'perbarui';
			loadingMode = 'idle';
			errorMessage = '';
			preview = null;
			applyResult = null;
			filterTab = 'diproses';
		}
		prevOpen = isOpen;
	});

	function formatFileSize(bytes: number): string {
		if (bytes < 1024) return `${bytes} B`;
		if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
		return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
	}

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
		applyResult = null;

		if (!file) {
			selectedFile = null;
			return;
		}
		const lower = file.name.toLowerCase();
		if (!lower.endsWith('.xlsx') && !lower.endsWith('.csv')) {
			selectedFile = null;
			input.value = '';
			errorMessage = 'Format berkas belum didukung. Pilih berkas Excel (.xlsx) atau CSV (.csv).';
			return;
		}
		if (file.size === 0) {
			selectedFile = null;
			input.value = '';
			errorMessage = 'Berkas yang dipilih kosong. Periksa kembali isi berkasnya.';
			return;
		}
		if (file.size > MAKS_UKURAN) {
			selectedFile = null;
			input.value = '';
			errorMessage =
				'Ukuran berkas melebihi batas 2 MB. Bagi data ke beberapa berkas lalu unggah lagi.';
			return;
		}
		selectedFile = file;
	}

	function clearFile() {
		selectedFile = null;
		preview = null;
		applyResult = null;
		errorMessage = '';
		if (fileInput) fileInput.value = '';
	}

	function buildFormData(mode: 'preview' | 'apply'): FormData {
		const fd = new FormData();
		if (selectedFile) fd.append('file', selectedFile);
		fd.append('mode', mode);
		fd.append('modeDuplikat', modeDuplikat);
		if (selectedKelasId) fd.append('defaultKelasId', selectedKelasId);
		return fd;
	}

	async function jalankanPratinjau(event?: Event) {
		event?.preventDefault();
		if (!selectedFile || isBusy) return;

		loadingMode = 'preview';
		errorMessage = '';
		applyResult = null;

		try {
			const res = await fetch('/api/murid/import', {
				method: 'POST',
				body: buildFormData('preview')
			});
			const body = (await res.json().catch(() => null)) as {
				ok?: boolean;
				error?: string;
				sheetNama?: string;
				kolomTerdeteksi?: string[];
				ringkasan?: RingkasanImpor;
				pratinjau?: BarisPratinjau[];
			} | null;

			if (!res.ok || !body?.ok || !body.ringkasan || !body.pratinjau) {
				errorMessage =
					body?.error || 'Berkas gagal diperiksa. Pastikan format sesuai template lalu coba lagi.';
				return;
			}

			preview = {
				sheetNama: body.sheetNama ?? '',
				kolomTerdeteksi: body.kolomTerdeteksi ?? [],
				ringkasan: body.ringkasan,
				pratinjau: body.pratinjau
			};
			if (body.ringkasan.baru + body.ringkasan.ubah > 0) {
				filterTab = 'diproses';
			} else if (body.ringkasan.gagal > 0) {
				filterTab = 'gagal';
			} else {
				filterTab = 'semua';
			}
		} catch {
			errorMessage =
				'Koneksi ke server terputus saat memeriksa berkas. Cek jaringan lalu coba lagi.';
		} finally {
			loadingMode = 'idle';
		}
	}

	async function jalankanSimpan() {
		if (!selectedFile || !preview || akanDitulis === 0 || isBusy) return;

		loadingMode = 'apply';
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
				hasil?: ApplyResult;
			} | null;

			if (!res.ok || !body?.ok || !body.hasil) {
				errorMessage = body?.error || 'Impor siswa gagal disimpan. Periksa berkas lalu coba lagi.';
				return;
			}

			await invalidate('app:murid');
			onSuccess?.();

			const msg = body.message || 'Data siswa berhasil diimpor.';
			if (body.hasil.gagal === 0) {
				toast({ message: msg, type: 'success', persist: true });
				isOpen = false;
			} else {
				toast({
					message: msg,
					type: body.hasil.dibuat + body.hasil.diubah > 0 ? 'success' : 'error',
					persist: true
				});
				applyResult = body.hasil;
			}
		} catch {
			errorMessage =
				'Koneksi ke server terputus saat menyimpan data. Muat ulang halaman untuk memastikan data terakhir.';
		} finally {
			loadingMode = 'idle';
		}
	}

	function tutup() {
		if (isBusy) return;
		isOpen = false;
	}

	function handleWindowKeydown(event: KeyboardEvent) {
		if (isOpen && event.key === 'Escape' && !isBusy) {
			event.preventDefault();
			isOpen = false;
		}
	}
</script>

<svelte:window onkeydown={handleWindowKeydown} />

{#if isOpen}
	<dialog
		class="modal modal-open bg-slate-950/45 backdrop-blur-[2px]"
		aria-labelledby="impor-siswa-judul"
	>
		<div
			class="modal-box flex max-h-[90vh] w-[calc(100%-1.5rem)] max-w-3xl flex-col rounded-2xl border border-slate-200/80 bg-white p-5 text-slate-900 shadow-2xl dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-100"
		>
			<!-- Header -->
			<div
				class="flex shrink-0 items-start justify-between gap-3 border-b border-slate-200/80 pb-3 dark:border-zinc-800"
			>
				<div>
					<h3
						id="impor-siswa-judul"
						class="flex items-center gap-2 text-base font-semibold tracking-tight text-slate-900 dark:text-zinc-100"
					>
						<Icon name="import" class="h-4 w-4 text-blue-600 dark:text-blue-400" />
						Impor Siswa dari Excel / CSV
					</h3>
					<p class="mt-0.5 text-xs text-slate-600 dark:text-zinc-400">
						{#if activeSemesterLabel}
							Menulis ke semester aktif: <strong class="text-slate-800 dark:text-zinc-200"
								>{activeSemesterLabel}</strong
							>.
						{:else}
							Unggah daftar siswa baru atau pembaruan biodata secara massal.
						{/if}
					</p>
				</div>
				<button
					type="button"
					class="inline-flex min-h-[44px] min-w-[44px] shrink-0 cursor-pointer items-center justify-center rounded-lg text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900 focus-visible:ring-2 focus-visible:ring-blue-500/40 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50 sm:h-9 sm:min-h-0 sm:w-9 sm:min-w-0 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
					onclick={tutup}
					disabled={isBusy}
					aria-disabled={isBusy}
					aria-label="Tutup dialog impor siswa"
				>
					<span aria-hidden="true"><Icon name="close" class="h-4 w-4" /></span>
				</button>
			</div>

			<!-- Body -->
			<div class="mt-4 min-h-0 flex-1 space-y-4 overflow-y-auto pr-0.5">
				{#if errorMessage}
					<div
						role="alert"
						class="flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800 dark:border-red-900/60 dark:bg-red-950/50 dark:text-red-200"
					>
						<Icon name="warning" class="mt-0.5 h-4 w-4 shrink-0 text-red-600 dark:text-red-400" />
						<span>{errorMessage}</span>
					</div>
				{/if}

				{#if applyResult}
					<!-- Ringkasan hasil impor jika ada baris gagal -->
					<div
						role="status"
						class="space-y-3 rounded-xl border border-amber-200 bg-amber-50/80 p-4 text-xs text-amber-950 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-100"
					>
						<div class="flex items-start gap-2.5">
							<Icon
								name="warning"
								class="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400"
							/>
							<div>
								<p class="font-semibold">Impor selesai dengan beberapa baris gagal</p>
								<p class="mt-0.5 text-amber-900/90 dark:text-amber-200/90">
									{applyResult.dibuat} siswa baru, {applyResult.diubah} diperbarui, {applyResult.dilewati}
									dilewati, {applyResult.gagal} gagal.
								</p>
							</div>
						</div>
						{#if applyResult.pesanGagal.length > 0}
							<ul class="list-disc space-y-1 pl-6 text-[11px]">
								{#each applyResult.pesanGagal.slice(0, 10) as pesan, idx (idx)}
									<li>{pesan}</li>
								{/each}
								{#if applyResult.pesanGagal.length > 10}
									<li>dan {applyResult.pesanGagal.length - 10} galat lainnya.</li>
								{/if}
							</ul>
						{/if}
					</div>
				{:else if !preview}
					<!-- Langkah 1: Pilih berkas & pengaturan impor -->
					<div
						class="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-blue-200/80 bg-blue-50/75 px-3.5 py-3 text-xs dark:border-blue-900/60 dark:bg-blue-950/35"
					>
						<div class="space-y-0.5 text-slate-700 dark:text-zinc-200">
							<p class="font-semibold text-slate-900 dark:text-zinc-100">
								Format berkas yang didukung
							</p>
							<p class="text-[11px] leading-relaxed text-slate-600 dark:text-zinc-400">
								Kolom wajib: <strong>NIS</strong> (atau NIPD), <strong>Nama</strong>, dan
								<strong>JK (L/P)</strong>. Berkas hasil <em>Unduh Murid</em> dan ekspor Dapodik juga dikenali
								otomatis.
							</p>
						</div>
						<a
							href="/api/murid/import/template"
							download="Template Impor Siswa.xlsx"
							class="inline-flex min-h-[44px] shrink-0 cursor-pointer items-center gap-1.5 rounded-xl border border-blue-300 bg-white px-3 text-xs font-semibold text-blue-700 shadow-2xs transition-colors hover:bg-blue-50 focus-visible:ring-2 focus-visible:ring-blue-500/40 focus-visible:outline-none sm:h-9 sm:min-h-0 dark:border-blue-800 dark:bg-zinc-900 dark:text-blue-300 dark:hover:bg-zinc-800"
						>
							<span aria-hidden="true"><Icon name="download" class="h-3.5 w-3.5" /></span>
							Unduh Template Excel
						</a>
					</div>

					<form id="form-pratinjau-impor-siswa" class="space-y-4" onsubmit={jalankanPratinjau}>
						<div>
							<label
								for="impor-siswa-file"
								class="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-zinc-300"
							>
								Berkas Excel (.xlsx) atau CSV (.csv)
							</label>
							<input
								id="impor-siswa-file"
								bind:this={fileInput}
								type="file"
								accept=".xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"
								onchange={handleFileChange}
								disabled={isBusy}
								class="file-input file-input-bordered min-h-[44px] w-full cursor-pointer rounded-xl border-[#7e8b9b] bg-white text-xs text-slate-900 focus:border-blue-600 focus-visible:ring-2 focus-visible:ring-blue-500/40 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-60 sm:min-h-0 dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100"
							/>
							<div class="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px]">
								<span class="text-slate-600 dark:text-zinc-400">
									Maksimal 2 MB, hingga 3.000 baris per unggahan.
								</span>
								{#if selectedFile}
									<span
										class="inline-flex items-center gap-1.5 font-medium text-slate-800 dark:text-zinc-200"
									>
										<span>{selectedFile.name} ({formatFileSize(selectedFile.size)})</span>
										<button
											type="button"
											class="cursor-pointer text-red-600 hover:underline dark:text-red-400"
											onclick={clearFile}
											disabled={isBusy}
										>
											Hapus
										</button>
									</span>
								{/if}
							</div>
						</div>

						<div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
							<div>
								<label
									for="impor-siswa-kelas-bawaan"
									class="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-zinc-300"
								>
									Kelas bawaan (jika kolom Kelas kosong)
								</label>
								<div class="relative flex items-center">
									<select
										id="impor-siswa-kelas-bawaan"
										bind:value={selectedKelasId}
										disabled={isBusy}
										class="min-h-[44px] w-full cursor-pointer appearance-none rounded-xl border border-[#7e8b9b] bg-white pr-8 pl-3 text-xs font-medium text-slate-900 focus:border-blue-600 focus-visible:ring-2 focus-visible:ring-blue-500/40 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-60 sm:h-9 sm:min-h-0 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:border-blue-400"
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
								<p class="mt-1 text-[11px] text-slate-600 dark:text-zinc-400">
									Jika kolom Kelas di berkas terisi, kelas di berkas yang dipakai.
								</p>
							</div>

							<div>
								<label
									for="impor-siswa-mode-duplikat"
									class="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-zinc-300"
								>
									Jika NIS sudah terdaftar
								</label>
								<div class="relative flex items-center">
									<select
										id="impor-siswa-mode-duplikat"
										bind:value={modeDuplikat}
										disabled={isBusy}
										class="min-h-[44px] w-full cursor-pointer appearance-none rounded-xl border border-[#7e8b9b] bg-white pr-8 pl-3 text-xs font-medium text-slate-900 focus:border-blue-600 focus-visible:ring-2 focus-visible:ring-blue-500/40 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-60 sm:h-9 sm:min-h-0 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:border-blue-400"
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
								<p class="mt-1 text-[11px] text-slate-600 dark:text-zinc-400">
									Kolom opsional yang kosong tidak akan menghapus data lama.
								</p>
							</div>
						</div>
					</form>
				{:else}
					<!-- Langkah 2: Pratinjau hasil validasi -->
					<div
						class="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200/80 bg-slate-50/80 px-3.5 py-2.5 text-xs dark:border-zinc-800 dark:bg-zinc-800/50"
					>
						<div class="space-y-0.5">
							<p class="font-semibold text-slate-900 dark:text-zinc-100">
								{selectedFile?.name}
								{#if preview.sheetNama}
									<span class="font-normal text-slate-600 dark:text-zinc-400">
										(sheet {preview.sheetNama})
									</span>
								{/if}
							</p>
							<p class="text-[11px] text-slate-600 dark:text-zinc-400">
								Kelas bawaan: <strong class="text-slate-800 dark:text-zinc-200"
									>{selectedKelasNama}</strong
								>
								· Duplikat NIS:
								<strong class="text-slate-800 dark:text-zinc-200">
									{modeDuplikat === 'perbarui' ? 'Perbarui' : 'Lewati'}
								</strong>
							</p>
						</div>
						<button
							type="button"
							class="inline-flex min-h-[44px] cursor-pointer items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 focus-visible:ring-2 focus-visible:ring-blue-500/40 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50 sm:h-8 sm:min-h-0 sm:px-2.5 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800"
							onclick={() => {
								preview = null;
								errorMessage = '';
							}}
							disabled={isBusy}
						>
							<span aria-hidden="true"><Icon name="left" class="h-3.5 w-3.5" /></span>
							Ubah Berkas
						</button>
					</div>

					<!-- Ringkasan & Filter Tab -->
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
							aria-label="Saring baris pratinjau"
							class="inline-flex rounded-xl border border-slate-200 bg-slate-50 p-0.5 text-xs dark:border-zinc-700 dark:bg-zinc-800"
						>
							<button
								type="button"
								class="min-h-[36px] cursor-pointer rounded-lg px-2.5 py-1 font-semibold transition-colors focus-visible:ring-2 focus-visible:ring-blue-500/40 focus-visible:outline-none sm:min-h-0 {filterTab ===
								'diproses'
									? 'bg-blue-600 text-white'
									: 'text-slate-700 hover:text-slate-900 dark:text-zinc-300 dark:hover:text-white'}"
								onclick={() => (filterTab = 'diproses')}
							>
								Diproses ({akanDitulis})
							</button>
							<button
								type="button"
								class="min-h-[36px] cursor-pointer rounded-lg px-2.5 py-1 font-semibold transition-colors focus-visible:ring-2 focus-visible:ring-blue-500/40 focus-visible:outline-none sm:min-h-0 {filterTab ===
								'gagal'
									? 'bg-blue-600 text-white'
									: 'text-slate-700 hover:text-slate-900 dark:text-zinc-300 dark:hover:text-white'}"
								onclick={() => (filterTab = 'gagal')}
							>
								Gagal ({preview.ringkasan.gagal})
							</button>
							<button
								type="button"
								class="min-h-[36px] cursor-pointer rounded-lg px-2.5 py-1 font-semibold transition-colors focus-visible:ring-2 focus-visible:ring-blue-500/40 focus-visible:outline-none sm:min-h-0 {filterTab ===
								'semua'
									? 'bg-blue-600 text-white'
									: 'text-slate-700 hover:text-slate-900 dark:text-zinc-300 dark:hover:text-white'}"
								onclick={() => (filterTab = 'semua')}
							>
								Semua ({preview.ringkasan.total})
							</button>
						</div>
					</div>

					<!-- Tabel Pratinjau -->
					{#if visibleRows.length === 0}
						<div
							class="rounded-xl border border-slate-200/80 bg-slate-50/50 px-4 py-6 text-center text-xs text-slate-600 dark:border-zinc-800 dark:bg-zinc-800/30 dark:text-zinc-400"
						>
							{#if filterTab === 'gagal'}
								Tidak ada baris yang gagal validasi.
							{:else}
								Tidak ada baris yang perlu ditambahkan atau diperbarui.
							{/if}
						</div>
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
											<td
												class="px-3 py-2 font-mono text-slate-600 tabular-nums dark:text-zinc-400"
											>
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
											<td class="px-3 py-2 text-slate-600 dark:text-zinc-300">
												{row.keterangan}
											</td>
										</tr>
									{/each}
								</tbody>
							</table>
						</div>
						{#if hiddenRowCount > 0}
							<p class="text-[11px] text-slate-600 dark:text-zinc-400">
								Menampilkan {visibleRows.length} dari {filteredRows.length} baris. Seluruh baris valid
								tetap diproses saat disimpan.
							</p>
						{/if}
					{/if}
				{/if}
			</div>

			<!-- Footer -->
			<div
				class="mt-4 flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-slate-200/80 pt-3 dark:border-zinc-800"
			>
				{#if applyResult}
					<span class="text-xs text-slate-600 dark:text-zinc-400">
						Daftar murid pada halaman ini sudah dimuat ulang.
					</span>
					<button
						type="button"
						class="inline-flex min-h-[44px] cursor-pointer items-center justify-center rounded-xl bg-blue-600 px-4 text-xs font-semibold text-white transition-colors hover:bg-blue-700 focus-visible:ring-2 focus-visible:ring-blue-500/40 focus-visible:outline-none sm:h-9 sm:min-h-0"
						onclick={tutup}
					>
						Tutup
					</button>
				{:else}
					<button
						type="button"
						class="inline-flex min-h-[44px] cursor-pointer items-center justify-center rounded-xl border border-[#7e8b9b] bg-white px-4 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-50 focus-visible:ring-2 focus-visible:ring-blue-500/40 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50 sm:h-9 sm:min-h-0 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800"
						onclick={tutup}
						disabled={isBusy}
						aria-disabled={isBusy}
					>
						Batal
					</button>

					{#if !preview}
						<button
							type="submit"
							form="form-pratinjau-impor-siswa"
							class="inline-flex min-h-[44px] cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-blue-600 px-4 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-blue-700 focus-visible:ring-2 focus-visible:ring-blue-500/40 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50 sm:h-9 sm:min-h-0"
							disabled={isBusy || !selectedFile}
							aria-disabled={isBusy || !selectedFile}
						>
							{#if loadingMode === 'preview'}
								<span class="loading loading-spinner loading-xs" aria-hidden="true"></span>
								Memeriksa berkas...
							{:else}
								<span aria-hidden="true"><Icon name="eye" class="h-3.5 w-3.5" /></span>
								Pratinjau Data
							{/if}
						</button>
					{:else}
						<button
							type="button"
							class="inline-flex min-h-[44px] cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-blue-600 px-4 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-blue-700 focus-visible:ring-2 focus-visible:ring-blue-500/40 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50 sm:h-9 sm:min-h-0"
							onclick={jalankanSimpan}
							disabled={isBusy || akanDitulis === 0}
							aria-disabled={isBusy || akanDitulis === 0}
						>
							{#if loadingMode === 'apply'}
								<span class="loading loading-spinner loading-xs" aria-hidden="true"></span>
								Menyimpan data...
							{:else}
								<span aria-hidden="true"><Icon name="check" class="h-3.5 w-3.5" /></span>
								Impor {akanDitulis} Siswa
							{/if}
						</button>
					{/if}
				{/if}
			</div>
		</div>
		<button type="button" class="modal-backdrop bg-transparent" onclick={tutup} aria-label="Tutup"
		></button>
	</dialog>
{/if}
