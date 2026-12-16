<script lang="ts">
	import { goto, invalidate } from '$app/navigation';
	import { page } from '$app/state';
	import Icon from '$lib/components/icon.svelte';
	import FormEnhance from '$lib/components/form-enhance.svelte';
	import { toast } from '$lib/components/toast.svelte';
	import PenggunaModals from '$lib/components/pengguna/modals.svelte';
	import DaftarAkun, { type BarisAkun as Baris } from '$lib/components/pengguna/daftar-akun.svelte';

	let { data } = $props();

	// svelte-ignore state_referenced_locally
	let searchTerm = $state(data.filter?.q ?? '');
	let terpilih = $state<number[]>([]);
	let resetTarget = $state<Baris | null>(null);
	let resetMode = $state<'random' | 'custom'>('random');
	let resetPasswordBaru = $state('');
	let resetIzinBawaan = $state(false);
	let resetMassalTerbuka = $state(false);
	let resetMassalIzinBawaan = $state(false);
	let tambahTerbuka = $state(false);
	let imporTerbuka = $state(false);
	let sandiImport = $state<'username' | 'tetap'>('username');
	let sandiTetap = $state('');
	let perbaruiNamaImport = $state(false);
	let namaFileImport = $state('');
	let submittingImpor = $state(false);
	let kredensialSementara = $state<Array<{ username: string; password: string }>>([]);
	let roleBaru = $state<'user' | 'wali_kelas' | 'pembina_eskul' | 'admin' | 'kepala_sekolah'>(
		'user'
	);
	let kelasBaru = $state('');
	let mapelBaru = $state('');

	const kelompokKey = $derived(String(data.kelompok?.key ?? 'semua'));
	const roleOpsi = $derived.by(() => {
		if (kelompokKey === 'operator') {
			return [
				{ value: 'admin', label: 'Admin' },
				{ value: 'kepala_sekolah', label: 'Kepala Sekolah' }
			];
		}
		if (kelompokKey === 'pembina-eskul') {
			return [{ value: 'pembina_eskul', label: 'Pembina Eskul (Eksternal)' }];
		}
		if (kelompokKey === 'guru') {
			return [
				{ value: 'user', label: 'Guru' },
				{ value: 'wali_kelas', label: 'Wali Kelas' },
				{ value: 'pembina_eskul', label: 'Pembina Eskul (Eksternal)' }
			];
		}
		return [
			{ value: 'user', label: 'Guru' },
			{ value: 'wali_kelas', label: 'Wali Kelas' },
			{ value: 'pembina_eskul', label: 'Pembina Eskul (Eksternal)' },
			{ value: 'admin', label: 'Admin' },
			{ value: 'kepala_sekolah', label: 'Kepala Sekolah' }
		];
	});
	const baris = $derived((data.baris ?? []) as Baris[]);
	const targetMassal = $derived(
		baris.filter((row) => terpilih.includes(row.id) && row.bisaReset !== false)
	);
	const jumlahNiy = $derived(targetMassal.filter((row) => row.jenisReset === 'niy').length);
	const jumlahUmum = $derived(targetMassal.filter((row) => row.jenisReset === 'umum').length);
	const tanpaNiy = $derived(targetMassal.filter((row) => row.jenisReset === 'tanpa-niy'));
	const jumlahReset = $derived(jumlahNiy + jumlahUmum);
	const daftarKelas = $derived(
		(data.daftarKelas ?? []) as Array<{ id: number; nama: string; fase: string | null }>
	);
	const daftarMapel = $derived(
		(data.daftarMapel ?? []) as Array<{ id: number; nama: string; kelasId: number }>
	);
	/**
	 * Opsi Mata Pelajaran untuk dialog Tambah Akun.
	 *
	 * Tabel mata_pelajaran menyimpan satu baris per kelas, sehingga daftar
	 * mentah menampilkan mapel yang sama sampai 20× tanpa keterangan kelas.
	 * Di sini mapel dikelompokkan per nama:
	 * - bila Kelas sudah dipilih → hanya mapel kelas itu (id spesifik kelas),
	 * - bila belum → satu opsi per nama + jumlah kelas, id baris pertama.
	 */
	const mapelOpsi = $derived.by(() => {
		const sumber = kelasBaru
			? daftarMapel.filter((m) => String(m.kelasId) === String(kelasBaru))
			: daftarMapel;
		const perNama = new Map<string, { value: number; nama: string; jumlahKelas: number }>();
		for (const mapel of sumber) {
			const ada = perNama.get(mapel.nama);
			if (ada) ada.jumlahKelas += 1;
			else perNama.set(mapel.nama, { value: mapel.id, nama: mapel.nama, jumlahKelas: 1 });
		}
		return [...perNama.values()].sort((a, b) => a.nama.localeCompare(b.nama, 'id'));
	});
	const total = $derived(data.total ?? 0);
	const totalHalaman = $derived(data.totalHalaman ?? 1);
	const perHalaman = $derived(data.perHalaman ?? 50);
	const halamanSekarang = $derived(data.filter?.page ?? 1);

	async function applySearch(value: string) {
		const params = new URLSearchParams(page.url.search);
		if (value.trim()) params.set('q', value.trim());
		else params.delete('q');
		params.delete('page');
		const query = params.toString();
		await goto(`${page.url.pathname}${query ? `?${query}` : ''}`, { keepFocus: true });
	}

	async function gotoPage(pageNumber: number) {
		const params = new URLSearchParams(page.url.search);
		params.set('page', String(pageNumber));
		await goto(`${page.url.pathname}?${params.toString()}`, { keepFocus: true });
	}

	async function gotoPerHalaman(jumlah: number) {
		const params = new URLSearchParams(page.url.search);
		params.set('per_page', String(jumlah));
		params.delete('page');
		await goto(`${page.url.pathname}?${params.toString()}`, { keepFocus: true });
	}

	async function handleSimpan({ data: hasil }: { data?: Record<string, unknown> }) {
		const rows = hasil?.kredensialSementara;
		kredensialSementara = Array.isArray(rows)
			? rows.filter(
					(row): row is { username: string; password: string } =>
						typeof row === 'object' &&
						row !== null &&
						typeof (row as { username?: unknown }).username === 'string' &&
						typeof (row as { password?: unknown }).password === 'string'
				)
			: [];
		await invalidate('app:master-data');
		terpilih = [];
		resetTarget = null;
		resetMassalTerbuka = false;
		tambahTerbuka = false;
		imporTerbuka = false;
		namaFileImport = '';
		toast({
			message: typeof hasil?.message === 'string' ? hasil.message : 'Tersimpan',
			type: 'success'
		});
	}

	function bukaResetAkun(row: Baris) {
		resetTarget = row;
		resetMode = 'random';
		resetPasswordBaru = '';
		resetIzinBawaan = false;
	}

	function tutupResetAkun() {
		resetTarget = null;
		resetMode = 'random';
		resetPasswordBaru = '';
		resetIzinBawaan = false;
	}

	/** Penolakan hapus akun (masih berelasi) harus tampil sebagai pesan, bukan diam (B5). */
	function handleGagalHapus({ data: hasil }: { data?: Record<string, unknown> }) {
		toast({
			message:
				typeof hasil?.fail === 'string'
					? hasil.fail
					: typeof hasil?.message === 'string'
						? hasil.message
						: 'Akun gagal dihapus.',
			type: 'warning',
			persist: true
		});
	}

	function tutupImpor() {
		sandiImport = 'username';
		sandiTetap = '';
		perbaruiNamaImport = false;
		namaFileImport = '';
		imporTerbuka = false;
	}
