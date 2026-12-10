<script lang="ts">
	import { invalidate } from '$app/navigation';
	import FormEnhance from '$lib/components/form-enhance.svelte';
	import Icon from '$lib/components/icon.svelte';
	import { toast } from '$lib/components/toast.svelte';
	import {
		DEFAULT_BATAS_A,
		DEFAULT_BATAS_B,
		DEFAULT_TELEPON_PROGRAM_UNGGULAN,
		DEFAULT_YAYASAN_PROGRAM_UNGGULAN
	} from '$lib/program-unggulan';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();

	type ProgramItem = PageData['programs'][number];

	let searchQuery = $state('');
	let modalOpen = $state(false);
	let deleteTarget = $state<ProgramItem | null>(null);

	// Form state for create/edit program modal
	let formId = $state<number | null>(null);
	let formNama = $state('');
	let formJudul = $state('');
	let formJudulTouched = $state(false);
	let formStandarKompetensi = $state('');
	let formLabelKolomMateri = $state('Materi Level I');
	let formGuruPegawaiId = $state('');
	let formLabelJabatanGuru = $state('');
	let formJabatanTouched = $state(false);
	let formBatasA = $state(DEFAULT_BATAS_A);
	let formBatasB = $state(DEFAULT_BATAS_B);
	let formNamaYayasan = $state(DEFAULT_YAYASAN_PROGRAM_UNGGULAN);
	let formTelepon = $state(DEFAULT_TELEPON_PROGRAM_UNGGULAN);

	const programs = $derived(data.programs ?? []);
	const filteredPrograms = $derived.by(() => {
		const q = searchQuery.trim().toLowerCase();
		if (!q) return programs;
		return programs.filter(
			(p) =>
				p.nama.toLowerCase().includes(q) ||
				p.judul.toLowerCase().includes(q) ||
				(p.guruNama ?? '').toLowerCase().includes(q)
		);
	});

	const totalPeserta = $derived(programs.reduce((acc, p) => acc + p.jumlahPeserta, 0));
	const totalTerisi = $derived(programs.reduce((acc, p) => acc + p.nilaiTerisi, 0));
	const totalDiharapkan = $derived(programs.reduce((acc, p) => acc + p.nilaiDiharapkan, 0));
	const persenProgres = $derived(
		totalDiharapkan > 0 ? Math.round((totalTerisi / totalDiharapkan) * 100) : 0
	);

	function openCreateModal() {
		formId = null;
		formNama = '';
		formJudul = '';
		formJudulTouched = false;
		formStandarKompetensi = '';
		formLabelKolomMateri = 'Materi Level I';
		formGuruPegawaiId = '';
		formLabelJabatanGuru = '';
		formJabatanTouched = false;
		formBatasA = DEFAULT_BATAS_A;
		formBatasB = DEFAULT_BATAS_B;
		formNamaYayasan = DEFAULT_YAYASAN_PROGRAM_UNGGULAN;
		formTelepon = DEFAULT_TELEPON_PROGRAM_UNGGULAN;
		modalOpen = true;
	}

	function openEditModal(prog: ProgramItem) {
		formId = prog.id;
		formNama = prog.nama;
		formJudul = prog.judul;
		formJudulTouched = true;
		formStandarKompetensi = prog.standarKompetensi;
		formLabelKolomMateri = prog.labelKolomMateri || 'Materi Pokok';
		formGuruPegawaiId = prog.guruPegawaiId ? String(prog.guruPegawaiId) : '';
		formLabelJabatanGuru = prog.labelJabatanGuru ?? `Guru Mata Pelajaran ${prog.nama}`;
		formJabatanTouched = true;
		formBatasA = prog.batasA;
		formBatasB = prog.batasB;
		formNamaYayasan = prog.namaYayasan ?? DEFAULT_YAYASAN_PROGRAM_UNGGULAN;
		formTelepon = prog.telepon ?? DEFAULT_TELEPON_PROGRAM_UNGGULAN;
		modalOpen = true;
	}

	function handleNamaInput(value: string) {
		formNama = value;
		if (!formJudulTouched) {
			formJudul = value.trim() ? `PENGUATAN KOMPETENSI ${value.trim().toUpperCase()}` : '';
		}
		if (!formJabatanTouched) {
			formLabelJabatanGuru = value.trim() ? `Guru Mata Pelajaran ${value.trim()}` : '';
		}
	}
