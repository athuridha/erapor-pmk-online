<script lang="ts">
	import { page } from '$app/state';
	import { goto, invalidate } from '$app/navigation';
	import { enhance } from '$app/forms';
	import Icon from '$lib/components/icon.svelte';
	import { groupMapelForRapor } from '$lib/rapor-kelompok';
	import type { KelasKelompokInfo, KelompokKelas } from '$lib/tingkat';
	import { modalRoute } from '$lib/utils';
	import ImportMapelDialog from '$lib/components/intrakurikuler/import-mapel-dialog.svelte';
	import { toast } from '$lib/components/toast.svelte';
	import {
		agamaMapelLabelByName,
		agamaMapelNames,
		agamaParentName,
		jenisMapel,
		pksMapelLabelByName,
		pksMapelNames,
		pksParentName
	} from '$lib/statics';
	import IntrakurikulerModals from '$lib/components/intrakurikuler/modals.svelte';

	type MapelWithIndicator = MataPelajaran & {
		tpCount: number;
		editTpMapelId?: number;
		keteranganDapodik?: string | null;
		dapodikIndukPembelajaranId?: string | null;
		kelasTersediaCount?: number;
	};
	let {
		data
	}: {
		data: {
			daftarKelas?: Array<{ id: number; nama: string; fase?: string | null }>;
			selectedKelas?: { id: number; nama: string; fase?: string | null } | null;
			selectedKelasInfo?: KelasKelompokInfo | null;
			mapel: { daftarMapel: MapelWithIndicator[] };
			adaDataDapodik?: boolean;
			kelompokList?: KelompokKelas[];
			selectedGroupKey?: string | null;
			selectedGroup?: KelompokKelas | null;
			canManageGroup?: boolean;
			isSmk?: boolean;
		};
	} = $props();

	let importMapelOpen = $state(false);

	const emptyStateMessage = 'Belum ada data mata pelajaran';
	const agamaMapelNameSet = new Set<string>(agamaMapelNames);
	const pksMapelNameSet = new Set<string>(pksMapelNames);

	const daftarKelas = $derived(data.daftarKelas ?? []);
	const selectedKelas = $derived(data.selectedKelas ?? null);
	const selectedKelasInfo = $derived(data.selectedKelasInfo ?? null);
	const kelompokList = $derived(data.kelompokList ?? []);
	const selectedGroup = $derived(data.selectedGroup ?? null);
	const selectedGroupKey = $derived(data.selectedGroupKey ?? selectedGroup?.key ?? null);
	const hasSelectedKelas = $derived(Boolean(selectedKelas?.id));

	const tingkatTabs = $derived.by(() => {
		const map = new Map<string, { label: string; order: number; groups: KelompokKelas[] }>();
		for (const g of kelompokList) {
			let entry = map.get(g.tingkatLabel);
			if (!entry) {
				entry = { label: g.tingkatLabel, order: g.tingkatOrder, groups: [] };
				map.set(g.tingkatLabel, entry);
			}
			entry.groups.push(g);
		}
		return [...map.values()].sort((a, b) => a.order - b.order);
	});

	const activeTingkatLabel = $derived(
		selectedKelasInfo?.tingkatLabel ?? selectedGroup?.tingkatLabel ?? tingkatTabs[0]?.label ?? null
	);
	const jurusanInActiveTingkat = $derived(
		tingkatTabs.find((t) => t.label === activeTingkatLabel)?.groups ?? []
	);
	const kelasInActiveJurusan = $derived.by(() => {
		if (!selectedGroup) return daftarKelas;
		const idSet = new Set(selectedGroup.kelasIds);
		return daftarKelas.filter((k) => idSet.has(k.id));
	});

	async function selectKelas(id: number) {
		if (!id || id === selectedKelas?.id) return;
		await goto(`/intrakurikuler?kelas_id=${id}`, { keepFocus: true });
	}

	async function selectJurusan(group: KelompokKelas) {
		const targetKelasId = group.kelasIds[0];
		if (targetKelasId) {
			await selectKelas(targetKelasId);
		}
	}

	async function selectTingkat(tingkatLabel: string) {
		const match = kelompokList.find((g) => g.tingkatLabel === tingkatLabel);
		if (match?.kelasIds[0]) await selectKelas(match.kelasIds[0]);
	}

	const canManageMapel = $derived.by(() => {
		const u = page.data.user as { canManageMapel?: boolean } | null | undefined;
		return u?.canManageMapel ?? true;
	});
	const baseCanAddImportMapel = $derived.by(() => {
		const u = page.data.user as { canAddImportMapel?: boolean } | null | undefined;
		return u?.canAddImportMapel ?? false;
	});
	const canAddImportMapel = $derived(
		baseCanAddImportMapel && (data.canManageGroup ?? hasSelectedKelas)
	);

	// Dapatkan jenjang varian dari sekolah (misalnya 'SMK')
	const jenjangVariant = $derived.by(() => {
		const sekolah = page.data.sekolah as { jenjangVariant?: string | null } | null | undefined;
		return sekolah?.jenjangVariant ?? null;
	});
	const isSmk = $derived(data.isSmk ?? jenjangVariant?.toUpperCase() === 'SMK');

	// Fungsi khusus untuk jenjang SMK: ubah label "Wajib" menjadi "Umum"
	function getWajibLabel(): string {
		return jenjangVariant?.toUpperCase() === 'SMK' ? 'Umum' : 'Wajib';
	}

	// Fungsi untuk mengecek apakah section kejuruan harus ditampilkan (hanya untuk SMK)
	function shouldShowKejuruan(): boolean {
		return jenjangVariant?.toUpperCase() === 'SMK';
	}

	// Fungsi untuk mengecek apakah section pemberdayaan harus ditampilkan (hanya untuk PKBM/SKB)
	function shouldShowPemberdayaan(): boolean {
		return ['PKBM', 'SKB'].includes(jenjangVariant?.toUpperCase() ?? '');
	}

	const daftarMapel = $derived(
		(data.mapel.daftarMapel ?? []).filter((item) => {
			if (item.jenis === 'kejuruan') return shouldShowKejuruan();
			if (item.jenis === 'pemberdayaan') return shouldShowPemberdayaan();
			return true;
		})
	);
	const groupedMapel = $derived(
		groupMapelForRapor(daftarMapel, {
			isSmk,
			includeBelumDipetakan: true
		})
	);
	const totalMapel = $derived(daftarMapel.length);
	const kelasQuery = $derived(selectedKelas?.id ? `?kelas_id=${selectedKelas.id}` : '');
	const kelompokQuery = $derived(
		selectedGroupKey ? `?kelompok=${encodeURIComponent(selectedGroupKey)}` : kelasQuery
	);

	const hitunganJenis = $derived.by(() => {
		const acc: Record<MataPelajaran['jenis'], number> = {
			belum_dipetakan: 0,
			wajib: 0,
			pilihan: 0,
			mulok: 0,
			kejuruan: 0,
			pemberdayaan: 0
		};
		for (const item of daftarMapel) {
			if (item.jenis && item.jenis in acc) acc[item.jenis] += 1;
		}
		return acc;
	});

	function formatKkm(kkm: number | null | undefined) {
		return typeof kkm === 'number' && Number.isFinite(kkm) ? kkm : '-';
	}

	function handleDeleteClick(event: MouseEvent, mapel: Pick<MataPelajaran, 'nama'>) {
		if (event.defaultPrevented) return;
		if (event.shiftKey || event.metaKey || event.ctrlKey || event.button === 1) return;

		const isAgama = agamaMapelNameSet.has(mapel.nama);
		const isPks = pksMapelNameSet.has(mapel.nama);

		if (!isAgama && !isPks) return;

		let message = '';
		if (isAgama) {
			const label = agamaMapelLabelByName[mapel.nama];
			message =
				mapel.nama === agamaParentName
					? `Menghapus "<b>${mapel.nama}</b>" akan menghapus seluruh varian Pendidikan Agama dan Budi Pekerti pada kelas ini.`
					: `Menghapus "<b>${mapel.nama}</b>" akan menghapus varian Pendidikan Agama <b>${label}</b> beserta seluruh penilaian terkait.`;
		} else if (isPks) {
			const label = pksMapelLabelByName[mapel.nama];
			message =
				mapel.nama === pksParentName
					? `Menghapus "<b>${mapel.nama}</b>" akan menghapus seluruh varian Pendalaman Kitab Suci pada kelas ini.`
					: `Menghapus "<b>${mapel.nama}</b>" akan menghapus varian PKS <b>${label}</b> beserta seluruh penilaian terkait.`;
		}

		if (message) {
			toast({ message, type: 'warning', persist: true });
		}
	}
