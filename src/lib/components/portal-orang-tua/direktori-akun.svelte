<script lang="ts">
	import { formatNamaPeserta } from '$lib/nama-peserta';
	import { enhance } from '$app/forms';
	import type { SubmitFunction } from '@sveltejs/kit';
	import Icon from '$lib/components/icon.svelte';
	import { buildPageNumbers } from '$lib/utils/pagination';
	import type { ParentAccount } from './types';
	let {
		accounts,
		busy,
		ontrack,
		ontambah,
		onreset,
		onhapus
	}: {
		accounts: ParentAccount[];
		busy: string | null;
		ontrack: (key: string) => SubmitFunction;
		ontambah: () => void;
		onreset: (account: ParentAccount) => void;
		onhapus: (account: ParentAccount) => void;
	} = $props();
	let pencarian = $state('');
	let status = $state('semua');
	let halaman = $state(1);
	let aksiTerbuka = $state<number | null>(null);
	const perHalaman = 20;
	const totalAktif = $derived(accounts.filter((account) => account.isActive).length);
	const totalMenunggu = $derived(
		accounts.filter((account) => account.isActive && !account.lastPublishedAt).length
	);
	const tersaring = $derived(
		accounts.filter((account) => {
			if (status === 'aktif' && !account.isActive) return false;
			if (status === 'nonaktif' && account.isActive) return false;
			if (status === 'belum_publikasi' && (!account.isActive || account.lastPublishedAt))
				return false;
			const q = pencarian.trim().toLowerCase();
			return (
				!q ||
				`${account.nama} ${account.telepon}`.toLowerCase().includes(q) ||
				account.children.some((child) =>
					`${child.nama} ${child.nis} ${child.kelas} ${child.jurusanKode ?? ''} ${child.jurusanNama ?? ''}`
						.toLowerCase()
						.includes(q)
				)
			);
		})
	);
	const totalHalaman = $derived(Math.max(1, Math.ceil(tersaring.length / perHalaman)));
	const halamanAktif = $derived(Math.min(halaman, totalHalaman));
	const baris = $derived(
		tersaring.slice((halamanAktif - 1) * perHalaman, halamanAktif * perHalaman)
	);
	const nomorHalaman = $derived(buildPageNumbers(halamanAktif, totalHalaman));

	function formatDate(value: string) {
		const date = new Date(value);
		return Number.isNaN(date.getTime())
			? value
			: new Intl.DateTimeFormat('id-ID', { dateStyle: 'medium', timeStyle: 'short' }).format(date);
	}
	function resetFilter() {
		pencarian = '';
		status = 'semua';
		halaman = 1;
	}
</script>

<svelte:window
	onclick={(event) => {
		if (event.target instanceof Element && !event.target.closest('[data-parent-actions]'))
			aksiTerbuka = null;
	}}
	onkeydown={(event) => {
		if (event.key === 'Escape' && aksiTerbuka !== null) {
			document.getElementById(`aksi-wali-${aksiTerbuka}`)?.focus();
			aksiTerbuka = null;
		}
	}}
/>