</script>

<div class="space-y-5">
	<section
		class="rounded-2xl border border-slate-200/75 bg-white p-4 shadow-[0_2px_10px_-4px_rgba(15,23,42,0.06)] sm:p-5 dark:border-zinc-800 dark:bg-zinc-900"
	>
		<div class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
			<div>
				<h1 class="text-xl font-bold tracking-tight text-slate-900 dark:text-zinc-100">
					Program Unggulan
				</h1>
				<p class="mt-0.5 text-xs text-slate-600 dark:text-zinc-400">
					Kelola mapel penguatan kompetensi yang memiliki rapor terpisah dari rapor umum, lengkap
					dengan materi pokok, peserta fleksibel, input nilai 0-100, dan cetak PDF.
				</p>
			</div>
			<div class="flex flex-wrap items-center gap-2">
				{#if data.semesterLabel && data.tahunAjaranLabel}
					<span
						class="inline-flex h-8 items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs font-semibold text-slate-700 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200"
					>
						<Icon name="calendar" class="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
						<span>{data.semesterLabel} · {data.tahunAjaranLabel}</span>
					</span>
				{/if}
				{#if data.isAdmin}
					<button
						type="button"
						class="inline-flex h-9 items-center gap-1.5 rounded-xl bg-blue-600 px-3.5 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-blue-700"
						onclick={openCreateModal}
					>
						<Icon name="plus" class="h-4 w-4" />
						Tambah Program
					</button>
				{/if}
			</div>
		</div>

		<div class="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
			<div
				class="rounded-xl border border-slate-200/80 bg-slate-50/70 px-3.5 py-2.5 dark:border-zinc-800 dark:bg-zinc-800/40"
			>
				<p class="text-[11px] font-medium text-slate-500 dark:text-zinc-400">Program Aktif</p>
				<p class="mt-0.5 text-lg font-bold text-slate-900 tabular-nums dark:text-zinc-100">
					{programs.length}
				</p>
			</div>
			<div
				class="rounded-xl border border-slate-200/80 bg-slate-50/70 px-3.5 py-2.5 dark:border-zinc-800 dark:bg-zinc-800/40"
			>
				<p class="text-[11px] font-medium text-slate-500 dark:text-zinc-400">Total Peserta</p>
				<p class="mt-0.5 text-lg font-bold text-slate-900 tabular-nums dark:text-zinc-100">
					{totalPeserta}
				</p>
			</div>
			<div
				class="rounded-xl border border-slate-200/80 bg-slate-50/70 px-3.5 py-2.5 dark:border-zinc-800 dark:bg-zinc-800/40"
			>
				<p class="text-[11px] font-medium text-slate-500 dark:text-zinc-400">Progres Nilai</p>
				<p class="mt-0.5 text-lg font-bold text-slate-900 tabular-nums dark:text-zinc-100">
					{persenProgres}%
					<span class="text-xs font-normal text-slate-500 dark:text-zinc-400">
						({totalTerisi}/{totalDiharapkan} sel)
					</span>
				</p>
			</div>
		</div>

		{#if programs.length > 0}
			<div class="relative mt-4 max-w-md">
				<span
					aria-hidden="true"
					class="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-slate-400"
				>
					<Icon name="search" class="h-4 w-4" />
				</span>
				<input
					type="search"
					class="h-9 w-full rounded-xl border border-slate-300 bg-white pr-3 pl-9 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
					placeholder="Cari nama program atau guru pengampu..."
					bind:value={searchQuery}
				/>
			</div>
		{/if}
	</section>

	{#if filteredPrograms.length === 0}
		<section
			class="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center dark:border-zinc-700 dark:bg-zinc-900"
		>
			<div
				class="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-blue-50 text-blue-600 dark:bg-blue-950/50 dark:text-blue-400"
			>
				<Icon name="star" class="h-6 w-6" />
			</div>
			<h2 class="mt-3 text-sm font-bold text-slate-900 dark:text-zinc-100">
				{programs.length === 0
					? 'Belum ada Program Unggulan pada semester ini'
					: 'Tidak ada program yang cocok dengan pencarian'}
			</h2>
			<p class="mx-auto mt-1 max-w-md text-xs text-slate-600 dark:text-zinc-400">
				{#if data.isAdmin && programs.length === 0}
					Tambahkan program unggulan pertama (misalnya Desain Grafis), lalu atur materi pokok,
					peserta per kelas atau per siswa, dan input nilai 0-100.
				{:else if programs.length === 0}
					Belum ada program unggulan yang ditugaskan kepada Anda atau diikuti siswa kelas perwalian
					Anda pada semester aktif.
				{:else}
					Coba gunakan kata kunci pencarian lain.
				{/if}
			</p>
			{#if data.isAdmin && programs.length === 0}
				<button
					type="button"
					class="mt-4 inline-flex h-9 items-center gap-1.5 rounded-xl bg-blue-600 px-4 text-xs font-semibold text-white shadow-sm hover:bg-blue-700"
					onclick={openCreateModal}
				>
					<Icon name="plus" class="h-4 w-4" />
					Tambah Program Pertama
				</button>
			{/if}
		</section>
	{:else}
		<div class="grid grid-cols-1 gap-4 lg:grid-cols-2">
			{#each filteredPrograms as prog (prog.id)}
				{@const persen =
					prog.nilaiDiharapkan > 0
						? Math.round((prog.nilaiTerisi / prog.nilaiDiharapkan) * 100)
						: 0}
				<article
					class="flex flex-col justify-between rounded-2xl border border-slate-200/80 bg-white p-4 shadow-[0_2px_10px_-4px_rgba(15,23,42,0.06)] dark:border-zinc-800 dark:bg-zinc-900"
				>
					<div>
						<div class="flex items-start justify-between gap-2">
							<div>
								<div class="flex flex-wrap items-center gap-1.5">
									<h2 class="text-base font-bold text-slate-900 dark:text-zinc-100">
										{prog.nama}
									</h2>
									<span
										class="inline-flex items-center rounded-lg border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/50 dark:text-emerald-300"
									>
										{prog.labelKolomMateri}
									</span>
								</div>
								<p class="mt-0.5 text-xs font-medium text-slate-600 dark:text-zinc-400">
									{prog.judul}
								</p>
							</div>
							<span
								class="shrink-0 rounded-lg border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-medium text-slate-600 tabular-nums dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-300"
								title="Batas konversi nilai angka ke predikat"
							>
								A &ge; {prog.batasA} · B &ge; {prog.batasB}
							</span>
						</div>

						<p
							class="mt-3 rounded-xl border border-slate-200/75 bg-slate-50/70 px-3 py-2 text-xs text-slate-700 dark:border-zinc-800 dark:bg-zinc-800/50 dark:text-zinc-300"
						>
							<span class="font-semibold text-slate-900 dark:text-zinc-100"
								>Standar Kompetensi:</span
							>
							{prog.standarKompetensi}
						</p>

						<div
							class="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-slate-600 dark:text-zinc-400"
						>
							<span class="inline-flex items-center gap-1.5">
								<Icon name="user" class="h-3.5 w-3.5 text-slate-400" />
								<span>{prog.guruNama || 'Guru pengampu belum dipilih'}</span>
							</span>
							<span class="inline-flex items-center gap-1.5">
								<Icon name="book" class="h-3.5 w-3.5 text-slate-400" />
								<span>{prog.jumlahMateri} materi</span>
							</span>
							<span class="inline-flex items-center gap-1.5">
								<Icon name="users" class="h-3.5 w-3.5 text-slate-400" />
								<span>{prog.jumlahPeserta} peserta</span>
							</span>
						</div>

						<div class="mt-3">
							<div
								class="flex items-center justify-between text-[11px] text-slate-500 dark:text-zinc-400"
							>
								<span>Progres Penilaian</span>
								<span class="font-semibold text-slate-700 tabular-nums dark:text-zinc-200">
									{persen}% ({prog.nilaiTerisi}/{prog.nilaiDiharapkan})
								</span>
							</div>
							<div
								class="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-zinc-800"
							>
								<div
									class="h-full rounded-full bg-blue-600 transition-all"
									style="width: {persen}%"
								></div>
							</div>
						</div>
					</div>

					<div
						class="mt-4 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3 dark:border-zinc-800"
					>
						<a
							href="/program-unggulan/{prog.id}"
							class="inline-flex h-8 items-center gap-1.5 rounded-xl bg-blue-600 px-3 text-xs font-semibold text-white transition-colors hover:bg-blue-700"
						>
							<Icon name="pen" class="h-3.5 w-3.5" />
							{prog.canEdit ? 'Kelola & Input Nilai' : 'Lihat Nilai'}
						</a>
						{#if prog.jumlahPeserta > 0}
							<a
								href="/cetak/rapor-program-unggulan.pdf?program={prog.id}&bg_logo=1"
								target="_blank"
								rel="noopener"
								class="inline-flex h-8 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800"
							>
								<Icon name="print" class="h-3.5 w-3.5" />
								Cetak PDF
							</a>
						{/if}
						{#if prog.canEdit}
							<button
								type="button"
								class="inline-flex h-8 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800"
								onclick={() => openEditModal(prog)}
							>
								<Icon name="edit" class="h-3.5 w-3.5" />
								Edit
							</button>
						{/if}
						{#if data.isAdmin}
							<button
								type="button"
								class="ml-auto inline-flex h-8 items-center gap-1.5 rounded-xl border border-red-200 bg-red-50 px-2.5 text-xs font-semibold text-red-700 transition-colors hover:bg-red-100 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300 dark:hover:bg-red-950"
								onclick={() => (deleteTarget = prog)}
								title="Hapus program unggulan"
							>
								<Icon name="del" class="h-3.5 w-3.5" />
							</button>
						{/if}
					</div>
				</article>
			{/each}
		</div>
	{/if}
</div>

{#if modalOpen}
	<div class="modal modal-open z-50">
		<div
			class="modal-box max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-slate-200 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-900"
		>
			<div
				class="flex items-center justify-between gap-2 pb-3 border-b border-slate-100 dark:border-zinc-800"
			>
				<h2 class="text-base font-bold text-slate-900 dark:text-zinc-100">
					{formId ? 'Edit Program Unggulan' : 'Tambah Program Unggulan'}
				</h2>
				<button
					type="button"
					class="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-zinc-800"
					onclick={() => (modalOpen = false)}
					aria-label="Tutup modal"
				>
					<Icon name="close" class="h-4 w-4" />
				</button>
			</div>

			<FormEnhance
				action="?/saveProgram"
				onsuccess={async () => {
					modalOpen = false;
					await invalidate('app:program-unggulan');
					toast(
						formId ? 'Program unggulan berhasil diperbarui.' : 'Program unggulan berhasil dibuat.',
						'success'
					);
				}}
			>
				{#snippet children({ submitting })}
					{#if formId}
						<input type="hidden" name="id" value={formId} />
					{/if}
					<div class="mt-4 grid grid-cols-1 gap-3.5 sm:grid-cols-2">
						<div>
							<label
								for="pu-nama"
								class="mb-1 block text-xs font-semibold text-slate-700 dark:text-zinc-300"
							>
								Nama Program / Mapel <span class="text-red-500">*</span>
							</label>
							<input
								id="pu-nama"
								name="nama"
								type="text"
								required
								placeholder="Contoh: Desain Grafis"
								class="h-9 w-full rounded-xl border border-slate-300 bg-white px-3 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
								value={formNama}
								oninput={(e) => handleNamaInput(e.currentTarget.value)}
							/>
						</div>

						<div>
							<label
								for="pu-label-materi"
								class="mb-1 block text-xs font-semibold text-slate-700 dark:text-zinc-300"
							>
								Judul Kolom Materi (di Tabel B)
							</label>
							<input
								id="pu-label-materi"
								name="labelKolomMateri"
								type="text"
								placeholder="Contoh: Materi Level II"
								class="h-9 w-full rounded-xl border border-slate-300 bg-white px-3 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
								bind:value={formLabelKolomMateri}
							/>
						</div>

						<div class="sm:col-span-2">
							<label
								for="pu-judul"
								class="mb-1 block text-xs font-semibold text-slate-700 dark:text-zinc-300"
							>
								Judul Rapor (di bawah "PROGRAM UNGGULAN")
							</label>
							<input
								id="pu-judul"
								name="judul"
								type="text"
								placeholder="PENGUATAN KOMPETENSI DESAIN GRAFIS"
								class="h-9 w-full rounded-xl border border-slate-300 bg-white px-3 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
								value={formJudul}
								oninput={(e) => {
									formJudul = e.currentTarget.value;
									formJudulTouched = true;
								}}
							/>
						</div>

						<div class="sm:col-span-2">
							<label
								for="pu-standar"
								class="mb-1 block text-xs font-semibold text-slate-700 dark:text-zinc-300"
							>
								A. Standar Kompetensi <span class="text-red-500">*</span>
							</label>
							<textarea
								id="pu-standar"
								name="standarKompetensi"
								rows="2"
								required
								placeholder="Contoh: Menerapkan Teknik Pengolahan dan Produksi Karya Desain Grafis"
								class="w-full rounded-xl border border-slate-300 bg-white p-3 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
								bind:value={formStandarKompetensi}></textarea>
						</div>

						{#if data.isAdmin}
							<div>
								<label
									for="pu-guru"
									class="mb-1 block text-xs font-semibold text-slate-700 dark:text-zinc-300"
								>
									Guru Pengampu (Hak Input & TTD Rapor)
								</label>
								<select
									id="pu-guru"
									name="guruPegawaiId"
									class="h-9 w-full rounded-xl border border-slate-300 bg-white px-3 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
									bind:value={formGuruPegawaiId}
								>
									<option value="">-- Pilih Guru Pengampu --</option>
									{#each data.daftarPegawai as peg (peg.id)}
										<option value={String(peg.id)}>
											{peg.nama}{peg.nip ? ` (${peg.nip})` : ''}
										</option>
									{/each}
								</select>
							</div>
						{/if}

						<div class={data.isAdmin ? '' : 'sm:col-span-2'}>
							<label
								for="pu-jabatan"
								class="mb-1 block text-xs font-semibold text-slate-700 dark:text-zinc-300"
							>
								Label Jabatan di Tanda Tangan
							</label>
							<input
								id="pu-jabatan"
								name="labelJabatanGuru"
								type="text"
								placeholder="Guru Mata Pelajaran Desain Grafis"
								class="h-9 w-full rounded-xl border border-slate-300 bg-white px-3 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
								value={formLabelJabatanGuru}
								oninput={(e) => {
									formLabelJabatanGuru = e.currentTarget.value;
									formJabatanTouched = true;
								}}
							/>
						</div>

						<div>
							<label
								for="pu-batas-a"
								class="mb-1 block text-xs font-semibold text-slate-700 dark:text-zinc-300"
							>
								Batas Minimal Predikat A (Sangat Baik)
							</label>
							<input
								id="pu-batas-a"
								name="batasA"
								type="number"
								min="1"
								max="100"
								required
								class="h-9 w-full rounded-xl border border-slate-300 bg-white px-3 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
								bind:value={formBatasA}
							/>
						</div>

						<div>
							<label
								for="pu-batas-b"
								class="mb-1 block text-xs font-semibold text-slate-700 dark:text-zinc-300"
							>
								Batas Minimal Predikat B (Baik)
							</label>
							<input
								id="pu-batas-b"
								name="batasB"
								type="number"
								min="0"
								max="99"
								required
								class="h-9 w-full rounded-xl border border-slate-300 bg-white px-3 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
								bind:value={formBatasB}
							/>
							<p class="mt-1 text-[11px] text-slate-500 dark:text-zinc-400">
								Nilai di bawah {formBatasB} otomatis menjadi predikat C (Cukup).
							</p>
						</div>

						<div>
							<label
								for="pu-yayasan"
								class="mb-1 block text-xs font-semibold text-slate-700 dark:text-zinc-300"
							>
								Nama Yayasan (Kop Rapor)
							</label>
							<input
								id="pu-yayasan"
								name="namaYayasan"
								type="text"
								class="h-9 w-full rounded-xl border border-slate-300 bg-white px-3 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
								bind:value={formNamaYayasan}
							/>
						</div>

						<div>
							<label
								for="pu-telepon"
								class="mb-1 block text-xs font-semibold text-slate-700 dark:text-zinc-300"
							>
								Telepon Sekolah (Kop Rapor)
							</label>
							<input
								id="pu-telepon"
								name="telepon"
								type="text"
								class="h-9 w-full rounded-xl border border-slate-300 bg-white px-3 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
								bind:value={formTelepon}
							/>
						</div>
					</div>

					<div
						class="mt-5 flex items-center justify-end gap-2 border-t border-slate-100 pt-3 dark:border-zinc-800"
					>
						<button
							type="button"
							class="inline-flex h-9 items-center rounded-xl border border-slate-200 bg-white px-4 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200"
							onclick={() => (modalOpen = false)}
							disabled={submitting}
						>
							Batal
						</button>
						<button
							type="submit"
							class="inline-flex h-9 items-center gap-1.5 rounded-xl bg-blue-600 px-4 text-xs font-semibold text-white shadow-sm hover:bg-blue-700 disabled:opacity-60"
							disabled={submitting}
						>
							<Icon name="save" class="h-3.5 w-3.5" />
							{submitting ? 'Menyimpan...' : 'Simpan Program'}
						</button>
					</div>
				{/snippet}
			</FormEnhance>
		</div>
		<button
			type="button"
			class="modal-backdrop bg-slate-900/40"
			onclick={() => (modalOpen = false)}
			aria-label="Tutup"
		></button>
	</div>
{/if}

{#if deleteTarget}
	<div class="modal modal-open z-50">
		<div
			class="modal-box max-w-md rounded-2xl border border-slate-200 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-900"
		>
			<h2 class="text-base font-bold text-slate-900 dark:text-zinc-100">Hapus Program Unggulan</h2>
			<p class="mt-2 text-xs text-slate-600 dark:text-zinc-400">
				Program <strong class="text-slate-900 dark:text-zinc-100">{deleteTarget.nama}</strong>
				beserta seluruh materi ({deleteTarget.jumlahMateri}), daftar peserta ({deleteTarget.jumlahPeserta}),
				dan nilai di dalamnya akan dihapus permanen. Lanjutkan?
			</p>
			<FormEnhance
				action="?/deleteProgram"
				onsuccess={async () => {
					deleteTarget = null;
					await invalidate('app:program-unggulan');
					toast('Program unggulan berhasil dihapus.', 'success');
				}}
			>
				{#snippet children({ submitting })}
					<input type="hidden" name="id" value={deleteTarget?.id} />
					<div class="mt-4 flex justify-end gap-2">
						<button
							type="button"
							class="inline-flex h-9 items-center rounded-xl border border-slate-200 bg-white px-4 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200"
							onclick={() => (deleteTarget = null)}
							disabled={submitting}
						>
							Batal
						</button>
						<button
							type="submit"
							class="inline-flex h-9 items-center gap-1.5 rounded-xl bg-red-600 px-4 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-60"
							disabled={submitting}
						>
							<Icon name="del" class="h-3.5 w-3.5" />
							{submitting ? 'Menghapus...' : 'Hapus Permanen'}
						</button>
					</div>
				{/snippet}
			</FormEnhance>
		</div>
		<button
			type="button"
			class="modal-backdrop bg-slate-900/40"
			onclick={() => (deleteTarget = null)}
			aria-label="Tutup"
		></button>
	</div>
{/if}
