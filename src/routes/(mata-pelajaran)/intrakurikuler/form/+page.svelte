<script lang="ts">
	import { goto, invalidate } from '$app/navigation';
	import { untrack } from 'svelte';
	import { page } from '$app/state';
	import FormEnhance from '$lib/components/form-enhance.svelte';
	import Icon from '$lib/components/icon.svelte';
	import type { KelompokKelas } from '$lib/tingkat';
	import { pksMapelNames, pksParentName, jenisMapel } from '$lib/statics';

	const PKS_MAPEL_NAME_SET = new Set<string>(pksMapelNames);
	const STOPWORDS_KODE = new Set(['dan', 'di', 'ke', 'pada', 'atau', 'untuk', 'budi', 'pekerti']);

	type KelasLite = {
		id?: number;
		nama?: string;
		fase?: string | null;
	};

	type FormMapel = {
		id?: number;
		nama?: string;
		namaLokal?: string | null;
		jenis?: MataPelajaran['jenis'];
		kelompokRapor?: string | null;
		kkm?: number | null;
		kode?: string | null;
		urutan?: number | null;
		kelas?: KelasLite | null;
	} & Record<string, unknown>;

	type FormData = {
		mode?: 'add' | 'edit';
		mapel?: FormMapel | null;
		kelasAktif?: KelasLite | null;
		daftarKelas?: Array<{ id: number; nama: string; fase?: string | null }>;
		kelompokList?: KelompokKelas[];
		selectedGroup?: KelompokKelas | null;
		dapodikMapelList?: Array<{ nama: string; kode: string | null }>;
		indukList?: Array<{ nama: string; pembelajaranId: string }>;
	} & Record<string, unknown>;

	let { data }: { data: FormData } = $props();
	const mode: 'add' | 'edit' = $derived(data?.mode === 'edit' ? 'edit' : 'add');
	const mapel = $derived(data?.mapel ?? null);
	const kelasAktif = $derived(data?.kelasAktif ?? mapel?.kelas ?? null);
	const daftarKelas = $derived(data?.daftarKelas ?? []);
	const kelompokList = $derived(data?.kelompokList ?? []);
	const selectedGroup = $derived(data?.selectedGroup ?? null);

	// svelte-ignore state_referenced_locally
	let applyToGroup = $state(Boolean(data?.selectedGroup && data.selectedGroup.kelasIds.length > 1));

	// svelte-ignore state_referenced_locally
	let terpilihKelasIds = $state<number[]>(
		data?.selectedGroup?.kelasIds?.length
			? [...data.selectedGroup.kelasIds]
			: kelasAktif?.id
				? [kelasAktif.id]
				: mode === 'add'
					? (data.daftarKelas ?? []).map((kelas) => kelas.id)
					: []
	);
	let showManualKelas = $state(false);
	let cariKelasModal = $state('');

	const kelasAktifLabel = $derived(
		kelasAktif
			? kelasAktif.fase
				? `${kelasAktif.nama} - ${kelasAktif.fase}`
				: kelasAktif.nama
			: 'Belum ada kelas aktif'
	);
	const isPksGroup = $derived(!!mapel?.nama && PKS_MAPEL_NAME_SET.has(mapel.nama));
	const isPksParent = $derived(!!mapel?.nama && mapel.nama === pksParentName);
	const disableNama = $derived(mode === 'edit' && isPksGroup);
	const disableJenis = false;
	const formAction = $derived(mode === 'edit' ? '?/update' : '?/add');
	const invalidateTargets = $derived(
		mode === 'edit'
			? ['app:mapel', 'app:mapel_tp-rl', 'app:asesmen-sumatif']
			: ['app:mapel', 'app:asesmen-sumatif']
	);
	const formInit = $derived(
		mode === 'edit' && mapel
			? {
					nama: mapel.nama,
					nama_lokal: mapel.namaLokal ?? '',
					kkm: mapel.kkm ?? '',
					jenis: mapel.jenis,
					kelompok_rapor: mapel.kelompokRapor ?? '',
					kode: mapel.kode ?? '',
					urutan: mapel.urutan != null ? String(mapel.urutan) : ''
				}
			: {
					kkm: '75',
					jenis: 'wajib',
					urutan: ''
				}
	);
	let localKkm = $state<string>(
		untrack(() =>
			data?.mode === 'edit' && data?.mapel?.kkm != null ? String(data.mapel.kkm) : '75'
		)
	);
	let localJenis = $state<string>(
		untrack(() => {
			if (data?.mode === 'edit') {
				const j = data?.mapel?.jenis;
				return j && j !== 'belum_dipetakan' ? String(j) : '';
			}
			return 'wajib';
		})
	);
	let localKelompokRapor = $state<string>(untrack(() => String(mapel?.kelompokRapor ?? '')));
	let localUrutan = $state<string>(
		untrack(() =>
			data?.mode === 'edit' && data?.mapel?.urutan != null ? String(data.mapel.urutan) : ''
		)
	);
	const kelompokPresetOptions = ['Umum', 'Kejuruan', 'Mata Pelajaran Pilihan', 'Muatan Lokal'];
	const kkmQuickOptions = ['70', '75', '78', '80'];

	function initialKode(): string {
		if (mode === 'edit' && isPksGroup) return 'PKS';
		return mapel?.kode ?? '';
	}
	let localKode = $state(initialKode());
	let formContainerEl = $state<HTMLDivElement | null>(null);

	function syncFormValidity() {
		queueMicrotask(() => {
			const form = formContainerEl?.closest('form');
			form?.dispatchEvent(new Event('change', { bubbles: true }));
		});
	}

	const jenjangVariant = $derived.by(() => {
		const sekolah = page.data.sekolah as { jenjangVariant?: string | null } | null | undefined;
		return sekolah?.jenjangVariant ?? null;
	});

	function getJenisMapelLabel(jenis: string): string {
		if (jenis === 'wajib' && jenjangVariant?.toUpperCase() === 'SMK') {
			return 'Mata Pelajaran Umum';
		}
		return jenisMapel[jenis as MataPelajaran['jenis']] ?? jenis;
	}

	const displayJenisMapel = $derived.by(() => {
		const result: Record<string, string> = {};
		for (const key of Object.keys(jenisMapel)) {
			if (key === 'belum_dipetakan') {
				continue;
			}
			if (key === 'kejuruan' && jenjangVariant?.toUpperCase() !== 'SMK') {
				continue;
			}
			if (
				key === 'pemberdayaan' &&
				!['PKBM', 'SKB'].includes(jenjangVariant?.toUpperCase() ?? '')
			) {
				continue;
			}
			result[key] = getJenisMapelLabel(key);
		}
		return result;
	});

	function applyNamaRules(v: string) {
		if (PKS_MAPEL_NAME_SET.has(v)) {
			localKode = 'PKS';
		} else if (mode !== 'edit') {
			if (localKode === 'PKS') localKode = '';
		}
	}

	function onNamaInput(e: Event) {
		applyNamaRules(((e.target as HTMLInputElement)?.value ?? '').trim());
	}

	function suggestKodeDariNama(nama: string): string {
		const clean = nama.replace(/\(.*?\)/g, ' ').trim();
		if (!clean) return '';
		if (PKS_MAPEL_NAME_SET.has(clean)) return 'PKS';
		const words = clean
			.split(/\s+/)
			.map((w) => w.replace(/[^a-zA-Z0-9]/g, ''))
			.filter((w) => w.length > 0 && !STOPWORDS_KODE.has(w.toLowerCase()));
		if (words.length === 0) return '';
		if (words.length === 1) {
			return words[0].slice(0, 4).toUpperCase();
		}
		return words
			.map((w) => w[0])
			.join('')
			.slice(0, 5)
			.toUpperCase();
	}

	const adaKelasTujuan = $derived(
		mode === 'edit' ? Boolean(kelasAktif?.id) : terpilihKelasIds.length > 0
	);
	const heading = $derived(mode === 'edit' ? 'Edit Mata Pelajaran' : 'Tambah Mata Pelajaran');
	const namaPlaceholder = 'Contoh: Ilmu Pengetahuan Alam dan Sosial';
	const dapodikMapelOptions = $derived(data.dapodikMapelList ?? []);
	const pakaiSelectDapodik = $derived(dapodikMapelOptions.length > 0);
	const indukList = $derived(data.indukList ?? []);

	// svelte-ignore state_referenced_locally
	let namaQuery = $state(data?.mode === 'add' ? '' : (data?.mapel?.nama ?? ''));
	let daftarNamaTerbuka = $state(false);
	let indeksSorot = $state(-1);

	function normNamaMapel(nama: string): string {
		return nama
			.toLowerCase()
			.replace(/\(.*?\)/g, '')
			.replace(/\bkatholik\b/g, 'katolik')
			.replace(/\s+/g, ' ')
			.trim();
	}
	const indukTerdaftarSet = $derived(new Set(indukList.map((i) => normNamaMapel(i.nama))));
	const namaEfektif = $derived(
		pakaiSelectDapodik || mode === 'add' ? namaQuery.trim() : (mapel?.nama ?? '')
	);
	const saranKode = $derived(suggestKodeDariNama(namaEfektif));

	const tampilkanInduk = $derived(
		indukList.length > 0 && namaEfektif !== '' && !indukTerdaftarSet.has(normNamaMapel(namaEfektif))
	);
	const MAX_OPSI_TAMPIL = 80;
	const tampilNamaLokal = $derived(dapodikMapelOptions.length > 0 || !!mapel?.namaLokal);
	const namaTersaring = $derived.by(() => {
		const q = namaQuery.trim().toLowerCase();
		if (!q) return dapodikMapelOptions;
		return dapodikMapelOptions.filter((o) => o.nama.toLowerCase().includes(q));
	});

	const daftarKelasModalTersaring = $derived.by(() => {
		const q = cariKelasModal.trim().toLowerCase();
		if (!q) return daftarKelas;
		return daftarKelas.filter((k) => k.nama.toLowerCase().includes(q));
	});

	const ringkasanKelasTujuan = $derived.by(() => {
		if (terpilihKelasIds.length === 0) return 'Belum ada kelas dipilih';
		if (daftarKelas.length > 0 && terpilihKelasIds.length === daftarKelas.length) {
			return `Semua kelas aktif (${daftarKelas.length} kelas)`;
		}
		const idSet = new Set(terpilihKelasIds);
		const names = daftarKelas.filter((k) => idSet.has(k.id)).map((k) => k.nama);
		if (names.length <= 4) return names.join(', ');
		return `${names.slice(0, 3).join(', ')} dan ${names.length - 3} kelas lainnya`;
	});

	function pilihNama(nama: string) {
		namaQuery = nama;
		daftarNamaTerbuka = false;
		indeksSorot = -1;
		applyNamaRules(nama);
		syncFormValidity();
	}
	function sorotGeser(delta: number) {
		const total = Math.min(namaTersaring.length, MAX_OPSI_TAMPIL);
		if (total === 0) return;
		indeksSorot = (indeksSorot + delta + total) % total;
		document.getElementById(`nama-opsi-${indeksSorot}`)?.scrollIntoView({ block: 'nearest' });
	}
	function onNamaKeydown(e: KeyboardEvent) {
		if (e.key === 'Escape') {
			daftarNamaTerbuka = false;
			return;
		}
		if (!daftarNamaTerbuka || namaTersaring.length === 0) return;
		if (e.key === 'ArrowDown') {
			e.preventDefault();
			sorotGeser(1);
		} else if (e.key === 'ArrowUp') {
			e.preventDefault();
			sorotGeser(-1);
		} else if (e.key === 'Enter' && indeksSorot >= 0) {
			e.preventDefault();
			pilihNama(namaTersaring[Math.min(indeksSorot, namaTersaring.length - 1)].nama);
		}
	}
