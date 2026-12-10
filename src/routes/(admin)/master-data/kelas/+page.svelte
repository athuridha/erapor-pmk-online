<script lang="ts">
	import { goto, invalidate } from '$app/navigation';
	import { page } from '$app/state';
	import FormEnhance from '$lib/components/form-enhance.svelte';
	import Icon from '$lib/components/icon.svelte';
	import { faseBadgeClass } from '$lib/components/kelas/fase';
	import { isAdminUser } from '../../../pengguna/permissions';
	import type { PageData } from './$types';

	let { data } = $props<{ data: PageData }>();

	let cariKelas = $state('');
	let filterWali = $state<'semua' | 'terisi' | 'kosong'>('semua');
	let kelasHapus = $state<RingkasanKelas | null>(null);

	const bisaKelola = $derived(isAdminUser(page.data.user));

	interface RingkasanKelas {
		id: number;
		nama: string;
		fase: string | null;
		jurusanId: number | null;
		jurusanKode: string | null;
		jurusanNama: string | null;
		waliKelas: string | null;
		waliKelasNip: string | null;
		jumlahMurid: number;
		jumlahLakiLaki: number;
		jumlahPerempuan: number;
		jumlahMapel: number;
		nilaiTerisi: number;
		nilaiDiharapkan: number;
		persenNilai: number;
		rataNilai: number | null;
		sakit: number;
		izin: number;
		alfa: number;
		muridDenganPresensi: number;
		perluPerhatian: boolean;
	}

	/**
	 * Normalize legacy fase variants ("F", "Fase F", "fase f") into canonical "Fase F".
	 */
	function normFase(value: string | null | undefined): string {
		const teks = (value ?? '').trim();
		if (!teks) return '';
		const tanpaPrefiks = teks.replace(/^fase\s+/i, '');
		return `Fase ${tanpaPrefiks.toUpperCase()}`;
	}

	const daftarKelas = $derived((data.daftarKelas ?? []) as RingkasanKelas[]);
	const ringkasan = $derived(data.ringkasan ?? null);
	const semesterOptions = $derived(data.semesterOptions ?? []);
	const semesterTerpilih = $derived(data.semesterTerpilih ?? null);
	const jurusanOptions = $derived(data.jurusanOptions ?? []);

	const filterJurusan = $derived(page.url.searchParams.get('filterJurusan') ?? '');
	const filterFase = $derived(normFase(page.url.searchParams.get('filterFase')));
	const faseOptions = $derived(
		[...new Set(daftarKelas.map((kelas) => normFase(kelas.fase)).filter(Boolean))].sort((a, b) =>
			a.localeCompare(b, 'id')
		)
	);

	const kelasTersaring = $derived.by(() => {
		const query = cariKelas.trim().toLowerCase();
		return daftarKelas.filter((kelas) => {
			if (filterJurusan === 'tanpa' && kelas.jurusanId != null) return false;
			if (
				filterJurusan &&
				filterJurusan !== 'tanpa' &&
				String(kelas.jurusanId ?? '') !== filterJurusan
			) {
				return false;
			}
			if (filterFase && normFase(kelas.fase) !== filterFase) return false;
			if (filterWali === 'terisi' && !kelas.waliKelas) return false;
			if (filterWali === 'kosong' && kelas.waliKelas) return false;
			if (!query) return true;
			return (
				kelas.nama.toLowerCase().includes(query) ||
				(kelas.jurusanKode ?? '').toLowerCase().includes(query) ||
				(kelas.jurusanNama ?? '').toLowerCase().includes(query) ||
				(kelas.waliKelas ?? '').toLowerCase().includes(query) ||
				(kelas.waliKelasNip ?? '').toLowerCase().includes(query)
			);
		});
	});

	function statusNilai(persen: number) {
		if (persen >= 90) {
			return {
				label: 'Lengkap',
				cls: 'bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800'
			};
		}
		if (persen >= 70) {
			return {
				label: 'Baik',
				cls: 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800'
			};
		}
		return {
			label: 'Perlu dilengkapi',
			cls: 'bg-red-50 text-red-800 border-red-200 dark:bg-red-950/60 dark:text-red-300 dark:border-red-800'
		};
	}

	function gantiFilterUrl(key: 'filterFase' | 'filterJurusan' | 'semester', value: string) {
		const params = new URLSearchParams(page.url.search);
		if (value && value !== 'semua') params.set(key, value);
		else params.delete(key);
		const query = params.toString();
		goto(`/master-data/kelas${query ? `?${query}` : ''}`, { invalidateAll: true });
	}

	const hapusTerhalang = $derived(
		kelasHapus != null && (kelasHapus.jumlahMurid > 0 || kelasHapus.jumlahMapel > 0)
	);
