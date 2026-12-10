<script lang="ts">
	import FormEnhance from '$lib/components/form-enhance.svelte';
	import Icon from '$lib/components/icon.svelte';
	import { extractActionError } from './helpers';
	import type { KelasLite, Kelompok, PegawaiLite, Perusahaan } from './types';

	let {
		open = false,
		kelompok = null,
		defaultKelasId = null,
		daftarKelas = [],
		perusahaan = [],
		pegawaiList = [],
		onClose,
		onSaved,
		onOpenPerusahaanTab
	}: {
		open: boolean;
		kelompok: Kelompok | null;
		defaultKelasId: number | null;
		daftarKelas: KelasLite[];
		perusahaan: Perusahaan[];
		pegawaiList: PegawaiLite[];
		onClose: () => void;
		onSaved: () => void;
		onOpenPerusahaanTab?: () => void;
	} = $props();

	let submitting = $state(false);
	let errorMessage = $state<string | null>(null);

	let kelasIdVal = $state('');
	let namaVal = $state('');
	let perusahaanIdVal = $state('');
	let pembimbingIdVal = $state('');
	let skVal = $state('');
	let tanggalMulaiVal = $state('');
	let tanggalSelesaiVal = $state('');
	let lokasiVal = $state('');
	let catatanVal = $state('');

	const isEdit = $derived(kelompok !== null);
	const action = $derived(isEdit ? '?/ubahKelompok' : '?/tambahKelompok');

	$effect(() => {
		if (!open) {
			errorMessage = null;
			return;
		}
		if (kelompok) {
			kelasIdVal = String(kelompok.kelasId);
			namaVal = kelompok.nama ?? '';
			perusahaanIdVal = kelompok.perusahaanId ? String(kelompok.perusahaanId) : '';
			pembimbingIdVal = kelompok.pembimbingPegawaiId ? String(kelompok.pembimbingPegawaiId) : '';
			skVal = kelompok.skPenugasan ?? '';
			tanggalMulaiVal = kelompok.tanggalMulai ?? '';
			tanggalSelesaiVal = kelompok.tanggalSelesai ?? '';
			lokasiVal = kelompok.lokasi ?? '';
			catatanVal = kelompok.catatan ?? '';
		} else {
			kelasIdVal = defaultKelasId
				? String(defaultKelasId)
				: daftarKelas[0]
					? String(daftarKelas[0].id)
					: '';
			namaVal = '';
			perusahaanIdVal = '';
			pembimbingIdVal = '';
			skVal = '';
			tanggalMulaiVal = '';
			tanggalSelesaiVal = '';
			lokasiVal = '';
			catatanVal = '';
		}
		errorMessage = null;
	});

	const inputClass =
		'h-11 w-full rounded-xl border border-[#7e8b9b] bg-white px-3 text-xs text-slate-900 placeholder:text-slate-500 focus-visible:border-blue-600 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 sm:h-9 dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100 dark:placeholder:text-zinc-400';
	const selectClass =
		'h-11 w-full appearance-none truncate rounded-xl border border-[#7e8b9b] bg-white pr-8 pl-3 text-xs font-medium text-slate-900 focus-visible:border-blue-600 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 sm:h-9 dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100';
</script>

<svelte:window
	onkeydown={(event) => {
		if (open && event.key === 'Escape') onClose();
	}}
/>