</script>

<FormEnhance
	action={formAction}
	class="flex min-h-0 flex-1 flex-col"
	init={formInit}
	onsuccess={async () => {
		await Promise.all(invalidateTargets.map((token) => invalidate(token)));
		if (typeof window !== 'undefined' && window.history?.state?.modal) {
			history.back();
		} else {
			await goto('/intrakurikuler', { replaceState: true });
		}
	}}
>
	{#snippet children({ submitting, invalid })}
		<h2
			class="mb-3 border-b border-slate-200 pb-3 text-lg font-bold tracking-tight text-slate-900 dark:border-zinc-800 dark:text-zinc-100"
		>
			{heading}
		</h2>
		<div bind:this={formContainerEl} class="min-h-0 flex-1 space-y-3.5 overflow-y-auto px-1 pt-1">
			{#if mode === 'edit'}
				<input name="id" value={mapel?.id ?? ''} hidden />
			{/if}
			{#if mode === 'edit' && disableNama}
				<input name="nama" value={mapel?.nama ?? ''} hidden />
			{/if}
			{#if mode === 'edit' && disableJenis}
				<input name="jenis" value={mapel?.jenis ?? ''} hidden />
			{/if}

			<div class="flex flex-col gap-1.5">
				<span class="text-xs font-semibold text-slate-700 dark:text-zinc-300"
					>Nama Mata Pelajaran</span
				>
				{#if pakaiSelectDapodik}
					<div class="relative">
						<input
							type="text"
							class="validator h-9 w-full rounded-xl border border-[#7e8b9b] bg-white px-3 text-xs text-slate-900 placeholder:text-slate-500 focus:border-blue-600 focus:outline-none disabled:cursor-not-allowed disabled:bg-slate-100 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:placeholder:text-zinc-400 dark:focus:border-blue-400 dark:disabled:bg-zinc-800"
							placeholder="Ketik untuk mencari nama mata pelajaran..."
							name="nama"
							required={!disableNama}
							disabled={disableNama}
							autocomplete="off"
							role="combobox"
							aria-expanded={daftarNamaTerbuka}
							aria-controls="daftar-nama-mapel"
							aria-activedescendant={daftarNamaTerbuka && indeksSorot >= 0
								? `nama-opsi-${indeksSorot}`
								: undefined}
							bind:value={namaQuery}
							onfocus={() => {
								daftarNamaTerbuka = true;
								indeksSorot = 0;
							}}
							oninput={() => {
								daftarNamaTerbuka = true;
								indeksSorot = 0;
								applyNamaRules(namaQuery.trim());
							}}
							onblur={() => (daftarNamaTerbuka = false)}
							onkeydown={onNamaKeydown}
						/>
						{#if daftarNamaTerbuka && namaTersaring.length > 0}
							<ul
								id="daftar-nama-mapel"
								role="listbox"
								class="absolute z-50 mt-1 max-h-60 w-full list-none overflow-y-auto rounded-xl border border-slate-200 bg-white p-1 shadow-lg dark:border-zinc-700 dark:bg-zinc-900"
							>
								{#each namaTersaring.slice(0, MAX_OPSI_TAMPIL) as opsi, i (`${opsi.kode ?? ''}|${opsi.nama}`)}
									<li id={`nama-opsi-${i}`} role="option" aria-selected={i === indeksSorot}>
										<button
											type="button"
											class="w-full truncate rounded-lg px-2.5 py-1.5 text-left text-xs text-slate-800 transition-colors hover:bg-blue-50 dark:text-zinc-200 dark:hover:bg-zinc-800 {i ===
											indeksSorot
												? 'bg-blue-50 font-semibold text-blue-900 dark:bg-zinc-800 dark:text-blue-300'
												: ''}"
											onmousedown={(e) => e.preventDefault()}
											onclick={() => pilihNama(opsi.nama)}
										>
											{#if opsi.kode}
												<span class="mr-1.5 font-mono text-[11px] text-slate-500 dark:text-zinc-400"
													>{opsi.kode}</span
												>
											{/if}
											{opsi.nama}
										</button>
									</li>
								{/each}
								{#if namaTersaring.length > MAX_OPSI_TAMPIL}
									<li class="px-2.5 py-1 text-xs text-slate-600 dark:text-zinc-400">
										{namaTersaring.length - MAX_OPSI_TAMPIL} lainnya. Ketik untuk mempersempit.
									</li>
								{/if}
							</ul>
						{/if}
					</div>
				{:else if mode === 'add'}
					<input
						type="text"
						class="validator h-9 w-full rounded-xl border border-[#7e8b9b] bg-white px-3 text-xs text-slate-900 placeholder:text-slate-500 focus:border-blue-600 focus:outline-none disabled:cursor-not-allowed disabled:bg-slate-100 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:placeholder:text-zinc-400 dark:focus:border-blue-400 dark:disabled:bg-zinc-800"
						placeholder={namaPlaceholder}
						name="nama"
						required={!disableNama}
						disabled={disableNama}
						bind:value={namaQuery}
						oninput={onNamaInput}
					/>
				{:else}
					<input
						type="text"
						class="validator h-9 w-full rounded-xl border border-[#7e8b9b] bg-white px-3 text-xs text-slate-900 placeholder:text-slate-500 focus:border-blue-600 focus:outline-none disabled:cursor-not-allowed disabled:bg-slate-100 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:placeholder:text-zinc-400 dark:focus:border-blue-400 dark:disabled:bg-zinc-800"
						placeholder={namaPlaceholder}
						name="nama"
						required={!disableNama}
						disabled={disableNama}
						value={mapel?.nama ?? ''}
						oninput={onNamaInput}
					/>
				{/if}
				<p class="text-xs text-slate-600 dark:text-zinc-400">
					{#if pakaiSelectDapodik}
						Ketik untuk mencari dari daftar Dapodik atau isi nama lengkap tanpa disingkat.
					{:else}
						Tulis nama lengkap mata pelajaran tanpa disingkat.
					{/if}
				</p>
			</div>

			{#if tampilNamaLokal}
				<label class="flex flex-col gap-1.5">
					<span class="text-xs font-semibold text-slate-700 dark:text-zinc-300"
						>Nama Tampilan / Lokal (Opsional)</span
					>
					<input
						type="text"
						class="validator h-9 w-full rounded-xl border border-[#7e8b9b] bg-white px-3 text-xs text-slate-900 placeholder:text-slate-500 focus:border-blue-600 focus:outline-none disabled:cursor-not-allowed disabled:bg-slate-100 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:placeholder:text-zinc-400 dark:focus:border-blue-400 dark:disabled:bg-zinc-800"
						placeholder="Kosongkan bila sama dengan Nama Mata Pelajaran"
						name="nama_lokal"
						maxlength="100"
						disabled={!adaKelasTujuan}
					/>
				</label>
			{/if}

			{#if tampilkanInduk}
				<label class="flex flex-col gap-1.5">
					<span class="text-xs font-semibold text-slate-700 dark:text-zinc-300"
						>Mata Pelajaran Induk (Dapodik)</span
					>
					<div class="relative flex items-center">
						<select
							name="induk_pembelajaran_id"
							required={!isPksGroup}
							class="h-9 w-full appearance-none truncate rounded-xl border border-[#7e8b9b] bg-white pr-8 pl-3 text-xs font-medium text-slate-900 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:border-blue-400"
						>
							<option disabled selected={mode === 'add' || !mapel?.dapodikIndukPembelajaranId}>
								Pilih Pembelajaran Induk (terdaftar di Dapodik)
							</option>
							{#each indukList as induk (induk.pembelajaranId)}
								<option
									value={induk.pembelajaranId}
									selected={mode === 'edit' &&
										mapel?.dapodikIndukPembelajaranId === induk.pembelajaranId}
								>
									{induk.nama}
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
					<span class="text-xs text-slate-600 dark:text-zinc-400">
						"{namaEfektif}" belum terdaftar di Dapodik dan akan ditautkan ke mapel induk terpilih.
					</span>
				</label>
			{/if}

			<div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
				<div class="flex flex-col gap-1.5">
					<label class="flex flex-col gap-1.5">
						<span class="text-xs font-semibold text-slate-700 dark:text-zinc-300">KKM / KKTP</span>
						<input
							type="number"
							class="validator h-9 w-full rounded-xl border border-[#7e8b9b] bg-white px-3 text-xs text-slate-900 placeholder:text-slate-500 focus:border-blue-600 focus:outline-none disabled:cursor-not-allowed disabled:bg-slate-100 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:placeholder:text-zinc-400 dark:focus:border-blue-400 dark:disabled:bg-zinc-800"
							placeholder="Contoh: 75"
							name="kkm"
							required
							bind:value={localKkm}
							disabled={!adaKelasTujuan}
							min="0"
						/>
					</label>
					{#if adaKelasTujuan}
						<div class="flex flex-wrap items-center gap-1">
							<span class="text-[11px] text-slate-600 dark:text-zinc-400">Cepat:</span>
							{#each kkmQuickOptions as presetKkm (presetKkm)}
								<button
									type="button"
									class="cursor-pointer rounded-lg border px-2 py-0.5 text-[11px] font-semibold transition-colors {localKkm ===
									presetKkm
										? 'border-blue-600 bg-blue-50 text-blue-800 dark:border-blue-400 dark:bg-blue-950/50 dark:text-blue-200'
										: 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300'}"
									onclick={() => {
										localKkm = presetKkm;
										syncFormValidity();
									}}
								>
									{presetKkm}
								</button>
							{/each}
						</div>
					{/if}
				</div>

				<div class="flex flex-col gap-1.5">
					<label class="flex flex-col gap-1.5">
						<span class="text-xs font-semibold text-slate-700 dark:text-zinc-300"
							>Singkatan / Kode (Opsional)</span
						>
						<input
							type="text"
							class="validator h-9 w-full rounded-xl border border-[#7e8b9b] bg-white px-3 text-xs text-slate-900 placeholder:text-slate-500 focus:border-blue-600 focus:outline-none disabled:cursor-not-allowed disabled:bg-slate-100 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:placeholder:text-zinc-400 dark:focus:border-blue-400 dark:disabled:bg-zinc-800"
							placeholder="Contoh: MTK, BIN, IPAS"
							name="kode"
							bind:value={localKode}
							disabled={isPksGroup ? true : !adaKelasTujuan}
						/>
					</label>
					{#if !isPksGroup && adaKelasTujuan && saranKode && localKode.trim() !== saranKode}
						<div class="flex items-center gap-1.5">
							<button
								type="button"
								class="cursor-pointer rounded-lg border border-blue-200 bg-blue-50 px-2 py-0.5 text-[11px] font-semibold text-blue-800 hover:bg-blue-100 dark:border-blue-800 dark:bg-blue-950/40 dark:text-blue-200"
								onclick={() => {
									localKode = saranKode;
									syncFormValidity();
								}}
							>
								Pakai saran: {saranKode}
							</button>
						</div>
					{:else}
						<span class="text-[11px] text-slate-600 dark:text-zinc-400"
							>Dipakai pada kolom jadwal &amp; daftar ringkas.</span
						>
					{/if}
				</div>
			</div>

			<div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
				<label class="flex flex-col gap-1.5">
					<span class="text-xs font-semibold text-slate-700 dark:text-zinc-300"
						>Jenis Mata Pelajaran</span
					>
					<div class="relative flex items-center">
						<select
							class="h-9 w-full appearance-none truncate rounded-xl border border-[#7e8b9b] bg-white pr-8 pl-3 text-xs font-medium text-slate-900 focus:border-blue-600 focus:outline-none disabled:cursor-not-allowed disabled:bg-slate-100 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:border-blue-400 dark:disabled:bg-zinc-800"
							name="jenis"
							required={!disableJenis}
							disabled={disableJenis}
							bind:value={localJenis}
						>
							{#if !localJenis}
								<option value="" disabled>Pilih Jenis Mata Pelajaran</option>
							{/if}
							{#each Object.entries(displayJenisMapel) as [value, label] (value)}
								<option {value}>{label}</option>
							{/each}
						</select>
						<span
							aria-hidden="true"
							class="pointer-events-none absolute right-2.5 flex items-center text-slate-500 dark:text-zinc-400"
						>
							<Icon name="down" class="h-3.5 w-3.5" />
						</span>
					</div>
				</label>

				<label class="flex flex-col gap-1.5">
					<span class="text-xs font-semibold text-slate-700 dark:text-zinc-300"
						>Nomor Urut (Opsional)</span
					>
					<input
						type="number"
						name="urutan"
						min="1"
						step="1"
						bind:value={localUrutan}
						disabled={!adaKelasTujuan}
						placeholder="Otomatis di urutan terakhir"
						class="h-9 w-full rounded-xl border border-[#7e8b9b] bg-white px-3 text-xs text-slate-900 placeholder:text-slate-500 focus:border-blue-600 focus:outline-none disabled:cursor-not-allowed disabled:bg-slate-100 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:placeholder:text-zinc-400 dark:focus:border-blue-400 dark:disabled:bg-zinc-800"
					/>
					<span class="text-[11px] text-slate-600 dark:text-zinc-400">
						Mengisi nomor urut akan menggeser posisi mapel lain tanpa menghapusnya.
					</span>
				</label>
			</div>

			<div class="flex flex-col gap-1.5">
				<label class="flex flex-col gap-1.5">
					<span class="text-xs font-semibold text-slate-700 dark:text-zinc-300"
						>Kelompok di Rapor (Opsional)</span
					>
					<input
						type="text"
						class="h-9 w-full rounded-xl border border-[#7e8b9b] bg-white px-3 text-xs text-slate-900 placeholder:text-slate-500 focus:border-blue-600 focus:outline-none disabled:cursor-not-allowed disabled:bg-slate-100 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:placeholder:text-zinc-400 dark:focus:border-blue-400 dark:disabled:bg-zinc-800"
						name="kelompok_rapor"
						placeholder="Kosongkan untuk mengikuti Jenis Mapel (Umum / Kejuruan / Mulok)"
						bind:value={localKelompokRapor}
						disabled={!adaKelasTujuan}
					/>
				</label>
				<div class="flex flex-wrap items-center gap-1.5">
					<span class="text-[11px] text-slate-600 dark:text-zinc-400">Pilih cepat:</span>
					{#each kelompokPresetOptions as preset (preset)}
						<button
							type="button"
							class="cursor-pointer rounded-lg border px-2 py-0.5 text-[11px] font-medium transition-colors {localKelompokRapor
								.trim()
								.toLowerCase() === preset.toLowerCase()
								? 'border-blue-600 bg-blue-50 text-blue-800 dark:border-blue-400 dark:bg-blue-950/50 dark:text-blue-200'
								: 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800'}"
							onclick={() => {
								localKelompokRapor = preset;
								syncFormValidity();
							}}
						>
							{preset}
						</button>
					{/each}
					{#if localKelompokRapor.trim()}
						<button
							type="button"
							class="cursor-pointer rounded-lg px-2 py-0.5 text-[11px] font-medium text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-zinc-400 dark:hover:bg-zinc-800"
							onclick={() => {
								localKelompokRapor = '';
								syncFormValidity();
							}}
						>
							Reset (Ikuti Jenis)
						</button>
					{/if}
				</div>
			</div>

			{#if mode === 'add'}
				<div
					class="space-y-2.5 rounded-xl border border-slate-200 bg-slate-50/70 p-3 dark:border-zinc-800 dark:bg-zinc-900/60"
				>
					{#each terpilihKelasIds as kid (kid)}
						<input type="hidden" name="kelasIds" value={kid} />
					{/each}

					<div class="flex flex-wrap items-center justify-between gap-2">
						<span class="text-xs font-semibold text-slate-800 dark:text-zinc-200">
							Terapkan ke Kelas
						</span>
						<span
							class="rounded-md px-2 py-0.5 text-[11px] font-semibold {terpilihKelasIds.length === 0
								? 'bg-red-100 text-red-900 dark:bg-red-950/70 dark:text-red-300'
								: 'bg-blue-50 text-blue-900 dark:bg-blue-950/60 dark:text-blue-200'}"
						>
							{terpilihKelasIds.length} dari {daftarKelas.length} kelas
						</span>
					</div>

					<div class="flex flex-wrap items-center gap-1.5">
						{#if kelasAktif?.id}
							{@const onlyThis =
								terpilihKelasIds.length === 1 && terpilihKelasIds[0] === kelasAktif.id}
							<button
								type="button"
								class="inline-flex h-8 cursor-pointer items-center rounded-lg border px-2.5 text-xs font-semibold transition-colors {onlyThis
									? 'border-blue-600 bg-blue-600 text-white'
									: 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800'}"
								onclick={() => {
									if (kelasAktif?.id) terpilihKelasIds = [kelasAktif.id];
									syncFormValidity();
								}}
							>
								Kelas {kelasAktif.nama} saja
							</button>
						{/if}

						{#if selectedGroup && selectedGroup.kelasIds.length > 1}
							{@const exactGroup =
								terpilihKelasIds.length === selectedGroup.kelasIds.length &&
								selectedGroup.kelasIds.every((id) => terpilihKelasIds.includes(id))}
							<button
								type="button"
								class="inline-flex h-8 cursor-pointer items-center rounded-lg border px-2.5 text-xs font-semibold transition-colors {exactGroup
									? 'border-blue-600 bg-blue-600 text-white'
									: 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800'}"
								onclick={() => {
									terpilihKelasIds = [...selectedGroup.kelasIds];
									syncFormValidity();
								}}
							>
								Kelompok {selectedGroup.label} ({selectedGroup.kelasIds.length})
							</button>
						{/if}

						{#if daftarKelas.length > 1}
							{@const allSelected = terpilihKelasIds.length === daftarKelas.length}
							<button
								type="button"
								class="inline-flex h-8 cursor-pointer items-center rounded-lg border px-2.5 text-xs font-semibold transition-colors {allSelected
									? 'border-blue-600 bg-blue-600 text-white'
									: 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800'}"
								onclick={() => {
									terpilihKelasIds = daftarKelas.map((k) => k.id);
									syncFormValidity();
								}}
							>
								Semua Kelas ({daftarKelas.length})
							</button>

							<button
								type="button"
								class="inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800"
								onclick={() => (showManualKelas = !showManualKelas)}
							>
								<span>{showManualKelas ? 'Tutup Pilih Manual' : 'Pilih Kelas Manual'}</span>
								<Icon
									name="down"
									class="h-3.5 w-3.5 transition-transform {showManualKelas ? 'rotate-180' : ''}"
								/>
							</button>
						{/if}
					</div>

					<p class="text-[11px] text-slate-600 dark:text-zinc-400">
						{ringkasanKelasTujuan}
					</p>

					{#if showManualKelas}
						<div class="space-y-2 border-t border-slate-200 pt-2 dark:border-zinc-800">
							<div class="flex flex-wrap items-center justify-between gap-2">
								<input
									type="search"
									bind:value={cariKelasModal}
									placeholder="Cari nama kelas..."
									class="h-8 w-full max-w-xs rounded-lg border border-slate-300 bg-white px-2.5 text-xs text-slate-900 placeholder:text-slate-500 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:placeholder:text-zinc-400"
								/>
								<button
									type="button"
									class="cursor-pointer text-xs font-semibold text-red-700 hover:underline dark:text-red-400"
									onclick={() => {
										terpilihKelasIds = [];
										syncFormValidity();
									}}
								>
									Kosongkan
								</button>
							</div>

							{#if kelompokList.length > 0}
								<div class="flex flex-wrap items-center gap-1.5">
									<span class="text-[11px] font-medium text-slate-600 dark:text-zinc-400">
										Kelompok:
									</span>
									{#each kelompokList as grp (grp.key)}
										{@const isGrpActive =
											grp.kelasIds.length > 0 &&
											grp.kelasIds.every((id) => terpilihKelasIds.includes(id))}
										<button
											type="button"
											title={grp.jurusanNama ?? undefined}
											class="cursor-pointer rounded-lg border px-2 py-0.5 text-[11px] font-semibold transition-colors {isGrpActive
												? 'border-blue-600 bg-blue-50 text-blue-800 dark:border-blue-400 dark:bg-blue-950/60 dark:text-blue-200'
												: 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800'}"
											onclick={() => {
												terpilihKelasIds = [...grp.kelasIds];
												syncFormValidity();
											}}
										>
											{grp.tingkatLabel}
											{grp.jurusan ?? 'Umum'} ({grp.kelasIds.length})
										</button>
									{/each}
								</div>
							{/if}

							<div
								class="grid max-h-40 grid-cols-2 gap-1.5 overflow-y-auto rounded-lg border border-slate-200 bg-white p-2 sm:grid-cols-3 dark:border-zinc-800 dark:bg-zinc-900"
							>
								{#each daftarKelasModalTersaring as k (k.id)}
									<label
										class="flex cursor-pointer items-center gap-1.5 rounded-md p-1 text-xs text-slate-700 hover:bg-slate-50 dark:text-zinc-300 dark:hover:bg-zinc-800"
									>
										<input
											type="checkbox"
											class="checkbox checkbox-xs"
											checked={terpilihKelasIds.includes(k.id)}
											onchange={(e) => {
												const checked = (e.currentTarget as HTMLInputElement).checked;
												if (checked) {
													terpilihKelasIds = [...new Set([...terpilihKelasIds, k.id])];
												} else {
													terpilihKelasIds = terpilihKelasIds.filter((id) => id !== k.id);
												}
												syncFormValidity();
											}}
										/>
										<span class="truncate">{k.nama}</span>
									</label>
								{/each}
							</div>
						</div>
					{/if}
				</div>
			{:else if selectedGroup && selectedGroup.kelasIds.length > 1}
				<div
					class="rounded-xl border border-slate-200 bg-slate-50/75 p-3 text-xs dark:border-zinc-800 dark:bg-zinc-900/60"
				>
					<p class="font-medium text-slate-700 dark:text-zinc-300">
						Kelompok: <strong class="text-slate-900 dark:text-zinc-100"
							>{selectedGroup.label}</strong
						>
						<span class="text-slate-600 dark:text-zinc-400">
							({selectedGroup.kelasNames.join(', ')})
						</span>
					</p>
					<label
						class="mt-2 flex cursor-pointer items-center gap-2 text-xs text-slate-700 dark:text-zinc-300"
					>
						<input type="hidden" name="groupKey" value={selectedGroup.key} />
						<input
							type="checkbox"
							name="applyToGroup"
							value="1"
							class="checkbox checkbox-xs"
							bind:checked={applyToGroup}
						/>
						<span>Terapkan perubahan ke seluruh kelas paralel pada kelompok ini</span>
					</label>
				</div>
			{:else}
				<p class="text-xs text-slate-600 dark:text-zinc-400">Kelas aktif: {kelasAktifLabel}</p>
			{/if}

			{#if mode === 'edit' && isPksParent}
				<p class="text-xs text-slate-600 dark:text-zinc-400">
					Perubahan KKM dan jenis akan diterapkan ke semua varian mata pelajaran Pendalaman Kitab
					Suci.
				</p>
			{/if}
		</div>
		<div class="modal-action mt-4 border-t border-slate-200 pt-3 dark:border-zinc-800">
			<button
				type="button"
				class="mr-auto inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl border border-[#7e8b9b] bg-white px-3.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800"
				onclick={() => history.back()}
			>
				<Icon name="close-sm" class="h-3.5 w-3.5" />
				Batal
			</button>
			<button
				type="submit"
				class="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl bg-blue-600 px-4 text-xs font-semibold text-white shadow-sm hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
				disabled={submitting || (invalid && !isPksParent) || !adaKelasTujuan}
			>
				{#if submitting}
					<span class="loading loading-spinner loading-sm"></span>
				{:else}
					<Icon name="save" class="h-3.5 w-3.5" />
				{/if}
				Simpan
			</button>
		</div>
	{/snippet}
</FormEnhance>
