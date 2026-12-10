<script lang="ts">
	import Icon from '$lib/components/icon.svelte';
	import { showModal } from '$lib/components/global-modal.svelte';
	import ImportDatabaseModal from '$lib/components/modals/import-database-modal.svelte';
	import { toast } from '$lib/components/toast.svelte';

	import { page } from '$app/state';
	import { isFullAdmin, isAdminUser, isAuthorizedUser } from '../../../routes/pengguna/permissions';

	let {
		aiConfigured = false
	}: {
		aiConfigured?: boolean;
	} = $props();

	const user = $derived(page.data.user ?? null);
	const isCloudD1 = $derived(Boolean((page.data as { isCloudD1?: boolean } | null)?.isCloudD1));
	const activeModul = $derived(
		(
			page.data as {
				activeModul?: 'admin' | 'wali_kelas' | 'guru' | 'pembina_eskul';
			} | null
		)?.activeModul ??
			(isAdminUser(user)
				? 'admin'
				: user?.type === 'wali_kelas'
					? 'wali_kelas'
					: user?.type === 'pembina_eskul'
						? 'pembina_eskul'
						: 'guru')
	);

	const showLocalDbTools = $derived.by(() => {
		if (isCloudD1 || !isFullAdmin(user)) return false;
		const perms = (user ?? { permissions: [] }).permissions ?? [];
		return (perms as string[]).includes('dashboard_manage');
	});

	type QuickLink = {
		title: string;
		desc: string;
		href: string;
		icon: IconName;
		permission?: UserPermission;
		badge?: string;
		badgeTone?: 'emerald' | 'blue' | 'slate';
	};

	const adminLinks = $derived<QuickLink[]>([
		{
			title: 'Pusat Impor Excel',
			desc: 'Impor murid, guru, mapel, TP-RL, nilai, presensi, catatan, P5, dan PKL',
			href: '/impor',
			icon: 'import',
			permission: 'informasi_umum_sekolah'
		},
		{
			title: 'Kelola Pengguna & Guru',
			desc: 'Atur akun login guru, wali kelas, dan operator sekolah',
			href: '/master-data/pengguna',
			icon: 'users',
			permission: 'user_list'
		},
		{
			title: 'Cetak Dokumen & Rapor',
			desc: 'Pratinjau dan cetak rapor, cover, biodata, dan piagam',
			href: '/cetak',
			icon: 'print',
			permission: 'cetak_dokumen'
		},
		{
			title: 'Pengaturan & Integrasi AI',
			desc: 'Konfigurasi kunci API AI untuk bantuan guru dan wali kelas',
			href: '/pengaturan',
			icon: 'gear',
			badge: aiConfigured ? 'AI Aktif' : 'Belum diatur',
			badgeTone: aiConfigured ? 'emerald' : 'slate'
		}
	]);

	const WALI_QUICK_LINKS: QuickLink[] = [
		{
			title: 'Presensi Murid',
			desc: 'Catat dan pantau kehadiran harian kelas perwalian',
			href: '/presensi-murid',
			icon: 'check-square',
			permission: 'administrasi_absen'
		},
		{
			title: 'Catatan Wali Kelas',
			desc: 'Susun catatan rapor dengan bantuan AI berbasis data murid',
			href: '/catatan-wali-kelas',
			icon: 'sparkles',
			permission: 'administrasi_catatan_wali_kelas',
			badge: 'AI',
			badgeTone: 'blue'
		},
		{
			title: 'Nilai Kokurikuler',
			desc: 'Isi capaian dimensi profil lulusan murid semester ini',
			href: '/asesmen-kokurikuler',
			icon: 'layers',
			permission: 'input_nilai_asesmen_kokurikuler'
		},
		{
			title: 'Legger & Cetak Rapor',
			desc: 'Tinjau rekap legger lalu cetak rapor dan piagam',
			href: '/cetak',
			icon: 'print',
			permission: 'cetak_dokumen'
		}
	];

	const GURU_QUICK_LINKS: QuickLink[] = [
		{
			title: 'Penilaian Mapel',
			desc: 'Input nilai formatif, sumatif, dan asesmen semester',
			href: '/asesmen-sumatif',
			icon: 'pen',
			permission: 'input_nilai_asesmen_sumatif'
		},
		{
			title: 'Jurnal Mengajar',
			desc: 'Catat aktivitas KBM harian dengan draf cepat AI',
			href: '/jurnal-mengajar',
			icon: 'book-open',
			permission: 'administrasi_jurnal_mengajar',
			badge: 'AI',
			badgeTone: 'blue'
		},
		{
			title: 'Presensi Murid',
			desc: 'Isi daftar hadir siswa pada pertemuan mata pelajaran',
			href: '/presensi-murid',
			icon: 'check-square',
			permission: 'administrasi_absen'
		},
		{
			title: 'Cetak Jurnal & Rekap',
			desc: 'Unduh rekap jurnal mengajar dan dokumen cetak PDF',
			href: '/cetak',
			icon: 'print',
			permission: 'cetak_dokumen'
		}
	];

	const PEMBINA_QUICK_LINKS: QuickLink[] = [
		{
			title: 'Input Nilai Ekstrakurikuler',
			desc: 'Isi penilaian atau impor Excel anggota ekskul binaan',
			href: '/nilai-ekstrakurikuler',
			icon: 'check-square',
			permission: 'input_nilai_nilai_ekstrakurikuler'
		},
		{
			title: 'Tujuan Pembelajaran Ekskul',
			desc: 'Susun TP ekstrakurikuler secara manual atau dengan AI',
			href: '/ekstrakurikuler/tp-ekstra',
			icon: 'sparkles',
			permission: 'mata_pelajaran_ekstrakurikuler',
			badge: 'AI',
			badgeTone: 'blue'
		}
	];

	const visibleLinks = $derived.by(() => {
		const source =
			activeModul === 'admin'
				? adminLinks
				: activeModul === 'pembina_eskul'
					? PEMBINA_QUICK_LINKS
					: activeModul === 'wali_kelas'
						? WALI_QUICK_LINKS
						: GURU_QUICK_LINKS;
		return source.filter((item) =>
			item.permission ? isAuthorizedUser([item.permission], user ?? undefined) : true
		);
	});

	let downloadingBackup = $state(false);

	const handleBackupDownload = async () => {
		if (typeof window === 'undefined' || downloadingBackup) return;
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
	};

	const handleImport = () => {
		showModal({
			title: 'Import Database',
			body: ImportDatabaseModal,
			dismissible: true
		});
	};

	function badgeClass(tone?: 'emerald' | 'blue' | 'slate') {
		if (tone === 'emerald') {
			return 'bg-emerald-50 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200';
		}
		if (tone === 'blue') {
			return 'bg-blue-50 text-blue-800 dark:bg-blue-950/60 dark:text-blue-200';
		}
		return 'bg-slate-100 text-slate-700 dark:bg-zinc-800 dark:text-zinc-300';
	}