<section class="parent-directory" aria-labelledby="judul-direktori">
	<header class="flex flex-col gap-4 p-5 sm:p-6 xl:flex-row xl:justify-between">
		<div class="min-w-0">
			<h2 id="judul-direktori" class="text-base font-semibold text-slate-900 dark:text-zinc-100">
				Akun orang tua / wali
			</h2>
			<p class="mt-1.5 text-xs leading-relaxed text-slate-500 dark:text-zinc-400">
				Orang tua masuk menggunakan nomor HP wali atau NIS siswa.
			</p>
		</div>
		<div class="flex shrink-0 flex-wrap items-center gap-2">
			<form method="POST" action="?/generate" use:enhance={ontrack('generate')}>
				<button
					type="submit"
					class="directory-button"
					disabled={busy !== null}
					aria-disabled={busy !== null}
					>{#if busy === 'generate'}<span
							class="loading loading-spinner loading-xs"
							aria-hidden="true"
						></span> Memproses…{:else}<Icon name="users" class="h-4 w-4" /> Buat otomatis{/if}</button
				>
			</form>
			<button
				type="button"
				class="directory-button primary"
				onclick={ontambah}
				disabled={busy !== null}
				aria-disabled={busy !== null}><Icon name="plus" class="h-4 w-4" /> Tambah akun</button
			>
		</div>
	</header>
	<div class="flex flex-col gap-3 px-5 pb-5 sm:flex-row sm:items-center sm:justify-between sm:px-6">
		<div class="flex min-w-0 flex-1 flex-col gap-2 sm:flex-row">
			<div class="relative w-full sm:max-w-md">
				<label for="cari-akun-portal" class="sr-only">Cari akun orang tua atau siswa</label><span
					aria-hidden="true"
					class="pointer-events-none absolute inset-y-0 left-3 flex items-center text-slate-400"
					><Icon name="search" class="h-4 w-4" /></span
				><input
					id="cari-akun-portal"
					type="search"
					class="directory-input"
					placeholder="Cari nama, nomor HP, atau NIS siswa…"
					value={pencarian}
					oninput={(event) => {
						pencarian = event.currentTarget.value;
						halaman = 1;
						aksiTerbuka = null;
					}}
				/>
			</div>
			<label class="sr-only" for="status-akun-portal">Filter status akun</label><select
				id="status-akun-portal"
				class="directory-select"
				value={status}
				onchange={(event) => {
					status = event.currentTarget.value;
					halaman = 1;
					aksiTerbuka = null;
				}}
				><option value="semua">Semua status ({accounts.length})</option><option value="aktif"
					>Aktif ({totalAktif})</option
				><option value="nonaktif">Nonaktif ({accounts.length - totalAktif})</option><option
					value="belum_publikasi">Menunggu publikasi ({totalMenunggu})</option
				></select
			>
		</div>
		<a
			class="inline-flex min-h-10 shrink-0 items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-blue-600 hover:underline dark:text-zinc-400 dark:hover:text-blue-400"
			href="/portal-orang-tua/export"><Icon name="download" class="h-4 w-4" /> Unduh daftar akses</a
		>
	</div>

	<table class="parent-table">
		<caption class="sr-only">Daftar akun orang tua, siswa terhubung, dan status publikasi</caption
		><thead
			><tr
				><th scope="col" class="identity-cell">Orang tua / Wali</th><th
					scope="col"
					class="children-cell">Siswa terhubung</th
				><th scope="col" class="status-cell">Status akun</th><th scope="col" class="published-cell"
					>Publikasi terakhir</th
				><th scope="col" class="actions-cell"><span class="sr-only">Aksi akun</span></th></tr
			></thead
		><tbody
			>{#each baris as account (account.id)}<tr>
					<td class="identity-cell"
						><p class="font-semibold text-slate-900 dark:text-zinc-100">{account.nama}</p>
						<p class="mt-1.5 break-all font-mono text-xs text-slate-500 dark:text-zinc-400">
							{account.telepon}
						</p></td
					>
					<td class="children-cell" data-label="Siswa"
						><ul class="space-y-2.5">
							{#each account.children as child (child.muridId)}<li>
									<p class="text-xs font-medium text-slate-700 dark:text-zinc-200">
										{formatNamaPeserta(child.nama)}
									</p>
									<p class="mt-1 text-[11px] leading-relaxed text-slate-400 dark:text-zinc-500">
										{child.kelas || 'Tanpa kelas'} · NIS {child.nis || '—'} · {child.hubungan}
									</p>
								</li>{:else}<li class="text-xs text-amber-700 dark:text-amber-400">
									Belum ada siswa terhubung
								</li>{/each}
						</ul></td
					>
					<td class="status-cell" data-label="Status"
						><div>
							<span class="account-status" class:active={account.isActive}
								>{account.isActive ? 'Aktif' : 'Nonaktif'}</span
							>{#if account.mustChangePassword}<p
									class="mt-1.5 text-[11px] text-slate-400 dark:text-zinc-500"
								>
									Wajib ganti sandi
								</p>{/if}
						</div></td
					>
					<td class="published-cell" data-label="Publikasi"
						><span
							class="text-xs leading-relaxed tabular-nums"
							class:text-slate-500={Boolean(account.lastPublishedAt)}
							class:dark:text-zinc-400={Boolean(account.lastPublishedAt)}
							class:text-amber-700={!account.lastPublishedAt}
							class:dark:text-amber-400={!account.lastPublishedAt}
							>{account.lastPublishedAt
								? formatDate(account.lastPublishedAt)
								: 'Belum dipublikasikan'}</span
						></td
					>
					<td class="actions-cell"
						><div
							class="relative"
							role="group"
							aria-label={`Aksi akun ${account.nama}`}
							data-parent-actions
							onfocusout={(event) => {
								if (!event.currentTarget.contains(event.relatedTarget as Node | null))
									aksiTerbuka = null;
							}}
						>
							<button
								id={`aksi-wali-${account.id}`}
								type="button"
								class="more-button"
								aria-label={`Aksi lainnya untuk ${account.nama}`}
								aria-expanded={aksiTerbuka === account.id}
								aria-controls={aksiTerbuka === account.id ? `menu-wali-${account.id}` : undefined}
								onclick={() => (aksiTerbuka = aksiTerbuka === account.id ? null : account.id)}
								><Icon name="more-vertical" class="h-4 w-4" /></button
							>{#if aksiTerbuka === account.id}<div
									id={`menu-wali-${account.id}`}
									class="parent-menu"
								>
									<button
										type="button"
										disabled={busy !== null}
										aria-disabled={busy !== null}
										onclick={() => {
											aksiTerbuka = null;
											onreset(account);
										}}><Icon name="key" class="h-4 w-4" /> Atur ulang sandi</button
									>
									<form
										method="POST"
										action="?/toggle"
										use:enhance={ontrack(`toggle:${account.id}`)}
									>
										<input type="hidden" name="id" value={account.id} /><label
											for={`status-wali-${account.id}`}
											class="block px-3 pt-2 text-[10px] text-slate-400 dark:text-zinc-500"
											>Ubah status akun</label
										><select
											id={`status-wali-${account.id}`}
											name="status"
											class="menu-status"
											value={account.isActive ? 'aktif' : 'nonaktif'}
											disabled={busy !== null}
											onchange={(event) => {
												if (event.currentTarget.value !== (account.isActive ? 'aktif' : 'nonaktif'))
													event.currentTarget.form?.requestSubmit();
											}}
											><option value="aktif">Aktif</option><option value="nonaktif">Nonaktif</option
											></select
										>
									</form>
									<button
										type="button"
										class="delete-action"
										disabled={busy !== null}
										aria-disabled={busy !== null}
										onclick={() => {
											aksiTerbuka = null;
											onhapus(account);
										}}><Icon name="del" class="h-4 w-4" /> Hapus akun</button
									>
								</div>{/if}
						</div></td
					>
				</tr>{:else}<tr class="empty-row"
					><td colspan="5"
						><div class="flex flex-col items-center px-5 py-16 text-center">
							<span
								class="mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-slate-100 text-slate-400 dark:bg-zinc-800"
								><Icon name={accounts.length ? 'search' : 'users'} class="h-6 w-6" /></span
							>
							<p class="font-semibold text-slate-800 dark:text-zinc-200">
								{accounts.length ? 'Akun tidak ditemukan' : 'Belum ada akun orang tua'}
							</p>
							<p class="mt-2 max-w-sm text-sm leading-relaxed text-slate-500 dark:text-zinc-400">
								{accounts.length
									? 'Coba kata kunci lain atau reset filter pencarian.'
									: 'Buat akun otomatis dari data wali, atau tambahkan akun dan hubungkan dengan siswa.'}
							</p>
							{#if accounts.length}<button
									type="button"
									class="directory-button mt-4"
									onclick={resetFilter}>Reset filter</button
								>{/if}
						</div></td
					></tr
				>{/each}</tbody
		>
	</table>
	<footer
		class="flex flex-col gap-3 border-t border-slate-200 px-5 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6 dark:border-zinc-800"
	>
		<p class="text-xs text-slate-500 tabular-nums dark:text-zinc-400">
			Menampilkan <span class="font-medium text-slate-700 dark:text-zinc-300"
				>{tersaring.length ? (halamanAktif - 1) * perHalaman + 1 : 0}–{Math.min(
					halamanAktif * perHalaman,
					tersaring.length
				)}</span
			>
			dari {tersaring.length} akun
		</p>
		{#if totalHalaman > 1}<nav
				aria-label="Halaman daftar akun"
				class="flex flex-wrap items-center gap-1"
			>
				<button
					type="button"
					class="page-button"
					disabled={halamanAktif <= 1}
					aria-disabled={halamanAktif <= 1}
					aria-label="Halaman sebelumnya"
					onclick={() => {
						halaman = halamanAktif - 1;
						aksiTerbuka = null;
					}}>‹</button
				>{#each nomorHalaman as nomor, index (index)}{#if nomor === '…'}<span
							class="px-1 text-slate-400">…</span
						>{:else}<button
							type="button"
							class="page-button"
							class:current={nomor === halamanAktif}
							aria-current={nomor === halamanAktif ? 'page' : undefined}
							aria-label={`Halaman ${nomor}`}
							onclick={() => {
								halaman = nomor;
								aksiTerbuka = null;
							}}>{nomor}</button
						>{/if}{/each}<button
					type="button"
					class="page-button"
					disabled={halamanAktif >= totalHalaman}
					aria-disabled={halamanAktif >= totalHalaman}
					aria-label="Halaman berikutnya"
					onclick={() => {
						halaman = halamanAktif + 1;
						aksiTerbuka = null;
					}}>›</button
				>
			</nav>{/if}
	</footer>
</section>

<style>
	.parent-directory {
		border: 1px solid var(--color-slate-200);
		border-radius: 1rem;
		background: white;
		box-shadow: 0 2px 8px rgb(15 23 42 / 0.025);
	}
	.directory-button {
		display: inline-flex;
		min-height: 2.5rem;
		flex-shrink: 0;
		align-items: center;
		justify-content: center;
		gap: 0.5rem;
		border: 1px solid var(--color-slate-200);
		border-radius: 0.5rem;
		padding: 0.5rem 0.875rem;
		background: white;
		color: var(--color-slate-700);
		font-size: 0.75rem;
		font-weight: 600;
		white-space: nowrap;
		cursor: pointer;
	}
	.directory-button:hover {
		background: var(--color-slate-50);
	}
	.directory-button.primary {
		border-color: var(--color-blue-600);
		background: var(--color-blue-600);
		color: white;
	}
	.directory-button.primary:hover {
		background: var(--color-blue-700);
	}
	.directory-input,
	.directory-select {
		min-height: 2.5rem;
		border: 1px solid var(--color-slate-200);
		border-radius: 0.5rem;
		background: white;
		padding: 0.5rem 0.75rem;
		font-size: 0.75rem;
		color: var(--color-slate-700);
	}
	.directory-input {
		width: 100%;
		padding-left: 2.25rem;
	}
	.directory-input::placeholder {
		color: var(--color-slate-400);
	}
	.directory-select {
		max-width: 100%;
	}
	.parent-directory :is(a, button, select, input):focus-visible {
		outline: 2px solid var(--color-blue-500);
		outline-offset: 3px;
	}
	.parent-directory :is(button, select):disabled {
		opacity: 0.5;
		cursor: not-allowed;
	}
	.parent-table {
		width: 100%;
		table-layout: fixed;
		border-collapse: collapse;
		font-size: 0.8125rem;
	}
	.parent-table th {
		border-block: 1px solid var(--color-slate-200);
		padding: 0.75rem;
		background: var(--color-slate-50);
		color: var(--color-slate-500);
		text-align: left;
		font-size: 0.6875rem;
		font-weight: 600;
	}
	.parent-table td {
		padding: 1rem 0.75rem;
		vertical-align: top;
		overflow-wrap: anywhere;
	}
	.parent-table tbody tr + tr {
		border-top: 1px solid var(--color-slate-100);
	}
	.parent-table tbody tr:hover {
		background: var(--color-slate-50);
	}
	.parent-table .identity-cell {
		width: 26%;
		padding-left: 1.5rem;
	}
	.parent-table .children-cell {
		width: 33%;
	}
	.parent-table .status-cell {
		width: 16%;
	}
	.parent-table .actions-cell {
		width: 4.5rem;
		padding-right: 1.5rem;
	}
	.account-status {
		display: inline-flex;
		border: 1px solid var(--color-slate-200);
		border-radius: 0.375rem;
		background: var(--color-slate-100);
		padding: 0.125rem 0.5rem;
		color: var(--color-slate-500);
		font-size: 0.6875rem;
		font-weight: 500;
	}
	.account-status.active {
		border-color: var(--color-emerald-200);
		background: var(--color-emerald-50);
		color: var(--color-emerald-700);
	}
	.more-button {
		display: inline-flex;
		width: 2.25rem;
		height: 2.25rem;
		flex-shrink: 0;
		align-items: center;
		justify-content: center;
		border-radius: 0.5rem;
		color: var(--color-slate-400);
		cursor: pointer;
	}
	.more-button:hover,
	.more-button[aria-expanded='true'] {
		background: var(--color-slate-100);
		color: var(--color-slate-700);
	}
	.parent-menu {
		position: absolute;
		top: calc(100% + 0.375rem);
		right: 0;
		z-index: 20;
		width: 13rem;
		padding: 0.25rem;
		border: 1px solid var(--color-slate-200);
		border-radius: 0.75rem;
		background: white;
		box-shadow: 0 12px 30px rgb(15 23 42 / 0.12);
	}
	.parent-menu button {
		display: flex;
		width: 100%;
		min-height: 2.5rem;
		align-items: center;
		gap: 0.5rem;
		padding: 0.625rem 0.75rem;
		border-radius: 0.375rem;
		color: var(--color-slate-600);
		font-size: 0.75rem;
		cursor: pointer;
	}
	.parent-menu button:hover {
		background: var(--color-slate-50);
	}
	.parent-menu button.delete-action {
		color: var(--color-red-600);
	}
	.menu-status {
		min-height: 2.5rem;
		width: calc(100% - 1.5rem);
		margin: 0.25rem 0.75rem 0.5rem;
		border: 1px solid var(--color-slate-200);
		border-radius: 0.375rem;
		padding: 0.375rem;
		color: var(--color-slate-700);
		font-size: 0.75rem;
	}
	.page-button {
		min-height: 2.25rem;
		min-width: 2.25rem;
		border-radius: 0.5rem;
		color: var(--color-slate-500);
		font-size: 0.75rem;
		cursor: pointer;
	}
	.page-button:hover {
		background: var(--color-slate-100);
	}
	.page-button.current {
		background: var(--color-blue-50);
		color: var(--color-blue-700);
		font-weight: 600;
	}
	:global([data-theme='dark']) .parent-directory {
		border-color: var(--color-zinc-800);
		background: var(--color-zinc-900);
	}
	:global([data-theme='dark'])
		:is(.directory-button, .directory-select, .directory-input, .parent-menu, .menu-status) {
		border-color: var(--color-zinc-700);
		background: var(--color-zinc-900);
		color: var(--color-zinc-200);
	}
	:global([data-theme='dark']) .directory-button:hover {
		background: var(--color-zinc-800);
	}
	:global([data-theme='dark']) .directory-button.primary {
		border-color: var(--color-blue-600);
		background: var(--color-blue-600);
		color: white;
	}
	:global([data-theme='dark']) .directory-button.primary:hover {
		background: var(--color-blue-700);
	}
	:global([data-theme='dark']) .parent-table th {
		border-color: var(--color-zinc-800);
		background: var(--color-zinc-800);
		color: var(--color-zinc-400);
	}
	:global([data-theme='dark']) .parent-table tbody tr + tr {
		border-color: var(--color-zinc-800);
	}
	:global([data-theme='dark']) .parent-table tbody tr:hover {
		background: rgb(39 39 42 / 0.5);
	}
	:global([data-theme='dark']) .account-status {
		border-color: var(--color-zinc-700);
		background: var(--color-zinc-800);
		color: var(--color-zinc-400);
	}
	:global([data-theme='dark']) .account-status.active {
		border-color: var(--color-emerald-900);
		background: var(--color-emerald-950);
		color: var(--color-emerald-300);
	}
	:global([data-theme='dark'])
		:is(
			.more-button:hover,
			.more-button[aria-expanded='true'],
			.parent-menu button:hover,
			.page-button:hover
		) {
		background: var(--color-zinc-800);
		color: var(--color-zinc-100);
	}
	:global([data-theme='dark']) .parent-menu button {
		color: var(--color-zinc-300);
	}
	:global([data-theme='dark']) .parent-menu button.delete-action {
		color: var(--color-red-400);
	}
	:global([data-theme='dark']) .page-button.current {
		background: var(--color-blue-950);
		color: var(--color-blue-300);
	}
	@media (max-width: 1023px) {
		.parent-table,
		.parent-table tbody {
			display: block;
		}
		.parent-table thead {
			display: none;
		}
		.parent-table tbody tr:not(.empty-row) {
			display: grid;
			grid-template-columns: minmax(0, 1fr) auto;
			gap: 1rem;
			border-top: 1px solid var(--color-slate-100);
			padding: 1.25rem 1.5rem;
		}
		.parent-table td {
			display: block;
			padding: 0;
			width: auto !important;
		}
		.parent-table .identity-cell {
			grid-column: 1;
			grid-row: 1;
			padding: 0;
		}
		.parent-table .actions-cell {
			grid-column: 2;
			grid-row: 1;
			padding: 0;
		}
		.parent-table :is(.children-cell, .status-cell, .published-cell) {
			grid-column: 1 / -1;
			display: grid;
			grid-template-columns: 5rem minmax(0, 1fr);
			gap: 0.75rem;
		}
		.parent-table td[data-label]::before {
			content: attr(data-label);
			color: var(--color-slate-400);
			font-size: 0.6875rem;
			padding-top: 0.125rem;
		}
		:global([data-theme='dark']) .parent-table tbody tr:not(.empty-row) {
			border-color: var(--color-zinc-800);
		}
	}
	@media (max-width: 639px) {
		.directory-button,
		.directory-input,
		.directory-select {
			min-height: 2.75rem;
		}
		.more-button {
			min-height: 2.75rem;
			min-width: 2.75rem;
		}
		.parent-table tbody tr:not(.empty-row) {
			padding-inline: 1.25rem;
		}
		.page-button {
			min-width: 2.75rem;
			min-height: 2.75rem;
		}
	}
</style>
