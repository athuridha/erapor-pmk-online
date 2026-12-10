<script lang="ts">
	import { untrack } from 'svelte';
	import { goto, invalidate } from '$app/navigation';
	import FormEnhance from '$lib/components/form-enhance.svelte';
	import Icon from '$lib/components/icon.svelte';
	import { showModal } from '$lib/components/global-modal.svelte';
	import ImportDatabaseModal from '$lib/components/modals/import-database-modal.svelte';
	import SekolahModals from '$lib/components/sekolah/modals.svelte';
	import { nauganOptions, resolveJenjangLabel, resolveNaunganLabel } from '$lib/statics';
	import { modalRoute } from '$lib/utils';

	let { data } = $props();
	const isNew = untrack(() => data.isNew as boolean);
	const initialSekolah = untrack(() => (isNew ? undefined : data.sekolah) as Sekolah | undefined);

	let jenjangInput = $state(
		resolveJenjangLabel(
			initialSekolah?.jenjangPendidikan ?? 'sma',
			initialSekolah?.jenjangVariant ?? 'smk'
		)
	);
	let kepalaQuery = $state(initialSekolah?.kepalaSekolah?.nama ?? '');
	let kepalaNip = $state(initialSekolah?.kepalaSekolah?.nip ?? '');
	let naunganInput = $state(initialSekolah?.naungan ?? 'kemendikbud');
	let statusKepalaInput = $state(initialSekolah?.statusKepalaSekolah ?? 'definitif');

	const JENJANG_PRESET = [
		'Sekolah Menengah Kejuruan (SMK)',
		'Sekolah Menengah Atas (SMA)',
		'Madrasah Aliyah (MA)',
		'Madrasah Aliyah Kejuruan (MAK)',
		'Sekolah Menengah Pertama (SMP)',
		'Sekolah Dasar (SD)'
	];

	function handleImportDb() {
		showModal({
			title: 'Import Database',
			body: ImportDatabaseModal,
			dismissible: true
		});
	}
</script>

