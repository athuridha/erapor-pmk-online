<script lang="ts">
	import { formatNamaPeserta } from '$lib/nama-peserta';
	import { invalidate } from '$app/navigation';
	import FormEnhance from '$lib/components/form-enhance.svelte';
	import Icon from '$lib/components/icon.svelte';
	import { modalRoute } from '$lib/utils';

	type KelasItem = {
		id: number;
		nama: string;
		fase?: string | null;
	};

	type KandidatMurid = {
		id: number;
		nama: string;
		nis: string | null;
		nisn: string | null;
		status: string;
		kelasId: number;
		belumAdaKelas?: boolean;
		kelasNama: string;
	};

	type SumberKandidat = 'semua' | 'belum_ada_kelas' | 'kelas_lain' | 'non_aktif';

	interface Props {
		isOpen?: boolean;
		canAddNew?: boolean;
		kelasPilihan?: KelasItem[];
		defaultKelasId?: number | null;
		onSuccess?: () => void;
	}

	let {
		isOpen = $bindable(false),
		canAddNew = false,
		kelasPilihan = [],
		defaultKelasId = null,
		onSuccess
	}: Props = $props();

	let targetKelasId = $state<number>(0);
	let query = $state('');
	let sumber = $state<SumberKandidat>('semua');
	let kandidat = $state<KandidatMurid[]>([]);
	let loading = $state(false);
	let loadError = $state('');
	let selectedIds = $state<number[]>([]);
	let submitting = $state(false);
	let timer: ReturnType<typeof setTimeout> | undefined;

	let prevOpen = false;
	$effect(() => {
		if (isOpen && !prevOpen) {
			const preferred =
				defaultKelasId && kelasPilihan.some((k) => k.id === defaultKelasId)
					? defaultKelasId
					: (kelasPilihan[0]?.id ?? 0);
			targetKelasId = preferred;
			query = '';
			sumber = 'semua';
			selectedIds = [];
			if (preferred > 0) {
				void muatKandidat(preferred, '', 'semua');
			}
		}
		prevOpen = isOpen;
	});

	async function muatKandidat(kelasId: number, q: string, sumberVal: SumberKandidat) {
		if (!kelasId) {
			kandidat = [];
			return;
		}
		loading = true;
		loadError = '';
		try {
			const params = new URLSearchParams({
				target_kelas_id: String(kelasId),
				sumber: sumberVal
			});
			if (q.trim()) params.set('q', q.trim());
			const res = await fetch(`/api/murid/kandidat-masuk?${params}`);
			if (!res.ok) {
				loadError = 'Gagal memuat daftar kandidat siswa.';
				kandidat = [];
				return;
			}
			const body = (await res.json()) as { items?: KandidatMurid[] };
			kandidat = body.items ?? [];
		} catch {
			loadError = 'Terjadi gangguan jaringan saat memuat daftar siswa.';
			kandidat = [];
		} finally {
			loading = false;
		}
	}

	function onQueryInput(val: string) {
		query = val;
		if (timer) clearTimeout(timer);
		timer = setTimeout(() => {
			void muatKandidat(targetKelasId, val, sumber);
		}, 250);
	}

	function onSumberChange(next: SumberKandidat) {
		sumber = next;
		void muatKandidat(targetKelasId, query, next);
	}

	function onTargetKelasChange(nextId: number) {
		targetKelasId = nextId;
		selectedIds = [];
		void muatKandidat(nextId, query, sumber);
	}

	function toggleId(id: number) {
		if (selectedIds.includes(id)) {
			selectedIds = selectedIds.filter((x) => x !== id);
		} else {
			selectedIds = [...selectedIds, id];
		}
	}

	const allVisibleSelected = $derived(
		kandidat.length > 0 && kandidat.every((item) => selectedIds.includes(item.id))
	);

	function toggleSelectAllVisible() {
		if (allVisibleSelected) {
			const visibleSet = new Set(kandidat.map((k) => k.id));
			selectedIds = selectedIds.filter((id) => !visibleSet.has(id));
		} else {
			const merged = new Set([...selectedIds, ...kandidat.map((k) => k.id)]);
			selectedIds = [...merged];
		}
	}

	function tutup() {
		if (submitting) return;
		isOpen = false;
	}
</script>

