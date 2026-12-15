<script lang="ts">
	import { formatNiy } from '$lib/niy';
	import { goto, invalidate } from '$app/navigation';
	import FormEnhance from '$lib/components/form-enhance.svelte';
	import Icon from '$lib/components/icon.svelte';
	import { composeNamaKelas, defaultFaseUntukTingkat } from '$lib/tingkat';

	interface JurusanOption {
		id: number;
		kode: string;
		nama: string;
	}

	let { data } = $props();
	const disableAcademic = $derived.by(
		() => !data.academicLock?.tahunAjaranId || !data.academicLock?.semesterId
	);
	const tahunAjaranLabel = $derived.by(() => data.academicLock?.tahunAjaranLabel ?? 'Belum diatur');
	const semesterLabel = $derived.by(() => data.academicLock?.semesterLabel ?? 'Belum diatur');

	// svelte-ignore state_referenced_locally
	let jurusanList = $state<JurusanOption[]>(data.daftarJurusan ?? []);
	// svelte-ignore state_referenced_locally
	let tingkat = $state<string>(data.structuredInit?.tingkat ?? 'X');
	// svelte-ignore state_referenced_locally
	let jurusanTerpilihId = $state<number | string>(data.structuredInit?.jurusanId ?? '');
	// svelte-ignore state_referenced_locally
	let namaTambahan = $state<string>(data.structuredInit?.namaTambahan ?? '');
	// svelte-ignore state_referenced_locally
	let fase = $state<string>(data.structuredInit?.fase ?? '');
	// svelte-ignore state_referenced_locally
	let modeManual = $state<boolean>(Boolean(data.structuredInit?.modeManual));
	// svelte-ignore state_referenced_locally
	let rombelManual = $state<string>(data.structuredInit?.rombelManual ?? '');
	// svelte-ignore state_referenced_locally
	let walasTerpilihId = $state<number | string>(data.kelas?.waliKelasId ?? '');

	let modalJurusanTerbuka = $state(false);
	let jurusanBaruKode = $state('');
	let jurusanBaruNama = $state('');

	const waliOptions = $derived(data.waliKelasOptions ?? []);
	const tingkatKelasOptions = $derived(data.tingkatKelasOptions ?? ['X', 'XI', 'XII']);
	const jurusanTerpilih = $derived(
		jurusanList.find((item) => item.id === Number(jurusanTerpilihId)) ?? null
	);
	const rombelPreview = $derived(
		modeManual
			? rombelManual.trim()
			: composeNamaKelas({
					tingkat,
					kodeJurusan: jurusanTerpilih?.kode ?? '',
					namaTambahan
				})
	);

	function handleTingkatChange() {
		const otomatis = defaultFaseUntukTingkat(tingkat);
		if (otomatis && (data.tingkatOptions ?? []).some((opt) => opt.fase === otomatis)) {
			fase = otomatis;
		}
	}

	function tutupModalJurusan() {
		modalJurusanTerbuka = false;
		jurusanBaruKode = '';
		jurusanBaruNama = '';
	}

	function beralihModeManual() {
		if (!modeManual) {
			rombelManual = rombelPreview;
			modeManual = true;
		} else {
			modeManual = false;
		}
	}
</script>

<FormEnhance
	action="?/save"
	onsuccess={async () => {
		await goto('/master-data/kelas');
		await invalidate('app:kelas');
	}}