{#if data.isInit}
	<div
		role="alert"
		class="mx-auto mb-4 flex max-w-4xl items-center gap-2.5 rounded-2xl border border-blue-200/80 bg-blue-50/75 px-4 py-3 text-xs text-blue-900 dark:border-blue-900/50 dark:bg-blue-950/35 dark:text-blue-200"
	>
		<Icon name="info" class="h-4 w-4 shrink-0" />
		<span>Selamat datang! Pertama-tama, isi formulir sekolah terlebih dahulu!</span>
	</div>
{/if}

<FormEnhance
	action="?/save"
	init={initialSekolah}
	enctype="multipart/form-data"
	onsuccess={async () => {
		await invalidate('app:sekolah');
		await goto('/sekolah');
	}}
>
	{#snippet children({ submitting })}
		{#if initialSekolah?.id}
			<input name="id" value={initialSekolah.id} hidden />
		{/if}

		<div
			class="rounded-2xl border border-slate-200/75 bg-white p-4 shadow-[0_2px_10px_-4px_rgba(15,23,42,0.06)] sm:p-5 dark:border-zinc-800 dark:bg-zinc-900"
		>
			<div
				class="mb-4 flex flex-col items-start justify-between gap-2 border-b border-slate-200 pb-4 md:flex-row md:items-center dark:border-zinc-800"
			>
				<div>
					<h1 class="text-xl font-bold tracking-tight text-slate-900 dark:text-zinc-100">
						Formulir Isian Identitas Sekolah
					</h1>
					<p class="mt-0.5 text-xs text-slate-600 dark:text-zinc-400">
						Seluruh isian dapat dikustomisasi bebas dan otomatis sinkron dengan
						<a
							href="/cetak/kustomisasi"
							class="font-semibold text-blue-600 hover:underline dark:text-blue-400"
							>Kustomisasi Cetak Cover Rapor</a
						>.
					</p>
				</div>
				<a
					class="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-xl border border-[#7e8b9b] bg-white px-3.5 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-50 sm:w-auto dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800"
					href="/sekolah/form/sync-dapodik"
					use:modalRoute={'sync-dapodik'}
				>
					<Icon name="dapodik" class="h-4 w-4" />
					Sync Dapodik
				</a>
			</div>

			<div class="grid grid-cols-1 items-start gap-4 md:grid-cols-2">
				<!-- Jenjang Pendidikan (bebas ketik + tombol cepat, tanpa dropdown) -->
				<div class="flex flex-col gap-1.5">
					<label
						class="text-xs font-semibold text-slate-700 dark:text-zinc-300"
						for="jenjang-input"
					>
						Jenjang Pendidikan
					</label>
					<input
						id="jenjang-input"
						type="text"
						class="validator h-9 w-full rounded-xl border border-[#7e8b9b] bg-white px-3 text-xs text-slate-900 transition-colors placeholder:text-slate-500 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:placeholder:text-zinc-400 dark:focus:border-blue-400"
						placeholder="Contoh: Sekolah Menengah Kejuruan (SMK)"
						name="jenjangInput"
						bind:value={jenjangInput}
						required
					/>
					<div class="flex flex-wrap gap-1">
						{#each JENJANG_PRESET as label (label)}
							<button
								type="button"
								class="inline-flex h-6 items-center rounded-lg border px-2 text-[11px] font-semibold transition-colors {jenjangInput
									.trim()
									.toLowerCase() === label.toLowerCase()
									? 'border-blue-600 bg-blue-600 text-white'
									: 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-300'}"
								onclick={() => (jenjangInput = label)}
							>
								{label.match(/\(([^)]+)\)/)?.[1] ?? label}
							</button>
						{/each}
					</div>
				</div>

				<label class="flex flex-col gap-1.5">
					<span class="text-xs font-semibold text-slate-700 dark:text-zinc-300"
						>Lokasi Tanda Tangan</span
					>
					<input
						type="text"
						class="h-9 w-full rounded-xl border border-[#7e8b9b] bg-white px-3 text-xs text-slate-900 transition-colors placeholder:text-slate-500 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:placeholder:text-zinc-400 dark:focus:border-blue-400"
						placeholder="Contoh: Karawang"
						name="lokasiTandaTangan"
					/>
				</label>

				<label class="flex flex-col gap-1.5">
					<span class="text-xs font-semibold text-slate-700 dark:text-zinc-300">Nama Sekolah</span>
					<input
						required
						type="text"
						class="validator h-9 w-full rounded-xl border border-[#7e8b9b] bg-white px-3 text-xs text-slate-900 transition-colors placeholder:text-slate-500 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:placeholder:text-zinc-400 dark:focus:border-blue-400"
						placeholder="Contoh: SMK Pratama Mulya Karawang"
						name="nama"
					/>
				</label>

				<label class="flex flex-col gap-1.5">
					<span class="text-xs font-semibold text-slate-700 dark:text-zinc-300">NPSN</span>
					<input
						required
						type="text"
						class="validator h-9 w-full rounded-xl border border-[#7e8b9b] bg-white px-3 text-xs text-slate-900 transition-colors placeholder:text-slate-500 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:placeholder:text-zinc-400 dark:focus:border-blue-400"
						placeholder="Contoh: 69774545"
						name="npsn"
					/>
				</label>

				<label class="flex flex-col gap-1.5">
					<span class="text-xs font-semibold text-slate-700 dark:text-zinc-300"
						>Nama Kepala Sekolah</span
					>
					<input
						required
						type="text"
						class="validator h-9 w-full rounded-xl border border-[#7e8b9b] bg-white px-3 text-xs text-slate-900 transition-colors placeholder:text-slate-500 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:placeholder:text-zinc-400 dark:focus:border-blue-400"
						placeholder="Masukkan nama Kepala Sekolah beserta gelar"
						name="kepalaSekolah.nama"
						bind:value={kepalaQuery}
					/>
				</label>

				<label class="flex flex-col gap-1.5">
					<span class="text-xs font-semibold text-slate-700 dark:text-zinc-300"
						>NIP Kepala Sekolah</span
					>
					<input
						type="text"
						class="h-9 w-full rounded-xl border border-[#7e8b9b] bg-white px-3 text-xs text-slate-900 transition-colors placeholder:text-slate-500 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:placeholder:text-zinc-400 dark:focus:border-blue-400"
						placeholder="Kosongkan jika tidak ada NIP"
						name="kepalaSekolah.nip"
						bind:value={kepalaNip}
					/>
				</label>

				<label class="flex flex-col gap-1.5">
					<span class="text-xs font-semibold text-slate-700 dark:text-zinc-300"
						>Desa atau Kelurahan</span
					>
					<input
						type="text"
						class="h-9 w-full rounded-xl border border-[#7e8b9b] bg-white px-3 text-xs text-slate-900 transition-colors placeholder:text-slate-500 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:placeholder:text-zinc-400 dark:focus:border-blue-400"
						placeholder="Contoh: Kutapohaci"
						name="alamat.desa"
					/>
				</label>

				<label class="flex flex-col gap-1.5">
					<span class="text-xs font-semibold text-slate-700 dark:text-zinc-300">Kecamatan</span>
					<input
						type="text"
						class="h-9 w-full rounded-xl border border-[#7e8b9b] bg-white px-3 text-xs text-slate-900 transition-colors placeholder:text-slate-500 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:placeholder:text-zinc-400 dark:focus:border-blue-400"
						placeholder="Contoh: Ciampel"
						name="alamat.kecamatan"
					/>
				</label>

				<label class="flex flex-col gap-1.5">
					<span class="text-xs font-semibold text-slate-700 dark:text-zinc-300"
						>Kabupaten / Kota</span
					>
					<input
						type="text"
						class="h-9 w-full rounded-xl border border-[#7e8b9b] bg-white px-3 text-xs text-slate-900 transition-colors placeholder:text-slate-500 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:placeholder:text-zinc-400 dark:focus:border-blue-400"
						placeholder="Contoh: Kabupaten Karawang"
						name="alamat.kabupaten"
					/>
				</label>

				<label class="flex flex-col gap-1.5">
					<span class="text-xs font-semibold text-slate-700 dark:text-zinc-300">Provinsi</span>
					<input
						type="text"
						class="h-9 w-full rounded-xl border border-[#7e8b9b] bg-white px-3 text-xs text-slate-900 transition-colors placeholder:text-slate-500 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:placeholder:text-zinc-400 dark:focus:border-blue-400"
						placeholder="Contoh: Jawa Barat"
						name="alamat.provinsi"
					/>
				</label>

				<label class="flex flex-col gap-1.5">
					<span class="text-xs font-semibold text-slate-700 dark:text-zinc-300">Kode POS</span>
					<input
						type="text"
						class="h-9 w-full rounded-xl border border-[#7e8b9b] bg-white px-3 text-xs text-slate-900 transition-colors placeholder:text-slate-500 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:placeholder:text-zinc-400 dark:focus:border-blue-400"
						placeholder="Contoh: 41363"
						name="alamat.kodePos"
					/>
				</label>

				<label class="flex flex-col gap-1.5">
					<span class="text-xs font-semibold text-slate-700 dark:text-zinc-300"
						>Rincian Alamat Sekolah</span
					>
					<input
						type="text"
						class="h-9 w-full rounded-xl border border-[#7e8b9b] bg-white px-3 text-xs text-slate-900 transition-colors placeholder:text-slate-500 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:placeholder:text-zinc-400 dark:focus:border-blue-400"
						placeholder="Contoh: Jl. Gono Tirtowidjojo"
						name="alamat.jalan"
					/>
				</label>

				<label class="flex flex-col gap-1.5">
					<span class="text-xs font-semibold text-slate-700 dark:text-zinc-300"
						>Website Sekolah</span
					>
					<input
						type="text"
						class="h-9 w-full rounded-xl border border-[#7e8b9b] bg-white px-3 text-xs text-slate-900 transition-colors placeholder:text-slate-500 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:placeholder:text-zinc-400 dark:focus:border-blue-400"
						placeholder="Contoh: https://smkpratamamulya.sch.id"
						name="website"
					/>
				</label>

				<label class="flex flex-col gap-1.5">
					<span class="text-xs font-semibold text-slate-700 dark:text-zinc-300">Email Sekolah</span>
					<input
						type="text"
						class="h-9 w-full rounded-xl border border-[#7e8b9b] bg-white px-3 text-xs text-slate-900 transition-colors placeholder:text-slate-500 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:placeholder:text-zinc-400 dark:focus:border-blue-400"
						placeholder="Contoh: info@smkpratamamulya.sch.id"
						name="email"
					/>
				</label>

				<!-- Naungan (bebas ketik + tombol cepat, tanpa dropdown) -->
				<div class="flex flex-col gap-1.5">
					<label
						class="text-xs font-semibold text-slate-700 dark:text-zinc-300"
						for="naungan-input"
					>
						Naungan
					</label>
					<input
						id="naungan-input"
						type="text"
						class="h-9 w-full rounded-xl border border-[#7e8b9b] bg-white px-3 text-xs text-slate-900 transition-colors placeholder:text-slate-500 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:placeholder:text-zinc-400 dark:focus:border-blue-400"
						placeholder="Contoh: kemendikbud atau teks kustom"
						name="naungan"
						bind:value={naunganInput}
					/>
					<div class="flex flex-wrap items-center gap-1">
						{#each nauganOptions as option (option.key)}
							<button
								type="button"
								class="inline-flex h-6 items-center rounded-lg border px-2 text-[11px] font-semibold transition-colors {naunganInput
									.trim()
									.toLowerCase() === option.key
									? 'border-blue-600 bg-blue-600 text-white'
									: 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-300'}"
								onclick={() => (naunganInput = option.key)}
							>
								{option.key === 'kemendikbud'
									? 'Kemendikdasmen'
									: option.key === 'kemsos'
										? 'Kemsos'
										: 'Kemenag'}
							</button>
						{/each}
						<span class="ml-1 text-[11px] text-slate-500 dark:text-zinc-400">
							({resolveNaunganLabel(naunganInput)})
						</span>
					</div>
				</div>

				<!-- Status Kepala Sekolah (bebas ketik + tombol cepat, tanpa dropdown) -->
				<div class="flex flex-col gap-1.5">
					<label
						class="text-xs font-semibold text-slate-700 dark:text-zinc-300"
						for="status-kepala-input"
					>
						Status Kepala Sekolah
					</label>
					<input
						id="status-kepala-input"
						type="text"
						class="h-9 w-full rounded-xl border border-[#7e8b9b] bg-white px-3 text-xs text-slate-900 transition-colors placeholder:text-slate-500 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:placeholder:text-zinc-400 dark:focus:border-blue-400"
						placeholder="definitif atau plt"
						name="statusKepalaSekolah"
						bind:value={statusKepalaInput}
					/>
					<div class="flex flex-wrap gap-1">
						{#each [{ key: 'definitif', label: 'Definitif' }, { key: 'plt', label: 'PLT (Pelaksana Tugas)' }] as st (st.key)}
							<button
								type="button"
								class="inline-flex h-6 items-center rounded-lg border px-2 text-[11px] font-semibold transition-colors {statusKepalaInput
									.trim()
									.toLowerCase() === st.key
									? 'border-blue-600 bg-blue-600 text-white'
									: 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-300'}"
								onclick={() => (statusKepalaInput = st.key)}
							>
								{st.label}
							</button>
						{/each}
					</div>
				</div>

				<label class="flex flex-col gap-1.5">
					<span class="text-xs font-semibold text-slate-700 dark:text-zinc-300"
						>Ambang Kriteria Cukup</span
					>
					<input
						type="number"
						class="validator h-9 w-full rounded-xl border border-[#7e8b9b] bg-white px-3 text-xs text-slate-900 transition-colors focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:border-blue-400"
						name="raporKriteriaCukup"
						min="0"
						max="100"
						required
						value={initialSekolah?.raporKriteriaCukup ?? 85}
					/>
					<span class="text-xs text-slate-500 dark:text-zinc-400">
						Batas bawah predikat "Cukup" pada rapor. Standar: 85.
					</span>
				</label>

				<label class="flex flex-col gap-1.5">
					<span class="text-xs font-semibold text-slate-700 dark:text-zinc-300"
						>Ambang Kriteria Baik</span
					>
					<input
						type="number"
						class="validator h-9 w-full rounded-xl border border-[#7e8b9b] bg-white px-3 text-xs text-slate-900 transition-colors focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:border-blue-400"
						name="raporKriteriaBaik"
						min="0"
						max="100"
						required
						value={initialSekolah?.raporKriteriaBaik ?? 95}
					/>
					<span class="text-xs text-slate-500 dark:text-zinc-400">
						Batas bawah predikat "Baik" pada rapor. Standar: 95.
					</span>
				</label>
			</div>

			<!-- Upload logo sekolah dan dinas pendidikan -->
			<div class="mt-4 grid gap-4 md:grid-cols-2">
				<label class="flex flex-col gap-1.5">
					<span class="text-xs font-semibold text-slate-700 dark:text-zinc-300">Logo Sekolah</span>
					<input
						type="file"
						class="block w-full text-xs text-slate-600 file:mr-3 file:h-9 file:cursor-pointer file:rounded-xl file:border file:border-[#7e8b9b] file:bg-white file:px-3.5 file:text-xs file:font-semibold file:text-slate-800 hover:file:bg-slate-50 dark:text-zinc-400 dark:file:border-zinc-700 dark:file:bg-zinc-900 dark:file:text-zinc-100 dark:hover:file:bg-zinc-800"
						accept="image/*"
						name="logo"
					/>
					<span class="text-xs text-slate-500 dark:text-zinc-400"
						>Format png, tanpa latar belakang, maksimal 300KB</span
					>
				</label>
				<label class="flex flex-col gap-1.5">
					<span class="text-xs font-semibold text-slate-700 dark:text-zinc-300"
						>Logo Pemda (Opsional)</span
					>
					<input
						type="file"
						class="block w-full text-xs text-slate-600 file:mr-3 file:h-9 file:cursor-pointer file:rounded-xl file:border file:border-[#7e8b9b] file:bg-white file:px-3.5 file:text-xs file:font-semibold file:text-slate-800 hover:file:bg-slate-50 dark:text-zinc-400 dark:file:border-zinc-700 dark:file:bg-zinc-900 dark:file:text-zinc-100 dark:hover:file:bg-zinc-800"
						accept="image/*"
						name="logoDinas"
					/>
					<span class="text-xs text-slate-500 dark:text-zinc-400"
						>Opsional: hanya tampil di dokumen cetak bila diaktifkan di Kustomisasi Cetak. Format
						PNG, maks. 300KB.</span
					>
				</label>
			</div>

			<!-- Back and Save -->
			<div
				class="mt-6 flex flex-col justify-end gap-2 border-t border-slate-200 pt-4 sm:flex-row dark:border-zinc-800"
			>
				{#if !data.isInit}
					<div class="grid grid-cols-2 gap-2 sm:contents">
						<a
							class="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl border border-[#7e8b9b] bg-white px-3.5 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-50 sm:mr-auto sm:w-auto dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800"
							href="/sekolah"
							aria-label="kembali"
						>
							<Icon name="left" class="h-4 w-4" />
							Kembali
						</a>
						<button
							type="button"
							class="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl border border-[#7e8b9b] bg-white px-3.5 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-50 sm:w-auto dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800"
							onclick={handleImportDb}
						>
							<Icon name="import" class="h-4 w-4" />
							Import DB
						</button>
					</div>
				{:else}
					<button
						type="button"
						class="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl border border-[#7e8b9b] bg-white px-3.5 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-50 sm:w-auto dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800"
						onclick={handleImportDb}
					>
						<Icon name="import" class="h-4 w-4" />
						Import DB
					</button>
				{/if}
				<button
					class="mt-2 inline-flex h-9 items-center justify-center gap-1.5 rounded-xl bg-blue-600 px-4 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50 sm:mt-0 sm:w-auto"
					disabled={submitting}
				>
					{#if submitting}
						<span class="loading loading-spinner loading-sm"></span>
					{/if}
					<Icon name="save" class="h-4 w-4" />
					Simpan
				</button>
			</div>
		</div>
	{/snippet}
</FormEnhance>

<SekolahModals />
