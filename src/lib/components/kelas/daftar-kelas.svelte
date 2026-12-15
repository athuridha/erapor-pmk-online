<script lang="ts">
	import { formatNiy } from '$lib/niy';
	import Icon from '$lib/components/icon.svelte';
	import type { RingkasanKelasRow } from '$lib/server/statistik-kelas';

	type Semester = { id: number; nama: string; tahunAjaran: string };
	type FilterKey = 'filterFase' | 'filterJurusan' | 'semester';
	type Props = {
		daftarKelas: RingkasanKelasRow[];
		ringkasan: {
			totalKelas: number;
			waliTerisi: number;
			tanpaWali: number;
			totalMurid: number;
			totalLakiLaki: number;
			totalPerempuan: number;
			rataMapel: number;
			persenNilai: number;
			kelasPerluPerhatian: number;
		} | null;
		semesterOptions: Semester[];
		semesterTerpilih: Semester | null;
		jurusanOptions: { id: number; kode: string; nama: string }[];
		filterJurusan: string;
		filterFase: string;
		bisaKelola: boolean;
		onfilter: (key: FilterKey, value: string) => void;
		onresetfilter: () => void;
		onhapus: (kelas: RingkasanKelasRow) => void;
	};

	let {
		daftarKelas,
		ringkasan,
		semesterOptions,
		semesterTerpilih,
		jurusanOptions,
		filterJurusan,
		filterFase,
		bisaKelola,
		onfilter,
		onresetfilter,
		onhapus
	}: Props = $props();
	let pencarian = $state('');
	let filterWali = $state('semua');
	let aksiTerbuka = $state<number | null>(null);
	const faseOptions = $derived(
		[...new Set(daftarKelas.map((kelas) => normFase(kelas.fase)).filter(Boolean))].sort()
	);
	const adaFilter = $derived(
		Boolean(pencarian || filterJurusan || filterFase || filterWali !== 'semua')
	);
	const kelasTersaring = $derived(
		daftarKelas.filter((kelas) => {
			if (filterJurusan === 'tanpa' && kelas.jurusanId !== null) return false;
			if (
				filterJurusan &&
				filterJurusan !== 'tanpa' &&
				String(kelas.jurusanId ?? '') !== filterJurusan
			)
				return false;
			if (filterFase && normFase(kelas.fase) !== normFase(filterFase)) return false;
			if (filterWali === 'terisi' && !kelas.waliKelas) return false;
			if (filterWali === 'kosong' && kelas.waliKelas) return false;
			const query = pencarian.trim().toLowerCase();
			return (
				!query ||
				[
					kelas.nama,
					kelas.jurusanKode,
					kelas.jurusanNama,
					kelas.waliKelas,
					kelas.waliKelasNip
				].some((value) => value?.toLowerCase().includes(query))
			);
		})
	);

	function normFase(value: string | null) {
		const fase = (value ?? '').trim().replace(/^fase\s+/i, '');
		return fase ? `Fase ${fase.toUpperCase()}` : '';
	}

	function resetFilter() {
		pencarian = '';
		filterWali = 'semua';
		onresetfilter();
	}

	function statusNilai(persen: number) {
		return persen >= 90 ? 'Lengkap' : persen >= 70 ? 'Baik' : 'Perlu dilengkapi';
	}
</script>

<svelte:window
	onclick={(event) => {
		if (event.target instanceof Element && !event.target.closest('[data-class-actions]'))
			aksiTerbuka = null;
	}}
	onkeydown={(event) => {
		if (event.key === 'Escape' && aksiTerbuka !== null) {
			document.getElementById(`aksi-kelas-${aksiTerbuka}`)?.focus();
			aksiTerbuka = null;
		}
	}}
/>

