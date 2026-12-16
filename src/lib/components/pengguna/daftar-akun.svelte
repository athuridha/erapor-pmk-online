<script module lang="ts">
	export type BarisAkun = {
		id: number;
		nama: string;
		role: string;
		rawType: string;
		operatorLevel?: string | null;
		username: string;
		pegawaiId?: number | null;
		bisaHapus: boolean;
		bisaReset?: boolean;
		jenisReset: 'niy' | 'tanpa-niy' | 'umum';
		nik: string | null;
		nik_username: string;
		kelasDiampu: string | null;
		waliKelas: string | null;
		mapel: string | null;
		ekskulDibina?: string | null;
		izin: number;
		dibuat: string | null;
	};
</script>

<script lang="ts">
	import Icon from '$lib/components/icon.svelte';
	import FormEnhance from '$lib/components/form-enhance.svelte';
	import { modalRoute } from '$lib/utils';
	import { selectAll, semuaTerpilih, toggleId } from '$lib/utils/bulk-select';
	import { buildPageNumbers, OPSI_BARIS_PER_HALAMAN } from '$lib/utils/pagination';

	type ActionOutcome = { data?: Record<string, unknown> };
	type Props = {
		baris: BarisAkun[];
		kelompok: string;
		deskripsi: string;
		total: number;
		totalHalaman: number;
		perHalaman: number;
		halaman: number;
		pencarian?: string;
		terpilih?: number[];
		oncari: (value: string) => void;
		onhalaman: (value: number) => void;
		onjumlah: (value: number) => void;
		ontambah: () => void;
		onimpor: () => void;
		onreset: (row: BarisAkun) => void;
		onresetmassal: () => void;
		onsimpan: (result: ActionOutcome) => void;
		ongagal: (result: ActionOutcome) => void;
	};

	let {
		baris,
		kelompok,
		deskripsi,
		total,
		totalHalaman,
		perHalaman,
		halaman,
		pencarian = $bindable(''),
		terpilih = $bindable([]),
		oncari,
		onhalaman,
		onjumlah,
		ontambah,
		onimpor,
		onreset,
		onresetmassal,
		onsimpan,
		ongagal
	}: Props = $props();

	let aksiTerbuka = $state<number | null>(null);
	let hapusId = $state<number | null>(null);
	let hapusMassal = $state(false);
	const navigasi = [
		{ key: 'semua', label: 'Semua pengguna', href: '/master-data/pengguna' },
		{ key: 'guru', label: 'Guru', href: '/master-data/pengguna/guru' },
		{ key: 'operator', label: 'Operator', href: '/master-data/pengguna/operator' },
		{ key: 'pembina-eskul', label: 'Pembina Eskul', href: '/master-data/pengguna/pembina-eskul' }
	];
	const idsHalaman = $derived(baris.filter((row) => row.bisaHapus).map((row) => row.id));
	const nomorHalaman = $derived(buildPageNumbers(halaman, totalHalaman));
	const awal = $derived(total === 0 ? 0 : (halaman - 1) * perHalaman + 1);
	const akhir = $derived((halaman - 1) * perHalaman + baris.length);

	function tutupAksi() {
		aksiTerbuka = null;
		hapusId = null;
	}

	function pindahHalaman(value: number) {
		tutupAksi();
		terpilih = [];
		hapusMassal = false;
		onhalaman(value);
	}

	function selesai(result: ActionOutcome) {
		tutupAksi();
		hapusMassal = false;
		onsimpan(result);
	}

	function formatTanggal(value: string | null) {
		if (!value) return '—';
		const date = new Date(value);
		return Number.isNaN(date.getTime())
			? value
			: new Intl.DateTimeFormat('id-ID', {
					day: 'numeric',
					month: 'short',
					year: 'numeric'
				}).format(date);
	}

	function inisial(nama: string) {
		return nama
			.trim()
			.split(/\s+/)
			.slice(0, 2)
			.map((word) => word[0])
			.join('')
			.toUpperCase();
	}

	function peran(row: BarisAkun) {
		const labels = row.role.split(' + ');
		if (row.operatorLevel) {
			labels.push(row.operatorLevel === 'kepala_sekolah' ? 'Kepala Sekolah' : 'Admin');
		}
		return [...new Set(labels)];
	}
