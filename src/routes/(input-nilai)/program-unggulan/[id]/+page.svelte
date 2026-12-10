<script lang="ts">
	import { invalidate } from '$app/navigation';
	import FormEnhance from '$lib/components/form-enhance.svelte';
	import Icon from '$lib/components/icon.svelte';
	import { toast } from '$lib/components/toast.svelte';
	import {
		PREDIKAT_UNGGULAN_LABEL,
		PREDIKAT_UNGGULAN_OPTIONS,
		hitungRingkasanProgramUnggulan,
		nilaiKePredikat,
		parseSubMateriLines,
		predikatKeNilai,
		type PredikatUnggulan
	} from '$lib/program-unggulan';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();

	type TabKey = 'nilai' | 'materi' | 'peserta';

	// svelte-ignore state_referenced_locally
	let activeTab = $state<TabKey>(
		data.materiList.length === 0 ? 'materi' : data.pesertaList.length === 0 ? 'peserta' : 'nilai'
	);

	// Filters for Input Nilai & Peserta tabs
	let searchNilai = $state('');
	let filterKelasNilai = $state('');
	let searchPeserta = $state('');
	let filterKelasPeserta = $state('');

	// Local editable predikat/description state keyed by muridId
	let draftPredikat = $state<Record<number, Record<number, PredikatUnggulan | ''>>>({});
	let draftDeskripsi = $state<Record<number, string>>({});
	let hasUnsavedChanges = $state(false);
	let lastSyncedSig = '';

	$effect(() => {
		const sig = JSON.stringify({
			m: data.materiList.map((m) => m.id),
			p: data.pesertaList.map((p) => [p.muridId, p.deskripsi, p.scores])
		});
		if (sig === lastSyncedSig) return;
		lastSyncedSig = sig;
		const nextPredikat: Record<number, Record<number, PredikatUnggulan | ''>> = {};
		const nextDesk: Record<number, string> = {};
		for (const p of data.pesertaList) {
			nextPredikat[p.muridId] = {};
			for (const m of data.materiList) {
				const v = p.scores[m.id];
				nextPredikat[p.muridId][m.id] =
					v != null ? (nilaiKePredikat(v, data.program.batasA, data.program.batasB) ?? '') : '';
			}
			nextDesk[p.muridId] = p.deskripsi ?? '';
		}
		draftPredikat = nextPredikat;
		draftDeskripsi = nextDesk;
		hasUnsavedChanges = false;
	});

	// Materi modal state
	let materiModalOpen = $state(false);
	let editMateriId = $state<number | null>(null);
	let editMateriJudul = $state('');
	let editMateriSub = $state('');
	const SUB_MATERI_PLACEHOLDER = 'Shape Tool\nPen Tool/Bezier\nTransformasi Objek';

	// Enrollment modal state (flexible: by class OR specific students)
	let enrollMode = $state<'kelas' | 'manual' | null>(null);
	let selectedKelasIds = $state<Set<number>>(new Set());
	let selectedManualMuridIds = $state<Set<number>>(new Set());
	let manualSearch = $state('');
	let manualKelasFilter = $state('');

	// Excel import state
	let excelInputEl = $state<HTMLInputElement | null>(null);
	let importingExcel = $state(false);

	const enrolledMuridIdSet = $derived(new Set(data.pesertaList.map((p) => p.muridId)));

	const enrolledKelasOptions = $derived(
		[...new Set(data.pesertaList.map((p) => p.kelasNama).filter(Boolean))].sort((a, b) =>
			a.localeCompare(b, 'id')
		)
	);

	const filteredPesertaNilai = $derived.by(() => {
		const q = searchNilai.trim().toLowerCase();
		return data.pesertaList.filter((p) => {
			if (filterKelasNilai && p.kelasNama !== filterKelasNilai) return false;
			if (!q) return true;
			return (
				p.nama.toLowerCase().includes(q) ||
				p.nis.toLowerCase().includes(q) ||
				p.nisn.toLowerCase().includes(q)
			);
		});
	});

	const filteredPesertaList = $derived.by(() => {
		const q = searchPeserta.trim().toLowerCase();
		return data.pesertaList.filter((p) => {
			if (filterKelasPeserta && p.kelasNama !== filterKelasPeserta) return false;
			if (!q) return true;
			return (
				p.nama.toLowerCase().includes(q) ||
				p.nis.toLowerCase().includes(q) ||
				p.nisn.toLowerCase().includes(q)
			);
		});
	});

	// Active student counts per class for "Tambah per Kelas"
	const kelasEnrollStats = $derived.by(() => {
		const stats = new Map<number, { total: number; enrolled: number }>();
		for (const m of data.semuaMuridAktif) {
			const cur = stats.get(m.kelasId) ?? { total: 0, enrolled: 0 };
			cur.total += 1;
			if (enrolledMuridIdSet.has(m.id)) cur.enrolled += 1;
			stats.set(m.kelasId, cur);
		}
		return stats;
	});

	const candidateManualMurids = $derived.by(() => {
		const q = manualSearch.trim().toLowerCase();
		return data.semuaMuridAktif.filter((m) => {
			if (enrolledMuridIdSet.has(m.id)) return false;
			if (manualKelasFilter && String(m.kelasId) !== manualKelasFilter) return false;
			if (!q) return true;
			return (
				m.nama.toLowerCase().includes(q) ||
				m.nis.toLowerCase().includes(q) ||
				m.nisn.toLowerCase().includes(q)
			);
		});
	});

	function predikatBadgeClass(pred: PredikatUnggulan | null): string {
		if (pred === 'A') {
			return 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/50 dark:text-emerald-300';
		}
		if (pred === 'B') {
			return 'border-blue-200 bg-blue-50 text-blue-700 dark:border-blue-900/60 dark:bg-blue-950/50 dark:text-blue-300';
		}
		if (pred === 'C') {
			return 'border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-900/60 dark:bg-amber-950/50 dark:text-amber-300';
		}
		return 'border-slate-200 bg-slate-50 text-slate-400 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-500';
	}

	function predikatButtonClass(opt: PredikatUnggulan, active: boolean): string {
		if (!active) {
			return 'border-slate-200 bg-white text-slate-500 hover:bg-slate-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800';
		}
		if (opt === 'A') return 'border-emerald-600 bg-emerald-600 text-white shadow-xs';
		if (opt === 'B') return 'border-blue-600 bg-blue-600 text-white shadow-xs';
		return 'border-amber-500 bg-amber-500 text-white shadow-xs';
	}

	function computeRowSummary(muridId: number) {
		const row = draftPredikat[muridId] ?? {};
		const numMap = new Map<number, number>();
		for (const m of data.materiList) {
			const pred = row[m.id];
			if (pred === 'A' || pred === 'B' || pred === 'C') {
				numMap.set(m.id, predikatKeNilai(pred));
			}
		}
		return hitungRingkasanProgramUnggulan(
			data.materiList,
			numMap,
			data.program.batasA,
			data.program.batasB
		);
	}

	function togglePredikat(muridId: number, materiId: number, value: PredikatUnggulan) {
		if (!data.canEdit) return;
		if (!draftPredikat[muridId]) draftPredikat[muridId] = {};
		draftPredikat[muridId][materiId] = draftPredikat[muridId][materiId] === value ? '' : value;
		hasUnsavedChanges = true;
	}

	function setDeskripsi(muridId: number, value: string) {
		draftDeskripsi[muridId] = value;
		hasUnsavedChanges = true;
	}

	const serializedPayload = $derived.by(() => {
		const list = data.pesertaList.map((p) => {
			const row = draftPredikat[p.muridId] ?? {};
			const scores: Record<number, PredikatUnggulan | null> = {};
			for (const m of data.materiList) {
				const pred = row[m.id];
				scores[m.id] = pred === 'A' || pred === 'B' || pred === 'C' ? pred : null;
			}
			return {
				muridId: p.muridId,
				deskripsi: draftDeskripsi[p.muridId] ?? '',
				scores
			};
		});
		return JSON.stringify(list);
	});

	function openAddMateri() {
		editMateriId = null;
		editMateriJudul = '';
		editMateriSub = '';
		materiModalOpen = true;
	}

	function openEditMateri(m: PageData['materiList'][number]) {
		editMateriId = m.id;
		editMateriJudul = m.judul;
		editMateriSub = m.subMateri;
		materiModalOpen = true;
	}

	function toggleKelasChoice(kelasId: number) {
		const next = new Set(selectedKelasIds);
		if (next.has(kelasId)) next.delete(kelasId);
		else next.add(kelasId);
		selectedKelasIds = next;
	}

	function toggleManualMurid(muridId: number) {
		const next = new Set(selectedManualMuridIds);
		if (next.has(muridId)) next.delete(muridId);
		else next.add(muridId);
		selectedManualMuridIds = next;
	}

	async function handleExcelImport(event: Event) {
		const input = event.currentTarget as HTMLInputElement;
		const file = input.files?.[0];
		if (!file) return;
		importingExcel = true;
		try {
			const fd = new FormData();
			fd.append('file', file);
			const res = await fetch(`/api/program-unggulan/${data.program.id}/import`, {
				method: 'POST',
				body: fd
			});
			const json = await res.json().catch(() => ({}));
			if (!res.ok) {
				toast(json?.message || 'Gagal mengimpor file Excel.', 'error');
				return;
			}
			toast(json?.message || 'Nilai Excel berhasil diimpor.', 'success');
			await invalidate('app:program-unggulan-detail');
		} catch {
			toast('Terjadi kesalahan jaringan saat mengimpor Excel.', 'error');
		} finally {
			importingExcel = false;
			input.value = '';
		}
	}

	// ---- AI: materi pokok & deskripsi ----
	type AiMateriItem = { judul: string; subMateri: string[]; selected: boolean };
	let aiMateriOpen = $state(false);
	let aiJumlah = $state(4);
	let aiTopik = $state('');
	let aiGenerating = $state(false);
	let aiSaving = $state(false);
	let aiError = $state('');
	let aiItems = $state<AiMateriItem[]>([]);
	let aiDeskripsiLoading = $state(false);

	function openAiMateri() {
		aiError = '';
		aiItems = [];
		aiMateriOpen = true;
	}

	async function generateMateriAi() {
		if (aiGenerating) return;
		aiGenerating = true;
		aiError = '';
		try {
			const res = await fetch('/api/ai/program-unggulan', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({
					mode: 'materi',
					programId: data.program.id,
					jumlah: aiJumlah,
					topik: aiTopik.trim()
				})
			});
			const payload = await res.json().catch(() => ({}));
			if (!res.ok) {
				aiError =
					typeof payload?.message === 'string'
						? payload.message
						: 'Gagal menyusun materi dengan AI.';
				return;
			}
			const list = Array.isArray(payload?.items) ? payload.items : [];
			aiItems = list.map((it: { judul?: string; subMateri?: string[] }) => ({
				judul: String(it.judul ?? ''),
				subMateri: Array.isArray(it.subMateri) ? it.subMateri.map(String) : [],
				selected: true
			}));
		} catch {
			aiError = 'Terjadi kesalahan jaringan saat menghubungi AI.';
		} finally {
			aiGenerating = false;
		}
	}

	const aiSelectedItems = $derived(aiItems.filter((it) => it.selected && it.judul.trim()));

	async function simpanMateriAi() {
		if (aiSaving || aiSelectedItems.length === 0) return;
		aiSaving = true;
		aiError = '';
		try {
			const fd = new FormData();
			fd.set(
				'payload',
				JSON.stringify(
					aiSelectedItems.map((it) => ({
						judul: it.judul.trim(),
						subMateri: it.subMateri
							.map((s) => s.trim())
							.filter(Boolean)
							.join('\n')
					}))
				)
			);
			const res = await fetch('?/saveMateriBatch', {
				method: 'POST',
				headers: { 'x-sveltekit-action': 'true' },
				body: fd
			});
			const result = await res.json().catch(() => null);
			if (!res.ok || result?.type === 'failure' || result?.type === 'error') {
				aiError = 'Gagal menyimpan materi hasil AI.';
				return;
			}
			aiMateriOpen = false;
			await invalidate('app:program-unggulan-detail');
			toast(`${aiSelectedItems.length} materi pokok dari AI berhasil ditambahkan.`, 'success');
		} catch {
			aiError = 'Terjadi kesalahan jaringan saat menyimpan materi.';
		} finally {
			aiSaving = false;
		}
	}

	/** Buat deskripsi dengan AI untuk siswa yang sudah dipilih predikatnya dan deskripsinya masih kosong. */
	async function generateDeskripsiAi() {
		if (aiDeskripsiLoading) return;
		const targets = filteredPesertaNilai.filter((p) => {
			if ((draftDeskripsi[p.muridId] ?? '').trim()) return false;
			const row = draftPredikat[p.muridId] ?? {};
			return data.materiList.some(
				(m) => row[m.id] === 'A' || row[m.id] === 'B' || row[m.id] === 'C'
			);
		});
		if (targets.length === 0) {
			toast(
				'Tidak ada siswa dengan predikat terisi dan deskripsi kosong. Isi predikat materi dulu.',
				'warning'
			);
			return;
		}
		aiDeskripsiLoading = true;
		let berhasil = 0;
		try {
			for (let i = 0; i < targets.length; i += 20) {
				const batch = targets.slice(i, i + 20);
				const res = await fetch('/api/ai/program-unggulan', {
					method: 'POST',
					headers: { 'content-type': 'application/json' },
					body: JSON.stringify({
						mode: 'deskripsi',
						programId: data.program.id,
						entries: batch.map((p) => ({
							muridId: p.muridId,
							nama: p.nama,
							scores: draftPredikat[p.muridId] ?? {}
						}))
					})
				});
				const payload = await res.json().catch(() => ({}));
				if (!res.ok) {
					toast(
						typeof payload?.message === 'string'
							? payload.message
							: 'Gagal membuat deskripsi dengan AI.',
						'error'
					);
					break;
				}
				for (const it of payload?.items ?? []) {
					if (typeof it?.muridId === 'number' && typeof it?.deskripsi === 'string') {
						draftDeskripsi[it.muridId] = it.deskripsi;
						berhasil += 1;
					}
				}
			}
			if (berhasil > 0) {
				hasUnsavedChanges = true;
				toast(`${berhasil} deskripsi dibuat AI. Periksa lalu klik Simpan.`, 'success');
			}
		} catch {
			toast('Terjadi kesalahan jaringan saat menghubungi AI.', 'error');
		} finally {
			aiDeskripsiLoading = false;
		}
	}
