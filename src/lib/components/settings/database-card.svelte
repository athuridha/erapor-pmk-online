<script lang="ts">
	import Icon from '$lib/components/icon.svelte';
	import { showModal } from '$lib/components/global-modal.svelte';
	import ImportDatabaseModal from '$lib/components/modals/import-database-modal.svelte';
	import ResetDatabaseModal from '$lib/components/modals/reset-database-modal.svelte';
	import { toast } from '$lib/components/toast.svelte';
	import { browser } from '$app/environment';
	import type {
		BackupConfigOverview,
		BackupTargetName,
		StoredBackupStatus
	} from '$lib/server/db-backup-sync';

	let {
		isCloudD1 = false,
		cloudBackup = null
	}: {
		isCloudD1?: boolean;
		cloudBackup?: {
			config: BackupConfigOverview;
			status: StoredBackupStatus;
		} | null;
	} = $props();

	let downloadingBackup = $state(false);
	let syncingTarget = $state<'all' | BackupTargetName | null>(null);
	let liveStatusOverride = $state<StoredBackupStatus | null>(null);

	const activeStatus = $derived(liveStatusOverride ?? cloudBackup?.status ?? null);
	const backupConfig = $derived(cloudBackup?.config ?? null);

	const canRunTurso = $derived(Boolean(backupConfig?.targets.turso.configured));
	const canRunD1 = $derived(Boolean(backupConfig?.targets.d1.configured));
	const canRunAny = $derived(canRunTurso || canRunD1);

	function formatTimeWib(iso: string | null | undefined): string {
		if (!iso) return 'Belum pernah dijalankan';
		const d = new Date(iso);
		if (Number.isNaN(d.getTime())) return iso;
		return (
			new Intl.DateTimeFormat('id-ID', {
				timeZone: 'Asia/Jakarta',
				day: '2-digit',
				month: 'short',
				year: 'numeric',
				hour: '2-digit',
				minute: '2-digit'
			}).format(d) + ' WIB'
		);
	}

	async function handleCloudBackupSync(target: 'all' | BackupTargetName) {
		if (!browser || syncingTarget) return;
		syncingTarget = target;
		try {
			const res = await fetch('/api/database/backup-sync', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ target })
			});
			const payload = (await res.json().catch(() => null)) as {
				summary?: { ok?: boolean; durationMs?: number };
				status?: StoredBackupStatus;
				message?: string;
			} | null;

			if (!res.ok && res.status !== 207) {
				toast({
					message: payload?.message || 'Gagal menjalankan backup database.',
					type: 'error'
				});
				return;
			}

			if (payload?.status) {
				liveStatusOverride = payload.status;
			}
			const secs = ((payload?.summary?.durationMs ?? 0) / 1000).toFixed(1);
			if (payload?.summary?.ok) {
				toast({
					message: `Backup database selesai dalam ${secs} detik.`,
					type: 'success'
				});
			} else {
				toast({
					message: 'Backup selesai sebagian. Periksa detail status masing-masing target.',
					type: 'warning'
				});
			}
		} catch (err) {
			console.error(err);
			toast({ message: 'Terjadi gangguan jaringan saat menjalankan backup.', type: 'error' });
		} finally {
			syncingTarget = null;
		}
	}

	async function handleBackupDownload() {
		if (!browser || downloadingBackup) return;
		downloadingBackup = true;

		try {
			const response = await fetch('/api/database/backup');
			if (!response.ok) {
				const errorText = (await response.text()) || 'Gagal mengunduh backup database.';
				toast({ message: errorText, type: 'error' });
				return;
			}

			const blob = await response.blob();
			let filename = 'erapor-pmk-backup.sqlite3';
			const disposition = response.headers.get('content-disposition');
			const matched = disposition?.match(/filename="?([^";]+)"?/i);
			if (matched?.[1]) {
				filename = matched[1];
			} else {
				const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
				filename = `erapor-pmk-backup-${timestamp}.sqlite3`;
			}

			const blobUrl = URL.createObjectURL(blob);
			const anchor = document.createElement('a');
			document.body.appendChild(anchor);
			anchor.href = blobUrl;
			anchor.download = filename;
			anchor.click();
			document.body.removeChild(anchor);
			URL.revokeObjectURL(blobUrl);
			toast({ message: 'Backup database berhasil diunduh.', type: 'success' });
		} catch (error) {
			console.error(error);
			toast({ message: 'Gagal mengunduh backup database.', type: 'error' });
		} finally {
			downloadingBackup = false;
		}
	}

	function handleImportDatabase() {
		showModal({
			title: 'Import Database',
			body: ImportDatabaseModal,
			dismissible: true
		});
	}

	function handleResetDatabase() {
		showModal({
			title: 'Reset Data',
			body: ResetDatabaseModal,
			dismissible: true
		});
	}
</script>

<section
	class="rounded-2xl border border-slate-200/85 bg-white p-4 shadow-[0_2px_10px_-4px_rgba(15,23,42,0.06)] sm:p-5 dark:border-zinc-800 dark:bg-zinc-900"
