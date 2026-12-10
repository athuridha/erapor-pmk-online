<script lang="ts">
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import Icon from '$lib/components/icon.svelte';
	import ImporLainnyaPanel, {
		type JenisImporLainnya
	} from '$lib/components/impor/impor-lainnya-panel.svelte';
	import ImporNilaiPanel from '$lib/components/impor/impor-nilai-panel.svelte';
	import ImporPokokPanel from '$lib/components/impor/impor-pokok-panel.svelte';
	import ImporSiswaPanel from '$lib/components/impor/impor-siswa-panel.svelte';
	import { isAdminUser, isAuthorizedUser, resolveRoutePermission } from '../pengguna/permissions';
	import type { PageData } from './$types';

	type JenisImpor = 'siswa' | 'data_pokok' | 'nilai_mapel' | JenisImporLainnya;
	type ModulImpor = 'admin' | 'wali_kelas' | 'guru' | 'pembina_eskul';

	type ItemImpor = {
		key: JenisImpor;
		kategori: 'Data Induk & Akun' | 'Kurikulum & Mapel' | 'Nilai & Kehadiran' | 'Perangkat Ajar';
		judul: string;
		ringkas: string;
		format: string;
		icon: IconName;
		halamanTujuan: string;
		labelTujuan: string;
		adminOnly?: boolean;
		modules?: ModulImpor[];
		pathIzin?: string;
		excludePembinaEskul?: boolean;
		perluWaliAtauAdmin?: boolean;
	};

	const ROLE_BADGE: Record<ModulImpor, { label: string; className: string }> = {
		admin: {
			label: 'Mode Admin / Operator',
			className:
				'border-blue-200 bg-blue-50 text-blue-800 dark:border-blue-900/70 dark:bg-blue-950/50 dark:text-blue-200'
		},
		wali_kelas: {
			label: 'Modul Wali Kelas',
			className:
				'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900/70 dark:bg-emerald-950/50 dark:text-emerald-200'
		},
		guru: {
			label: 'Modul Guru Pengampu',
			className:
				'border-indigo-200 bg-indigo-50 text-indigo-800 dark:border-indigo-900/70 dark:bg-indigo-950/50 dark:text-indigo-200'
		},
		pembina_eskul: {
			label: 'Modul Pembina Ekstrakurikuler',
			className:
				'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900/70 dark:bg-amber-950/50 dark:text-amber-200'
		}
	};

	const DAFTAR_IMPOR: ItemImpor[] = [
		{
			key: 'siswa',
			kategori: 'Data Induk & Akun',
			judul: 'Impor Siswa',
			ringkas:
				'Tambah atau perbarui biodata siswa dari template, berkas Unduh Murid, ekspor Dapodik, atau CSV.',
			format: '.xlsx / .csv',
			icon: 'users',
			halamanTujuan: '/master-data/murid',
			labelTujuan: 'Buka Data Murid',
			adminOnly: true,
			modules: ['admin']
		},
		{
			key: 'data_pokok',
			kategori: 'Data Induk & Akun',
			judul: 'Data Pokok Lengkap',
			ringkas:
				'Impor multi-sheet sekaligus: Guru, Kelas, Murid, dan Mata Pelajaran dalam satu workbook Excel.',
			format: '.xlsx',
			icon: 'database',
			halamanTujuan: '/import-data',
			labelTujuan: 'Halaman Penuh',
			adminOnly: true,
			modules: ['admin']
		},
		{
			key: 'guru',
			kategori: 'Data Induk & Akun',
			judul: 'Daftar Guru & Akun',
			ringkas:
				'Buat atau perbarui akun beserta profil lengkap guru (NIK, NIP, NUPTK, TTL, kontak, kepegawaian, pendidikan, dan peran) dari Excel atau CSV.',
			format: '.xlsx / .csv',
			icon: 'user',
			halamanTujuan: '/master-data/pengguna/guru',
			labelTujuan: 'Buka Akun Guru',
			adminOnly: true,
			modules: ['admin']
		},
		{
			key: 'foto_murid',
			kategori: 'Data Induk & Akun',
			judul: 'Foto Murid Massal',
			ringkas:
				'Unggah banyak foto siswa sekaligus (JPG, PNG, atau arsip ZIP) dicocokkan lewat NIS/NISN.',
			format: 'JPG / PNG / ZIP',
			icon: 'image',
			halamanTujuan: '/master-data/murid/photos',
			labelTujuan: 'Galeri Foto',
			adminOnly: true,
			modules: ['admin']
		},
		{
			key: 'mapel',
			kategori: 'Kurikulum & Mapel',
			judul: 'Mapel Intrakurikuler',
			ringkas:
				'Impor daftar mata pelajaran lengkap dengan KKM, lingkup materi, dan tujuan pembelajaran.',
			format: '.xlsx',
			icon: 'book',
			halamanTujuan: '/intrakurikuler',
			labelTujuan: 'Buka Intrakurikuler',
			modules: ['admin', 'wali_kelas'],
			pathIzin: '/intrakurikuler',
			perluWaliAtauAdmin: true
		},
		{
			key: 'tp_rl',
			kategori: 'Kurikulum & Mapel',
			judul: 'TP & Lingkup Materi',
			ringkas:
				'Impor daftar Lingkup Materi beserta Tujuan Pembelajaran langsung ke mata pelajaran tertentu.',
			format: '.xlsx',
			icon: 'book-open',
			halamanTujuan: '/intrakurikuler',
			labelTujuan: 'Buka Intrakurikuler',
			modules: ['admin', 'wali_kelas', 'guru'],
			pathIzin: '/intrakurikuler'
		},
		{
			key: 'kokurikuler',
			kategori: 'Kurikulum & Mapel',
			judul: 'Kegiatan Kokurikuler',
			ringkas: 'Impor daftar kegiatan kokurikuler beserta dimensi profil lulusan per kelas.',
			format: '.xlsx',
			icon: 'layers',
			halamanTujuan: '/kokurikuler',
			labelTujuan: 'Buka Kokurikuler',
			modules: ['admin', 'wali_kelas'],
			pathIzin: '/kokurikuler',
			perluWaliAtauAdmin: true
		},
		{
			key: 'ekstrakurikuler',
			kategori: 'Kurikulum & Mapel',
			judul: 'Ekstrakurikuler',
			ringkas:
				'Impor daftar ekstrakurikuler beserta tujuan pembinaan untuk satu kelas atau semua kelas.',
			format: '.xlsx',
			icon: 'activity',
			halamanTujuan: '/ekstrakurikuler',
			labelTujuan: 'Buka Ekstrakurikuler',
			modules: ['admin', 'wali_kelas'],
			pathIzin: '/ekstrakurikuler',
			excludePembinaEskul: true,
			perluWaliAtauAdmin: true
		},
		{
			key: 'nilai_asesmen',
			kategori: 'Nilai & Kehadiran',
			judul: 'Penilaian Mapel (Formatif, Sumatif, AS)',
			ringkas:
				'Unduh template dan impor nilai Formatif (TP per Lingkup Materi), Sumatif (STS), serta Akhir Semester (SAS) per mapel.',
			format: '.xlsx',
			icon: 'edit',
			halamanTujuan: '/asesmen-sumatif',
			labelTujuan: 'Buka Penilaian Mapel',
			modules: ['admin', 'wali_kelas', 'guru'],
			pathIzin: '/asesmen-sumatif'
		},
		{
			key: 'nilai_mapel',
			kategori: 'Nilai & Kehadiran',
			judul: 'Rekap Nilai Mapel',
			ringkas:
				'Unduh template dan impor rekap nilai sumatif maupun formatif per kelas sesuai mata pelajaran yang Anda akses.',
			format: '.xlsx',
			icon: 'chart',
			halamanTujuan: '/nilai-akhir/impor-nilai',
			labelTujuan: 'Halaman Penuh',
			modules: ['admin', 'wali_kelas', 'guru']
		},
		{
			key: 'nilai_kokurikuler',
			kategori: 'Nilai & Kehadiran',
			judul: 'Nilai Kokurikuler',
			ringkas: 'Unduh template dan impor capaian penilaian kegiatan kokurikuler yang Anda bina.',
			format: '.xlsx',
			icon: 'pen',
			halamanTujuan: '/asesmen-kokurikuler',
			labelTujuan: 'Buka Nilai Kokurikuler',
			modules: ['admin', 'wali_kelas', 'guru', 'pembina_eskul']
		},
		{
			key: 'nilai_ekstrakurikuler',
			kategori: 'Nilai & Kehadiran',
			judul: 'Nilai Ekstrakurikuler',
			ringkas: 'Unduh template dan impor nilai serta deskripsi peserta ekstrakurikuler.',
			format: '.xlsx',
			icon: 'check-square',
			halamanTujuan: '/nilai-ekstrakurikuler',
			labelTujuan: 'Buka Nilai Ekskul',
			modules: ['admin', 'wali_kelas', 'pembina_eskul'],
			pathIzin: '/nilai-ekstrakurikuler'
		},
		{
			key: 'ketidakhadiran',
			kategori: 'Nilai & Kehadiran',
			judul: 'Ketidakhadiran Rapor',
			ringkas: 'Unduh template dan impor rekap jumlah Sakit, Izin, serta Alfa murid per kelas.',
			format: '.xlsx',
			icon: 'calendar',
			halamanTujuan: '/presensi-murid?mode=rapor',
			labelTujuan: 'Buka Presensi Rapor',
			modules: ['admin', 'wali_kelas'],
			pathIzin: '/presensi-murid',
			perluWaliAtauAdmin: true
		},
		{
			key: 'catatan_wali',
			kategori: 'Nilai & Kehadiran',
			judul: 'Catatan Wali Kelas',
			ringkas:
				'Unduh template dan impor catatan perkembangan wali kelas untuk seluruh siswa di kelas.',
			format: '.xlsx',
			icon: 'pen',
			halamanTujuan: '/catatan-wali-kelas',
			labelTujuan: 'Buka Catatan Wali',
			modules: ['admin', 'wali_kelas'],
			pathIzin: '/catatan-wali-kelas',
			perluWaliAtauAdmin: true
		},
		{
			key: 'keputusan',
			kategori: 'Nilai & Kehadiran',
			judul: 'Keputusan Kenaikan / Kelulusan',
			ringkas:
				'Unduh template dan impor status kenaikan kelas atau kelulusan murid (aktif pada semester genap).',
			format: '.xlsx',
			icon: 'check',
			halamanTujuan: '/keputusan',
			labelTujuan: 'Buka Keputusan',
			modules: ['admin', 'wali_kelas'],
			pathIzin: '/keputusan',
			perluWaliAtauAdmin: true
		},
		{
			key: 'nilai_p5',
			kategori: 'Nilai & Kehadiran',
			judul: 'Nilai Projek P5',
			ringkas: 'Unduh template dan impor capaian 5 dimensi P5 (BB, MB, BSH, BSB) per projek.',
			format: '.xlsx',
			icon: 'star',
			halamanTujuan: '/p5',
			labelTujuan: 'Buka P5',
			modules: ['admin', 'wali_kelas', 'guru'],
			pathIzin: '/p5'
		},
		{
			key: 'nilai_pkl',
			kategori: 'Nilai & Kehadiran',
			judul: 'Nilai PKL / Prakerin',
			ringkas:
				'Unduh template dan impor nilai setiap tujuan pembelajaran PKL beserta catatan siswa.',
			format: '.xlsx',
			icon: 'briefcase',
			halamanTujuan: '/prakerin',
			labelTujuan: 'Buka PKL',
			modules: ['admin', 'wali_kelas'],
			pathIzin: '/prakerin',
			perluWaliAtauAdmin: true
		},
		{
			key: 'rpm',
			kategori: 'Perangkat Ajar',
			judul: 'JSON RPM',
			ringkas: 'Muat rencana pembelajaran mendalam (RPM) dan lampiran dari berkas JSON ekspor.',
			format: '.json',
			icon: 'folder',
			halamanTujuan: '/rpm',
			labelTujuan: 'Buka RPM',
			modules: ['admin', 'guru'],
			pathIzin: '/rpm'
		}
	];

	const URUTAN_KATEGORI = [
		'Data Induk & Akun',
		'Kurikulum & Mapel',
		'Nilai & Kehadiran',
		'Perangkat Ajar'
	] as const;

	let { data }: { data: PageData } = $props();

	const user = $derived(page.data.user ?? null);
	const admin = $derived(isAdminUser(user ?? undefined));
	const activeModul = $derived<ModulImpor>(
		(data.activeModul ??
			(admin
				? 'admin'
				: user?.type === 'pembina_eskul'
					? 'pembina_eskul'
					: user?.type === 'wali_kelas'
						? 'wali_kelas'
						: 'guru')) as ModulImpor
	);
	const isPembinaEskul = $derived(
		Boolean(
			data.isPembinaEskul || user?.type === 'pembina_eskul' || activeModul === 'pembina_eskul'
		)
	);
	const roleBadge = $derived(ROLE_BADGE[activeModul]);
	const kelasWaliPilihan = $derived(data.daftarKelasWali ?? []);
	const kelasAbsenPilihan = $derived(kelasWaliPilihan);
	const scopeNoteNilai = $derived.by(() => {
		if (activeModul === 'guru') {
			return 'Mode Guru Pengampu: template dan impor dibatasi hanya untuk kelas dan mata pelajaran yang Anda ampu.';
		}
		if (activeModul === 'wali_kelas') {
			return 'Mode Wali Kelas: Anda dapat mengunduh template dan mengimpor nilai seluruh mata pelajaran pada kelas perwalian.';
		}
		if (activeModul === 'admin') {
			return 'Mode Admin: Anda dapat mengunduh template dan mengimpor nilai seluruh mata pelajaran di semua kelas aktif.';
		}
		return '';
	});

	function bolehAkses(item: ItemImpor): boolean {
		if (!user) return false;
		if (item.modules && !item.modules.includes(activeModul)) return false;
		if (item.adminOnly && !(admin && activeModul === 'admin')) return false;
		if (item.excludePembinaEskul && isPembinaEskul) return false;
		if (item.key === 'nilai_kokurikuler') return data.daftarKokurikuler.length > 0;
		if (item.key === 'nilai_mapel') {
			return (
				admin || isAuthorizedUser(['input_nilai_asesmen_sumatif', 'administrasi_rekap_nilai'], user)
			);
		}
		if (item.key === 'nilai_p5' && activeModul === 'guru' && data.daftarP5Projek.length === 0) {
			return false;
		}
		if (item.perluWaliAtauAdmin && kelasWaliPilihan.length === 0) return false;
		if (admin) return true;
		if (!item.pathIzin) return true;
		const izin = resolveRoutePermission(item.pathIzin);
		if (!izin) return true;
		return isAuthorizedUser([izin], user);
	}

	const itemTersedia = $derived(DAFTAR_IMPOR.filter((item) => bolehAkses(item)));

	const grupKategori = $derived(
		URUTAN_KATEGORI.map((kategori) => ({
			kategori,
			items: itemTersedia.filter((i) => i.kategori === kategori)
		})).filter((g) => g.items.length > 0)
	);

	const activeKey = $derived.by<JenisImpor | null>(() => {
		const fromUrl = page.url.searchParams.get('jenis') as JenisImpor | null;
		if (fromUrl && itemTersedia.some((i) => i.key === fromUrl)) {
			return fromUrl;
		}
		return itemTersedia[0]?.key ?? null;
	});

	const activeItem = $derived(itemTersedia.find((i) => i.key === activeKey) ?? null);

	function pilihJenis(key: JenisImpor) {
		const params = new URLSearchParams(page.url.search);
		params.set('jenis', key);
		void goto(`/impor?${params.toString()}`, {
			replaceState: true,
			keepFocus: true,
			noScroll: true
		});
	}
