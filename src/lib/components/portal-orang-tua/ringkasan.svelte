<script lang="ts">
	import Icon from '$lib/components/icon.svelte';
	let {
		targetMode,
		portalUrl,
		lastPublish,
		semester,
		students,
		contacts,
		accounts,
		activeAccounts,
		pendingAccounts,
		links,
		busy,
		onpublish
	}: {
		targetMode: 'libsql' | 'd1' | 'local' | 'unconfigured';
		portalUrl: string;
		lastPublish: string;
		semester: string;
		students: number;
		contacts: number;
		accounts: number;
		activeAccounts: number;
		pendingAccounts: number;
		links: number;
		busy: boolean;
		onpublish: () => void;
	} = $props();
</script>

<section class="portal-summary" aria-labelledby="judul-portal">
	<header class="flex flex-col gap-5 p-5 sm:p-6 xl:flex-row xl:justify-between">
		<div class="min-w-0">
			<div class="flex flex-wrap items-center gap-3">
				<h1
					id="judul-portal"
					class="text-2xl font-bold tracking-tight text-slate-900 dark:text-zinc-100"
				>
					Portal Orang Tua
				</h1>
				<span
					class="connection-badge"
					class:ready={targetMode === 'libsql' || targetMode === 'd1'}
					class:local={targetMode === 'local'}
					>{targetMode === 'unconfigured'
						? 'Belum terhubung'
						: targetMode === 'local'
							? 'Mode lokal'
							: 'Portal siap'}</span
				>
			</div>
			<p class="mt-2 max-w-2xl text-sm leading-relaxed text-slate-500 dark:text-zinc-400">
				Kelola akses orang tua dan bagikan perkembangan belajar siswa.
			</p>
			<p class="mt-2 flex items-center gap-1.5 text-xs text-slate-400 dark:text-zinc-500">
				<Icon name="calendar" class="h-3.5 w-3.5" />{semester}
			</p>
		</div>
		<div class="flex shrink-0 flex-wrap items-center gap-2">
			<a href={portalUrl} target="_blank" rel="noreferrer" class="portal-button"
				><Icon name="export" class="h-4 w-4" /> Buka portal</a
			><button
				type="button"
				class="portal-button primary"
				onclick={onpublish}
				disabled={busy}
				aria-disabled={busy}><Icon name="telegram" class="h-4 w-4" /> Publikasikan data</button
			>
		</div>
	</header>
	<div
		class="flex flex-wrap items-center justify-between gap-2 border-y border-slate-200 bg-slate-50/60 px-5 py-3 text-xs text-slate-500 sm:px-6 dark:border-zinc-800 dark:bg-zinc-800/30 dark:text-zinc-400"
	>
		<p>
			Publikasi terakhir: <span class="font-medium text-slate-700 tabular-nums dark:text-zinc-300"
				>{lastPublish}</span
			>
		</p>
		<span>Nilai · Presensi · Jadwal · Catatan wali kelas</span>
	</div>
	{#if targetMode === 'unconfigured'}<div
			role="status"
			class="mx-5 mt-5 flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs leading-relaxed text-amber-900 sm:mx-6 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200"
		>
			<Icon name="info" class="h-4 w-4 shrink-0" />
			<p>
				<strong>Koneksi portal belum disiapkan.</strong> Akun tetap dapat dibuat dan daftar akses dapat
				diunduh. Atur koneksi portal melalui pengelola server sebelum memublikasikan data.
			</p>
		</div>{/if}
	<dl class="summary-strip" aria-label="Ringkasan portal orang tua">
		<div>
			<dt>Siswa aktif</dt>
			<dd>{students}</dd>
			<p>pada semester terpilih</p>
		</div>
		<div>
			<dt>Kontak wali</dt>
			<dd>{contacts}</dd>
			<p>nomor HP terdata</p>
		</div>
		<div>
			<dt>Akun orang tua</dt>
			<dd>{accounts}</dd>
			<p>
				{activeAccounts} aktif{pendingAccounts ? ` · ${pendingAccounts} belum dipublikasikan` : ''}
			</p>
		</div>
		<div>
			<dt>Siswa terhubung</dt>
			<dd>{links}</dd>
			<p>satu akun dapat memuat kakak-adik</p>
		</div>
	</dl>
</section>

<style>
	.portal-summary {
		border: 1px solid var(--color-slate-200);
		border-radius: 1rem;
		background: white;
		box-shadow: 0 2px 8px rgb(15 23 42 / 0.025);
	}
	.connection-badge {
		display: inline-flex;
		align-items: center;
		gap: 0.375rem;
		border: 1px solid var(--color-amber-200);
		border-radius: 0.375rem;
		padding: 0.25rem 0.5rem;
		background: var(--color-amber-50);
		color: var(--color-amber-700);
		font-size: 0.6875rem;
		font-weight: 500;
	}
	.connection-badge::before {
		content: '';
		width: 0.375rem;
		height: 0.375rem;
		border-radius: 50%;
		background: currentColor;
	}
	.connection-badge.ready {
		border-color: var(--color-emerald-200);
		background: var(--color-emerald-50);
		color: var(--color-emerald-700);
	}
	.connection-badge.local {
		border-color: var(--color-blue-200);
		background: var(--color-blue-50);
		color: var(--color-blue-700);
	}
	.portal-button {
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
	.portal-button:hover {
		background: var(--color-slate-50);
	}
	.portal-button.primary {
		border-color: var(--color-blue-600);
		background: var(--color-blue-600);
		color: white;
	}
	.portal-button.primary:hover {
		background: var(--color-blue-700);
	}
	.portal-button:disabled {
		opacity: 0.5;
		cursor: not-allowed;
	}
	.portal-button:focus-visible {
		outline: 2px solid var(--color-blue-500);
		outline-offset: 3px;
	}
	.summary-strip {
		display: grid;
		grid-template-columns: repeat(4, minmax(0, 1fr));
		padding-block: 1.5rem;
	}
	.summary-strip > div {
		padding-inline: 1.5rem;
	}
	.summary-strip > div + div {
		border-left: 1px solid var(--color-slate-200);
	}
	.summary-strip dt {
		color: var(--color-slate-500);
		font-size: 0.75rem;
	}
	.summary-strip dd {
		margin-block: 0.375rem;
		color: var(--color-slate-900);
		font-size: 1.75rem;
		font-weight: 600;
		font-variant-numeric: tabular-nums;
		line-height: 1.2;
	}
	.summary-strip p {
		color: var(--color-slate-400);
		font-size: 0.6875rem;
		line-height: 1.5;
	}
	:global([data-theme='dark']) .portal-summary {
		border-color: var(--color-zinc-800);
		background: var(--color-zinc-900);
	}
	:global([data-theme='dark']) .connection-badge {
		border-color: var(--color-amber-900);
		background: var(--color-amber-950);
		color: var(--color-amber-300);
	}
	:global([data-theme='dark']) .connection-badge.ready {
		border-color: var(--color-emerald-900);
		background: var(--color-emerald-950);
		color: var(--color-emerald-300);
	}
	:global([data-theme='dark']) .connection-badge.local {
		border-color: var(--color-blue-900);
		background: var(--color-blue-950);
		color: var(--color-blue-300);
	}
	:global([data-theme='dark']) .portal-button {
		border-color: var(--color-zinc-700);
		background: var(--color-zinc-900);
		color: var(--color-zinc-200);
	}
	:global([data-theme='dark']) .portal-button:hover {
		background: var(--color-zinc-800);
	}
	:global([data-theme='dark']) .portal-button.primary {
		border-color: var(--color-blue-600);
		background: var(--color-blue-600);
		color: white;
	}
	:global([data-theme='dark']) .portal-button.primary:hover {
		background: var(--color-blue-700);
	}
	:global([data-theme='dark']) .summary-strip > div + div {
		border-color: var(--color-zinc-800);
	}
	:global([data-theme='dark']) .summary-strip dt {
		color: var(--color-zinc-400);
	}
	:global([data-theme='dark']) .summary-strip dd {
		color: var(--color-zinc-100);
	}
	:global([data-theme='dark']) .summary-strip p {
		color: var(--color-zinc-500);
	}
	@media (max-width: 639px) {
		.portal-button {
			min-height: 2.75rem;
		}
		.summary-strip {
			grid-template-columns: repeat(2, minmax(0, 1fr));
			padding-block: 0.5rem;
		}
		.summary-strip > div {
			padding: 1rem 1.25rem;
		}
		.summary-strip > div + div {
			border: 0;
		}
		.summary-strip dd {
			font-size: 1.5rem;
		}
	}
</style>