</script>

<div
	class="rounded-2xl border border-slate-200/75 bg-white p-4 shadow-[0_2px_10px_-4px_rgba(15,23,42,0.06)] sm:p-5 dark:border-zinc-800 dark:bg-zinc-900"
>
	<div class="border-b border-slate-200 pb-4 dark:border-zinc-800">
		<div class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
			<div>
				<h1 class="text-xl font-bold tracking-tight text-slate-900 dark:text-zinc-100">
					Daftar Mata Pelajaran Intrakurikuler
				</h1>
				{#if selectedKelas}
					<p class="mt-0.5 text-xs text-slate-600 dark:text-zinc-400">
						Kelas aktif:
						<strong class="text-slate-900 dark:text-zinc-100">{selectedKelas.nama}</strong>
						{#if selectedKelasInfo}
							· Tingkat
							<strong class="text-slate-800 dark:text-zinc-200"
								>{selectedKelasInfo.tingkatLabel}</strong
							>
							{#if selectedKelasInfo.jurusan}
								· Jurusan
								<strong class="text-slate-800 dark:text-zinc-200"
									>{selectedKelasInfo.jurusan}{selectedKelasInfo.jurusanNama
										? ` (${selectedKelasInfo.jurusanNama})`
										: ''}</strong
								>
							{/if}
						{/if}
					</p>
				{:else}
					<p class="mt-0.5 text-xs text-slate-500 dark:text-zinc-400">
						Belum ada kelas terdaftar pada semester aktif.
					</p>
				{/if}
			</div>
		</div>

		{#if daftarKelas.length > 0}
			<div class="mt-3 space-y-2">
				{#if tingkatTabs.length > 0}
					<div class="flex flex-wrap items-center gap-2">
						<span class="w-14 shrink-0 text-xs font-semibold text-slate-600 dark:text-zinc-400"
							>Tingkat:</span
						>
						<div class="flex flex-wrap gap-1.5">
							{#each tingkatTabs as t (t.label)}
								<button
									type="button"
									class="inline-flex h-8 cursor-pointer items-center rounded-xl border px-3 text-xs font-semibold transition-colors {activeTingkatLabel ===
									t.label
										? 'border-blue-600 bg-blue-600 text-white shadow-sm'
										: 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800'}"
									onclick={() => selectTingkat(t.label)}
								>
									Kelas {t.label}
								</button>
							{/each}
						</div>
					</div>
				{/if}

				{#if jurusanInActiveTingkat.some((g) => g.jurusan)}
					<div class="flex flex-wrap items-center gap-2">
						<span class="w-14 shrink-0 text-xs font-semibold text-slate-600 dark:text-zinc-400"
							>Jurusan:</span
						>
						<div class="flex flex-wrap gap-1.5">
							{#each jurusanInActiveTingkat as g (g.key)}
								<button
									type="button"
									title={g.jurusanNama ?? undefined}
									class="inline-flex h-8 cursor-pointer items-center rounded-xl border px-3 text-xs font-semibold transition-colors {selectedGroupKey ===
									g.key
										? 'border-blue-600 bg-blue-50 text-blue-700 dark:border-blue-400 dark:bg-blue-950/60 dark:text-blue-200'
										: 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800'}"
									onclick={() => selectJurusan(g)}
								>
									{g.jurusan ?? 'Umum'}
								</button>
							{/each}
						</div>
					</div>
				{/if}

				<div class="flex flex-wrap items-center gap-2">
					<span class="w-14 shrink-0 text-xs font-semibold text-slate-600 dark:text-zinc-400"
						>Kelas:</span
					>
					<div class="flex flex-wrap gap-1.5">
						{#each kelasInActiveJurusan as k (k.id)}
							<button
								type="button"
								class="inline-flex h-8 cursor-pointer items-center rounded-xl border px-3 text-xs font-semibold transition-colors {selectedKelas?.id ===
								k.id
									? 'border-blue-600 bg-blue-600 text-white shadow-sm'
									: 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800'}"
								onclick={() => selectKelas(k.id)}
							>
								{k.nama}
							</button>
						{/each}
					</div>
				</div>
			</div>
		{/if}
	</div>

	<div class="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
		<div
			class="rounded-xl border border-slate-200 bg-slate-50/70 p-3 dark:border-zinc-800 dark:bg-zinc-800/50"
		>
			<div class="text-xs font-medium text-slate-500 dark:text-zinc-400">
				Mapel {getWajibLabel()}
			</div>
			<div class="mt-1 text-xl font-bold text-slate-900 tabular-nums dark:text-zinc-100">
				{hitunganJenis.wajib}
			</div>
		</div>
		{#if hitunganJenis.belum_dipetakan > 0}
			<div
				class="rounded-xl border border-amber-200 bg-amber-50/70 p-3 dark:border-amber-900/60 dark:bg-amber-950/30"
			>
				<div class="text-xs font-medium text-amber-800 dark:text-amber-300">Belum Dipetakan</div>
				<div class="mt-1 text-xl font-bold text-amber-900 tabular-nums dark:text-amber-200">
					{hitunganJenis.belum_dipetakan}
				</div>
			</div>
		{/if}
		<div
			class="rounded-xl border border-slate-200 bg-slate-50/70 p-3 dark:border-zinc-800 dark:bg-zinc-800/50"
		>
			<div class="text-xs font-medium text-slate-500 dark:text-zinc-400">Mapel Pilihan</div>
			<div class="mt-1 text-xl font-bold text-slate-900 tabular-nums dark:text-zinc-100">
				{hitunganJenis.pilihan}
			</div>
		</div>
		<div
			class="rounded-xl border border-slate-200 bg-slate-50/70 p-3 dark:border-zinc-800 dark:bg-zinc-800/50"
		>
			<div class="text-xs font-medium text-slate-500 dark:text-zinc-400">Muatan Lokal</div>
			<div class="mt-1 text-xl font-bold text-slate-900 tabular-nums dark:text-zinc-100">
				{hitunganJenis.mulok}
			</div>
		</div>
		{#if shouldShowKejuruan()}
			<div
				class="rounded-xl border border-slate-200 bg-slate-50/70 p-3 dark:border-zinc-800 dark:bg-zinc-800/50"
			>
				<div class="text-xs font-medium text-slate-500 dark:text-zinc-400">Kejuruan</div>
				<div class="mt-1 text-xl font-bold text-slate-900 tabular-nums dark:text-zinc-100">
					{hitunganJenis.kejuruan}
				</div>
			</div>
		{/if}
		{#if shouldShowPemberdayaan()}
			<div
				class="rounded-xl border border-slate-200 bg-slate-50/70 p-3 dark:border-zinc-800 dark:bg-zinc-800/50"
			>
				<div class="text-xs font-medium text-slate-500 dark:text-zinc-400">
					Pemberdayaan &amp; Keterampilan
				</div>
				<div class="mt-1 text-xl font-bold text-slate-900 tabular-nums dark:text-zinc-100">
					{hitunganJenis.pemberdayaan}
				</div>
			</div>
		{/if}
		<div
			class="rounded-xl border border-blue-200/80 bg-blue-50/75 p-3 dark:border-blue-900/50 dark:bg-blue-950/35"
		>
			<div class="text-xs font-medium text-blue-700 dark:text-blue-300">Total Mapel</div>
			<div class="mt-1 text-xl font-bold text-blue-900 tabular-nums dark:text-blue-100">
				{totalMapel}
			</div>
		</div>
	</div>

	<div class="mt-4 flex flex-wrap items-start justify-end gap-2">
		<div class="max-sm:w-full sm:ml-auto">
			<div class="flex">
				<a
					class="inline-flex h-9 items-center justify-center gap-1.5 rounded-l-xl bg-blue-600 px-3.5 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-blue-700 max-sm:flex-1 {!canAddImportMapel
						? 'pointer-events-none opacity-50'
						: ''}"
					href={canAddImportMapel ? `/intrakurikuler/form${kelasQuery}` : '#'}
					use:modalRoute={canAddImportMapel ? 'add-mapel' : ''}
					aria-disabled={!canAddImportMapel}
				>
					<Icon name="plus" class="h-4 w-4" />
					Tambah Mapel
				</a>

				<!-- dropdown yang tergabung -->
				<div class="dropdown dropdown-end">
					<button
						title="Export dan Import mata pelajaran"
						type="button"
						tabindex="0"
						class="inline-flex h-9 items-center justify-center rounded-r-xl border-l border-blue-500 bg-blue-600 px-2.5 text-white shadow-sm transition-colors hover:bg-blue-700 disabled:opacity-50"
						disabled={!canAddImportMapel}
						aria-disabled={!canAddImportMapel}
					>
						<Icon name="down" class="h-3.5 w-3.5" />
					</button>

					<!-- menu dropdown -->
					<ul
						tabindex="-1"
						class="dropdown-content menu z-50 mt-2 w-52 rounded-xl border border-slate-200 bg-white p-1.5 text-xs shadow-lg dark:border-zinc-700 dark:bg-zinc-900"
					>
						<li>
							<button
								type="button"
								class={`w-full text-left ${!canAddImportMapel ? 'pointer-events-none opacity-50' : ''}`}
								disabled={!canAddImportMapel}
								aria-disabled={!canAddImportMapel}
								onclick={() => (importMapelOpen = true)}
							>
								<Icon name="import" />
								Impor Mapel
							</button>
						</li>
						<li>
							<button
								type="button"
								class={`w-full text-left ${!canAddImportMapel ? 'pointer-events-none opacity-50' : ''}`}
								disabled={!canAddImportMapel}
								aria-disabled={!canAddImportMapel}
								onclick={async () => {
									try {
										const resp = await fetch(`/intrakurikuler/export_mapel${kelasQuery}`, {
											method: 'GET'
										});
										if (!resp.ok) {
											const body = await resp.json().catch(() => ({}));
											return toast({
												message: body?.fail || 'Gagal mengekspor data.',
												type: 'error'
											});
										}
										const blob = await resp.blob();
										const url = URL.createObjectURL(blob);
										// prefer filename from Content-Disposition header set by server
										let filename = `mapel-${new Date().toISOString().slice(0, 10)}.xlsx`;
										try {
											const cd =
												resp.headers.get('content-disposition') ||
												resp.headers.get('Content-Disposition');
											if (cd) {
												// match filename*=UTF-8''encoded or filename="name"
												const mStar = cd.match(/filename\*=UTF-8''([^;\n\r]+)/i);
												const mBasic = cd.match(/filename="?([^";]+)"?/i);
												if (mStar && mStar[1]) filename = decodeURIComponent(mStar[1]);
												else if (mBasic && mBasic[1]) filename = mBasic[1];
											}
										} catch {
											/* ignore and fallback */
										}
										const a = document.createElement('a');
										a.href = url;
										a.download = filename;
										document.body.appendChild(a);
										a.click();
										a.remove();
										URL.revokeObjectURL(url);
									} catch (err) {
										console.error(err);
										toast({ message: 'Terjadi kesalahan saat mengekspor.', type: 'error' });
									}
								}}
							>
								<Icon name="export" />
								Ekspor Mapel
							</button>
						</li>
						<li>
							<form
								method="POST"
								action="?/tambah_pks"
								class="w-full"
								use:enhance={() => {
									toast({ message: 'Menambahkan mata pelajaran PKS...', type: 'info' });
									return async ({ result }) => {
										if (result.type === 'success') {
											await Promise.all([
												invalidate('app:mapel'),
												invalidate('app:asesmen-sumatif')
											]);
											const data = result.data as { success?: string } | undefined;
											toast({
												message: data?.success || 'Mata pelajaran PKS berhasil ditambahkan.',
												type: 'success'
											});
										} else if (result.type === 'failure') {
											const data = result.data as { fail?: string } | undefined;
											toast({
												message: data?.fail || 'Gagal menambahkan mata pelajaran PKS.',
												type: 'error'
											});
										}
									};
								}}
							>
								{#if selectedKelas?.id}
									<input type="hidden" name="kelasId" value={selectedKelas.id} />
								{/if}
								<button
									type="submit"
									class={`flex w-full items-center gap-2 ${!canAddImportMapel || !hasSelectedKelas ? 'pointer-events-none opacity-50' : ''}`}
									disabled={!canAddImportMapel || !hasSelectedKelas}
									aria-disabled={!canAddImportMapel || !hasSelectedKelas}
								>
									<Icon name="plus" />
									<span>Tambah PKS</span>
								</button>
							</form>
						</li>
						<li>
							<form
								method="POST"
								action="?/tambah_agama"
								class="w-full"
								use:enhance={() => {
									toast({ message: 'Menambahkan mata pelajaran Agama...', type: 'info' });
									return async ({ result }) => {
										if (result.type === 'success') {
											await Promise.all([
												invalidate('app:mapel'),
												invalidate('app:asesmen-sumatif')
											]);
											const data = result.data as { success?: string } | undefined;
											toast({
												message: data?.success || 'Mata pelajaran Agama berhasil ditambahkan.',
												type: 'success'
											});
										} else if (result.type === 'failure') {
											const data = result.data as { fail?: string } | undefined;
											toast({
												message: data?.fail || 'Gagal menambahkan mata pelajaran Agama.',
												type: 'error'
											});
										}
									};
								}}
							>
								{#if selectedKelas?.id}
									<input type="hidden" name="kelasId" value={selectedKelas.id} />
								{/if}
								<button
									type="submit"
									class={`flex w-full items-center gap-2 ${!canAddImportMapel || !hasSelectedKelas ? 'pointer-events-none opacity-50' : ''}`}
									disabled={!canAddImportMapel || !hasSelectedKelas}
									aria-disabled={!canAddImportMapel || !hasSelectedKelas}
								>
									<Icon name="plus" />
									<span>Tambah Agama</span>
								</button>
							</form>
						</li>
						<li>
							<form
								method="POST"
								action="?/tambah_mapel_umum"
								class="w-full"
								use:enhance={() => {
									toast({ message: 'Menerapkan mata pelajaran umum...', type: 'info' });
									return async ({ result }) => {
										if (result.type === 'success') {
											await Promise.all([
												invalidate('app:mapel'),
												invalidate('app:asesmen-sumatif')
											]);
											const data = result.data as { success?: string } | undefined;
											toast({
												message: data?.success || 'Mata pelajaran umum berhasil diterapkan.',
												type: 'success'
											});
										} else if (result.type === 'failure') {
											const data = result.data as { fail?: string } | undefined;
											toast({
												message: data?.fail || 'Gagal menerapkan mata pelajaran umum.',
												type: 'error'
											});
										}
									};
								}}
							>
								{#if selectedKelas?.id}
									<input type="hidden" name="kelasId" value={selectedKelas.id} />
								{/if}
								<button
									type="submit"
									class="flex w-full items-center gap-2 font-semibold text-blue-600 dark:text-blue-400"
									title="Terapkan 13 mata pelajaran umum standar ke kelas ini"
								>
									<Icon name="layers" />
									<span>Terapkan Mapel Umum</span>
								</button>
							</form>
						</li>
					</ul>
				</div>
			</div>
		</div>
	</div>

	{#if !hasSelectedKelas}
		<div
			class="mt-4 flex items-center gap-2.5 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-3 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200"
		>
			<Icon name="info" class="h-4 w-4 shrink-0" />
			<span>Pilih tingkat, jurusan, dan kelas agar daftar mata pelajaran dapat ditampilkan.</span>
		</div>
	{/if}

	{#if hasSelectedKelas && totalMapel === 0}
		<div
			class="mt-4 flex items-center gap-2.5 rounded-xl border border-blue-200/80 bg-blue-50/75 px-3.5 py-3 text-xs text-blue-900 dark:border-blue-900/50 dark:bg-blue-950/35 dark:text-blue-200"
		>
			<Icon name="info" class="h-4 w-4 shrink-0" />
			<span
				>Belum ada data mata pelajaran untuk kelas ini. Gunakan tombol &ldquo;Tambah Mapel&rdquo; di
				atas.</span
			>
		</div>
	{/if}

	<div
		class="mt-4 overflow-x-auto rounded-xl border border-slate-200 bg-white dark:border-zinc-800 dark:bg-zinc-900"
	>
		<table class="w-full border-collapse text-xs">
			<thead>
				<tr
					class="border-b border-slate-200 bg-slate-50 text-left font-semibold text-slate-700 dark:border-zinc-800 dark:bg-zinc-800/80 dark:text-zinc-300"
				>
					<th class="px-3 py-2.5" style="width: 60px;">No</th>
					<th class="px-3 py-2.5" style="min-width: 240px;">Mata Pelajaran</th>
					<th class="px-3 py-2.5" style="min-width: 150px;">Jenis Mapel</th>
					<th class="px-3 py-2.5" style="width: 120px;">Kode</th>
					<th class="px-3 py-2.5" style="width: 100px;">KKM</th>
					<th class="px-3 py-2.5" style="width: 180px;">Tujuan Pembelajaran</th>
					<th class="px-3 py-2.5 text-center">Aksi</th>
				</tr>
			</thead>
			<tbody class="divide-y divide-slate-200 dark:divide-zinc-800">
				{#each groupedMapel as section (section.key)}
					<tr class="bg-slate-100/85 dark:bg-zinc-800/80">
						<td
							colspan="7"
							class="px-3 py-2 text-xs font-bold tracking-wide text-slate-800 uppercase dark:text-zinc-100"
						>
							{section.letter}. {section.label}
						</td>
					</tr>
					{#each section.items as entry (entry.item.id)}
						{@const mapel = entry.item}
						<tr class="hover:bg-slate-50/80 dark:hover:bg-zinc-800/40">
							<td class="px-3 py-2.5 text-slate-600 tabular-nums dark:text-zinc-400">
								{entry.nomor}
							</td>
							<td
								class="px-3 py-2.5 font-semibold text-slate-900 dark:text-zinc-100 {entry.isSubItem
									? 'pl-7'
									: ''}"
							>
								<div class="flex flex-wrap items-center gap-1.5">
									<span>{mapel.namaLokal || mapel.nama}</span>
								</div>
								{#if mapel.keteranganDapodik}
									<p class="mt-0.5 text-[11px] font-normal text-slate-500 dark:text-zinc-400">
										{mapel.keteranganDapodik}
									</p>
								{/if}
							</td>
							<td class="px-3 py-2.5 whitespace-nowrap text-slate-700 dark:text-zinc-300"
								>{jenisMapel[mapel.jenis ?? 'wajib']}</td
							>
							<td class="px-3 py-2.5 font-mono text-xs text-slate-700 dark:text-zinc-300"
								>{mapel.kode ?? (mapel.nama === agamaParentName ? 'PAPB' : '-')}</td
							>
							<td class="px-3 py-2.5 text-slate-700 tabular-nums dark:text-zinc-300"
								>{formatKkm(mapel.kkm)}</td
							>
							<td class="px-3 py-2.5">
								{#if canManageMapel}
									<a
										class="inline-flex h-8 items-center gap-1.5 rounded-xl border border-[#7e8b9b] bg-white px-2.5 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800"
										href={`/intrakurikuler/${mapel.editTpMapelId ?? mapel.id}/tp-rl`}
									>
										<span
											class="h-2 w-2 rounded-full {mapel.tpCount > 0
												? 'bg-emerald-600'
												: 'bg-red-500'}"
											title={mapel.tpCount > 0 ? 'TP sudah diisi' : 'Masih ada TP yang belum diisi'}
											aria-label={`Status tujuan pembelajaran: ${
												mapel.tpCount > 0 ? 'sudah terisi' : 'belum terisi'
											}`}
											role="status"
										></span>
										<Icon name="edit" class="h-3.5 w-3.5" />
										Edit TP
									</a>
								{:else}
									<button
										type="button"
										class="inline-flex h-8 cursor-not-allowed items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-100 px-2.5 text-xs font-semibold text-slate-400 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-500"
										disabled
										aria-disabled="true"
										title="Anda tidak memiliki izin untuk mengedit"
									>
										<span
											class="h-2 w-2 rounded-full {mapel.tpCount > 0
												? 'bg-emerald-600'
												: 'bg-red-500'}"
											aria-hidden="true"
										></span>
										<Icon name="edit" class="h-3.5 w-3.5" />
										Edit TP
									</button>
								{/if}
							</td>
							<td class="px-3 py-2.5">
								<div class="flex flex-row items-center justify-center">
									{#if canManageMapel}
										<a
											class="inline-flex h-8 items-center gap-1 rounded-l-lg border border-slate-200 bg-white px-2.5 text-slate-700 transition-colors hover:bg-slate-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800"
											href={`/intrakurikuler/${mapel.id}/edit${kelompokQuery}`}
											title={data.adaDataDapodik && agamaMapelNameSet.has(mapel.nama)
												? mapel.dapodikIndukPembelajaranId
													? 'Edit data mata pelajaran (Mata Pelajaran Induk sudah disetel)'
													: 'Edit data mata pelajaran (Mata Pelajaran Induk belum disetel)'
												: 'Edit data mata pelajaran'}
											use:modalRoute={'edit-mapel'}
										>
											{#if data.adaDataDapodik && agamaMapelNameSet.has(mapel.nama)}
												<span
													class="h-2 w-2 rounded-full {mapel.dapodikIndukPembelajaranId
														? 'bg-emerald-600'
														: 'bg-red-500'}"
													aria-hidden="true"
												></span>
											{/if}
											<Icon name="edit" class="h-3.5 w-3.5" />
										</a>
										<a
											class="inline-flex h-8 w-8 items-center justify-center rounded-r-lg border-y border-r border-slate-200 bg-red-50 text-red-700 transition-colors hover:bg-red-100 dark:border-zinc-700 dark:bg-red-950/50 dark:text-red-300 dark:hover:bg-red-950"
											href={`/intrakurikuler/${mapel.id}/delete${kelompokQuery}`}
											title="Hapus mata pelajaran"
											use:modalRoute={'delete-mapel'}
											onclick={(event) => handleDeleteClick(event, mapel)}
										>
											<Icon name="del" class="h-3.5 w-3.5" />
										</a>
									{:else}
										<button
											type="button"
											class="inline-flex h-8 w-8 cursor-not-allowed items-center justify-center rounded-l-lg border border-slate-200 bg-slate-100 text-slate-400 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-500"
											disabled
											aria-disabled="true"
											title="Anda tidak memiliki izin untuk mengedit"
										>
											<Icon name="edit" class="h-3.5 w-3.5" />
										</button>
										<button
											type="button"
											class="inline-flex h-8 w-8 cursor-not-allowed items-center justify-center rounded-r-lg border-y border-r border-slate-200 bg-slate-100 text-slate-400 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-500"
											disabled
											aria-disabled="true"
											title="Anda tidak memiliki izin untuk menghapus"
										>
											<Icon name="del" class="h-3.5 w-3.5" />
										</button>
									{/if}
								</div>
							</td>
						</tr>
					{/each}
				{:else}
					<tr>
						<td class="px-3 py-8 text-center text-slate-500 dark:text-zinc-400" colspan="7">
							{emptyStateMessage}
						</td>
					</tr>
				{/each}
			</tbody>
		</table>
	</div>
</div>

<IntrakurikulerModals />
<ImportMapelDialog
	bind:open={importMapelOpen}
	adaDataDapodik={data.adaDataDapodik}
	kelasId={selectedKelas?.id ?? null}
	kelasLabel={selectedKelas?.nama ?? null}
	groupKey={selectedGroupKey}
	groupLabel={selectedGroup?.label ?? null}
/>