</script>

<div class="space-y-4">
	<!-- Header -->
	<section
		class="rounded-2xl border border-slate-200/75 bg-white p-4 shadow-[0_2px_10px_-4px_rgba(15,23,42,0.06)] sm:p-5 dark:border-zinc-800 dark:bg-zinc-900"
	>
		<div class="flex flex-wrap items-start justify-between gap-3">
			<div>
				<div class="flex flex-wrap items-center gap-2">
					<h1 class="text-xl font-bold tracking-tight text-slate-900 dark:text-zinc-100">
						Pusat Impor Data
					</h1>
					<span
						class="inline-flex items-center rounded-lg border px-2 py-0.5 text-[11px] font-semibold {roleBadge.className}"
					>
						{roleBadge.label}
					</span>
				</div>
				<p class="mt-0.5 text-xs text-slate-600 dark:text-zinc-400">
					{#if data.semester}
						Semua impor data, kurikulum, nilai, dan kehadiran dalam satu tempat. Semester aktif:
						<strong class="text-slate-800 dark:text-zinc-200">{data.semester.nama}</strong>
						({data.semester.tahunAjaran}).
					{:else}
						Semua alur impor aplikasi dalam satu tempat. Atur semester aktif di halaman Akademik
						sebelum mengimpor.
					{/if}
				</p>
			</div>

			{#if data.hitung}
				<div class="flex flex-wrap gap-1.5 text-xs tabular-nums">
					<span
						class="inline-flex items-center rounded-lg border border-slate-200/80 bg-slate-50 px-2.5 py-1 font-semibold text-slate-700 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200"
					>
						{data.hitung.murid} murid
					</span>
					<span
						class="inline-flex items-center rounded-lg border border-slate-200/80 bg-slate-50 px-2.5 py-1 font-semibold text-slate-700 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200"
					>
						{data.hitung.kelas} kelas
					</span>
					<span
						class="inline-flex items-center rounded-lg border border-slate-200/80 bg-slate-50 px-2.5 py-1 font-semibold text-slate-700 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200"
					>
						{data.hitung.pegawai} pegawai
					</span>
				</div>
			{/if}
		</div>
	</section>

	{#if itemTersedia.length === 0}
		<div
			class="flex items-center gap-2 rounded-2xl border border-blue-200/80 bg-blue-50/75 px-4 py-3 text-xs text-blue-900 dark:border-blue-900/60 dark:bg-blue-950/40 dark:text-blue-200"
		>
			<span aria-hidden="true"><Icon name="info" class="h-4 w-4 shrink-0" /></span>
			<span>Belum ada jenis impor yang tersedia untuk peran akun Anda saat ini.</span>
		</div>
	{:else}
		<!-- Selector ringkas untuk layar kecil (< lg) -->
		<div
			class="rounded-2xl border border-slate-200/75 bg-white p-3.5 shadow-[0_2px_10px_-4px_rgba(15,23,42,0.06)] lg:hidden dark:border-zinc-800 dark:bg-zinc-900"
		>
			<label
				for="pusat-impor-mobile-select"
				class="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-zinc-300"
			>
				Pilih Jenis Data yang Ingin Diimpor
			</label>
			<div class="relative flex items-center">
				<select
					id="pusat-impor-mobile-select"
					value={activeKey ?? ''}
					onchange={(e) => pilihJenis((e.currentTarget as HTMLSelectElement).value as JenisImpor)}
					class="min-h-[44px] w-full cursor-pointer appearance-none rounded-xl border border-[#7e8b9b] bg-white pr-8 pl-3 text-xs font-semibold text-slate-900 focus:border-blue-600 focus-visible:ring-2 focus-visible:ring-blue-500/40 focus-visible:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
				>
					{#each grupKategori as grup (grup.kategori)}
						<optgroup label={grup.kategori}>
							{#each grup.items as item (item.key)}
								<option value={item.key}>{item.judul} ({item.format})</option>
							{/each}
						</optgroup>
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

		<!-- Workspace 2 kolom -->
		<div class="grid grid-cols-1 items-start gap-4 lg:grid-cols-[270px_minmax(0,1fr)]">
			<!-- Navigasi jenis impor (Desktop) -->
			<nav
				aria-label="Daftar jenis impor"
				class="hidden space-y-4 rounded-2xl border border-slate-200/75 bg-white p-3.5 shadow-[0_2px_10px_-4px_rgba(15,23,42,0.06)] lg:block dark:border-zinc-800 dark:bg-zinc-900"
			>
				{#each grupKategori as grup (grup.kategori)}
					<div class="space-y-1">
						<p
							class="px-2.5 text-[11px] font-semibold tracking-wide text-slate-600 uppercase dark:text-zinc-400"
						>
							{grup.kategori}
						</p>
						<div class="space-y-0.5">
							{#each grup.items as item (item.key)}
								{@const aktif = item.key === activeKey}
								<button
									type="button"
									onclick={() => pilihJenis(item.key)}
									aria-current={aktif ? 'page' : undefined}
									class="flex w-full cursor-pointer items-center justify-between gap-2 rounded-xl border px-2.5 py-2 text-left text-xs transition-colors focus-visible:ring-2 focus-visible:ring-blue-500/40 focus-visible:outline-none {aktif
										? 'border-blue-200 bg-blue-50/90 font-semibold text-blue-800 dark:border-blue-900/70 dark:bg-blue-950/50 dark:text-blue-200'
										: 'border-transparent font-medium text-slate-700 hover:bg-slate-50 hover:text-slate-900 dark:text-zinc-300 dark:hover:bg-zinc-800/70 dark:hover:text-zinc-100'}"
								>
									<span class="flex min-w-0 items-center gap-2">
										<span
											aria-hidden="true"
											class="shrink-0 {aktif
												? 'text-blue-600 dark:text-blue-400'
												: 'text-slate-500 dark:text-zinc-400'}"
										>
											<Icon name={item.icon} class="h-4 w-4" />
										</span>
										<span class="truncate">{item.judul}</span>
									</span>
									<span
										class="shrink-0 rounded-md px-1.5 py-0.5 text-[10px] font-medium {aktif
											? 'bg-blue-100 text-blue-800 dark:bg-blue-900/70 dark:text-blue-200'
											: 'bg-slate-100 text-slate-600 dark:bg-zinc-800 dark:text-zinc-400'}"
									>
										{item.format}
									</span>
								</button>
							{/each}
						</div>
					</div>
				{/each}
			</nav>

			<!-- Panel Impor Aktif -->
			{#if activeItem}
				<section
					class="min-w-0 rounded-2xl border border-slate-200/75 bg-white p-4 shadow-[0_2px_10px_-4px_rgba(15,23,42,0.06)] sm:p-5 dark:border-zinc-800 dark:bg-zinc-900"
				>
					<div
						class="mb-4 flex flex-wrap items-start justify-between gap-3 border-b border-slate-200/80 pb-4 dark:border-zinc-800"
					>
						<div class="flex items-start gap-3">
							<span
								aria-hidden="true"
								class="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-blue-50 text-blue-600 dark:bg-blue-950/60 dark:text-blue-400"
							>
								<Icon name={activeItem.icon} class="h-5 w-5" />
							</span>
							<div>
								<h2 class="text-base font-bold tracking-tight text-slate-900 dark:text-zinc-100">
									{activeItem.judul}
								</h2>
								<p class="mt-0.5 text-xs leading-relaxed text-slate-600 dark:text-zinc-400">
									{activeItem.ringkas}
								</p>
							</div>
						</div>

						<a
							href={activeItem.halamanTujuan}
							class="inline-flex min-h-[44px] shrink-0 cursor-pointer items-center gap-1.5 rounded-xl border border-[#7e8b9b] bg-white px-3 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-50 focus-visible:ring-2 focus-visible:ring-blue-500/40 focus-visible:outline-none sm:h-9 sm:min-h-0 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800"
						>
							{activeItem.labelTujuan}
							<span aria-hidden="true"><Icon name="right" class="h-3.5 w-3.5" /></span>
						</a>
					</div>

					{#if activeItem.key === 'siswa'}
						<ImporSiswaPanel kelasPilihan={data.daftarKelas} />
					{:else if activeItem.key === 'data_pokok'}
						<ImporPokokPanel sheets={data.sheetsPokok} />
					{:else if activeItem.key === 'nilai_mapel'}
						<ImporNilaiPanel kelasPilihan={data.daftarKelasNilai} scopeNote={scopeNoteNilai} />
					{:else}
						<ImporLainnyaPanel
							jenis={activeItem.key}
							isAdmin={admin && activeModul === 'admin'}
							{isPembinaEskul}
							activeSemesterTipe={data.activeSemesterTipe}
							kelasPilihan={data.daftarKelasNilai}
							{kelasWaliPilihan}
							{kelasAbsenPilihan}
							kelasKokurikulerPilihan={data.kelasKokurikulerPilihan}
							daftarMapel={data.daftarMapel}
							daftarKokurikuler={data.daftarKokurikuler}
							daftarEkstrakurikuler={data.daftarEkstrakurikuler}
							daftarP5Projek={data.daftarP5Projek}
							daftarPklKelompok={data.daftarPklKelompok}
						/>
					{/if}
				</section>
			{/if}
		</div>
	{/if}
</div>