>
	{#snippet children({ submitting })}
		<div
			class="mx-auto rounded-2xl border border-slate-200/75 bg-white p-4 shadow-[0_2px_10px_-4px_rgba(15,23,42,0.06)] sm:p-5 dark:border-zinc-800 dark:bg-zinc-900"
		>
			<input type="hidden" name="modeManual" value={modeManual ? '1' : '0'} />
			{#if !modeManual}
				<input type="hidden" name="rombel" value={rombelPreview} />
			{/if}

			<div class="mb-4 border-b border-slate-200 pb-3 dark:border-zinc-800">
				<h1 class="text-xl font-bold tracking-tight text-slate-900 dark:text-zinc-100">
					Formulir Isian Data Kelas
				</h1>
			</div>

			{#if disableAcademic}
				<div
					class="mb-4 flex items-center gap-2.5 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-3 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200"
				>
					<Icon name="warning" class="h-4 w-4 shrink-0" />
					<span>
						Atur tahun ajaran dan semester aktif melalui menu Rapor sebelum membuat atau mengubah
						data kelas.
					</span>
				</div>
			{:else}
				<div
					class="mb-4 flex items-start gap-2.5 rounded-xl border border-blue-200/80 bg-blue-50/75 px-3.5 py-3 text-xs text-blue-900 dark:border-blue-900/50 dark:bg-blue-950/35 dark:text-blue-200"
				>
					<Icon name="info" class="mt-0.5 h-4 w-4 shrink-0" />
					<div class="space-y-0.5 leading-relaxed">
						<p>
							<span class="font-semibold">Tahun ajaran aktif:</span>
							{tahunAjaranLabel}
						</p>
						<p>
							<span class="font-semibold">Semester aktif:</span>
							{semesterLabel}
						</p>
						<p>
							Pilih tingkat kelas, jurusan, lalu isi nama tambahan bila paralel (contoh: X + RPL + 1
							menjadi X RPL 1).
						</p>
					</div>
				</div>
			{/if}

			<div class="space-y-4">
				{#if !modeManual}
					<div class="grid grid-cols-1 gap-4 md:grid-cols-3">
						<!-- Tingkat Kelas -->
						<label class="flex flex-col gap-1.5">
							<span class="text-xs font-semibold text-slate-700 dark:text-zinc-300">
								Tingkat Kelas
							</span>
							<div class="relative flex items-center">
								<select
									required
									name="tingkat"
									class="h-9 w-full appearance-none truncate rounded-xl border border-[#7e8b9b] bg-white pr-8 pl-3 text-xs font-medium text-slate-900 transition-colors focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:border-blue-400"
									bind:value={tingkat}
									onchange={handleTingkatChange}
								>
									{#each tingkatKelasOptions as t (t)}
										<option value={t}>Kelas {t}</option>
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

						<!-- Jurusan -->
						<div class="flex flex-col gap-1.5">
							<div class="flex items-center justify-between gap-2">
								<label
									for="kelas-jurusan-select"
									class="text-xs font-semibold text-slate-700 dark:text-zinc-300"
								>
									Jurusan
								</label>
								<button
									type="button"
									class="inline-flex items-center gap-1 rounded-lg px-1.5 py-0.5 text-[11px] font-semibold text-blue-600 transition-colors hover:bg-blue-50 hover:text-blue-700 dark:text-blue-400 dark:hover:bg-blue-950/50"
									onclick={() => (modalJurusanTerbuka = true)}
								>
									<Icon name="plus" class="h-3 w-3" />
									<span>Tambah Jurusan</span>
								</button>
							</div>
							<div class="relative flex items-center">
								<select
									id="kelas-jurusan-select"
									name="jurusanId"
									class="h-9 w-full appearance-none truncate rounded-xl border border-[#7e8b9b] bg-white pr-8 pl-3 text-xs font-medium text-slate-900 transition-colors focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:border-blue-400"
									bind:value={jurusanTerpilihId}
								>
									<option value="">Tanpa Jurusan / Umum</option>
									{#each jurusanList as jur (jur.id)}
										<option value={jur.id}>{jur.kode} - {jur.nama}</option>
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

						<!-- Nama Tambahan -->
						<label class="flex flex-col gap-1.5">
							<span class="text-xs font-semibold text-slate-700 dark:text-zinc-300">
								Nama Tambahan (Opsional)
							</span>
							<input
								type="text"
								name="namaTambahan"
								maxlength={30}
								class="h-9 w-full rounded-xl border border-[#7e8b9b] bg-white px-3 text-xs text-slate-900 transition-colors placeholder:text-slate-500 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:placeholder:text-zinc-400 dark:focus:border-blue-400"
								placeholder="Contoh: 1, 2, A (kosongkan bila tunggal)"
								bind:value={namaTambahan}
							/>
						</label>
					</div>

					<!-- Preview Nama Rombel -->
					<div
						class="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50/80 px-3.5 py-2.5 dark:border-zinc-800 dark:bg-zinc-800/50"
					>
						<div class="flex flex-wrap items-center gap-2 text-xs">
							<span class="font-medium text-slate-600 dark:text-zinc-400">
								Preview Nama Kelas:
							</span>
							<span
								class="inline-flex items-center rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-0.5 text-xs font-bold text-blue-700 dark:border-blue-900/60 dark:bg-blue-950/60 dark:text-blue-300"
							>
								{rombelPreview || 'Pilih tingkat kelas'}
							</span>
							{#if jurusanTerpilih}
								<span class="text-xs text-slate-600 dark:text-zinc-300">
									({jurusanTerpilih.nama})
								</span>
							{/if}
						</div>
						<button
							type="button"
							class="text-xs font-semibold text-slate-600 underline-offset-2 hover:text-slate-900 hover:underline dark:text-zinc-400 dark:hover:text-zinc-200"
							onclick={beralihModeManual}
						>
							Ketik nama manual
						</button>
					</div>
				{:else}
					<div class="grid grid-cols-1 gap-4 md:grid-cols-2">
						<div class="flex flex-col gap-1.5">
							<div class="flex items-center justify-between gap-2">
								<label
									for="kelas-rombel-manual"
									class="text-xs font-semibold text-slate-700 dark:text-zinc-300"
								>
									Nama Rombel
								</label>
								<button
									type="button"
									class="text-xs font-semibold text-blue-600 hover:underline dark:text-blue-400"
									onclick={beralihModeManual}
								>
									Gunakan pilihan terstruktur
								</button>
							</div>
							<input
								id="kelas-rombel-manual"
								required
								type="text"
								class="validator h-9 w-full rounded-xl border border-[#7e8b9b] bg-white px-3 text-xs text-slate-900 transition-colors placeholder:text-slate-500 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:placeholder:text-zinc-400 dark:focus:border-blue-400"
								placeholder="Contoh: X RPL 1"
								name="rombel"
								bind:value={rombelManual}
							/>
						</div>

						<div class="flex flex-col gap-1.5">
							<div class="flex items-center justify-between gap-2">
								<label
									for="kelas-jurusan-manual"
									class="text-xs font-semibold text-slate-700 dark:text-zinc-300"
								>
									Jurusan (Opsional)
								</label>
								<button
									type="button"
									class="inline-flex items-center gap-1 rounded-lg px-1.5 py-0.5 text-[11px] font-semibold text-blue-600 transition-colors hover:bg-blue-50 hover:text-blue-700 dark:text-blue-400 dark:hover:bg-blue-950/50"
									onclick={() => (modalJurusanTerbuka = true)}
								>
									<Icon name="plus" class="h-3 w-3" />
									<span>Tambah Jurusan</span>
								</button>
							</div>
							<div class="relative flex items-center">
								<select
									id="kelas-jurusan-manual"
									name="jurusanId"
									class="h-9 w-full appearance-none truncate rounded-xl border border-[#7e8b9b] bg-white pr-8 pl-3 text-xs font-medium text-slate-900 transition-colors focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:border-blue-400"
									bind:value={jurusanTerpilihId}
								>
									<option value="">Tanpa Jurusan / Umum</option>
									{#each jurusanList as jur (jur.id)}
										<option value={jur.id}>{jur.kode} - {jur.nama}</option>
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
					</div>
				{/if}

				<div class="grid grid-cols-1 gap-4 md:grid-cols-2">
					<!-- Fase -->
					<label class="flex flex-col gap-1.5">
						<span class="text-xs font-semibold text-slate-700 dark:text-zinc-300">Fase</span>
						<div class="relative flex items-center">
							<select
								class="h-9 w-full appearance-none truncate rounded-xl border border-[#7e8b9b] bg-white pr-8 pl-3 text-xs font-medium text-slate-900 transition-colors focus:border-blue-600 focus:outline-none disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-500 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:border-blue-400 dark:disabled:bg-zinc-800"
								title="Pilih fase pendidikan"
								name="fase"
								bind:value={fase}
								disabled={!data.tingkatOptions?.length}
							>
								<option value="" disabled>Pilih fase</option>
								{#each data.tingkatOptions ?? [] as option (option.fase)}
									<option value={option.fase}>{option.label}</option>
								{:else}
									<option value="" disabled>
										Atur data sekolah terlebih dahulu untuk memilih fase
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
					</label>

					<!-- Wali Kelas -->
					<div class="flex flex-col gap-1.5">
						<label
							class="text-xs font-semibold text-slate-700 dark:text-zinc-300"
							for="kelas-wali-select">Wali Kelas</label
						>
						<div class="relative flex items-center">
							<select
								id="kelas-wali-select"
								class="h-9 w-full appearance-none truncate rounded-xl border border-[#7e8b9b] bg-white pr-8 pl-3 text-xs font-medium text-slate-900 transition-colors focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:border-blue-400"
								name="waliKelasId"
								bind:value={walasTerpilihId}
							>
								<option value="">-- Tanpa Wali Kelas --</option>
								{#if waliOptions.length > 0}
									{#if waliOptions.some((o) => o.isWaliKelas)}
										<optgroup label="Akun Wali Kelas">
											{#each waliOptions.filter((o) => o.isWaliKelas) as opsi (opsi.id)}
												<option value={opsi.id}>
													{opsi.nama}
													{formatNiy(opsi.nip) ? `(${formatNiy(opsi.nip)})` : ''}
												</option>
											{/each}
										</optgroup>
									{/if}
									{#if waliOptions.some((o) => !o.isWaliKelas)}
										<optgroup label="Guru / Pegawai Lainnya">
											{#each waliOptions.filter((o) => !o.isWaliKelas) as opsi (opsi.id)}
												<option value={opsi.id}>
													{opsi.nama}
													{formatNiy(opsi.nip) ? `(${formatNiy(opsi.nip)})` : ''}
												</option>
											{/each}
										</optgroup>
									{/if}
								{:else}
									<option disabled value="">- Belum ada pegawai / akun wali kelas -</option>
								{/if}
							</select>
							<span
								aria-hidden="true"
								class="pointer-events-none absolute right-2.5 flex items-center text-slate-500 dark:text-zinc-400"
							>
								<Icon name="down" class="h-3.5 w-3.5" />
							</span>
						</div>
						<p class="text-[11px] text-slate-500 dark:text-zinc-400">
							Isi nomor induk di data pegawai. Awalan NIY. ditambahkan otomatis saat dicetak.
						</p>
					</div>
				</div>
			</div>

			<div
				class="mt-6 flex flex-col-reverse gap-2 border-t border-slate-200 pt-4 sm:flex-row sm:items-center sm:justify-between dark:border-zinc-800"
			>
				<a
					class="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl border border-[#7e8b9b] bg-white px-3.5 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800"
					href="/master-data/kelas"
					aria-label="kembali"
				>
					<Icon name="left" class="h-4 w-4" />
					Kembali
				</a>
				<button
					class="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl bg-blue-600 px-4 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
					disabled={submitting || disableAcademic}
				>
					{#if submitting}
						<span class="loading loading-spinner loading-sm"></span>
					{:else if data.kelas?.id}
						<Icon name="edit" class="h-4 w-4" />
						Update
					{:else}
						<Icon name="plus" class="h-4 w-4" />
						Tambah
					{/if}
				</button>
			</div>
		</div>
	{/snippet}
</FormEnhance>

{#if modalJurusanTerbuka}
	<div
		class="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-[1px]"
		role="dialog"
		aria-modal="true"
		aria-labelledby="modal-tambah-jurusan-judul"
	>
		<div
			class="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5 shadow-xl dark:border-zinc-800 dark:bg-zinc-900"
		>
			<div class="flex items-start justify-between gap-3">
				<div>
					<h2
						id="modal-tambah-jurusan-judul"
						class="text-base font-bold text-slate-900 dark:text-zinc-100"
					>
						Tambah Jurusan Baru
					</h2>
					<p class="mt-0.5 text-xs text-slate-600 dark:text-zinc-400">
						Jurusan baru akan langsung terpilih di form kelas ini.
					</p>
				</div>
				<button
					type="button"
					class="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-800 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
					onclick={tutupModalJurusan}
					aria-label="Tutup dialog"
				>
					<Icon name="close" class="h-4 w-4" />
				</button>
			</div>

			<FormEnhance
				action="?/tambahJurusan"
				updateAfterSuccess={false}
				onsuccess={({ data: res }) => {
					const created = res?.jurusan as JurusanOption | undefined;
					if (created?.id) {
						jurusanList = [...jurusanList.filter((item) => item.id !== created.id), created].sort(
							(a, b) => a.kode.localeCompare(b.kode, 'id')
						);
						jurusanTerpilihId = created.id;
					}
					tutupModalJurusan();
				}}
			>
				{#snippet children({ submitting })}
					<div class="mt-4 space-y-3.5">
						<label class="flex flex-col gap-1.5">
							<span class="text-xs font-semibold text-slate-700 dark:text-zinc-300">
								Kode Jurusan
							</span>
							<input
								required
								type="text"
								name="kode"
								maxlength={20}
								placeholder="Contoh: DKV, TKJ, AKL"
								class="h-9 w-full rounded-xl border border-[#7e8b9b] bg-white px-3 text-xs font-semibold uppercase text-slate-900 placeholder:font-normal placeholder:normal-case placeholder:text-slate-500 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:placeholder:text-zinc-400 dark:focus:border-blue-400"
								bind:value={jurusanBaruKode}
							/>
						</label>

						<label class="flex flex-col gap-1.5">
							<span class="text-xs font-semibold text-slate-700 dark:text-zinc-300">
								Nama Lengkap Jurusan
							</span>
							<input
								required
								type="text"
								name="nama"
								maxlength={120}
								placeholder="Contoh: Desain Komunikasi Visual"
								class="h-9 w-full rounded-xl border border-[#7e8b9b] bg-white px-3 text-xs text-slate-900 placeholder:text-slate-500 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:placeholder:text-zinc-400 dark:focus:border-blue-400"
								bind:value={jurusanBaruNama}
							/>
						</label>
					</div>

					<div class="mt-5 flex items-center justify-end gap-2">
						<button
							type="button"
							class="inline-flex h-9 items-center rounded-xl border border-[#7e8b9b] bg-white px-3.5 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800"
							onclick={tutupModalJurusan}
						>
							Batal
						</button>
						<button
							type="submit"
							class="inline-flex h-9 items-center gap-1.5 rounded-xl bg-blue-600 px-4 text-xs font-semibold text-white transition-colors hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
							disabled={submitting}
						>
							{#if submitting}
								<span class="loading loading-spinner loading-sm"></span>
							{/if}
							<span>Simpan Jurusan</span>
						</button>
					</div>
				{/snippet}
			</FormEnhance>
		</div>
	</div>
{/if}
