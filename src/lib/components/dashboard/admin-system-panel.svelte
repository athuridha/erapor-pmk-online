<script lang="ts">
	import { browser } from '$app/environment';
	import Icon from '$lib/components/icon.svelte';
	import { showModal } from '$lib/components/global-modal.svelte';
	import ImportDatabaseModal from '$lib/components/modals/import-database-modal.svelte';
	import { toast } from '$lib/components/toast.svelte';
	import type {
		BackupConfigOverview,
		BackupTargetName,
		StoredBackupStatus
	} from '$lib/server/db-backup-sync';

	let {
		cloudBackup,
		kunciNilai,
		aiConfigured = false,
		appVersion = '1.0.0',
		isCloudD1 = false,
		isFullAdmin = false
	}: {
		cloudBackup: {
			config: BackupConfigOverview;
			status: StoredBackupStatus;
		};
		kunciNilai: {
			terkunci: number;
			totalMapel: number;
		};
		aiConfigured?: boolean;
		appVersion?: string;
		isCloudD1?: boolean;
		isFullAdmin?: boolean;
	} = $props();

	let syncing = $state(false);
	let downloadingBackup = $state(false);
	let syncError = $state<string | null>(null);
	let liveStatusOverride = $state<StoredBackupStatus | null>(null);

	const activeStatus = $derived(liveStatusOverride ?? cloudBackup.status);
	const backupConfig = $derived(cloudBackup.config);
	const canRunAny = $derived(
		Boolean(backupConfig.targets.turso.configured || backupConfig.targets.d1.configured)
	);

	function formatTimeWib(iso: string | null | undefined): string {
		if (!iso) return 'Belum pernah dijalankan';
		const d = new Date(iso);
		if (Number.isNaN(d.getTime())) return iso;
		return (
			new Intl.DateTimeFormat('id-ID', {
				timeZone: 'Asia/Jakarta',
				day: '2-digit',
				month: 'short',
				hour: '2-digit',
				minute: '2-digit'
			}).format(d) + ' WIB'
		);
	}

	async function handleSyncNow() {
		if (!browser || syncing) return;
		syncing = true;
		syncError = null;
		try {
			const res = await fetch('/api/database/backup-sync', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ target: 'all' })
			});
			const payload = (await res.json().catch(() => null)) as {
				summary?: { ok?: boolean; durationMs?: number };
				status?: StoredBackupStatus;
				message?: string;
			} | null;

			if (!res.ok && res.status !== 207) {
				const msg = payload?.message || 'Gagal menjalankan sinkronisasi cadangan database.';
				syncError = msg;
				toast(msg, 'error');
				return;
			}

			if (payload?.status) {
				liveStatusOverride = payload.status;
			}
			const secs = ((payload?.summary?.durationMs ?? 0) / 1000).toFixed(1);
			if (payload?.summary?.ok) {
				toast(`Cadangan database selesai dalam ${secs} detik.`, 'success');
			} else {
				syncError = 'Sinkronisasi selesai sebagian. Periksa detail target di halaman Pengaturan.';
				toast(syncError, 'warning');
			}
		} catch (err) {
			console.error(err);
			syncError = 'Terjadi gangguan jaringan saat menyinkronkan database.';
			toast(syncError, 'error');
		} finally {
			syncing = false;
		}
	}

	async function handleBackupDownload() {
		if (!browser || downloadingBackup) return;
		downloadingBackup = true;
		try {
			const response = await fetch('/api/database/backup');
			if (!response.ok) {
				const errorText = (await response.text()) || 'Gagal mengunduh cadangan database.';
				toast(errorText, 'error');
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
			toast('Cadangan database berhasil diunduh.', 'success');
		} catch (error) {
			console.error(error);
			toast('Gagal mengunduh cadangan database.', 'error');
		} finally {
			downloadingBackup = false;
		}
	}

	function handleImport() {
		showModal({
			title: 'Import Database',
			body: ImportDatabaseModal,
			dismissible: true
		});
	}

	const targets = $derived([
		{
			key: 'turso' as BackupTargetName,
			label: 'Turso Cloud',
			schedule: '02:00 WIB',
			cfg: backupConfig.targets.turso,
			last: activeStatus.lastByTarget?.turso ?? null
		},
		{
			key: 'd1' as BackupTargetName,
			label: 'Cloudflare D1',
			schedule: '02:10 WIB',
			cfg: backupConfig.targets.d1,
			last: activeStatus.lastByTarget?.d1 ?? null
		}
	]);
</script>

<section
	class="overflow-hidden rounded-2xl border border-slate-200/85 bg-white shadow-[0_2px_10px_-4px_rgba(15,23,42,0.06)] dark:border-zinc-800 dark:bg-zinc-900"
>
	<div
		class="flex items-start justify-between gap-3 border-b border-slate-200/80 px-4 py-4 sm:px-5 dark:border-zinc-800"
	>
		<div class="min-w-0">
			<h2 class="text-base font-bold tracking-tight text-slate-900 dark:text-zinc-100">
				Operasional &amp; Cadangan
			</h2>
			<p class="mt-0.5 text-xs text-slate-600 dark:text-zinc-400">
				Sinkronisasi harian Turso/D1 serta kontrol sistem rapor.
			</p>
		</div>
		<a
			href="/pengaturan#sistem"
			class="inline-flex min-h-11 shrink-0 items-center text-xs font-semibold text-[#2563eb] hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563eb] sm:min-h-6 dark:text-blue-400 dark:focus-visible:outline-blue-400"
		>
			Pengaturan
		</a>
	</div>

	<div class="space-y-3 p-4 sm:p-5">
		<div class="space-y-2">
			{#each targets as item (item.key)}
				<div
					class="rounded-xl border border-slate-200/85 bg-slate-50/75 px-3 py-2.5 dark:border-zinc-800 dark:bg-zinc-950/60"
				>
					<div class="flex items-center justify-between gap-2">
						<div class="min-w-0">
							<p class="text-xs font-bold text-slate-900 dark:text-zinc-100">{item.label}</p>
							<p class="mt-0.5 truncate text-[11px] text-slate-600 tabular-nums dark:text-zinc-400">
								{#if !item.cfg.configured}
									{item.cfg.reason || 'Belum dikonfigurasi'}
								{:else if item.last}
									{formatTimeWib(item.last.finishedAt)} &bull; {item.last.rowsWritten} baris
								{:else}
									Terjadwal harian pukul {item.schedule}
								{/if}
							</p>
						</div>

						{#if !item.cfg.configured}
							<span
								class="shrink-0 rounded-md bg-slate-200 px-2 py-0.5 text-[11px] font-semibold text-slate-700 dark:bg-zinc-800 dark:text-zinc-300"
							>
								Belum aktif
							</span>
						{:else if item.last?.ok}
							<span
								class="shrink-0 rounded-md bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200"
							>
								Berhasil
							</span>
						{:else if item.last && !item.last.ok}
							<span
								class="shrink-0 rounded-md bg-rose-50 px-2 py-0.5 text-[11px] font-semibold text-rose-800 dark:bg-rose-950/60 dark:text-rose-200"
							>
								Gagal
							</span>
						{:else}
							<span
								class="shrink-0 rounded-md bg-blue-50 px-2 py-0.5 text-[11px] font-semibold text-blue-700 dark:bg-blue-950/60 dark:text-blue-200"
							>
								Siap
							</span>
						{/if}
					</div>
					{#if item.last?.error}
						<p class="mt-1.5 text-[11px] font-medium text-rose-800 dark:text-rose-200">
							{item.last.error}
						</p>
					{/if}
				</div>
			{/each}
		</div>

		{#if syncError}
			<p
				role="alert"
				class="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-200"
			>
				{syncError}
			</p>
		{/if}

		{#if isFullAdmin && (canRunAny || !isCloudD1)}
			<div class="space-y-2">
				{#if canRunAny}
					<button
						type="button"
						onclick={handleSyncNow}
						disabled={syncing}
						aria-disabled={syncing}
						aria-busy={syncing}
						class="inline-flex min-h-11 w-full items-center justify-center gap-1.5 rounded-xl bg-[#2563eb] px-3 text-xs font-semibold text-white transition-colors hover:bg-[#1d4ed8] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563eb] disabled:opacity-55 sm:min-h-9 dark:focus-visible:outline-blue-400"
					>
						<span aria-hidden="true"><Icon name="repeat" class="h-3.5 w-3.5" /></span>
						<span>{syncing ? 'Menyinkronkan...' : 'Sinkronkan Sekarang'}</span>
					</button>
				{/if}

				{#if !isCloudD1}
					<div class="grid grid-cols-2 gap-2">
						<button
							type="button"
							onclick={handleBackupDownload}
							disabled={downloadingBackup}
							aria-disabled={downloadingBackup}
							aria-busy={downloadingBackup}
							class="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl border border-[#7e8b9b] bg-white px-3 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563eb] disabled:opacity-55 sm:min-h-9 dark:border-zinc-500 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800 dark:focus-visible:outline-blue-400"
						>
							<span aria-hidden="true"><Icon name="database" class="h-3.5 w-3.5" /></span>
							<span>{downloadingBackup ? 'Mengunduh...' : 'Unduh .sqlite3'}</span>
						</button>
						<button
							type="button"
							onclick={handleImport}
							class="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl border border-[#7e8b9b] bg-white px-3 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563eb] sm:min-h-9 dark:border-zinc-500 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800 dark:focus-visible:outline-blue-400"
						>
							<span aria-hidden="true"><Icon name="import" class="h-3.5 w-3.5" /></span>
							<span>Pulihkan DB</span>
						</button>
					</div>
				{/if}
			</div>
		{/if}
	</div>

	<div
		class="divide-y divide-slate-100 border-t border-slate-200/80 dark:divide-zinc-800 dark:border-zinc-800"
	>
		<a
			href="/kunci-nilai"
			class="flex min-h-11 items-center justify-between gap-3 px-4 py-2.5 text-xs transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[#2563eb] sm:px-5 dark:hover:bg-zinc-800/50 dark:focus-visible:outline-blue-400"
		>
			<span class="font-semibold text-slate-800 dark:text-zinc-200">Kunci Nilai Rapor</span>
			<span class="font-bold text-slate-700 tabular-nums dark:text-zinc-300">
				{kunciNilai.terkunci} / {kunciNilai.totalMapel} mapel
			</span>
		</a>
		<a
			href="/pengaturan#integrasi-ai"
			class="flex min-h-11 items-center justify-between gap-3 px-4 py-2.5 text-xs transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[#2563eb] sm:px-5 dark:hover:bg-zinc-800/50 dark:focus-visible:outline-blue-400"
		>
			<span class="font-semibold text-slate-800 dark:text-zinc-200">Integrasi AI Rapor</span>
			<span
				class="rounded-md px-2 py-0.5 text-[11px] font-semibold {aiConfigured
					? 'bg-emerald-50 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200'
					: 'bg-slate-100 text-slate-700 dark:bg-zinc-800 dark:text-zinc-300'}"
			>
				{aiConfigured ? 'Aktif' : 'Belum diatur'}
			</span>
		</a>
		<a
			href="/pengaturan"
			class="flex min-h-11 items-center justify-between gap-3 px-4 py-2.5 text-xs transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[#2563eb] sm:px-5 dark:hover:bg-zinc-800/50 dark:focus-visible:outline-blue-400"
		>
			<span class="font-semibold text-slate-800 dark:text-zinc-200">Versi Aplikasi</span>
			<span class="font-mono font-semibold text-slate-700 dark:text-zinc-300">v{appVersion}</span>
		</a>
	</div>
</section>
