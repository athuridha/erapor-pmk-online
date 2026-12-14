<script lang="ts">
	import { formatNamaPeserta } from '$lib/nama-peserta';
	import { invalidate } from '$app/navigation';
	import ExcelQuickImport from '$lib/components/excel-quick-import.svelte';
	import FormEnhance from '$lib/components/form-enhance.svelte';
	import Icon from '$lib/components/icon.svelte';
	import GenerateCatatanPklModal, {
		type GeneratedPklResult
	} from '$lib/components/prakerin/GenerateCatatanPklModal.svelte';
	import {
		extractActionError,
		formatPeriodePkl,
		resolvePredikatPkl
	} from '$lib/components/prakerin/helpers';
	import type { NilaiSel, Tujuan } from '$lib/components/prakerin/types';

	type KelompokDetail = {
		id: number;
		kelasId: number;
		nama: string | null;
		skPenugasan: string | null;
		tanggalMulai: string | null;
		tanggalSelesai: string | null;
		lokasi: string | null;
		catatan: string | null;
		kelas: { nama: string; fase: string | null } | null;
		perusahaan: { nama: string } | null;
		pembimbing: { nama: string } | null;
	};

	type AnggotaNilai = {
		id: number;
		muridId: number;
		catatan: string | null;
		murid: { nama: string; nisn: string } | null;
	};

	interface PageData {
		authorized: boolean;
		kelompok: KelompokDetail | null;
		anggota: AnggotaNilai[];
		tujuan: Tujuan[];
		nilaiMap: Record<number, Record<number, NilaiSel>>;
	}

	let { data }: { data: PageData } = $props();

	const canManage = $derived(data.authorized);
	const kelompokId = $derived(data.kelompok?.id ?? 0);

	/* ===== reactive draft state (single source of truth for mobile & desktop) ===== */
	let scoreDrafts = $state<Record<string, string>>({});
	let descDrafts = $state<Record<string, string>>({});
	let catatanDrafts = $state<Record<number, string>>({});
	let baselineScores = $state<Record<string, string>>({});
	let baselineDescs = $state<Record<string, string>>({});
	let baselineCatatan = $state<Record<number, string>>({});

	let searchMurid = $state('');
	let saveError = $state<string | null>(null);
	let saveSuccessMessage = $state<string | null>(null);
	let submitting = $state(false);
	let aiCatatanOpen = $state(false);

	function cellKey(muridId: number, tujuanId: number) {
		return `${muridId}_${tujuanId}`;
	}

	function buildInitialDrafts() {
		const nextScores: Record<string, string> = {};
		const nextDescs: Record<string, string> = {};
		const nextCatatan: Record<number, string> = {};

		for (const member of data.anggota) {
			nextCatatan[member.muridId] = member.catatan ?? '';
			for (const tp of data.tujuan) {
				const key = cellKey(member.muridId, tp.id);
				const cell = data.nilaiMap[member.muridId]?.[tp.id];
				nextScores[key] = cell?.nilais ?? '';
				nextDescs[key] = cell?.catatan ?? '';
			}
		}

		scoreDrafts = { ...nextScores };
		descDrafts = { ...nextDescs };
		catatanDrafts = { ...nextCatatan };
		baselineScores = nextScores;
		baselineDescs = nextDescs;
		baselineCatatan = nextCatatan;
	}

	$effect(() => {
		// Re-seed draft states when loaded data changes (initial render or invalidate).
		void data.kelompok?.id;
		void data.anggota;
		void data.tujuan;
		void data.nilaiMap;
		buildInitialDrafts();
	});

	function updateScore(muridId: number, tujuanId: number, value: string) {
		saveError = null;
		saveSuccessMessage = null;
		scoreDrafts[cellKey(muridId, tujuanId)] = value;
	}

	function updateDesc(muridId: number, tujuanId: number, value: string) {
		saveError = null;
		saveSuccessMessage = null;
		descDrafts[cellKey(muridId, tujuanId)] = value;
	}

	function updateCatatan(muridId: number, value: string) {
		saveError = null;
		saveSuccessMessage = null;
		catatanDrafts[muridId] = value;
	}

	function isInvalidScore(raw: string | undefined): boolean {
		if (!raw) return false;
		const trimmed = raw.trim().replace(',', '.');
		if (!trimmed) return false;
		const n = Number(trimmed);
		return !Number.isFinite(n) || n < 0 || n > 100;
	}

	const invalidCellCount = $derived.by(() => {
		let count = 0;
		for (const member of data.anggota) {
			for (const tp of data.tujuan) {
				if (isInvalidScore(scoreDrafts[cellKey(member.muridId, tp.id)])) count += 1;
			}
		}
		return count;
	});

	const totalAspek = $derived(data.anggota.length * data.tujuan.length);
	const terisiCount = $derived.by(() => {
		let count = 0;
		for (const member of data.anggota) {
			for (const tp of data.tujuan) {
				const raw = (scoreDrafts[cellKey(member.muridId, tp.id)] ?? '').trim();
				if (raw !== '' && !isInvalidScore(raw)) count += 1;
			}
		}
		return count;
	});
	const progresPct = $derived(totalAspek > 0 ? Math.round((terisiCount / totalAspek) * 100) : 0);

	const isDirty = $derived.by(() => {
		for (const member of data.anggota) {
			if ((catatanDrafts[member.muridId] ?? '') !== (baselineCatatan[member.muridId] ?? '')) {
				return true;
			}
			for (const tp of data.tujuan) {
				const key = cellKey(member.muridId, tp.id);
				if ((scoreDrafts[key] ?? '') !== (baselineScores[key] ?? '')) return true;
				if ((descDrafts[key] ?? '') !== (baselineDescs[key] ?? '')) return true;
			}
		}
		return false;
	});

	const filteredAnggota = $derived.by(() => {
		const q = searchMurid.trim().toLowerCase();
		if (!q) return data.anggota;
		return data.anggota.filter((member) => {
			const nama = (member.murid?.nama ?? '').toLowerCase();
			const nisn = (member.murid?.nisn ?? '').toLowerCase();
			return nama.includes(q) || nisn.includes(q);
		});
	});

	function memberFilledCount(muridId: number): number {
		let count = 0;
		for (const tp of data.tujuan) {
			const raw = (scoreDrafts[cellKey(muridId, tp.id)] ?? '').trim();
			if (raw !== '' && !isInvalidScore(raw)) count += 1;
		}
		return count;
	}

	const aiStudentInputs = $derived(
		data.anggota.map((member) => ({
			muridId: member.muridId,
			nama: member.murid?.nama ?? `Murid #${member.muridId}`,
			scores: data.tujuan.map((tp) => {
				const raw = (scoreDrafts[cellKey(member.muridId, tp.id)] ?? '').trim().replace(',', '.');
				const num = raw ? Number(raw) : NaN;
				return {
					tujuanId: tp.id,
					skor: Number.isFinite(num) && num >= 0 && num <= 100 ? num : null
				};
			})
		}))
	);

	function applyAiResults(items: GeneratedPklResult[], overwrite: boolean) {
		saveError = null;
		saveSuccessMessage = null;
		for (const item of items) {
			if (item.catatanUmum && (overwrite || !(catatanDrafts[item.muridId] ?? '').trim())) {
				catatanDrafts[item.muridId] = item.catatanUmum;
			}
			for (const [tIdStr, desc] of Object.entries(item.deskripsiByTujuan)) {
				const tId = Number(tIdStr);
				const key = cellKey(item.muridId, tId);
				if (desc && (overwrite || !(descDrafts[key] ?? '').trim())) {
					descDrafts[key] = desc;
				}
			}
		}
	}
