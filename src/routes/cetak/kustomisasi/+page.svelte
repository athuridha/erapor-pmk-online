<script lang="ts">
	import { untrack } from 'svelte';
	import { invalidate, invalidateAll } from '$app/navigation';
	import FormEnhance from '$lib/components/form-enhance.svelte';
	import Icon from '$lib/components/icon.svelte';
	import { toast } from '$lib/components/toast.svelte';

	interface CustomCetak {
		layout: {
			margin: string;
			fontSize: string;
			lineHeight: string;
			logoWidth: string;
			coverLogoWidth: string;
			watermarkWidth: string;
			watermarkOpacity: number;
			cellPadding: string;
			coverSectionGap: string;
			piagamPaddingTop: string;
			piagamPaddingBottom: string;
			piagamPaddingX: string;
			piagamLogoSize: string;
			piagamTitleSize: string;
			piagamNameSize: string;
			piagamRankSize: string;
			piagamTtdGap: string;
			piagamFooterPaddingX: string;
			piagamBgOpacity: number;
			piagamTextColor: string;
		};
		teks: {
			namaSekolah: string;
			npsn: string;
			jenjang: string;
			alamat: string;
			alamatJalan: string;
			kodePos: string;
			desa: string;
			kecamatan: string;
			kabupaten: string;
			provinsi: string;
			website: string;
			email: string;
			kota: string;
			labelMengetahui: string;
			tanggal: string;
			judul: Record<string, string>;
			subjudul: Record<string, string>;
			kopBaris: Record<string, string[]>;
			catatan: Record<string, string>;
			tampilkanFoto: boolean;
			tampilkanLogo: boolean;
			tampilkanLogoPemda: boolean;
			tampilkanNamaPemda: boolean;
			tampilkanWatermark: boolean;
			tampilkanPkl: boolean;
			piagamLabelSebagai: string;
			piagamTeksCapaian: string;
			piagamMotivasi: string;
			piagamLabelWali: string;
			piagamTampilkanKop: boolean;
			piagamTampilkanAlamat: boolean;
			piagamTampilkanRataRata: boolean;
			piagamTampilkanBg: boolean;
		};
		gambar: {
			logo: string | null;
			watermark: string | null;
		};
	}

	let { data } = $props();

	type Tab = 'teks' | 'gambar' | 'jarak';
	type Dokumen = 'cover' | 'biodata' | 'rapor' | 'piagam' | 'buku-induk' | 'transkrip-nilai';

	const DOKUMEN: Array<{ value: Dokumen; label: string }> = [
		{ value: 'cover', label: 'Cover' },
		{ value: 'biodata', label: 'Biodata' },
		{ value: 'rapor', label: 'Rapor' },
		{ value: 'piagam', label: 'Piagam' },
		{ value: 'buku-induk', label: 'Buku Induk' },
		{ value: 'transkrip-nilai', label: 'Transkrip Nilai' }
	];

	let tab = $state<Tab>('teks');
	let dokumen = $state<Dokumen>('cover');
	const sekolahSekarang = $derived(
		data.sekolahSekarang ?? {
			namaSekolah: '',
			npsn: '',
			jenjang: '',
			alamat: '',
			alamatJalan: '',
			kodePos: '',
			desa: '',
			kecamatan: '',
			kabupaten: '',
			provinsi: '',
			website: '',
			email: '',
			kota: '',
			tanggal: ''
		}
	);
	function buildInitialForm(): CustomCetak {
		const baseCustom = structuredClone(data.custom);
		const teksBase = baseCustom.teks;
		const sek = sekolahSekarang;
		return {
			...baseCustom,
			teks: {
				...teksBase,
				namaSekolah: teksBase.namaSekolah || sek.namaSekolah,
				npsn: teksBase.npsn || sek.npsn,
				jenjang: teksBase.jenjang || sek.jenjang,
				alamat: teksBase.alamat || sek.alamat,
				alamatJalan: teksBase.alamatJalan || sek.alamatJalan,
				kodePos: teksBase.kodePos || sek.kodePos,
				desa: teksBase.desa || sek.desa,
				kecamatan: teksBase.kecamatan || sek.kecamatan,
				kabupaten: teksBase.kabupaten || sek.kabupaten,
				provinsi: teksBase.provinsi || sek.provinsi,
				website: teksBase.website || sek.website,
				email: teksBase.email || sek.email,
				kota: teksBase.kota || sek.kota,
				tanggal: teksBase.tanggal || sek.tanggal,
				kopBaris: barisKop()
			}
		};
	}

	let form = $state<CustomCetak>(untrack(() => buildInitialForm()));
	let alamatSingleLineTouched = $state(false);

	function syncSingleLineAlamat() {
		if (alamatSingleLineTouched) return;
		form.teks.alamat = [
			form.teks.alamatJalan,
			form.teks.desa,
			form.teks.kecamatan,
			form.teks.kabupaten,
			form.teks.provinsi
		]
			.map((p) => p.trim())
			.filter((p) => p && p !== '-')
			.join(', ');
	}

	// Baris kop bawaan tiap dokumen (kementerian, republik, dinas, dst).
	function barisKop(): Record<string, string[]> {
		const custom = data.custom.teks.kopBaris ?? {};
		const bawaan = data.kopSekarang ?? {};
		const hasil: Record<string, string[]> = {};
		for (const item of DOKUMEN) {
			const tersimpan = Array.isArray(custom[item.value]) ? custom[item.value] : [];
			hasil[item.value] = tersimpan.length ? [...tersimpan] : [...(bawaan[item.value] ?? [])];
		}
		return hasil;
	}

	// Ukuran logo dalam px (slider 30-200). Nilai non-px jatuh ke 70.
	const logoPx = $derived.by(() => {
		const parsed = Number.parseFloat(String(form.layout.logoWidth).replace(',', '.'));
		if (!Number.isFinite(parsed)) return 70;
		return Math.min(200, Math.max(30, Math.round(parsed)));
	});

	function setLogoPx(value: number) {
		if (!Number.isFinite(value)) return;
		const clamped = Math.min(200, Math.max(30, Math.round(value)));
		form.layout.logoWidth = `${clamped}px`;
	}

	/** Konversi nilai ukuran (px/mm/pt) ke px untuk slider. */
	function ukuranKePx(value: string, fallback: number): number {
		const cocok = String(value)
			.trim()
			.match(/^([\d.,]+)\s*(px|mm|pt)?$/i);
		if (!cocok) return fallback;
		const angka = Number.parseFloat(cocok[1].replace(',', '.'));
		if (!Number.isFinite(angka)) return fallback;
		const satuan = (cocok[2] ?? 'px').toLowerCase();
		if (satuan === 'mm') return angka * 3.7795;
		if (satuan === 'pt') return angka * 1.3333;
		return angka;
	}

	// Ukuran logo cover (slider 40-260 px). 55mm bawaan template ≈ 208px.
	const coverLogoPx = $derived.by(() => {
		const px = ukuranKePx(String(form.layout.coverLogoWidth), 208);
		return Math.min(260, Math.max(40, Math.round(px)));
	});

	function setCoverLogoPx(value: number) {
		if (!Number.isFinite(value)) return;
		const clamped = Math.min(260, Math.max(40, Math.round(value)));
		form.layout.coverLogoWidth = `${clamped}px`;
	}
	let previewHtml = $state('');
	let previewLoading = $state(false);
	let previewError = $state('');
	let refreshTimer: ReturnType<typeof setTimeout> | null = null;
	let previewAbort: AbortController | null = null;
	let piagamBgNonce = $state(0);
	let piagamBgUploading = $state<'1' | '2' | null>(null);
	let piagamBgDeleting = $state<'1' | '2' | null>(null);
	let piagamBgFiles = $state<Record<'1' | '2', File | null>>({ '1': null, '2': null });
	const piagamBgStatus = $derived(data.piagamBgStatus ?? { '1': false, '2': false });

	const piagamLogoMm = $derived.by(() => {
		const raw = String(form.layout.piagamLogoSize ?? '20mm')
			.trim()
			.replace(',', '.');
		const parsed = Number.parseFloat(raw);
		if (!Number.isFinite(parsed)) return 20;
		return Math.min(35, Math.max(12, Math.round(parsed)));
	});

	function setPiagamLogoMm(value: number) {
		if (!Number.isFinite(value)) return;
		const clamped = Math.min(35, Math.max(12, Math.round(value)));
		form.layout.piagamLogoSize = `${clamped}mm`;
	}

	const formTanpaGambar = $derived({
		layout: form.layout,
		teks: form.teks
	});

	const daftarMurid = $derived(data.daftarMurid ?? []);
	// svelte-ignore state_referenced_locally
	let muridId = $state<number>(data.daftarMurid?.[0]?.id ?? 0);
	let templatePiagam = $state<'1' | '2'>('1');

	// Sinkronkan gambar dari server setiap kali unggahan/hapus selesai.
	$effect(() => {
		const gambar = data.custom?.gambar;
		if (!gambar) return;
		if (gambar.logo !== form.gambar.logo || gambar.watermark !== form.gambar.watermark) {
			form.gambar.logo = gambar.logo;
			form.gambar.watermark = gambar.watermark;
		}
	});

	function jadwalRefresh() {
		if (refreshTimer) clearTimeout(refreshTimer);
		refreshTimer = setTimeout(() => void refreshPreview(), 350);
	}

	async function refreshPreview() {
		if (!muridId) return;
		previewAbort?.abort();
		const controller = new AbortController();
		previewAbort = controller;
		previewLoading = true;
		previewError = '';
		try {
			const res = await fetch('/cetak/kustomisasi/preview', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({
					doc: dokumen,
					muridId,
					template: templatePiagam,
					custom: formTanpaGambar
				}),
				signal: controller.signal
			});
			if (controller.signal.aborted) return;
			if (!res.ok) {
				previewError = 'Preview gagal dimuat.';
				return;
			}
			const payload = await res.json();
			if (controller.signal.aborted) return;
			previewHtml = payload.html ?? '';
		} catch (error) {
			if (controller.signal.aborted) return;
			console.error('Preview kustomisasi gagal', error);
			previewError = 'Preview gagal dimuat.';
		} finally {
			if (previewAbort === controller) previewLoading = false;
		}
	}

	$effect(() => {
		// dependensi: dokumen, muridId, template, gambar, background piagam, serta isi form
		void JSON.stringify(formTanpaGambar);
		void form.gambar.logo;
		void form.gambar.watermark;
		void piagamBgNonce;
		void dokumen;
		void muridId;
		void templatePiagam;
		jadwalRefresh();
	});

	async function handleSimpan({ data: hasil }: { data?: Record<string, unknown> }) {
		await invalidateAll();
		await invalidate('app:sekolah');
		form = buildInitialForm();
		alamatSingleLineTouched = false;
		toast({
			message: typeof hasil?.message === 'string' ? hasil.message : 'Kustomisasi disimpan.',
			type: 'success'
		});
	}

	async function handleGambarSelesai() {
		await invalidateAll();
		void refreshPreview();
		toast({ message: 'Gambar kustomisasi diperbarui.', type: 'success' });
	}

	async function uploadPiagamBg(tpl: '1' | '2') {
		const file = piagamBgFiles[tpl];
		if (!file) {
			toast({ message: 'Pilih berkas background piagam terlebih dahulu.', type: 'warning' });
			return;
		}
		piagamBgUploading = tpl;
		try {
			const fd = new FormData();
			fd.append('bg', file);
			const res = await fetch(`/api/sekolah/piagam-bg/${tpl}`, {
				method: 'POST',
				body: fd
			});
			if (!res.ok) {
				const detail = await res.text().catch(() => '');
				throw new Error(detail || 'Gagal mengunggah background piagam.');
			}
			piagamBgFiles[tpl] = null;
			piagamBgNonce += 1;
			await invalidateAll();
			void refreshPreview();
			toast({ message: `Background piagam Template ${tpl} diperbarui.`, type: 'success' });
		} catch (error) {
			toast({
				message: error instanceof Error ? error.message : 'Gagal mengunggah background piagam.',
				type: 'error'
			});
		} finally {
			piagamBgUploading = null;
		}
	}

	async function hapusPiagamBg(tpl: '1' | '2') {
		piagamBgDeleting = tpl;
		try {
			const res = await fetch(`/api/sekolah/piagam-bg/${tpl}`, { method: 'DELETE' });
			if (!res.ok) {
				throw new Error('Gagal menghapus background piagam.');
			}
			piagamBgNonce += 1;
			await invalidateAll();
			void refreshPreview();
			toast({
				message: `Background piagam Template ${tpl} dikembalikan ke bawaan.`,
				type: 'success'
			});
		} catch (error) {
			toast({
				message: error instanceof Error ? error.message : 'Gagal menghapus background piagam.',
				type: 'error'
			});
		} finally {
			piagamBgDeleting = null;
		}
	}

	function resetPengaturanPiagam() {
		const def = data.defaults;
		if (!def) return;
		form.layout.piagamPaddingTop = def.layout.piagamPaddingTop;
		form.layout.piagamPaddingBottom = def.layout.piagamPaddingBottom;
		form.layout.piagamPaddingX = def.layout.piagamPaddingX;
		form.layout.piagamLogoSize = def.layout.piagamLogoSize;
		form.layout.piagamTitleSize = def.layout.piagamTitleSize;
		form.layout.piagamNameSize = def.layout.piagamNameSize;
		form.layout.piagamRankSize = def.layout.piagamRankSize;
		form.layout.piagamTtdGap = def.layout.piagamTtdGap;
		form.layout.piagamFooterPaddingX = def.layout.piagamFooterPaddingX;
		form.layout.piagamBgOpacity = def.layout.piagamBgOpacity;
		form.layout.piagamTextColor = def.layout.piagamTextColor;
		form.teks.piagamLabelSebagai = def.teks.piagamLabelSebagai;
		form.teks.piagamTeksCapaian = def.teks.piagamTeksCapaian;
		form.teks.piagamMotivasi = def.teks.piagamMotivasi;
		form.teks.piagamLabelWali = def.teks.piagamLabelWali;
		form.teks.piagamTampilkanKop = def.teks.piagamTampilkanKop;
		form.teks.piagamTampilkanAlamat = def.teks.piagamTampilkanAlamat;
		form.teks.piagamTampilkanRataRata = def.teks.piagamTampilkanRataRata;
		form.teks.piagamTampilkanBg = def.teks.piagamTampilkanBg;
		toast({ message: 'Pengaturan piagam dikembalikan ke standar bawaan.', type: 'success' });
	}
