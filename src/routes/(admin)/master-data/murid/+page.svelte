<script lang="ts">
	import { formatNamaPeserta } from '$lib/nama-peserta';
	import { goto, invalidate, pushState } from '$app/navigation';
	import { page } from '$app/state';
	import { isAdminUser } from '../../../pengguna/permissions';
	import FormEnhance from '$lib/components/form-enhance.svelte';
	import Icon from '$lib/components/icon.svelte';
	import { toast } from '$lib/components/toast.svelte';
	import { modalRoute } from '$lib/utils';
	import { onDestroy } from 'svelte';
	import MuridModals from '$lib/components/murid/modals.svelte';
	import ImportMuridModal from '$lib/components/murid/import-murid-modal.svelte';
	import MasukkanMuridModal from '$lib/components/murid/masukkan-murid-modal.svelte';
	import PindahMuridModal from '$lib/components/murid/pindah-murid-modal.svelte';
	import DaftarPanel from '$lib/components/murid/daftar-panel.svelte';
	import TabelMurid from '$lib/components/murid/tabel-murid.svelte';
	import { buildPageNumbers, OPSI_BARIS_PER_HALAMAN } from '$lib/utils/pagination';

	type BulkModalData = {
		type: 'bulk';
		selectedMurids: {
			id: number;
			nama: string;
			nis: string;
			nisn: string;
		}[];
	};

	let { data } = $props();

	// Wewenang penuh operator/admin vs wewenang wali kelas pada kelas perwaliannya.
	const canEdit = $derived(isAdminUser(page.data.user));
	const isAlumniMode = $derived(Boolean(data.isAlumniMode));
	const tahunLulusOptions = $derived(data.daftarTahunLulus ?? []);
	const kelasKelolaMasuk = $derived(data.kelasKelolaMasuk ?? []);
	const waliKelasIdSet = $derived(new Set<number>(data.waliKelasIds ?? []));
	const canKelolaKelas = $derived(canEdit || kelasKelolaMasuk.length > 0);
	const defaultTargetKelasId = $derived.by(() => {
		const candidate = Number(data.page.kelasId) || page.data.kelasAktif?.id || null;
		if (canEdit) return candidate ?? kelasKelolaMasuk[0]?.id ?? null;
		if (candidate && waliKelasIdSet.has(candidate)) return candidate;
		return kelasKelolaMasuk[0]?.id ?? null;
	});

	function canKelolaMuridRow(murid: {
		belumAdaKelas?: boolean;
		kelas?: { id?: number } | null;
	}): boolean {
		return (
			canEdit ||
			Boolean(!murid.belumAdaKelas && murid.kelas?.id != null && waliKelasIdSet.has(murid.kelas.id))
		);
	}

	// svelte-ignore state_referenced_locally
	let searchTerm = $state(data.page.search ?? '');
	let searchTimer: ReturnType<typeof setTimeout> | undefined;
	const currentPage = $derived.by(() => data.page.currentPage ?? 1);
	const totalPages = $derived.by(() => Math.max(1, data.page.totalPages ?? 1));
	const nomorHalaman = $derived(buildPageNumbers(currentPage, totalPages));

	let selectedIds = $state<Set<number>>(new Set());
	const hasSelection = $derived.by(() => selectedIds.size > 0);
	const selectableMurids = $derived.by(() =>
		isAlumniMode ? [] : data.daftarMurid.filter((murid) => canKelolaMuridRow(murid))
	);
	const selectedMurids = $derived.by(() =>
		data.daftarMurid.filter((murid) => selectedIds.has(murid.id))
	);

	$effect(() => {
		if (searchTimer) return;
		const latestSearchTerm = data.page.search ?? '';
		if (searchTerm !== latestSearchTerm) {
			searchTerm = latestSearchTerm;
		}
	});

	let formSubmitting = $state(false);
	let isBulkPhotoUploadOpen = $state(false);
	let isImportOpen = $state(false);
	let isMasukkanOpen = $state(false);
	let isMoveOpen = $state(false);
	let isNaikKelasOpen = $state(false);
	let naikKelasTujuanId = $state<number | string>('');
	let dropdownToggle: HTMLButtonElement | null = $state(null);

	type TargetMuridKeluarkan = {
		id: number;
		nama: string;
		nis?: string | null;
		nisn?: string | null;
		belumAdaKelas?: boolean;
	};

	let targetMuridKeluarkan = $state<TargetMuridKeluarkan | null>(null);
	let isKeluarkanBulkOpen = $state(false);
	let formModeKeluarkan = $state<'lepas_kelas' | 'keluar_sekolah'>('lepas_kelas');
	let formTanggalKeluar = $state(new Date().toISOString().split('T')[0]);
	let formAlasanKeluar = $state('Dikeluarkan oleh pihak sekolah (Pelanggaran Tata Tertib)');
	let formAlasanKustom = $state('');

	function bukaKeluarkanModal(murid: {
		id: number;
		nama: string;
		nis?: string | null;
		nisn?: string | null;
		belumAdaKelas?: boolean;
	}) {
		targetMuridKeluarkan = murid;
		formModeKeluarkan = murid.belumAdaKelas ? 'keluar_sekolah' : 'lepas_kelas';
		formTanggalKeluar = new Date().toISOString().split('T')[0];
		formAlasanKeluar = 'Dikeluarkan oleh pihak sekolah (Pelanggaran Tata Tertib)';
		formAlasanKustom = '';
	}

	const jurusanOptions = $derived(data.daftarJurusan ?? []);

	const kelasFilter = $derived(
		((page.data as { daftarKelas?: Array<{ id: number; nama: string }> }).daftarKelas ?? []).map(
			(kelas) => ({ value: String(kelas.id), label: kelas.nama })
		)
	);

	function setKelasFilter(value: string) {
		const params = new URLSearchParams(page.url.search);
		if (value) {
			params.set('kelas_id', value);
			params.delete('jurusan_id');
		} else {
			params.delete('kelas_id');
		}
		params.delete('page');
		void goto(`/master-data/murid${params.size ? `?${params}` : ''}`, { invalidateAll: true });
	}

	function setJurusanFilter(value: string) {
		const params = new URLSearchParams(page.url.search);
		if (value) {
			params.set('jurusan_id', value);
			params.delete('kelas_id');
		} else {
			params.delete('jurusan_id');
		}
		params.delete('page');
		void goto(`/master-data/murid${params.size ? `?${params}` : ''}`, { invalidateAll: true });
	}

	function setJkFilter(value: string) {
		const params = new URLSearchParams(page.url.search);
		if (value) params.set('jk', value);
		else params.delete('jk');
		params.delete('page');
		void goto(`/master-data/murid${params.size ? `?${params}` : ''}`, { invalidateAll: true });
	}

	function setTahunLulusFilter(value: string) {
		const params = new URLSearchParams(page.url.search);
		if (value) params.set('tahun_lulus', value);
		else params.delete('tahun_lulus');
		params.delete('page');
		void goto(`/master-data/murid${params.size ? `?${params}` : ''}`, { invalidateAll: true });
	}

	const statusTabs = $derived([
		{ key: 'aktif', label: 'Aktif', count: data.statusCounts?.aktif ?? 0 },
		...(canEdit
			? [
					{
						key: 'belum_kelas',
						label: 'Belum Ada Kelas',
						count: data.statusCounts?.belum_kelas ?? 0
					}
				]
			: []),
		{ key: 'keluar', label: 'Dikeluarkan / Keluar', count: data.statusCounts?.keluar ?? 0 },
		{ key: 'pindah', label: 'Pindah', count: data.statusCounts?.pindah ?? 0 },
		{ key: 'lulus', label: 'Lulus', count: data.statusCounts?.lulus ?? 0 },
		{ key: 'semua', label: 'Semua Status', count: data.statusCounts?.semua ?? 0 }
	]);

	async function setStatusFilter(statusKey: string) {
		const params = new SvelteURLSearchParams(page.url.search);
		if (statusKey === 'aktif') {
			params.delete('status');
		} else {
			params.set('status', statusKey);
		}
		if (statusKey === 'belum_kelas' || statusKey === 'lulus') {
			params.delete('kelas_id');
		}
		if (statusKey !== 'lulus') {
			params.delete('tahun_lulus');
		}
		params.delete('page');
		const nextQuery = params.toString();
		await goto(`${page.url.pathname}${nextQuery ? `?${nextQuery}` : ''}`, {
			replaceState: true,
			keepFocus: true
		});
	}

	function handleSubmittingChange(value: boolean) {
		formSubmitting = value;
	}

	function openBulkPhotoUploadModal() {
		// Close dropdown first with small delay
		if (dropdownToggle) {
			dropdownToggle.blur();
		}
		// Open modal after dropdown closes
		setTimeout(() => {
			isBulkPhotoUploadOpen = true;
		}, 100);
	}

	function toggleSelect(id: number, checked: boolean) {
		const next = new Set(selectedIds);
		if (checked) {
			next.add(id);
		} else {
			next.delete(id);
		}
		selectedIds = next;
	}

	function toggleSelectAll(checked: boolean) {
		if (!selectableMurids.length) {
			selectedIds = new Set();
			return;
		}
		selectedIds = checked ? new Set(selectableMurids.map((murid) => murid.id)) : new Set<number>();
	}

	function openBulkDeleteModal() {
		if (!hasSelection) return;
		const modalData: BulkModalData = {
			type: 'bulk',
			selectedMurids: selectedMurids.map((murid) => ({
				id: murid.id,
				nama: murid.nama,
				nis: murid.nis,
				nisn: murid.nisn
			}))
		};
		pushState(`${page.url.pathname}${page.url.search}`, {
			modal: {
				name: 'delete-murid',
				data: modalData
			}
		});
	}

	function openBulkMoveModal() {
		if (!hasSelection) return;
		isMoveOpen = true;
	}

	/** Naik kelas: murid terpilih dipindah ke kelas fase berikutnya (pilihan). */
	function openNaikKelasModal() {
		if (!hasSelection) return;
		naikKelasTujuanId = '';
		isNaikKelasOpen = true;
	}

	async function handleNaikKelasSuccess({ data: hasil }: { data?: Record<string, unknown> }) {
		await invalidate('app:murid');
		selectedIds = new Set();
		isNaikKelasOpen = false;
		naikKelasTujuanId = '';
		toast({
			message:
				typeof hasil?.message === 'string' ? hasil.message : 'Kenaikan kelas berhasil disimpan.',
			type: 'success',
			persist: true
		});
	}

	const kelasTujuanNaik = $derived.by(() => {
		const groups = new Map<string, typeof data.kelasTujuan>();
		for (const kelas of data.kelasTujuan ?? []) {
			const label = [kelas.tahunAjaranNama, kelas.semesterNama].filter(Boolean).join(' - ');
			const items = groups.get(label) ?? [];
			items.push(kelas);
			groups.set(label, items);
		}
		return [...groups.entries()];
	});

	function handleBulkMoveSuccess() {
		selectedIds = new Set();
	}

	import SvelteURLSearchParams from '$lib/svelte-helpers/url-search-params';

	function buildSearchUrl(rawValue: string) {
		const params = new SvelteURLSearchParams(page.url.search);
		const cleaned = rawValue.trim();
		const current = params.get('q') ?? '';
		const searchChanged = cleaned !== current;
		if (cleaned) {
			params.set('q', cleaned);
		} else {
			params.delete('q');
		}
		if (searchChanged) {
			params.delete('page');
		}
		const nextQuery = params.toString();
		const nextUrl = `${page.url.pathname}${nextQuery ? `?${nextQuery}` : ''}`;
		const currentUrl = `${page.url.pathname}${page.url.search}`;
		if (nextUrl === currentUrl) {
			return null;
		}
		return nextUrl;
	}

	async function applySearch(rawValue: string) {
		const target = buildSearchUrl(rawValue);
		if (!target) return;
		searchTimer = undefined;
		await goto(target, { replaceState: true, keepFocus: true });
	}

	function buildPageUrl(pageNumber: number) {
		const params = new SvelteURLSearchParams(page.url.search);
		const sanitized = pageNumber < 1 ? 1 : pageNumber;
		if (sanitized <= 1) {
			params.delete('page');
		} else {
			params.set('page', String(sanitized));
		}
		const nextQuery = params.toString();
		const nextUrl = `${page.url.pathname}${nextQuery ? `?${nextQuery}` : ''}`;
		const currentUrl = `${page.url.pathname}${page.url.search}`;
		if (nextUrl === currentUrl) {
			return null;
		}
		return nextUrl;
	}

	async function gotoPage(pageNumber: number) {
		const target = buildPageUrl(pageNumber);
		if (!target) return;
		await goto(target, { replaceState: true, keepFocus: true });
	}

	async function gotoPerHalaman(jumlah: number) {
		const params = new SvelteURLSearchParams(page.url.search);
		params.set('per_page', String(jumlah));
		params.delete('page');
		const nextQuery = params.toString();
		await goto(`${page.url.pathname}${nextQuery ? `?${nextQuery}` : ''}`, {
			replaceState: true,
			keepFocus: true
		});
	}

	function handlePageClick(pageNumber: number) {
		if (pageNumber === currentPage) return;
		void gotoPage(pageNumber);
	}

	function handleSearchInput(event: Event) {
		const value = (event.currentTarget as HTMLInputElement).value;
		searchTerm = value;
		if (searchTimer) {
			clearTimeout(searchTimer);
		}
		searchTimer = setTimeout(() => {
			void applySearch(value);
		}, 400);
	}

	function submitSearch(event: Event) {
		event.preventDefault();
		if (searchTimer) {
			clearTimeout(searchTimer);
			searchTimer = undefined;
		}
		void applySearch(searchTerm);
	}

	onDestroy(() => {
		if (searchTimer) {
			clearTimeout(searchTimer);
		}
	});

	function submitBulkDelete(event: Event) {
		event.preventDefault();
		const form = document.getElementById('form-bulk-delete') as HTMLFormElement | null;
		if (!form || formSubmitting) return;
		form.requestSubmit();
	}

	async function handleBulkDeleteSuccess({ data }: { data?: Record<string, unknown> }) {
		const countBefore = selectedIds.size;
		await invalidate('app:murid');
		selectedIds = new Set();
		const message =
			typeof data?.message === 'string'
				? data.message
				: `${countBefore || 1} murid berhasil dihapus`;
		toast({ message, type: 'success', persist: true });
		if (page.state.modal?.name === 'delete-murid') {
			history.back();
		}
	}

	$effect(() => {
		const validIds = new Set(data.daftarMurid.map((murid) => murid.id));
		if (!validIds.size && selectedIds.size) {
			selectedIds = new Set();
			return;
		}
		let changed = false;
		for (const id of selectedIds) {
			if (!validIds.has(id)) {
				changed = true;
				break;
			}
		}
		if (changed) {
			selectedIds = new Set([...selectedIds].filter((id) => validIds.has(id)));
		}
	});

	const academicContext = $derived(data.academicContext ?? null);
	const activeSemester = $derived.by(() => {
		const context = academicContext;
		if (!context?.activeSemesterId) return null;
		for (const tahun of context.tahunAjaranList ?? []) {
			const match = tahun.semester.find((item) => item.id === context.activeSemesterId);
			if (match) {
				return {
					...match,
					tahunAjaranNama: tahun.nama
				};
			}
		}
		return null;
	});

	const kelasAktif = $derived(page.data.kelasAktif ?? null);
	const kelasAktifLabel = $derived.by(() => {
		if (!kelasAktif) return null;
		return kelasAktif.fase ? `${kelasAktif.nama} - ${kelasAktif.fase}` : kelasAktif.nama;
	});