</script>

{#if !data.authorized || !data.kelompok}
	<div
		role="alert"
		class="rounded-2xl border border-amber-200 bg-amber-50 p-5 text-xs text-amber-950 dark:border-amber-900/60 dark:bg-amber-950/35 dark:text-amber-200"
	>
		<div class="flex items-start gap-3">
			<span aria-hidden="true" class="mt-0.5 shrink-0 text-amber-700 dark:text-amber-400">
				<Icon name="warning" class="h-4.5 w-4.5" />
			</span>
			<div>
				<h1 class="text-sm font-bold text-amber-950 dark:text-amber-100">
					{!data.authorized ? 'Akses dibatasi' : 'Kelompok PKL tidak ditemukan'}
				</h1>
				<p class="mt-1 text-xs text-amber-900 dark:text-amber-200/90">
					{!data.authorized
						? 'Anda tidak memiliki izin untuk mengisi nilai PKL.'
						: 'Kelompok PKL yang diminta tidak tersedia atau tidak berada di semester aktif.'}
				</p>
				<a
					href="/prakerin"
					class="mt-3 inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-amber-300 bg-white px-3.5 text-xs font-semibold text-amber-950 hover:bg-amber-100 focus-visible:outline-2 focus-visible:outline-blue-600 sm:min-h-9 dark:border-amber-800 dark:bg-zinc-900 dark:text-amber-100"
				>
					<span aria-hidden="true"><Icon name="left" class="h-3.5 w-3.5" /></span>
					<span>Kembali ke PKL</span>
				</a>
			</div>
		</div>
	</div>
{:else}
	<div class="space-y-4">
		<!-- ==================== Header Kelompok Nilai PKL ==================== -->
		<section
			class="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-[0_2px_10px_-4px_rgba(15,23,42,0.06)] sm:p-5 dark:border-zinc-800 dark:bg-zinc-900"
		>
			<div
				class="flex flex-col gap-3 border-b border-slate-200/70 pb-4 lg:flex-row lg:items-start lg:justify-between dark:border-zinc-800"
			>
				<div class="min-w-0">
					<div class="flex flex-wrap items-center gap-2">
						<h1 class="text-xl font-bold tracking-tight text-slate-900 dark:text-zinc-100">
							{data.kelompok.nama ?? `Kelompok #${data.kelompok.id}`}
						</h1>
						{#if data.kelompok.kelas?.nama}
							<span
								class="rounded-full border border-blue-200 bg-blue-50 px-2.5 py-0.5 text-[11px] font-semibold text-blue-700 dark:border-blue-900/60 dark:bg-blue-950/60 dark:text-blue-300"
							>
								{data.kelompok.kelas.fase
									? `${data.kelompok.kelas.nama} (${data.kelompok.kelas.fase})`
									: data.kelompok.kelas.nama}
							</span>
						{/if}
						{#if totalAspek > 0}
							<span
								class={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold tabular-nums ${
									terisiCount >= totalAspek
										? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/50 dark:text-emerald-300'
										: 'border-slate-200 bg-slate-100 text-slate-700 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200'
								}`}
							>
								Terisi {terisiCount}/{totalAspek} aspek ({progresPct}%)
							</span>
						{/if}
					</div>
					<p class="mt-1 text-xs text-slate-600 dark:text-zinc-400">
						{data.kelompok.perusahaan?.nama ?? 'Perusahaan mitra belum ditautkan'}
					</p>
				</div>

				<div class="flex flex-wrap items-center gap-2">
					<ExcelQuickImport
						templateUrl={`/api/prakerin/template?kelompok_id=${data.kelompok.id}`}
						importUrl={`/api/prakerin/import?kelompok_id=${data.kelompok.id}`}
						disabled={!canManage || data.tujuan.length === 0 || data.anggota.length === 0}
						disabledTitle={!canManage
							? 'Anda tidak memiliki izin'
							: 'Tambahkan tujuan dan anggota PKL terlebih dahulu'}
						onSuccess={() => invalidate('app:prakerin')}
					/>
					<a
						href="/prakerin"
						class="inline-flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-xl border border-[#7e8b9b] bg-white px-3.5 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 sm:min-h-9 sm:flex-initial dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800"
					>
						<span aria-hidden="true"><Icon name="left" class="h-3.5 w-3.5" /></span>
						<span>Kembali ke PKL</span>
					</a>
					<a
						href={`/cetak/rapor-pkl.pdf?kelompok=${data.kelompok.id}`}
						target="_blank"
						rel="noopener noreferrer"
						class="inline-flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-xl border border-[#7e8b9b] bg-white px-3.5 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 sm:min-h-9 sm:flex-initial dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800"
						title="Unduh/cetak PDF Rapor PKL kelompok ini"
					>
						<span aria-hidden="true"><Icon name="print" class="h-3.5 w-3.5" /></span>
						<span>Cetak Rapor PKL</span>
					</a>
				</div>
			</div>

			<!-- Ringkasan Info Kelompok -->
			<dl
				class="mt-4 grid grid-cols-1 gap-3 rounded-xl border border-slate-200/80 bg-slate-50/70 p-3.5 text-xs sm:grid-cols-2 lg:grid-cols-4 dark:border-zinc-800 dark:bg-zinc-950/60"
			>
				<div class="min-w-0">
					<dt class="text-[11px] font-medium text-slate-600 dark:text-zinc-400">
						Pembimbing Sekolah
					</dt>
					<dd class="mt-0.5 truncate font-semibold text-slate-900 dark:text-zinc-100">
						{data.kelompok.pembimbing?.nama ?? 'Belum ditentukan'}
					</dd>
				</div>
				<div class="min-w-0">
					<dt class="text-[11px] font-medium text-slate-600 dark:text-zinc-400">Periode</dt>
					<dd class="mt-0.5 font-semibold text-slate-900 tabular-nums dark:text-zinc-100">
						{formatPeriodePkl(data.kelompok.tanggalMulai, data.kelompok.tanggalSelesai)}
					</dd>
				</div>
				<div class="min-w-0">
					<dt class="text-[11px] font-medium text-slate-600 dark:text-zinc-400">Nomor SK</dt>
					<dd class="mt-0.5 truncate font-semibold text-slate-900 dark:text-zinc-100">
						{data.kelompok.skPenugasan ?? '-'}
					</dd>
				</div>
				<div class="min-w-0">
					<dt class="text-[11px] font-medium text-slate-600 dark:text-zinc-400">Peserta</dt>
					<dd class="mt-0.5 font-semibold text-slate-900 tabular-nums dark:text-zinc-100">
						{data.anggota.length} murid · {data.tujuan.length} aspek
					</dd>
				</div>
			</dl>
		</section>

		<!-- ==================== Area Input Nilai ==================== -->
		<section
			class="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-[0_2px_10px_-4px_rgba(15,23,42,0.06)] sm:p-5 dark:border-zinc-800 dark:bg-zinc-900"
		>
			{#if data.tujuan.length === 0}
				<div
					class="flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-300 bg-slate-50/70 px-6 py-10 text-center dark:border-zinc-700 dark:bg-zinc-950/50"
				>
					<span
						aria-hidden="true"
						class="flex h-11 w-11 items-center justify-center rounded-2xl bg-blue-50 text-blue-600 dark:bg-blue-950/60 dark:text-blue-400"
					>
						<Icon name="check-square" class="h-5 w-5" />
					</span>
					<h2 class="mt-3 text-sm font-bold text-slate-900 dark:text-zinc-100">
						Belum ada tujuan pembelajaran PKL
					</h2>
					<p class="mt-1 max-w-md text-xs text-slate-600 dark:text-zinc-400">
						Tambahkan tujuan pembelajaran terlebih dahulu sebelum mengisi nilai capaian murid.
					</p>
					<a
						href="/prakerin?tab=tujuan"
						class="mt-4 inline-flex min-h-11 items-center gap-1.5 rounded-xl bg-blue-600 px-4 text-xs font-semibold text-white hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-blue-600 sm:min-h-9"
					>
						<span>Atur Tujuan Pembelajaran</span>
					</a>
				</div>
			{:else if data.anggota.length === 0}
				<div
					class="flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-300 bg-slate-50/70 px-6 py-10 text-center dark:border-zinc-700 dark:bg-zinc-950/50"
				>
					<span
						aria-hidden="true"
						class="flex h-11 w-11 items-center justify-center rounded-2xl bg-blue-50 text-blue-600 dark:bg-blue-950/60 dark:text-blue-400"
					>
						<Icon name="users" class="h-5 w-5" />
					</span>
					<h2 class="mt-3 text-sm font-bold text-slate-900 dark:text-zinc-100">
						Kelompok ini belum memiliki anggota
					</h2>
					<p class="mt-1 max-w-md text-xs text-slate-600 dark:text-zinc-400">
						Kembali ke halaman PKL untuk menambahkan murid peserta kelompok melalui tombol Kelola
						Anggota.
					</p>
					<a
						href="/prakerin"
						class="mt-4 inline-flex min-h-11 items-center gap-1.5 rounded-xl bg-blue-600 px-4 text-xs font-semibold text-white hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-blue-600 sm:min-h-9"
					>
						<span aria-hidden="true"><Icon name="left" class="h-3.5 w-3.5" /></span>
						<span>Kembali Pilih Anggota</span>
					</a>
				</div>
			{:else}
				<!-- Toolbar Pencarian & Panduan Skala -->
				<div
					class="mb-4 flex flex-col gap-2.5 border-b border-slate-200/70 pb-4 sm:flex-row sm:items-center sm:justify-between dark:border-zinc-800"
				>
					<div class="flex flex-1 flex-wrap items-center gap-2">
						<div class="relative min-w-48 flex-1 sm:max-w-xs">
							<label for="pkl-nilai-search-murid" class="sr-only">Cari murid di kelompok ini</label>
							<span
								aria-hidden="true"
								class="pointer-events-none absolute inset-y-0 left-3 flex items-center text-slate-500 dark:text-zinc-400"
							>
								<Icon name="search" class="h-3.5 w-3.5" />
							</span>
							<input
								id="pkl-nilai-search-murid"
								type="search"
								class="h-11 w-full rounded-xl border border-[#7e8b9b] bg-white pr-3 pl-8 text-xs text-slate-900 placeholder:text-slate-500 focus-visible:border-blue-600 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 sm:h-9 dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100 dark:placeholder:text-zinc-400"
								placeholder="Filter nama murid atau NISN..."
								bind:value={searchMurid}
							/>
						</div>
						<button
							type="button"
							class="inline-flex min-h-11 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-[#7e8b9b] bg-white px-3.5 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:cursor-not-allowed disabled:opacity-50 sm:min-h-9 dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800"
							onclick={() => (aiCatatanOpen = true)}
							disabled={!canManage || terisiCount === 0}
							aria-disabled={!canManage || terisiCount === 0}
							title={terisiCount === 0
								? 'Isi minimal satu skor nilai dulu untuk memakai bantuan AI'
								: 'Susun deskripsi capaian per tujuan dan catatan pembimbing dengan AI'}
						>
							<Icon name="sparkles" class="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
							<span>Deskripsi &amp; Catatan AI</span>
						</button>
					</div>

					<GenerateCatatanPklModal
						bind:open={aiCatatanOpen}
						{kelompokId}
						students={aiStudentInputs}
						onApply={applyAiResults}
					/>

					<div
						class="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-600 dark:text-zinc-400"
					>
						<span>Predikat otomatis:</span>
						<span
							class="rounded-md bg-emerald-50 px-1.5 py-0.5 font-medium text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300"
						>
							90-100 Sangat Baik
						</span>
						<span
							class="rounded-md bg-blue-50 px-1.5 py-0.5 font-medium text-blue-800 dark:bg-blue-950/50 dark:text-blue-300"
						>
							80-89 Baik
						</span>
						<span
							class="rounded-md bg-amber-50 px-1.5 py-0.5 font-medium text-amber-800 dark:bg-amber-950/50 dark:text-amber-300"
						>
							70-79 Cukup
						</span>
						<span
							class="rounded-md bg-rose-50 px-1.5 py-0.5 font-medium text-rose-800 dark:bg-rose-950/50 dark:text-rose-300"
						>
							&lt;70 Perlu Bimbingan
						</span>
					</div>
				</div>

				{#if saveError}
					<div
						role="alert"
						class="mb-4 flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-900 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-200"
					>
						<span aria-hidden="true" class="mt-0.5 shrink-0 text-rose-600 dark:text-rose-400">
							<Icon name="error" class="h-4 w-4" />
						</span>
						<span>{saveError}</span>
					</div>
				{/if}

				{#if saveSuccessMessage}
					<div
						role="status"
						class="mb-4 flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-900 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-200"
					>
						<span aria-hidden="true" class="shrink-0 text-emerald-700 dark:text-emerald-400">
							<Icon name="check" class="h-4 w-4" />
						</span>
						<span>{saveSuccessMessage}</span>
					</div>
				{/if}

				{#if invalidCellCount > 0}
					<div
						role="alert"
						class="mb-4 flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-900 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-200"
					>
						<span aria-hidden="true" class="mt-0.5 shrink-0 text-rose-600 dark:text-rose-400">
							<Icon name="warning" class="h-4 w-4" />
						</span>
						<span>
							Terdapat {invalidCellCount} kolom skor di luar rentang 0 sampai 100. Perbaiki sebelum menyimpan.
						</span>
					</div>
				{/if}

				<FormEnhance
					id="form-simpan-nilai"
					action="?/simpanNilai"
					submitStateChange={(v) => (submitting = v)}
					onsuccess={({ data: payload }) => {
						saveError = null;
						saveSuccessMessage =
							typeof payload?.message === 'string' && payload.message.trim()
								? payload.message
								: 'Nilai PKL berhasil disimpan.';
						invalidate('app:prakerin');
					}}
					onfailure={({ data: payload }) => {
						saveSuccessMessage = null;
						saveError = extractActionError(payload, 'Gagal menyimpan nilai PKL.');
					}}
				>
					<!-- Payload terpusat: satu sumber data untuk tampilan mobile & desktop -->
					<input type="hidden" name="kelompokId" value={kelompokId} />
					{#each data.anggota as member (member.id)}
						<input
							type="hidden"
							name={`catatan_${member.muridId}`}
							value={catatanDrafts[member.muridId] ?? ''}
						/>
						{#each data.tujuan as tp (tp.id)}
							{@const key = cellKey(member.muridId, tp.id)}
							<input
								type="hidden"
								name={`nilai_${member.muridId}_${tp.id}`}
								value={scoreDrafts[key] ?? ''}
							/>
							<input
								type="hidden"
								name={`deskripsi_${member.muridId}_${tp.id}`}
								value={descDrafts[key] ?? ''}
							/>
						{/each}
					{/each}

					{#if filteredAnggota.length === 0}
						<div
							class="rounded-xl border border-dashed border-slate-300 bg-slate-50/70 px-6 py-8 text-center text-xs text-slate-600 dark:border-zinc-700 dark:bg-zinc-950/50 dark:text-zinc-400"
						>
							Tidak ada murid yang cocok dengan kata kunci "{searchMurid}".
						</div>
					{:else}
						<!-- Kartu Penilaian Mobile & Tablet (< lg) -->
						<div class="space-y-4 lg:hidden">
							{#each filteredAnggota as member, idx (member.id)}
								{@const namaPeserta =
									formatNamaPeserta(member.murid?.nama) || `Murid #${member.muridId}`}
								{@const filled = memberFilledCount(member.muridId)}
								<article
									class="rounded-2xl border border-slate-200 bg-slate-50/60 p-3.5 dark:border-zinc-800 dark:bg-zinc-950/50"
								>
									<div
										class="flex items-start justify-between gap-2 border-b border-slate-200/80 pb-2.5 dark:border-zinc-800"
									>
										<div class="min-w-0">
											<p class="text-xs font-bold text-slate-900 dark:text-zinc-100">
												{idx + 1}. {namaPeserta}
											</p>
											<p class="mt-0.5 font-mono text-[11px] text-slate-600 dark:text-zinc-400">
												NISN: {member.murid?.nisn ?? '-'}
											</p>
										</div>
										<span
											class={`shrink-0 rounded-full border px-2 py-0.5 text-[11px] font-semibold tabular-nums ${
												filled >= data.tujuan.length
													? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/50 dark:text-emerald-300'
													: 'border-slate-200 bg-white text-slate-700 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300'
											}`}
										>
											{filled}/{data.tujuan.length}
										</span>
									</div>

									<div class="mt-3 space-y-3">
										{#each data.tujuan as tp, tIdx (tp.id)}
											{@const key = cellKey(member.muridId, tp.id)}
											{@const scoreVal = scoreDrafts[key] ?? ''}
											{@const invalid = isInvalidScore(scoreVal)}
											{@const predikat = resolvePredikatPkl(scoreVal)}
											<div
												class="rounded-xl border border-slate-200/80 bg-white p-3 dark:border-zinc-800 dark:bg-zinc-900"
											>
												<p
													class="text-xs font-semibold leading-relaxed text-slate-900 dark:text-zinc-100"
												>
													<span class="mr-1 text-blue-700 tabular-nums dark:text-blue-400">
														#{tp.urutan ?? tIdx + 1}
													</span>
													{tp.deskripsi}
												</p>

												<div class="mt-2.5 flex flex-wrap items-center gap-2.5">
													<div class="w-28">
														<label
															for={`mobile-score-${member.muridId}-${tp.id}`}
															class="mb-1 block text-[11px] font-medium text-slate-600 dark:text-zinc-400"
														>
															Nilai (0-100)
														</label>
														<input
															id={`mobile-score-${member.muridId}-${tp.id}`}
															type="number"
															inputmode="decimal"
															min="0"
															max="100"
															step="any"
															value={scoreVal}
															oninput={(e) =>
																updateScore(member.muridId, tp.id, e.currentTarget.value)}
															aria-invalid={invalid}
															class={`h-11 w-full rounded-xl border bg-white px-3 text-center text-xs font-semibold text-slate-900 tabular-nums focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:opacity-50 dark:bg-zinc-950 dark:text-zinc-100 ${
																invalid
																	? 'border-rose-500 focus-visible:border-rose-600'
																	: 'border-[#7e8b9b] focus-visible:border-blue-600 dark:border-zinc-600'
															}`}
															autocomplete="off"
															disabled={!canManage}
														/>
													</div>

													<div class="pt-4">
														{#if invalid}
															<span
																class="text-[11px] font-semibold text-rose-700 dark:text-rose-400"
															>
																Harus 0-100
															</span>
														{:else if predikat}
															<span
																class={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${predikat.toneClass}`}
															>
																{predikat.label}
															</span>
														{:else}
															<span class="text-[11px] text-slate-600 dark:text-zinc-400">
																Belum dinilai
															</span>
														{/if}
													</div>
												</div>

												<div class="mt-2.5">
													<label
														for={`mobile-desc-${member.muridId}-${tp.id}`}
														class="mb-1 block text-[11px] font-medium text-slate-600 dark:text-zinc-400"
													>
														Deskripsi capaian (opsional)
													</label>
													<textarea
														id={`mobile-desc-${member.muridId}-${tp.id}`}
														rows="2"
														value={descDrafts[key] ?? ''}
														oninput={(e) =>
															updateDesc(member.muridId, tp.id, e.currentTarget.value)}
														placeholder="Catatan capaian kompetensi..."
														class="w-full rounded-xl border border-[#7e8b9b] bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-500 focus-visible:border-blue-600 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:opacity-50 dark:border-zinc-600 dark:bg-zinc-950 dark:text-zinc-100 dark:placeholder:text-zinc-400"
														disabled={!canManage}></textarea>
												</div>
											</div>
										{/each}

										<div>
											<label
												for={`mobile-catatan-${member.muridId}`}
												class="mb-1 block text-[11px] font-semibold text-slate-700 dark:text-zinc-300"
											>
												Catatan Umum Pembimbing
											</label>
											<input
												id={`mobile-catatan-${member.muridId}`}
												type="text"
												value={catatanDrafts[member.muridId] ?? ''}
												oninput={(e) => updateCatatan(member.muridId, e.currentTarget.value)}
												placeholder="Catatan keseluruhan murid selama PKL"
												class="h-11 w-full rounded-xl border border-[#7e8b9b] bg-white px-3 text-xs text-slate-900 placeholder:text-slate-500 focus-visible:border-blue-600 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:opacity-50 dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100 dark:placeholder:text-zinc-400"
												autocomplete="off"
												disabled={!canManage}
											/>
										</div>
									</div>
								</article>
							{/each}
						</div>

						<!-- Matriks Desktop (>= lg) -->
						<div
							class="hidden overflow-x-auto rounded-xl border border-slate-200/80 bg-white lg:block dark:border-zinc-800 dark:bg-zinc-900"
						>
							<table class="w-full min-w-[920px] border-collapse text-xs">
								<thead>
									<tr
										class="border-b border-slate-200 bg-slate-50 text-left font-semibold text-slate-700 dark:border-zinc-800 dark:bg-zinc-800/80 dark:text-zinc-200"
									>
										<th
											class="sticky left-0 z-10 w-56 border-r border-slate-200/80 bg-slate-50 px-3 py-3 dark:border-zinc-800 dark:bg-zinc-800"
										>
											Murid ({filteredAnggota.length})
										</th>
										{#each data.tujuan as tp, tIdx (tp.id)}
											<th class="min-w-[230px] px-3 py-3 align-top">
												<span
													class="block text-[10px] font-semibold tracking-wider text-blue-700 uppercase tabular-nums dark:text-blue-400"
												>
													Tujuan #{tp.urutan ?? tIdx + 1}
												</span>
												<span
													class="mt-0.5 line-clamp-2 text-xs font-semibold text-slate-900 dark:text-zinc-100"
													title={tp.deskripsi}
												>
													{tp.deskripsi}
												</span>
											</th>
										{/each}
										<th class="min-w-[210px] px-3 py-3 align-top">
											<span
												class="block text-[10px] font-semibold tracking-wider text-slate-600 uppercase dark:text-zinc-400"
											>
												Keseluruhan
											</span>
											<span
												class="mt-0.5 block text-xs font-semibold text-slate-900 dark:text-zinc-100"
											>
												Catatan Pembimbing
											</span>
										</th>
									</tr>
								</thead>
								<tbody class="divide-y divide-slate-200/70 dark:divide-zinc-800">
									{#each filteredAnggota as member, idx (member.id)}
										{@const namaPeserta =
											formatNamaPeserta(member.murid?.nama) || `Murid #${member.muridId}`}
										<tr class="group hover:bg-slate-50/70 dark:hover:bg-zinc-800/35">
											<td
												class="sticky left-0 z-10 border-r border-slate-200/80 bg-white px-3 py-3 align-top group-hover:bg-slate-50 dark:border-zinc-800 dark:bg-zinc-900 dark:group-hover:bg-zinc-800"
											>
												<div class="flex items-start gap-2">
													<span
														class="mt-0.5 text-[11px] font-semibold text-slate-600 tabular-nums dark:text-zinc-400"
													>
														{idx + 1}.
													</span>
													<div class="min-w-0">
														<p class="font-semibold text-slate-900 dark:text-zinc-100">
															{namaPeserta}
														</p>
														<p class="font-mono text-[11px] text-slate-600 dark:text-zinc-400">
															{member.murid?.nisn ?? '-'}
														</p>
													</div>
												</div>
											</td>

											{#each data.tujuan as tp (tp.id)}
												{@const key = cellKey(member.muridId, tp.id)}
												{@const scoreVal = scoreDrafts[key] ?? ''}
												{@const invalid = isInvalidScore(scoreVal)}
												{@const predikat = resolvePredikatPkl(scoreVal)}
												<td class="px-3 py-3 align-top">
													<div class="flex items-center gap-2">
														<input
															type="number"
															inputmode="decimal"
															min="0"
															max="100"
															step="any"
															value={scoreVal}
															oninput={(e) =>
																updateScore(member.muridId, tp.id, e.currentTarget.value)}
															aria-invalid={invalid}
															aria-label={`Skor ${tp.deskripsi} untuk ${namaPeserta}`}
															class={`h-9 w-20 rounded-lg border bg-white px-2 text-center text-xs font-semibold text-slate-900 tabular-nums focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:opacity-50 dark:bg-zinc-950 dark:text-zinc-100 ${
																invalid
																	? 'border-rose-500 focus-visible:border-rose-600'
																	: 'border-[#7e8b9b] focus-visible:border-blue-600 dark:border-zinc-600'
															}`}
															autocomplete="off"
															disabled={!canManage}
														/>
														{#if invalid}
															<span
																class="text-[11px] font-semibold text-rose-700 dark:text-rose-400"
															>
																0-100
															</span>
														{:else if predikat}
															<span
																class={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-semibold ${predikat.toneClass}`}
															>
																{predikat.label}
															</span>
														{:else}
															<span class="text-[11px] text-slate-600 dark:text-zinc-400">
																Kosong
															</span>
														{/if}
													</div>
													<textarea
														rows="2"
														value={descDrafts[key] ?? ''}
														oninput={(e) =>
															updateDesc(member.muridId, tp.id, e.currentTarget.value)}
														placeholder="Deskripsi capaian TP (opsional)..."
														aria-label={`Deskripsi ${tp.deskripsi} untuk ${namaPeserta}`}
														class="mt-1.5 w-full rounded-lg border border-[#7e8b9b] bg-white px-2.5 py-1.5 text-xs text-slate-900 placeholder:text-slate-500 focus-visible:border-blue-600 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:opacity-50 dark:border-zinc-600 dark:bg-zinc-950 dark:text-zinc-100 dark:placeholder:text-zinc-400"
														disabled={!canManage}></textarea>
												</td>
											{/each}

											<td class="px-3 py-3 align-top">
												<textarea
													rows="3"
													value={catatanDrafts[member.muridId] ?? ''}
													oninput={(e) => updateCatatan(member.muridId, e.currentTarget.value)}
													aria-label={`Catatan PKL untuk ${namaPeserta}`}
													class="w-full rounded-lg border border-[#7e8b9b] bg-white px-2.5 py-1.5 text-xs text-slate-900 placeholder:text-slate-500 focus-visible:border-blue-600 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:opacity-50 dark:border-zinc-600 dark:bg-zinc-950 dark:text-zinc-100 dark:placeholder:text-zinc-400"
													placeholder="Catatan pembimbing..."
													disabled={!canManage}></textarea>
											</td>
										</tr>
									{/each}
								</tbody>
							</table>
						</div>
					{/if}

					<!-- Bar Simpan Sticky Bawah -->
					<div
						class="mt-4 flex flex-col gap-2.5 border-t border-slate-200/80 pt-4 sm:flex-row sm:items-center sm:justify-between dark:border-zinc-800"
					>
						<div class="text-xs">
							{#if invalidCellCount > 0}
								<span class="font-semibold text-rose-700 dark:text-rose-400">
									Periksa {invalidCellCount} skor di luar batas 0-100.
								</span>
							{:else if isDirty}
								<span class="font-semibold text-amber-800 dark:text-amber-300">
									Ada perubahan nilai atau catatan yang belum disimpan.
								</span>
							{:else}
								<span class="text-slate-600 dark:text-zinc-400">
									Semua perubahan sudah tersimpan ({terisiCount}/{totalAspek} aspek terisi).
								</span>
							{/if}
						</div>

						<div class="flex flex-wrap items-center justify-end gap-2">
							{#if isDirty}
								<button
									type="button"
									class="inline-flex min-h-11 items-center justify-center rounded-xl border border-[#7e8b9b] bg-white px-3.5 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 sm:min-h-9 dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800"
									onclick={() => {
										buildInitialDrafts();
										saveError = null;
										saveSuccessMessage = null;
									}}
								>
									Batalkan Perubahan
								</button>
							{/if}
							<button
								type="submit"
								class="inline-flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-xl px-4 text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:cursor-not-allowed sm:min-h-9 sm:flex-initial {submitting
									? 'bg-blue-700 text-white'
									: 'bg-blue-600 text-white hover:bg-blue-700 disabled:bg-slate-200 disabled:text-slate-600 dark:disabled:bg-zinc-800 dark:disabled:text-zinc-400'}"
								disabled={submitting || !canManage || invalidCellCount > 0}
								aria-disabled={submitting || !canManage || invalidCellCount > 0}
								aria-busy={submitting}
								title={!canManage ? 'Anda tidak memiliki izin untuk menyimpan' : ''}
							>
								{#if submitting}
									<span class="loading loading-spinner loading-xs" aria-hidden="true"></span>
									<span>Menyimpan...</span>
								{:else}
									<span aria-hidden="true"><Icon name="save" class="h-4 w-4" /></span>
									<span>Simpan Nilai</span>
								{/if}
							</button>
						</div>
					</div>
				</FormEnhance>
			{/if}
		</section>
	</div>
{/if}
