<script lang="ts">
	import FormEnhance from '$lib/components/form-enhance.svelte';
	import Icon from '$lib/components/icon.svelte';
	import type { PageData } from './$types';

	let { data } = $props<{ data: PageData }>();

	interface JurusanItem {
		id: number;
		kode: string;
		nama: string;
		jumlahKelas: number;
	}

	let cari = $state('');
	let formModalTerbuka = $state(false);
	let jurusanEditId = $state<number | null>(null);
	let formKode = $state('');
	let formNama = $state('');
	let jurusanHapus = $state<JurusanItem | null>(null);

	const bisaKelola = $derived(Boolean(data.bisaKelola));
	const daftarJurusan = $derived((data.daftarJurusan ?? []) as JurusanItem[]);

	const totalJurusan = $derived(daftarJurusan.length);
	const totalKelasTerhubung = $derived(
		daftarJurusan.reduce((sum, item) => sum + item.jumlahKelas, 0)
	);
	const jurusanTerpakai = $derived(daftarJurusan.filter((item) => item.jumlahKelas > 0).length);

	const jurusanTersaring = $derived.by(() => {
		const q = cari.trim().toLowerCase();
		if (!q) return daftarJurusan;
		return daftarJurusan.filter(
			(item) => item.kode.toLowerCase().includes(q) || item.nama.toLowerCase().includes(q)
		);
	});

	function bukaTambah() {
		jurusanEditId = null;
		formKode = '';
		formNama = '';
		formModalTerbuka = true;
	}

	function bukaEdit(item: JurusanItem) {
		jurusanEditId = item.id;
		formKode = item.kode;
		formNama = item.nama;
		formModalTerbuka = true;
	}

	function tutupFormModal() {
		formModalTerbuka = false;
		jurusanEditId = null;
		formKode = '';
		formNama = '';
	}
</script>