</script>

{#if kredensialSementara.length}
	<section
		class="mb-4 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-950 dark:border-amber-900/60 dark:bg-amber-950/35 dark:text-amber-200"
	>
		<div class="flex flex-wrap items-center justify-between gap-3">
			<div>
				<h2 class="font-semibold">Kata sandi sementara</h2>
				<p class="mt-1">
					Daftar ini hanya tersedia setelah aksi. Bagikan dengan aman; pengguna wajib menggantinya
					saat masuk.
				</p>
			</div>
			<button
				type="button"
				class="btn btn-sm"
				onclick={async () => {
					try {
						await navigator.clipboard.writeText(
							kredensialSementara.map((row) => `${row.username}\t${row.password}`).join('\n')
						);
						toast({ message: 'Daftar kata sandi disalin.', type: 'success' });
					} catch {
						toast({ message: 'Gagal menyalin daftar.', type: 'warning' });
					}
				}}
			>
				Salin daftar
			</button>
		</div>
		<div
			class="mt-3 max-h-56 overflow-auto rounded-xl border border-amber-200 bg-white dark:border-amber-900 dark:bg-zinc-900"
		>
			{#each kredensialSementara as credential (credential.username)}
				<div
					class="grid gap-1 border-b border-amber-100 px-3 py-2 last:border-b-0 sm:grid-cols-2 dark:border-amber-900/50"
				>
					<span class="font-mono">{credential.username}</span>
					<span class="break-all font-mono">{credential.password}</span>
				</div>
			{/each}
		</div>
	</section>
{/if}

<DaftarAkun
	{baris}
	kelompok={kelompokKey}
	deskripsi={data.kelompok.deskripsi}
	{total}
	{totalHalaman}
	{perHalaman}
	halaman={halamanSekarang}
	bind:pencarian={searchTerm}
	bind:terpilih
	oncari={applySearch}
	onhalaman={gotoPage}
	onjumlah={gotoPerHalaman}
	onimpor={() => (imporTerbuka = true)}
	ontambah={() => {
		roleBaru =
			kelompokKey === 'operator'
				? 'admin'
				: kelompokKey === 'pembina-eskul'
					? 'pembina_eskul'
					: 'user';
		kelasBaru = '';
		mapelBaru = '';
		tambahTerbuka = true;
	}}
	onreset={bukaResetAkun}
	onresetmassal={() => {
		resetMassalIzinBawaan = false;
		resetMassalTerbuka = true;
	}}
	onsimpan={handleSimpan}
	ongagal={handleGagalHapus}
/>
{#if imporTerbuka}
	<dialog class="modal bg-slate-950/45 backdrop-blur-[2px]" open onclose={tutupImpor}>
		<div
			class="modal-box flex max-h-[85vh] flex-col rounded-2xl border border-slate-200/80 bg-white p-5 text-slate-900 shadow-2xl sm:max-w-2xl dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-100"
		>
			<h3 class="mb-2 shrink-0 text-lg font-bold">Impor Daftar Guru</h3>

			<div class="min-h-0 flex-1 space-y-4 overflow-y-auto px-0.5">
				<div
					class="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-blue-200/80 bg-blue-50/75 px-3.5 py-3 text-xs dark:border-blue-900/60 dark:bg-blue-950/35"
				>
					<div class="min-w-0 flex-1 space-y-0.5">
						<p class="font-semibold text-slate-900 dark:text-zinc-100">
							Template Excel Lengkap (20 Kolom)
						</p>
						<p class="text-[11px] leading-relaxed text-slate-600 dark:text-zinc-400">
							Memuat Username, Nama Lengkap, NIK, NIY, NUPTK, JK, Tempat/Tanggal Lahir, Alamat, No
							HP, Email, Status Kepegawaian, Jabatan, Pangkat/Golongan, Status Aktif, TMT,
							Pendidikan, Prodi, Peran, dan Kata Sandi. Berkas 2 kolom lama maupun ekspor GTK
							Dapodik juga didukung.
						</p>
					</div>
					<a
						href="/api/impor/template/guru"
						download="Template Impor Daftar Guru.xlsx"
						class="inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-1.5 rounded-xl border border-blue-300 bg-white px-3 text-xs font-semibold text-blue-700 shadow-2xs transition-colors hover:bg-blue-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 sm:min-h-9 dark:border-blue-800 dark:bg-zinc-900 dark:text-blue-300 dark:hover:bg-zinc-800"
					>
						<Icon name="download" class="h-3.5 w-3.5" />
						Unduh Template Excel
					</a>
				</div>

				<div class="overflow-x-auto rounded-xl border border-slate-200 dark:border-zinc-800">
					<table class="w-full border-collapse text-xs">
						<thead>
							<tr
								class="border-b border-slate-200 bg-slate-50 text-left font-semibold text-slate-700 dark:border-zinc-800 dark:bg-zinc-800/80 dark:text-zinc-300"
							>
								<th class="px-3 py-2">Username</th>
								<th class="px-3 py-2">Nama Lengkap</th>
								<th class="px-3 py-2">NIK</th>
								<th class="px-3 py-2">NIY</th>
								<th class="px-3 py-2">Status Kepegawaian</th>
							</tr>
						</thead>
						<tbody class="divide-y divide-slate-200 dark:divide-zinc-800">
							<tr>
								<td class="px-3 py-2 font-mono font-medium">201207002</td>
								<td class="px-3 py-2">Asmin Mulyana, S.Kom., M.M.</td>
								<td class="px-3 py-2 font-mono text-slate-600 dark:text-zinc-400">
									3215010101850001
								</td>
								<td class="px-3 py-2 font-mono text-slate-600 dark:text-zinc-400">
									198501012010011001
								</td>
								<td class="px-3 py-2 text-slate-600 dark:text-zinc-400">Guru Tetap Yayasan</td>
							</tr>
						</tbody>
					</table>
				</div>

				<FormEnhance
					id="form-impor-guru"
					action="?/imporGuru"
					enctype="multipart/form-data"
					showToast={false}
					onsuccess={handleSimpan}
					submitStateChange={(submitting) => (submittingImpor = submitting)}
				>
					{#snippet children({ submitting })}
						<div class="space-y-4">
							<div>
								<label
									class="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-zinc-300"
									for="impor-guru-file"
								>
									Pilih file daftar guru
								</label>
								<input
									id="impor-guru-file"
									name="file"
									type="file"
									accept=".xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"
									class="w-full cursor-pointer rounded-xl border border-dashed border-[#7e8b9b] bg-slate-50 px-3 py-2 text-xs text-slate-700 file:mr-3 file:rounded-lg file:border-0 file:bg-blue-600 file:px-3 file:py-1 file:text-xs file:font-semibold file:text-white hover:file:bg-blue-700 dark:border-zinc-700 dark:bg-zinc-800/60 dark:text-zinc-300"
									required
									disabled={submitting}
									onchange={(event) =>
										(namaFileImport =
											(event.currentTarget as HTMLInputElement).files?.[0]?.name ?? '')}
								/>
								<p class="mt-1.5 text-xs text-slate-600 dark:text-zinc-400">
									Maksimal 2 MB. Kolom wajib hanya <strong>Nama Lengkap</strong> dan
									<strong>Username</strong> (atau NIK/NIY); kolom profil lainnya opsional.
									{#if namaFileImport}
										<span class="font-medium text-slate-900 dark:text-zinc-100">
											Dipilih: <strong>{namaFileImport}</strong>
										</span>
									{/if}
								</p>
							</div>

							<div>
								<span class="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-zinc-300">
									Kata sandi awal
								</span>
								<div class="relative flex items-center">
									<select
										name="sandi"
										class="h-9 w-full appearance-none truncate rounded-xl border border-[#7e8b9b] bg-white pr-8 pl-3 text-xs font-medium text-slate-900 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:border-blue-400"
										disabled={submitting}
										onchange={(event) =>
											(sandiImport = event.currentTarget.value as 'username' | 'tetap')}
									>
										<option value="username" selected={sandiImport === 'username'}>
											Buat acak per akun
										</option>
										<option value="tetap" selected={sandiImport === 'tetap'}>
											Sama untuk semua
										</option>
									</select>
									<span
										aria-hidden="true"
										class="pointer-events-none absolute right-2.5 flex items-center text-slate-500 dark:text-zinc-400"
									>
										<Icon name="down" class="h-3.5 w-3.5" />
									</span>
								</div>
								{#if sandiImport === 'tetap'}
									<input
										name="sandi_tetap"
										type="password"
										autocomplete="new-password"
										class="mt-2 h-9 w-full rounded-xl border border-[#7e8b9b] bg-white px-3 text-xs text-slate-900 placeholder:text-slate-500 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:placeholder:text-zinc-400 dark:focus:border-blue-400"
										bind:value={sandiTetap}
										placeholder="Kata sandi bersama, minimal 8 karakter"
										disabled={submitting}
									/>
								{/if}
							</div>

							<div class="space-y-2">
								<span class="block text-xs font-semibold text-slate-700 dark:text-zinc-300">
									Keamanan akun
								</span>
								<p class="text-xs text-slate-600 dark:text-zinc-400">
									Semua akun baru wajib membuat kata sandi pribadi saat login pertama.
								</p>
								<label
									class="flex cursor-pointer items-center gap-2 text-xs text-slate-700 dark:text-zinc-300"
								>
									<input
										type="checkbox"
										name="perbarui_nama"
										class="checkbox checkbox-sm"
										value="ya"
										checked={perbaruiNamaImport}
										disabled={submitting}
										onchange={(event) =>
											(perbaruiNamaImport = (event.currentTarget as HTMLInputElement).checked)}
									/>
									<span>Perbarui profil dan data guru untuk akun yang sudah ada</span>
								</label>
							</div>
						</div>
					{/snippet}
				</FormEnhance>
			</div>

			<div
				class="mt-4 flex shrink-0 items-center justify-between gap-2 border-t border-slate-200 pt-3 dark:border-zinc-800"
			>
				<button
					type="button"
					class="inline-flex h-9 items-center justify-center rounded-xl border border-[#7e8b9b] bg-white px-3.5 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-50 disabled:opacity-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800"
					onclick={tutupImpor}
					disabled={submittingImpor}
				>
					Batal
				</button>
				<button
					type="submit"
					form="form-impor-guru"
					class="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl bg-blue-600 px-4 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
					disabled={submittingImpor || !namaFileImport}
				>
					{#if submittingImpor}
						<span class="loading loading-spinner loading-xs"></span>
					{:else}
						<Icon name="import" class="h-4 w-4" /> Impor
					{/if}
				</button>
			</div>
		</div>
		<form method="dialog" class="modal-backdrop bg-transparent">
			<button>Batal</button>
		</form>
	</dialog>
{/if}

{#if tambahTerbuka}
	<dialog class="modal bg-slate-950/45 backdrop-blur-[2px]" open>
		<div
			class="modal-box max-w-2xl rounded-2xl border border-slate-200/80 bg-white p-5 text-slate-900 shadow-2xl dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-100"
		>
			<h3 class="mb-4 text-lg font-bold">
				Tambah Akun {kelompokKey === 'semua' ? 'Pengguna' : data.kelompok.judul}
			</h3>

			<FormEnhance action="?/tambah" showToast={false} onsuccess={handleSimpan}>
				{#snippet children({ submitting, invalid })}
					{@const isEducatorRole = roleBaru === 'user' || roleBaru === 'wali_kelas'}
					<div class="grid gap-3.5 sm:grid-cols-2">
						<label class="block sm:col-span-2">
							<span class="mb-1 block text-xs font-medium text-slate-700 dark:text-zinc-300">
								Nama Lengkap <span class="text-red-600 dark:text-red-400">*</span>
							</span>
							<input
								name="nama"
								type="text"
								class="h-9 w-full rounded-xl border border-[#7e8b9b] bg-white px-3 text-xs text-slate-900 placeholder:text-slate-500 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:placeholder:text-zinc-400 dark:focus:border-blue-400"
								placeholder="Nama lengkap pengguna"
								required
								disabled={submitting}
							/>
						</label>
						{#if roleBaru === 'pembina_eskul'}
							<div
								class="rounded-xl border border-blue-200/80 bg-blue-50/75 p-3 text-xs text-blue-950 sm:col-span-2 dark:border-blue-900/50 dark:bg-blue-950/35 dark:text-blue-200"
							>
								Pembina Eskul eksternal login menggunakan <strong>Nama Pengguna</strong>, hanya bisa
								mengatur TP &amp; menilai ekstrakurikuler binaan, serta tidak masuk daftar pegawai
								atau presensi guru.
							</div>
						{:else}
							<label class="block">
								<span class="mb-1 block text-xs font-medium text-slate-700 dark:text-zinc-300">
									NIK (opsional)
								</span>
								<input
									name="nik"
									type="text"
									inputmode="numeric"
									maxlength="16"
									class="h-9 w-full rounded-xl border border-[#7e8b9b] bg-white px-3 text-xs text-slate-900 placeholder:text-slate-500 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:placeholder:text-zinc-400 dark:focus:border-blue-400"
									placeholder="16 digit NIK"
									disabled={submitting}
								/>
							</label>
						{/if}
						<label class="block {roleBaru === 'pembina_eskul' ? 'sm:col-span-2' : ''}">
							<span class="mb-1 block text-xs font-medium text-slate-700 dark:text-zinc-300">
								Role
							</span>
							<div class="relative flex items-center">
								<select
									name="type"
									class="h-9 w-full appearance-none truncate rounded-xl border border-[#7e8b9b] bg-white pr-8 pl-3 text-xs font-medium text-slate-900 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:border-blue-400"
									disabled={submitting}
									onchange={(event) => (roleBaru = event.currentTarget.value as typeof roleBaru)}
								>
									{#each roleOpsi as opsi (opsi.value)}
										<option value={opsi.value} selected={roleBaru === opsi.value}>
											{opsi.label}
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
						<label class="block">
							<span class="mb-1 block text-xs font-medium text-slate-700 dark:text-zinc-300">
								Nama Pengguna <span class="text-red-600 dark:text-red-400">*</span>
							</span>
							<input
								name="username"
								type="text"
								class="h-9 w-full rounded-xl border border-[#7e8b9b] bg-white px-3 text-xs text-slate-900 placeholder:text-slate-500 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:placeholder:text-zinc-400 dark:focus:border-blue-400"
								placeholder="Username untuk login"
								required
								disabled={submitting}
							/>
						</label>
						<label class="block">
							<span class="mb-1 block text-xs font-medium text-slate-700 dark:text-zinc-300">
								Kata Sandi <span class="text-red-600 dark:text-red-400">*</span>
							</span>
							<input
								name="password"
								type="password"
								class="h-9 w-full rounded-xl border border-[#7e8b9b] bg-white px-3 text-xs text-slate-900 placeholder:text-slate-500 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:placeholder:text-zinc-400 dark:focus:border-blue-400"
								placeholder="Minimal 8 karakter"
								required
								disabled={submitting}
							/>
						</label>
						{#if isEducatorRole}
							<label class="block">
								<span class="mb-1 block text-xs font-medium text-slate-700 dark:text-zinc-300">
									Kelas
								</span>
								<div class="relative flex items-center">
									<select
										name="kelas_id"
										class="h-9 w-full appearance-none truncate rounded-xl border border-[#7e8b9b] bg-white pr-8 pl-3 text-xs font-medium text-slate-900 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:border-blue-400"
										disabled={submitting}
										onchange={(event) => {
											kelasBaru = event.currentTarget.value;
											mapelBaru = '';
										}}
									>
										<option value="">Tidak ditentukan</option>
										{#each daftarKelas as kelas (kelas.id)}
											<option value={kelas.id} selected={kelasBaru === String(kelas.id)}>
												{kelas.fase ? `${kelas.nama} - ${kelas.fase}` : kelas.nama}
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
							<label class="block">
								<span class="mb-1 block text-xs font-medium text-slate-700 dark:text-zinc-300">
									Mata Pelajaran
								</span>
								<div class="relative flex items-center">
									<select
										name="mata_pelajaran_id"
										class="h-9 w-full appearance-none truncate rounded-xl border border-[#7e8b9b] bg-white pr-8 pl-3 text-xs font-medium text-slate-900 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:border-blue-400"
										disabled={submitting}
										onchange={(event) => (mapelBaru = event.currentTarget.value)}
									>
										<option value="">Tidak ditentukan</option>
										{#each mapelOpsi as mapel (mapel.nama)}
											<option value={mapel.value} selected={mapelBaru === String(mapel.value)}>
												{kelasBaru ? mapel.nama : `${mapel.nama} (${mapel.jumlahKelas} kelas)`}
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
								<span class="mt-1 block text-[11px] text-slate-500 dark:text-zinc-400">
									{kelasBaru
										? 'Mapel dari kelas yang dipilih.'
										: 'Pilih kelas dulu untuk daftar mapel spesifik kelas; tanpa kelas, nama mapel digabung dari semua kelas.'}
								</span>
							</label>
							<label class="block sm:col-span-2">
								<span class="mb-1 block text-xs font-medium text-slate-700 dark:text-zinc-300">
									Level Operator (opsional)
								</span>
								<div class="relative flex items-center">
									<select
										name="operator_level"
										class="h-9 w-full appearance-none truncate rounded-xl border border-[#7e8b9b] bg-white pr-8 pl-3 text-xs font-medium text-slate-900 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:border-blue-400"
										disabled={submitting}
									>
										<option value="">Tidak ada</option>
										<option value="admin">Admin (akses operator penuh)</option>
										<option value="kepala_sekolah">Kepala Sekolah (tanpa fitur global)</option>
									</select>
									<span
										aria-hidden="true"
										class="pointer-events-none absolute right-2.5 flex items-center text-slate-500 dark:text-zinc-400"
									>
										<Icon name="down" class="h-3.5 w-3.5" />
									</span>
								</div>
								<span class="mt-1 block text-[11px] text-slate-500 dark:text-zinc-400">
									Beri akses operator kepada guru tanpa mengubah peran utamanya.
								</span>
							</label>
						{/if}
					</div>

					<div
						class="mt-5 flex items-center justify-end gap-2 border-t border-slate-200 pt-3 dark:border-zinc-800"
					>
						<button
							type="button"
							class="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl border border-[#7e8b9b] bg-white px-3.5 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-50 disabled:opacity-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800"
							onclick={() => (tambahTerbuka = false)}
							disabled={submitting}
						>
							<Icon name="close" class="h-4 w-4" />
							Batal
						</button>
						<button
							type="submit"
							class="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl bg-blue-600 px-4 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
							disabled={submitting || invalid}
						>
							{#if submitting}
								<span class="loading loading-spinner loading-xs"></span>
							{:else}
								<Icon name="save" class="h-4 w-4" />
							{/if}
							Simpan Akun
						</button>
					</div>
				{/snippet}
			</FormEnhance>
		</div>
		<div class="modal-backdrop bg-transparent">
			<button type="button" onclick={() => (tambahTerbuka = false)}>close</button>
		</div>
	</dialog>
{/if}

{#if resetTarget}
	<dialog class="modal bg-slate-950/45 backdrop-blur-[2px]" open onclose={tutupResetAkun}>
		<div
			class="modal-box max-w-md rounded-2xl border border-slate-200/80 bg-white p-5 text-slate-900 shadow-2xl dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-100"
		>
			<div class="mb-3 border-b border-slate-100 pb-3 dark:border-zinc-800">
				<h3 class="flex items-center gap-2 text-base font-bold text-slate-900 dark:text-zinc-100">
					<Icon name="key" class="h-4 w-4 text-amber-600 dark:text-amber-400" />
					{resetTarget.jenisReset === 'umum' ? 'Reset Akun Pengguna' : 'Reset Kata Sandi Guru'}
				</h3>
				<p class="mt-1 text-xs text-slate-600 dark:text-zinc-400">
					<strong class="text-slate-800 dark:text-zinc-200">{resetTarget.nama}</strong>
					(@{resetTarget.username})
				</p>
			</div>

			<FormEnhance
				action="?/resetAkun"
				showToast={false}
				onsuccess={handleSimpan}
				onfailure={handleGagalHapus}
			>
				{#snippet children({ submitting })}
					<input type="hidden" name="id" value={resetTarget?.id ?? ''} />
					<div class="space-y-3.5 text-xs">
						{#if resetTarget?.jenisReset === 'tanpa-niy'}
							<p class="text-sm text-amber-800 dark:text-amber-300">
								Lengkapi NIY di profil guru sebelum mereset kata sandi.
							</p>
						{:else if resetTarget?.jenisReset === 'niy'}
							<input type="hidden" name="mode" value="niy" />
							<p class="text-sm leading-relaxed">
								NIY berlaku untuk <strong>satu kali masuk</strong> tanpa batas waktu. Guru memasukkan
								angka NIY tanpa spasi, lalu wajib membuat kata sandi baru.
							</p>
							<p class="leading-relaxed text-amber-800 dark:text-amber-300">
								NIY tercetak di rapor. Minta guru segera masuk setelah reset. Pastikan guru sudah
								menyimpan pekerjaannya karena reset akan mengakhiri semua sesi akun ini.
							</p>
						{:else}
							<div>
								<span class="mb-1.5 block font-semibold text-slate-700 dark:text-zinc-300">
									Kata sandi setelah direset
								</span>
								<div class="space-y-2">
									<label
										class="flex cursor-pointer items-center gap-2.5 rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2 dark:border-zinc-800 dark:bg-zinc-800/50"
									>
										<input
											type="radio"
											name="mode"
											value="random"
											class="radio radio-xs"
											checked={resetMode === 'random'}
											onchange={() => (resetMode = 'random')}
											disabled={submitting}
										/>
										<span>Buat kata sandi acak sementara</span>
									</label>
									<label
										class="flex cursor-pointer items-center gap-2.5 rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2 dark:border-zinc-800 dark:bg-zinc-800/50"
									>
										<input
											type="radio"
											name="mode"
											value="custom"
											class="radio radio-xs"
											checked={resetMode === 'custom'}
											onchange={() => (resetMode = 'custom')}
											disabled={submitting}
										/>
										<span>Atur kata sandi baru secara manual</span>
									</label>
								</div>
								{#if resetMode === 'custom'}
									<input
										type="password"
										autocomplete="new-password"
										name="password_baru"
										bind:value={resetPasswordBaru}
										required
										disabled={submitting}
										placeholder="Minimal 8 karakter (huruf dan angka)"
										class="mt-2 h-9 w-full rounded-xl border border-[#7e8b9b] bg-white px-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
									/>
								{/if}
							</div>

							<div
								class="space-y-2 rounded-xl border border-slate-200/80 bg-slate-50/60 p-3 dark:border-zinc-800 dark:bg-zinc-800/40"
							>
								<p class="text-slate-700 dark:text-zinc-300">
									Kata sandi sementara wajib diganti saat login berikutnya.
								</p>

								<input type="hidden" name="reset_izin" value={resetIzinBawaan ? 'ya' : 'tidak'} />
								<label class="flex cursor-pointer items-start gap-2">
									<input
										type="checkbox"
										class="checkbox checkbox-xs mt-0.5"
										bind:checked={resetIzinBawaan}
										disabled={submitting}
									/>
									<span class="text-slate-700 dark:text-zinc-300">
										Kembalikan hak akses (izin) ke bawaan peran
									</span>
								</label>
							</div>

							<p class="text-[11px] leading-relaxed text-amber-800 dark:text-amber-300">
								Semua sesi login aktif pada akun ini akan langsung dikeluarkan.
							</p>
						{/if}
					</div>

					<div
						class="mt-5 flex items-center justify-end gap-2 border-t border-slate-200 pt-3 dark:border-zinc-800"
					>
						<button
							type="button"
							class="inline-flex h-9 items-center justify-center rounded-xl border border-[#7e8b9b] bg-white px-3.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
							onclick={tutupResetAkun}
							disabled={submitting}
						>
							Batal
						</button>
						<button
							type="submit"
							class="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl bg-amber-600 px-4 text-xs font-semibold text-white shadow-sm hover:bg-amber-700 disabled:opacity-50"
							disabled={submitting ||
								resetTarget?.jenisReset === 'tanpa-niy' ||
								(resetMode === 'custom' && !resetPasswordBaru.trim())}
							aria-disabled={submitting ||
								resetTarget?.jenisReset === 'tanpa-niy' ||
								(resetMode === 'custom' && !resetPasswordBaru.trim())}
						>
							{#if submitting}
								<span class="loading loading-spinner loading-xs"></span>
								Mereset...
							{:else}
								<Icon name="key" class="h-3.5 w-3.5" />
								{resetTarget?.jenisReset === 'umum' ? 'Reset Akun' : 'Reset dengan NIY'}
							{/if}
						</button>
					</div>
				{/snippet}
			</FormEnhance>
		</div>
		<div class="modal-backdrop bg-transparent">
			<button type="button" onclick={tutupResetAkun}>close</button>
		</div>
	</dialog>
{/if}

{#if resetMassalTerbuka}
	<dialog
		class="modal bg-slate-950/45 backdrop-blur-[2px]"
		open
		onclose={() => (resetMassalTerbuka = false)}
	>
		<div
			class="modal-box max-w-md rounded-2xl border border-slate-200/80 bg-white p-5 text-slate-900 shadow-2xl dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-100"
		>
			<div class="mb-3 border-b border-slate-100 pb-3 dark:border-zinc-800">
				<h3 class="flex items-center gap-2 text-base font-bold text-slate-900 dark:text-zinc-100">
					<Icon name="key" class="h-4 w-4 text-amber-600 dark:text-amber-400" />
					Reset {terpilih.length} Akun Terpilih
				</h3>
				<div class="mt-2 space-y-2 text-sm leading-relaxed">
					{#if jumlahNiy}
						<p>
							<strong>{jumlahNiy} guru</strong> bisa masuk sekali dengan NIY masing-masing tanpa batas
							waktu. Setelah masuk, guru wajib membuat kata sandi baru. Karena NIY tercetak di rapor,
							minta guru segera masuk setelah reset.
						</p>
					{/if}
					{#if jumlahUmum}
						<p>{jumlahUmum} akun selain guru akan mendapat kata sandi acak sementara.</p>
					{/if}
					{#if tanpaNiy.length}
						<p class="text-amber-800 dark:text-amber-300">
							NIY belum valid. Akun yang dilewati meliputi {tanpaNiy
								.map((row) => row.nama)
								.join(', ')}.
						</p>
					{/if}
					{#if terpilih.length > targetMassal.length}
						<p>Akun yang sedang Anda gunakan akan dilewati.</p>
					{/if}
				</div>
			</div>

			<FormEnhance
				action="?/resetMassal"
				showToast={false}
				onsuccess={handleSimpan}
				onfailure={handleGagalHapus}
			>
				{#snippet children({ submitting })}
					<input type="hidden" name="ids" value={JSON.stringify(terpilih)} />
					<div
						class="space-y-2 rounded-xl border border-slate-200/80 bg-slate-50/60 p-3 text-xs dark:border-zinc-800 dark:bg-zinc-800/40"
					>
						<p class="text-slate-700 dark:text-zinc-300">
							Reset akan mengakhiri sesi aktif. Pengguna wajib membuat kata sandi baru saat masuk.
						</p>

						{#if jumlahUmum && !jumlahNiy}
							<input
								type="hidden"
								name="reset_izin"
								value={resetMassalIzinBawaan ? 'ya' : 'tidak'}
							/>
							<label class="flex cursor-pointer items-start gap-2">
								<input
									type="checkbox"
									class="checkbox checkbox-xs mt-0.5"
									bind:checked={resetMassalIzinBawaan}
									disabled={submitting}
								/>
								<span class="text-slate-700 dark:text-zinc-300">
									Kembalikan hak akses (izin) ke bawaan peran
								</span>
							</label>
						{/if}
					</div>

					<div
						class="mt-5 flex items-center justify-end gap-2 border-t border-slate-200 pt-3 dark:border-zinc-800"
					>
						<button
							type="button"
							class="inline-flex h-9 items-center justify-center rounded-xl border border-[#7e8b9b] bg-white px-3.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
							onclick={() => (resetMassalTerbuka = false)}
							disabled={submitting}
						>
							Batal
						</button>
						<button
							type="submit"
							class="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl bg-amber-600 px-4 text-xs font-semibold text-white shadow-sm hover:bg-amber-700 disabled:opacity-50"
							disabled={submitting || !jumlahReset}
							aria-disabled={submitting || !jumlahReset}
						>
							{#if submitting}
								<span class="loading loading-spinner loading-xs"></span>
								Mereset...
							{:else}
								<Icon name="key" class="h-3.5 w-3.5" />
								Reset {jumlahReset} Akun{jumlahNiy && !jumlahUmum ? ' dengan NIY' : ''}
							{/if}
						</button>
					</div>
				{/snippet}
			</FormEnhance>
		</div>
		<div class="modal-backdrop bg-transparent">
			<button type="button" onclick={() => (resetMassalTerbuka = false)}>close</button>
		</div>
	</dialog>
{/if}

<PenggunaModals />
