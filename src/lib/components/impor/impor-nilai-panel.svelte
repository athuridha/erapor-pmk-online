<script lang="ts">
	import type { PerubahanNilai } from '$lib/riwayat-nilai';
	import PerbandinganNilai from '$lib/components/asesmen-sumatif/PerbandinganNilai.svelte';
	import { formatNamaPeserta } from '$lib/nama-peserta';
	import { deserialize } from '$app/forms';
	import Icon from '$lib/components/icon.svelte';
	import { toast } from '$lib/components/toast.svelte';

	type KelasItem = { id: number; nama: string; fase?: string | null };
	type BarisPreview = {
		baris: number;
		muridNama: string | null;
		nis: string;
		masalah: string[];
	};
	type PreviewNilai = {
		comparison?: { token: string; rows: PerubahanNilai[] };
		ok: boolean;
		jenis: 'sumatif' | 'formatif';
		kelasId: number;
		kelasNama: string;
		totalNilai: number;
		barisValid: number;
		barisBermasalah: number;
		pesanUmum: string[];
		baris: BarisPreview[];
	};

	interface Props {
		kelasPilihan?: KelasItem[];
		scopeNote?: string;
	}

	let { kelasPilihan = [], scopeNote = '' }: Props = $props();

	let kelasId = $state('');
	let jenis = $state<'sumatif' | 'formatif'>('sumatif');
	let fileInput = $state<HTMLInputElement | null>(null);
	let berkas = $state<File | null>(null);
	let loading = $state<'idle' | 'template' | 'preview' | 'apply'>('idle');
	let errorMessage = $state('');
	let successMessage = $state('');
	let preview = $state<PreviewNilai | null>(null);

	const isBusy = $derived(loading !== 'idle');

	$effect(() => {
		if (kelasId && !kelasPilihan.some((k) => String(k.id) === kelasId)) {
			kelasId = '';
			preview = null;
		}
	});

	async function unduhTemplate() {
		if (!kelasId || isBusy) return;
		loading = 'template';
		errorMessage = '';
		try {
			const params = new URLSearchParams({ kelas_id: kelasId, jenis });
			const res = await fetch(`/api/nilai-akhir/impor-nilai/template?${params}`);
			if (!res.ok) {
				const txt = await res.text().catch(() => '');
				errorMessage = txt || 'Gagal membuat template nilai untuk kelas ini.';
				return;
			}
			const blob = await res.blob();
			const url = URL.createObjectURL(blob);
			const a = document.createElement('a');
			a.href = url;
			a.download = `Template Nilai ${jenis === 'sumatif' ? 'Sumatif' : 'Formatif'}.xlsx`;
			document.body.appendChild(a);
			a.click();
			URL.revokeObjectURL(url);
			document.body.removeChild(a);
		} catch {
			errorMessage = 'Koneksi terputus saat mengunduh template.';
		} finally {
			loading = 'idle';
		}
	}

	async function jalankan(mode: 'preview' | 'apply') {
		if (!kelasId || !berkas || isBusy) return;
		loading = mode;
		errorMessage = '';
		successMessage = '';
		try {
			const fd = new FormData();
			fd.set('kelasId', kelasId);
			fd.set('jenis', jenis);
			fd.set('berkas', berkas);
			if (mode === 'apply' && preview?.comparison) fd.set('konfirmasi', preview.comparison.token);
			preview = null;
			const url =
				mode === 'preview'
					? '/nilai-akhir/impor-nilai?/preview'
					: '/nilai-akhir/impor-nilai?/simpan';
			const res = await fetch(url, {
				method: 'POST',
				headers: { Accept: 'application/json' },
				body: fd
			});
			const parsed = deserialize(await res.text());
			if (parsed.type === 'failure') {
				errorMessage = String((parsed.data as { fail?: string })?.fail ?? 'Proses gagal.');
				return;
			}
			if (parsed.type !== 'success') {
				errorMessage = 'Terjadi galat saat memproses berkas nilai.';
				return;
			}
			const data = parsed.data as { preview?: PreviewNilai; message?: string };
			if (mode === 'preview' && data.preview) {
				preview = data.preview;
			} else if (mode === 'apply') {
				successMessage = data.message || 'Nilai berhasil disimpan.';
				preview = null;
				berkas = null;
				if (fileInput) fileInput.value = '';
				toast({ message: successMessage, type: 'success', persist: true });
			}
		} catch {
			errorMessage = 'Koneksi terputus saat mengirim berkas nilai.';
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
				Impor Rekap Nilai Mapel per Kelas
			</p>
			<p class="text-[11px] leading-relaxed text-slate-600 dark:text-zinc-400">
				{scopeNote ||
					'Pilih kelas dan jenis penilaian dulu untuk mengunduh template berisi daftar murid dan mapel kelas tersebut.'}
			</p>
		</div>
		<button
			type="button"
			onclick={unduhTemplate}
			disabled={isBusy || !kelasId}
			aria-disabled={isBusy || !kelasId}
			class="inline-flex min-h-[44px] shrink-0 cursor-pointer items-center gap-1.5 rounded-xl border border-blue-300 bg-white px-3 text-xs font-semibold text-blue-700 shadow-2xs transition-colors hover:bg-blue-50 focus-visible:ring-2 focus-visible:ring-blue-500/40 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50 sm:h-9 sm:min-h-0 dark:border-blue-800 dark:bg-zinc-900 dark:text-blue-300 dark:hover:bg-zinc-800"
		>
			{#if loading === 'template'}
				<span class="loading loading-spinner loading-xs" aria-hidden="true"></span>
			{:else}
				<span aria-hidden="true"><Icon name="download" class="h-3.5 w-3.5" /></span>
			{/if}
			Unduh Template Nilai
		</button>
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

	{#if successMessage}
		<div
			role="status"
			class="rounded-xl border border-emerald-200 bg-emerald-50/80 px-3.5 py-2.5 text-xs font-medium text-emerald-900 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-200"
		>
			{successMessage}
		</div>
	{/if}

	<form
		class="space-y-3.5"
		onsubmit={(e) => {
			e.preventDefault();
			void jalankan('preview');
		}}
	>
		<div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
			<div>
				<label
					for="pusat-impor-nilai-kelas"
					class="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-zinc-300"
				>
					Kelas
				</label>
				<div class="relative flex items-center">
					<select
						id="pusat-impor-nilai-kelas"
						bind:value={kelasId}
						onchange={() => (preview = null)}
						disabled={isBusy}
						class="min-h-[44px] w-full cursor-pointer appearance-none rounded-xl border border-[#7e8b9b] bg-white pr-8 pl-3 text-xs font-medium text-slate-900 focus:border-blue-600 focus-visible:ring-2 focus-visible:ring-blue-500/40 focus-visible:outline-none sm:h-9 sm:min-h-0 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
					>
						<option value="">Pilih kelas...</option>
						{#each kelasPilihan as k (k.id)}
							<option value={String(k.id)}>{k.nama}{k.fase ? ` (${k.fase})` : ''}</option>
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
					for="pusat-impor-nilai-jenis"
					class="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-zinc-300"
				>
					Jenis Penilaian
				</label>
				<div class="relative flex items-center">
					<select
						id="pusat-impor-nilai-jenis"
						bind:value={jenis}
						onchange={() => (preview = null)}
						disabled={isBusy}
						class="min-h-[44px] w-full cursor-pointer appearance-none rounded-xl border border-[#7e8b9b] bg-white pr-8 pl-3 text-xs font-medium text-slate-900 focus:border-blue-600 focus-visible:ring-2 focus-visible:ring-blue-500/40 focus-visible:outline-none sm:h-9 sm:min-h-0 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
					>
						<option value="sumatif">Sumatif (Nilai Akhir Mapel)</option>
						<option value="formatif">Formatif</option>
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

		<div>
			<label
				for="pusat-impor-nilai-file"
				class="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-zinc-300"
			>
				Berkas Excel Nilai (.xlsx)
			</label>
			<input
				id="pusat-impor-nilai-file"
				bind:this={fileInput}
				type="file"
				accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
				onchange={(e) => {
					berkas = (e.currentTarget as HTMLInputElement).files?.[0] ?? null;
					preview = null;
					errorMessage = '';
					successMessage = '';
				}}
				disabled={isBusy}
				class="file-input file-input-bordered min-h-[44px] w-full cursor-pointer rounded-xl border-[#7e8b9b] bg-white text-xs text-slate-900 focus:border-blue-600 focus-visible:ring-2 focus-visible:ring-blue-500/40 focus-visible:outline-none sm:min-h-0 dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100"
			/>
		</div>

		<div class="flex justify-end">
			<button
				type="submit"
				disabled={isBusy || !kelasId || !berkas}
				aria-disabled={isBusy || !kelasId || !berkas}
				class="inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-xl bg-blue-600 px-4 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-blue-700 focus-visible:ring-2 focus-visible:ring-blue-500/40 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50 sm:h-9 sm:min-h-0"
			>
				{#if loading === 'preview'}
					<span class="loading loading-spinner loading-xs" aria-hidden="true"></span>
					Memeriksa nilai...
				{:else}
					<span aria-hidden="true"><Icon name="eye" class="h-3.5 w-3.5" /></span>
					Pratinjau Nilai
				{/if}
			</button>
		</div>
	</form>

	{#if preview}
		<div class="space-y-3 border-t border-slate-200/80 pt-4 text-xs dark:border-zinc-800">
			<div class="flex flex-wrap gap-2 tabular-nums">
				<span
					class="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 font-semibold text-slate-800 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200"
				>
					Kelas {preview.kelasNama}
				</span>
				<span
					class="rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1 font-semibold text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/50 dark:text-emerald-300"
				>
					{preview.barisValid} baris valid ({preview.totalNilai} nilai)
				</span>
				{#if preview.barisBermasalah > 0}
					<span
						class="rounded-lg border border-red-200 bg-red-50 px-2.5 py-1 font-semibold text-red-700 dark:border-red-900/60 dark:bg-red-950/50 dark:text-red-300"
					>
						{preview.barisBermasalah} bermasalah
					</span>
				{/if}
			</div>

			{#if preview.comparison?.rows.length}
				<p>
					{preview.comparison.rows.length} perubahan nilai murid per mapel. Buka nama murid untuk membandingkan
					rinciannya.
				</p>
				{#if preview.jenis === 'sumatif'}<p>
						Jika komponen nilai sudah terisi, perubahan nilai akhir masuk ke kolom Revisi. Nilai TP
						tetap tersimpan.
					</p>{/if}
				<PerbandinganNilai rows={preview.comparison.rows} />
			{:else if preview.ok}<p>Tidak ada perubahan yang bisa disimpan.</p>{/if}
			{#if preview.pesanUmum.length > 0}
				<ul class="list-disc space-y-1 pl-5 text-red-700 dark:text-red-300">
					{#each preview.pesanUmum as pesan, i (i)}
						<li>{pesan}</li>
					{/each}
				</ul>
			{/if}

			{#if preview.baris.some((b) => b.masalah.length > 0)}
				<div
					class="max-h-56 overflow-auto rounded-xl border border-amber-200 bg-amber-50/60 p-3 dark:border-amber-900/50 dark:bg-amber-950/30"
				>
					<p class="mb-1.5 font-semibold text-amber-900 dark:text-amber-200">
						Baris yang perlu diperiksa:
					</p>
					<ul class="space-y-1 text-[11px] text-amber-900 dark:text-amber-200">
						{#each preview.baris.filter((b) => b.masalah.length > 0).slice(0, 20) as b (b.baris)}
							<li>
								Baris {b.baris} ({formatNamaPeserta(b.muridNama) || b.nis}): {b.masalah.join('; ')}
							</li>
						{/each}
					</ul>
				</div>
			{/if}

			<div class="flex flex-wrap items-center justify-between gap-2">
				<a
					href="/nilai-akhir/impor-nilai?jenis={jenis}"
					class="text-xs font-semibold text-blue-700 hover:underline dark:text-blue-400"
				>
					Lihat pratinjau tabel penuh di halaman Impor Nilai
				</a>
				<button
					type="button"
					onclick={() => void jalankan('apply')}
					disabled={isBusy || !preview.ok || !preview.comparison?.rows.length}
					aria-disabled={isBusy || !preview.ok || !preview.comparison?.rows.length}
					class="inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-xl bg-blue-600 px-4 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-blue-700 focus-visible:ring-2 focus-visible:ring-blue-500/40 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50 sm:h-9 sm:min-h-0"
				>
					{#if loading === 'apply'}
						<span class="loading loading-spinner loading-xs" aria-hidden="true"></span>
						Menyimpan nilai...
					{:else}
						<span aria-hidden="true"><Icon name="save" class="h-3.5 w-3.5" /></span>
						Simpan {preview.comparison?.rows.length ?? 0} perubahan
					{/if}
				</button>
			</div>
		</div>
	{/if}
</div>