{#if isOpen}
	<dialog class="modal modal-open bg-slate-950/45 backdrop-blur-[2px]">
		<div
			class="modal-box max-w-xl rounded-2xl border border-slate-200/80 bg-white p-5 text-slate-900 shadow-2xl dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-100"
		>
			<div
				class="flex items-start justify-between gap-3 border-b border-slate-200/70 pb-3 dark:border-zinc-800"
			>
				<div>
					<h3
						class="flex items-center gap-2 text-base font-semibold tracking-tight text-slate-900 dark:text-zinc-100"
					>
						<Icon name="plus" class="h-4 w-4 text-blue-600 dark:text-blue-400" />
						Masukkan Siswa ke Kelas
					</h3>
					<p class="mt-0.5 text-xs text-slate-500 dark:text-zinc-400">
						Pilih siswa terdaftar dari kelas lain atau siswa yang belum aktif di kelas mana pun.
					</p>
				</div>
				<button
					type="button"
					class="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700 disabled:opacity-50 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
					onclick={tutup}
					disabled={submitting}
					aria-label="Tutup"
				>
					<Icon name="close" class="h-4 w-4" />
				</button>
			</div>

			<div class="mt-4 space-y-3.5">
				{#if canAddNew}
					<!-- Pintasan Siswa Baru khusus Operator/Admin -->
					<div
						class="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-blue-200/80 bg-blue-50/75 px-3.5 py-2.5 text-xs dark:border-blue-900/60 dark:bg-blue-950/35"
					>
						<span class="text-slate-700 dark:text-zinc-200">
							Siswa baru belum ada di data sekolah?
						</span>
						<a
							href={`/master-data/murid/form${targetKelasId ? `?kelas_id=${targetKelasId}` : ''}`}
							use:modalRoute={'add-murid'}
							onclick={() => (isOpen = false)}
							class="inline-flex h-8 items-center gap-1.5 rounded-lg bg-blue-600 px-3 text-xs font-semibold text-white shadow-2xs transition-colors hover:bg-blue-700"
						>
							<Icon name="plus" class="h-3.5 w-3.5" />
							Tambah Murid Baru
						</a>
					</div>
				{/if}

				<FormEnhance
					id="form-masukkan-murid"
					action="?/masukkanMurid"
					showToast={true}
					submitStateChange={(v) => (submitting = v)}
					onsuccess={async () => {
						await invalidate('app:murid');
						selectedIds = [];
						isOpen = false;
						onSuccess?.();
					}}
				>
					<input type="hidden" name="kelasId" value={targetKelasId} />
					{#each selectedIds as id (id)}
						<input type="hidden" name="muridIds" value={id} />
					{/each}

					<div class="space-y-3">
						<!-- Pilih Kelas Tujuan -->
						<div>
							<label
								for="masukkan-target-kelas"
								class="mb-1 block text-xs font-semibold text-slate-700 dark:text-zinc-300"
							>
								Masukkan ke Kelas Tujuan
							</label>
							<div class="relative flex items-center">
								<select
									id="masukkan-target-kelas"
									class="h-9 w-full appearance-none rounded-xl border border-slate-300 bg-white pr-8 pl-3 text-xs font-semibold text-slate-900 focus:border-blue-600 focus:outline-none disabled:bg-slate-100 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
									value={String(targetKelasId || '')}
									disabled={kelasPilihan.length <= 1}
									onchange={(e) =>
										onTargetKelasChange(Number((e.currentTarget as HTMLSelectElement).value))}
								>
									{#each kelasPilihan as k (k.id)}
										<option value={String(k.id)}>
											{k.nama}{k.fase ? ` (${k.fase})` : ''}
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

						<!-- Filter Sumber & Pencarian -->
						<div class="flex flex-wrap items-center gap-1.5">
							{#each [{ key: 'semua', label: 'Semua Kandidat' }, { key: 'belum_ada_kelas', label: 'Belum Ada Kelas' }, { key: 'kelas_lain', label: 'Dari Kelas Lain' }, { key: 'non_aktif', label: 'Non-Aktif / Keluar' }] as tab (tab.key)}
								<button
									type="button"
									class="h-8 cursor-pointer rounded-lg border px-2.5 text-xs font-semibold transition-colors {sumber ===
									tab.key
										? 'border-blue-600 bg-blue-600 text-white'
										: 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800'}"
									onclick={() => onSumberChange(tab.key as SumberKandidat)}
								>
									{tab.label}
								</button>
							{/each}
						</div>

						<div class="relative flex items-center">
							<span
								aria-hidden="true"
								class="pointer-events-none absolute left-3 flex items-center text-slate-400"
							>
								<Icon name="search" class="h-4 w-4" />
							</span>
							<input
								type="search"
								class="h-9 w-full rounded-xl border border-slate-300 bg-white pr-3 pl-9 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
								placeholder="Cari nama, NIS, atau NISN siswa..."
								value={query}
								oninput={(e) => onQueryInput((e.currentTarget as HTMLInputElement).value)}
							/>
						</div>

						<!-- Daftar Kandidat -->
						<div>
							<div class="mb-1.5 flex items-center justify-between text-xs">
								<span class="font-medium text-slate-600 dark:text-zinc-400">
									Dipilih: <strong class="text-slate-900 dark:text-zinc-100"
										>{selectedIds.length}</strong
									> siswa
								</span>
								{#if kandidat.length > 0}
									<button
										type="button"
										class="font-semibold text-blue-600 hover:underline dark:text-blue-400"
										onclick={toggleSelectAllVisible}
									>
										{allVisibleSelected ? 'Hapus Pilihan' : 'Pilih Semua Tampil'}
									</button>
								{/if}
							</div>

							<div
								class="max-h-56 space-y-1 overflow-y-auto rounded-xl border border-slate-200/80 bg-slate-50/50 p-2 dark:border-zinc-800 dark:bg-zinc-900/50"
							>
								{#if loading}
									<div class="flex items-center justify-center gap-2 py-8 text-xs text-slate-500">
										<span class="loading loading-spinner loading-xs"></span>
										<span>Memuat daftar siswa...</span>
									</div>
								{:else if loadError}
									<div class="py-6 text-center text-xs text-red-600 dark:text-red-400">
										{loadError}
									</div>
								{:else if kandidat.length === 0}
									<div class="py-6 text-center text-xs text-slate-500 dark:text-zinc-400">
										{#if canAddNew}
											Tidak ada kandidat siswa yang cocok. Gunakan tombol
											<strong>Tambah Murid Baru</strong> di atas untuk mendaftarkan siswa baru.
										{:else}
											Belum ada siswa dari kelas lain atau siswa tanpa kelas yang cocok. Minta
											operator sekolah menambahkan data siswa terlebih dahulu.
										{/if}
									</div>
								{:else}
									{#each kandidat as item (item.id)}
										{@const checked = selectedIds.includes(item.id)}
										<label
											class="flex cursor-pointer items-center justify-between gap-2 rounded-lg border p-2 text-xs transition-colors {checked
												? 'border-blue-300 bg-blue-50/80 dark:border-blue-800 dark:bg-blue-950/40'
												: 'border-transparent hover:bg-white dark:hover:bg-zinc-800/70'}"
										>
											<div class="flex min-w-0 items-center gap-2.5">
												<input
													type="checkbox"
													{checked}
													onchange={() => toggleId(item.id)}
													class="checkbox checkbox-sm rounded border-slate-300 checked:border-blue-600 checked:bg-blue-600 checked:text-white dark:border-zinc-600"
												/>
												<div class="min-w-0">
													<div class="truncate font-semibold text-slate-900 dark:text-zinc-100">
														{formatNamaPeserta(item.nama)}
													</div>
													<div class="text-[11px] text-slate-500 dark:text-zinc-400">
														NIS: {item.nis || '-'} · NISN: {item.nisn || '-'}
													</div>
												</div>
											</div>
											<div class="flex shrink-0 items-center gap-1.5">
												{#if item.status !== 'aktif'}
													<span
														class="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800 uppercase dark:bg-amber-950/70 dark:text-amber-300"
													>
														{item.status}
													</span>
												{/if}
												{#if item.belumAdaKelas}
													<span
														class="rounded border border-blue-200 bg-blue-50 px-2 py-0.5 text-[11px] font-semibold text-blue-700 dark:border-blue-900/60 dark:bg-blue-950/50 dark:text-blue-300"
													>
														Belum Ada Kelas
													</span>
												{:else}
													<span
														class="rounded border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-700 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-300"
													>
														{item.kelasNama}
													</span>
												{/if}
											</div>
										</label>
									{/each}
								{/if}
							</div>
						</div>
					</div>
				</FormEnhance>
			</div>

			<div
				class="mt-5 flex items-center justify-between gap-2 border-t border-slate-200/70 pt-3 dark:border-zinc-800"
			>
				<button
					type="button"
					class="inline-flex h-9 items-center justify-center rounded-xl border border-[#7e8b9b] bg-white px-4 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-50 dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800"
					onclick={tutup}
					disabled={submitting}
				>
					Batal
				</button>
				<button
					type="submit"
					form="form-masukkan-murid"
					class="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl bg-blue-600 px-4 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
					disabled={submitting || selectedIds.length === 0 || !targetKelasId}
				>
					{#if submitting}
						<span class="loading loading-spinner loading-xs"></span>
					{:else}
						<Icon name="check" class="h-3.5 w-3.5" />
					{/if}
					Masukkan {selectedIds.length || ''} Siswa
				</button>
			</div>
		</div>
		<button type="button" class="modal-backdrop bg-transparent" onclick={tutup} aria-label="Tutup"
		></button>
	</dialog>
{/if}