{#if open}
	<div
		class="modal modal-open bg-slate-950/45 backdrop-blur-[2px]"
		tabindex="-1"
		role="dialog"
		aria-modal="true"
		aria-labelledby="pkl-kelompok-modal-title"
		onkeydown={(event) => {
			if (event.key === 'Escape') onClose();
		}}
	>
		<dialog
			class="modal-box relative z-10 max-h-[90dvh] w-full max-w-lg overflow-y-auto rounded-2xl border border-slate-200/80 bg-white p-5 text-slate-900 shadow-2xl dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-100"
			open
		>
			<div
				class="flex items-start justify-between gap-3 border-b border-slate-200 pb-3 dark:border-zinc-800"
			>
				<div>
					<h2
						id="pkl-kelompok-modal-title"
						class="text-base font-bold text-slate-900 dark:text-zinc-100"
					>
						{isEdit ? 'Ubah Kelompok PKL' : 'Tambah Kelompok PKL'}
					</h2>
					<p class="mt-0.5 text-xs text-slate-600 dark:text-zinc-400">
						{isEdit
							? 'Perbarui data perusahaan mitra, guru pembimbing, atau periode pelaksanaan.'
							: 'Buat penempatan kelompok baru, lalu pilih anggota muridnya.'}
					</p>
				</div>
				<button
					type="button"
					class="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 dark:text-zinc-300 dark:hover:bg-zinc-800"
					onclick={onClose}
					aria-label="Tutup dialog"
				>
					<span aria-hidden="true"><Icon name="close" class="h-4 w-4" /></span>
				</button>
			</div>

			{#if errorMessage}
				<div
					role="alert"
					class="mt-3 flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2.5 text-xs text-rose-900 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-200"
				>
					<span aria-hidden="true" class="mt-0.5 shrink-0 text-rose-600 dark:text-rose-400">
						<Icon name="error" class="h-4 w-4" />
					</span>
					<span>{errorMessage}</span>
				</div>
			{/if}

			{#if perusahaan.length === 0}
				<div
					class="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50/90 px-3 py-2.5 text-xs text-amber-950 dark:border-amber-900/60 dark:bg-amber-950/35 dark:text-amber-200"
				>
					<span>Daftar perusahaan mitra masih kosong.</span>
					{#if onOpenPerusahaanTab}
						<button
							type="button"
							class="font-semibold text-blue-700 underline hover:text-blue-800 focus-visible:rounded focus-visible:outline-2 focus-visible:outline-blue-600 dark:text-blue-400"
							onclick={() => {
								onClose();
								onOpenPerusahaanTab();
							}}
						>
							Tambah Perusahaan Dulu
						</button>
					{/if}
				</div>
			{/if}

			<FormEnhance
				id="form-kelompok-pkl"
				{action}
				submitStateChange={(v) => (submitting = v)}
				onsuccess={() => {
					errorMessage = null;
					onSaved();
				}}
				onfailure={({ data: payload }) => {
					errorMessage = extractActionError(
						payload,
						'Kelompok PKL gagal disimpan. Periksa isian Anda.'
					);
				}}
			>
				{#if isEdit && kelompok}
					<input type="hidden" name="id" value={kelompok.id} />
				{/if}

				<div class="mt-4 space-y-3.5">
					<div>
						<label
							for="pkl-kelompok-kelas"
							class="mb-1.5 block text-xs font-semibold text-slate-800 dark:text-zinc-200"
						>
							Kelas <span class="text-rose-600 dark:text-rose-400">*</span>
						</label>
						<div class="relative flex items-center">
							<select
								id="pkl-kelompok-kelas"
								name="kelasId"
								class={selectClass}
								bind:value={kelasIdVal}
								required
							>
								{#if daftarKelas.length === 0}
									<option value="">Belum ada kelas pada semester aktif</option>
								{:else}
									{#each daftarKelas as kelas (kelas.id)}
										<option value={String(kelas.id)}>
											{kelas.fase ? `${kelas.nama} - ${kelas.fase}` : kelas.nama}
										</option>
									{/each}
								{/if}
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
							for="pkl-kelompok-nama"
							class="mb-1.5 block text-xs font-semibold text-slate-800 dark:text-zinc-200"
						>
							Nama Kelompok
						</label>
						<input
							id="pkl-kelompok-nama"
							type="text"
							name="nama"
							class={inputClass}
							placeholder="Contoh: Gelombang 1 - Bengkel Astra"
							bind:value={namaVal}
							autocomplete="off"
						/>
						<p class="mt-1 text-[11px] text-slate-600 dark:text-zinc-400">
							Kosongkan bila ingin memakai penamaan otomatis per ID kelompok.
						</p>
					</div>

					<div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
						<div>
							<label
								for="pkl-kelompok-perusahaan"
								class="mb-1.5 block text-xs font-semibold text-slate-800 dark:text-zinc-200"
							>
								Perusahaan Mitra
							</label>
							<div class="relative flex items-center">
								<select
									id="pkl-kelompok-perusahaan"
									name="perusahaanId"
									class={selectClass}
									bind:value={perusahaanIdVal}
								>
									<option value="">Belum dipilih</option>
									{#each perusahaan as item (item.id)}
										<option value={String(item.id)}>{item.nama}</option>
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
								for="pkl-kelompok-pembimbing"
								class="mb-1.5 block text-xs font-semibold text-slate-800 dark:text-zinc-200"
							>
								Guru Pembimbing
							</label>
							<div class="relative flex items-center">
								<select
									id="pkl-kelompok-pembimbing"
									name="pembimbingPegawaiId"
									class={selectClass}
									bind:value={pembimbingIdVal}
								>
									<option value="">Belum dipilih</option>
									{#each pegawaiList as item (item.id)}
										<option value={String(item.id)}>{item.nama}</option>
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

					<div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
						<div>
							<label
								for="pkl-kelompok-mulai"
								class="mb-1.5 block text-xs font-semibold text-slate-800 dark:text-zinc-200"
							>
								Tanggal Mulai
							</label>
							<input
								id="pkl-kelompok-mulai"
								type="date"
								name="tanggalMulai"
								class={inputClass}
								bind:value={tanggalMulaiVal}
							/>
						</div>
						<div>
							<label
								for="pkl-kelompok-selesai"
								class="mb-1.5 block text-xs font-semibold text-slate-800 dark:text-zinc-200"
							>
								Tanggal Selesai
							</label>
							<input
								id="pkl-kelompok-selesai"
								type="date"
								name="tanggalSelesai"
								class={inputClass}
								bind:value={tanggalSelesaiVal}
							/>
						</div>
					</div>

					<div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
						<div>
							<label
								for="pkl-kelompok-sk"
								class="mb-1.5 block text-xs font-semibold text-slate-800 dark:text-zinc-200"
							>
								Nomor SK Penugasan
							</label>
							<input
								id="pkl-kelompok-sk"
								type="text"
								name="skPenugasan"
								class={inputClass}
								placeholder="Contoh: 421.5/012/SMK-PM"
								bind:value={skVal}
								autocomplete="off"
							/>
						</div>
						<div>
							<label
								for="pkl-kelompok-lokasi"
								class="mb-1.5 block text-xs font-semibold text-slate-800 dark:text-zinc-200"
							>
								Lokasi Penempatan
							</label>
							<input
								id="pkl-kelompok-lokasi"
								type="text"
								name="lokasi"
								class={inputClass}
								placeholder="Contoh: Kawasan KIIC Karawang"
								bind:value={lokasiVal}
								autocomplete="off"
							/>
						</div>
					</div>

					<div>
						<label
							for="pkl-kelompok-catatan"
							class="mb-1.5 block text-xs font-semibold text-slate-800 dark:text-zinc-200"
						>
							Catatan Kelompok
						</label>
						<textarea
							id="pkl-kelompok-catatan"
							name="catatan"
							class="w-full rounded-xl border border-[#7e8b9b] bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-500 focus-visible:border-blue-600 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100 dark:placeholder:text-zinc-400"
							rows="2"
							placeholder="Keterangan tambahan untuk jadwal monitoring atau shift..."
							bind:value={catatanVal}></textarea>
					</div>
				</div>
			</FormEnhance>

			<div
				class="mt-5 flex flex-col-reverse gap-2 border-t border-slate-200 pt-4 sm:flex-row sm:justify-end dark:border-zinc-800"
			>
				<button
					type="button"
					class="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl border border-[#7e8b9b] bg-white px-4 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 sm:min-h-9 dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800"
					onclick={onClose}
				>
					<span aria-hidden="true"><Icon name="close" class="h-3.5 w-3.5" /></span>
					<span>Batal</span>
				</button>
				<button
					type="submit"
					form="form-kelompok-pkl"
					class="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl bg-blue-600 px-4 text-xs font-semibold text-white transition-colors hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:cursor-not-allowed disabled:opacity-50 sm:min-h-9"
					disabled={submitting || daftarKelas.length === 0}
					aria-busy={submitting}
				>
					{#if submitting}
						<span class="loading loading-spinner loading-xs" aria-hidden="true"></span>
						<span>Menyimpan...</span>
					{:else}
						<span aria-hidden="true"><Icon name="save" class="h-3.5 w-3.5" /></span>
						<span>{isEdit ? 'Simpan Perubahan' : 'Simpan Kelompok'}</span>
					{/if}
				</button>
			</div>
		</dialog>
		<form method="dialog" class="modal-backdrop bg-transparent">
			<button
				type="submit"
				aria-label="Tutup dialog"
				onclick={(event) => {
					event.preventDefault();
					onClose();
				}}
			>
				tutup
			</button>
		</form>
	</div>
{/if}
