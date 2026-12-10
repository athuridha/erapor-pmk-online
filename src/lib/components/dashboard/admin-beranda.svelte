<script lang="ts">
	import Icon from '$lib/components/icon.svelte';
	import AdminSystemPanel from '$lib/components/dashboard/admin-system-panel.svelte';
	import RingkasanKelasCard from '$lib/components/dashboard/ringkasan-kelas-card.svelte';
	import type { BackupConfigOverview, StoredBackupStatus } from '$lib/server/db-backup-sync';
	import type { RingkasanKelasRow, RingkasanKelasTotal } from '$lib/server/statistik-kelas';
	import { isAuthorizedUser } from '../../../routes/pengguna/permissions';

	type ProgressItem = {
		percentage: number;
		completed: number;
		total: number;
	};

	type AdminDashboardPayload = {
		jumlahJurusan: number;
		penugasanMapelTotal: number;
		mapelTanpaPengampu: number;
		kelasTanpaWali: number;
		akun: {
			total: number;
			belumGantiSandi: number;
			perPeran: {
				operator: number;
				waliKelas: number;
				guru: number;
				pembinaEskul: number;
			};
		};
		kunciNilai: {
			terkunci: number;
			totalMapel: number;
		};
		kesiapan: {
			catatanWali: ProgressItem;
			keputusan: ProgressItem | null;
			p5: { projek: number; muridDinilai: number };
			pkl: { kelompok: number; muridDinilai: number };
		};
		cloudBackup: {
			config: BackupConfigOverview;
			status: StoredBackupStatus;
		};
		auditTerbaru: Array<{
			id: number;
			aksi: string;
			entitas: string;
			entitasId: number | null;
			ringkasan: string | null;
			aktor: string | null;
			createdAt: string;
		}>;
	};

	let {
		sekolah,
		userName = '',
		user = null,
		activeSemesterNama = null,
		activeSemesterTipe = null,
		kelasAktifLabel = null,
		appVersion = '1.0.0',
		isCloudD1 = false,
		isFullAdmin = false,
		bellActive = false,
		hariIni = '',
		nextEventMessage = '',
		isTodayHoliday = false,
		tanggalBagiRaport = null,
		aiConfigured = false,
		totalPegawaiAktif = 0,
		rombel,
		mapel,
		mapelBaris = 0,
		ekstrakurikulerTotal = 0,
		progressStats,
		ringkasanKelas,
		adminDashboard,
		now = new Date()
	}: {
		sekolah: Sekolah | null;
		userName?: string;
		user?:
			(Pick<AuthUser, 'permissions' | 'type'> & Partial<Pick<AuthUser, 'operatorLevel'>>) | null;
		activeSemesterNama?: string | null;
		activeSemesterTipe?: string | null;
		kelasAktifLabel?: string | null;
		appVersion?: string;
		isCloudD1?: boolean;
		isFullAdmin?: boolean;
		bellActive?: boolean;
		hariIni?: string;
		nextEventMessage?: string;
		isTodayHoliday?: boolean;
		tanggalBagiRaport?: string | null;
		aiConfigured?: boolean;
		totalPegawaiAktif?: number;
		rombel: {
			total: number;
			perFase: Array<{ fase: string | null; label: string; jumlah: number }>;
		};
		mapel: {
			total: number;
			wajib: number;
			mulok: number;
			kokurikuler?: number;
			lainnya: number;
		};
		mapelBaris?: number;
		ekstrakurikulerTotal?: number;
		progressStats: {
			akademik: ProgressItem;
			absensi: ProgressItem;
			ekstrakurikuler: ProgressItem;
			kokurikuler: ProgressItem;
		};
		ringkasanKelas: {
			ringkasan: RingkasanKelasTotal;
			daftarKelas: RingkasanKelasRow[];
		};
		adminDashboard: AdminDashboardPayload;
		now?: Date;
	} = $props();

	let ringkasanStatusFilter = $state<'semua' | 'perhatian' | 'tuntas' | 'tanpa_wali'>('semua');
	let ringkasanSortBy = $state<'nama' | 'terendah' | 'tertinggi' | 'presensi_terendah'>('nama');

	const sekolahLogo = $derived(
		sekolah?.id
			? `/sekolah/logo/${sekolah.id}${sekolah.updatedAt ? `?v=${encodeURIComponent(String(sekolah.updatedAt))}` : ''}`
			: '/logo.png'
	);
	const sekolahNama = $derived(sekolah?.nama ?? 'SMK Pratama Mulya');
	const sekolahNpsn = $derived(sekolah?.npsn ?? '-');

	const greeting = $derived.by(() => {
		const hour = now.getHours();
		if (hour < 11) return 'Selamat pagi';
		if (hour < 15) return 'Selamat siang';
		if (hour < 18) return 'Selamat sore';
		return 'Selamat malam';
	});

	const shortDisplayName = $derived.by(() => {
		const clean = userName.trim();
		if (!clean) return 'Administrator';
		return clean.length > 36 ? clean.split(',')[0].trim() : clean;
	});

	const raporCountdown = $derived.by(() => {
		if (!tanggalBagiRaport) return null;
		const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(tanggalBagiRaport.trim());
		if (!match) return null;
		const targetUtc = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
		const todayUtc = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
		const daysLeft = Math.round((targetUtc - todayUtc) / 86_400_000);
		const formatted = new Intl.DateTimeFormat('id-ID', {
			timeZone: 'UTC',
			day: 'numeric',
			month: 'long',
			year: 'numeric'
		}).format(new Date(targetUtc));
		return { daysLeft, formatted };
	});

	const ringkasan = $derived(ringkasanKelas.ringkasan);
	const genderTotal = $derived(ringkasan.totalLakiLaki + ringkasan.totalPerempuan);
	const persenLakiLaki = $derived(
		genderTotal > 0 ? Math.round((ringkasan.totalLakiLaki / genderTotal) * 100) : 50
	);

	const mapelKomposisi = $derived.by(() => {
		const parts: string[] = [];
		if (mapel.wajib) parts.push(`${mapel.wajib} wajib`);
		if (mapel.mulok) parts.push(`${mapel.mulok} mulok`);
		if (mapel.lainnya) parts.push(`${mapel.lainnya} pilihan`);
		return parts.join(', ');
	});

	const akunPeranRingkas = $derived.by(() => {
		const p = adminDashboard.akun.perPeran;
		const parts: string[] = [];
		if (p.waliKelas) parts.push(`${p.waliKelas} wali`);
		if (p.guru) parts.push(`${p.guru} guru`);
		if (p.operator) parts.push(`${p.operator} operator`);
		if (p.pembinaEskul) parts.push(`${p.pembinaEskul} pembina`);
		return parts.join(', ');
	});

	const operationalSummary = $derived.by(() => {
		const totalKelas = ringkasan.totalKelas;
		const totalMurid = ringkasan.totalMurid;
		if (totalKelas === 0) {
			return 'Belum ada rombel aktif pada semester berjalan. Mulai dari impor Excel atau kelola kelas.';
		}
		return `Memantau ${totalKelas} rombel dan ${totalMurid} murid aktif semester ini, dengan ${adminDashboard.kunciNilai.terkunci} dari ${adminDashboard.kunciNilai.totalMapel} mapel sudah dikunci.`;
	});

	const aspectReadinessRows = $derived.by(() => {
		const list: Array<{
			id: string;
			label: string;
			href: string;
			item: ProgressItem;
			unit: string;
			barClass: string;
		}> = [
			{
				id: 'readiness-intra',
				label: 'Nilai Intrakurikuler',
				href: '/asesmen-sumatif',
				item: progressStats.akademik,
				unit: 'penilaian',
				barClass: 'bg-emerald-600 dark:bg-emerald-500'
			},
			{
				id: 'readiness-presensi',
				label: 'Presensi Murid',
				href: '/presensi-murid',
				item: progressStats.absensi,
				unit: 'murid',
				barClass: 'bg-[#2563eb] dark:bg-blue-400'
			},
			{
				id: 'readiness-catatan',
				label: 'Catatan Wali Kelas',
				href: '/catatan-wali-kelas',
				item: adminDashboard.kesiapan.catatanWali,
				unit: 'murid',
				barClass: 'bg-teal-600 dark:bg-teal-400'
			},
			{
				id: 'readiness-kokur',
				label: 'Nilai Kokurikuler',
				href: '/asesmen-kokurikuler',
				item: progressStats.kokurikuler,
				unit: 'murid',
				barClass: 'bg-sky-600 dark:bg-sky-400'
			},
			{
				id: 'readiness-ekskul',
				label: 'Nilai Ekstrakurikuler',
				href: '/nilai-ekstrakurikuler',
				item: progressStats.ekstrakurikuler,
				unit: 'murid',
				barClass: 'bg-blue-700 dark:bg-blue-500'
			}
		];

		if (activeSemesterTipe === 'genap' && adminDashboard.kesiapan.keputusan) {
			list.push({
				id: 'readiness-keputusan',
				label: 'Keputusan Naik / Lulus',
				href: '/keputusan',
				item: adminDashboard.kesiapan.keputusan,
				unit: 'murid',
				barClass: 'bg-emerald-700 dark:bg-emerald-400'
			});
		}

		return list;
	});

	const overallReadinessPercent = $derived.by(() => {
		const valid = aspectReadinessRows.filter((row) => row.item.total > 0);
		if (valid.length === 0) return 0;
		const total = valid.reduce((sum, row) => sum + row.item.percentage, 0);
		return Math.round(total / valid.length);
	});

	const attentionCount = $derived(
		[
			adminDashboard.kelasTanpaWali > 0,
			adminDashboard.mapelTanpaPengampu > 0,
			adminDashboard.akun.belumGantiSandi > 0,
			ringkasan.kelasPerluPerhatian > 0,
			!tanggalBagiRaport
		].filter(Boolean).length
	);
	const mobileStats = $derived([
		{ label: 'Rombel', value: rombel.total, detail: `${adminDashboard.jumlahJurusan} jurusan`, href: '/master-data/kelas' },
		{ label: 'Murid aktif', value: ringkasan.totalMurid, detail: `${ringkasan.totalLakiLaki} L · ${ringkasan.totalPerempuan} P`, href: '/master-data/murid' },
		{ label: 'Pegawai aktif', value: totalPegawaiAktif, detail: `${ringkasan.totalGuru} pengampu`, href: '/master-data/pengampu' },
		{ label: 'Akun pengguna', value: adminDashboard.akun.total, detail: akunPeranRingkas, href: '/master-data/pengguna' }
	]);

	function focusKelasPerhatian() {
		ringkasanStatusFilter = 'perhatian';
		ringkasanSortBy = 'terendah';
		if (typeof document !== 'undefined') {
			const el = document.getElementById('pemantauan-rombel');
			const prefersReduced =
				typeof window !== 'undefined' &&
				window.matchMedia('(prefers-reduced-motion: reduce)').matches;
			el?.scrollIntoView({ behavior: prefersReduced ? 'auto' : 'smooth', block: 'start' });
		}
	}

	type ShortcutItem = {
		title: string;
		desc: string;
		href: string;
		icon: IconName;
		permission?: UserPermission;
		badge?: string;
		badgeTone?: 'blue' | 'amber' | 'slate';
	};

	const adminShortcuts = $derived.by(() => {
		const raw: ShortcutItem[] = [
			{
				title: 'Pusat Impor Excel',
				desc: 'Murid, guru, mapel, TP-RL, nilai, presensi, catatan, P5, PKL, dan keputusan',
				href: '/impor',
				icon: 'import',
				permission: 'informasi_umum_sekolah'
			},
			{
				title: 'Akun Pengguna & Reset',
				desc: 'Kelola guru, wali kelas, operator, pembina ekskul, dan reset sandi akun',
				href: '/master-data/pengguna',
				icon: 'users',
				permission: 'user_list',
				badge:
					adminDashboard.akun.belumGantiSandi > 0
						? `${adminDashboard.akun.belumGantiSandi} sandi bawaan`
						: `${adminDashboard.akun.total} akun`,
				badgeTone: adminDashboard.akun.belumGantiSandi > 0 ? 'amber' : 'slate'
			},
			{
				title: 'Plot Guru Pengampu',
				desc: 'Atur guru pengampu untuk setiap mata pelajaran per kelas',
				href: '/master-data/pengampu',
				icon: 'book-open',
				permission: 'overview_semua_kelas',
				badge:
					adminDashboard.mapelTanpaPengampu > 0
						? `${adminDashboard.mapelTanpaPengampu} kosong`
						: undefined,
				badgeTone: adminDashboard.mapelTanpaPengampu > 0 ? 'amber' : undefined
			},
			{
				title: 'Kunci Nilai Rapor',
				desc: 'Kunci atau buka akses ubah nilai sumatif setelah rapor dibagikan',
				href: '/kunci-nilai',
				icon: 'lock',
				permission: 'input_nilai_kunci_nilai',
				badge: `${adminDashboard.kunciNilai.terkunci}/${adminDashboard.kunciNilai.totalMapel}`,
				badgeTone: 'blue'
			},
			{
				title: 'Cetak Dokumen & Rapor',
				desc: 'Pratinjau dan cetak rapor, biodata, cover, piagam, dan jurnal',
				href: '/cetak',
				icon: 'print',
				permission: 'cetak_dokumen'
			},
			{
				title: 'Kustomisasi Cetak',
				desc: 'Atur kop surat, logo, watermark, font, dan margin PDF rapor',
				href: '/cetak/kustomisasi',
				icon: 'edit',
				permission: 'cetak_dokumen'
			}
		];

		return raw.filter((item) =>
			item.permission ? isAuthorizedUser([item.permission], user ?? undefined) : true
		);
	});

	function shortcutBadgeClass(tone?: 'blue' | 'amber' | 'slate') {
		if (tone === 'amber') {
			return 'bg-amber-50 text-amber-900 dark:bg-amber-950/60 dark:text-amber-200';
		}
		if (tone === 'blue') {
			return 'bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-200';
		}
		return 'bg-slate-100 text-slate-700 dark:bg-zinc-800 dark:text-zinc-300';
	}

	function formatAuditTimeWib(iso: string): string {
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

	function formatAksiLabel(aksi: string): string {
		return aksi.replace(/[_.-]+/g, ' ').trim();
	}
</script>

{#snippet attentionActions()}
		{#if adminDashboard.kelasTanpaWali > 0}
			<a
				href="/wali-kelas"
				class="inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-900 transition-colors hover:bg-amber-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563eb] sm:min-h-8 dark:border-amber-800/80 dark:bg-amber-950/60 dark:text-amber-200 dark:hover:bg-amber-900/60 dark:focus-visible:outline-blue-400"
			>
				<span aria-hidden="true"><Icon name="warning" class="h-3.5 w-3.5" /></span>
				<span>{adminDashboard.kelasTanpaWali} kelas belum ada wali kelas</span>
			</a>
		{/if}
		{#if adminDashboard.mapelTanpaPengampu > 0}
			<a
				href="/master-data/pengampu"
				class="inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-900 transition-colors hover:bg-amber-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563eb] sm:min-h-8 dark:border-amber-800/80 dark:bg-amber-950/60 dark:text-amber-200 dark:hover:bg-amber-900/60 dark:focus-visible:outline-blue-400"
			>
				<span aria-hidden="true"><Icon name="warning" class="h-3.5 w-3.5" /></span>
				<span>{adminDashboard.mapelTanpaPengampu} mapel tanpa guru pengampu</span>
			</a>
		{/if}
		{#if adminDashboard.akun.belumGantiSandi > 0}
			<a
				href="/master-data/pengguna"
				class="inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-1 text-xs font-semibold text-blue-700 transition-colors hover:bg-blue-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563eb] sm:min-h-8 dark:border-blue-800/80 dark:bg-blue-950/60 dark:text-blue-200 dark:hover:bg-blue-900/60 dark:focus-visible:outline-blue-400"
			>
				<span aria-hidden="true"><Icon name="key" class="h-3.5 w-3.5" /></span>
				<span>{adminDashboard.akun.belumGantiSandi} akun masih pakai sandi bawaan</span>
			</a>
		{/if}
		{#if ringkasan.kelasPerluPerhatian > 0}
			<button
				type="button"
				onclick={focusKelasPerhatian}
				class="inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1 text-xs font-semibold text-rose-800 transition-colors hover:bg-rose-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563eb] sm:min-h-8 dark:border-rose-800/80 dark:bg-rose-950/60 dark:text-rose-200 dark:hover:bg-rose-900/60 dark:focus-visible:outline-blue-400"
			>
				<span aria-hidden="true"><Icon name="error" class="h-3.5 w-3.5" /></span>
				<span>{ringkasan.kelasPerluPerhatian} kelas nilai sumatif &lt; 50%</span>
			</button>
		{/if}
		{#if !tanggalBagiRaport}
			<a
				href="/master-data/semester"
				class="inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563eb] sm:min-h-8 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800 dark:focus-visible:outline-blue-400"
			>
				<span aria-hidden="true"><Icon name="calendar" class="h-3.5 w-3.5" /></span>
				<span>Atur tanggal pembagian rapor</span>
			</a>
		{/if}
{/snippet}

<div class="space-y-4 sm:space-y-6">
	<!-- Zone 1: Command Masthead + School Readiness Visual Anchor -->
	<section
		aria-label="Ringkasan kendali administrator"
		class="beranda-enter overflow-hidden rounded-2xl border border-slate-200/85 bg-white shadow-[0_2px_12px_-4px_rgba(15,23,42,0.07)] dark:border-zinc-800 dark:bg-zinc-900"
	>
		<div class="grid grid-cols-1 lg:grid-cols-12">
			<div
				class="flex min-w-0 flex-col justify-between gap-4 p-4 sm:gap-5 sm:p-6 lg:col-span-7 xl:col-span-8"
			>
				<div>
					<div class="flex items-center gap-3 sm:hidden">
						<img src={sekolahLogo} alt="" width="36" height="36" class="h-9 w-9 shrink-0 object-contain" />
						<div class="min-w-0">
							<p class="text-sm leading-snug font-semibold text-slate-900 dark:text-zinc-100">{sekolahNama}</p>
							{#if activeSemesterNama}
								<p class="mt-0.5 text-xs text-slate-600 dark:text-zinc-400">{activeSemesterNama}</p>
							{/if}
						</div>
					</div>
					<p class="hidden text-xs font-medium text-slate-600 sm:block dark:text-zinc-400">
						<span>{sekolahNama}</span>
						<span aria-hidden="true" class="mx-1.5 text-slate-400 dark:text-zinc-600">&bull;</span>
						<span>NPSN {sekolahNpsn}</span>
						{#if activeSemesterNama}
							<span aria-hidden="true" class="mx-1.5 text-slate-400 dark:text-zinc-600">&bull;</span
							>
							<span>{activeSemesterNama}</span>
						{/if}
						{#if kelasAktifLabel}
							<span aria-hidden="true" class="mx-1.5 text-slate-400 dark:text-zinc-600">&bull;</span
							>
							<span class="font-semibold text-blue-700 dark:text-blue-300">{kelasAktifLabel}</span>
						{/if}
						<span aria-hidden="true" class="mx-1.5 text-slate-400 dark:text-zinc-600">&bull;</span>
						<span class="font-mono">v{appVersion}</span>
					</p>

					<h1
						class="mt-3 text-2xl leading-tight font-bold tracking-tight wrap-break-word text-slate-900 sm:mt-2 sm:text-[28px] dark:text-zinc-50"
					>
						{greeting}, {shortDisplayName}
					</h1>

					<p class="mt-2 hidden max-w-2xl text-sm leading-relaxed text-slate-600 sm:block dark:text-zinc-300">
						{operationalSummary}
					</p>
				</div>

				<div class="space-y-3">
					<div class="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center sm:gap-2.5">
						<a
							href="/master-data/kelas"
							class="col-span-2 inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-[#2563eb] px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-[#1d4ed8] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563eb] sm:min-h-10 dark:focus-visible:outline-blue-400"
						>
							<span aria-hidden="true"><Icon name="grid" class="h-4 w-4" /></span>
							<span>Kelola Rombel</span>
						</a>
						<a
							href="/impor"
							class="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl border border-[#7e8b9b] bg-white px-2 py-2 text-center text-[13px] font-semibold text-slate-800 transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563eb] sm:min-h-10 sm:gap-2 sm:px-4 sm:text-sm dark:border-zinc-500 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800 dark:focus-visible:outline-blue-400"
						>
							<span aria-hidden="true"><Icon name="import" class="h-4 w-4" /></span>
							<span class="sm:hidden">Impor Excel</span>
							<span class="hidden sm:inline">Pusat Impor Excel</span>
						</a>
						<a
							href="/cetak"
							class="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl border border-[#7e8b9b] bg-white px-2 py-2 text-center text-[13px] font-semibold text-slate-800 transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563eb] sm:min-h-10 sm:gap-2 sm:px-4 sm:text-sm dark:border-zinc-500 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800 dark:focus-visible:outline-blue-400"
						>
							<span aria-hidden="true"><Icon name="print" class="h-4 w-4" /></span>
							<span>Cetak Rapor</span>
						</a>
					</div>

					<div
						class="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-slate-600 dark:text-zinc-400"
					>
						<span
							class="inline-flex items-center gap-1.5 font-medium text-slate-700 dark:text-zinc-300"
						>
							<span aria-hidden="true" class="text-slate-600 dark:text-zinc-400">
								<Icon name="calendar" class="h-3.5 w-3.5" />
							</span>
							<span>{hariIni}</span>
						</span>
						<span
							class="rounded-md px-2 py-0.5 text-[11px] font-semibold {isTodayHoliday
								? 'bg-amber-50 text-amber-900 dark:bg-amber-950/60 dark:text-amber-200'
								: 'bg-emerald-50 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200'}"
						>
							{isTodayHoliday ? 'Hari Libur' : 'Hari Belajar Aktif'}
						</span>
						{#if bellActive && nextEventMessage}
							<span class="font-semibold text-blue-700 dark:text-blue-300">
								Bel: {nextEventMessage}
							</span>
						{/if}
					</div>
				</div>
			</div>

			<!-- Right Campus Anchor + Primary Readiness Focal Point -->
			<div
				class="relative hidden min-h-[235px] overflow-hidden border-l border-slate-200/80 bg-slate-900 lg:col-span-5 lg:flex lg:flex-col lg:justify-between xl:col-span-4 dark:border-zinc-800"
			>
				<img
					src="/building.webp"
					alt={`Gedung ${sekolahNama}`}
					width="640"
					height="360"
					class="absolute inset-0 h-full w-full object-cover object-[center_35%]"
					loading="eager"
					fetchpriority="high"
					decoding="async"
				/>
				<div
					aria-hidden="true"
					class="pointer-events-none absolute inset-0 bg-gradient-to-t from-slate-950/95 via-slate-950/80 to-slate-950/55"
				></div>

				<div class="relative flex items-center justify-between gap-3 p-4">
					<span
						class="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-white/25 bg-white p-1.5"
					>
						<img
							src={sekolahLogo}
							alt={`Logo ${sekolahNama}`}
							width="28"
							height="28"
							class="h-full w-full object-contain"
						/>
					</span>
					<span class="rounded-md bg-slate-950/85 px-2.5 py-1 text-xs font-semibold text-white">
						Mode Administrator
					</span>
				</div>

				<div class="relative space-y-3 p-4 text-white">
					<div>
						<p class="text-[11px] font-semibold text-blue-200">Kelengkapan Nilai Sumatif</p>
						<div class="mt-0.5 flex items-baseline justify-between gap-2">
							<p class="text-3xl leading-none font-bold tracking-tight tabular-nums">
								{ringkasan.persenNilai}%
							</p>
							<span class="text-xs font-medium text-slate-200 tabular-nums">
								{progressStats.akademik.completed} / {progressStats.akademik.total} terisi
							</span>
						</div>
					</div>

					<div class="border-t border-white/20 pt-2.5">
						{#if raporCountdown && raporCountdown.daysLeft >= 0}
							<div class="flex items-baseline justify-between gap-2">
								<span class="text-xs font-semibold text-blue-200">Pembagian Rapor</span>
								<span class="text-sm font-bold tabular-nums">
									{raporCountdown.daysLeft === 0
										? 'Hari ini'
										: `${raporCountdown.daysLeft} hari lagi`}
								</span>
							</div>
							<p class="mt-0.5 text-[11px] text-slate-200">{raporCountdown.formatted}</p>
						{:else if raporCountdown}
							<div class="flex items-baseline justify-between gap-2">
								<span class="text-xs font-semibold text-emerald-200">Tanggal Rapor</span>
								<span class="text-xs font-semibold text-white">{raporCountdown.formatted}</span>
							</div>
						{:else}
							<div class="flex items-center justify-between gap-2">
								<span class="text-xs text-slate-200">Tanggal rapor belum ditetapkan</span>
								<a
									href="/master-data/semester"
									class="text-xs font-semibold text-blue-200 underline hover:text-white"
								>
									Atur tanggal
								</a>
							</div>
						{/if}
					</div>
				</div>
			</div>
		</div>

		<!-- Mobile / Tablet Readiness Banner (below lg) -->
		<div class="grid grid-cols-2 divide-x divide-blue-100 border-t border-blue-100 bg-blue-50/75 lg:hidden dark:divide-blue-900/60 dark:border-blue-900/60 dark:bg-blue-950/35">
			<div>
				<p class="px-4 pt-3 text-xs font-medium text-slate-600 dark:text-zinc-300">Nilai sumatif</p>
				<p class="px-4 pb-3 text-lg leading-tight font-bold tracking-tight text-blue-800 tabular-nums dark:text-blue-200">
					{ringkasan.persenNilai}%
				</p>
			</div>
			<div class="min-w-0 px-4 py-3">
				{#if raporCountdown && raporCountdown.daysLeft >= 0}
					<p class="text-xs font-medium text-slate-600 dark:text-zinc-300">Pembagian rapor</p>
					<p class="text-base font-bold text-slate-900 tabular-nums dark:text-zinc-100" title={raporCountdown.formatted}>
						{raporCountdown.daysLeft === 0 ? 'Hari ini' : `${raporCountdown.daysLeft} hari lagi`}
					</p>
				{:else if raporCountdown}
					<p class="text-xs font-medium text-slate-600 dark:text-zinc-300">Tanggal rapor</p>
					<p class="text-sm font-semibold">{raporCountdown.formatted}</p>
				{:else}
					<a href="/master-data/semester" class="inline-flex min-h-11 items-center text-xs font-semibold text-blue-800 underline dark:text-blue-200">
						Atur tanggal bagi rapor
					</a>
				{/if}
			</div>
		</div>
	</section>

	<!-- Zone 2: Unified Hairline KPI Ledger + Actionable Attention Bar -->
	<section
		aria-label="Statistik utama sekolah dan daftar perhatian"
		class="overflow-hidden rounded-2xl border border-slate-200/85 bg-white shadow-[0_2px_10px_-4px_rgba(15,23,42,0.05)] dark:border-zinc-800 dark:bg-zinc-900"
	>
		<div class="grid grid-cols-2 gap-px bg-slate-200/80 sm:hidden dark:bg-zinc-800">
			{#each mobileStats as item (item.href)}
				<a
					href={item.href}
					class="group min-w-0 bg-white p-3.5 active:bg-blue-50 focus-visible:outline-offset-[-2px] dark:bg-zinc-900 dark:active:bg-blue-950/40"
				>
					<div class="flex items-start justify-between gap-1.5">
						<span class="text-xs leading-snug font-medium text-slate-600 dark:text-zinc-400">{item.label}</span>
						<span aria-hidden="true" class="shrink-0 text-slate-500 group-hover:text-blue-700 dark:text-zinc-400">
							<Icon name="right" class="h-3.5 w-3.5" />
						</span>
					</div>
					<span class="mt-1.5 block text-2xl leading-tight font-bold text-slate-900 tabular-nums dark:text-zinc-100">
						{item.value}
					</span>
					{#if item.detail}
						<span class="mt-0.5 block text-xs leading-snug text-slate-600 dark:text-zinc-400">{item.detail}</span>
					{/if}
				</a>
			{/each}
		</div>
		<div
			class="hidden gap-px bg-slate-200/80 sm:grid sm:grid-cols-2 xl:grid-cols-4 dark:bg-zinc-800"
		>
			<!-- KPI 1: Rombel & Jurusan -->
			<div class="flex flex-col justify-between bg-white p-4 sm:p-5 dark:bg-zinc-900">
				<div class="flex items-center justify-between gap-2">
					<span class="text-xs font-semibold text-slate-600 dark:text-zinc-400">
						Rombel &amp; Jurusan
					</span>
					<a
						href="/master-data/kelas"
						class="text-xs font-semibold text-[#2563eb] hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563eb] dark:text-blue-400 dark:focus-visible:outline-blue-400"
					>
						Kelola
					</a>
				</div>
				<div class="mt-2 flex items-baseline gap-2">
					<span
						class="text-3xl leading-none font-bold tracking-tight text-slate-900 tabular-nums dark:text-zinc-50"
					>
						{rombel.total}
					</span>
					<span class="text-xs font-medium text-slate-600 dark:text-zinc-400">
						rombel &bull; {adminDashboard.jumlahJurusan} jurusan
					</span>
				</div>
				<div class="mt-3 flex flex-wrap gap-1.5">
					{#if rombel.perFase.length > 0}
						{#each rombel.perFase as item (item.label)}
							<span
								class="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-700 tabular-nums dark:bg-zinc-800 dark:text-zinc-300"
							>
								{item.jumlah}
								{item.label}
							</span>
						{/each}
					{:else}
						<span class="text-xs text-slate-600 dark:text-zinc-400">Belum ada rombel aktif</span>
					{/if}
				</div>
			</div>

			<!-- KPI 2: Peserta Didik -->
			<div class="flex flex-col justify-between bg-white p-4 sm:p-5 dark:bg-zinc-900">
				<div class="flex items-center justify-between gap-2">
					<span class="text-xs font-semibold text-slate-600 dark:text-zinc-400">
						Peserta Didik Aktif
					</span>
					<a
						href="/master-data/murid"
						class="text-xs font-semibold text-[#2563eb] hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563eb] dark:text-blue-400 dark:focus-visible:outline-blue-400"
					>
						Data Murid
					</a>
				</div>
				<div class="mt-2 flex items-baseline justify-between gap-2">
					<span
						class="text-3xl leading-none font-bold tracking-tight text-slate-900 tabular-nums dark:text-zinc-50"
					>
						{ringkasan.totalMurid}
					</span>
					<span class="text-xs font-medium text-slate-600 tabular-nums dark:text-zinc-400">
						{ringkasan.totalLakiLaki} L &bull; {ringkasan.totalPerempuan} P
					</span>
				</div>
				<div class="mt-3">
					<div class="h-1.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-zinc-800">
						{#if genderTotal > 0}
							<div
								class="h-full rounded-full bg-[#2563eb] dark:bg-blue-400"
								style="width: {persenLakiLaki}%"
							></div>
						{/if}
					</div>
				</div>
			</div>

			<!-- KPI 3: Pendidik & Kurikulum -->
			<div class="flex flex-col justify-between bg-white p-4 sm:p-5 dark:bg-zinc-900">
				<div class="flex items-center justify-between gap-2">
					<span class="text-xs font-semibold text-slate-600 dark:text-zinc-400">
						Pendidik &amp; Kurikulum
					</span>
					<a
						href="/master-data/pengampu"
						class="text-xs font-semibold text-[#2563eb] hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563eb] dark:text-blue-400 dark:focus-visible:outline-blue-400"
					>
						Pengampu
					</a>
				</div>
				<div class="mt-2 flex items-baseline gap-2">
					<span
						class="text-3xl leading-none font-bold tracking-tight text-slate-900 tabular-nums dark:text-zinc-50"
					>
						{totalPegawaiAktif}
					</span>
					<span class="text-xs font-medium text-slate-600 dark:text-zinc-400">
						pegawai aktif ({ringkasan.totalGuru} pengampu)
					</span>
				</div>
				<p class="mt-3 text-xs text-slate-600 tabular-nums dark:text-zinc-400">
					{mapel.total} mapel unik{#if mapelKomposisi}&nbsp;({mapelKomposisi}){/if} &bull; {adminDashboard.penugasanMapelTotal}
					penugasan
					{#if mapelBaris > adminDashboard.penugasanMapelTotal}
						({mapelBaris} baris)
					{/if}
				</p>
			</div>

			<!-- KPI 4: Akun & Kegiatan Sekolah -->
			<div class="flex flex-col justify-between bg-white p-4 sm:p-5 dark:bg-zinc-900">
				<div class="flex items-center justify-between gap-2">
					<span class="text-xs font-semibold text-slate-600 dark:text-zinc-400">
						Akun Pengguna &amp; Kegiatan
					</span>
					<a
						href="/master-data/pengguna"
						class="text-xs font-semibold text-[#2563eb] hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563eb] dark:text-blue-400 dark:focus-visible:outline-blue-400"
					>
						Atur Akun
					</a>
				</div>
				<div class="mt-2 flex items-baseline gap-2">
					<span
						class="text-3xl leading-none font-bold tracking-tight text-slate-900 tabular-nums dark:text-zinc-50"
					>
						{adminDashboard.akun.total}
					</span>
					<span class="text-xs font-medium text-slate-600 tabular-nums dark:text-zinc-400">
						{akunPeranRingkas || 'akun terdaftar'}
					</span>
				</div>
				<p class="mt-3 text-xs text-slate-600 tabular-nums dark:text-zinc-400">
					{ekstrakurikulerTotal} ekskul &bull; {mapel.kokurikuler ?? 0} kokurikuler
				</p>
			</div>
		</div>

		<!-- Integrated Attention Strip -->
		<div
			class="hidden flex-wrap items-center gap-2 border-t border-slate-200/80 bg-slate-50/70 px-5 py-3 sm:flex dark:border-zinc-800 dark:bg-zinc-950/50"
		>
			{#if attentionCount > 0}
				<span class="mr-1 text-xs font-semibold text-slate-700 dark:text-zinc-300">
					Perlu ditindaklanjuti:
				</span>
				{@render attentionActions()}
			{:else if rombel.total > 0}
				<span
					class="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-800 dark:text-emerald-300"
				>
					<span aria-hidden="true"><Icon name="success" class="h-4 w-4" /></span>
					<span>Seluruh prasyarat operasional semester aktif sudah terpenuhi.</span>
				</span>
			{:else}
				<span class="text-xs text-slate-600 dark:text-zinc-400">
					Tambahkan rombel dan data murid untuk memulai pemantauan semester aktif.
				</span>
			{/if}
		</div>
		{#if attentionCount > 0}
			<details class="group border-t border-slate-200/80 bg-slate-50/70 sm:hidden dark:border-zinc-800 dark:bg-zinc-950/50">
				<summary class="flex min-h-12 cursor-pointer list-none items-center justify-between gap-2 px-3.5 text-sm font-semibold text-slate-800 dark:text-zinc-100 [&::-webkit-details-marker]:hidden">
					<span>Perlu ditindaklanjuti <span class="ml-1 text-blue-800 tabular-nums dark:text-blue-300">{attentionCount}</span></span>
					<span aria-hidden="true" class="shrink-0 text-slate-500 transition-transform group-open:rotate-180 dark:text-zinc-400">
						<Icon name="down" class="h-4 w-4" />
					</span>
				</summary>
				<div class="flex flex-wrap gap-2 px-3.5 pb-3.5">
					{@render attentionActions()}
				</div>
			</details>
		{/if}
	</section>

	<!-- Zone 3: Asymmetric 8 : 4 Monitoring + Shortcuts & Readiness + System -->
	<div class="grid grid-cols-1 items-start gap-5 xl:grid-cols-12">
		<div class="flex min-w-0 flex-col gap-5 xl:col-span-8">
			<RingkasanKelasCard
				{ringkasan}
				daftarKelas={ringkasanKelas.daftarKelas}
				bind:statusFilter={ringkasanStatusFilter}
				bind:sortBy={ringkasanSortBy}
			/>

			<section
				aria-label="Pintasan administrasi sekolah"
				class="min-w-0 rounded-2xl border border-slate-200/85 bg-white shadow-[0_2px_10px_-4px_rgba(15,23,42,0.06)] dark:border-zinc-800 dark:bg-zinc-900"
			>
				<div class="border-b border-slate-200/80 px-4 py-4 sm:px-5 dark:border-zinc-800">
					<h2 class="text-base font-bold tracking-tight text-slate-900 dark:text-zinc-100">
						Pintasan Kerja Administrator
					</h2>
					<p class="mt-0.5 text-xs text-slate-600 dark:text-zinc-400">
						Tugas pengelolaan data, akun, pengampu, dan pencetakan dokumen.
					</p>
				</div>

				<div class="grid grid-cols-1 gap-2.5 p-4 sm:grid-cols-2 sm:p-5">
					{#each adminShortcuts as item (item.href + item.title)}
						<a
							href={item.href}
							class="group flex min-h-14 items-start gap-3 rounded-xl border border-slate-200/85 bg-slate-50/50 p-3 transition-colors hover:border-blue-300 hover:bg-blue-50/40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563eb] dark:border-zinc-800 dark:bg-zinc-950/40 dark:hover:border-blue-700 dark:hover:bg-blue-950/30 dark:focus-visible:outline-blue-400"
						>
							<span
								aria-hidden="true"
								class="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-blue-50 text-[#2563eb] transition-colors group-hover:bg-[#2563eb] group-hover:text-white dark:bg-blue-950/60 dark:text-blue-300 dark:group-hover:bg-[#2563eb] dark:group-hover:text-white"
							>
								<Icon name={item.icon} class="h-4 w-4" />
							</span>
							<div class="min-w-0 flex-1">
								<div class="flex flex-wrap items-center justify-between gap-1.5">
									<span
										class="text-xs font-bold text-slate-900 group-hover:text-[#2563eb] dark:text-zinc-100 dark:group-hover:text-blue-400"
									>
										{item.title}
									</span>
									{#if item.badge}
										<span
											class="rounded-md px-2 py-0.5 text-[11px] font-semibold tabular-nums {shortcutBadgeClass(
												item.badgeTone
											)}"
										>
											{item.badge}
										</span>
									{/if}
								</div>
								<p class="mt-1 text-[11px] leading-snug text-slate-600 dark:text-zinc-400">
									{item.desc}
								</p>
							</div>
						</a>
					{/each}
				</div>
			</section>
		</div>

		<div class="flex min-w-0 flex-col gap-5 xl:col-span-4">
			<!-- Kesiapan Rapor Lintas Aspek -->
			<section
				class="overflow-hidden rounded-2xl border border-slate-200/85 bg-white shadow-[0_2px_10px_-4px_rgba(15,23,42,0.06)] dark:border-zinc-800 dark:bg-zinc-900"
			>
				<div
					class="flex items-center justify-between gap-3 border-b border-slate-200/80 px-4 py-4 sm:px-5 dark:border-zinc-800"
				>
					<div class="min-w-0">
						<h2 class="text-base font-bold tracking-tight text-slate-900 dark:text-zinc-100">
							Kesiapan Rapor Lintas Aspek
						</h2>
						<p class="mt-0.5 text-xs text-slate-600 dark:text-zinc-400">
							Capaian seluruh komponen penilaian sekolah.
						</p>
					</div>
					<span
						class="shrink-0 rounded-xl bg-blue-50 px-2.5 py-1.5 text-sm font-bold text-blue-700 tabular-nums dark:bg-blue-950/60 dark:text-blue-200"
					>
						{overallReadinessPercent}%
					</span>
				</div>

				<div class="divide-y divide-slate-100 p-2 sm:p-3 dark:divide-zinc-800/80">
					{#each aspectReadinessRows as row (row.id)}
						<a
							href={row.href}
							class="group block min-h-11 rounded-xl px-2.5 py-2.5 transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[#2563eb] dark:hover:bg-zinc-800/50 dark:focus-visible:outline-blue-400"
						>
							<div class="mb-1.5 flex items-center justify-between gap-2 text-xs">
								<span
									id={row.id}
									class="font-semibold text-slate-800 group-hover:text-[#2563eb] dark:text-zinc-200 dark:group-hover:text-blue-400"
								>
									{row.label}
								</span>
								<span class="font-bold text-slate-900 tabular-nums dark:text-zinc-100">
									{row.item.percentage}%
								</span>
							</div>
							<div
								class="h-2 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-zinc-800"
								role="progressbar"
								aria-labelledby={row.id}
								aria-valuenow={row.item.percentage}
								aria-valuemin={0}
								aria-valuemax={100}
							>
								<div
									class="h-full rounded-full transition-all {row.barClass} {row.item.completed >
										0 && row.item.percentage === 0
										? 'min-w-1.5'
										: ''}"
									style="width: {row.item.percentage}%"
								></div>
							</div>
							<p class="mt-1 text-[11px] text-slate-600 tabular-nums dark:text-zinc-400">
								{row.item.completed} dari {row.item.total}
								{row.unit} terisi
							</p>
						</a>
					{/each}
				</div>

				<div
					class="grid grid-cols-2 gap-px border-t border-slate-200/80 bg-slate-200/80 dark:border-zinc-800 dark:bg-zinc-800"
				>
					<a
						href="/p5"
						class="min-h-11 bg-slate-50/75 px-4 py-2.5 transition-colors hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[#2563eb] dark:bg-zinc-950/50 dark:hover:bg-zinc-800 dark:focus-visible:outline-blue-400"
					>
						<p class="text-[11px] font-semibold text-slate-600 dark:text-zinc-400">Projek P5</p>
						<p class="mt-0.5 text-xs font-bold text-slate-900 tabular-nums dark:text-zinc-100">
							{adminDashboard.kesiapan.p5.projek} projek &bull; {adminDashboard.kesiapan.p5
								.muridDinilai} murid
						</p>
					</a>
					<a
						href="/prakerin"
						class="min-h-11 bg-slate-50/75 px-4 py-2.5 transition-colors hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[#2563eb] dark:bg-zinc-950/50 dark:hover:bg-zinc-800 dark:focus-visible:outline-blue-400"
					>
						<p class="text-[11px] font-semibold text-slate-600 dark:text-zinc-400">
							Prakerin (PKL)
						</p>
						<p class="mt-0.5 text-xs font-bold text-slate-900 tabular-nums dark:text-zinc-100">
							{adminDashboard.kesiapan.pkl.kelompok} kelompok &bull; {adminDashboard.kesiapan.pkl
								.muridDinilai} murid
						</p>
					</a>
				</div>

				<div
					class="grid grid-cols-2 gap-2 border-t border-slate-200/80 px-4 py-3 sm:px-5 dark:border-zinc-800"
				>
					<a
						href="/legger"
						class="inline-flex min-h-11 items-center justify-center rounded-xl border border-[#7e8b9b] bg-white px-3 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563eb] sm:min-h-9 dark:border-zinc-500 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800 dark:focus-visible:outline-blue-400"
					>
						Buka Legger
					</a>
					<a
						href="/cetak"
						class="inline-flex min-h-11 items-center justify-center rounded-xl bg-[#2563eb] px-3 text-xs font-semibold text-white transition-colors hover:bg-[#1d4ed8] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563eb] sm:min-h-9 dark:focus-visible:outline-blue-400"
					>
						Cetak Rapor
					</a>
				</div>
			</section>

			<AdminSystemPanel
				cloudBackup={adminDashboard.cloudBackup}
				{aiConfigured}
				{appVersion}
				{isCloudD1}
				{isFullAdmin}
			/>
		</div>
	</div>

	<!-- Zone 4: Full-Width Recent Audit Ledger -->
	<section
		aria-label="Jejak audit terbaru"
		class="min-w-0 rounded-2xl border border-slate-200/85 bg-white shadow-[0_2px_10px_-4px_rgba(15,23,42,0.06)] dark:border-zinc-800 dark:bg-zinc-900"
	>
		<div
			class="flex items-center justify-between gap-3 border-b border-slate-200/80 px-4 py-4 sm:px-5 dark:border-zinc-800"
		>
			<div class="min-w-0">
				<h2 class="text-base font-bold tracking-tight text-slate-900 dark:text-zinc-100">
					Jejak Audit Terbaru
				</h2>
				<p class="mt-0.5 text-xs text-slate-600 dark:text-zinc-400">
					Catatan perubahan data, impor Excel, dan penguncian nilai.
				</p>
			</div>
			<a
				href="/audit"
				class="inline-flex min-h-11 shrink-0 items-center text-xs font-semibold text-[#2563eb] hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563eb] sm:min-h-6 dark:text-blue-400 dark:focus-visible:outline-blue-400"
			>
				Lihat Semua
			</a>
		</div>

		{#if adminDashboard.auditTerbaru.length === 0}
			<div class="p-6 text-center">
				<p class="text-xs font-semibold text-slate-800 dark:text-zinc-200">
					Belum ada aktivitas tercatat
				</p>
				<p class="mt-1 text-xs text-slate-600 dark:text-zinc-400">
					Riwayat impor nilai, penguncian mapel, dan perubahan akun akan muncul di sini.
				</p>
			</div>
		{:else}
			<ul class="divide-y divide-slate-100 px-2 py-1 sm:px-3 dark:divide-zinc-800/80">
				{#each adminDashboard.auditTerbaru as entry (entry.id)}
					<li
						class="flex flex-col gap-1.5 px-2.5 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4"
					>
						<div class="flex min-w-0 flex-wrap items-center gap-2">
							<span
								class="inline-flex shrink-0 rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-700 dark:bg-zinc-800 dark:text-zinc-200"
							>
								{formatAksiLabel(entry.aksi)}
							</span>
							<p class="min-w-0 text-xs font-medium text-slate-800 dark:text-zinc-200">
								{entry.ringkasan ||
									`${entry.entitas}${entry.entitasId ? ` #${entry.entitasId}` : ''}`}
							</p>
						</div>
						<div
							class="flex shrink-0 items-center gap-3 text-[11px] text-slate-600 tabular-nums dark:text-zinc-400"
						>
							{#if entry.aktor}
								<span>Oleh: {entry.aktor}</span>
							{/if}
							<span>{formatAuditTimeWib(entry.createdAt)}</span>
						</div>
					</li>
				{/each}
			</ul>
		{/if}
	</section>
</div>
