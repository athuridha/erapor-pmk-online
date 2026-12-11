<script lang="ts">
	import { onDestroy, untrack } from 'svelte';
	import { goto, invalidate, invalidateAll } from '$app/navigation';
	import { page } from '$app/state';
	import FormEnhance from '$lib/components/form-enhance.svelte';
	import Icon from '$lib/components/icon.svelte';
	import { toast } from '$lib/components/toast.svelte';

	import type { CustomCetak, DokumenCetak } from '$lib/server/cetak/customization';
	import GayaDokumen from './gaya-dokumen.svelte';
	import PratinjauPdf from './pratinjau-pdf.svelte';

	let { data } = $props();

	type Tab = 'teks' | 'gambar' | 'gaya' | 'jarak';

	const DOKUMEN = $derived(data.dokumenCetak);

	const tabs: Array<{ key: Tab; label: string }> = $derived([
		{ key: 'gaya', label: 'Per dokumen' },
		{ key: 'teks', label: 'Teks' },
		{ key: 'gambar', label: 'Gambar' },
		{ key: 'jarak', label: data.personal ? 'Tambahan' : 'Umum' }
	]);
	let tab = $state<Tab>('gaya');
	let dokumen = $state<DokumenCetak>(untrack(() => data.dokumenAktif));
	let cakupanGambar = $state<'global' | 'dokumen'>('dokumen');
	let mobilePanel = $state<'settings' | 'preview'>('settings');
	let savingDraft = $state(false);
	let changingDocument = $state(false);
	const drafPribadi = new Map<DokumenCetak, { form: CustomCetak; dasar: CustomCetak }>();
	const documentLabel = $derived(DOKUMEN.find((item) => item.value === dokumen)?.label ?? '');
	const fieldClass = 'min-h-11 w-full min-w-0 rounded-lg border border-slate-300 bg-white px-3 text-base text-slate-900 sm:text-sm dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100';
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
		if (data.personal) return baseCustom;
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
				tanggal: teksBase.tanggal,
				kopBaris: barisKop()
			}
		};
	}

	let form = $state<CustomCetak>(untrack(() => buildInitialForm()));
	let dasarPribadi = $state.raw<CustomCetak>(untrack(() => data.custom));
	const standardGambar = [
		{ jenis: 'logo', label: 'Logo sekolah', unggah: 'Unggah logo', hapus: 'Hapus logo', pakai: 'Pakai logo ini' },
		{ jenis: 'watermark', label: 'Watermark', unggah: 'Unggah watermark', hapus: 'Hapus watermark', pakai: 'Pakai watermark ini' }
	] as const;
	const piagamGambar = [
		{ jenis: 'piagam-1', label: 'Latar piagam template 1', unggah: 'Unggah latar', hapus: 'Hapus latar', pakai: '' },
		{ jenis: 'piagam-2', label: 'Latar piagam template 2', unggah: 'Unggah latar', hapus: 'Hapus latar', pakai: '' }
	] as const;
	const gambarCetak = $derived(data.personal && dokumen === 'piagam'
		? [...standardGambar, ...piagamGambar] : standardGambar);

	async function gantiDokumen(select: HTMLSelectElement) {
		const next = select.value as DokumenCetak;
		if (!data.personal) {
			dokumen = next;
			return;
		}
		drafPribadi.set(dokumen, { form: $state.snapshot(form), dasar: dasarPribadi });
		changingDocument = true;
		try {
			const url = new URL(page.url);
			url.searchParams.set('dokumen', next);
			await goto(url, { replaceState: true, noScroll: true, keepFocus: true });
		} catch {
			select.value = dokumen;
			toast({ message: 'Dokumen gagal dibuka. Coba lagi.', type: 'error' });
		} finally {
			changingDocument = false;
		}
	}

	$effect(() => {
		const next = data.dokumenAktif;
		if (!data.personal) return;
		untrack(() => {
			if (next === dokumen) return;
			const saved = buildInitialForm();
			const draft = drafPribadi.get(next);
			form = draft ? { ...draft.form, gambar: saved.gambar } : saved;
			dasarPribadi = draft?.dasar ?? data.custom;
			dokumen = next;
		});
	});

	function pakaiGambarDokumen(jenis: 'logo' | 'watermark', doc: DokumenCetak) {
		const draft = data.personal && doc !== dokumen ? drafPribadi.get(doc)?.form : form;
		const style = draft?.perDokumen[doc];
		if (!style) return;
		if (jenis === 'logo') style.logoSource = 'custom';
		else style.watermarkSource = 'custom';
	}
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
	function barisKop(): CustomCetak['teks']['kopBaris'] {
		const custom = data.custom.teks.kopBaris ?? {};
		const bawaan = data.kopSekarang ?? {};
		const hasil = {} as CustomCetak['teks']['kopBaris'];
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
	let previewPdf = $state.raw<Blob | null>(null);
	let previewLoading = $state(false);
	let previewError = $state('');
	let previewAbort: AbortController | null = null;
	let previewVersion = 0;
	let queuedPreview: { body: string; version: number } | null = null;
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
		teks: form.teks,
		perDokumen: form.perDokumen
	});

	const daftarMurid = $derived(data.daftarMurid ?? []);
	// svelte-ignore state_referenced_locally
	let muridId = $state<number>(data.daftarMurid?.[0]?.id ?? 0);
	let programId = $state(untrack(() => data.daftarProgram[0]?.id ?? 0));
	$effect(() => {
		const list = data.daftarProgram;
		const selected = untrack(() => programId);
		if (!list.some((program) => program.id === selected)) programId = list[0]?.id ?? 0;
	});
	let kelasId = $state(untrack(() => data.daftarKelas[0]?.id ?? 0));
	let templatePiagam = $state<'1' | '2'>('1');
	let raporPeriode = $state<'ras' | 'rts'>('ras');
	let previewWatermark = $state(true);
	let previewRetry = $state(0);
	const previewId = $derived(dokumen === 'rapor-program-unggulan' ? programId : dokumen === 'daftar-hadir-rapor' ? kelasId : muridId);
	const previewBody = $derived(
		previewId
			? JSON.stringify({ doc: dokumen, muridId, kelasId, programId, template: templatePiagam, raporPeriode,
					watermark: previewWatermark, custom: formTanpaGambar })
			: ''
	);

	// Sinkronkan gambar dari server setiap kali unggahan/hapus selesai.
	$effect(() => {
		const gambar = data.custom?.gambar;
		if (!gambar) return;
		form.gambar = structuredClone(gambar);
	});

	async function processPreview() {
		if (previewAbort || !queuedPreview) return;
		const { body, version } = queuedPreview;
		queuedPreview = null;
		const controller = new AbortController();
		previewAbort = controller;
		try {
			const res = await fetch('/cetak/kustomisasi/preview', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json', Accept: 'application/pdf, application/json' },
				body,
				signal: controller.signal
			});
			if (!res.ok || !res.headers.get('content-type')?.startsWith('application/pdf')) {
				const detail = await res.json().catch(() => null);
				throw new Error(
					typeof detail?.message === 'string'
						? detail.message
						: 'Pratinjau gagal dibuat. Coba muat ulang PDF.'
				);
			}
			const pdf = await res.blob();
			if (version === previewVersion) previewPdf = pdf;
		} catch (error) {
			if (version === previewVersion && !controller.signal.aborted) {
				previewPdf = null;
				previewError = error instanceof Error ? error.message : 'Pratinjau gagal dibuat.';
			}
		} finally {
			previewAbort = null;
			if (version === previewVersion) previewLoading = false;
			if (queuedPreview) void processPreview();
		}
	}

	$effect(() => {
		const body = previewBody;
		void form.gambar.logo;
		void form.gambar.logoDokumen[dokumen];
		void form.gambar.watermark;
		void form.gambar.watermarkDokumen[dokumen];
		void form.gambar.piagamBg;
		void piagamBgNonce;
		void previewRetry;
		const version = ++previewVersion;
		queuedPreview = null;
		previewLoading = Boolean(body);
		previewError = '';
		if (!body) {
			previewPdf = null;
			return;
		}

		const timer = setTimeout(() => {
			queuedPreview = { body, version };
			void processPreview();
		}, 650);
		return () => clearTimeout(timer);
	});

	onDestroy(() => {
		queuedPreview = null;
		previewAbort?.abort();
	});

	async function handleSimpan({ data: hasil }: { data?: Record<string, unknown> }) {
		await invalidateAll();
		if (data.personal) {
			drafPribadi.delete(dokumen);
			dasarPribadi = data.custom;
		}
		else await invalidate('app:sekolah');
		form = buildInitialForm();
		alamatSingleLineTouched = false;
		toast({
			message: typeof hasil?.message === 'string' ? hasil.message : 'Kustomisasi disimpan.',
			type: 'success'
		});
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

<div class="mx-auto max-w-[1650px] space-y-4">
	<header class="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 dark:border-zinc-800 dark:bg-zinc-900">
		<div class="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
			<div class="min-w-0 sm:self-center">
				<h1 class="text-xl font-bold tracking-tight text-slate-900 sm:text-2xl dark:text-zinc-100">Kustomisasi Cetak</h1>
				<p class="mt-1 max-w-xl text-sm text-slate-600 dark:text-zinc-400">
					{data.personal
						? 'Simpan tampilan dokumen untuk akunmu. Bagian yang belum kamu ubah mengikuti pengaturan sekolah.'
						: 'Simpan tampilan bawaan untuk semua akun. Pengaturan pribadi guru tetap dipakai saat mereka mencetak.'}
				</p>
			</div>
			<div class="grid items-end gap-2 sm:shrink-0 sm:grid-cols-[minmax(10rem,1fr)_auto]">
				<label class="flex min-w-0 flex-col gap-1.5 text-sm font-medium">
					Dokumen
					<select class={fieldClass} value={dokumen} disabled={changingDocument || savingDraft}
						onchange={(event) => gantiDokumen(event.currentTarget)}>
						{#each DOKUMEN as item (item.value)}
							<option value={item.value}>{item.label}</option>
						{/each}
					</select>
				</label>
				<button type="submit" form="print-customization" disabled={savingDraft || changingDocument}
					class="inline-flex min-h-11 items-center justify-center gap-2 justify-self-end rounded-xl bg-blue-600 px-3 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50">
					{#if savingDraft}
						<span class="loading loading-spinner loading-xs"></span>
					{:else}
						<Icon name="save" class="h-4 w-4" />
					{/if}
					{savingDraft ? 'Menyimpan…' : data.personal ? 'Simpan untuk saya' : 'Simpan untuk semua'}
				</button>
			</div>
		</div>
	</header>

	<div class="sticky top-14 z-20 grid grid-cols-2 gap-1 rounded-xl border border-slate-200 bg-white p-1 xl:hidden dark:border-zinc-800 dark:bg-zinc-900" role="group" aria-label="Tampilan kustomisasi">
		{#each [{ key: 'settings', label: 'Pengaturan' }, { key: 'preview', label: 'Pratinjau PDF' }] as panel (panel.key)}
			<button type="button" aria-pressed={mobilePanel === panel.key}
				class="min-h-11 rounded-lg px-2 text-sm font-semibold {mobilePanel === panel.key
					? 'bg-blue-50 text-blue-800 dark:bg-blue-950/60 dark:text-blue-200'
					: 'text-slate-600 hover:bg-slate-50 dark:text-zinc-400 dark:hover:bg-zinc-800'}"
				onclick={() => (mobilePanel = panel.key as typeof mobilePanel)}>
				{panel.label}
			</button>
		{/each}
	</div>

	<div class="grid items-start gap-4 xl:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]">
		<div class="print-editor min-w-0 rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 xl:block dark:border-zinc-800 dark:bg-zinc-900" class:hidden={mobilePanel !== 'settings'}>
			<div role="group" aria-label="Bagian pengaturan cetak"
				class="mb-5 grid grid-cols-2 gap-1 rounded-xl border border-slate-200 bg-slate-50 p-1 sm:grid-cols-4 dark:border-zinc-700 dark:bg-zinc-800/60">
				{#each tabs as item (item.key)}
					<button type="button" aria-pressed={tab === item.key}
						class="min-h-11 rounded-lg px-2 text-sm font-semibold transition-colors {tab === item.key
							? 'bg-white text-blue-800 shadow-2xs dark:bg-zinc-950 dark:text-blue-200'
							: 'text-slate-700 hover:bg-white dark:text-zinc-300 dark:hover:bg-zinc-900'}"
						onclick={() => (tab = item.key)}>
						{item.label}
					</button>
				{/each}
			</div>

		{#if tab === 'gambar'}
			<div class="mb-4 space-y-4">
				{#if data.personal}
					<p class="text-sm font-medium">Gambar pribadi untuk {documentLabel}</p>
				{:else}
				<label class="flex max-w-md flex-col gap-1.5 text-sm font-medium">
					Gambar untuk
					<select class={fieldClass} bind:value={cakupanGambar}>
						<option value="dokumen">{documentLabel} saja</option>
						<option value="global">Semua dokumen yang mengikuti gambar umum</option>
					</select>
				</label>
				{/if}

				<div class="grid gap-4 sm:grid-cols-2">
					{#each gambarCetak as item (item.jenis)}
						{@const scopeDoc = data.personal || cakupanGambar === 'dokumen' ? dokumen : ''}
						{@const kind = item.jenis === 'logo' || item.jenis === 'watermark' ? item.jenis : null}
						{@const docImages = kind === 'logo' ? form.gambar.logoDokumen : form.gambar.watermarkDokumen}
						{@const src = data.personal ? data.gambarPribadi?.[item.jenis] : scopeDoc ? docImages[scopeDoc] : kind && form.gambar[kind]}
						{@const sumber = scopeDoc && form.perDokumen[scopeDoc][item.jenis === 'logo' ? 'logoSource' : 'watermarkSource']}
						<div class="rounded-xl border border-slate-200 p-3 dark:border-zinc-800">
							<h3 class="mb-2 text-sm font-semibold">{item.label}</h3>
							<div class="flex h-32 items-center justify-center overflow-hidden rounded-lg border border-slate-200 bg-white p-2 dark:border-zinc-800 dark:bg-zinc-900">
								{#if src}
									<img src={src} alt={item.label} class="max-h-full max-w-full object-contain" />
								{:else}
									<span class="text-center text-sm text-slate-600 dark:text-zinc-400">Belum ada gambar yang diunggah.</span>
								{/if}
							</div>
							{#if kind && scopeDoc && src && sumber !== 'custom'}
								<button type="button" class="btn btn-outline mt-2 min-h-11" onclick={() => pakaiGambarDokumen(kind, scopeDoc)}>
									{item.pakai}
								</button>
							{/if}
							{#key scopeDoc}
								<FormEnhance
									action="?/uploadGambar"
									enctype="multipart/form-data"
									onsuccess={({ data: hasil }) => {
										const target = hasil?.dokumenGambar as DokumenCetak | undefined;
										if (kind && target && Object.hasOwn(form.perDokumen, target)) {
											pakaiGambarDokumen(kind, target);
										}
										if (!target || target === dokumen) previewRetry += 1;
									}}
								>
									{#snippet children({ submitting })}
										<input type="hidden" name="jenis" value={item.jenis} />
										<input type="hidden" name="dokumen" value={scopeDoc} />
										<input
											type="file"
											name="file"
											aria-label={item.label}
											accept="image/png,image/jpeg,image/webp"
											class="mt-2 block w-full text-sm file:mr-2 file:min-h-11 file:cursor-pointer file:rounded-lg file:border file:border-slate-400 file:bg-transparent file:px-2"
											disabled={submitting}
											required
										/>
										<button type="submit" class="btn btn-primary mt-2 min-h-11" disabled={submitting}>
											{item.unggah}
										</button>
									{/snippet}
								</FormEnhance>
								{#if src}
									<FormEnhance action="?/hapusGambar" onsuccess={() => {
											if (data.personal && kind === 'logo') form.perDokumen[dokumen].logoSource = data.custom.perDokumen[dokumen].logoSource;
											if (data.personal && kind === 'watermark') form.perDokumen[dokumen].watermarkSource = data.custom.perDokumen[dokumen].watermarkSource;
										}}>
										{#snippet children({ submitting })}
											<input type="hidden" name="jenis" value={item.jenis} />
											<input type="hidden" name="dokumen" value={scopeDoc} />
											<button type="submit" class="btn btn-outline mt-2 min-h-11" disabled={submitting}>
												{item.hapus}
											</button>
										{/snippet}
									</FormEnhance>
								{/if}
							{/key}
						</div>
					{/each}
				</div>
				<p class="text-sm text-slate-600 dark:text-zinc-400">Atur sumber dan ukuran logo serta watermark di tab Per dokumen.</p>

				{#if dokumen === 'piagam' && !data.personal}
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
				{/if}
			</div>
		{/if}

		<FormEnhance id="print-customization" action="?/simpan" showToast={false} onsuccess={handleSimpan}
			submitStateChange={(submitting) => (savingDraft = submitting)}
			onfailure={() => toast({ message: 'Pengaturan gagal disimpan. Coba simpan lagi.', type: 'error' })}>
				<input type="hidden" name="custom" value={JSON.stringify(formTanpaGambar)} />
				<input type="hidden" name="dokumen" value={dokumen} />
				{#if data.personal}
					<input type="hidden" name="ditampilkan" value={JSON.stringify({
						layout: dasarPribadi.layout, teks: dasarPribadi.teks, perDokumen: dasarPribadi.perDokumen
					})} />
				{/if}

				{#if tab === 'gaya'}
					<GayaDokumen bind:settings={form.perDokumen[dokumen]} defaults={data.defaults.perDokumen[dokumen]}
							doc={dokumen} baseMargin={form.layout.margin} baseWatermarkWidth={form.layout.watermarkWidth}
							baseWatermarkOpacity={form.layout.watermarkOpacity} onEditGambar={() => { cakupanGambar = 'dokumen'; tab = 'gambar'; }} />
				{:else if tab === 'teks'}
					{#if dokumen === 'rapor'}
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

					{/if}

					<details class="group mb-4 rounded-xl border border-slate-200 p-3 dark:border-zinc-700">
						<summary class="flex min-h-9 cursor-pointer items-center justify-between gap-2 font-semibold">
							{data.personal ? 'Identitas pada dokumen' : 'Identitas sekolah'}
							<span aria-hidden="true" class="group-open:rotate-180"><Icon name="down" class="h-4 w-4" /></span>
						</summary>

					<div class="mb-2 flex items-center justify-between gap-2">
						<span
							class="text-xs text-slate-600 dark:text-zinc-400"
						>
							{data.personal ? 'Teks ini dipakai pada PDF pribadi dokumen ini.' : 'Perubahan identitas berlaku juga di data sekolah.'}
						</span>
						{#if !data.personal}
						<a
							href="/sekolah/form?sekolahId=1"
							class="text-[11px] font-semibold text-blue-600 hover:underline dark:text-blue-400"
						>
							Buka Form Sekolah
						</a>
						{/if}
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
									placeholder={sekolahSekarang.tanggal || "Tanggal dokumen"}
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

					</details>
					<h2 class="mb-3 text-base font-semibold">Teks {documentLabel}</h2>

					<div class="grid gap-3 sm:grid-cols-2">
							<label class="flex flex-col gap-1 text-sm font-medium">
								Nama sekolah pada dokumen
								<input class={fieldClass} bind:value={form.perDokumen[dokumen].kopNama} placeholder={form.teks.namaSekolah} />
							</label>
							<label class="flex flex-col gap-1 text-sm font-medium">
								Alamat sekolah pada dokumen
								<input class={fieldClass} bind:value={form.perDokumen[dokumen].kopAlamat} placeholder={form.teks.alamat} />
							</label>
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
									>Tampilkan watermark umum</span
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

		</FormEnhance>
		{#if data.personal && data.adaPengaturanPribadi}
			<FormEnhance action="?/resetPribadi" class="mt-5 border-t border-slate-200 pt-3 dark:border-zinc-700"
				showToast={false} onsuccess={handleSimpan} submitStateChange={(submitting) => (savingDraft = submitting)}>
				{#snippet children({ submitting })}
					<input type="hidden" name="dokumen" value={dokumen} />
					<button type="button" class="btn btn-outline min-h-11" disabled={savingDraft || submitting || changingDocument}
						onclick={(event) => {
							if (confirm('Hapus pengaturan dan gambar pribadi untuk dokumen ini?')) event.currentTarget.form?.requestSubmit();
						}}>
						Gunakan pengaturan sekolah
					</button>
				{/snippet}
			</FormEnhance>
		{/if}
		</div>

		<aside aria-label="Pratinjau cetak" class="min-w-0 rounded-2xl border border-slate-200 bg-white p-3 sm:p-5 xl:sticky xl:top-17 xl:block dark:border-zinc-800 dark:bg-zinc-900" class:hidden={mobilePanel !== 'preview'}>
			<h2 class="text-base font-semibold text-slate-900 dark:text-zinc-100">Pratinjau PDF</h2>
			<div class="mt-3 grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto]">
				{#if dokumen === 'rapor-program-unggulan'}
					<label class="flex min-w-0 flex-col gap-1 text-sm font-medium">
						Program
						<select class={fieldClass} bind:value={programId} disabled={!data.daftarProgram.length}>
							{#if !data.daftarProgram.length}<option value={0}>Belum ada program</option>{/if}
							{#each data.daftarProgram as program (program.id)}<option value={program.id}>{program.nama}</option>{/each}
						</select>
					</label>
				{:else if dokumen === 'daftar-hadir-rapor'}
					<label class="flex min-w-0 flex-col gap-1 text-sm font-medium">
						Kelas
						<select class={fieldClass} bind:value={kelasId} disabled={!data.daftarKelas.length}>
							{#if !data.daftarKelas.length}<option value={0}>Belum ada kelas</option>{/if}
							{#each data.daftarKelas as kelas (kelas.id)}<option value={kelas.id}>{kelas.nama}</option>{/each}
						</select>
					</label>
				{:else}
				<label class="flex min-w-0 flex-col gap-1 text-sm font-medium">
					Murid
					<select class={fieldClass} bind:value={muridId} disabled={!daftarMurid.length}>
						{#if !daftarMurid.length}
							<option value={0}>Belum ada murid</option>
						{/if}
						{#each daftarMurid as murid (murid.id)}
							<option value={murid.id}>{murid.nama}</option>
						{/each}
					</select>
				</label>
				{/if}
				{#if dokumen === 'piagam'}
					<label class="flex min-w-0 flex-col gap-1 text-sm font-medium">
						Template Piagam
						<select class={fieldClass} bind:value={templatePiagam}>
							<option value="1">Template 1</option>
							<option value="2">Template 2</option>
						</select>
					</label>
				{:else if dokumen === 'rapor' || dokumen === 'daftar-hadir-rapor'}
					<label class="flex min-w-0 flex-col gap-1 text-sm font-medium">
						Periode
						<select class={fieldClass} bind:value={raporPeriode}>
							<option value="ras">Akhir semester</option>
							<option value="rts">Tengah semester</option>
						</select>
					</label>
				{/if}
			</div>
			{#if dokumen !== 'cover' && dokumen !== 'piagam'}
				<label class="mt-2 flex min-h-10 items-center gap-2 text-sm">
					<input type="checkbox" class="checkbox checkbox-primary checkbox-sm" bind:checked={previewWatermark} />
					Sertakan watermark di pratinjau
				</label>
			{/if}

			{#if previewError}
				<div class="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-900 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-200" role="alert">
					<span>{previewError}</span>
					<button type="button" class="min-h-11 px-1 font-semibold underline" onclick={() => (previewRetry += 1)}>
						Coba lagi
					</button>
				</div>
			{/if}

			<div class="mt-3">
				{#if previewId}
					<PratinjauPdf file={previewPdf} busy={previewLoading} filename={`Pratinjau-${dokumen}.pdf`}
						documentKey={`${dokumen}:${previewId}:${dokumen === 'piagam' ? templatePiagam : raporPeriode}`} />
				{:else}
					<p class="rounded-xl border border-dashed border-slate-300 p-6 text-sm text-slate-600 dark:border-zinc-700 dark:text-zinc-400">
						{data.personal && dokumen === 'daftar-hadir-rapor'
							? 'Pratinjau daftar hadir tersedia untuk kelas perwalianmu.'
							: 'Belum ada data semester aktif untuk pratinjau dokumen ini.'}
					</p>
				{/if}
			</div>
		</aside>
	</div>
</div>

<style>
	@media (max-width: 639px) {
		.print-editor :global(input:not([type='hidden'], [type='checkbox'], [type='range'], [type='color'])),
		.print-editor :global(textarea),
		.print-editor :global(select) {
			font-size: 1rem;
			min-height: 2.75rem;
		}
	}
</style>