</script>

<svelte:window
	onclick={(event) => {
		if (event.target instanceof Element && !event.target.closest('[data-account-actions]')) {
			tutupAksi();
		}
	}}
	onkeydown={(event) => {
		if (event.key === 'Escape' && aksiTerbuka !== null) {
			document.getElementById(`aksi-akun-${aksiTerbuka}`)?.focus();
			tutupAksi();
		}
	}}
/>

<section class="account-panel" aria-labelledby="judul-akun">
	<header class="flex flex-col gap-5 p-5 sm:p-6 xl:flex-row xl:items-start xl:justify-between">
		<div class="min-w-0">
			<div class="flex flex-wrap items-center gap-3">
				<h1
					id="judul-akun"
					class="text-2xl font-bold tracking-tight text-slate-900 dark:text-zinc-100"
				>
					Akun Pengguna
				</h1>
				<span
					class="rounded-md bg-slate-100 px-2 py-1 text-xs font-medium text-slate-600 tabular-nums dark:bg-zinc-800 dark:text-zinc-300"
					>{total} akun</span
				>
			</div>
			<p class="mt-2 max-w-2xl text-sm leading-relaxed text-slate-500 dark:text-zinc-400">
				{deskripsi}
			</p>
		</div>
		<div class="flex shrink-0 flex-wrap items-center gap-2">
			{#if kelompok === 'semua' || kelompok === 'guru'}
				<button type="button" class="account-button" onclick={onimpor}>
					<Icon name="import" class="h-4 w-4" /> Impor guru
				</button>
			{/if}
			<button type="button" class="account-button primary" onclick={ontambah}>
				<Icon name="plus" class="h-4 w-4" /> Tambah akun
			</button>
		</div>
	</header>

	<nav class="account-tabs" aria-label="Kelompok pengguna">
		{#each navigasi as item (item.key)}
			<a
				href={item.href}
				aria-current={kelompok === item.key ? 'page' : undefined}
				class:active={kelompok === item.key}>{item.label}</a
			>
		{/each}
	</nav>

	<div class="flex flex-col gap-3 px-5 py-5 sm:flex-row sm:items-center sm:justify-between sm:px-6">
		<form
			class="relative w-full sm:max-w-md"
			onsubmit={(event) => {
				event.preventDefault();
				terpilih = [];
				tutupAksi();
				oncari(pencarian);
			}}
		>
			<label class="sr-only" for="cari-akun">Cari nama, NIY, NIK, atau username</label>
			<span class="pointer-events-none absolute inset-y-0 left-3.5 flex items-center text-slate-400"
				><Icon name="search" class="h-4 w-4" /></span
			>
			<input
				id="cari-akun"
				type="search"
				name="q"
				class="account-search"
				placeholder="Cari nama, NIY, NIK, atau username…"
				autocomplete="off"
				spellcheck="false"
				bind:value={pencarian}
				onchange={() => {
					terpilih = [];
					tutupAksi();
					oncari(pencarian);
				}}
			/>
		</form>
		<div class="flex shrink-0 items-center gap-2 text-xs text-slate-500 dark:text-zinc-400">
			<label for="jumlah-akun">Baris per halaman</label>
			<select
				id="jumlah-akun"
				class="account-select"
				value={perHalaman}
				onchange={(event) => {
					terpilih = [];
					tutupAksi();
					onjumlah(Number(event.currentTarget.value));
				}}
			>
				{#each OPSI_BARIS_PER_HALAMAN as jumlah (jumlah)}<option value={jumlah}>{jumlah}</option
					>{/each}
			</select>
		</div>
	</div>

	{#if terpilih.length}
		<div
			class="mx-5 mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-blue-200 bg-blue-50 px-3 py-2.5 sm:mx-6 dark:border-blue-900 dark:bg-blue-950/30"
		>
			<div class="flex items-center gap-3 text-sm font-medium text-blue-800 dark:text-blue-200">
				<span>{terpilih.length} akun dipilih</span>
				<button
					type="button"
					class="text-xs underline underline-offset-4"
					onclick={() => {
						terpilih = [];
						hapusMassal = false;
					}}>Batalkan</button
				>
			</div>
			<div class="flex flex-wrap items-center gap-2">
				{#if hapusMassal}
					<FormEnhance
						action="?/hapusMassal"
						showToast={false}
						onsuccess={selesai}
						onfailure={ongagal}
					>
						{#snippet children({ submitting })}
							<input type="hidden" name="ids" value={JSON.stringify(terpilih)} />
							<div class="flex flex-wrap items-center gap-2">
								<span class="text-xs text-red-700 dark:text-red-300"
									>Hapus {terpilih.length} akun?</span
								>
								<button
									type="submit"
									class="account-button danger"
									disabled={submitting}
									aria-disabled={submitting}>Ya, hapus</button
								>
								<button type="button" class="account-button" onclick={() => (hapusMassal = false)}
									>Batal</button
								>
							</div>
						{/snippet}
					</FormEnhance>
				{:else}
					<button type="button" class="account-button" onclick={onresetmassal}
						><Icon name="key" class="h-4 w-4" /> Reset akun</button
					>
					<button
						type="button"
						class="account-button danger-quiet"
						onclick={() => (hapusMassal = true)}><Icon name="del" class="h-4 w-4" /> Hapus</button
					>
				{/if}
			</div>
		</div>
	{/if}

	<table class="account-table">
		<caption class="sr-only"
			>Daftar akun pengguna {navigasi
				.find((item) => item.key === kelompok)
				?.label.toLowerCase()}</caption
		>
		<thead>
			<tr>
				<th class="selection-cell" scope="col"
					><input
						type="checkbox"
						class="checkbox checkbox-sm"
						aria-label="Pilih semua akun yang dapat dihapus pada halaman ini"
						checked={semuaTerpilih(idsHalaman, terpilih)}
						indeterminate={idsHalaman.some((id) => terpilih.includes(id)) &&
							!semuaTerpilih(idsHalaman, terpilih)}
						disabled={idsHalaman.length === 0}
						onchange={(event) => {
							terpilih = selectAll(idsHalaman, event.currentTarget.checked);
							hapusMassal = false;
						}}
					/></th
				>
				<th class="identity-cell" scope="col">Pengguna</th>
				<th class="role-cell" scope="col">Peran</th>
				<th class="assignment-cell" scope="col">Penugasan</th>
				<th class="access-cell" scope="col">Hak akses</th>
				<th class="actions-cell" scope="col"><span class="sr-only">Aksi</span></th>
			</tr>
		</thead>
		<tbody>
			{#each baris as row (row.id)}
				<tr class:selected={terpilih.includes(row.id)}>
					<td class="selection-cell"
						><input
							type="checkbox"
							class="checkbox checkbox-sm"
							aria-label={`Pilih akun ${row.nama}`}
							checked={terpilih.includes(row.id)}
							disabled={!row.bisaHapus}
							title={!row.bisaHapus ? 'Akun utama admin tidak bisa dihapus' : undefined}
							onchange={(event) => {
								terpilih = toggleId(terpilih, row.id, event.currentTarget.checked);
								hapusMassal = false;
							}}
						/></td
					>
					<td class="identity-cell">
						<div class="flex items-start gap-3">
							<span
								aria-hidden="true"
								class="hidden h-10 w-10 shrink-0 items-center justify-center rounded-full bg-slate-100 text-xs font-semibold text-slate-500 xl:inline-flex dark:bg-zinc-800 dark:text-zinc-300"
								>{inisial(row.nama)}</span
							>
							<div class="min-w-0">
								<a
									href={`/pengguna/${row.id}`}
									class="font-semibold text-slate-900 hover:text-blue-600 hover:underline dark:text-zinc-100 dark:hover:text-blue-400"
									>{row.nama}</a
								>
								<div class="mt-1 break-all text-xs text-slate-500 dark:text-zinc-400">
									@{row.username}
								</div>
								{#if row.nik}<div
										class="mt-1 break-all font-mono text-[11px] text-slate-500 dark:text-zinc-400"
									>
										NIK {row.nik}
									</div>
								{:else if row.rawType === 'pembina_eskul'}<div
										class="mt-1 text-[11px] text-slate-400 dark:text-zinc-500"
									>
										Pembina eksternal
									</div>
								{:else}<div class="mt-1 text-[11px] text-slate-400 dark:text-zinc-500">
										NIK belum diisi
									</div>{/if}
							</div>
						</div>
					</td>
					<td class="role-cell" data-label="Peran">
						<div class="flex flex-wrap gap-1.5">
							{#each peran(row) as role (role)}<span
									class="role-badge"
									class:operator={role === 'Admin' || role === 'Kepala Sekolah'}>{role}</span
								>{/each}
						</div>
					</td>
					<td class="assignment-cell" data-label="Penugasan">
						<div class="space-y-1.5 text-xs leading-relaxed text-slate-600 dark:text-zinc-300">
							{#if row.mapel}<p class="font-medium text-slate-800 dark:text-zinc-200">
									{row.mapel.replace(/,(?!\s)/g, ', ')}
								</p>{/if}
							{#if row.kelasDiampu}<p>
									<span class="text-slate-400 dark:text-zinc-500">Kelas</span>
									{row.kelasDiampu.replace(/,(?!\s)/g, ', ')}
								</p>{/if}
							{#if row.waliKelas}<p>
									<span class="text-slate-400 dark:text-zinc-500">Wali kelas</span>
									{row.waliKelas}
								</p>{/if}
							{#if row.ekskulDibina}<p>
									<span class="text-slate-400 dark:text-zinc-500">Eskul</span>
									{row.ekskulDibina}
								</p>{/if}
							{#if !row.mapel && !row.kelasDiampu && !row.waliKelas && !row.ekskulDibina}<span
									class="text-slate-400 dark:text-zinc-500">Belum ada penugasan</span
								>{/if}
						</div>
					</td>
					<td class="access-cell" data-label="Hak akses"
						><a
							href={`/pengguna/${row.id}`}
							class="text-xs text-slate-600 hover:text-blue-600 hover:underline dark:text-zinc-400 dark:hover:text-blue-400"
							><span class="font-semibold text-slate-800 tabular-nums dark:text-zinc-200"
								>{row.izin}</span
							> izin</a
						></td
					>
					<td class="actions-cell">
						<div class="flex items-center justify-end gap-1.5">
							<a class="manage-button" href={`/pengguna/${row.id}`}>Kelola</a>
							<div
								class="relative"
								role="group"
								aria-label={`Aksi akun ${row.nama}`}
								data-account-actions
								onfocusout={(event) => {
									if (!event.currentTarget.contains(event.relatedTarget as Node | null))
										tutupAksi();
								}}
							>
								<button
									id={`aksi-akun-${row.id}`}
									type="button"
									class="more-button"
									aria-label={`Aksi lainnya untuk ${row.nama}`}
									aria-expanded={aksiTerbuka === row.id}
									aria-controls={aksiTerbuka === row.id ? `menu-akun-${row.id}` : undefined}
									onclick={() => {
										hapusId = null;
										aksiTerbuka = aksiTerbuka === row.id ? null : row.id;
									}}><Icon name="more-vertical" class="h-4 w-4" /></button
								>
								{#if aksiTerbuka === row.id}
									<div id={`menu-akun-${row.id}`} class="account-menu">
										<div
											class="border-b border-slate-100 px-3 py-2.5 text-[11px] text-slate-500 dark:border-zinc-800 dark:text-zinc-400"
										>
											Dibuat {formatTanggal(row.dibuat)}
										</div>
										{#if hapusId === row.id}
											<FormEnhance
												action="?/hapus"
												showToast={false}
												onsuccess={selesai}
												onfailure={ongagal}
											>
												{#snippet children({ submitting })}
													<input type="hidden" name="id" value={row.id} />
													<div class="p-3">
														<p
															class="mb-3 text-xs leading-relaxed text-slate-600 dark:text-zinc-300"
														>
															Hapus akun <strong class="break-all">{row.nama}</strong>?
														</p>
														<div class="flex gap-2">
															<button
																type="submit"
																class="account-button danger"
																disabled={submitting}
																aria-disabled={submitting}>Ya, hapus</button
															><button
																type="button"
																class="account-button"
																onclick={() => (hapusId = null)}>Batal</button
															>
														</div>
													</div>
												{/snippet}
											</FormEnhance>
										{:else}
											<div class="p-1">
												{#if row.pegawaiId}<a
														href={`/master-data/pegawai/${row.pegawaiId}`}
														use:modalRoute={'profil-guru'}
														onclick={tutupAksi}><Icon name="edit" class="h-4 w-4" /> Profil guru</a
													>
												{:else}<a href={`/pengguna/form/${row.id}`} onclick={tutupAksi}
														><Icon name="edit" class="h-4 w-4" /> Ubah akun</a
													>{/if}
												<button
													type="button"
													disabled={row.bisaReset === false}
													aria-disabled={row.bisaReset === false}
													title={row.bisaReset === false
														? 'Tidak dapat mereset akun yang sedang dipakai login'
														: 'Reset akun dan kata sandi'}
													onclick={() => {
														tutupAksi();
														onreset(row);
													}}><Icon name="key" class="h-4 w-4" /> Reset akun</button
												>
												<button
													type="button"
													class="delete-action"
													disabled={!row.bisaHapus}
													aria-disabled={!row.bisaHapus}
													title={!row.bisaHapus
														? 'Akun utama admin tidak bisa dihapus'
														: 'Hapus akun'}
													onclick={() => (hapusId = row.id)}
													><Icon name="del" class="h-4 w-4" /> Hapus akun</button
												>
											</div>
										{/if}
									</div>
								{/if}
							</div>
						</div>
					</td>
				</tr>
			{:else}
				<tr class="empty-row"
					><td colspan="6"
						><div class="flex flex-col items-center px-5 py-16 text-center">
							<span
								class="mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-slate-100 text-slate-400 dark:bg-zinc-800"
								><Icon name={pencarian.trim() ? 'search' : 'users'} class="h-6 w-6" /></span
							>
							<p class="font-semibold text-slate-800 dark:text-zinc-200">
								{pencarian.trim() ? 'Pengguna tidak ditemukan' : 'Belum ada akun pengguna'}
							</p>
							<p class="mt-2 max-w-xs text-sm text-slate-500 dark:text-zinc-400">
								{pencarian.trim()
									? 'Coba nama, NIK, atau username yang lain.'
									: 'Tambahkan akun untuk mulai mengelola pengguna dalam kelompok ini.'}
							</p>
						</div></td
					></tr
				>
			{/each}
		</tbody>
	</table>

	<footer
		class="flex flex-col gap-3 border-t border-slate-200 px-5 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6 dark:border-zinc-800"
	>
		<p class="text-xs text-slate-500 tabular-nums dark:text-zinc-400">
			Menampilkan <span class="font-medium text-slate-700 dark:text-zinc-300">{awal}–{akhir}</span>
			dari {total} akun
		</p>
		{#if totalHalaman > 1}<nav
				class="flex flex-wrap items-center gap-1"
				aria-label="Halaman daftar pengguna"
			>
				<button
					type="button"
					class="page-button"
					aria-label="Halaman sebelumnya"
					disabled={halaman <= 1}
					aria-disabled={halaman <= 1}
					onclick={() => pindahHalaman(halaman - 1)}>‹</button
				>{#each nomorHalaman as nomor, index (index)}{#if nomor === '…'}<span
							class="px-1 text-slate-400">…</span
						>{:else}<button
							type="button"
							class="page-button"
							class:current={nomor === halaman}
							aria-label={`Halaman ${nomor}`}
							aria-current={nomor === halaman ? 'page' : undefined}
							onclick={() => pindahHalaman(nomor)}>{nomor}</button
						>{/if}{/each}<button
					type="button"
					class="page-button"
					aria-label="Halaman berikutnya"
					disabled={halaman >= totalHalaman}
					aria-disabled={halaman >= totalHalaman}
					onclick={() => pindahHalaman(halaman + 1)}>›</button
				>
			</nav>{/if}
	</footer>
</section>

<style>
	.account-panel {
		border: 1px solid var(--color-slate-200);
		border-radius: 1rem;
		background: white;
		box-shadow: 0 2px 8px rgb(15 23 42 / 0.025);
		color: var(--color-slate-700);
	}
	.account-button {
		display: inline-flex;
		min-height: 2.5rem;
		align-items: center;
		justify-content: center;
		gap: 0.5rem;
		padding: 0.5rem 0.875rem;
		border: 1px solid var(--color-slate-200);
		border-radius: 0.5rem;
		background: white;
		color: var(--color-slate-700);
		font-size: 0.75rem;
		font-weight: 600;
		cursor: pointer;
		transition:
			background 150ms,
			border-color 150ms;
	}
	.account-button:hover {
		background: var(--color-slate-50);
		border-color: var(--color-slate-300);
	}
	.account-button.primary {
		border-color: var(--color-blue-600);
		background: var(--color-blue-600);
		color: white;
	}
	.account-button.primary:hover {
		background: var(--color-blue-700);
	}
	.account-button.danger {
		border-color: var(--color-red-600);
		background: var(--color-red-600);
		color: white;
	}
	.account-button.danger:hover {
		background: var(--color-red-700);
	}
	.account-button.danger-quiet {
		color: var(--color-red-600);
	}
	.account-button:disabled,
	.more-button:disabled,
	.page-button:disabled {
		opacity: 0.4;
		cursor: not-allowed;
	}
	.account-tabs {
		display: flex;
		gap: 1.5rem;
		overflow-x: auto;
		padding: 0 1.5rem;
		border-bottom: 1px solid var(--color-slate-200);
	}
	.account-tabs a {
		flex-shrink: 0;
		padding: 0.875rem 0;
		border-bottom: 2px solid transparent;
		color: var(--color-slate-500);
		font-size: 0.8125rem;
		font-weight: 500;
		white-space: nowrap;
		transition:
			color 150ms,
			border-color 150ms;
	}
	.account-tabs a:hover {
		color: var(--color-slate-900);
	}
	.account-tabs a.active {
		color: var(--color-blue-600);
		border-color: var(--color-blue-600);
		font-weight: 600;
	}
	.account-search,
	.account-select {
		min-height: 2.5rem;
		border: 1px solid var(--color-slate-200);
		border-radius: 0.5rem;
		background: white;
		color: var(--color-slate-900);
		font-size: 0.8125rem;
	}
	.account-search {
		width: 100%;
		padding: 0.5rem 0.875rem 0.5rem 2.5rem;
	}
	.account-search::placeholder {
		color: var(--color-slate-400);
	}
	.account-select {
		padding: 0.5rem;
	}
	.account-panel :is(button, a, input, select):focus-visible {
		outline: 2px solid var(--color-blue-500);
		outline-offset: 3px;
	}
	.account-table {
		width: 100%;
		table-layout: fixed;
		border-collapse: collapse;
		font-size: 0.8125rem;
	}
	.account-table th {
		border-block: 1px solid var(--color-slate-200);
		background: var(--color-slate-50);
		padding: 0.75rem;
		text-align: left;
		font-size: 0.6875rem;
		font-weight: 600;
		color: var(--color-slate-500);
	}
	.account-table td {
		padding: 1rem 0.75rem;
		vertical-align: top;
		overflow-wrap: anywhere;
	}
	.account-table tbody tr + tr {
		border-top: 1px solid var(--color-slate-100);
	}
	.account-table tbody tr {
		transition: background 150ms;
	}
	.account-table tbody tr:hover {
		background: var(--color-slate-50);
	}
	.account-table tbody tr.selected {
		background: var(--color-blue-50);
	}
	.account-table .selection-cell {
		width: 3rem;
		padding-left: 1.5rem;
		padding-right: 0.5rem;
	}
	.account-table .identity-cell {
		width: 29%;
	}
	.account-table .role-cell {
		width: 17%;
	}
	.account-table .access-cell {
		width: 5.5rem;
	}
	.account-table .actions-cell {
		width: 10rem;
		padding-right: 1.5rem;
	}
	.role-badge {
		display: inline-flex;
		border: 1px solid var(--color-slate-200);
		border-radius: 0.375rem;
		background: var(--color-slate-50);
		padding: 0.125rem 0.5rem;
		font-size: 0.6875rem;
		line-height: 1.5;
		color: var(--color-slate-600);
	}
	.role-badge.operator {
		border-color: var(--color-blue-100);
		background: var(--color-blue-50);
		color: var(--color-blue-700);
	}
	.manage-button {
		display: inline-flex;
		flex-shrink: 0;
		min-height: 2.25rem;
		align-items: center;
		justify-content: center;
		padding: 0.375rem 0.75rem;
		border: 1px solid var(--color-slate-200);
		border-radius: 0.5rem;
		background: white;
		color: var(--color-slate-700);
		font-size: 0.75rem;
		font-weight: 500;
		white-space: nowrap;
	}
	.manage-button:hover {
		border-color: var(--color-blue-200);
		color: var(--color-blue-600);
		background: var(--color-blue-50);
	}
	.more-button {
		display: inline-flex;
		flex-shrink: 0;
		width: 2.25rem;
		height: 2.25rem;
		align-items: center;
		justify-content: center;
		border-radius: 0.5rem;
		color: var(--color-slate-400);
		cursor: pointer;
	}
	.actions-cell [data-account-actions] {
		flex-shrink: 0;
	}
	.more-button:hover,
	.more-button[aria-expanded='true'] {
		color: var(--color-slate-700);
		background: var(--color-slate-100);
	}
	.account-menu {
		position: absolute;
		top: calc(100% + 0.375rem);
		right: 0;
		z-index: 20;
		width: 14rem;
		border: 1px solid var(--color-slate-200);
		border-radius: 0.75rem;
		background: white;
		box-shadow: 0 12px 30px rgb(15 23 42 / 0.12);
	}
	.account-menu :is(a, button):not(.account-button) {
		display: flex;
		width: 100%;
		min-height: 2.5rem;
		align-items: center;
		gap: 0.625rem;
		border-radius: 0.375rem;
		padding: 0.625rem 0.75rem;
		text-align: left;
		font-size: 0.75rem;
		color: var(--color-slate-600);
		cursor: pointer;
	}
	.account-menu :is(a, button):not(.account-button):hover {
		background: var(--color-slate-50);
	}
	.account-menu button.delete-action {
		color: var(--color-red-600);
	}
	.account-menu button:disabled {
		opacity: 0.4;
		cursor: not-allowed;
	}
	.page-button {
		display: inline-flex;
		min-width: 2.25rem;
		min-height: 2.25rem;
		align-items: center;
		justify-content: center;
		border: 1px solid transparent;
		border-radius: 0.5rem;
		color: var(--color-slate-500);
		font-size: 0.75rem;
		cursor: pointer;
	}
	.page-button:hover {
		background: var(--color-slate-100);
	}
	.page-button.current {
		border-color: var(--color-blue-200);
		background: var(--color-blue-50);
		color: var(--color-blue-700);
		font-weight: 600;
	}
	:global([data-theme='dark']) .account-panel {
		border-color: var(--color-zinc-800);
		background: var(--color-zinc-900);
		color: var(--color-zinc-300);
	}
	:global([data-theme='dark'])
		:is(.account-button, .account-search, .account-select, .manage-button, .account-menu) {
		border-color: var(--color-zinc-700);
		background: var(--color-zinc-900);
		color: var(--color-zinc-200);
	}
	:global([data-theme='dark']) .account-button.primary {
		border-color: var(--color-blue-600);
		background: var(--color-blue-600);
		color: white;
	}
	:global([data-theme='dark']) .account-button.primary:hover {
		background: var(--color-blue-700);
	}
	:global([data-theme='dark']) .account-button.danger {
		border-color: var(--color-red-600);
		background: var(--color-red-600);
		color: white;
	}
	:global([data-theme='dark']) .account-button.danger-quiet {
		color: var(--color-red-400);
	}
	:global([data-theme='dark']) .account-tabs {
		border-color: var(--color-zinc-800);
	}
	:global([data-theme='dark']) .account-tabs a {
		color: var(--color-zinc-400);
	}
	:global([data-theme='dark']) .account-tabs a:hover {
		color: var(--color-zinc-100);
	}
	:global([data-theme='dark']) .account-tabs a.active {
		color: var(--color-blue-400);
		border-color: var(--color-blue-400);
	}
	:global([data-theme='dark']) .account-table th {
		border-color: var(--color-zinc-800);
		background: var(--color-zinc-800);
		color: var(--color-zinc-400);
	}
	:global([data-theme='dark']) .account-table tbody tr + tr {
		border-color: var(--color-zinc-800);
	}
	:global([data-theme='dark']) .account-table tbody tr:hover {
		background: rgb(39 39 42 / 0.5);
	}
	:global([data-theme='dark']) .account-table tbody tr.selected {
		background: rgb(23 37 84 / 0.35);
	}
	:global([data-theme='dark']) .role-badge {
		border-color: var(--color-zinc-700);
		background: var(--color-zinc-800);
		color: var(--color-zinc-300);
	}
	:global([data-theme='dark']) .role-badge.operator {
		border-color: var(--color-blue-900);
		background: var(--color-blue-950);
		color: var(--color-blue-300);
	}
	:global([data-theme='dark']) .account-menu :is(a, button):not(.account-button) {
		color: var(--color-zinc-300);
	}
	:global([data-theme='dark']) .account-menu button.delete-action {
		color: var(--color-red-400);
	}
	:global([data-theme='dark']) :is(.account-button, .manage-button, .more-button):hover,
	:global([data-theme='dark']) .more-button[aria-expanded='true'],
	:global([data-theme='dark']) .account-menu :is(a, button):not(.account-button):hover,
	:global([data-theme='dark']) .page-button:hover {
		background: var(--color-zinc-800);
		color: var(--color-zinc-100);
	}
	:global([data-theme='dark']) .page-button.current {
		border-color: var(--color-blue-900);
		background: var(--color-blue-950);
		color: var(--color-blue-300);
	}
	@media (max-width: 1023px) {
		.account-table,
		.account-table tbody {
			display: block;
		}
		.account-table thead {
			display: none;
		}
		.account-table tbody tr:not(.empty-row) {
			display: grid;
			grid-template-columns: 1.25rem minmax(0, 1fr) auto;
			column-gap: 0.875rem;
			row-gap: 0.875rem;
			padding: 1.25rem 1.5rem;
			border-top: 1px solid var(--color-slate-100);
		}
		.account-table td {
			display: block;
			padding: 0;
			width: auto !important;
		}
		.account-table .selection-cell {
			grid-column: 1;
			grid-row: 1;
			padding: 0.125rem 0 0;
		}
		.account-table .identity-cell {
			grid-column: 2;
			grid-row: 1;
		}
		.account-table .actions-cell {
			grid-column: 3;
			grid-row: 1;
			padding: 0;
		}
		.account-table :is(.role-cell, .assignment-cell, .access-cell) {
			grid-column: 2 / -1;
			display: grid;
			grid-template-columns: 5rem minmax(0, 1fr);
			gap: 0.5rem;
		}
		.account-table td[data-label]::before {
			content: attr(data-label);
			padding-top: 0.125rem;
			color: var(--color-slate-400);
			font-size: 0.6875rem;
		}
		:global([data-theme='dark']) .account-table tbody tr:not(.empty-row) {
			border-color: var(--color-zinc-800);
		}
	}
	@media (max-width: 639px) {
		.account-tabs {
			gap: 1.25rem;
			padding-inline: 1.25rem;
		}
		.account-button {
			min-height: 2.75rem;
		}
		.account-table tbody tr:not(.empty-row) {
			column-gap: 0.75rem;
			padding: 1.25rem;
		}
		.manage-button {
			min-height: 2.75rem;
			padding-inline: 0.625rem;
		}
		.more-button {
			width: 2.75rem;
			height: 2.75rem;
		}
		.account-table .actions-cell > div {
			gap: 0;
		}
		.account-table :is(.role-cell, .assignment-cell, .access-cell) {
			grid-template-columns: 4.5rem minmax(0, 1fr);
		}
		.page-button {
			min-height: 2.75rem;
			min-width: 2.75rem;
		}
	}
</style>