</script>

<section
	class="rounded-2xl border border-slate-200/85 bg-white shadow-[0_2px_10px_-4px_rgba(15,23,42,0.06)] dark:border-zinc-800 dark:bg-zinc-900"
>
	<div class="border-b border-slate-200/80 px-4 py-4 sm:px-5 dark:border-zinc-800">
		<h2 class="text-base font-bold tracking-tight text-slate-900 dark:text-zinc-100">
			Pintasan Kerja
		</h2>
		<p class="mt-0.5 text-xs text-slate-600 dark:text-zinc-400">
			Menu yang paling sering dipakai sesuai peran Anda.
		</p>
	</div>

	<div class="divide-y divide-slate-100 p-2 sm:p-3 dark:divide-zinc-800/80">
		{#each visibleLinks as link (link.href + link.title)}
			<a
				href={link.href}
				class="group flex min-h-14 items-center gap-3 rounded-xl px-2.5 py-2.5 transition-colors hover:bg-slate-50 dark:hover:bg-zinc-800/55"
			>
				<span
					aria-hidden="true"
					class="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-blue-50 text-[#2563eb] transition-colors group-hover:bg-[#2563eb] group-hover:text-white dark:bg-blue-950/60 dark:text-blue-300 dark:group-hover:bg-[#2563eb] dark:group-hover:text-white"
				>
					<Icon name={link.icon} class="h-4 w-4" />
				</span>
				<div class="min-w-0 flex-1">
					<div class="flex items-center gap-2">
						<span
							class="truncate text-xs font-semibold text-slate-900 group-hover:text-[#2563eb] dark:text-zinc-100 dark:group-hover:text-blue-400"
						>
							{link.title}
						</span>
						{#if link.badge}
							<span
								class="shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold {badgeClass(
									link.badgeTone
								)}"
							>
								{link.badge}
							</span>
						{/if}
					</div>
					<p class="mt-0.5 truncate text-[11px] text-slate-600 dark:text-zinc-400">
						{link.desc}
					</p>
				</div>
				<span
					aria-hidden="true"
					class="shrink-0 text-slate-400 transition-transform group-hover:translate-x-0.5 group-hover:text-[#2563eb] dark:text-zinc-500 dark:group-hover:text-blue-400"
				>
					<Icon name="right" class="h-3.5 w-3.5" />
				</span>
			</a>
		{/each}
	</div>

	{#if showLocalDbTools}
		<div
			class="grid grid-cols-2 gap-2 border-t border-slate-200/80 bg-slate-50/70 p-3 dark:border-zinc-800 dark:bg-zinc-950/40"
		>
			<button
				type="button"
				onclick={handleBackupDownload}
				disabled={downloadingBackup}
				aria-busy={downloadingBackup}
				class="inline-flex min-h-10 items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-55 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800"
			>
				<span aria-hidden="true"><Icon name="database" class="h-3.5 w-3.5" /></span>
				<span>{downloadingBackup ? 'Mengunduh...' : 'Cadangkan DB'}</span>
			</button>
			<button
				type="button"
				onclick={handleImport}
				class="inline-flex min-h-10 items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800"
			>
				<span aria-hidden="true"><Icon name="import" class="h-3.5 w-3.5" /></span>
				<span>Pulihkan DB</span>
			</button>
		</div>
	{/if}
</section>
