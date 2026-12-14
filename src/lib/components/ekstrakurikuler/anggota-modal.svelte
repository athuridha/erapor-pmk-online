<script lang="ts">
	import { menurutNama } from '$lib/urutan-nama';
	import { formatNamaPeserta } from '$lib/nama-peserta';
	import { invalidate } from '$app/navigation';
	import { untrack } from 'svelte';
	import FormEnhance from '$lib/components/form-enhance.svelte';
	import Icon from '$lib/components/icon.svelte';
	import { toast } from '$lib/components/toast.svelte';

	export interface MuridAnggota {
		id: number;
		nama: string;
		nis: string;
		kelasId: number;
		kelasNama: string;
	}

	interface Props {
		ekstra: { id: number; nama: string };
		murid?: MuridAnggota[];
		kelas?: Array<{ id: number; nama: string }>;
		anggotaAwal?: number[];
		scopeKelasId?: number | null;
		action?: string;
		onClose?: () => void;
		onSuccess?: () => void;
	}

	let {
		ekstra,
		murid = [],
		kelas = [],
		anggotaAwal = [],
		scopeKelasId = null,
		action = '?/simpanAnggota',
		onClose,
		onSuccess
	}: Props = $props();

	let kelasFilter = $state(untrack(() => (scopeKelasId ? String(scopeKelasId) : 'semua')));
	let cari = $state('');
	let anggota = $state<number[]>(untrack(() => [...anggotaAwal]));
	const ROW_CHUNK = 120;
	let limitKandidat = $state(ROW_CHUNK);
	let limitAnggota = $state(ROW_CHUNK);

	const kataKunci = $derived(cari.trim().toLowerCase());
	const anggotaSet = $derived(new Set(anggota));

	function resetVisibleLimits() {
		limitKandidat = ROW_CHUNK;
		limitAnggota = ROW_CHUNK;
	}

	function cocokCari(item: MuridAnggota) {
		if (!kataKunci) return true;
		return (
			item.nama.toLowerCase().includes(kataKunci) ||
			item.nis.toLowerCase().includes(kataKunci) ||
			item.kelasNama.toLowerCase().includes(kataKunci)
		);
	}

	const kandidat = $derived.by(() =>
		murid
			.filter((item) => !anggotaSet.has(item.id))
			.filter((item) => kelasFilter === 'semua' || String(item.kelasId) === kelasFilter)
			.filter(cocokCari)
			.sort(menurutNama)
	);
	const kandidatTampil = $derived(kandidat.slice(0, limitKandidat));

	const daftarAnggota = $derived.by(() =>
		murid
			.filter((item) => anggotaSet.has(item.id))
			.filter(cocokCari)
			.sort(menurutNama)
	);
	const daftarAnggotaTampil = $derived(daftarAnggota.slice(0, limitAnggota));

	function tambahSatu(id: number) {
		if (anggotaSet.has(id)) return;
		anggota = [...anggota, id];
	}

	function keluarkanSatu(id: number) {
		anggota = anggota.filter((item) => item !== id);
	}

	function tambahSemuaTampil() {
		if (!kandidat.length) return;
		const next = new Set(anggota);
		for (const item of kandidat) next.add(item.id);
		anggota = [...next];
	}

	function keluarkanSemuaTampil() {
		if (!daftarAnggota.length) return;
		const removeSet = new Set(daftarAnggota.map((item) => item.id));
		anggota = anggota.filter((id) => !removeSet.has(id));
	}

	function tutup() {
		onClose?.();
	}

	function handleSimpan() {
		toast({ message: `Peserta ${ekstra.nama} berhasil disimpan.`, type: 'success' });
		void invalidate('app:ekstrakurikuler');
		void invalidate('app:nilai-ekstrakurikuler');
		void invalidate('app:master-data');
		onSuccess?.();
		onClose?.();
	}
</script>

<dialog
	class="modal bg-slate-950/45 backdrop-blur-[2px]"
	open
	oncancel={(e) => {
		e.preventDefault();
		tutup();
	}}