</script>

{#if academicContext && !academicContext.activeSemesterId}
	<div
		role="alert"
		class="mb-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200"
	>
		Setel semester aktif di menu Akademik &amp; Jadwal untuk mengelola data kelas per periode.
	</div>
{/if}

<DaftarPanel
	total={data.page.totalItems ?? 0}
	deskripsi={kelasAktifLabel ?? 'Kelola identitas, kelas, dan arsip murid.'}
	semester={isAlumniMode
		? 'Alumni lintas tahun ajaran'
		: activeSemester
			? `${activeSemester.nama} · ${activeSemester.tahunAjaranNama}`
			: null}
	{statusTabs}
	statusAktif={data.page.status ?? 'aktif'}
	jumlahTerpilih={selectedIds.size}
	onstatus={setStatusFilter}
	onbatal={() => (selectedIds = new Set())}
>
	{#snippet actions()}
		<div class="flex flex-wrap items-center gap-2 max-sm:w-full">
			{#if canEdit}
				<button
					type="button"
					onclick={() => (isImportOpen = true)}
					class="inline-flex min-h-[44px] cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-[#7e8b9b] bg-white px-3 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-50 focus-visible:ring-2 focus-visible:ring-blue-500/40 focus-visible:outline-none max-sm:flex-1 sm:h-9 sm:min-h-0 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800"
					title="Impor daftar siswa dari berkas Excel atau CSV"
				>
					<span aria-hidden="true"><Icon name="import" class="h-3.5 w-3.5" /></span>
					Impor Siswa
				</button>
			{/if}
			{#if canKelolaKelas}
				<button
					type="button"
					onclick={() => (isMasukkanOpen = true)}
					class="inline-flex h-9 cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-blue-200 bg-blue-50 px-3 text-xs font-semibold text-blue-700 transition-colors hover:bg-blue-100 max-sm:flex-1 dark:border-blue-900/60 dark:bg-blue-950/50 dark:text-blue-300 dark:hover:bg-blue-950"
					title="Masukkan siswa dari kelas lain atau siswa yang belum masuk kelas aktif"
				>
					<Icon name="users" class="h-3.5 w-3.5" />
					Masukkan Siswa
				</button>
			{/if}
			<div class="flex max-sm:flex-1">
				{#if canEdit}
					<a
						class="inline-flex h-9 items-center justify-center gap-1.5 rounded-l-xl bg-blue-600 px-3.5 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-blue-700 max-sm:flex-1"
						href={`/master-data/murid/form${defaultTargetKelasId ? `?kelas_id=${defaultTargetKelasId}` : ''}`}
						use:modalRoute={'add-murid'}
					>
						<Icon name="plus" class="h-4 w-4" />
						Tambah Murid
					</a>
				{/if}
				<div class="dropdown dropdown-end">
					<button
						bind:this={dropdownToggle}
						type="button"
						tabindex="0"
						aria-label="Menu opsi murid lainnya"
						class="inline-flex h-9 items-center justify-center gap-1.5 {canEdit
							? 'rounded-r-xl border-l border-blue-500 bg-blue-600 px-2.5 text-white hover:bg-blue-700'
							: 'rounded-xl border border-slate-200 bg-white px-3 text-slate-700 hover:bg-slate-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800'} shadow-sm transition-colors"
					>
						{#if !canEdit}<span class="text-xs font-semibold">Opsi</span>{/if}
						<Icon name="down" class="h-3.5 w-3.5" />
					</button>
					<ul
						tabindex="-1"
						class="dropdown-content menu z-20 mt-2 w-52 rounded-xl border border-slate-200 bg-white p-1.5 text-xs shadow-lg dark:border-zinc-700 dark:bg-zinc-900"
					>
						<li><a href="/master-data/murid/photos">Lihat Semua Foto</a></li>
						{#if canEdit}
							<li>
								<button type="button" onclick={openBulkPhotoUploadModal} class="text-left">
									Unggah Semua Foto
								</button>
							</li>
						{/if}
						<li>
							<a href="/api/murid/download-excel" class="text-left">Unduh Murid</a>
						</li>
					</ul>
				</div>
			</div>
		</div>
	{/snippet}
	{#snippet bulkActions()}
		<div class="flex flex-wrap gap-2">
			{#if canEdit}
				<button
					class="inline-flex h-9 items-center gap-1.5 rounded-xl border border-[#7e8b9b] bg-white px-3 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800"
					type="button"
					aria-disabled={formSubmitting}
					disabled={formSubmitting}
					onclick={openBulkMoveModal}
					title="Pindahkan murid terpilih ke kelas lain"
				>
					<Icon name="move" class="h-3.5 w-3.5" />
					Pindahkan
				</button>
				<button
					class="inline-flex h-9 items-center gap-1.5 rounded-xl border border-emerald-300 bg-emerald-50 px-3 text-xs font-semibold text-emerald-800 transition-colors hover:bg-emerald-100 disabled:cursor-not-allowed disabled:opacity-50 dark:border-emerald-900/60 dark:bg-emerald-950/60 dark:text-emerald-200 dark:hover:bg-emerald-950"
					type="button"
					aria-disabled={formSubmitting}
					disabled={formSubmitting}
					onclick={openNaikKelasModal}
					title="Naikkan murid terpilih ke kelas fase berikutnya"
				>
					<Icon name="up" class="h-3.5 w-3.5" />
					Naik Kelas
				</button>
			{/if}
			{#if canKelolaKelas}
				<button
					class="inline-flex h-9 items-center gap-1.5 rounded-xl border border-amber-300 bg-amber-50 px-3 text-xs font-semibold text-amber-800 transition-colors hover:bg-amber-100 disabled:cursor-not-allowed disabled:opacity-50 dark:border-amber-900/60 dark:bg-amber-950/50 dark:text-amber-300 dark:hover:bg-amber-950/80"
					type="button"
					aria-disabled={formSubmitting}
					disabled={formSubmitting}
					onclick={() => {
						formModeKeluarkan = selectedMurids.every((m) => m.belumAdaKelas)
							? 'keluar_sekolah'
							: 'lepas_kelas';
						formTanggalKeluar = new Date().toISOString().split('T')[0];
						formAlasanKeluar = 'Dikeluarkan oleh pihak sekolah (Pelanggaran Tata Tertib)';
						formAlasanKustom = '';
						isKeluarkanBulkOpen = true;
					}}
					title="Keluarkan murid terpilih dari kelas atau sekolah"
				>
					<Icon name="close" class="h-3.5 w-3.5" />
					Keluarkan
				</button>
			{/if}
			{#if canEdit}
				<button
					class="inline-flex h-9 items-center gap-1.5 rounded-xl border border-red-300 bg-red-50 px-3 text-xs font-semibold text-red-700 transition-colors hover:bg-red-100 disabled:cursor-not-allowed disabled:opacity-50 dark:border-red-900/60 dark:bg-red-950/50 dark:text-red-300 dark:hover:bg-red-950/80"
					type="button"
					aria-disabled={formSubmitting}
					disabled={formSubmitting}
					onclick={openBulkDeleteModal}
					title="Hapus murid terpilih"
				>
					<Icon name="del" class="h-3.5 w-3.5" />
					Hapus
				</button>
			{/if}
		</div>
	{/snippet}
	{#snippet filters()}
		<form
			class="flex flex-col items-stretch gap-2 sm:flex-row sm:items-center"
			data-sveltekit-keepfocus
			data-sveltekit-replacestate
			onsubmit={submitSearch}
		>
			<!-- Cari nama murid -->
			<div class="relative flex min-w-0 flex-1 items-center">
				<span
					aria-hidden="true"
					class="pointer-events-none absolute left-3 flex items-center text-slate-500 dark:text-zinc-400"
				>
					<Icon name="search" class="h-4 w-4" />
				</span>
				<input
					type="search"
					name="q"
					aria-label="Cari nama murid, NIS, atau NISN"
					class="h-9 w-full rounded-xl border border-[#7e8b9b] bg-white pr-3 pl-9 text-xs text-slate-900 transition-colors placeholder:text-slate-500 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:placeholder:text-zinc-400 dark:focus:border-blue-400"
					value={searchTerm}
					spellcheck="false"
					placeholder={isAlumniMode ? 'Cari nama, NIS, atau NISN alumni...' : 'Cari nama murid...'}
					autocomplete="name"
					oninput={handleSearchInput}
				/>
			</div>
			{#if jurusanOptions.length > 0 && (isAlumniMode || kelasFilter.length > 1)}
				<div class="relative flex items-center sm:w-40">
					<select
						class="h-9 w-full appearance-none rounded-xl border border-[#7e8b9b] bg-white pr-8 pl-3 text-xs font-medium text-slate-900 transition-colors focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:border-blue-400"
						value={data.page.jurusanId ? String(data.page.jurusanId) : ''}
						title="Filter jurusan"
						aria-label="Filter jurusan"
						onchange={(event) => setJurusanFilter((event.currentTarget as HTMLSelectElement).value)}
					>
						<option value="">Semua jurusan</option>
						{#each jurusanOptions as jur (jur.id)}
							<option value={String(jur.id)}>{jur.kode} - {jur.nama}</option>
						{/each}
					</select>
					<span
						aria-hidden="true"
						class="pointer-events-none absolute right-2.5 flex items-center text-slate-500 dark:text-zinc-400"
					>
						<Icon name="down" class="h-3.5 w-3.5" />
					</span>
				</div>
			{/if}
			{#if isAlumniMode}
				<div class="relative flex items-center sm:w-44">
					<select
						class="h-9 w-full appearance-none rounded-xl border border-[#7e8b9b] bg-white pr-8 pl-3 text-xs font-medium text-slate-900 transition-colors focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:border-blue-400"
						value={data.page.tahunLulus ?? ''}
						title="Filter tahun lulus"
						aria-label="Filter tahun lulus"
						onchange={(event) =>
							setTahunLulusFilter((event.currentTarget as HTMLSelectElement).value)}
					>
						<option value="">Semua tahun lulus</option>
						{#each tahunLulusOptions as tahun (tahun)}
							<option value={tahun}>Lulus {tahun}</option>
						{/each}
					</select>
					<span
						aria-hidden="true"
						class="pointer-events-none absolute right-2.5 flex items-center text-slate-500 dark:text-zinc-400"
					>
						<Icon name="down" class="h-3.5 w-3.5" />
					</span>
				</div>
			{:else}
				<div class="relative flex items-center sm:w-40">
					<select
						class="h-9 w-full appearance-none rounded-xl border border-[#7e8b9b] bg-white pr-8 pl-3 text-xs font-medium text-slate-900 transition-colors focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:border-blue-400"
						value={data.page.kelasId ?? ''}
						title="Filter kelas"
						aria-label="Filter kelas"
						onchange={(event) => setKelasFilter((event.currentTarget as HTMLSelectElement).value)}
					>
						<option value="">Semua kelas</option>
						{#if canEdit}
							<option value="belum">Belum ada kelas</option>
						{/if}
						{#each kelasFilter as kelas (kelas.value)}
							<option value={kelas.value}>{kelas.label}</option>
						{/each}
					</select>
					<span
						aria-hidden="true"
						class="pointer-events-none absolute right-2.5 flex items-center text-slate-500 dark:text-zinc-400"
					>
						<Icon name="down" class="h-3.5 w-3.5" />
					</span>
				</div>
			{/if}
			<div class="relative flex items-center sm:w-36">
				<select
					class="h-9 w-full appearance-none rounded-xl border border-[#7e8b9b] bg-white pr-8 pl-3 text-xs font-medium text-slate-900 transition-colors focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:border-blue-400"
					value={data.page.jk ?? ''}
					title="Filter jenis kelamin"
					aria-label="Filter jenis kelamin"
					onchange={(event) => setJkFilter((event.currentTarget as HTMLSelectElement).value)}
				>
					<option value="">Semua JK</option>
					<option value="L">Laki-laki</option>
					<option value="P">Perempuan</option>
				</select>
				<span
					aria-hidden="true"
					class="pointer-events-none absolute right-2.5 flex items-center text-slate-500 dark:text-zinc-400"
				>
					<Icon name="down" class="h-3.5 w-3.5" />
				</span>
			</div>
			<div class="relative flex items-center sm:w-32">
				<select
					class="h-9 w-full appearance-none rounded-xl border border-[#7e8b9b] bg-white pr-8 pl-3 text-xs font-medium text-slate-900 transition-colors focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:border-blue-400"
					value={data.page.perPage}
					title="Baris per halaman"
					aria-label="Baris per halaman"
					onchange={(event) =>
						gotoPerHalaman(Number((event.currentTarget as HTMLSelectElement).value))}
				>
					{#each OPSI_BARIS_PER_HALAMAN as jumlah (jumlah)}
						<option value={jumlah}>{jumlah} / hal</option>
					{/each}
				</select>
				<span
					aria-hidden="true"
					class="pointer-events-none absolute right-2.5 flex items-center text-slate-500 dark:text-zinc-400"
				>
					<Icon name="down" class="h-3.5 w-3.5" />
				</span>
			</div>
		</form>

		{#if isAlumniMode}
			<div
				class="mt-3 flex items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-xs text-emerald-900 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-200"
			>
				<Icon name="info" class="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
				<p>
					Menampilkan seluruh data alumni yang sudah lulus lintas tahun ajaran. Anda bisa membuka
					detail untuk mengunggah arsip ijazah maupun mencetak Buku Induk dan Transkrip Nilai
					langsung tanpa perlu mengganti semester.
				</p>
			</div>
		{/if}
	{/snippet}
	<FormEnhance
		id="form-bulk-delete"
		action="?/deleteSelected"
		submitStateChange={handleSubmittingChange}
		onsuccess={handleBulkDeleteSuccess}
		showToast={false}
	>
		{#each selectedIds as id (id)}<input type="hidden" name="muridIds" value={id} />{/each}
	</FormEnhance>
	<TabelMurid
		murids={data.daftarMurid}
		pencarian={data.page.search ?? null}
		{selectedIds}
		submitting={formSubmitting}
		{canEdit}
		{canKelolaKelas}
		{isAlumniMode}
		bisaKelola={canKelolaMuridRow}
		ontoggle={toggleSelect}
		onsemua={toggleSelectAll}
		onkeluarkan={bukaKeluarkanModal}
		onpindah={(murid) => {
			selectedIds = new Set([murid.id]);
			isMoveOpen = true;
		}}
		onaktifkan={async () => {
			await invalidate('app:murid');
			toast('Status murid berhasil diaktifkan kembali.', 'success');
		}}
	/>
	{#snippet footer()}<!-- pagination -->
		{#if totalPages > 1}
			<div class="mt-4 flex flex-wrap items-center justify-center gap-1">
				<button
					type="button"
					class="inline-flex h-8 min-w-8 items-center justify-center rounded-lg border border-slate-200 bg-white px-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800"
					disabled={currentPage <= 1}
					onclick={() => handlePageClick(currentPage - 1)}
				>
					&laquo;
				</button>
				{#each nomorHalaman as nomor, index (index)}
					{#if nomor === '…'}
						<span class="inline-flex h-8 min-w-8 items-center justify-center text-xs text-slate-400"
							>…</span
						>
					{:else}
						<button
							type="button"
							class="inline-flex h-8 min-w-8 items-center justify-center rounded-xl border px-2 text-xs font-semibold tabular-nums transition-colors {nomor ===
							currentPage
								? 'border-blue-600 bg-blue-600 text-white shadow-sm'
								: 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800'}"
							onclick={() => handlePageClick(nomor)}
							aria-current={nomor === currentPage ? 'page' : undefined}
						>
							{nomor}
						</button>
					{/if}
				{/each}
				<button
					type="button"
					class="inline-flex h-8 min-w-8 items-center justify-center rounded-lg border border-slate-200 bg-white px-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800"
					disabled={currentPage >= totalPages}
					onclick={() => handlePageClick(currentPage + 1)}
				>
					&raquo;
				</button>
			</div>
		{/if}

		<p class="mt-3 text-center text-xs text-slate-500 dark:text-zinc-400">
			Menampilkan {data.daftarMurid.length} dari {data.page.totalItems ?? 0} data
		</p>
	{/snippet}
</DaftarPanel>

<MuridModals {formSubmitting} {submitBulkDelete} bind:isBulkPhotoUploadOpen />

<ImportMuridModal
	bind:isOpen={isImportOpen}
	kelasPilihan={kelasKelolaMasuk}
	defaultKelasId={data.page.kelasId && data.page.kelasId !== 'belum'
		? Number(data.page.kelasId)
		: null}
	activeSemesterLabel={activeSemester
		? `${activeSemester.nama} (${activeSemester.tahunAjaranNama})`
		: null}
/>

<MasukkanMuridModal
	bind:isOpen={isMasukkanOpen}
	canAddNew={canEdit}
	kelasPilihan={kelasKelolaMasuk}
	defaultKelasId={defaultTargetKelasId}
/>

<PindahMuridModal
	bind:isOpen={isMoveOpen}
	muridTerpilih={selectedMurids.map((murid) => ({
		id: murid.id,
		nama: murid.nama,
		nis: murid.nis
	}))}
	kelasTujuan={data.kelasTujuan ?? []}
	action="?/pindahMurid"
	onSuccess={handleBulkMoveSuccess}
/>

<!-- Modal Naik Kelas (massal) -->
{#if isNaikKelasOpen}
	<dialog class="modal modal-open bg-slate-950/45 backdrop-blur-[2px]">
		<div
			class="modal-box max-w-lg rounded-2xl border border-slate-200/80 bg-white p-5 text-slate-900 shadow-2xl dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-100"
		>
			<h3
				class="flex items-center gap-2 border-b border-slate-200 pb-3 text-base font-bold dark:border-zinc-800"
			>
				<Icon name="up" class="h-4 w-4 text-blue-600 dark:text-blue-400" />
				Naik Kelas Massal
			</h3>
			<p class="pt-3 text-xs leading-relaxed text-slate-600 dark:text-zinc-300">
				<strong>{selectedMurids.length}</strong> murid terpilih akan dipindah ke kelas tujuan. Murid yang
				sudah di kelas tujuan atau tidak punya fase lebih rendah dilaporkan gagal tanpa membatalkan sisanya.
			</p>

			<FormEnhance action="?/naikKelas" onsuccess={handleNaikKelasSuccess} showToast={false}>
				{#snippet children({ submitting, invalid })}
					{#each selectedMurids as murid (murid.id)}
						<input type="hidden" name="muridIds" value={murid.id} />
					{/each}

					{#if kelasTujuanNaik.length}
						<label class="mt-3 flex flex-col gap-1.5">
							<span class="text-xs font-semibold text-slate-700 dark:text-zinc-300"
								>Kelas tujuan (fase berikutnya)</span
							>
							<div class="relative flex items-center">
								<select
									name="kelasId"
									class="h-9 w-full appearance-none rounded-xl border border-[#7e8b9b] bg-white pr-8 pl-3 text-xs font-medium text-slate-900 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:border-blue-400"
									required
									disabled={submitting}
									bind:value={naikKelasTujuanId}
								>
									<option value="" disabled>Pilih kelas tujuan</option>
									{#each kelasTujuanNaik as [label, items] (label)}
										<optgroup {label}>
											{#each items as kelas (kelas.id)}
												<option value={kelas.id}>
													{kelas.nama}{kelas.fase ? ` (${kelas.fase})` : ''}
												</option>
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
							<span class="text-xs text-slate-500 dark:text-zinc-400">
								Kelas tujuan sebaiknya satu fase di atas kelas asal (mis. Fase E ke Fase F).
							</span>
						</label>
					{:else}
						<div
							class="mt-3 flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200"
						>
							<Icon name="warning" class="h-4 w-4 shrink-0" />
							<span>Belum ada kelas tujuan yang tersedia pada semester ini.</span>
						</div>
					{/if}

					<div
						class="mt-3 max-h-40 overflow-y-auto rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs dark:border-zinc-800 dark:bg-zinc-800/70"
					>
						<ul class="list-disc space-y-1 pl-4 text-slate-800 dark:text-zinc-200">
							{#each selectedMurids as murid (murid.id)}
								<li>
									{formatNamaPeserta(murid.nama)}
									<span class="text-slate-500 dark:text-zinc-400">({murid.kelas?.nama ?? '-'})</span
									>
								</li>
							{/each}
						</ul>
					</div>

					<div class="modal-action mt-4 border-t border-slate-200 pt-3 dark:border-zinc-800">
						<button
							type="button"
							class="inline-flex h-9 items-center rounded-xl border border-[#7e8b9b] bg-white px-3.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800"
							onclick={() => (isNaikKelasOpen = false)}
							disabled={submitting}
						>
							Batal
						</button>
						<button
							type="submit"
							class="inline-flex h-9 items-center gap-1.5 rounded-xl bg-blue-600 px-3.5 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
							disabled={submitting || invalid || !naikKelasTujuanId}
						>
							{#if submitting}
								<span class="loading loading-spinner loading-sm"></span>
							{:else}
								<Icon name="up" class="h-3.5 w-3.5" />
							{/if}
							Naikkan {selectedMurids.length} Murid
						</button>
					</div>
				{/snippet}
			</FormEnhance>
		</div>
		<form method="dialog" class="modal-backdrop bg-transparent">
			<button onclick={() => (isNaikKelasOpen = false)}>close</button>
		</form>
	</dialog>
{/if}

<!-- Modal Keluarkan Satuan -->
{#if targetMuridKeluarkan}
	<dialog class="modal modal-open bg-slate-950/45 backdrop-blur-[2px]">
		<div
			class="modal-box max-w-md rounded-2xl border border-slate-200/80 bg-white p-5 text-slate-900 shadow-2xl dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-100"
		>
			<h3
				class="flex items-center gap-2 border-b border-slate-200 pb-3 text-base font-bold text-red-700 dark:border-zinc-800 dark:text-red-400"
			>
				<Icon name="warning" class="h-4 w-4" />
				Keluarkan Murid
			</h3>
			<p class="pt-3 text-xs leading-relaxed text-slate-600 dark:text-zinc-300">
				Pilih tindakan untuk <strong>{formatNamaPeserta(targetMuridKeluarkan.nama)}</strong>
				{targetMuridKeluarkan.nis ? `(NIS: ${targetMuridKeluarkan.nis})` : ''}.
			</p>

			<FormEnhance
				action="?/keluarkanMurid"
				onsuccess={async ({ data: res }) => {
					targetMuridKeluarkan = null;
					await invalidate('app:murid');
					toast(
						typeof res?.message === 'string' ? res.message : 'Murid berhasil dikeluarkan.',
						'success'
					);
				}}
			>
				{#snippet children({ submitting })}
					<input type="hidden" name="muridId" value={targetMuridKeluarkan?.id} />
					<input type="hidden" name="modeKeluarkan" value={formModeKeluarkan} />

					<div class="mt-3 space-y-2">
						{#if !targetMuridKeluarkan?.belumAdaKelas}
							<label
								class="flex cursor-pointer items-start gap-2.5 rounded-xl border p-3 text-xs transition-colors {formModeKeluarkan ===
								'lepas_kelas'
									? 'border-blue-600 bg-blue-50/70 dark:border-blue-500 dark:bg-blue-950/35'
									: 'border-slate-200 bg-white hover:bg-slate-50 dark:border-zinc-700 dark:bg-zinc-900 dark:hover:bg-zinc-800/70'}"
							>
								<input
									type="radio"
									class="radio radio-xs radio-primary mt-0.5"
									checked={formModeKeluarkan === 'lepas_kelas'}
									onchange={() => (formModeKeluarkan = 'lepas_kelas')}
								/>
								<div>
									<div class="font-semibold text-slate-900 dark:text-zinc-100">
										Keluarkan dari Kelas Ini
									</div>
									<p class="mt-0.5 text-[11px] leading-relaxed text-slate-600 dark:text-zinc-400">
										Siswa tetap aktif di data sekolah dengan status Belum Ada Kelas sehingga bisa
										dimasukkan ke kelas lain.
									</p>
								</div>
							</label>
						{/if}

						<label
							class="flex cursor-pointer items-start gap-2.5 rounded-xl border p-3 text-xs transition-colors {formModeKeluarkan ===
							'keluar_sekolah'
								? 'border-red-600 bg-red-50/70 dark:border-red-500 dark:bg-red-950/35'
								: 'border-slate-200 bg-white hover:bg-slate-50 dark:border-zinc-700 dark:bg-zinc-900 dark:hover:bg-zinc-800/70'}"
						>
							<input
								type="radio"
								class="radio radio-xs radio-error mt-0.5"
								checked={formModeKeluarkan === 'keluar_sekolah'}
								onchange={() => (formModeKeluarkan = 'keluar_sekolah')}
							/>
							<div>
								<div class="font-semibold text-slate-900 dark:text-zinc-100">
									Keluarkan dari Sekolah (Non-Aktif)
								</div>
								<p class="mt-0.5 text-[11px] leading-relaxed text-slate-600 dark:text-zinc-400">
									Siswa berhenti, pindah sekolah, atau dikeluarkan dari sekolah.
								</p>
							</div>
						</label>
					</div>

					{#if formModeKeluarkan === 'keluar_sekolah'}
						<label class="mt-3 flex flex-col gap-1.5">
							<span class="text-xs font-semibold text-slate-700 dark:text-zinc-300"
								>Tanggal Keluar</span
							>
							<input
								type="date"
								name="tanggalKeluar"
								class="h-9 w-full rounded-xl border border-[#7e8b9b] bg-white px-3 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:border-blue-400"
								bind:value={formTanggalKeluar}
								required
							/>
						</label>

						<div class="mt-3 flex flex-col gap-1.5">
							<label
								class="text-xs font-semibold text-slate-700 dark:text-zinc-300"
								for="keluarkan-satuan-alasan">Alasan Keluar</label
							>
							<div class="relative flex items-center">
								<select
									id="keluarkan-satuan-alasan"
									class="h-9 w-full appearance-none rounded-xl border border-[#7e8b9b] bg-white pr-8 pl-3 text-xs font-medium text-slate-900 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:border-blue-400"
									bind:value={formAlasanKeluar}
									onchange={(e) => {
										const val = (e.currentTarget as HTMLSelectElement).value;
										if (val !== 'Lainnya') formAlasanKustom = '';
									}}
								>
									<option value="Dikeluarkan oleh pihak sekolah (Pelanggaran Tata Tertib)">
										Dikeluarkan oleh pihak sekolah (Pelanggaran Tata Tertib)
									</option>
									<option value="Drop Out (DO) / Putus Sekolah"
										>Drop Out (DO) / Putus Sekolah</option
									>
									<option value="Mengundurkan Diri">Mengundurkan Diri</option>
									<option value="Pindah Sekolah">Pindah Sekolah</option>
									<option value="Bekerja">Bekerja</option>
									<option value="Lainnya">Lainnya...</option>
								</select>
								<span
									aria-hidden="true"
									class="pointer-events-none absolute right-2.5 flex items-center text-slate-500 dark:text-zinc-400"
								>
									<Icon name="down" class="h-3.5 w-3.5" />
								</span>
							</div>
							{#if formAlasanKeluar === 'Lainnya'}
								<input
									type="text"
									class="mt-1.5 h-9 w-full rounded-xl border border-[#7e8b9b] bg-white px-3 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:border-blue-400"
									placeholder="Tuliskan alasan keluar..."
									bind:value={formAlasanKustom}
									required
								/>
							{/if}
							<input
								type="hidden"
								name="alasanKeluar"
								value={formAlasanKeluar === 'Lainnya' ? formAlasanKustom : formAlasanKeluar}
							/>
						</div>
					{/if}

					<div class="modal-action mt-5 border-t border-slate-200 pt-3 dark:border-zinc-800">
						<button
							type="button"
							class="inline-flex h-9 items-center rounded-xl border border-[#7e8b9b] bg-white px-3.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800"
							onclick={() => (targetMuridKeluarkan = null)}
							disabled={submitting}
						>
							Batal
						</button>
						<button
							type="submit"
							class="inline-flex h-9 items-center gap-1.5 rounded-lg {formModeKeluarkan ===
							'lepas_kelas'
								? 'bg-amber-600 hover:bg-amber-700'
								: 'bg-red-600 hover:bg-red-700'} px-3.5 text-xs font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50"
							disabled={submitting ||
								(formModeKeluarkan === 'keluar_sekolah' &&
									formAlasanKeluar === 'Lainnya' &&
									!formAlasanKustom.trim())}
						>
							{#if submitting}
								<span class="loading loading-spinner loading-sm"></span>
							{/if}
							{formModeKeluarkan === 'lepas_kelas' ? 'Keluarkan dari Kelas' : 'Keluarkan Murid'}
						</button>
					</div>
				{/snippet}
			</FormEnhance>
		</div>
		<button
			type="button"
			class="modal-backdrop bg-transparent"
			onclick={() => (targetMuridKeluarkan = null)}
			aria-label="Tutup"
		></button>
	</dialog>
{/if}

<!-- Modal Keluarkan Massal -->
{#if isKeluarkanBulkOpen}
	<dialog class="modal modal-open bg-slate-950/45 backdrop-blur-[2px]">
		<div
			class="modal-box max-w-md rounded-2xl border border-slate-200/80 bg-white p-5 text-slate-900 shadow-2xl dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-100"
		>
			<h3
				class="flex items-center gap-2 border-b border-slate-200 pb-3 text-base font-bold text-red-700 dark:border-zinc-800 dark:text-red-400"
			>
				<Icon name="warning" class="h-4 w-4" />
				Keluarkan {selectedIds.size} Murid Terpilih
			</h3>
			<p class="pt-3 text-xs leading-relaxed text-slate-600 dark:text-zinc-300">
				Pilih apakah murid terpilih dikeluarkan dari kelas ini saja atau dikeluarkan dari sekolah.
			</p>

			<FormEnhance
				action="?/keluarkanBulk"
				onsuccess={async ({ data: res }) => {
					isKeluarkanBulkOpen = false;
					selectedIds = new Set();
					await invalidate('app:murid');
					toast(
						typeof res?.message === 'string' ? res.message : 'Murid terpilih berhasil dikeluarkan.',
						'success'
					);
				}}
			>
				{#snippet children({ submitting })}
					{#each Array.from(selectedIds) as id (id)}
						<input type="hidden" name="muridIds" value={id} />
					{/each}
					<input type="hidden" name="modeKeluarkan" value={formModeKeluarkan} />

					<div class="mt-3 space-y-2">
						<label
							class="flex cursor-pointer items-start gap-2.5 rounded-xl border p-3 text-xs transition-colors {formModeKeluarkan ===
							'lepas_kelas'
								? 'border-blue-600 bg-blue-50/70 dark:border-blue-500 dark:bg-blue-950/35'
								: 'border-slate-200 bg-white hover:bg-slate-50 dark:border-zinc-700 dark:bg-zinc-900 dark:hover:bg-zinc-800/70'}"
						>
							<input
								type="radio"
								class="radio radio-xs radio-primary mt-0.5"
								checked={formModeKeluarkan === 'lepas_kelas'}
								onchange={() => (formModeKeluarkan = 'lepas_kelas')}
							/>
							<div>
								<div class="font-semibold text-slate-900 dark:text-zinc-100">
									Keluarkan dari Kelas Ini
								</div>
								<p class="mt-0.5 text-[11px] leading-relaxed text-slate-600 dark:text-zinc-400">
									Siswa dilepas menjadi Belum Ada Kelas dan dapat dimasukkan ke kelas lain.
								</p>
							</div>
						</label>

						<label
							class="flex cursor-pointer items-start gap-2.5 rounded-xl border p-3 text-xs transition-colors {formModeKeluarkan ===
							'keluar_sekolah'
								? 'border-red-600 bg-red-50/70 dark:border-red-500 dark:bg-red-950/35'
								: 'border-slate-200 bg-white hover:bg-slate-50 dark:border-zinc-700 dark:bg-zinc-900 dark:hover:bg-zinc-800/70'}"
						>
							<input
								type="radio"
								class="radio radio-xs radio-error mt-0.5"
								checked={formModeKeluarkan === 'keluar_sekolah'}
								onchange={() => (formModeKeluarkan = 'keluar_sekolah')}
							/>
							<div>
								<div class="font-semibold text-slate-900 dark:text-zinc-100">
									Keluarkan dari Sekolah (Non-Aktif)
								</div>
								<p class="mt-0.5 text-[11px] leading-relaxed text-slate-600 dark:text-zinc-400">
									Siswa diubah statusnya menjadi Keluar (non-aktif).
								</p>
							</div>
						</label>
					</div>

					{#if formModeKeluarkan === 'keluar_sekolah'}
						<label class="mt-3 flex flex-col gap-1.5">
							<span class="text-xs font-semibold text-slate-700 dark:text-zinc-300"
								>Tanggal Keluar</span
							>
							<input
								type="date"
								name="tanggalKeluar"
								class="h-9 w-full rounded-xl border border-[#7e8b9b] bg-white px-3 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:border-blue-400"
								bind:value={formTanggalKeluar}
								required
							/>
						</label>

						<div class="mt-3 flex flex-col gap-1.5">
							<label
								class="text-xs font-semibold text-slate-700 dark:text-zinc-300"
								for="keluarkan-bulk-alasan">Alasan Keluar</label
							>
							<div class="relative flex items-center">
								<select
									id="keluarkan-bulk-alasan"
									class="h-9 w-full appearance-none rounded-xl border border-[#7e8b9b] bg-white pr-8 pl-3 text-xs font-medium text-slate-900 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:border-blue-400"
									bind:value={formAlasanKeluar}
									onchange={(e) => {
										const val = (e.currentTarget as HTMLSelectElement).value;
										if (val !== 'Lainnya') formAlasanKustom = '';
									}}
								>
									<option value="Dikeluarkan oleh pihak sekolah (Pelanggaran Tata Tertib)">
										Dikeluarkan oleh pihak sekolah (Pelanggaran Tata Tertib)
									</option>
									<option value="Drop Out (DO) / Putus Sekolah"
										>Drop Out (DO) / Putus Sekolah</option
									>
									<option value="Mengundurkan Diri">Mengundurkan Diri</option>
									<option value="Pindah Sekolah">Pindah Sekolah</option>
									<option value="Bekerja">Bekerja</option>
									<option value="Lainnya">Lainnya...</option>
								</select>
								<span
									aria-hidden="true"
									class="pointer-events-none absolute right-2.5 flex items-center text-slate-500 dark:text-zinc-400"
								>
									<Icon name="down" class="h-3.5 w-3.5" />
								</span>
							</div>
							{#if formAlasanKeluar === 'Lainnya'}
								<input
									type="text"
									class="mt-1.5 h-9 w-full rounded-xl border border-[#7e8b9b] bg-white px-3 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:border-blue-400"
									placeholder="Tuliskan alasan keluar..."
									bind:value={formAlasanKustom}
									required
								/>
							{/if}
							<input
								type="hidden"
								name="alasanKeluar"
								value={formAlasanKeluar === 'Lainnya' ? formAlasanKustom : formAlasanKeluar}
							/>
						</div>
					{/if}

					<div class="modal-action mt-5 border-t border-slate-200 pt-3 dark:border-zinc-800">
						<button
							type="button"
							class="inline-flex h-9 items-center rounded-xl border border-[#7e8b9b] bg-white px-3.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800"
							onclick={() => (isKeluarkanBulkOpen = false)}
							disabled={submitting}
						>
							Batal
						</button>
						<button
							type="submit"
							class="inline-flex h-9 items-center gap-1.5 rounded-lg {formModeKeluarkan ===
							'lepas_kelas'
								? 'bg-amber-600 hover:bg-amber-700'
								: 'bg-red-600 hover:bg-red-700'} px-3.5 text-xs font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50"
							disabled={submitting ||
								(formModeKeluarkan === 'keluar_sekolah' &&
									formAlasanKeluar === 'Lainnya' &&
									!formAlasanKustom.trim())}
						>
							{#if submitting}
								<span class="loading loading-spinner loading-sm"></span>
							{/if}
							{formModeKeluarkan === 'lepas_kelas'
								? `Keluarkan ${selectedIds.size} dari Kelas`
								: `Keluarkan ${selectedIds.size} Murid`}
						</button>
					</div>
				{/snippet}
			</FormEnhance>
		</div>
		<button
			type="button"
			class="modal-backdrop bg-transparent"
			onclick={() => (isKeluarkanBulkOpen = false)}
			aria-label="Tutup"
		></button>
	</dialog>
{/if}