>
	<header
		class="mb-4 flex flex-wrap items-start justify-between gap-2 border-b border-slate-200 pb-3 dark:border-zinc-800"
	>
		<div>
			<h2 class="text-base font-bold text-slate-900 dark:text-zinc-100">
				Database &amp; Cadangan Harian
			</h2>
			<p class="mt-0.5 text-xs text-slate-600 dark:text-zinc-400">
				Sinkronisasi otomatis setiap hari ke Turso Cloud (02:00 WIB) dan Cloudflare D1 (02:10 WIB).
			</p>
		</div>
		{#if backupConfig?.primaryHost}
			<span
				class="rounded-full bg-slate-100 px-2.5 py-1 font-mono text-[11px] font-semibold text-slate-700 dark:bg-zinc-800 dark:text-zinc-300"
			>
				Utama: {backupConfig.primaryHost}
			</span>
		{/if}
	</header>

	{#if backupConfig}
		<div class="grid grid-cols-1 gap-3 md:grid-cols-2">
			{#each [{ key: 'turso' as const, label: 'Turso Cloud', schedule: '02:00 WIB', cfg: backupConfig.targets.turso, last: activeStatus?.lastByTarget?.turso ?? null }, { key: 'd1' as const, label: 'Cloudflare D1', schedule: '02:10 WIB', cfg: backupConfig.targets.d1, last: activeStatus?.lastByTarget?.d1 ?? null }] as item (item.key)}
				<div
					class="rounded-xl border border-slate-200/80 bg-slate-50/75 p-3.5 dark:border-zinc-800 dark:bg-zinc-950/50"
				>
					<div class="flex items-start justify-between gap-2">
						<div class="min-w-0">
							<h3 class="text-xs font-bold text-slate-900 dark:text-zinc-100">{item.label}</h3>
							<p class="mt-0.5 truncate font-mono text-[11px] text-slate-600 dark:text-zinc-400">
								{item.cfg.host || 'Belum dikonfigurasi'}
							</p>
						</div>
						{#if !item.cfg.configured}
							<span
								class="shrink-0 rounded-full bg-slate-200 px-2 py-0.5 text-[11px] font-semibold text-slate-700 dark:bg-zinc-800 dark:text-zinc-300"
							>
								Belum aktif
							</span>
						{:else if item.last?.ok}
							<span
								class="shrink-0 rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200"
							>
								Berhasil
							</span>
						{:else if item.last && !item.last.ok}
							<span
								class="shrink-0 rounded-full bg-rose-50 px-2 py-0.5 text-[11px] font-semibold text-rose-800 dark:bg-rose-950/60 dark:text-rose-200"
							>
								Gagal
							</span>
						{:else}
							<span
								class="shrink-0 rounded-full bg-blue-50 px-2 py-0.5 text-[11px] font-semibold text-blue-800 dark:bg-blue-950/60 dark:text-blue-200"
							>
								Siap ({item.schedule})
							</span>
						{/if}
					</div>

					{#if !item.cfg.configured && item.cfg.reason}
						<p class="mt-2 text-[11px] text-slate-600 dark:text-zinc-400">{item.cfg.reason}</p>
					{:else if item.last}
						<div
							class="mt-2.5 space-y-1 text-[11px] text-slate-600 tabular-nums dark:text-zinc-400"
						>
							<p>
								Terakhir: <strong class="text-slate-800 dark:text-zinc-200"
									>{formatTimeWib(item.last.finishedAt)}</strong
								>
							</p>
							<p>
								{item.last.syncedTables} tabel diperbarui, {item.last.unchangedTables} tetap &bull;
								{item.last.rowsWritten} baris ditulis &bull; {(item.last.durationMs / 1000).toFixed(
									1
								)} dtk
							</p>
							{#if item.last.error}
								<p class="font-medium text-rose-700 dark:text-rose-300">{item.last.error}</p>
							{/if}
							{#if item.last.warnings?.length}
								<p class="text-amber-800 dark:text-amber-200">{item.last.warnings[0]}</p>
							{/if}
						</div>
					{:else}
						<p class="mt-2.5 text-[11px] text-slate-600 dark:text-zinc-400">
							Belum pernah dijalankan. Jadwal otomatis harian pukul {item.schedule}.
						</p>
					{/if}
				</div>
			{/each}
		</div>

		<div class="mt-3.5 flex flex-wrap items-center gap-2">
			<button
				type="button"
				onclick={() => handleCloudBackupSync('all')}
				disabled={!canRunAny || syncingTarget !== null}
				aria-disabled={!canRunAny || syncingTarget !== null}
				aria-busy={syncingTarget === 'all'}
				class="inline-flex min-h-10 items-center justify-center gap-1.5 rounded-xl bg-[#2563eb] px-4 text-xs font-semibold text-white transition-colors hover:bg-[#1d4ed8] disabled:cursor-not-allowed disabled:opacity-50"
			>
				{#if syncingTarget === 'all'}
					<span
						class="h-3.5 w-3.5 animate-spin rounded-full border-2 border-white border-t-transparent"
						aria-hidden="true"
					></span>
					<span>Menyinkronkan...</span>
				{:else}
					<Icon name="database" class="h-3.5 w-3.5" />
					<span>Backup Semua Sekarang</span>
				{/if}
			</button>

			<button
				type="button"
				onclick={() => handleCloudBackupSync('turso')}
				disabled={!canRunTurso || syncingTarget !== null}
				aria-disabled={!canRunTurso || syncingTarget !== null}
				aria-busy={syncingTarget === 'turso'}
				class="inline-flex min-h-10 items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800"
			>
				<span>{syncingTarget === 'turso' ? 'Menyinkronkan Turso...' : 'Backup ke Turso'}</span>
			</button>

			<button
				type="button"
				onclick={() => handleCloudBackupSync('d1')}
				disabled={!canRunD1 || syncingTarget !== null}
				aria-disabled={!canRunD1 || syncingTarget !== null}
				aria-busy={syncingTarget === 'd1'}
				class="inline-flex min-h-10 items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800"
			>
				<span>{syncingTarget === 'd1' ? 'Menyinkronkan D1...' : 'Backup ke D1'}</span>
			</button>
		</div>

		{#if activeStatus?.history && activeStatus.history.length > 0}
			<div class="mt-4 border-t border-slate-200/80 pt-3 dark:border-zinc-800">
				<p class="text-xs font-semibold text-slate-700 dark:text-zinc-300">
					Riwayat Backup Terakhir
				</p>
				<ul class="mt-2 space-y-1.5">
					{#each activeStatus.history.slice(0, 5) as h (h.runId)}
						<li
							class="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-50 px-3 py-1.5 text-[11px] text-slate-700 tabular-nums dark:bg-zinc-950/60 dark:text-zinc-300"
						>
							<div class="flex items-center gap-2">
								<span
									class="h-2 w-2 rounded-full {h.ok
										? 'bg-emerald-600 dark:bg-emerald-400'
										: 'bg-rose-600 dark:bg-rose-400'}"
									aria-hidden="true"
								></span>
								<span class="font-medium">{formatTimeWib(h.finishedAt)}</span>
								<span
									class="rounded bg-slate-200/80 px-1.5 py-0.5 text-[10px] font-semibold uppercase dark:bg-zinc-800"
								>
									{h.trigger === 'cron' ? 'Otomatis' : h.trigger === 'cli' ? 'CLI' : 'Manual'}
								</span>
								<span class="text-slate-600 dark:text-zinc-400">
									{h.targets.map((t) => (t === 'd1' ? 'D1' : 'Turso')).join(' + ')}
								</span>
							</div>
							<span class="text-slate-600 dark:text-zinc-400">
								{h.rowsWritten} baris &bull; {(h.durationMs / 1000).toFixed(1)} dtk
							</span>
						</li>
					{/each}
				</ul>
			</div>
		{/if}
	{/if}

	{#if !isCloudD1}
		<div class={backupConfig ? 'mt-5 border-t border-slate-200 pt-4 dark:border-zinc-800' : ''}>
			{#if backupConfig}
				<p class="mb-2.5 text-xs font-semibold text-slate-700 dark:text-zinc-300">
					Pengelolaan Berkas SQLite Lokal
				</p>
			{/if}
			<div class="grid grid-cols-1 gap-2 sm:grid-cols-3">
				<button
					type="button"
					class="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-xl border border-blue-200 bg-blue-50 px-3.5 text-xs font-semibold text-blue-800 transition-colors hover:bg-blue-100 disabled:cursor-not-allowed disabled:opacity-50 dark:border-blue-900/60 dark:bg-blue-950/50 dark:text-blue-200 dark:hover:bg-blue-950"
					onclick={handleBackupDownload}
					disabled={downloadingBackup}
					aria-busy={downloadingBackup}
				>
					{#if downloadingBackup}
						<span class="loading loading-spinner loading-sm"></span>
					{:else}
						<Icon name="database" class="h-4 w-4" />
					{/if}
					<span>{downloadingBackup ? 'Mengunduh...' : 'Unduh SQLite'}</span>
				</button>

				<button
					type="button"
					class="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-xl border border-[#7e8b9b] bg-white px-3.5 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800"
					onclick={handleImportDatabase}
				>
					<Icon name="import" class="h-4 w-4" />
					Import Data
				</button>

				<button
					type="button"
					class="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-xl border border-red-300 bg-red-50 px-3.5 text-xs font-semibold text-red-800 transition-colors hover:bg-red-100 dark:border-red-900/60 dark:bg-red-950/50 dark:text-red-200 dark:hover:bg-red-950/80"
					onclick={handleResetDatabase}
				>
					<Icon name="del" class="h-4 w-4" />
					Reset Data
				</button>
			</div>
			<p class="mt-3 text-xs text-slate-600 dark:text-zinc-400">
				Reset Data mengosongkan seluruh isi database lokal dan mengembalikan aplikasi ke kondisi
				awal.
			</p>
		</div>
	{/if}
</section>