<section class="class-panel" aria-labelledby="judul-kelas">
	<header class="flex flex-col gap-5 p-5 sm:p-6 xl:flex-row xl:justify-between">
		<div class="min-w-0">
			<div class="flex flex-wrap items-center gap-3">
				<h1
					id="judul-kelas"
					class="text-2xl font-bold tracking-tight text-slate-900 dark:text-zinc-100"
				>
					Data Kelas
				</h1>
				<span
					class="rounded-md bg-slate-100 px-2 py-1 text-xs font-medium text-slate-600 tabular-nums dark:bg-zinc-800 dark:text-zinc-300"
					>{daftarKelas.length} rombel</span
				>
			</div>
			<p class="mt-2 text-sm leading-relaxed text-slate-500 dark:text-zinc-400">
				Kelola rombel, wali kelas, siswa, dan kelengkapan nilai.
			</p>
		</div>
		<div class="flex shrink-0 flex-wrap items-center gap-2">
			{#if bisaKelola}<a href="/master-data/jurusan" class="class-button"
					><Icon name="layers" class="h-4 w-4" /> Kelola jurusan</a
				><a href="/master-data/kelas/form" class="class-button primary"
					><Icon name="plus" class="h-4 w-4" /> Tambah kelas</a
				>{/if}
		</div>
	</header>

	<div
		class="flex flex-wrap items-center gap-3 border-y border-slate-200 bg-slate-50/60 px-5 py-3 sm:px-6 dark:border-zinc-800 dark:bg-zinc-800/30"
	>
		<span aria-hidden="true" class="text-slate-400"><Icon name="calendar" class="h-4 w-4" /></span>
		<label for="semester-kelas" class="text-xs font-medium text-slate-500 dark:text-zinc-400"
			>Tahun ajaran &amp; semester</label
		>
		{#if semesterOptions.length > 0}<select
				id="semester-kelas"
				class="class-select semester-select"
				value={semesterTerpilih?.id ?? ''}
				onchange={(event) => onfilter('semester', event.currentTarget.value)}
				>{#each semesterOptions as semester (semester.id)}<option value={semester.id}
						>{semester.tahunAjaran} · {semester.nama}</option
					>{/each}</select
			>
		{:else}<span class="text-xs text-amber-700 dark:text-amber-400">Belum ada semester</span>{/if}
	</div>

	{#if !semesterTerpilih}<div
			role="alert"
			class="mx-5 mt-5 flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs leading-relaxed text-amber-900 sm:mx-6 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200"
		>
			<Icon name="warning" class="h-4 w-4 shrink-0" />
			<p>
				Atur tahun ajaran dan semester terlebih dahulu di <a
					href="/akademik"
					class="font-semibold underline underline-offset-2">Akademik &amp; Jadwal</a
				>.
			</p>
		</div>{/if}

	<dl class="summary-strip" aria-label="Ringkasan seluruh kelas pada semester terpilih">
		<div>
			<dt>Kelas</dt>
			<dd>{ringkasan?.totalKelas ?? 0}</dd>
			<p>rombel terdaftar</p>
		</div>
		<div>
			<dt>Siswa</dt>
			<dd>{ringkasan?.totalMurid ?? 0}</dd>
			<p>{ringkasan?.totalLakiLaki ?? 0} L · {ringkasan?.totalPerempuan ?? 0} P</p>
		</div>
		<div>
			<dt>Wali kelas</dt>
			<dd>
				{ringkasan?.waliTerisi ?? 0}<span class="text-base font-normal text-slate-400">
					/ {ringkasan?.totalKelas ?? 0}</span
				>
			</dd>
			<p class:attention={(ringkasan?.tanpaWali ?? 0) > 0}>
				{ringkasan?.tanpaWali ? `${ringkasan.tanpaWali} belum diatur` : 'semua terisi'}
			</p>
		</div>
		<div>
			<dt>Mata pelajaran</dt>
			<dd>{ringkasan?.rataMapel ?? 0}</dd>
			<p>rata-rata per kelas</p>
		</div>
		<div>
			<dt>Kelengkapan nilai</dt>
			<dd>
				{ringkasan?.persenNilai ?? 0}<span class="text-base font-normal text-slate-400">%</span>
			</dd>
			<p class:attention={(ringkasan?.kelasPerluPerhatian ?? 0) > 0}>
				{ringkasan?.kelasPerluPerhatian
					? `${ringkasan.kelasPerluPerhatian} kelas di bawah 50%`
					: 'nilai sumatif'}
			</p>
		</div>
	</dl>

	<div class="border-t border-slate-200 px-5 py-5 sm:px-6 dark:border-zinc-800">
		<div class="class-filters">
			<div class="min-w-0">
				<label for="cari-kelas" class="filter-label">Cari kelas</label>
				<div class="relative">
					<span
						aria-hidden="true"
						class="pointer-events-none absolute inset-y-0 left-3 flex items-center text-slate-400"
						><Icon name="search" class="h-4 w-4" /></span
					><input
						id="cari-kelas"
						type="search"
						class="class-input"
						placeholder="Nama kelas, wali kelas, atau NIY…"
						bind:value={pencarian}
					/>
				</div>
			</div>
			<div class="min-w-0">
				<label for="jurusan-kelas" class="filter-label">Jurusan</label><select
					id="jurusan-kelas"
					class="class-select"
					value={filterJurusan || 'semua'}
					onchange={(event) => onfilter('filterJurusan', event.currentTarget.value)}
					><option value="semua">Semua jurusan</option
					>{#each jurusanOptions as jurusan (jurusan.id)}<option value={jurusan.id}
							>{jurusan.kode} — {jurusan.nama}</option
						>{/each}<option value="tanpa">Tanpa jurusan</option></select
				>
			</div>
			<div class="min-w-0">
				<label for="fase-kelas" class="filter-label">Fase</label><select
					id="fase-kelas"
					class="class-select"
					value={normFase(filterFase) || 'semua'}
					onchange={(event) => onfilter('filterFase', event.currentTarget.value)}
					><option value="semua">Semua fase</option>{#each faseOptions as fase (fase)}<option
							value={fase}>{fase}</option
						>{/each}</select
				>
			</div>
			<div class="min-w-0">
				<label for="wali-kelas" class="filter-label">Wali kelas</label><select
					id="wali-kelas"
					class="class-select"
					bind:value={filterWali}
					><option value="semua">Semua status</option><option value="terisi"
						>Sudah ditentukan</option
					><option value="kosong">Belum ditentukan</option></select
				>
			</div>
		</div>
		{#if adaFilter}<div
				class="mt-3 flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-zinc-400"
			>
				<p>{kelasTersaring.length} kelas sesuai filter</p>
				<button
					type="button"
					class="min-h-9 font-medium text-blue-600 hover:underline dark:text-blue-400"
					onclick={resetFilter}>Reset filter</button
				>
			</div>{/if}
	</div>

	<table class="class-table">
		<caption class="sr-only"
			>Daftar kelas, wali kelas, siswa, nilai, dan presensi pada semester terpilih</caption
		>
		<thead
			><tr
				><th scope="col" class="name-cell">Kelas / Rombel</th><th scope="col" class="teacher-cell"
					>Wali kelas</th
				><th scope="col" class="students-cell">Siswa</th><th scope="col" class="grades-cell"
					>Kelengkapan nilai</th
				><th scope="col" class="attendance-cell"
					>Presensi <span class="font-normal">S / I / A</span></th
				><th scope="col" class="actions-cell"><span class="sr-only">Aksi</span></th></tr
			></thead
		>
		<tbody>
			{#each kelasTersaring as kelas (kelas.id)}
				<tr>
					<td class="name-cell"
						><a
							href={`/master-data/kelas/${kelas.id}`}
							class="font-semibold text-slate-900 hover:text-blue-600 hover:underline dark:text-zinc-100 dark:hover:text-blue-400"
							>{kelas.nama}</a
						>{#if kelas.jurusanNama}<p
								class="mt-1 text-xs leading-relaxed text-slate-500 dark:text-zinc-400"
							>
								{kelas.jurusanNama}
							</p>{/if}
						<div
							class="mt-2 flex flex-wrap items-center gap-2 text-[11px] text-slate-500 dark:text-zinc-400"
						>
							{#if kelas.fase}<span
									class="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 dark:border-zinc-700 dark:bg-zinc-800"
									>{normFase(kelas.fase)}</span
								>{/if}<span>{kelas.jumlahMapel} mapel</span>
						</div></td
					>
					<td class="teacher-cell" data-label="Wali kelas"
						>{#if kelas.waliKelas}<p
								class="text-xs font-medium leading-relaxed text-slate-700 dark:text-zinc-200"
							>
								{kelas.waliKelas}
							</p>
							{#if formatNiy(kelas.waliKelasNip)}<p
									class="mt-1 break-all text-[11px] text-slate-400 dark:text-zinc-500"
								>
									{formatNiy(kelas.waliKelasNip)}
								</p>{/if}{:else if bisaKelola}<a
								href={`/master-data/kelas/form/${kelas.id}`}
								class="text-xs font-medium text-amber-700 underline-offset-4 hover:underline dark:text-amber-400"
								>Belum ditentukan</a
							>{:else}<span class="text-xs text-slate-400">Belum ditentukan</span>{/if}</td
					>
					<td class="students-cell" data-label="Siswa"
						><p class="text-sm font-semibold text-slate-800 tabular-nums dark:text-zinc-200">
							{kelas.jumlahMurid}
						</p>
						<p
							class="mt-1 text-[11px] whitespace-nowrap text-slate-400 tabular-nums dark:text-zinc-500"
						>
							{kelas.jumlahLakiLaki} L · {kelas.jumlahPerempuan} P
						</p></td
					>
					<td class="grades-cell" data-label="Nilai"
						><div>
							<div class="flex items-center justify-between gap-2 text-xs">
								<span class="font-semibold text-slate-800 tabular-nums dark:text-zinc-200"
									>{kelas.persenNilai}%</span
								><span class="text-[10px] text-slate-500 dark:text-zinc-400"
									>{statusNilai(kelas.persenNilai)}</span
								>
							</div>
							<div
								class="my-2 h-1.5 overflow-hidden rounded-full bg-slate-100 dark:bg-zinc-800"
								role="progressbar"
								aria-label={`Kelengkapan nilai ${kelas.nama}`}
								aria-valuenow={kelas.persenNilai}
								aria-valuemin={0}
								aria-valuemax={100}
							>
								<div
									class="h-full rounded-full"
									class:bg-amber-500={kelas.persenNilai < 50}
									class:bg-blue-600={kelas.persenNilai >= 50 && kelas.persenNilai < 90}
									class:bg-emerald-500={kelas.persenNilai >= 90}
									style:width={`${Math.max(0, Math.min(100, kelas.persenNilai))}%`}
								></div>
							</div>
							<p class="text-[11px] text-slate-400 tabular-nums dark:text-zinc-500">
								{kelas.nilaiTerisi} / {kelas.nilaiDiharapkan} nilai
							</p>
						</div></td
					>
					<td class="attendance-cell" data-label="Sakit / Izin / Alfa"
						><div class="text-xs text-slate-600 tabular-nums dark:text-zinc-300">
							<p aria-label={`Sakit ${kelas.sakit}, izin ${kelas.izin}, alfa ${kelas.alfa}`}>
								{kelas.sakit} <span class="px-0.5 text-slate-300 dark:text-zinc-600">/</span>
								{kelas.izin} <span class="px-0.5 text-slate-300 dark:text-zinc-600">/</span>
								{kelas.alfa}
							</p>
							<p class="mt-1 text-[11px] text-slate-400 dark:text-zinc-500">
								{kelas.muridDenganPresensi} siswa tercatat
							</p>
						</div></td
					>
					<td class="actions-cell"
						><div class="flex items-center justify-end gap-1.5">
							<a href={`/master-data/kelas/${kelas.id}`} class="class-button detail-button"
								>Detail</a
							>{#if bisaKelola}<div
									class="relative shrink-0"
									data-class-actions
									role="group"
									aria-label={`Aksi kelas ${kelas.nama}`}
									onfocusout={(event) => {
										if (!event.currentTarget.contains(event.relatedTarget as Node | null))
											aksiTerbuka = null;
									}}
								>
									<button
										id={`aksi-kelas-${kelas.id}`}
										type="button"
										class="more-button"
										aria-label={`Aksi lainnya untuk kelas ${kelas.nama}`}
										aria-expanded={aksiTerbuka === kelas.id}
										aria-controls={aksiTerbuka === kelas.id ? `menu-kelas-${kelas.id}` : undefined}
										onclick={() => (aksiTerbuka = aksiTerbuka === kelas.id ? null : kelas.id)}
										><Icon name="more-vertical" class="h-4 w-4" /></button
									>{#if aksiTerbuka === kelas.id}<div
											id={`menu-kelas-${kelas.id}`}
											class="class-menu"
										>
											<a
												href={`/master-data/kelas/form/${kelas.id}`}
												onclick={() => (aksiTerbuka = null)}
												><Icon name="edit" class="h-4 w-4" /> Ubah kelas</a
											><button
												type="button"
												class="delete-action"
												onclick={() => {
													aksiTerbuka = null;
													onhapus(kelas);
												}}><Icon name="del" class="h-4 w-4" /> Hapus kelas</button
											>
										</div>{/if}
								</div>{/if}
						</div></td
					>
				</tr>
			{:else}<tr class="empty-row"
					><td colspan="6"
						><div class="flex flex-col items-center px-5 py-16 text-center">
							<span
								class="mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-slate-100 text-slate-400 dark:bg-zinc-800"
								><Icon name={adaFilter ? 'search' : 'layers'} class="h-6 w-6" /></span
							>
							<p class="font-semibold text-slate-800 dark:text-zinc-200">
								{adaFilter ? 'Tidak ada kelas yang cocok' : 'Belum ada kelas'}
							</p>
							<p class="mt-2 max-w-sm text-sm leading-relaxed text-slate-500 dark:text-zinc-400">
								{adaFilter
									? 'Coba kata kunci lain atau reset filter untuk melihat semua kelas.'
									: 'Kelas yang terdaftar pada semester ini akan ditampilkan di sini.'}
							</p>
							{#if adaFilter}<button type="button" class="class-button mt-4" onclick={resetFilter}
									>Reset filter</button
								>{/if}
						</div></td
					></tr
				>{/each}
		</tbody>
	</table>
	<footer
		class="border-t border-slate-200 px-5 py-4 text-xs text-slate-500 tabular-nums sm:px-6 dark:border-zinc-800 dark:text-zinc-400"
	>
		Menampilkan <span class="font-medium text-slate-700 dark:text-zinc-300"
			>{kelasTersaring.length}</span
		>
		dari {daftarKelas.length} kelas pada semester terpilih
	</footer>
</section>

<style>
	.class-panel {
		border: 1px solid var(--color-slate-200);
		border-radius: 1rem;
		background: white;
		box-shadow: 0 2px 8px rgb(15 23 42 / 0.025);
	}
	.class-button {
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
		transition:
			background 150ms,
			border-color 150ms;
	}
	.class-button:hover {
		border-color: var(--color-slate-300);
		background: var(--color-slate-50);
	}
	.class-button.primary {
		border-color: var(--color-blue-600);
		background: var(--color-blue-600);
		color: white;
	}
	.class-button.primary:hover {
		background: var(--color-blue-700);
	}
	.class-select,
	.class-input {
		width: 100%;
		min-width: 0;
		min-height: 2.5rem;
		border: 1px solid var(--color-slate-200);
		border-radius: 0.5rem;
		background: white;
		padding: 0.5rem 0.75rem;
		font-size: 0.75rem;
		color: var(--color-slate-700);
	}
	.semester-select {
		width: auto;
		max-width: 100%;
		font-weight: 600;
	}
	.class-input {
		padding-left: 2.25rem;
	}
	.class-input::placeholder {
		color: var(--color-slate-400);
	}
	.class-panel :is(a, button, input, select):focus-visible {
		outline: 2px solid var(--color-blue-500);
		outline-offset: 3px;
	}
	.summary-strip {
		display: grid;
		grid-template-columns: repeat(5, minmax(0, 1fr));
		padding: 1.5rem 0;
	}
	.summary-strip > div {
		padding: 0 1.5rem;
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
		letter-spacing: -0.03em;
		line-height: 1.2;
	}
	.summary-strip p {
		color: var(--color-slate-400);
		font-size: 0.6875rem;
		line-height: 1.5;
	}
	.summary-strip p.attention {
		color: var(--color-amber-700);
	}
	.class-filters {
		display: grid;
		grid-template-columns: minmax(0, 1.6fr) minmax(0, 1.1fr) minmax(0, 0.7fr) minmax(0, 1fr);
		gap: 0.75rem;
	}
	.filter-label {
		display: block;
		margin-bottom: 0.5rem;
		color: var(--color-slate-500);
		font-size: 0.6875rem;
		font-weight: 500;
	}
	.class-table {
		width: 100%;
		table-layout: fixed;
		border-collapse: collapse;
		font-size: 0.8125rem;
	}
	.class-table th {
		border-block: 1px solid var(--color-slate-200);
		padding: 0.75rem;
		background: var(--color-slate-50);
		color: var(--color-slate-500);
		text-align: left;
		font-size: 0.6875rem;
		font-weight: 600;
	}
	.class-table td {
		padding: 1rem 0.75rem;
		vertical-align: top;
		overflow-wrap: anywhere;
	}
	.class-table tbody tr + tr {
		border-top: 1px solid var(--color-slate-100);
	}
	.class-table tbody tr:hover {
		background: var(--color-slate-50);
	}
	.class-table .name-cell {
		width: 25%;
		padding-left: 1.5rem;
	}
	.class-table .teacher-cell {
		width: 20%;
	}
	.class-table .students-cell {
		width: 5rem;
	}
	.class-table .attendance-cell {
		width: 7.5rem;
	}
	.class-table .actions-cell {
		width: 9rem;
		padding-right: 1.5rem;
	}
	.detail-button {
		min-height: 2.25rem;
		padding: 0.375rem 0.75rem;
		font-weight: 500;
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
	.class-menu {
		position: absolute;
		top: calc(100% + 0.375rem);
		right: 0;
		z-index: 20;
		width: 11rem;
		padding: 0.25rem;
		border: 1px solid var(--color-slate-200);
		border-radius: 0.75rem;
		background: white;
		box-shadow: 0 12px 30px rgb(15 23 42 / 0.12);
	}
	.class-menu :is(a, button) {
		display: flex;
		min-height: 2.5rem;
		width: 100%;
		align-items: center;
		gap: 0.5rem;
		padding: 0.625rem 0.75rem;
		border-radius: 0.375rem;
		color: var(--color-slate-600);
		font-size: 0.75rem;
		text-align: left;
		cursor: pointer;
	}
	.class-menu :is(a, button):hover {
		background: var(--color-slate-50);
	}
	.class-menu .delete-action {
		color: var(--color-red-600);
	}
	:global([data-theme='dark']) .class-panel {
		border-color: var(--color-zinc-800);
		background: var(--color-zinc-900);
	}
	:global([data-theme='dark']) :is(.class-button, .class-select, .class-input, .class-menu) {
		border-color: var(--color-zinc-700);
		background: var(--color-zinc-900);
		color: var(--color-zinc-200);
	}
	:global([data-theme='dark']) .class-button:hover {
		background: var(--color-zinc-800);
	}
	:global([data-theme='dark']) .class-button.primary {
		background: var(--color-blue-600);
		border-color: var(--color-blue-600);
		color: white;
	}
	:global([data-theme='dark']) .class-button.primary:hover {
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
	:global([data-theme='dark']) .summary-strip p.attention {
		color: var(--color-amber-400);
	}
	:global([data-theme='dark']) .filter-label {
		color: var(--color-zinc-400);
	}
	:global([data-theme='dark']) .class-table th {
		border-color: var(--color-zinc-800);
		background: var(--color-zinc-800);
		color: var(--color-zinc-400);
	}
	:global([data-theme='dark']) .class-table tbody tr + tr {
		border-color: var(--color-zinc-800);
	}
	:global([data-theme='dark']) .class-table tbody tr:hover {
		background: rgb(39 39 42 / 0.5);
	}
	:global([data-theme='dark']) :is(.more-button:hover, .more-button[aria-expanded='true']) {
		background: var(--color-zinc-800);
		color: var(--color-zinc-100);
	}
	:global([data-theme='dark']) .class-menu :is(a, button) {
		color: var(--color-zinc-300);
	}
	:global([data-theme='dark']) .class-menu :is(a, button):hover {
		background: var(--color-zinc-800);
	}
	:global([data-theme='dark']) .class-menu .delete-action {
		color: var(--color-red-400);
	}
	@media (max-width: 1279px) {
		.summary-strip > div {
			padding-inline: 1.25rem;
		}
		.class-filters {
			grid-template-columns: repeat(3, minmax(0, 1fr));
		}
		.class-filters > div:first-child {
			grid-column: 1 / -1;
		}
	}
	@media (max-width: 1023px) {
		.class-table,
		.class-table tbody {
			display: block;
		}
		.class-table thead {
			display: none;
		}
		.class-table tbody tr:not(.empty-row) {
			display: grid;
			grid-template-columns: minmax(0, 1fr) auto;
			gap: 1rem;
			padding: 1.5rem;
			border-top: 1px solid var(--color-slate-100);
		}
		.class-table td {
			display: block;
			width: auto !important;
			padding: 0;
		}
		.class-table .name-cell {
			grid-column: 1;
			grid-row: 1;
			padding: 0;
		}
		.class-table .actions-cell {
			grid-column: 2;
			grid-row: 1;
			padding: 0;
		}
		.class-table :is(.teacher-cell, .students-cell, .grades-cell, .attendance-cell) {
			display: grid;
			grid-template-columns: 7rem minmax(0, 1fr);
			gap: 0.75rem;
			grid-column: 1 / -1;
		}
		.class-table td[data-label]::before {
			content: attr(data-label);
			color: var(--color-slate-400);
			font-size: 0.6875rem;
			padding-top: 0.125rem;
		}
		.class-table .teacher-cell > p + p,
		.class-table .students-cell > p + p {
			grid-column: 2;
			margin-top: -0.5rem;
		}
		:global([data-theme='dark']) .class-table tbody tr:not(.empty-row) {
			border-color: var(--color-zinc-800);
		}
	}
	@media (max-width: 639px) {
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
		.summary-strip > div:last-child {
			grid-column: 1 / -1;
		}
		.summary-strip dd {
			font-size: 1.5rem;
		}
		.class-filters {
			grid-template-columns: repeat(2, minmax(0, 1fr));
		}
		.class-filters > div:nth-child(2) {
			grid-column: 1 / -1;
		}
		.class-table tbody tr:not(.empty-row) {
			padding: 1.25rem;
		}
		.class-table :is(.teacher-cell, .students-cell, .grades-cell, .attendance-cell) {
			grid-template-columns: 6rem minmax(0, 1fr);
		}
		.class-button,
		.class-select,
		.class-input {
			min-height: 2.75rem;
		}
		.more-button {
			width: 2.75rem;
			height: 2.75rem;
		}
	}
</style>