</script>

<div class="space-y-5">
	<section
		class="rounded-2xl border border-slate-200/75 bg-white p-4 shadow-[0_2px_10px_-4px_rgba(15,23,42,0.06)] sm:p-5 dark:border-zinc-800 dark:bg-zinc-900"
	>
		<div class="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
			<div>
				<a
					href="/program-unggulan"
					class="mb-2 inline-flex items-center gap-1 text-xs font-semibold text-blue-600 hover:underline dark:text-blue-400"
				>
					<Icon name="left" class="h-3.5 w-3.5" />
					Kembali ke Daftar Program Unggulan
				</a>
				<div class="flex flex-wrap items-center gap-2">
					<h1 class="text-xl font-bold tracking-tight text-slate-900 dark:text-zinc-100">
						{data.program.nama}
					</h1>
					<span
						class="inline-flex items-center rounded-lg border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/50 dark:text-emerald-300"
					>
						{data.program.labelKolomMateri}
					</span>
					<span
						class="inline-flex items-center rounded-lg border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-medium text-slate-600 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-300"
					>
						A = Sangat Baik · B = Baik · C = Cukup
					</span>
				</div>
				<p class="mt-1 text-xs text-slate-600 dark:text-zinc-400">
					{data.program.judul} · {data.program.semesterNama}
					{data.program.tahunAjaranNama}
					{#if data.program.guruNama}
						· Pengampu: <strong class="text-slate-800 dark:text-zinc-200"
							>{data.program.guruNama}</strong
						>
					{/if}
				</p>
				<p
					class="mt-2 rounded-xl border border-slate-200/75 bg-slate-50/80 px-3 py-2 text-xs text-slate-700 dark:border-zinc-800 dark:bg-zinc-800/50 dark:text-zinc-300"
				>
					<strong class="text-slate-900 dark:text-zinc-100">Standar Kompetensi:</strong>
					{data.program.standarKompetensi}
				</p>
			</div>

			<div class="flex flex-wrap items-center gap-2 shrink-0">
				{#if data.pesertaList.length > 0}
					<a
						href="/cetak/rapor-program-unggulan.pdf?program={data.program.id}&bg_logo=1"
						target="_blank"
						rel="noopener"
						class="inline-flex h-9 items-center gap-1.5 rounded-xl bg-blue-600 px-3.5 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-blue-700"
					>
						<Icon name="print" class="h-4 w-4" />
						Cetak Semua ({data.pesertaList.length})
					</a>
					<a
						href="/cetak?doc=rapor-program-unggulan&program={data.program.id}"
						class="inline-flex h-9 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800"
					>
						Buka di Menu Cetak
					</a>
				{/if}
			</div>
		</div>

		<!-- Tabs -->
		<div
			class="mt-4 flex flex-wrap gap-1.5 rounded-xl border border-slate-200 bg-slate-50/90 p-1.5 dark:border-zinc-800 dark:bg-zinc-800/60"
		>
			<button
				type="button"
				class="inline-flex h-8 items-center gap-1.5 rounded-xl px-3 text-xs font-semibold transition-colors {activeTab ===
				'nilai'
					? 'bg-blue-600 text-white shadow-sm'
					: 'text-slate-700 hover:bg-white dark:text-zinc-300 dark:hover:bg-zinc-800'}"
				onclick={() => (activeTab = 'nilai')}
			>
				<Icon name="pen" class="h-3.5 w-3.5" />
				Input Predikat (A / B / C)
			</button>
			<button
				type="button"
				class="inline-flex h-8 items-center gap-1.5 rounded-xl px-3 text-xs font-semibold transition-colors {activeTab ===
				'materi'
					? 'bg-blue-600 text-white shadow-sm'
					: 'text-slate-700 hover:bg-white dark:text-zinc-300 dark:hover:bg-zinc-800'}"
				onclick={() => (activeTab = 'materi')}
			>
				<Icon name="book" class="h-3.5 w-3.5" />
				Materi Pokok
				<span
					class="rounded px-1.5 py-0.5 text-[11px] tabular-nums {activeTab === 'materi'
						? 'bg-blue-700/80 text-white'
						: 'bg-slate-200/80 text-slate-700 dark:bg-zinc-700 dark:text-zinc-200'}"
					>{data.materiList.length}</span
				>
			</button>
			<button
				type="button"
				class="inline-flex h-8 items-center gap-1.5 rounded-xl px-3 text-xs font-semibold transition-colors {activeTab ===
				'peserta'
					? 'bg-blue-600 text-white shadow-sm'
					: 'text-slate-700 hover:bg-white dark:text-zinc-300 dark:hover:bg-zinc-800'}"
				onclick={() => (activeTab = 'peserta')}
			>
				<Icon name="users" class="h-3.5 w-3.5" />
				Peserta
				<span
					class="rounded px-1.5 py-0.5 text-[11px] tabular-nums {activeTab === 'peserta'
						? 'bg-blue-700/80 text-white'
						: 'bg-slate-200/80 text-slate-700 dark:bg-zinc-700 dark:text-zinc-200'}"
					>{data.pesertaList.length}</span
				>
			</button>
		</div>
	</section>

	{#if activeTab === 'nilai'}
		<section
			class="rounded-2xl border border-slate-200/75 bg-white p-4 shadow-[0_2px_10px_-4px_rgba(15,23,42,0.06)] sm:p-5 dark:border-zinc-800 dark:bg-zinc-900"
		>
			{#if data.materiList.length === 0 || data.pesertaList.length === 0}
				<div class="py-8 text-center">
					<p class="text-sm font-semibold text-slate-800 dark:text-zinc-200">
						{data.materiList.length === 0
							? 'Belum ada Materi Pokok yang ditambahkan'
							: 'Belum ada peserta yang terdaftar di program ini'}
					</p>
					<p class="mt-1 text-xs text-slate-500 dark:text-zinc-400">
						{data.materiList.length === 0
							? 'Tambahkan minimal satu materi pokok di tab Materi Pokok sebelum mulai menilai.'
							: 'Tambahkan peserta per kelas atau pilih siswa tertentu di tab Peserta terlebih dahulu.'}
					</p>
					{#if data.canEdit}
						<button
							type="button"
							class="mt-4 inline-flex h-9 items-center gap-1.5 rounded-xl bg-blue-600 px-4 text-xs font-semibold text-white hover:bg-blue-700"
							onclick={() => (activeTab = data.materiList.length === 0 ? 'materi' : 'peserta')}
						>
							Buka Tab {data.materiList.length === 0 ? 'Materi Pokok' : 'Peserta'}
						</button>
					{/if}
				</div>
			{:else}
				<div class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
					<div class="flex flex-1 flex-wrap items-center gap-2">
						<div class="relative min-w-[200px] flex-1 max-w-xs">
							<span
								aria-hidden="true"
								class="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-slate-400"
							>
								<Icon name="search" class="h-4 w-4" />
							</span>
							<input
								type="search"
								class="h-9 w-full rounded-xl border border-slate-300 bg-white pr-3 pl-9 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
								placeholder="Cari nama, NIS, atau NISN..."
								bind:value={searchNilai}
							/>
						</div>
						{#if enrolledKelasOptions.length > 1}
							<select
								class="h-9 rounded-xl border border-slate-300 bg-white px-3 text-xs font-medium text-slate-900 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
								bind:value={filterKelasNilai}
								aria-label="Filter kelas peserta"
							>
								<option value="">Semua Kelas ({enrolledKelasOptions.length})</option>
								{#each enrolledKelasOptions as kelas (kelas)}
									<option value={kelas}>{kelas}</option>
								{/each}
							</select>
						{/if}
					</div>

					{#if data.canEdit}
						<div class="flex flex-wrap items-center gap-2">
							<button
								type="button"
								class="inline-flex h-9 items-center gap-1.5 rounded-xl border border-blue-200 bg-blue-50 px-3 text-xs font-semibold text-blue-700 transition-colors hover:bg-blue-100 disabled:cursor-not-allowed disabled:opacity-60 dark:border-blue-900/60 dark:bg-blue-950/40 dark:text-blue-300 dark:hover:bg-blue-950"
								onclick={generateDeskripsiAi}
								disabled={aiDeskripsiLoading}
								title="Buat deskripsi dengan AI untuk siswa yang deskripsinya masih kosong"
							>
								<Icon name="sparkles" class="h-3.5 w-3.5" />
								{aiDeskripsiLoading ? 'AI menulis...' : 'Deskripsi AI'}
							</button>
							<a
								href="/api/program-unggulan/{data.program.id}/template"
								class="inline-flex h-9 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800"
							>
								<Icon name="download" class="h-3.5 w-3.5" />
								Template Excel
							</a>
							<input
								bind:this={excelInputEl}
								type="file"
								accept=".xlsx,.xls"
								class="hidden"
								onchange={handleExcelImport}
							/>
							<button
								type="button"
								class="inline-flex h-9 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-60 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800"
								onclick={() => excelInputEl?.click()}
								disabled={importingExcel}
							>
								<Icon name="import" class="h-3.5 w-3.5" />
								{importingExcel ? 'Mengimpor...' : 'Impor Excel'}
							</button>
							<FormEnhance
								action="?/saveNilaiBatch"
								onsuccess={async () => {
									hasUnsavedChanges = false;
									await invalidate('app:program-unggulan-detail');
									toast('Seluruh nilai Program Unggulan berhasil disimpan.', 'success');
								}}
							>
								{#snippet children({ submitting })}
									<input type="hidden" name="payload" value={serializedPayload} />
									<button
										type="submit"
										class="inline-flex h-9 items-center gap-1.5 rounded-xl bg-blue-600 px-4 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-blue-700 disabled:opacity-60"
										disabled={submitting}
									>
										<Icon name="save" class="h-3.5 w-3.5" />
										{submitting
											? 'Menyimpan...'
											: hasUnsavedChanges
												? 'Simpan Perubahan *'
												: 'Simpan Predikat'}
									</button>
								{/snippet}
							</FormEnhance>
						</div>
					{/if}
				</div>

				<div class="mt-4 overflow-x-auto rounded-xl border border-slate-200 dark:border-zinc-800">
					<table class="w-full border-collapse text-xs">
						<thead>
							<tr
								class="border-b border-slate-200 bg-slate-50 text-left font-semibold text-slate-700 dark:border-zinc-800 dark:bg-zinc-800/80 dark:text-zinc-300"
							>
								<th class="w-10 px-3 py-2.5 text-center">No</th>
								<th class="min-w-44 px-3 py-2.5">Peserta Didik</th>
								{#each data.materiList as materi, mIdx (materi.id)}
									<th class="min-w-28 px-2.5 py-2.5 text-center" title={materi.judul}>
										<span class="block text-[10px] uppercase text-slate-400">M{mIdx + 1}</span>
										<span class="line-clamp-2 font-semibold">{materi.judul}</span>
									</th>
								{/each}
								<th class="w-28 px-2.5 py-2.5 text-center">Predikat Akhir</th>
								<th class="min-w-64 px-3 py-2.5">Deskripsi Kompetensi (Kosong = Otomatis)</th>
								<th class="w-14 px-2.5 py-2.5 text-center">PDF</th>
							</tr>
						</thead>
						<tbody class="divide-y divide-slate-200 dark:divide-zinc-800">
							{#each filteredPesertaNilai as peserta, idx (peserta.muridId)}
								{@const summary = computeRowSummary(peserta.muridId)}
								<tr class="hover:bg-slate-50/70 dark:hover:bg-zinc-800/30">
									<td class="px-3 py-2.5 text-center text-slate-500 tabular-nums">{idx + 1}</td>
									<td class="px-3 py-2.5">
										<p class="font-semibold text-slate-900 dark:text-zinc-100">{peserta.nama}</p>
										<p class="text-[11px] text-slate-500 dark:text-zinc-400">
											{peserta.kelasNama}
											{#if peserta.nis}· {peserta.nis}{/if}
										</p>
									</td>
									{#each data.materiList as materi (materi.id)}
										{@const activePred = draftPredikat[peserta.muridId]?.[materi.id] ?? ''}
										<td class="px-2 py-2 text-center">
											<div
												class="inline-flex items-center gap-1"
												role="group"
												aria-label={materi.judul}
											>
												{#each PREDIKAT_UNGGULAN_OPTIONS as opt (opt)}
													<button
														type="button"
														disabled={!data.canEdit}
														onclick={() => togglePredikat(peserta.muridId, materi.id, opt)}
														title="{opt} ({PREDIKAT_UNGGULAN_LABEL[opt]})"
														class="inline-flex h-7 w-7 items-center justify-center rounded-lg border text-xs font-bold transition-colors disabled:cursor-not-allowed disabled:opacity-60 {predikatButtonClass(
															opt,
															activePred === opt
														)}"
													>
														{opt}
													</button>
												{/each}
											</div>
										</td>
									{/each}
									<td class="px-2.5 py-2 text-center">
										{#if summary.predikat}
											<div class="inline-flex flex-col items-center gap-0.5">
												<span
													class="inline-flex items-center rounded-md border px-2.5 py-0.5 text-xs font-bold {predikatBadgeClass(
														summary.predikat
													)}"
												>
													{summary.predikat}
												</span>
												<span class="text-[10px] text-slate-500 dark:text-zinc-400">
													{PREDIKAT_UNGGULAN_LABEL[summary.predikat]}
												</span>
											</div>
										{:else}
											<span class="text-slate-400">-</span>
										{/if}
									</td>
									<td class="px-3 py-2">
										<textarea
											rows="2"
											disabled={!data.canEdit}
											value={draftDeskripsi[peserta.muridId] ?? ''}
											oninput={(e) => setDeskripsi(peserta.muridId, e.currentTarget.value)}
											placeholder={summary.deskripsiOtomatis ||
												'Pilih predikat materi terlebih dahulu untuk deskripsi otomatis...'}
											class="w-full rounded-lg border border-slate-300 bg-white p-2 text-[11px] leading-relaxed text-slate-800 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none disabled:bg-slate-100 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100 dark:disabled:bg-zinc-800"
										></textarea>
									</td>
									<td class="px-2.5 py-2 text-center">
										<a
											href="/cetak/rapor-program-unggulan.pdf?program={data.program
												.id}&murid={peserta.muridId}&bg_logo=1"
											target="_blank"
											rel="noopener"
											title="Cetak PDF {peserta.nama}"
											class="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-blue-200 bg-blue-50 text-blue-700 transition-colors hover:bg-blue-100 dark:border-blue-900/60 dark:bg-blue-950/50 dark:text-blue-300"
										>
											<Icon name="print" class="h-3.5 w-3.5" />
										</a>
									</td>
								</tr>
							{/each}
						</tbody>
					</table>
				</div>
			{/if}
		</section>
	{:else if activeTab === 'materi'}
		<section
			class="rounded-2xl border border-slate-200/75 bg-white p-4 shadow-[0_2px_10px_-4px_rgba(15,23,42,0.06)] sm:p-5 dark:border-zinc-800 dark:bg-zinc-900"
		>
			<div class="flex flex-wrap items-center justify-between gap-2">
				<div>
					<h2 class="text-sm font-bold text-slate-900 dark:text-zinc-100">
						Daftar Materi Pokok ({data.program.labelKolomMateri})
					</h2>
					<p class="mt-0.5 text-xs text-slate-500 dark:text-zinc-400">
						Materi di bawah akan muncul di Tabel B pada Rapor Program Unggulan beserta daftar sub
						materi berhuruf (a, b, c, ...).
					</p>
				</div>
				{#if data.canEdit}
					<div class="flex flex-wrap items-center gap-2">
						<button
							type="button"
							class="inline-flex h-9 items-center gap-1.5 rounded-xl border border-blue-200 bg-blue-50 px-3.5 text-xs font-semibold text-blue-700 transition-colors hover:bg-blue-100 dark:border-blue-900/60 dark:bg-blue-950/40 dark:text-blue-300 dark:hover:bg-blue-950"
							onclick={openAiMateri}
						>
							<Icon name="sparkles" class="h-4 w-4" />
							Buat dengan AI
						</button>
						<button
							type="button"
							class="inline-flex h-9 items-center gap-1.5 rounded-xl bg-blue-600 px-3.5 text-xs font-semibold text-white shadow-sm hover:bg-blue-700"
							onclick={openAddMateri}
						>
							<Icon name="plus" class="h-4 w-4" />
							Tambah Materi
						</button>
					</div>
				{/if}
			</div>

			{#if data.materiList.length === 0}
				<div
					class="mt-4 rounded-xl border border-dashed border-slate-300 p-8 text-center dark:border-zinc-700"
				>
					<p class="text-xs font-medium text-slate-600 dark:text-zinc-400">
						Belum ada materi pokok. Klik "Tambah Materi" untuk menyusun materi dan sub materi.
					</p>
				</div>
			{:else}
				<div class="mt-4 space-y-3">
					{#each data.materiList as materi, idx (materi.id)}
						{@const subLines = parseSubMateriLines(materi.subMateri)}
						<div
							class="flex flex-col gap-3 rounded-xl border border-slate-200 bg-slate-50/50 p-3.5 sm:flex-row sm:items-start sm:justify-between dark:border-zinc-800 dark:bg-zinc-800/40"
						>
							<div class="flex items-start gap-3">
								<span
									class="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-blue-600 text-xs font-bold text-white"
								>
									{idx + 1}
								</span>
								<div>
									<h3 class="text-sm font-bold text-slate-900 dark:text-zinc-100">
										{materi.judul}
									</h3>
									{#if subLines.length > 0}
										<ol
											type="a"
											class="mt-1.5 list-inside list-[lower-alpha] space-y-0.5 text-xs text-slate-700 dark:text-zinc-300"
										>
											{#each subLines as line, lIdx (`${materi.id}-${lIdx}`)}
												<li>{line}</li>
											{/each}
										</ol>
									{:else}
										<p class="mt-1 text-xs text-slate-400">Belum ada sub materi.</p>
									{/if}
								</div>
							</div>

							{#if data.canEdit}
								<div class="flex shrink-0 items-center gap-1.5">
									<FormEnhance
										action="?/moveMateri"
										onsuccess={async () => {
											await invalidate('app:program-unggulan-detail');
										}}
									>
										{#snippet children({ submitting })}
											<input type="hidden" name="materiId" value={materi.id} />
											<input type="hidden" name="direction" value="up" />
											<button
												type="submit"
												disabled={submitting || idx === 0}
												title="Geser ke atas"
												class="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-40 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200"
											>
												<Icon name="up" class="h-3.5 w-3.5" />
											</button>
										{/snippet}
									</FormEnhance>
									<FormEnhance
										action="?/moveMateri"
										onsuccess={async () => {
											await invalidate('app:program-unggulan-detail');
										}}
									>
										{#snippet children({ submitting })}
											<input type="hidden" name="materiId" value={materi.id} />
											<input type="hidden" name="direction" value="down" />
											<button
												type="submit"
												disabled={submitting || idx === data.materiList.length - 1}
												title="Geser ke bawah"
												class="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-40 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200"
											>
												<Icon name="down" class="h-3.5 w-3.5" />
											</button>
										{/snippet}
									</FormEnhance>
									<button
										type="button"
										onclick={() => openEditMateri(materi)}
										title="Edit materi"
										class="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-blue-700 hover:bg-blue-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-blue-300"
									>
										<Icon name="edit" class="h-3.5 w-3.5" />
									</button>
									<FormEnhance
										action="?/deleteMateri"
										onsuccess={async () => {
											await invalidate('app:program-unggulan-detail');
											toast('Materi pokok dihapus.', 'success');
										}}
									>
										{#snippet children({ submitting })}
											<input type="hidden" name="materiId" value={materi.id} />
											<button
												type="submit"
												disabled={submitting}
												title="Hapus materi"
												class="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-red-200 bg-red-50 text-red-700 hover:bg-red-100 disabled:opacity-50 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
											>
												<Icon name="del" class="h-3.5 w-3.5" />
											</button>
										{/snippet}
									</FormEnhance>
								</div>
							{/if}
						</div>
					{/each}
				</div>
			{/if}
		</section>
	{:else}
		<section
			class="rounded-2xl border border-slate-200/75 bg-white p-4 shadow-[0_2px_10px_-4px_rgba(15,23,42,0.06)] sm:p-5 dark:border-zinc-800 dark:bg-zinc-900"
		>
			<div class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
				<div>
					<h2 class="text-sm font-bold text-slate-900 dark:text-zinc-100">
						Daftar Peserta Program ({data.pesertaList.length} siswa)
					</h2>
					<p class="mt-0.5 text-xs text-slate-500 dark:text-zinc-400">
						Anda bisa menambahkan seluruh siswa dalam satu atau beberapa kelas sekaligus, maupun
						memilih siswa tertentu lintas kelas.
					</p>
				</div>
				{#if data.canEdit}
					<div class="flex flex-wrap items-center gap-2">
						<button
							type="button"
							class="inline-flex h-9 items-center gap-1.5 rounded-xl bg-blue-600 px-3.5 text-xs font-semibold text-white shadow-sm hover:bg-blue-700"
							onclick={() => {
								selectedKelasIds = new Set();
								enrollMode = 'kelas';
							}}
						>
							<Icon name="layers" class="h-3.5 w-3.5" />
							Tambah per Kelas
						</button>
						<button
							type="button"
							class="inline-flex h-9 items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800"
							onclick={() => {
								selectedManualMuridIds = new Set();
								manualSearch = '';
								manualKelasFilter = '';
								enrollMode = 'manual';
							}}
						>
							<Icon name="plus" class="h-3.5 w-3.5" />
							Pilih Siswa Tertentu
						</button>
					</div>
				{/if}
			</div>

			{#if data.pesertaList.length > 0}
				<div class="mt-4 flex flex-wrap items-center gap-2">
					<div class="relative min-w-[200px] flex-1 max-w-xs">
						<span
							aria-hidden="true"
							class="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-slate-400"
						>
							<Icon name="search" class="h-4 w-4" />
						</span>
						<input
							type="search"
							class="h-9 w-full rounded-xl border border-slate-300 bg-white pr-3 pl-9 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
							placeholder="Cari nama, NIS, atau NISN peserta..."
							bind:value={searchPeserta}
						/>
					</div>
					{#if enrolledKelasOptions.length > 1}
						<select
							class="h-9 rounded-xl border border-slate-300 bg-white px-3 text-xs font-medium text-slate-900 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
							bind:value={filterKelasPeserta}
							aria-label="Filter kelas"
						>
							<option value="">Semua Kelas</option>
							{#each enrolledKelasOptions as kelas (kelas)}
								<option value={kelas}>{kelas}</option>
							{/each}
						</select>
					{/if}
				</div>

				<div class="mt-4 overflow-x-auto rounded-xl border border-slate-200 dark:border-zinc-800">
					<table class="w-full border-collapse text-xs">
						<thead>
							<tr
								class="border-b border-slate-200 bg-slate-50 text-left font-semibold text-slate-700 dark:border-zinc-800 dark:bg-zinc-800/80 dark:text-zinc-300"
							>
								<th class="w-10 px-3 py-2.5 text-center">No</th>
								<th class="px-3 py-2.5">Nama Peserta Didik</th>
								<th class="px-3 py-2.5">NIS / NISN</th>
								<th class="px-3 py-2.5">Kelas</th>
								{#if data.canEdit}
									<th class="w-20 px-3 py-2.5 text-center">Aksi</th>
								{/if}
							</tr>
						</thead>
						<tbody class="divide-y divide-slate-200 dark:divide-zinc-800">
							{#each filteredPesertaList as peserta, idx (peserta.muridId)}
								<tr class="hover:bg-slate-50/70 dark:hover:bg-zinc-800/30">
									<td class="px-3 py-2.5 text-center text-slate-500 tabular-nums">{idx + 1}</td>
									<td class="px-3 py-2.5 font-semibold text-slate-900 dark:text-zinc-100">
										{peserta.nama}
									</td>
									<td class="px-3 py-2.5 font-mono text-slate-600 dark:text-zinc-400">
										{peserta.nis || '-'} / {peserta.nisn || '-'}
									</td>
									<td class="px-3 py-2.5 text-slate-700 dark:text-zinc-300">{peserta.kelasNama}</td>
									{#if data.canEdit}
										<td class="px-3 py-2.5 text-center">
											<FormEnhance
												action="?/removePeserta"
												onsuccess={async () => {
													await invalidate('app:program-unggulan-detail');
													toast('Peserta dikeluarkan dari program.', 'success');
												}}
											>
												{#snippet children({ submitting })}
													<input type="hidden" name="muridIds" value={peserta.muridId} />
													<button
														type="submit"
														disabled={submitting}
														title="Keluarkan dari program"
														class="inline-flex h-7 items-center gap-1 rounded-lg border border-red-200 bg-red-50 px-2 text-[11px] font-semibold text-red-700 hover:bg-red-100 disabled:opacity-50 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
													>
														<Icon name="del" class="h-3 w-3" />
														Hapus
													</button>
												{/snippet}
											</FormEnhance>
										</td>
									{/if}
								</tr>
							{/each}
						</tbody>
					</table>
				</div>
			{:else}
				<div
					class="mt-4 rounded-xl border border-dashed border-slate-300 p-8 text-center dark:border-zinc-700"
				>
					<p class="text-xs font-medium text-slate-600 dark:text-zinc-400">
						Belum ada peserta terdaftar. Gunakan tombol "Tambah per Kelas" atau "Pilih Siswa
						Tertentu" di atas.
					</p>
				</div>
			{/if}
		</section>
	{/if}
</div>

<!-- Modal Materi dengan AI -->
{#if aiMateriOpen}
	<div class="modal modal-open z-50">
		<div
			class="modal-box max-h-[88vh] max-w-2xl overflow-y-auto rounded-2xl border border-slate-200 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-900"
		>
			<div
				class="flex items-center justify-between border-b border-slate-100 pb-3 dark:border-zinc-800"
			>
				<h2 class="flex items-center gap-2 text-base font-bold text-slate-900 dark:text-zinc-100">
					<Icon name="sparkles" class="h-4 w-4 text-blue-600 dark:text-blue-400" />
					Susun Materi Pokok dengan AI
				</h2>
				<button
					type="button"
					class="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-zinc-800"
					onclick={() => (aiMateriOpen = false)}
					disabled={aiGenerating || aiSaving}
					aria-label="Tutup"
				>
					<Icon name="close" class="h-4 w-4" />
				</button>
			</div>

			<p class="mt-3 text-xs text-slate-600 dark:text-zinc-400">
				AI menyusun materi dan sub materi berdasarkan standar kompetensi program. Periksa dan ubah
				hasilnya sebelum disimpan.
			</p>

			<div class="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-4">
				<div class="sm:col-span-1">
					<label
						for="ai-jumlah"
						class="mb-1 block text-xs font-semibold text-slate-700 dark:text-zinc-300"
					>
						Jumlah materi
					</label>
					<input
						id="ai-jumlah"
						type="number"
						min="1"
						max="8"
						class="h-9 w-full rounded-xl border border-slate-300 bg-white px-3 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
						bind:value={aiJumlah}
					/>
				</div>
				<div class="sm:col-span-3">
					<label
						for="ai-topik"
						class="mb-1 block text-xs font-semibold text-slate-700 dark:text-zinc-300"
					>
						Arahan tambahan (opsional)
					</label>
					<input
						id="ai-topik"
						type="text"
						placeholder="Contoh: fokus ke CorelDRAW dan Adobe Illustrator"
						class="h-9 w-full rounded-xl border border-slate-300 bg-white px-3 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
						bind:value={aiTopik}
					/>
				</div>
			</div>

			<div class="mt-3">
				<button
					type="button"
					class="inline-flex h-9 items-center gap-1.5 rounded-xl bg-blue-600 px-4 text-xs font-semibold text-white shadow-sm hover:bg-blue-700 disabled:opacity-60"
					onclick={generateMateriAi}
					disabled={aiGenerating || aiSaving}
				>
					<Icon name="sparkles" class="h-3.5 w-3.5" />
					{aiGenerating ? 'AI menyusun...' : aiItems.length ? 'Susun Ulang' : 'Susun dengan AI'}
				</button>
			</div>

			{#if aiError}
				<p
					class="mt-3 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
				>
					{aiError}
				</p>
			{/if}

			{#if aiItems.length > 0}
				<div class="mt-4 space-y-3">
					{#each aiItems as item, idx (idx)}
						<div
							class="rounded-xl border p-3 {item.selected
								? 'border-blue-300 bg-blue-50/40 dark:border-blue-800 dark:bg-blue-950/20'
								: 'border-slate-200 opacity-60 dark:border-zinc-800'}"
						>
							<div class="flex items-center gap-2">
								<input
									type="checkbox"
									class="checkbox checkbox-sm checkbox-primary"
									aria-label="Pakai materi {idx + 1}"
									bind:checked={item.selected}
								/>
								<input
									type="text"
									class="h-8 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-semibold text-slate-900 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
									bind:value={item.judul}
								/>
							</div>
							<textarea
								rows="4"
								class="mt-2 w-full rounded-lg border border-slate-300 bg-white p-2 text-[11px] leading-relaxed text-slate-800 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
								value={item.subMateri.join('\n')}
								oninput={(e) => (item.subMateri = e.currentTarget.value.split(/\r?\n/))}></textarea>
						</div>
					{/each}
				</div>

				<div
					class="mt-4 flex justify-end gap-2 border-t border-slate-100 pt-3 dark:border-zinc-800"
				>
					<button
						type="button"
						class="inline-flex h-9 items-center rounded-xl border border-slate-200 bg-white px-4 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200"
						onclick={() => (aiMateriOpen = false)}
						disabled={aiSaving}
					>
						Batal
					</button>
					<button
						type="button"
						class="inline-flex h-9 items-center gap-1.5 rounded-xl bg-blue-600 px-4 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
						onclick={simpanMateriAi}
						disabled={aiSaving || aiSelectedItems.length === 0}
					>
						<Icon name="save" class="h-3.5 w-3.5" />
						{aiSaving ? 'Menyimpan...' : `Simpan ${aiSelectedItems.length} Materi`}
					</button>
				</div>
			{/if}
		</div>
		<button
			type="button"
			class="modal-backdrop bg-slate-900/40"
			onclick={() => (aiMateriOpen = false)}
			aria-label="Tutup"
			disabled={aiGenerating || aiSaving}
		></button>
	</div>
{/if}

<!-- Modal Tambah / Edit Materi -->
{#if materiModalOpen}
	<div class="modal modal-open z-50">
		<div
			class="modal-box max-w-lg rounded-2xl border border-slate-200 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-900"
		>
			<div
				class="flex items-center justify-between border-b border-slate-100 pb-3 dark:border-zinc-800"
			>
				<h2 class="text-base font-bold text-slate-900 dark:text-zinc-100">
					{editMateriId ? 'Edit Materi Pokok' : 'Tambah Materi Pokok'}
				</h2>
				<button
					type="button"
					class="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-zinc-800"
					onclick={() => (materiModalOpen = false)}
					aria-label="Tutup"
				>
					<Icon name="close" class="h-4 w-4" />
				</button>
			</div>

			<FormEnhance
				action="?/saveMateri"
				onsuccess={async () => {
					materiModalOpen = false;
					await invalidate('app:program-unggulan-detail');
					toast(editMateriId ? 'Materi pokok diperbarui.' : 'Materi pokok ditambahkan.', 'success');
				}}
			>
				{#snippet children({ submitting })}
					{#if editMateriId}
						<input type="hidden" name="materiId" value={editMateriId} />
					{/if}
					<div class="mt-4 space-y-3.5">
						<div>
							<label
								for="materi-judul"
								class="mb-1 block text-xs font-semibold text-slate-700 dark:text-zinc-300"
							>
								Judul Materi ({data.program.labelKolomMateri}) <span class="text-red-500">*</span>
							</label>
							<input
								id="materi-judul"
								name="judul"
								type="text"
								required
								placeholder="Contoh: Penggunaan Tools Lanjutan"
								class="h-9 w-full rounded-xl border border-slate-300 bg-white px-3 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
								bind:value={editMateriJudul}
							/>
						</div>
						<div>
							<label
								for="materi-sub"
								class="mb-1 block text-xs font-semibold text-slate-700 dark:text-zinc-300"
							>
								Daftar Sub Materi (1 baris = 1 poin a, b, c)
							</label>
							<textarea
								id="materi-sub"
								name="subMateri"
								rows="5"
								placeholder={SUB_MATERI_PLACEHOLDER}
								class="w-full rounded-xl border border-slate-300 bg-white p-3 text-xs leading-relaxed text-slate-900 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
								bind:value={editMateriSub}></textarea>
						</div>
					</div>

					<div
						class="mt-5 flex justify-end gap-2 border-t border-slate-100 pt-3 dark:border-zinc-800"
					>
						<button
							type="button"
							class="inline-flex h-9 items-center rounded-xl border border-slate-200 bg-white px-4 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200"
							onclick={() => (materiModalOpen = false)}
							disabled={submitting}
						>
							Batal
						</button>
						<button
							type="submit"
							class="inline-flex h-9 items-center gap-1.5 rounded-xl bg-blue-600 px-4 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-60"
							disabled={submitting}
						>
							<Icon name="save" class="h-3.5 w-3.5" />
							{submitting ? 'Menyimpan...' : 'Simpan Materi'}
						</button>
					</div>
				{/snippet}
			</FormEnhance>
		</div>
		<button
			type="button"
			class="modal-backdrop bg-slate-900/40"
			onclick={() => (materiModalOpen = false)}
			aria-label="Tutup"
		></button>
	</div>
{/if}

<!-- Modal Tambah Peserta per Kelas -->
{#if enrollMode === 'kelas'}
	<div class="modal modal-open z-50">
		<div
			class="modal-box max-h-[85vh] max-w-xl overflow-y-auto rounded-2xl border border-slate-200 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-900"
		>
			<div
				class="flex items-center justify-between border-b border-slate-100 pb-3 dark:border-zinc-800"
			>
				<h2 class="text-base font-bold text-slate-900 dark:text-zinc-100">
					Tambah Peserta per Kelas
				</h2>
				<button
					type="button"
					class="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-zinc-800"
					onclick={() => (enrollMode = null)}
					aria-label="Tutup"
				>
					<Icon name="close" class="h-4 w-4" />
				</button>
			</div>

			<FormEnhance
				action="?/addPesertaByKelas"
				onsuccess={async () => {
					enrollMode = null;
					await invalidate('app:program-unggulan-detail');
					toast('Peserta dari kelas terpilih berhasil ditambahkan.', 'success');
				}}
			>
				{#snippet children({ submitting })}
					<p class="mt-3 text-xs text-slate-600 dark:text-zinc-400">
						Centang satu atau beberapa kelas. Seluruh siswa aktif di kelas yang dipilih akan
						otomatis didaftarkan (siswa yang sudah terdaftar tidak akan dobel).
					</p>
					<div class="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
						{#each data.daftarKelas as kelas (kelas.id)}
							{@const st = kelasEnrollStats.get(kelas.id) ?? { total: 0, enrolled: 0 }}
							{@const checked = selectedKelasIds.has(kelas.id)}
							<label
								class="flex cursor-pointer items-center justify-between rounded-xl border px-3 py-2.5 text-xs transition-colors {checked
									? 'border-blue-500 bg-blue-50/70 dark:border-blue-500 dark:bg-blue-950/40'
									: 'border-slate-200 hover:bg-slate-50 dark:border-zinc-800 dark:hover:bg-zinc-800/50'}"
							>
								<span class="flex items-center gap-2">
									<input
										type="checkbox"
										name="kelasIds"
										value={kelas.id}
										class="checkbox checkbox-sm checkbox-primary"
										{checked}
										onchange={() => toggleKelasChoice(kelas.id)}
									/>
									<span class="font-semibold text-slate-900 dark:text-zinc-100">{kelas.nama}</span>
								</span>
								<span class="text-[11px] text-slate-500 tabular-nums dark:text-zinc-400">
									{st.enrolled}/{st.total} ikut
								</span>
							</label>
						{/each}
					</div>
					<div
						class="mt-5 flex justify-end gap-2 border-t border-slate-100 pt-3 dark:border-zinc-800"
					>
						<button
							type="button"
							class="inline-flex h-9 items-center rounded-xl border border-slate-200 bg-white px-4 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200"
							onclick={() => (enrollMode = null)}
							disabled={submitting}
						>
							Batal
						</button>
						<button
							type="submit"
							class="inline-flex h-9 items-center gap-1.5 rounded-xl bg-blue-600 px-4 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
							disabled={submitting || selectedKelasIds.size === 0}
						>
							<Icon name="plus" class="h-3.5 w-3.5" />
							{submitting ? 'Menambahkan...' : `Tambahkan (${selectedKelasIds.size} kelas)`}
						</button>
					</div>
				{/snippet}
			</FormEnhance>
		</div>
		<button
			type="button"
			class="modal-backdrop bg-slate-900/40"
			onclick={() => (enrollMode = null)}
			aria-label="Tutup"
		></button>
	</div>
{/if}

<!-- Modal Pilih Siswa Tertentu (Lintas Kelas) -->
{#if enrollMode === 'manual'}
	<div class="modal modal-open z-50">
		<div
			class="modal-box flex max-h-[85vh] max-w-2xl flex-col rounded-2xl border border-slate-200 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-900"
		>
			<div
				class="flex items-center justify-between border-b border-slate-100 pb-3 dark:border-zinc-800"
			>
				<h2 class="text-base font-bold text-slate-900 dark:text-zinc-100">
					Pilih Siswa Tertentu (Lintas Kelas)
				</h2>
				<button
					type="button"
					class="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-zinc-800"
					onclick={() => (enrollMode = null)}
					aria-label="Tutup"
				>
					<Icon name="close" class="h-4 w-4" />
				</button>
			</div>

			<div class="mt-3 flex flex-wrap gap-2">
				<input
					type="search"
					class="h-9 min-w-[180px] flex-1 rounded-xl border border-slate-300 bg-white px-3 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
					placeholder="Cari nama, NIS, atau NISN siswa..."
					bind:value={manualSearch}
				/>
				<select
					class="h-9 rounded-xl border border-slate-300 bg-white px-3 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
					bind:value={manualKelasFilter}
					aria-label="Filter kelas siswa"
				>
					<option value="">Semua Kelas</option>
					{#each data.daftarKelas as kelas (kelas.id)}
						<option value={String(kelas.id)}>{kelas.nama}</option>
					{/each}
				</select>
			</div>

			<FormEnhance
				action="?/addPesertaManual"
				onsuccess={async () => {
					enrollMode = null;
					await invalidate('app:program-unggulan-detail');
					toast('Siswa terpilih berhasil ditambahkan.', 'success');
				}}
			>
				{#snippet children({ submitting })}
					{#each [...selectedManualMuridIds] as mid (mid)}
						<input type="hidden" name="muridIds" value={mid} />
					{/each}
					<div
						class="mt-3 max-h-72 overflow-y-auto rounded-xl border border-slate-200 divide-y divide-slate-100 dark:border-zinc-800 dark:divide-zinc-800"
					>
						{#each candidateManualMurids.slice(0, 120) as murid (murid.id)}
							{@const checked = selectedManualMuridIds.has(murid.id)}
							<label
								class="flex cursor-pointer items-center justify-between px-3 py-2 text-xs hover:bg-slate-50 dark:hover:bg-zinc-800/50"
							>
								<span class="flex items-center gap-2.5">
									<input
										type="checkbox"
										class="checkbox checkbox-sm checkbox-primary"
										{checked}
										onchange={() => toggleManualMurid(murid.id)}
									/>
									<span>
										<span class="font-semibold text-slate-900 dark:text-zinc-100">{murid.nama}</span
										>
										<span class="block text-[11px] text-slate-500 dark:text-zinc-400">
											{murid.kelasNama}{murid.nis ? ` · ${murid.nis}` : ''}
										</span>
									</span>
								</span>
							</label>
						{:else}
							<p class="p-6 text-center text-xs text-slate-500 dark:text-zinc-400">
								Semua siswa yang cocok sudah terdaftar di program ini.
							</p>
						{/each}
					</div>
					{#if candidateManualMurids.length > 120}
						<p class="mt-1.5 text-[11px] text-slate-500 dark:text-zinc-400">
							Menampilkan 120 dari {candidateManualMurids.length} siswa. Gunakan pencarian atau filter
							kelas untuk mempersempit daftar.
						</p>
					{/if}
					<div
						class="mt-4 flex justify-end gap-2 border-t border-slate-100 pt-3 dark:border-zinc-800"
					>
						<button
							type="button"
							class="inline-flex h-9 items-center rounded-xl border border-slate-200 bg-white px-4 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200"
							onclick={() => (enrollMode = null)}
							disabled={submitting}
						>
							Batal
						</button>
						<button
							type="submit"
							class="inline-flex h-9 items-center gap-1.5 rounded-xl bg-blue-600 px-4 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
							disabled={submitting || selectedManualMuridIds.size === 0}
						>
							<Icon name="plus" class="h-3.5 w-3.5" />
							{submitting ? 'Menambahkan...' : `Tambahkan (${selectedManualMuridIds.size} siswa)`}
						</button>
					</div>
				{/snippet}
			</FormEnhance>
		</div>
		<button
			type="button"
			class="modal-backdrop bg-slate-900/40"
			onclick={() => (enrollMode = null)}
			aria-label="Tutup"
		></button>
	</div>
{/if}