</script>

<div class="grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
	<div
		class="rounded-2xl border border-slate-200/75 bg-white p-4 shadow-[0_2px_10px_-4px_rgba(15,23,42,0.06)] sm:p-5 dark:border-zinc-800 dark:bg-zinc-900"
	>
		<div class="mb-4 border-b border-slate-200 pb-3 dark:border-zinc-800">
			<h1 class="text-xl font-bold tracking-tight text-slate-900 dark:text-zinc-100">
				Kustomisasi Cetak
			</h1>
			<p class="mt-0.5 text-xs text-slate-600 dark:text-zinc-400">
				Ubah teks, gambar, dan jarak/layout dokumen cetak. Perubahan langsung terlihat di preview
				sebelah kanan.
			</p>
		</div>

		<div
			role="tablist"
			class="mb-4 inline-flex flex-wrap gap-1 rounded-xl border border-slate-200 bg-slate-50 p-1 dark:border-zinc-800 dark:bg-zinc-800/60"
		>
			{#each [{ key: 'teks', label: 'Teks' }, { key: 'gambar', label: 'Gambar' }, { key: 'jarak', label: 'Jarak & Layout' }] as item (item.key)}
				<button
					type="button"
					role="tab"
					class="inline-flex h-8 items-center rounded-lg px-3 text-xs font-semibold transition-colors {tab ===
					item.key
						? 'bg-blue-600 text-white shadow-sm'
						: 'text-slate-700 hover:bg-white dark:text-zinc-300 dark:hover:bg-zinc-800'}"
					onclick={() => (tab = item.key as typeof tab)}
				>
					{item.label}
				</button>
			{/each}
		</div>

		{#if tab === 'gambar'}
			<div class="mb-4 space-y-4">
				<div class="grid gap-4 sm:grid-cols-2">
					<div
						class="rounded-xl border border-slate-200 bg-slate-50/50 p-3 dark:border-zinc-800 dark:bg-zinc-950/30"
					>
						<h3 class="mb-2 text-xs font-semibold text-slate-900 dark:text-zinc-100">Logo kop</h3>
						<div
							class="flex h-32 items-center justify-center overflow-hidden rounded-lg border border-slate-200 bg-white dark:border-zinc-800 dark:bg-zinc-900"
						>
							{#if form.gambar.logo}
								<img src={form.gambar.logo} alt="Logo kop" class="max-h-full max-w-full" />
							{:else}
								<span class="px-3 text-center text-xs text-slate-500 dark:text-zinc-400">
									Belum ada logo custom (pakai logo sekolah)
								</span>
							{/if}
						</div>
						<FormEnhance
							action="?/uploadGambar"
							enctype="multipart/form-data"
							showToast={false}
							onsuccess={handleGambarSelesai}
						>
							{#snippet children({ submitting })}
								<input type="hidden" name="jenis" value="logo" />
								<input
									type="file"
									name="file"
									accept="image/png,image/jpeg,image/webp"
									class="mt-2 block w-full text-xs text-slate-600 file:mr-2 file:h-8 file:cursor-pointer file:rounded-lg file:border file:border-[#7e8b9b] file:bg-white file:px-2.5 file:text-xs file:font-semibold file:text-slate-800 dark:text-zinc-400 dark:file:border-slate-500 dark:file:bg-zinc-900 dark:file:text-zinc-100"
									disabled={submitting}
								/>
								<button
									type="submit"
									class="mt-2 inline-flex h-8 items-center gap-1.5 rounded-xl bg-blue-600 px-3 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-blue-700 disabled:opacity-50"
									disabled={submitting}
								>
									<Icon name="save" class="h-3.5 w-3.5" />
									Unggah Logo
								</button>
							{/snippet}
						</FormEnhance>
						{#if form.gambar.logo}
							<FormEnhance action="?/hapusGambar" showToast={false} onsuccess={handleGambarSelesai}>
								{#snippet children({ submitting })}
									<input type="hidden" name="jenis" value="logo" />
									<button
										type="submit"
										class="mt-2 inline-flex h-8 items-center gap-1.5 rounded-lg border border-red-300 bg-red-50 px-3 text-xs font-semibold text-red-700 hover:bg-red-100 disabled:opacity-50 dark:border-red-900/60 dark:bg-red-950/50 dark:text-red-300"
										disabled={submitting}
									>
										<Icon name="del" class="h-3.5 w-3.5" />
										Hapus Logo
									</button>
								{/snippet}
							</FormEnhance>
						{/if}
					</div>

					<div
						class="rounded-xl border border-slate-200 bg-slate-50/50 p-3 dark:border-zinc-800 dark:bg-zinc-950/30"
					>
						<h3 class="mb-2 text-xs font-semibold text-slate-900 dark:text-zinc-100">
							Gambar watermark
						</h3>
						<div
							class="flex h-32 items-center justify-center overflow-hidden rounded-lg border border-slate-200 bg-white dark:border-zinc-800 dark:bg-zinc-900"
						>
							{#if form.gambar.watermark}
								<img src={form.gambar.watermark} alt="Watermark" class="max-h-full max-w-full" />
							{:else}
								<span class="px-3 text-center text-xs text-slate-500 dark:text-zinc-400">
									Kosong = pakai logo sekolah sebagai watermark
								</span>
							{/if}
						</div>
						<FormEnhance
							action="?/uploadGambar"
							enctype="multipart/form-data"
							showToast={false}
							onsuccess={handleGambarSelesai}
						>
							{#snippet children({ submitting })}
								<input type="hidden" name="jenis" value="watermark" />
								<input
									type="file"
									name="file"
									accept="image/png,image/jpeg,image/webp"
									class="mt-2 block w-full text-xs text-slate-600 file:mr-2 file:h-8 file:cursor-pointer file:rounded-lg file:border file:border-[#7e8b9b] file:bg-white file:px-2.5 file:text-xs file:font-semibold file:text-slate-800 dark:text-zinc-400 dark:file:border-slate-500 dark:file:bg-zinc-900 dark:file:text-zinc-100"
									disabled={submitting}
								/>
								<button
									type="submit"
									class="mt-2 inline-flex h-8 items-center gap-1.5 rounded-xl bg-blue-600 px-3 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-blue-700 disabled:opacity-50"
									disabled={submitting}
								>
									<Icon name="save" class="h-3.5 w-3.5" />
									Unggah Watermark
								</button>
							{/snippet}
						</FormEnhance>
						{#if form.gambar.watermark}
							<FormEnhance action="?/hapusGambar" showToast={false} onsuccess={handleGambarSelesai}>
								{#snippet children({ submitting })}
									<input type="hidden" name="jenis" value="watermark" />
									<button
										type="submit"
										class="mt-2 inline-flex h-8 items-center gap-1.5 rounded-lg border border-red-300 bg-red-50 px-3 text-xs font-semibold text-red-700 hover:bg-red-100 disabled:opacity-50 dark:border-red-900/60 dark:bg-red-950/50 dark:text-red-300"
										disabled={submitting}
									>
										<Icon name="del" class="h-3.5 w-3.5" />
										Hapus Watermark
									</button>
								{/snippet}
							</FormEnhance>
						{/if}
					</div>
				</div>

				<div class="grid gap-4 sm:grid-cols-2">
					{#each ['1', '2'] as const as tpl (tpl)}
						<div
							class="rounded-xl border border-slate-200 bg-slate-50/50 p-3 dark:border-zinc-800 dark:bg-zinc-950/30"
						>
							<div class="mb-2 flex items-center justify-between gap-2">
								<h3 class="text-xs font-semibold text-slate-900 dark:text-zinc-100">
									Background Piagam (Template {tpl})
								</h3>
								<span class="text-[11px] text-slate-500 dark:text-zinc-400">
									{piagamBgStatus[tpl] ? 'Kustom aktif' : 'Bawaan'}
								</span>
							</div>
							<div
								class="flex h-32 items-center justify-center overflow-hidden rounded-lg border border-slate-200 bg-white dark:border-zinc-800 dark:bg-zinc-900"
							>
								<img
									src={`/api/sekolah/piagam-bg/${tpl}?v=${piagamBgNonce}`}
									alt={`Background Piagam Template ${tpl}`}
									class="max-h-full max-w-full object-contain"
								/>
							</div>
							<input
								type="file"
								accept="image/png,image/jpeg,image/webp"
								class="mt-2 block w-full text-xs text-slate-600 file:mr-2 file:h-8 file:cursor-pointer file:rounded-lg file:border file:border-[#7e8b9b] file:bg-white file:px-2.5 file:text-xs file:font-semibold file:text-slate-800 dark:text-zinc-400 dark:file:border-slate-500 dark:file:bg-zinc-900 dark:file:text-zinc-100"
								onchange={(event) => {
									piagamBgFiles[tpl] = event.currentTarget.files?.[0] ?? null;
								}}
								disabled={piagamBgUploading === tpl || piagamBgDeleting === tpl}
							/>
							<div class="mt-2 flex flex-wrap gap-2">
								<button
									type="button"
									class="inline-flex h-8 items-center gap-1.5 rounded-xl bg-blue-600 px-3 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-blue-700 disabled:opacity-50"
									onclick={() => uploadPiagamBg(tpl)}
									disabled={piagamBgUploading === tpl || piagamBgDeleting === tpl}
								>
									<Icon name="save" class="h-3.5 w-3.5" />
									{piagamBgUploading === tpl ? 'Mengunggah...' : 'Unggah Background'}
								</button>
								{#if piagamBgStatus[tpl]}
									<button
										type="button"
										class="inline-flex h-8 items-center gap-1.5 rounded-lg border border-red-300 bg-red-50 px-3 text-xs font-semibold text-red-700 hover:bg-red-100 disabled:opacity-50 dark:border-red-900/60 dark:bg-red-950/50 dark:text-red-300"
										onclick={() => hapusPiagamBg(tpl)}
										disabled={piagamBgUploading === tpl || piagamBgDeleting === tpl}
									>
										<Icon name="del" class="h-3.5 w-3.5" />
										Kembalikan Bawaan
									</button>
								{/if}
							</div>
						</div>
					{/each}
				</div>
			</div>
		{/if}

		<FormEnhance action="?/simpan" showToast={false} onsuccess={handleSimpan}>
			{#snippet children({ submitting })}
				<input type="hidden" name="custom" value={JSON.stringify(formTanpaGambar)} />

				{#if tab === 'teks'}
					<div
						class="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs dark:border-zinc-800 dark:bg-zinc-800/50"
					>
						<div class="min-w-0">
							<p class="font-semibold text-slate-900 dark:text-zinc-100">
								Sertakan nilai PKL di rapor reguler
							</p>
							<p class="mt-0.5 text-xs text-slate-600 dark:text-zinc-400">
								Jika nonaktif, nilai PKL hanya dicetak terpisah di menu Cetak Rapor PKL.
							</p>
						</div>
						<button
							type="button"
							aria-pressed={form.teks.tampilkanPkl}
							class="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-xl border px-3.5 text-xs font-semibold transition-colors {form
								.teks.tampilkanPkl
								? 'border-blue-600 bg-blue-600 text-white hover:bg-blue-700'
								: 'border-[#7e8b9b] bg-white text-slate-800 hover:bg-slate-100 dark:border-zinc-500 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800'}"
							onclick={() => (form.teks.tampilkanPkl = !form.teks.tampilkanPkl)}
						>
							<span aria-hidden="true">
								<Icon name={form.teks.tampilkanPkl ? 'eye' : 'eye-off'} class="h-3.5 w-3.5" />
							</span>
							<span>{form.teks.tampilkanPkl ? 'Aktif di Rapor' : 'Nonaktif'}</span>
						</button>
					</div>

					<div class="mb-2 flex items-center justify-between gap-2">
						<span
							class="text-xs font-bold tracking-wide text-slate-700 uppercase dark:text-zinc-300"
						>
							Biodata Sekolah &amp; Cover Rapor (Sinkron Data Sekolah)
						</span>
						<a
							href="/sekolah/form?sekolahId=1"
							class="text-[11px] font-semibold text-blue-600 hover:underline dark:text-blue-400"
						>
							Buka Form Sekolah
						</a>
					</div>
					<div class="grid gap-3 sm:grid-cols-2">
						<label class="flex flex-col gap-1">
							<span class="text-xs font-semibold text-slate-700 dark:text-zinc-300"
								>Nama Sekolah</span
							>
							<div class="flex items-center gap-1">
								<input
									class="h-8 w-full rounded-xl border border-[#7e8b9b] bg-white px-2.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:border-blue-400"
									value={form.teks.namaSekolah}
									oninput={(event) => (form.teks.namaSekolah = event.currentTarget.value)}
								/>
								<button
									type="button"
									class="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-500 hover:bg-slate-50 hover:text-slate-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800"
									title="Kembalikan ke data sekolah"
									onclick={() => (form.teks.namaSekolah = sekolahSekarang.namaSekolah)}
								>
									<Icon name="close" class="h-3.5 w-3.5" />
								</button>
							</div>
						</label>
						<label class="flex flex-col gap-1">
							<span class="text-xs font-semibold text-slate-700 dark:text-zinc-300">NPSN</span>
							<div class="flex items-center gap-1">
								<input
									class="h-8 w-full rounded-xl border border-[#7e8b9b] bg-white px-2.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:border-blue-400"
									value={form.teks.npsn}
									oninput={(event) => (form.teks.npsn = event.currentTarget.value)}
								/>
								<button
									type="button"
									class="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-500 hover:bg-slate-50 hover:text-slate-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800"
									title="Kembalikan ke data sekolah"
									onclick={() => (form.teks.npsn = sekolahSekarang.npsn)}
								>
									<Icon name="close" class="h-3.5 w-3.5" />
								</button>
							</div>
						</label>
						<label class="flex flex-col gap-1">
							<span class="text-xs font-semibold text-slate-700 dark:text-zinc-300"
								>Jenjang di Cover</span
							>
							<div class="flex items-center gap-1">
								<input
									class="h-8 w-full rounded-xl border border-[#7e8b9b] bg-white px-2.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:border-blue-400"
									value={form.teks.jenjang}
									placeholder="Contoh: Sekolah Menengah Kejuruan (SMK)"
									oninput={(event) => (form.teks.jenjang = event.currentTarget.value)}
								/>
								<button
									type="button"
									class="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-500 hover:bg-slate-50 hover:text-slate-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800"
									title="Kembalikan ke data sekolah"
									onclick={() => (form.teks.jenjang = sekolahSekarang.jenjang)}
								>
									<Icon name="close" class="h-3.5 w-3.5" />
								</button>
							</div>
						</label>
						<label class="flex flex-col gap-1">
							<span class="text-xs font-semibold text-slate-700 dark:text-zinc-300">Kode Pos</span>
							<div class="flex items-center gap-1">
								<input
									class="h-8 w-full rounded-xl border border-[#7e8b9b] bg-white px-2.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:border-blue-400"
									value={form.teks.kodePos}
									oninput={(event) => (form.teks.kodePos = event.currentTarget.value)}
								/>
								<button
									type="button"
									class="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-500 hover:bg-slate-50 hover:text-slate-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800"
									title="Kosongkan kode pos"
									onclick={() => (form.teks.kodePos = '')}
								>
									<Icon name="close" class="h-3.5 w-3.5" />
								</button>
							</div>
						</label>
						<label class="flex flex-col gap-1 sm:col-span-2">
							<span class="text-xs font-semibold text-slate-700 dark:text-zinc-300"
								>Alamat Sekolah (Jalan)</span
							>
							<div class="flex items-center gap-1">
								<input
									class="h-8 w-full rounded-xl border border-[#7e8b9b] bg-white px-2.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:border-blue-400"
									value={form.teks.alamatJalan}
									placeholder="Contoh: Jl. Gono Tirtowidjojo"
									oninput={(event) => {
										form.teks.alamatJalan = event.currentTarget.value;
										syncSingleLineAlamat();
									}}
								/>
								<button
									type="button"
									class="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-500 hover:bg-slate-50 hover:text-slate-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800"
									title="Kosongkan alamat jalan"
									onclick={() => {
										form.teks.alamatJalan = '';
										syncSingleLineAlamat();
									}}
								>
									<Icon name="close" class="h-3.5 w-3.5" />
								</button>
							</div>
						</label>
						<label class="flex flex-col gap-1">
							<span class="text-xs font-semibold text-slate-700 dark:text-zinc-300"
								>Desa / Kelurahan</span
							>
							<div class="flex items-center gap-1">
								<input
									class="h-8 w-full rounded-xl border border-[#7e8b9b] bg-white px-2.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:border-blue-400"
									value={form.teks.desa}
									oninput={(event) => {
										form.teks.desa = event.currentTarget.value;
										syncSingleLineAlamat();
									}}
								/>
								<button
									type="button"
									class="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-500 hover:bg-slate-50 hover:text-slate-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800"
									title="Kosongkan desa/kelurahan"
									onclick={() => {
										form.teks.desa = '';
										syncSingleLineAlamat();
									}}
								>
									<Icon name="close" class="h-3.5 w-3.5" />
								</button>
							</div>
						</label>
						<label class="flex flex-col gap-1">
							<span class="text-xs font-semibold text-slate-700 dark:text-zinc-300">Kecamatan</span>
							<div class="flex items-center gap-1">
								<input
									class="h-8 w-full rounded-xl border border-[#7e8b9b] bg-white px-2.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:border-blue-400"
									value={form.teks.kecamatan}
									oninput={(event) => {
										form.teks.kecamatan = event.currentTarget.value;
										syncSingleLineAlamat();
									}}
								/>
								<button
									type="button"
									class="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-500 hover:bg-slate-50 hover:text-slate-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800"
									title="Kosongkan kecamatan"
									onclick={() => {
										form.teks.kecamatan = '';
										syncSingleLineAlamat();
									}}
								>
									<Icon name="close" class="h-3.5 w-3.5" />
								</button>
							</div>
						</label>
						<label class="flex flex-col gap-1">
							<span class="text-xs font-semibold text-slate-700 dark:text-zinc-300"
								>Kabupaten / Kota</span
							>
							<div class="flex items-center gap-1">
								<input
									class="h-8 w-full rounded-xl border border-[#7e8b9b] bg-white px-2.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:border-blue-400"
									value={form.teks.kabupaten}
									oninput={(event) => {
										form.teks.kabupaten = event.currentTarget.value;
										syncSingleLineAlamat();
									}}
								/>
								<button
									type="button"
									class="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-500 hover:bg-slate-50 hover:text-slate-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800"
									title="Kosongkan kabupaten/kota"
									onclick={() => {
										form.teks.kabupaten = '';
										syncSingleLineAlamat();
									}}
								>
									<Icon name="close" class="h-3.5 w-3.5" />
								</button>
							</div>
						</label>
						<label class="flex flex-col gap-1">
							<span class="text-xs font-semibold text-slate-700 dark:text-zinc-300">Provinsi</span>
							<div class="flex items-center gap-1">
								<input
									class="h-8 w-full rounded-xl border border-[#7e8b9b] bg-white px-2.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:border-blue-400"
									value={form.teks.provinsi}
									oninput={(event) => {
										form.teks.provinsi = event.currentTarget.value;
										syncSingleLineAlamat();
									}}
								/>
								<button
									type="button"
									class="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-500 hover:bg-slate-50 hover:text-slate-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800"
									title="Kosongkan provinsi"
									onclick={() => {
										form.teks.provinsi = '';
										syncSingleLineAlamat();
									}}
								>
									<Icon name="close" class="h-3.5 w-3.5" />
								</button>
							</div>
						</label>
						<label class="flex flex-col gap-1">
							<span class="text-xs font-semibold text-slate-700 dark:text-zinc-300">Website</span>
							<div class="flex items-center gap-1">
								<input
									class="h-8 w-full rounded-xl border border-[#7e8b9b] bg-white px-2.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:border-blue-400"
									value={form.teks.website}
									oninput={(event) => (form.teks.website = event.currentTarget.value)}
								/>
								<button
									type="button"
									class="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-500 hover:bg-slate-50 hover:text-slate-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800"
									title="Kosongkan website"
									onclick={() => (form.teks.website = '')}
								>
									<Icon name="close" class="h-3.5 w-3.5" />
								</button>
							</div>
						</label>
						<label class="flex flex-col gap-1">
							<span class="text-xs font-semibold text-slate-700 dark:text-zinc-300">E-mail</span>
							<div class="flex items-center gap-1">
								<input
									class="h-8 w-full rounded-xl border border-[#7e8b9b] bg-white px-2.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:border-blue-400"
									value={form.teks.email}
									oninput={(event) => (form.teks.email = event.currentTarget.value)}
								/>
								<button
									type="button"
									class="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-500 hover:bg-slate-50 hover:text-slate-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800"
									title="Kosongkan email"
									onclick={() => (form.teks.email = '')}
								>
									<Icon name="close" class="h-3.5 w-3.5" />
								</button>
							</div>
						</label>
						<label class="flex flex-col gap-1 sm:col-span-2">
							<span class="text-xs font-semibold text-slate-700 dark:text-zinc-300"
								>Alamat sekolah di kop (baris tunggal untuk Rapor)</span
							>
							<div class="flex items-center gap-1">
								<input
									class="h-8 w-full rounded-xl border border-[#7e8b9b] bg-white px-2.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:border-blue-400"
									value={form.teks.alamat}
									oninput={(event) => {
										alamatSingleLineTouched = true;
										form.teks.alamat = event.currentTarget.value;
									}}
								/>
								<button
									type="button"
									class="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-500 hover:bg-slate-50 hover:text-slate-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800"
									title="Samakan dengan rincian alamat di atas"
									onclick={() => {
										alamatSingleLineTouched = false;
										syncSingleLineAlamat();
									}}
								>
									<Icon name="close" class="h-3.5 w-3.5" />
								</button>
							</div>
						</label>
						<label class="flex flex-col gap-1">
							<span class="text-xs font-semibold text-slate-700 dark:text-zinc-300"
								>Kota penutup</span
							>
							<div class="flex items-center gap-1">
								<input
									class="h-8 w-full rounded-xl border border-[#7e8b9b] bg-white px-2.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:border-blue-400"
									value={form.teks.kota}
									oninput={(event) => (form.teks.kota = event.currentTarget.value)}
								/>
								<button
									type="button"
									class="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-500 hover:bg-slate-50 hover:text-slate-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800"
									title="Kembalikan ke data sekolah"
									onclick={() => (form.teks.kota = sekolahSekarang.kota)}
								>
									<Icon name="close" class="h-3.5 w-3.5" />
								</button>
							</div>
						</label>
						<label class="flex flex-col gap-1">
							<span class="text-xs font-semibold text-slate-700 dark:text-zinc-300"
								>Label penutup</span
							>
							<input
								class="h-8 w-full rounded-xl border border-[#7e8b9b] bg-white px-2.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:border-blue-400"
								bind:value={form.teks.labelMengetahui}
							/>
						</label>
						<label class="flex flex-col gap-1">
							<span class="text-xs font-semibold text-slate-700 dark:text-zinc-300"
								>Tanggal penutup</span
							>
							<div class="flex items-center gap-1">
								<input
									class="h-8 w-full rounded-xl border border-[#7e8b9b] bg-white px-2.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:border-blue-400"
									value={form.teks.tanggal}
									oninput={(event) => (form.teks.tanggal = event.currentTarget.value)}
								/>
								<button
									type="button"
									class="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-500 hover:bg-slate-50 hover:text-slate-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800"
									title="Kembalikan ke tanggal rapor"
									onclick={() => (form.teks.tanggal = '')}
								>
									<Icon name="close" class="h-3.5 w-3.5" />
								</button>
							</div>
						</label>
					</div>

					<div class="my-4 border-t border-slate-200 dark:border-zinc-800"></div>

					<div class="mb-3 flex flex-wrap items-center gap-2">
						<span class="text-xs font-semibold text-slate-700 dark:text-zinc-300">Teks dokumen</span
						>
						<div class="flex flex-wrap gap-1">
							{#each DOKUMEN as item (item.value)}
								<button
									type="button"
									class="inline-flex h-8 items-center rounded-lg border px-2.5 text-xs font-semibold transition-colors {dokumen ===
									item.value
										? 'border-blue-600 bg-blue-600 text-white shadow-sm'
										: 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800'}"
									onclick={() => (dokumen = item.value)}
								>
									{item.label}
								</button>
							{/each}
						</div>
					</div>

					<div class="grid gap-3 sm:grid-cols-2">
						<label class="flex flex-col gap-1">
							<span class="text-xs font-semibold text-slate-700 dark:text-zinc-300">Judul</span>
							<input
								class="h-8 w-full rounded-xl border border-[#7e8b9b] bg-white px-2.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:border-blue-400"
								value={form.teks.judul[dokumen]}
								oninput={(event) => (form.teks.judul[dokumen] = event.currentTarget.value)}
								placeholder="Kosong = bawaan"
							/>
						</label>
						<label class="flex flex-col gap-1">
							<span class="text-xs font-semibold text-slate-700 dark:text-zinc-300">Subjudul</span>
							<input
								class="h-8 w-full rounded-xl border border-[#7e8b9b] bg-white px-2.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:border-blue-400"
								value={form.teks.subjudul[dokumen]}
								oninput={(event) => (form.teks.subjudul[dokumen] = event.currentTarget.value)}
								placeholder="Kosong = bawaan"
							/>
						</label>
						<div class="flex flex-col gap-1 sm:col-span-2">
							<span class="text-xs font-semibold text-slate-700 dark:text-zinc-300">Baris kop</span>
							<div class="space-y-1.5">
								{#each form.teks.kopBaris[dokumen] as baris, index (index)}
									<div class="flex items-center gap-1">
										<span
											class="w-4 shrink-0 text-right text-[11px] text-slate-500 tabular-nums dark:text-zinc-400"
										>
											{index + 1}
										</span>
										<input
											class="h-8 w-full rounded-xl border border-[#7e8b9b] bg-white px-2.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:border-blue-400"
											value={baris}
											oninput={(event) => {
												const next = [...form.teks.kopBaris[dokumen]];
												next[index] = event.currentTarget.value;
												form.teks.kopBaris[dokumen] = next;
											}}
											placeholder="Teks baris kop"
										/>
										<button
											type="button"
											class="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-500 hover:bg-red-50 hover:text-red-700 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-400 dark:hover:bg-red-950/50 dark:hover:text-red-300"
											title="Hapus baris"
											onclick={() => {
												form.teks.kopBaris[dokumen] = form.teks.kopBaris[dokumen].filter(
													(_, i) => i !== index
												);
											}}
										>
											<Icon name="del" class="h-3.5 w-3.5" />
										</button>
									</div>
								{/each}
								{#if form.teks.kopBaris[dokumen].length === 0}
									<p class="text-xs italic text-slate-500 dark:text-zinc-400">
										Kosong = pakai kop bawaan.
									</p>
								{/if}
								<button
									type="button"
									class="inline-flex h-7 items-center gap-1 rounded-lg border border-[#7e8b9b] bg-white px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-500 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800"
									onclick={() => {
										form.teks.kopBaris[dokumen] = [...form.teks.kopBaris[dokumen], ''];
									}}
								>
									<Icon name="plus" class="h-3 w-3" />
									Tambah baris
								</button>
							</div>
						</div>
						<label class="flex flex-col gap-1 sm:col-span-2">
							<span class="text-xs font-semibold text-slate-700 dark:text-zinc-300"
								>Catatan kaki</span
							>
							<input
								class="h-8 w-full rounded-xl border border-[#7e8b9b] bg-white px-2.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:border-blue-400"
								value={form.teks.catatan[dokumen]}
								oninput={(event) => (form.teks.catatan[dokumen] = event.currentTarget.value)}
								placeholder="Contoh: Dokumen asli disimpan otomatis oleh sekolah"
							/>
						</label>
						{#if dokumen === 'rapor'}
							<div
								class="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs sm:col-span-2 dark:border-zinc-800 dark:bg-zinc-900/60"
							>
								<div>
									<p class="font-semibold text-slate-800 dark:text-zinc-100">
										Urutan &amp; Kelompok Mapel Rapor
									</p>
									<p class="text-[11px] text-slate-500 dark:text-zinc-400">
										Pengelompokan (Umum, Kejuruan, Mulok) dan urutan mata pelajaran per kelas diatur
										oleh Admin.
									</p>
								</div>
								<a
									href="/cetak/urutan-mapel"
									class="inline-flex h-8 shrink-0 items-center gap-1 rounded-xl border border-[#7e8b9b] bg-white px-3 text-xs font-semibold text-slate-800 hover:bg-slate-100 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800"
								>
									<Icon name="menu-drawer" class="h-3.5 w-3.5" />
									Atur Urutan Mapel
								</a>
							</div>
						{/if}
						{#if dokumen === 'piagam'}
							<div
								class="grid gap-3 rounded-xl border border-slate-200 bg-slate-50/70 p-3 sm:col-span-2 sm:grid-cols-2 dark:border-zinc-800 dark:bg-zinc-900/50"
							>
								<div class="sm:col-span-2">
									<p class="text-xs font-bold text-slate-800 dark:text-zinc-100">
										Teks &amp; Elemen Khusus Piagam
									</p>
								</div>
								<label class="flex flex-col gap-1">
									<span class="text-xs font-semibold text-slate-700 dark:text-zinc-300"
										>Label penghubung peringkat</span
									>
									<input
										class="h-8 w-full rounded-xl border border-[#7e8b9b] bg-white px-2.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:border-blue-400"
										bind:value={form.teks.piagamLabelSebagai}
										placeholder="SEBAGAI"
									/>
								</label>
								<label class="flex flex-col gap-1">
									<span class="text-xs font-semibold text-slate-700 dark:text-zinc-300"
										>Label jabatan kanan</span
									>
									<input
										class="h-8 w-full rounded-xl border border-[#7e8b9b] bg-white px-2.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:border-blue-400"
										bind:value={form.teks.piagamLabelWali}
										placeholder="Wali Kelas"
									/>
								</label>
								<label class="flex flex-col gap-1 sm:col-span-2">
									<span class="text-xs font-semibold text-slate-700 dark:text-zinc-300"
										>Kalimat capaian</span
									>
									<textarea
										rows="2"
										class="w-full rounded-xl border border-[#7e8b9b] bg-white px-2.5 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:border-blue-400"
										bind:value={form.teks.piagamTeksCapaian}
										placeholder="Kosong = kalimat bawaan template"></textarea>
									<span class="text-[11px] text-slate-500 dark:text-zinc-400">
										Placeholder yang tersedia: {'{rata_rata}'}, {'{kelas}'}, {'{semester}'}, {'{tahun_ajaran}'}.
									</span>
								</label>
								<label class="flex flex-col gap-1 sm:col-span-2">
									<span class="text-xs font-semibold text-slate-700 dark:text-zinc-300"
										>Kalimat motivasi</span
									>
									<textarea
										rows="2"
										class="w-full rounded-xl border border-[#7e8b9b] bg-white px-2.5 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:border-blue-400"
										bind:value={form.teks.piagamMotivasi}
										placeholder="Kosong = tidak ditampilkan"></textarea>
								</label>
								<div class="grid gap-2 sm:col-span-2 sm:grid-cols-3">
									<label class="flex cursor-pointer items-center gap-2">
										<input
											type="checkbox"
											class="toggle toggle-primary toggle-sm"
											bind:checked={form.teks.piagamTampilkanKop}
										/>
										<span class="text-xs font-medium text-slate-700 dark:text-zinc-300"
											>Tampilkan kop surat (Template 1)</span
										>
									</label>
									<label class="flex cursor-pointer items-center gap-2">
										<input
											type="checkbox"
											class="toggle toggle-primary toggle-sm"
											bind:checked={form.teks.piagamTampilkanAlamat}
										/>
										<span class="text-xs font-medium text-slate-700 dark:text-zinc-300"
											>Tampilkan alamat &amp; kontak di kop</span
										>
									</label>
									<label class="flex cursor-pointer items-center gap-2">
										<input
											type="checkbox"
											class="toggle toggle-primary toggle-sm"
											bind:checked={form.teks.piagamTampilkanRataRata}
										/>
										<span class="text-xs font-medium text-slate-700 dark:text-zinc-300"
											>Tampilkan nilai rata-rata</span
										>
									</label>
								</div>
							</div>
						{/if}
					</div>
				{:else if tab === 'gambar'}
					<div
						class="rounded-xl border border-slate-200 bg-slate-50/60 p-3 dark:border-zinc-800 dark:bg-zinc-950/30"
					>
						<h3 class="mb-2.5 text-xs font-semibold text-slate-900 dark:text-zinc-100">
							Opsi Tampilan Gambar
						</h3>
						<div class="grid gap-2 sm:grid-cols-3">
							<label class="flex cursor-pointer items-center gap-2">
								<input
									type="checkbox"
									class="toggle toggle-primary toggle-sm"
									bind:checked={form.teks.tampilkanLogo}
								/>
								<span class="text-xs font-medium text-slate-700 dark:text-zinc-300"
									>Tampilkan logo di kop</span
								>
							</label>
							<label class="flex cursor-pointer items-center gap-2">
								<input
									type="checkbox"
									class="toggle toggle-primary toggle-sm"
									bind:checked={form.teks.tampilkanWatermark}
								/>
								<span class="text-xs font-medium text-slate-700 dark:text-zinc-300"
									>Tampilkan watermark</span
								>
							</label>
							<label class="flex cursor-pointer items-center gap-2">
								<input
									type="checkbox"
									class="toggle toggle-primary toggle-sm"
									bind:checked={form.teks.tampilkanFoto}
								/>
								<span class="text-xs font-medium text-slate-700 dark:text-zinc-300"
									>Tampilkan foto murid</span
								>
							</label>
							<label class="flex cursor-pointer items-center gap-2">
								<input
									type="checkbox"
									class="toggle toggle-primary toggle-sm"
									bind:checked={form.teks.tampilkanLogoPemda}
								/>
								<span class="text-xs font-medium text-slate-700 dark:text-zinc-300"
									>Tampilkan logo Pemda (opsional)</span
								>
							</label>
							<label class="flex cursor-pointer items-center gap-2">
								<input
									type="checkbox"
									class="toggle toggle-primary toggle-sm"
									bind:checked={form.teks.tampilkanNamaPemda}
								/>
								<span class="text-xs font-medium text-slate-700 dark:text-zinc-300"
									>Tampilkan nama Pemda di kop (opsional)</span
								>
							</label>
							<label class="flex cursor-pointer items-center gap-2">
								<input
									type="checkbox"
									class="toggle toggle-primary toggle-sm"
									bind:checked={form.teks.piagamTampilkanBg}
								/>
								<span class="text-xs font-medium text-slate-700 dark:text-zinc-300"
									>Tampilkan background piagam</span
								>
							</label>
						</div>
					</div>
				{:else}
					<div class="grid gap-3 sm:grid-cols-2">
						<label class="flex flex-col gap-1">
							<span class="text-xs font-semibold text-slate-700 dark:text-zinc-300"
								>Margin halaman</span
							>
							<input
								class="h-8 w-full rounded-xl border border-[#7e8b9b] bg-white px-2.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:border-blue-400"
								bind:value={form.layout.margin}
								placeholder="20mm"
							/>
						</label>
						<label class="flex flex-col gap-1">
							<span class="text-xs font-semibold text-slate-700 dark:text-zinc-300"
								>Ukuran font dasar</span
							>
							<input
								class="h-8 w-full rounded-xl border border-[#7e8b9b] bg-white px-2.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:border-blue-400"
								bind:value={form.layout.fontSize}
								placeholder="11pt"
							/>
						</label>
						<label class="flex flex-col gap-1">
							<span class="text-xs font-semibold text-slate-700 dark:text-zinc-300"
								>Jarak antar baris</span
							>
							<input
								class="h-8 w-full rounded-xl border border-[#7e8b9b] bg-white px-2.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:border-blue-400"
								bind:value={form.layout.lineHeight}
								placeholder="1.4"
							/>
						</label>
						<div class="flex flex-col gap-1">
							<span class="text-xs font-semibold text-slate-700 dark:text-zinc-300"
								>Ukuran logo cover</span
							>
							<div class="flex items-center gap-2">
								<input
									type="range"
									class="range range-primary range-xs grow"
									min="40"
									max="260"
									step="1"
									value={coverLogoPx}
									oninput={(event) => setCoverLogoPx(Number(event.currentTarget.value))}
								/>
								<label
									class="flex h-8 w-24 shrink-0 items-center gap-1 rounded-lg border border-[#7e8b9b] bg-white px-2 dark:border-slate-500 dark:bg-zinc-900"
								>
									<input
										type="number"
										class="w-full bg-transparent text-right text-xs text-slate-900 focus:outline-none dark:text-zinc-100"
										min="40"
										max="260"
										step="1"
										value={coverLogoPx}
										oninput={(event) => {
											const raw = event.currentTarget.value;
											if (raw === '') return;
											setCoverLogoPx(Number(raw));
										}}
									/>
									<span class="text-xs text-slate-500 dark:text-zinc-400">px</span>
								</label>
							</div>
							<div class="mt-1 flex flex-wrap gap-1">
								{#each [{ label: 'Kecil', px: 120 }, { label: 'Sedang', px: 160 }, { label: 'Besar', px: 208 }] as preset (preset.px)}
									<button
										type="button"
										class="inline-flex h-6 items-center rounded border px-2 text-[11px] font-semibold transition-colors {coverLogoPx ===
										preset.px
											? 'border-blue-600 bg-blue-600 text-white'
											: 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300'}"
										onclick={() => setCoverLogoPx(preset.px)}
									>
										{preset.label}
									</button>
								{/each}
							</div>
							<p class="mt-0.5 text-[11px] text-slate-500 dark:text-zinc-400">
								Khusus logo di halaman cover.
							</p>
						</div>
						<div class="flex flex-col gap-1">
							<span class="text-xs font-semibold text-slate-700 dark:text-zinc-300"
								>Ukuran logo kop</span
							>
							<div class="flex items-center gap-2">
								<input
									type="range"
									class="range range-primary range-xs grow"
									min="30"
									max="200"
									step="1"
									value={logoPx}
									oninput={(event) => setLogoPx(Number(event.currentTarget.value))}
								/>
								<label
									class="flex h-8 w-24 shrink-0 items-center gap-1 rounded-xl border border-[#7e8b9b] bg-white px-2 dark:border-zinc-700 dark:bg-zinc-900"
								>
									<input
										type="number"
										class="w-full bg-transparent text-right text-xs text-slate-900 focus:outline-none dark:text-zinc-100"
										min="30"
										max="200"
										step="1"
										value={logoPx}
										oninput={(event) => {
											const raw = event.currentTarget.value;
											if (raw === '') return;
											setLogoPx(Number(raw));
										}}
									/>
									<span class="text-xs text-slate-500 dark:text-zinc-400">px</span>
								</label>
							</div>
							<div class="mt-1 flex flex-wrap gap-1">
								{#each [{ label: 'Kecil', px: 50 }, { label: 'Sedang', px: 70 }, { label: 'Besar', px: 100 }] as preset (preset.px)}
									<button
										type="button"
										class="inline-flex h-6 items-center rounded border px-2 text-[11px] font-semibold transition-colors {logoPx ===
										preset.px
											? 'border-blue-600 bg-blue-600 text-white'
											: 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300'}"
										onclick={() => setLogoPx(preset.px)}
									>
										{preset.label}
									</button>
								{/each}
							</div>
							<p class="mt-0.5 text-[11px] text-slate-500 dark:text-zinc-400">
								Berlaku untuk kop piagam, rapor, dan SPPD.
							</p>
						</div>
						<label class="flex flex-col gap-1">
							<span class="text-xs font-semibold text-slate-700 dark:text-zinc-300"
								>Lebar watermark</span
							>
							<input
								class="h-8 w-full rounded-xl border border-[#7e8b9b] bg-white px-2.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:border-blue-400"
								bind:value={form.layout.watermarkWidth}
								placeholder="45%"
							/>
						</label>
						<div class="flex flex-col gap-1">
							<span class="text-xs font-semibold text-slate-700 dark:text-zinc-300"
								>Opasitas watermark ({Math.round(form.layout.watermarkOpacity * 100)}%)</span
							>
							<div class="flex items-center gap-2">
								<input
									type="range"
									min="0"
									max="1"
									step="0.02"
									class="range range-primary range-xs grow"
									bind:value={form.layout.watermarkOpacity}
								/>
								<input
									type="number"
									min="0"
									max="1"
									step="0.01"
									class="h-8 w-20 shrink-0 rounded-xl border border-[#7e8b9b] bg-white px-2 text-right text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:border-blue-400"
									bind:value={form.layout.watermarkOpacity}
								/>
							</div>
						</div>
						<label class="flex flex-col gap-1">
							<span class="text-xs font-semibold text-slate-700 dark:text-zinc-300"
								>Padding sel tabel</span
							>
							<input
								class="h-8 w-full rounded-xl border border-[#7e8b9b] bg-white px-2.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:border-blue-400"
								bind:value={form.layout.cellPadding}
								placeholder="Kosong = bawaan template"
							/>
						</label>
						<label class="flex flex-col gap-1">
							<span class="text-xs font-semibold text-slate-700 dark:text-zinc-300"
								>Jarak antar bagian cover</span
							>
							<input
								class="h-8 w-full rounded-xl border border-[#7e8b9b] bg-white px-2.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:border-blue-400"
								bind:value={form.layout.coverSectionGap}
								placeholder="mis. 5mm (kosong = tanpa jarak)"
							/>
						</label>
					</div>

					<div
						class="mt-4 rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 dark:border-zinc-800 dark:bg-zinc-900/50"
					>
						<div
							class="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-2.5 dark:border-zinc-800"
						>
							<div>
								<h3 class="text-xs font-bold text-slate-900 dark:text-zinc-100">
									Pengaturan Khusus Piagam
								</h3>
								<p class="text-[11px] text-slate-500 dark:text-zinc-400">
									Atur posisi agar teks dan tanda tangan pas di bingkai piagam.
								</p>
							</div>
							<div class="flex flex-wrap items-center gap-1.5">
								{#if dokumen !== 'piagam'}
									<button
										type="button"
										class="inline-flex h-7 items-center rounded-lg border border-blue-200 bg-blue-50 px-2.5 text-[11px] font-semibold text-blue-700 hover:bg-blue-100 dark:border-blue-900/60 dark:bg-blue-950/50 dark:text-blue-300"
										onclick={() => (dokumen = 'piagam')}
									>
										Lihat Preview Piagam
									</button>
								{/if}
								<button
									type="button"
									class="inline-flex h-7 items-center rounded-lg border border-slate-200 bg-white px-2.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800"
									onclick={resetPengaturanPiagam}
								>
									Reset Piagam
								</button>
							</div>
						</div>

						<div class="grid gap-3 sm:grid-cols-2">
							<label class="flex flex-col gap-1">
								<span class="text-xs font-semibold text-slate-700 dark:text-zinc-300"
									>Padding atas piagam</span
								>
								<input
									class="h-8 w-full rounded-xl border border-[#7e8b9b] bg-white px-2.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:border-blue-400"
									bind:value={form.layout.piagamPaddingTop}
									placeholder="12mm"
								/>
							</label>
							<label class="flex flex-col gap-1">
								<span class="text-xs font-semibold text-slate-700 dark:text-zinc-300"
									>Padding bawah piagam</span
								>
								<input
									class="h-8 w-full rounded-xl border border-[#7e8b9b] bg-white px-2.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:border-blue-400"
									bind:value={form.layout.piagamPaddingBottom}
									placeholder="24mm"
								/>
								<span class="text-[11px] text-slate-500 dark:text-zinc-400">
									Perbesar jika nama TTD menyentuh hiasan bawah.
								</span>
							</label>
							<label class="flex flex-col gap-1">
								<span class="text-xs font-semibold text-slate-700 dark:text-zinc-300"
									>Padding kiri-kanan piagam</span
								>
								<input
									class="h-8 w-full rounded-xl border border-[#7e8b9b] bg-white px-2.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:border-blue-400"
									bind:value={form.layout.piagamPaddingX}
									placeholder="20mm"
								/>
							</label>
							<div class="flex flex-col gap-1">
								<span class="text-xs font-semibold text-slate-700 dark:text-zinc-300"
									>Ukuran logo piagam</span
								>
								<div class="flex items-center gap-2">
									<input
										type="range"
										min="12"
										max="35"
										step="1"
										class="range range-primary range-xs grow"
										value={piagamLogoMm}
										oninput={(event) => setPiagamLogoMm(Number(event.currentTarget.value))}
									/>
									<label
										class="flex h-8 w-24 shrink-0 items-center gap-1 rounded-xl border border-[#7e8b9b] bg-white px-2 dark:border-zinc-700 dark:bg-zinc-900"
									>
										<input
											type="number"
											min="12"
											max="35"
											step="1"
											class="w-full bg-transparent text-right text-xs text-slate-900 focus:outline-none dark:text-zinc-100"
											value={piagamLogoMm}
											oninput={(event) => {
												const raw = event.currentTarget.value;
												if (raw === '') return;
												setPiagamLogoMm(Number(raw));
											}}
										/>
										<span class="text-xs text-slate-500 dark:text-zinc-400">mm</span>
									</label>
								</div>
							</div>
							<label class="flex flex-col gap-1">
								<span class="text-xs font-semibold text-slate-700 dark:text-zinc-300"
									>Ukuran font judul piagam</span
								>
								<input
									class="h-8 w-full rounded-xl border border-[#7e8b9b] bg-white px-2.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:border-blue-400"
									bind:value={form.layout.piagamTitleSize}
									placeholder="24pt"
								/>
							</label>
							<label class="flex flex-col gap-1">
								<span class="text-xs font-semibold text-slate-700 dark:text-zinc-300"
									>Ukuran font nama murid</span
								>
								<input
									class="h-8 w-full rounded-xl border border-[#7e8b9b] bg-white px-2.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:border-blue-400"
									bind:value={form.layout.piagamNameSize}
									placeholder="20pt"
								/>
							</label>
							<label class="flex flex-col gap-1">
								<span class="text-xs font-semibold text-slate-700 dark:text-zinc-300"
									>Ukuran font peringkat</span
								>
								<input
									class="h-8 w-full rounded-xl border border-[#7e8b9b] bg-white px-2.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:border-blue-400"
									bind:value={form.layout.piagamRankSize}
									placeholder="18pt"
								/>
							</label>
							<label class="flex flex-col gap-1">
								<span class="text-xs font-semibold text-slate-700 dark:text-zinc-300"
									>Tinggi ruang tanda tangan</span
								>
								<input
									class="h-8 w-full rounded-xl border border-[#7e8b9b] bg-white px-2.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:border-blue-400"
									bind:value={form.layout.piagamTtdGap}
									placeholder="15mm"
								/>
							</label>
							<label class="flex flex-col gap-1">
								<span class="text-xs font-semibold text-slate-700 dark:text-zinc-300"
									>Jarak samping tanda tangan</span
								>
								<input
									class="h-8 w-full rounded-xl border border-[#7e8b9b] bg-white px-2.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:border-blue-400"
									bind:value={form.layout.piagamFooterPaddingX}
									placeholder="24mm"
								/>
							</label>
							<div class="flex flex-col gap-1">
								<span class="text-xs font-semibold text-slate-700 dark:text-zinc-300"
									>Opasitas background piagam ({Math.round(
										form.layout.piagamBgOpacity * 100
									)}%)</span
								>
								<div class="flex items-center gap-2">
									<input
										type="range"
										min="0"
										max="1"
										step="0.05"
										class="range range-primary range-xs grow"
										bind:value={form.layout.piagamBgOpacity}
									/>
									<input
										type="number"
										min="0"
										max="1"
										step="0.05"
										class="h-8 w-20 shrink-0 rounded-xl border border-[#7e8b9b] bg-white px-2 text-right text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:border-blue-400"
										bind:value={form.layout.piagamBgOpacity}
									/>
								</div>
							</div>
							<div class="flex flex-col gap-1 sm:col-span-2">
								<span class="text-xs font-semibold text-slate-700 dark:text-zinc-300"
									>Warna teks piagam</span
								>
								<div class="flex items-center gap-2">
									<input
										type="color"
										class="h-8 w-12 cursor-pointer rounded-lg border border-[#7e8b9b] bg-white p-0.5 dark:border-zinc-700 dark:bg-zinc-900"
										bind:value={form.layout.piagamTextColor}
									/>
									<input
										class="h-8 w-32 rounded-xl border border-[#7e8b9b] bg-white px-2.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:border-blue-400"
										bind:value={form.layout.piagamTextColor}
										placeholder="#000000"
									/>
								</div>
							</div>
						</div>
					</div>
				{/if}

				<div class="mt-5 flex justify-end border-t border-slate-200 pt-4 dark:border-zinc-800">
					<button
						type="submit"
						class="inline-flex h-9 items-center gap-1.5 rounded-xl bg-blue-600 px-4 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
						disabled={submitting}
					>
						{#if submitting}
							<span class="loading loading-spinner loading-sm"></span>
						{:else}
							<Icon name="save" class="h-4 w-4" />
						{/if}
						Simpan Kustomisasi
					</button>
				</div>
			{/snippet}
		</FormEnhance>
	</div>

	<div
		class="rounded-2xl border border-slate-200/75 bg-white p-4 shadow-[0_2px_10px_-4px_rgba(15,23,42,0.06)] sm:p-5 dark:border-zinc-800 dark:bg-zinc-900"
	>
		<div
			class="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3 dark:border-zinc-800"
		>
			<div>
				<h2 class="text-base font-bold text-slate-900 dark:text-zinc-100">Live Preview</h2>
				<p class="text-xs text-slate-600 dark:text-zinc-400">
					Perubahan langsung terlihat di bawah.
				</p>
			</div>
			<div class="flex flex-wrap items-center gap-2">
				<div class="flex flex-wrap gap-1">
					{#each DOKUMEN as item (item.value)}
						<button
							type="button"
							class="inline-flex h-8 items-center rounded-lg border px-2.5 text-xs font-semibold transition-colors {dokumen ===
							item.value
								? 'border-blue-600 bg-blue-600 text-white shadow-sm'
								: 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800'}"
							onclick={() => (dokumen = item.value)}
						>
							{item.label}
						</button>
					{/each}
				</div>
				{#if dokumen === 'piagam'}
					<div class="flex gap-1">
						{#each [{ v: '1', l: 'Template 1' }, { v: '2', l: 'Template 2' }] as tpl (tpl.v)}
							<button
								type="button"
								class="inline-flex h-8 items-center rounded-lg border px-2 text-xs font-semibold transition-colors {templatePiagam ===
								tpl.v
									? 'border-blue-600 bg-blue-600 text-white shadow-sm'
									: 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200'}"
								onclick={() => (templatePiagam = tpl.v as '1' | '2')}
							>
								{tpl.l}
							</button>
						{/each}
					</div>
				{/if}
				<div class="relative flex items-center">
					<select
						class="h-8 max-w-56 appearance-none truncate rounded-xl border border-[#7e8b9b] bg-white pr-7 pl-2.5 text-xs font-medium text-slate-900 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:border-blue-400"
						bind:value={muridId}
					>
						{#each daftarMurid as murid (murid.id)}
							<option value={murid.id}>{murid.nama}</option>
						{/each}
					</select>
					<span
						aria-hidden="true"
						class="pointer-events-none absolute right-2 flex items-center text-slate-500 dark:text-zinc-400"
					>
						<Icon name="down" class="h-3 w-3" />
					</span>
				</div>
			</div>
		</div>

		{#if previewError}
			<div
				class="mb-3 flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-900 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-200"
			>
				<Icon name="warning" class="h-4 w-4 shrink-0" />
				<span>{previewError}</span>
			</div>
		{/if}

		<div
			class="relative h-[70vh] overflow-hidden rounded-xl border border-slate-200 bg-slate-50 dark:border-zinc-800 dark:bg-zinc-950"
		>
			{#if previewLoading}
				<div class="absolute inset-0 flex items-center justify-center">
					<span class="loading loading-spinner loading-lg text-blue-600 dark:text-blue-400"></span>
				</div>
			{/if}
			<iframe
				title="Preview dokumen cetak"
				class="h-full w-full bg-white"
				sandbox=""
				srcdoc={previewHtml}
			></iframe>
		</div>
	</div>
</div>