</script>

<div class="space-y-5">
	<section
		class="rounded-2xl border border-slate-200/75 bg-white p-4 shadow-[0_2px_10px_-4px_rgba(15,23,42,0.06)] sm:p-5 dark:border-zinc-800 dark:bg-zinc-900"
	>
		<div class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
			<div>
				<h1 class="text-xl font-bold tracking-tight text-slate-900 dark:text-zinc-100">
					Data Kelas
				</h1>
				<p class="mt-0.5 text-xs text-slate-600 dark:text-zinc-400">
					Kelola rombongan belajar (rombel), fase, wali kelas, siswa, mata pelajaran, dan progres
					nilai.
				</p>
			</div>
			<div class="flex flex-wrap items-center gap-2">
				{#if semesterOptions.length > 1}
					<div class="relative inline-flex items-center">
						<span
							aria-hidden="true"
							class="pointer-events-none absolute left-3 text-blue-600 dark:text-blue-400"
						>
							<Icon name="calendar" class="h-3.5 w-3.5" />
						</span>
						<select
							aria-label="Pilih tahun ajaran dan semester"
							class="h-8 cursor-pointer rounded-xl border border-slate-200 bg-slate-50 pr-3 pl-8 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-100 focus:border-blue-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
							value={semesterTerpilih ? String(semesterTerpilih.id) : ''}
							onchange={(e) => gantiFilterUrl('semester', e.currentTarget.value)}
						>
							{#each semesterOptions as opsi (opsi.id)}
								<option value={String(opsi.id)}>
									{opsi.nama} · {opsi.tahunAjaran}
								</option>
							{/each}
						</select>
					</div>
				{:else if semesterTerpilih}
					<span
						class="inline-flex h-8 w-fit items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs font-semibold text-slate-700 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200"
					>
						<span aria-hidden="true" class="text-blue-600 dark:text-blue-400">
							<Icon name="calendar" class="h-3.5 w-3.5" />
						</span>
						<span>{semesterTerpilih.nama} · {semesterTerpilih.tahunAjaran}</span>
					</span>
				{/if}
				{#if bisaKelola}
					<a
						class="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl border border-[#7e8b9b] bg-white px-3.5 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800"
						href="/master-data/jurusan"
					>
						<Icon name="layers" class="h-4 w-4" />
						Kelola Jurusan
					</a>
					<a
						class="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl bg-blue-600 px-3.5 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-blue-700"
						href="/master-data/kelas/form"
					>
						<Icon name="plus" class="h-4 w-4" />
						Tambah Kelas
					</a>
				{/if}
			</div>
		</div>

		{#if !semesterTerpilih}
			<div
				class="mt-4 flex items-center gap-2.5 rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-950 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200"
				role="alert"
			>
				<span aria-hidden="true" class="shrink-0 text-amber-700 dark:text-amber-400">
					<Icon name="warning" class="h-4 w-4" />
				</span>
				<span>
					Belum ada semester yang bisa ditampilkan. Setel tahun ajaran dan semester terlebih dahulu
					di menu Akademik &amp; Jadwal.
				</span>
			</div>
		{/if}

		<div
			class="mt-4 grid grid-cols-2 divide-y divide-slate-200 rounded-xl border border-slate-200/80 bg-slate-50/70 sm:grid-cols-3 lg:grid-cols-5 lg:divide-x lg:divide-y-0 dark:border-zinc-800 dark:bg-zinc-800/40 dark:divide-zinc-800"
		>
			<div class="px-3.5 py-2.5">
				<div class="text-[11px] font-medium text-slate-600 dark:text-zinc-400">Rombel</div>
				<div class="mt-0.5 text-lg font-bold text-slate-900 tabular-nums dark:text-zinc-100">
					{ringkasan?.totalKelas ?? 0}
				</div>
				<div class="text-[11px] text-slate-500 dark:text-zinc-400">kelas terdaftar</div>
			</div>
			<div class="px-3.5 py-2.5">
				<div class="text-[11px] font-medium text-slate-600 dark:text-zinc-400">Wali Kelas</div>
				<div class="mt-0.5 text-lg font-bold text-slate-900 tabular-nums dark:text-zinc-100">
					{ringkasan?.waliTerisi ?? 0}/{ringkasan?.totalKelas ?? 0}
				</div>
				<div
					class="text-[11px] {(ringkasan?.tanpaWali ?? 0) > 0
						? 'font-medium text-amber-600 dark:text-amber-400'
						: 'text-slate-500 dark:text-zinc-400'}"
				>
					{(ringkasan?.tanpaWali ?? 0) > 0
						? `${ringkasan?.tanpaWali} belum diatur`
						: 'semua terisi'}
				</div>
			</div>
			<div class="px-3.5 py-2.5">
				<div class="text-[11px] font-medium text-slate-600 dark:text-zinc-400">Siswa</div>
				<div class="mt-0.5 text-lg font-bold text-slate-900 tabular-nums dark:text-zinc-100">
					{ringkasan?.totalMurid ?? 0}
				</div>
				<div class="text-[11px] text-slate-500 tabular-nums dark:text-zinc-400">
					{ringkasan?.totalLakiLaki ?? 0} L / {ringkasan?.totalPerempuan ?? 0} P
				</div>
			</div>
			<div class="px-3.5 py-2.5">
				<div class="text-[11px] font-medium text-slate-600 dark:text-zinc-400">Mata Pelajaran</div>
				<div class="mt-0.5 text-lg font-bold text-slate-900 tabular-nums dark:text-zinc-100">
					{ringkasan?.rataMapel ?? 0}
				</div>
				<div class="text-[11px] text-slate-500 dark:text-zinc-400">rata-rata per kelas</div>
			</div>
			<div class="col-span-2 px-3.5 py-2.5 sm:col-span-1">
				<div class="text-[11px] font-medium text-slate-600 dark:text-zinc-400">
					Kelengkapan Nilai
				</div>
				<div class="mt-0.5 text-lg font-bold text-slate-900 tabular-nums dark:text-zinc-100">
					{ringkasan?.persenNilai ?? 0}%
				</div>
				<div
					class="text-[11px] {(ringkasan?.kelasPerluPerhatian ?? 0) > 0
						? 'font-medium text-amber-600 dark:text-amber-400'
						: 'text-slate-500 dark:text-zinc-400'}"
				>
					{(ringkasan?.kelasPerluPerhatian ?? 0) > 0
						? `${ringkasan?.kelasPerluPerhatian} kelas < 50%`
						: 'nilai sumatif'}
				</div>
			</div>
		</div>
	</section>

	<section
		class="rounded-2xl border border-slate-200/75 bg-white shadow-[0_2px_10px_-4px_rgba(15,23,42,0.06)] dark:border-zinc-800 dark:bg-zinc-900"
	>
		<div class="border-b border-slate-200 p-4 sm:p-5 dark:border-zinc-800">
			<div class="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
				<div class="min-w-0">
					<label
						for="filter-semester"
						class="mb-1 block text-xs font-semibold text-slate-700 dark:text-zinc-300"
					>
						Semester
					</label>
					<div class="relative">
						<select
							id="filter-semester"
							class="h-9 w-full appearance-none rounded-xl border border-[#7e8b9b] bg-white pr-8 pl-3 text-xs font-medium text-slate-900 transition-colors focus:border-blue-600 focus:outline-none dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:border-blue-400"
							value={semesterTerpilih?.id ?? ''}
							onchange={(e) => {
								const val = (e.currentTarget as HTMLSelectElement).value;
								goto(val ? `/master-data/kelas?semester=${val}` : '/master-data/kelas', {
									invalidateAll: true
								});
							}}
						>
							<option value="">Pilih Semester</option>
							{#each semesterOptions as semester (semester.id)}
								<option value={semester.id}>{semester.nama} ({semester.tahunAjaran})</option>
							{/each}
						</select>
						<span
							aria-hidden="true"
							class="pointer-events-none absolute inset-y-0 right-2.5 flex items-center text-slate-500 dark:text-zinc-400"
						>
							<Icon name="down" class="h-3.5 w-3.5" />
						</span>
					</div>
				</div>

				<div class="min-w-0">
					<label
						for="filter-jurusan"
						class="mb-1 block text-xs font-semibold text-slate-700 dark:text-zinc-300"
					>
						Jurusan
					</label>
					<div class="relative">
						<select
							id="filter-jurusan"
							class="h-9 w-full appearance-none rounded-xl border border-[#7e8b9b] bg-white pr-8 pl-3 text-xs font-medium text-slate-900 transition-colors focus:border-blue-600 focus:outline-none dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:border-blue-400"
							value={filterJurusan || 'semua'}
							onchange={(e) =>
								gantiFilterUrl('filterJurusan', (e.currentTarget as HTMLSelectElement).value)}
						>
							<option value="semua">Semua jurusan</option>
							{#each jurusanOptions as jur (jur.id)}
								<option value={String(jur.id)}>{jur.kode} - {jur.nama}</option>
							{/each}
							<option value="tanpa">Tanpa jurusan</option>
						</select>
						<span
							aria-hidden="true"
							class="pointer-events-none absolute inset-y-0 right-2.5 flex items-center text-slate-500 dark:text-zinc-400"
						>
							<Icon name="down" class="h-3.5 w-3.5" />
						</span>
					</div>
				</div>

				<div class="min-w-0">
					<label
						for="filter-fase"
						class="mb-1 block text-xs font-semibold text-slate-700 dark:text-zinc-300"
					>
						Fase / Tingkat
					</label>
					<div class="relative">
						<select
							id="filter-fase"
							class="h-9 w-full appearance-none rounded-xl border border-[#7e8b9b] bg-white pr-8 pl-3 text-xs font-medium text-slate-900 transition-colors focus:border-blue-600 focus:outline-none dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:border-blue-400"
							value={filterFase || 'semua'}
							onchange={(e) =>
								gantiFilterUrl('filterFase', (e.currentTarget as HTMLSelectElement).value)}
						>
							<option value="semua">Semua fase</option>
							{#each faseOptions as fase (fase)}
								<option value={fase}>{fase}</option>
							{/each}
						</select>
						<span
							aria-hidden="true"
							class="pointer-events-none absolute inset-y-0 right-2.5 flex items-center text-slate-500 dark:text-zinc-400"
						>
							<Icon name="down" class="h-3.5 w-3.5" />
						</span>
					</div>
				</div>

				<div class="min-w-0">
					<label
						for="filter-wali"
						class="mb-1 block text-xs font-semibold text-slate-700 dark:text-zinc-300"
					>
						Status Wali Kelas
					</label>
					<div class="relative">
						<select
							id="filter-wali"
							class="h-9 w-full appearance-none rounded-xl border border-[#7e8b9b] bg-white pr-8 pl-3 text-xs font-medium text-slate-900 transition-colors focus:border-blue-600 focus:outline-none dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:border-blue-400"
							bind:value={filterWali}
						>
							<option value="semua">Semua status</option>
							<option value="terisi">Sudah ada wali kelas</option>
							<option value="kosong">Belum ada wali kelas</option>
						</select>
						<span
							aria-hidden="true"
							class="pointer-events-none absolute inset-y-0 right-2.5 flex items-center text-slate-500 dark:text-zinc-400"
						>
							<Icon name="down" class="h-3.5 w-3.5" />
						</span>
					</div>
				</div>

				<div class="min-w-0">
					<label
						for="filter-cari"
						class="mb-1 block text-xs font-semibold text-slate-700 dark:text-zinc-300"
					>
						Cari Kelas / Wali Kelas
					</label>
					<div
						class="flex h-9 items-center gap-2 rounded-xl border border-[#7e8b9b] bg-white px-2.5 transition-colors focus-within:border-blue-600 dark:border-zinc-600 dark:bg-zinc-900 dark:focus-within:border-blue-400"
					>
						<span aria-hidden="true" class="shrink-0 text-slate-500 dark:text-zinc-400">
							<Icon name="search" class="h-3.5 w-3.5" />
						</span>
						<input
							id="filter-cari"
							type="search"
							placeholder="Nama rombel, wali kelas, atau NIP..."
							class="min-w-0 flex-1 bg-transparent text-xs text-slate-900 placeholder:text-slate-500 focus:outline-none dark:text-zinc-100 dark:placeholder:text-zinc-400"
							bind:value={cariKelas}
						/>
					</div>
				</div>
			</div>
		</div>

		<div class="p-4 sm:p-5">
			{#if kelasTersaring.length === 0}
				<div
					class="rounded-xl border border-dashed border-slate-300 p-8 text-center dark:border-zinc-700"
				>
					<p class="text-sm font-semibold text-slate-800 dark:text-zinc-200">
						Tidak ada kelas yang cocok
					</p>
					<p class="mt-1 text-xs text-slate-600 dark:text-zinc-400">
						{#if cariKelas || filterFase || filterJurusan || filterWali !== 'semua'}
							Ubah filter atau kata kunci pencarian untuk menampilkan rombel.
						{:else}
							Belum ada kelas terdaftar pada semester ini.
						{/if}
					</p>
				</div>
			{:else}
				<div class="space-y-3 lg:hidden">
					{#each kelasTersaring as kelas (kelas.id)}
						{@const faseLabel = normFase(kelas.fase)}
						<div
							class="rounded-xl border border-slate-200/80 bg-white p-3.5 dark:border-zinc-800 dark:bg-zinc-900"
						>
							<div class="flex items-start justify-between gap-2">
								<div class="min-w-0">
									<div class="flex flex-wrap items-center gap-1.5">
										<a
											class="font-semibold text-blue-600 hover:underline dark:text-blue-400"
											href="/master-data/kelas/{kelas.id}"
										>
											{kelas.nama}
										</a>
										{#if faseLabel}
											<span
												class={`inline-flex items-center rounded-md px-1.5 py-0.5 text-[10px] font-semibold ring-1 ring-inset ${faseBadgeClass(faseLabel)}`}
											>
												{faseLabel}
											</span>
										{/if}
									</div>
									{#if kelas.jurusanNama}
										<p class="mt-0.5 text-[11px] font-medium text-slate-500 dark:text-zinc-400">
											{kelas.jurusanNama}
										</p>
									{/if}
									<p class="mt-1 text-xs text-slate-700 dark:text-zinc-300">
										{#if kelas.waliKelas}
											<span class="font-medium">{kelas.waliKelas}</span>
											{#if kelas.waliKelasNip}
												<span class="text-[11px] text-slate-500 dark:text-zinc-400">
													· {kelas.waliKelasNip}
												</span>
											{/if}
										{:else}
											<span class="font-medium text-amber-700 dark:text-amber-400">
												Wali kelas belum ditentukan
											</span>
										{/if}
									</p>
								</div>
								<div class="flex shrink-0 items-center gap-1">
									<a
										class="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 text-slate-600 transition-colors hover:bg-slate-50 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"
										href="/master-data/kelas/{kelas.id}"
										title="Detail kelas {kelas.nama}"
										aria-label="Detail kelas {kelas.nama}"
									>
										<Icon name="eye" class="h-3.5 w-3.5" />
									</a>
									{#if bisaKelola}
										<a
											class="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 text-slate-600 transition-colors hover:bg-slate-50 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"
											href="/master-data/kelas/form/{kelas.id}"
											title="Edit kelas {kelas.nama}"
											aria-label="Edit kelas {kelas.nama}"
										>
											<Icon name="edit" class="h-3.5 w-3.5" />
										</a>
										<button
											type="button"
											class="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-rose-200 text-rose-600 transition-colors hover:bg-rose-50 dark:border-rose-900/60 dark:text-rose-400 dark:hover:bg-rose-950/40"
											onclick={() => (kelasHapus = kelas)}
											title="Hapus kelas {kelas.nama}"
											aria-label="Hapus kelas {kelas.nama}"
										>
											<Icon name="del" class="h-3.5 w-3.5" />
										</button>
									{/if}
								</div>
							</div>
							<div class="mt-2.5 grid grid-cols-3 gap-2 text-center">
								<div class="rounded-lg bg-slate-50 px-2 py-1.5 dark:bg-zinc-800/60">
									<p class="text-[10px] font-semibold text-slate-500 uppercase dark:text-zinc-400">
										Siswa
									</p>
									<p class="text-sm font-bold text-slate-900 tabular-nums dark:text-zinc-100">
										{kelas.jumlahMurid}
									</p>
								</div>
								<div class="rounded-lg bg-slate-50 px-2 py-1.5 dark:bg-zinc-800/60">
									<p class="text-[10px] font-semibold text-slate-500 uppercase dark:text-zinc-400">
										Mapel
									</p>
									<p class="text-sm font-bold text-slate-900 tabular-nums dark:text-zinc-100">
										{kelas.jumlahMapel}
									</p>
								</div>
								<div class="rounded-lg bg-slate-50 px-2 py-1.5 dark:bg-zinc-800/60">
									<p class="text-[10px] font-semibold text-slate-500 uppercase dark:text-zinc-400">
										Nilai
									</p>
									<p
										class="text-sm font-bold tabular-nums {kelas.persenNilai < 50
											? 'text-amber-600 dark:text-amber-400'
											: 'text-slate-800 dark:text-zinc-200'}"
									>
										{kelas.persenNilai}%
									</p>
								</div>
							</div>
						</div>
					{/each}
				</div>

				<div
					class="hidden overflow-x-auto rounded-xl border border-slate-200/80 lg:block dark:border-zinc-800"
				>
					<table class="w-full min-w-[740px] border-collapse text-left text-sm">
						<thead
							class="border-b border-slate-200 bg-slate-50/75 text-xs font-semibold text-slate-600 dark:border-zinc-800 dark:bg-zinc-800/80 dark:text-zinc-300"
						>
							<tr>
								<th class="px-3.5 py-2.5">Kelas / Rombel</th>
								<th class="px-3.5 py-2.5">Wali Kelas</th>
								<th class="px-3.5 py-2.5 text-right">Siswa</th>
								<th class="px-3.5 py-2.5 text-right">Mapel</th>
								<th class="min-w-44 px-3.5 py-2.5">Kelengkapan Nilai</th>
								<th class="px-3.5 py-2.5 text-right">Kehadiran (S/I/A)</th>
								<th class="px-3.5 py-2.5 text-right">Aksi</th>
							</tr>
						</thead>
						<tbody class="divide-y divide-slate-200/70 dark:divide-zinc-800">
							{#each kelasTersaring as kelas (kelas.id)}
								{@const status = statusNilai(kelas.persenNilai)}
								{@const faseLabel = normFase(kelas.fase)}
								<tr class="transition-colors hover:bg-slate-50/80 dark:hover:bg-zinc-800/40">
									<td class="px-3.5 py-3">
										<div class="flex flex-wrap items-center gap-1.5">
											<a
												class="font-semibold text-blue-600 hover:underline dark:text-blue-400"
												href="/master-data/kelas/{kelas.id}"
											>
												{kelas.nama}
											</a>
											{#if faseLabel}
												<span
													class={`inline-flex items-center rounded-md px-1.5 py-0.5 text-[10px] font-semibold ring-1 ring-inset ${faseBadgeClass(faseLabel)}`}
												>
													{faseLabel}
												</span>
											{/if}
										</div>
										{#if kelas.jurusanNama}
											<div class="mt-0.5 text-[11px] font-medium text-slate-500 dark:text-zinc-400">
												{kelas.jurusanNama}
											</div>
										{/if}
									</td>
									<td class="px-3.5 py-3">
										{#if kelas.waliKelas}
											<div class="text-xs font-medium text-slate-900 dark:text-zinc-100">
												{kelas.waliKelas}
											</div>
											{#if kelas.waliKelasNip}
												<div class="mt-0.5 text-[11px] text-slate-500 dark:text-zinc-400">
													{kelas.waliKelasNip}
												</div>
											{/if}
										{:else if bisaKelola}
											<a
												href="/master-data/kelas/form/{kelas.id}"
												class="inline-flex items-center gap-1 rounded-md border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-800 transition-colors hover:bg-amber-100 dark:border-amber-900/60 dark:bg-amber-950/50 dark:text-amber-300 dark:hover:bg-amber-950/80"
											>
												<span>Belum ditentukan</span>
												<Icon name="edit" class="h-3 w-3" />
											</a>
										{:else}
											<span class="text-xs text-slate-500 dark:text-zinc-400">
												Belum ditentukan
											</span>
										{/if}
									</td>
									<td class="px-3.5 py-3 text-right">
										<div
											class="text-xs font-semibold text-slate-900 tabular-nums dark:text-zinc-100"
										>
											{kelas.jumlahMurid}
										</div>
										<div
											class="text-[11px] whitespace-nowrap text-slate-500 tabular-nums dark:text-zinc-400"
										>
											{kelas.jumlahLakiLaki} L / {kelas.jumlahPerempuan} P
										</div>
									</td>
									<td
										class="px-3.5 py-3 text-right text-xs font-semibold text-slate-800 tabular-nums dark:text-zinc-200"
									>
										{kelas.jumlahMapel}
									</td>
									<td class="px-3.5 py-3">
										<div class="flex items-center gap-2">
											<div
												class="h-2 w-24 overflow-hidden rounded-full bg-slate-200 dark:bg-zinc-700"
												role="progressbar"
												aria-label={`Kelengkapan nilai ${kelas.nama}`}
												aria-valuenow={kelas.persenNilai}
												aria-valuemin={0}
												aria-valuemax={100}
											>
												<div
													class="h-full rounded-full transition-all {kelas.persenNilai < 50
														? 'bg-amber-600 dark:bg-amber-500'
														: 'bg-blue-600 dark:bg-blue-500'}"
													style="width: {kelas.persenNilai}%"
												></div>
											</div>
											<span
												class="text-xs font-semibold text-slate-800 tabular-nums dark:text-zinc-200"
											>
												{kelas.persenNilai}%
											</span>
										</div>
										<div class="mt-1 flex flex-wrap items-center gap-1.5">
											<span class="text-[11px] text-slate-500 tabular-nums dark:text-zinc-400">
												{kelas.nilaiTerisi}/{kelas.nilaiDiharapkan} nilai
											</span>
											<span
												class="inline-flex rounded border px-1.5 py-0.5 text-[10px] font-semibold {status.cls}"
											>
												{status.label}
											</span>
										</div>
									</td>
									<td class="px-3.5 py-3 text-right">
										<div class="text-xs font-medium text-slate-800 tabular-nums dark:text-zinc-200">
											{kelas.sakit} / {kelas.izin} / {kelas.alfa}
										</div>
										<div class="text-[11px] text-slate-500 tabular-nums dark:text-zinc-400">
											{kelas.muridDenganPresensi} siswa tercatat
										</div>
									</td>
									<td class="px-3.5 py-3 text-right">
										<div class="inline-flex items-center justify-end gap-1">
											<a
												class="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 transition-colors hover:bg-slate-50 hover:text-slate-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
												href="/master-data/kelas/{kelas.id}"
												title="Detail kelas {kelas.nama}"
												aria-label="Detail kelas {kelas.nama}"
											>
												<Icon name="eye" class="h-3.5 w-3.5" />
											</a>
											{#if bisaKelola}
												<a
													class="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 transition-colors hover:bg-slate-50 hover:text-blue-600 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800 dark:hover:text-blue-400"
													href="/master-data/kelas/form/{kelas.id}"
													title="Edit kelas {kelas.nama}"
													aria-label="Edit kelas {kelas.nama}"
												>
													<Icon name="edit" class="h-3.5 w-3.5" />
												</a>
												<button
													type="button"
													class="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-rose-200 bg-white text-rose-600 transition-colors hover:bg-rose-50 dark:border-rose-900/60 dark:bg-zinc-900 dark:text-rose-400 dark:hover:bg-rose-950/40"
													onclick={() => (kelasHapus = kelas)}
													title="Hapus kelas {kelas.nama}"
													aria-label="Hapus kelas {kelas.nama}"
												>
													<Icon name="del" class="h-3.5 w-3.5" />
												</button>
											{/if}
										</div>
									</td>
								</tr>
							{/each}
						</tbody>
					</table>
				</div>
			{/if}
		</div>
	</section>
</div>

{#if kelasHapus}
	<dialog class="modal-open modal" open>
		<div
			class="modal-box max-w-md rounded-2xl border border-slate-200 bg-white p-5 shadow-xl dark:border-zinc-800 dark:bg-zinc-900"
		>
			<div class="flex items-start justify-between gap-3">
				<div>
					<h2 class="text-base font-bold text-slate-900 dark:text-zinc-100">
						Hapus Kelas {kelasHapus.nama}?
					</h2>
					<p class="mt-1 text-xs text-slate-600 dark:text-zinc-400">
						Tindakan ini akan menghapus data rombel dari semester terpilih.
					</p>
				</div>
				<button
					type="button"
					class="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
					onclick={() => (kelasHapus = null)}
					aria-label="Tutup dialog"
				>
					<Icon name="close" class="h-4 w-4" />
				</button>
			</div>

			{#if hapusTerhalang}
				<div
					class="mt-4 flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200"
				>
					<span aria-hidden="true" class="mt-0.5 shrink-0 text-amber-600 dark:text-amber-400">
						<Icon name="warning" class="h-4 w-4" />
					</span>
					<div class="space-y-1">
						<p class="font-semibold">Kelas belum dapat dihapus</p>
						<p>
							Kelas ini masih memiliki
							{#if kelasHapus.jumlahMurid > 0 && kelasHapus.jumlahMapel > 0}
								<strong>{kelasHapus.jumlahMurid} siswa</strong> dan
								<strong>{kelasHapus.jumlahMapel} mata pelajaran</strong>.
							{:else if kelasHapus.jumlahMurid > 0}
								<strong>{kelasHapus.jumlahMurid} siswa</strong>.
							{:else}
								<strong>{kelasHapus.jumlahMapel} mata pelajaran</strong>.
							{/if}
							Pindahkan siswa atau hapus mata pelajarannya terlebih dahulu.
						</p>
					</div>
				</div>
			{/if}

			<FormEnhance
				action="?/hapus"
				onsuccess={async () => {
					kelasHapus = null;
					await invalidate('app:kelas');
				}}
			>
				{#snippet children({ submitting })}
					<input type="hidden" name="id" value={kelasHapus?.id ?? ''} />
					<div class="mt-5 flex items-center justify-end gap-2">
						<button
							type="button"
							class="inline-flex h-9 items-center justify-center rounded-xl border border-slate-300 bg-white px-3.5 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800"
							onclick={() => (kelasHapus = null)}
							disabled={submitting}
						>
							Batal
						</button>
						<button
							type="submit"
							class="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl bg-rose-600 px-4 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-rose-700 disabled:cursor-not-allowed disabled:opacity-50"
							disabled={submitting || hapusTerhalang}
							aria-disabled={submitting || hapusTerhalang}
							title={hapusTerhalang
								? 'Kosongkan siswa dan mata pelajaran di kelas ini terlebih dahulu'
								: 'Hapus kelas'}
						>
							{#if submitting}
								<span class="loading loading-spinner loading-xs"></span>
							{:else}
								<Icon name="del" class="h-3.5 w-3.5" />
							{/if}
							Hapus Kelas
						</button>
					</div>
				{/snippet}
			</FormEnhance>
		</div>
		<form method="dialog" class="modal-backdrop">
			<button type="button" onclick={() => (kelasHapus = null)}>Tutup</button>
		</form>
	</dialog>
{/if}