>
	<div
		class="modal-box flex max-h-[90dvh] w-full max-w-5xl flex-col rounded-2xl border border-slate-200/80 bg-white p-4 text-slate-900 shadow-2xl sm:p-5 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-100"
	>
		<FormEnhance
			id="ekstra-anggota-transfer-form"
			{action}
			showToast={false}
			onsuccess={handleSimpan}
		>
			{#snippet children({ submitting })}
				<input type="hidden" name="ekstrakurikulerId" value={ekstra.id} />
				<input type="hidden" name="anggota" value={JSON.stringify(anggota)} />
				{#if scopeKelasId != null}
					<input type="hidden" name="scopeKelasId" value={scopeKelasId} />
				{/if}

				<header
					class="mb-3 flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3 dark:border-zinc-800"
				>
					<div>
						<h3 class="text-base font-bold tracking-tight text-slate-900 dark:text-zinc-100">
							Keluar Masuk Peserta Didik — {ekstra.nama}
						</h3>
						<p class="mt-0.5 text-xs text-slate-500 dark:text-zinc-400">
							Klik tombol <span class="font-semibold text-blue-600 dark:text-blue-400">+</span>
							untuk menambahkan siswa ke ekstrakurikuler, atau
							<span class="font-semibold text-red-700 dark:text-red-400">-</span> untuk mengeluarkan.
						</p>
					</div>
					<div class="flex items-center gap-2">
						<button
							type="submit"
							class="inline-flex h-9 items-center gap-1.5 rounded-xl bg-blue-600 px-3.5 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-blue-500 dark:hover:bg-blue-600"
							disabled={submitting}
						>
							{#if submitting}
								<span class="loading loading-spinner loading-xs"></span>
							{:else}
								<Icon name="save" class="h-3.5 w-3.5" />
							{/if}
							Simpan Data
						</button>
						<button
							type="button"
							class="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-500 transition-colors hover:bg-slate-50 hover:text-slate-800 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
							onclick={tutup}
							disabled={submitting}
							aria-label="Tutup"
						>
							<Icon name="close" class="h-4 w-4" />
						</button>
					</div>
				</header>

				<div class="mb-3 grid gap-2 sm:grid-cols-2">
					{#if kelas.length > 1}
						<label class="flex items-center gap-2">
							<span class="shrink-0 text-xs font-medium text-slate-600 dark:text-zinc-400"
								>Kelas:</span
							>
							<div class="relative flex flex-1 items-center">
								<select
									class="h-9 w-full appearance-none truncate rounded-xl border border-[#7e8b9b] bg-white pr-8 pl-3 text-xs font-medium text-slate-900 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:border-blue-400"
									bind:value={kelasFilter}
									onchange={resetVisibleLimits}
								>
									<option value="semua">Semua kelas</option>
									{#each kelas as item (item.id)}
										<option value={String(item.id)}>{item.nama}</option>
									{/each}
								</select>
								<span
									aria-hidden="true"
									class="pointer-events-none absolute right-2.5 flex items-center text-slate-400 dark:text-zinc-400"
								>
									<Icon name="down" class="h-3.5 w-3.5" />
								</span>
							</div>
						</label>
					{:else if kelas.length === 1}
						<div class="flex items-center text-xs text-slate-600 dark:text-zinc-400">
							Kelas: <span class="ml-1 font-semibold text-slate-800 dark:text-zinc-200"
								>{kelas[0].nama}</span
							>
						</div>
					{/if}
					<label class="flex items-center gap-2 {kelas.length <= 1 ? 'sm:col-start-2' : ''}">
						<span class="shrink-0 text-xs font-medium text-slate-600 dark:text-zinc-400">Cari:</span
						>
						<div class="relative flex flex-1 items-center">
							<span
								aria-hidden="true"
								class="pointer-events-none absolute left-3 flex items-center text-slate-400 dark:text-zinc-400"
							>
								<Icon name="search" class="h-3.5 w-3.5" />
							</span>
							<input
								type="search"
								bind:value={cari}
								oninput={resetVisibleLimits}
								placeholder="Nama, NIS, atau kelas..."
								autocomplete="off"
								class="h-9 w-full rounded-xl border border-[#7e8b9b] bg-white pr-3 pl-8 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:placeholder:text-zinc-400 dark:focus:border-blue-400"
							/>
						</div>
					</label>
				</div>

				<div class="grid min-h-0 flex-1 gap-4 lg:grid-cols-2">
					<!-- Panel Kiri: Belum terdaftar -->
					<div
						class="flex min-h-0 flex-col overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-zinc-800 dark:bg-zinc-900"
					>
						<div
							class="grid grid-cols-[6rem_1fr_2.75rem] items-center border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-700 dark:border-zinc-800 dark:bg-zinc-800/80 dark:text-zinc-300"
						>
							<div class="px-3 py-2.5">Kelas</div>
							<div class="flex items-center gap-1.5 px-3 py-2.5">
								<span>Belum Terdaftar</span>
								<span
									class="inline-flex items-center rounded-md bg-blue-50 px-1.5 py-0.5 text-[11px] font-semibold text-blue-700 tabular-nums dark:bg-blue-950/60 dark:text-blue-300"
								>
									{kandidat.length}
								</span>
							</div>
							<div class="flex justify-center pr-1">
								<button
									type="button"
									class="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-blue-200 bg-blue-50 font-bold text-blue-700 transition-colors hover:bg-blue-100 disabled:cursor-not-allowed disabled:opacity-40 dark:border-blue-900/60 dark:bg-blue-950/50 dark:text-blue-300 dark:hover:bg-blue-950"
									title="Tambahkan semua hasil yang tampil"
									aria-label="Tambahkan semua hasil yang tampil"
									disabled={!kandidat.length}
									onclick={tambahSemuaTampil}
								>
									+
								</button>
							</div>
						</div>
						<div class="max-h-96 divide-y divide-slate-200/70 overflow-y-auto dark:divide-zinc-800">
							{#each kandidatTampil as item (item.id)}
								{@const namaPeserta = formatNamaPeserta(item.nama)}
								<div
									class="grid grid-cols-[6rem_1fr_2.75rem] items-center text-xs transition-colors hover:bg-slate-50 dark:hover:bg-zinc-800/50"
								>
									<div class="truncate px-3 py-2 text-slate-500 dark:text-zinc-400">
										{item.kelasNama || '-'}
									</div>
									<div class="min-w-0 px-3 py-2">
										<div class="truncate font-medium text-slate-800 dark:text-zinc-100">
											{namaPeserta}
										</div>
										{#if item.nis}
											<div class="truncate text-[11px] text-slate-400 dark:text-zinc-500">
												{item.nis}
											</div>
										{/if}
									</div>
									<div class="flex justify-center pr-1">
										<button
											type="button"
											class="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-blue-200 bg-blue-50 font-bold text-blue-700 transition-colors hover:bg-blue-600 hover:text-white dark:border-blue-900/60 dark:bg-blue-950/40 dark:text-blue-300 dark:hover:bg-blue-600 dark:hover:text-white"
											title={`Masukkan ${namaPeserta}`}
											aria-label={`Masukkan ${namaPeserta}`}
											onclick={() => tambahSatu(item.id)}
										>
											+
										</button>
									</div>
								</div>
							{:else}
								<div
									class="px-3 py-10 text-center text-xs italic text-slate-400 dark:text-zinc-500"
								>
									Semua murid yang cocok sudah terdaftar.
								</div>
							{/each}
							{#if kandidat.length > limitKandidat}
								<div
									class="flex items-center justify-between bg-slate-50/70 px-3 py-2 text-[11px] text-slate-600 dark:bg-zinc-800/40 dark:text-zinc-400"
								>
									<span
										>Menampilkan {kandidatTampil.length} dari {kandidat.length} siswa (filter kelas/cari
										untuk mempercepat).</span
									>
									<button
										type="button"
										class="font-semibold text-blue-600 hover:underline dark:text-blue-400"
										onclick={() => (limitKandidat += ROW_CHUNK)}
									>
										Muat {Math.min(ROW_CHUNK, kandidat.length - limitKandidat)} lagi
									</button>
								</div>
							{/if}
						</div>
					</div>

					<!-- Panel Kanan: Peserta Ekstrakurikuler -->
					<div
						class="flex min-h-0 flex-col overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-zinc-800 dark:bg-zinc-900"
					>
						<div
							class="grid grid-cols-[6rem_1fr_2.75rem] items-center border-b border-slate-200 bg-blue-50/75 text-xs font-semibold text-slate-800 dark:border-zinc-800 dark:bg-blue-950/35 dark:text-zinc-100"
						>
							<div class="px-3 py-2.5">Kelas</div>
							<div class="flex min-w-0 items-center gap-1.5 px-3 py-2.5">
								<span class="truncate">Peserta {ekstra.nama}</span>
								<span
									class="inline-flex shrink-0 items-center rounded-md bg-blue-600 px-1.5 py-0.5 text-[11px] font-semibold text-white tabular-nums dark:bg-blue-500"
								>
									{daftarAnggota.length}
								</span>
							</div>
							<div class="flex justify-center pr-1">
								<button
									type="button"
									class="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-red-200 bg-red-50 font-bold text-red-700 transition-colors hover:bg-red-100 disabled:cursor-not-allowed disabled:opacity-40 dark:border-red-900/60 dark:bg-red-950/50 dark:text-red-300 dark:hover:bg-red-950"
									title="Keluarkan semua peserta yang tampil"
									aria-label="Keluarkan semua peserta yang tampil"
									disabled={!daftarAnggota.length}
									onclick={keluarkanSemuaTampil}
								>
									-
								</button>
							</div>
						</div>
						<div class="max-h-96 divide-y divide-slate-200/70 overflow-y-auto dark:divide-zinc-800">
							{#each daftarAnggotaTampil as item (item.id)}
								{@const namaPeserta = formatNamaPeserta(item.nama)}
								<div
									class="grid grid-cols-[6rem_1fr_2.75rem] items-center text-xs transition-colors hover:bg-slate-50 dark:hover:bg-zinc-800/50"
								>
									<div class="truncate px-3 py-2 font-medium text-slate-700 dark:text-zinc-300">
										{item.kelasNama || '-'}
									</div>
									<div class="min-w-0 px-3 py-2">
										<div class="truncate font-medium text-slate-800 dark:text-zinc-100">
											{namaPeserta}
										</div>
										{#if item.nis}
											<div class="truncate text-[11px] text-slate-400 dark:text-zinc-500">
												{item.nis}
											</div>
										{/if}
									</div>
									<div class="flex justify-center pr-1">
										<button
											type="button"
											class="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-red-200 bg-red-50 font-bold text-red-700 transition-colors hover:bg-red-600 hover:text-white dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300 dark:hover:bg-red-600 dark:hover:text-white"
											title={`Keluarkan ${namaPeserta}`}
											aria-label={`Keluarkan ${namaPeserta}`}
											onclick={() => keluarkanSatu(item.id)}
										>
											-
										</button>
									</div>
								</div>
							{:else}
								<div
									class="px-3 py-10 text-center text-xs italic text-slate-400 dark:text-zinc-500"
								>
									Belum ada peserta terdaftar.
								</div>
							{/each}
							{#if daftarAnggota.length > limitAnggota}
								<div
									class="flex items-center justify-between bg-slate-50/70 px-3 py-2 text-[11px] text-slate-600 dark:bg-zinc-800/40 dark:text-zinc-400"
								>
									<span
										>Menampilkan {daftarAnggotaTampil.length} dari {daftarAnggota.length} peserta.</span
									>
									<button
										type="button"
										class="font-semibold text-blue-600 hover:underline dark:text-blue-400"
										onclick={() => (limitAnggota += ROW_CHUNK)}
									>
										Muat {Math.min(ROW_CHUNK, daftarAnggota.length - limitAnggota)} lagi
									</button>
								</div>
							{/if}
						</div>
					</div>
				</div>
			{/snippet}
		</FormEnhance>
	</div>
	<div class="modal-backdrop bg-transparent">
		<button type="button" onclick={tutup}>close</button>
	</div>
</dialog>