<div class="space-y-5">
	<section
		class="rounded-2xl border border-slate-200/75 bg-white p-4 shadow-[0_2px_10px_-4px_rgba(15,23,42,0.06)] sm:p-5 dark:border-zinc-800 dark:bg-zinc-900"
	>
		<div class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
			<div>
				<h1 class="text-xl font-bold tracking-tight text-slate-900 dark:text-zinc-100">
					Data Jurusan
				</h1>
				<p class="mt-0.5 text-xs text-slate-600 dark:text-zinc-400">
					Kelola daftar kompetensi keahlian (jurusan) SMK untuk pengelompokan kelas dan rombel.
				</p>
			</div>
			<div class="flex flex-wrap items-center gap-2">
				<a
					class="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl border border-[#7e8b9b] bg-white px-3.5 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800"
					href="/master-data/kelas"
				>
					<Icon name="left" class="h-3.5 w-3.5" />
					Lihat Semua Kelas
				</a>
				{#if bisaKelola}
					<button
						type="button"
						class="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl bg-blue-600 px-3.5 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-blue-700"
						onclick={bukaTambah}
					>
						<Icon name="plus" class="h-4 w-4" />
						Tambah Jurusan
					</button>
				{/if}
			</div>
		</div>

		<div
			class="mt-4 grid grid-cols-3 divide-x divide-slate-200 rounded-xl border border-slate-200/80 bg-slate-50/70 dark:divide-zinc-800 dark:border-zinc-800 dark:bg-zinc-800/40"
		>
			<div class="px-3.5 py-2.5">
				<div class="text-[11px] font-medium text-slate-600 dark:text-zinc-400">Total Jurusan</div>
				<div class="mt-0.5 text-lg font-bold text-slate-900 tabular-nums dark:text-zinc-100">
					{totalJurusan}
				</div>
				<div class="text-[11px] text-slate-500 dark:text-zinc-400">kompetensi keahlian</div>
			</div>
			<div class="px-3.5 py-2.5">
				<div class="text-[11px] font-medium text-slate-600 dark:text-zinc-400">Aktif Dipakai</div>
				<div class="mt-0.5 text-lg font-bold text-slate-900 tabular-nums dark:text-zinc-100">
					{jurusanTerpakai}
				</div>
				<div class="text-[11px] text-slate-500 dark:text-zinc-400">jurusan punya kelas</div>
			</div>
			<div class="px-3.5 py-2.5">
				<div class="text-[11px] font-medium text-slate-600 dark:text-zinc-400">Total Kelas</div>
				<div class="mt-0.5 text-lg font-bold text-slate-900 tabular-nums dark:text-zinc-100">
					{totalKelasTerhubung}
				</div>
				<div class="text-[11px] text-slate-500 dark:text-zinc-400">rombel terhubung</div>
			</div>
		</div>
	</section>

	<section
		class="rounded-2xl border border-slate-200/75 bg-white shadow-[0_2px_10px_-4px_rgba(15,23,42,0.06)] dark:border-zinc-800 dark:bg-zinc-900"
	>
		<div class="border-b border-slate-200 p-4 sm:p-5 dark:border-zinc-800">
			<div class="max-w-sm">
				<label
					for="cari-jurusan"
					class="mb-1 block text-xs font-semibold text-slate-700 dark:text-zinc-300"
				>
					Cari Kode / Nama Jurusan
				</label>
				<div
					class="flex h-9 items-center gap-2 rounded-xl border border-[#7e8b9b] bg-white px-2.5 transition-colors focus-within:border-blue-600 dark:border-zinc-600 dark:bg-zinc-900 dark:focus-within:border-blue-400"
				>
					<span aria-hidden="true" class="shrink-0 text-slate-500 dark:text-zinc-400">
						<Icon name="search" class="h-3.5 w-3.5" />
					</span>
					<input
						id="cari-jurusan"
						type="search"
						placeholder="Contoh: RPL, Rekayasa Perangkat Lunak..."
						class="min-w-0 flex-1 bg-transparent text-xs text-slate-900 placeholder:text-slate-500 focus:outline-none dark:text-zinc-100 dark:placeholder:text-zinc-400"
						bind:value={cari}
					/>
				</div>
			</div>
		</div>

		<div class="p-4 sm:p-5">
			{#if jurusanTersaring.length === 0}
				<div
					class="rounded-xl border border-dashed border-slate-300 p-8 text-center dark:border-zinc-700"
				>
					<p class="text-sm font-semibold text-slate-800 dark:text-zinc-200">
						{cari ? 'Jurusan tidak ditemukan' : 'Belum ada data jurusan'}
					</p>
					<p class="mt-1 text-xs text-slate-600 dark:text-zinc-400">
						{cari
							? 'Coba ubah kata kunci pencarian untuk melihat jurusan lain.'
							: 'Tambahkan jurusan seperti RPL, MP, TKR, atau TSM sebelum membuat kelas baru.'}
					</p>
					{#if !cari && bisaKelola}
						<button
							type="button"
							class="mt-4 inline-flex h-9 items-center gap-1.5 rounded-xl bg-blue-600 px-3.5 text-xs font-semibold text-white transition-colors hover:bg-blue-700"
							onclick={bukaTambah}
						>
							<Icon name="plus" class="h-4 w-4" />
							Tambah Jurusan Pertama
						</button>
					{/if}
				</div>
			{:else}
				<div class="space-y-3 md:hidden">
					{#each jurusanTersaring as item (item.id)}
						<div
							class="rounded-xl border border-slate-200/80 bg-white p-3.5 dark:border-zinc-800 dark:bg-zinc-900"
						>
							<div class="flex items-start justify-between gap-2">
								<div class="min-w-0">
									<span
										class="inline-flex items-center rounded-md border border-blue-200 bg-blue-50 px-2 py-0.5 text-[11px] font-bold text-blue-700 dark:border-blue-900/60 dark:bg-blue-950/60 dark:text-blue-300"
									>
										{item.kode}
									</span>
									<p class="mt-1.5 text-sm font-semibold text-slate-900 dark:text-zinc-100">
										{item.nama}
									</p>
									<a
										href="/master-data/kelas?filterJurusan={item.id}"
										class="mt-1 inline-flex text-xs font-medium text-blue-600 hover:underline dark:text-blue-400"
									>
										{item.jumlahKelas} kelas terkait
									</a>
								</div>
								{#if bisaKelola}
									<div class="flex shrink-0 items-center gap-1">
										<button
											type="button"
											class="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 text-slate-600 transition-colors hover:bg-slate-50 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"
											onclick={() => bukaEdit(item)}
											title="Edit jurusan {item.kode}"
											aria-label="Edit jurusan {item.kode}"
										>
											<Icon name="edit" class="h-3.5 w-3.5" />
										</button>
										<button
											type="button"
											class="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-rose-200 text-rose-600 transition-colors hover:bg-rose-50 dark:border-rose-900/60 dark:text-rose-400 dark:hover:bg-rose-950/40"
											onclick={() => (jurusanHapus = item)}
											title="Hapus jurusan {item.kode}"
											aria-label="Hapus jurusan {item.kode}"
										>
											<Icon name="del" class="h-3.5 w-3.5" />
										</button>
									</div>
								{/if}
							</div>
						</div>
					{/each}
				</div>

				<div
					class="hidden overflow-x-auto rounded-xl border border-slate-200/80 md:block dark:border-zinc-800"
				>
					<table class="w-full border-collapse text-left text-sm">
						<thead
							class="border-b border-slate-200 bg-slate-50/75 text-xs font-semibold text-slate-600 dark:border-zinc-800 dark:bg-zinc-800/80 dark:text-zinc-300"
						>
							<tr>
								<th class="w-36 px-3.5 py-2.5">Kode</th>
								<th class="px-3.5 py-2.5">Nama Jurusan</th>
								<th class="w-40 px-3.5 py-2.5 text-right">Kelas Terhubung</th>
								{#if bisaKelola}
									<th class="w-32 px-3.5 py-2.5 text-right">Aksi</th>
								{/if}
							</tr>
						</thead>
						<tbody class="divide-y divide-slate-200/70 dark:divide-zinc-800">
							{#each jurusanTersaring as item (item.id)}
								<tr class="transition-colors hover:bg-slate-50/80 dark:hover:bg-zinc-800/40">
									<td class="px-3.5 py-3">
										<span
											class="inline-flex items-center rounded-md border border-blue-200 bg-blue-50 px-2 py-0.5 text-xs font-bold text-blue-700 dark:border-blue-900/60 dark:bg-blue-950/60 dark:text-blue-300"
										>
											{item.kode}
										</span>
									</td>
									<td class="px-3.5 py-3 text-xs font-semibold text-slate-900 dark:text-zinc-100">
										{item.nama}
									</td>
									<td class="px-3.5 py-3 text-right">
										<a
											href="/master-data/kelas?filterJurusan={item.id}"
											class="inline-flex items-center rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-semibold text-slate-700 tabular-nums transition-colors hover:border-blue-300 hover:bg-blue-50 hover:text-blue-700 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:border-blue-700 dark:hover:bg-blue-950/40 dark:hover:text-blue-300"
										>
											{item.jumlahKelas} kelas
										</a>
									</td>
									{#if bisaKelola}
										<td class="px-3.5 py-3 text-right">
											<div class="inline-flex items-center justify-end gap-1">
												<button
													type="button"
													class="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 transition-colors hover:bg-slate-50 hover:text-blue-600 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800 dark:hover:text-blue-400"
													onclick={() => bukaEdit(item)}
													title="Edit jurusan {item.kode}"
													aria-label="Edit jurusan {item.kode}"
												>
													<Icon name="edit" class="h-3.5 w-3.5" />
												</button>
												<button
													type="button"
													class="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-rose-200 bg-white text-rose-600 transition-colors hover:bg-rose-50 dark:border-rose-900/60 dark:bg-zinc-900 dark:text-rose-400 dark:hover:bg-rose-950/40"
													onclick={() => (jurusanHapus = item)}
													title="Hapus jurusan {item.kode}"
													aria-label="Hapus jurusan {item.kode}"
												>
													<Icon name="del" class="h-3.5 w-3.5" />
												</button>
											</div>
										</td>
									{/if}
								</tr>
							{/each}
						</tbody>
					</table>
				</div>
			{/if}
		</div>
	</section>
</div>

{#if formModalTerbuka}
	<div
		class="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-[1px]"
		role="dialog"
		aria-modal="true"
		aria-labelledby="modal-jurusan-judul"
	>
		<div
			class="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5 shadow-xl dark:border-zinc-800 dark:bg-zinc-900"
		>
			<div class="flex items-start justify-between gap-3">
				<div>
					<h2
						id="modal-jurusan-judul"
						class="text-base font-bold text-slate-900 dark:text-zinc-100"
					>
						{jurusanEditId ? 'Edit Jurusan' : 'Tambah Jurusan Baru'}
					</h2>
					<p class="mt-0.5 text-xs text-slate-600 dark:text-zinc-400">
						Isi singkatan kode jurusan dan nama lengkap kompetensi keahlian.
					</p>
				</div>
				<button
					type="button"
					class="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-800 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
					onclick={tutupFormModal}
					aria-label="Tutup dialog"
				>
					<Icon name="close" class="h-4 w-4" />
				</button>
			</div>

			<FormEnhance
				action="?/simpan"
				onsuccess={() => {
					tutupFormModal();
				}}
			>
				{#snippet children({ submitting })}
					{#if jurusanEditId}
						<input type="hidden" name="id" value={jurusanEditId} />
					{/if}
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
								placeholder="Contoh: RPL, MP, TKR, TSM"
								class="h-9 w-full rounded-xl border border-[#7e8b9b] bg-white px-3 text-xs font-semibold uppercase text-slate-900 placeholder:font-normal placeholder:normal-case placeholder:text-slate-500 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:placeholder:text-zinc-400 dark:focus:border-blue-400"
								bind:value={formKode}
							/>
							<span class="text-[11px] text-slate-500 dark:text-zinc-400">
								Singkatan ini akan dipakai pada nama kelas, misalnya X RPL 1.
							</span>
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
								placeholder="Contoh: Rekayasa Perangkat Lunak"
								class="h-9 w-full rounded-xl border border-[#7e8b9b] bg-white px-3 text-xs text-slate-900 placeholder:text-slate-500 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:placeholder:text-zinc-400 dark:focus:border-blue-400"
								bind:value={formNama}
							/>
						</label>
					</div>

					<div class="mt-5 flex items-center justify-end gap-2">
						<button
							type="button"
							class="inline-flex h-9 items-center rounded-xl border border-[#7e8b9b] bg-white px-3.5 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800"
							onclick={tutupFormModal}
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
							<span>{jurusanEditId ? 'Simpan Perubahan' : 'Simpan Jurusan'}</span>
						</button>
					</div>
				{/snippet}
			</FormEnhance>
		</div>
	</div>
{/if}

{#if jurusanHapus}
	<div
		class="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-[1px]"
		role="dialog"
		aria-modal="true"
		aria-labelledby="modal-hapus-jurusan-judul"
	>
		<div
			class="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5 shadow-xl dark:border-zinc-800 dark:bg-zinc-900"
		>
			<h2
				id="modal-hapus-jurusan-judul"
				class="text-base font-bold text-slate-900 dark:text-zinc-100"
			>
				Hapus Jurusan {jurusanHapus.kode}?
			</h2>
			<p class="mt-1 text-xs text-slate-600 dark:text-zinc-400">
				{jurusanHapus.nama}
			</p>

			{#if jurusanHapus.jumlahKelas > 0}
				<div
					class="mt-3 rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200"
				>
					Jurusan ini masih dipakai oleh <span class="font-semibold"
						>{jurusanHapus.jumlahKelas} kelas</span
					>. Ubah atau pindahkan jurusan kelas tersebut terlebih dahulu sebelum menghapus jurusan
					ini.
				</div>
				<div class="mt-4 flex justify-end">
					<button
						type="button"
						class="inline-flex h-9 items-center rounded-xl border border-[#7e8b9b] bg-white px-3.5 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800"
						onclick={() => (jurusanHapus = null)}
					>
						Tutup
					</button>
				</div>
			{:else}
				<p class="mt-3 text-xs text-slate-600 dark:text-zinc-400">
					Jurusan yang dihapus tidak lagi tersedia pada pilihan pembuatan kelas baru.
				</p>
				<FormEnhance
					action="?/hapus"
					onsuccess={() => {
						jurusanHapus = null;
					}}
				>
					{#snippet children({ submitting })}
						<input type="hidden" name="id" value={jurusanHapus?.id ?? ''} />
						<div class="mt-4 flex items-center justify-end gap-2">
							<button
								type="button"
								class="inline-flex h-9 items-center rounded-xl border border-[#7e8b9b] bg-white px-3.5 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800"
								onclick={() => (jurusanHapus = null)}
							>
								Batal
							</button>
							<button
								type="submit"
								class="inline-flex h-9 items-center gap-1.5 rounded-xl bg-rose-600 px-3.5 text-xs font-semibold text-white transition-colors hover:bg-rose-700 disabled:cursor-not-allowed disabled:opacity-50"
								disabled={submitting}
							>
								{#if submitting}
									<span class="loading loading-spinner loading-sm"></span>
								{/if}
								<span>Ya, Hapus</span>
							</button>
						</div>
					{/snippet}
				</FormEnhance>
			{/if}
		</div>
	</div>
{/if}
