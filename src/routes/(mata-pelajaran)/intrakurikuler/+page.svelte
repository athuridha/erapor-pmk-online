<script lang="ts">
	import { page } from '$app/state';
	import { goto, invalidate } from '$app/navigation';
	import { enhance } from '$app/forms';
	import Icon from '$lib/components/icon.svelte';
	import TingkatJurusanKelasPicker from '$lib/components/tingkat-jurusan-kelas-picker.svelte';
	import { groupMapelForRapor } from '$lib/rapor-kelompok';
	import type { KelasKelompokInfo, KelompokKelas } from '$lib/tingkat';
	import { modalRoute } from '$lib/utils';
	import ImportMapelDialog from '$lib/components/intrakurikuler/import-mapel-dialog.svelte';
	import { toast } from '$lib/components/toast.svelte';
	import { jenisMapel, pksMapelLabelByName, pksMapelNames, pksParentName } from '$lib/statics';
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
	let cariMapel = $state('');
	let filterJenis = $state<'semua' | MataPelajaran['jenis']>('semua');
	let hanyaTpKosong = $state(false);
	let exportingMapel = $state(false);
	let menerapkanUmum = $state(false);
	let savingUrutanMapelId = $state<number | null>(null);

	const pksMapelNameSet = new Set<string>(pksMapelNames);

	const daftarKelas = $derived(data.daftarKelas ?? []);
	const selectedKelas = $derived(data.selectedKelas ?? null);
	const selectedKelasInfo = $derived(data.selectedKelasInfo ?? null);
	const kelompokList = $derived(data.kelompokList ?? []);
	const selectedGroup = $derived(data.selectedGroup ?? null);
	const selectedGroupKey = $derived(data.selectedGroupKey ?? selectedGroup?.key ?? null);
	const hasSelectedKelas = $derived(Boolean(selectedKelas?.id));

	const activeTingkatLabel = $derived(
		selectedKelasInfo?.tingkatLabel ?? selectedGroup?.tingkatLabel ?? null
	);

	async function selectKelas(id: number) {
		if (!id || id === selectedKelas?.id) return;
		await goto(`/intrakurikuler?kelas_id=${id}`, { keepFocus: true });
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

	const jenjangVariant = $derived.by(() => {
		const sekolah = page.data.sekolah as { jenjangVariant?: string | null } | null | undefined;
		return sekolah?.jenjangVariant ?? null;
	});
	const isSmk = $derived(data.isSmk ?? jenjangVariant?.toUpperCase() === 'SMK');

	function getWajibLabel(): string {
		return jenjangVariant?.toUpperCase() === 'SMK' ? 'Umum' : 'Wajib';
	}

	function shouldShowKejuruan(): boolean {
		return jenjangVariant?.toUpperCase() === 'SMK';
	}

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

	const totalMapel = $derived(daftarMapel.length);
	const tpTerisiCount = $derived(daftarMapel.filter((m) => m.tpCount > 0).length);
	const tpBelumCount = $derived(Math.max(0, totalMapel - tpTerisiCount));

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

	const filterTabs = $derived.by(() => {
		const tabs: Array<{ key: 'semua' | MataPelajaran['jenis']; label: string; count: number }> = [
			{ key: 'semua', label: 'Semua', count: totalMapel },
			{ key: 'wajib', label: getWajibLabel(), count: hitunganJenis.wajib }
		];
		if (shouldShowKejuruan()) {
			tabs.push({ key: 'kejuruan', label: 'Kejuruan', count: hitunganJenis.kejuruan });
		}
		tabs.push({ key: 'pilihan', label: 'Pilihan', count: hitunganJenis.pilihan });
		tabs.push({ key: 'mulok', label: 'Mulok', count: hitunganJenis.mulok });
		if (shouldShowPemberdayaan()) {
			tabs.push({
				key: 'pemberdayaan',
				label: 'Pemberdayaan',
				count: hitunganJenis.pemberdayaan
			});
		}
		if (hitunganJenis.belum_dipetakan > 0) {
			tabs.push({
				key: 'belum_dipetakan',
				label: 'Belum Dipetakan',
				count: hitunganJenis.belum_dipetakan
			});
		}
		return tabs;
	});

	const daftarMapelTersaring = $derived.by(() => {
		const q = cariMapel.trim().toLowerCase();
		return daftarMapel.filter((item) => {
			if (filterJenis !== 'semua' && item.jenis !== filterJenis) return false;
			if (hanyaTpKosong && item.tpCount > 0) return false;
			if (!q) return true;
			const nama = (item.namaLokal || item.nama || '').toLowerCase();
			const namaAsli = (item.nama || '').toLowerCase();
			const kode = (item.kode || '').toLowerCase();
			const ket = (item.keteranganDapodik || '').toLowerCase();
			return nama.includes(q) || namaAsli.includes(q) || kode.includes(q) || ket.includes(q);
		});
	});

	const groupedMapel = $derived(
		groupMapelForRapor(daftarMapelTersaring, {
			isSmk,
			includeBelumDipetakan: true
		})
	);

	const hasFilterAktif = $derived(
		filterJenis !== 'semua' || hanyaTpKosong || cariMapel.trim().length > 0
	);

	const kelasQuery = $derived(selectedKelas?.id ? `?kelas_id=${selectedKelas.id}` : '');
	const kelompokQuery = $derived(
		selectedGroupKey ? `?kelompok=${encodeURIComponent(selectedGroupKey)}` : kelasQuery
	);

	function resetFilter() {
		filterJenis = 'semua';
		hanyaTpKosong = false;
		cariMapel = '';
	}

	function formatKkm(kkm: number | null | undefined) {
		return typeof kkm === 'number' && Number.isFinite(kkm) ? kkm : '-';
	}

	async function exportMapelExcel() {
		if (exportingMapel) return;
		exportingMapel = true;
		try {
			const resp = await fetch(`/intrakurikuler/export_mapel${kelasQuery}`, {
				method: 'GET'
			});
			if (!resp.ok) {
				const body = await resp.json().catch(() => ({}));
				toast({
					message: body?.fail || 'Gagal mengekspor mata pelajaran.',
					type: 'error'
				});
				return;
			}
			const blob = await resp.blob();
			const url = URL.createObjectURL(blob);
			let filename = `mapel-${new Date().toISOString().slice(0, 10)}.xlsx`;
			try {
				const cd =
					resp.headers.get('content-disposition') || resp.headers.get('Content-Disposition');
				if (cd) {
					const mStar = cd.match(/filename\*=UTF-8''([^;\n\r]+)/i);
					const mBasic = cd.match(/filename="?([^";]+)"?/i);
					if (mStar && mStar[1]) filename = decodeURIComponent(mStar[1]);
					else if (mBasic && mBasic[1]) filename = mBasic[1];
				}
			} catch {
				/* fallback filename */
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
			toast({ message: 'Terjadi kesalahan saat mengekspor data.', type: 'error' });
		} finally {
			exportingMapel = false;
		}
	}

	function handleDeleteClick(event: MouseEvent, mapel: Pick<MataPelajaran, 'nama'>) {
		if (event.defaultPrevented) return;
		if (event.shiftKey || event.metaKey || event.ctrlKey || event.button === 1) return;

		const isPks = pksMapelNameSet.has(mapel.nama);
		if (!isPks) return;

		const label = pksMapelLabelByName[mapel.nama];
		const message =
			mapel.nama === pksParentName
				? `Menghapus "<b>${mapel.nama}</b>" akan menghapus seluruh varian Pendalaman Kitab Suci pada kelas ini.`
				: `Menghapus "<b>${mapel.nama}</b>" akan menghapus varian PKS <b>${label}</b> beserta seluruh penilaian terkait.`;

		if (message) {
			toast({ message, type: 'warning', persist: true });
		}
	}

	async function commitUrutanPos(
		mapelId: number,
		sectionKey: string,
		rawValue: string,
		currentNomor: number
	) {
		const targetPos = Math.round(Number(rawValue));
		if (!Number.isInteger(targetPos) || targetPos < 1 || targetPos === currentNomor) return;
		savingUrutanMapelId = mapelId;
		try {
			const formData = new FormData();
			formData.set('mapelId', String(mapelId));
			formData.set('targetPos', String(targetPos));
			formData.set('sectionKey', sectionKey);
			const resp = await fetch('?/pindah_urutan', { method: 'POST', body: formData });
			if (!resp.ok) {
				toast({ message: 'Gagal memperbarui nomor urut mata pelajaran.', type: 'error' });
				return;
			}
			await Promise.all([invalidate('app:mapel'), invalidate('app:urutan-rapor')]);
			toast({ message: 'Nomor urut mata pelajaran diperbarui.', type: 'success' });
		} catch {
			toast({ message: 'Gagal memperbarui nomor urut mata pelajaran.', type: 'error' });
		} finally {
			savingUrutanMapelId = null;
		}
	}
</script>

<div
	class="rounded-2xl border border-slate-200/75 bg-white p-4 shadow-[0_2px_10px_-4px_rgba(15,23,42,0.06)] sm:p-5 dark:border-zinc-800 dark:bg-zinc-900"
>
	<div class="border-b border-slate-200 pb-4 dark:border-zinc-800">
		<div class="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
			<div>
				<h1 class="text-xl font-bold tracking-tight text-slate-900 dark:text-zinc-100">
					Mata Pelajaran Intrakurikuler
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
						· {totalMapel} mapel ({tpTerisiCount} sudah ada TP)
					</p>
				{:else}
					<p class="mt-0.5 text-xs text-slate-600 dark:text-zinc-400">
						Belum ada kelas terdaftar pada semester aktif.
					</p>
				{/if}
			</div>

			{#if canAddImportMapel}
				<div class="flex flex-wrap items-center gap-2">
					<a
						class="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl bg-blue-600 px-3.5 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-blue-700"
						href={`/intrakurikuler/form${kelasQuery}`}
						use:modalRoute={'add-mapel'}
					>
						<Icon name="plus" class="h-4 w-4" />
						Tambah Mapel
					</a>

					<form
						method="POST"
						action="?/tambah_mapel_umum"
						use:enhance={() => {
							menerapkanUmum = true;
							toast({ message: 'Menerapkan mata pelajaran umum...', type: 'info' });
							return async ({ result }) => {
								menerapkanUmum = false;
								if (result.type === 'success') {
									await Promise.all([invalidate('app:mapel'), invalidate('app:asesmen-sumatif')]);
									const payload = result.data as { success?: string } | undefined;
									toast({
										message: payload?.success || 'Mata pelajaran umum berhasil diterapkan.',
										type: 'success'
									});
								} else if (result.type === 'failure') {
									const payload = result.data as { fail?: string } | undefined;
									toast({
										message: payload?.fail || 'Gagal menerapkan mata pelajaran umum.',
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
							disabled={menerapkanUmum || !hasSelectedKelas}
							title="Terapkan mata pelajaran umum standar ke kelas ini"
							class="inline-flex h-9 cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-[#7e8b9b] bg-white px-3 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800"
						>
							<Icon name="layers" class="h-3.5 w-3.5" />
							{menerapkanUmum ? 'Menerapkan...' : 'Terapkan Mapel Umum'}
						</button>
					</form>

					<button
						type="button"
						class="inline-flex h-9 cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-[#7e8b9b] bg-white px-3 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800"
						onclick={() => (importMapelOpen = true)}
					>
						<Icon name="import" class="h-3.5 w-3.5" />
						Impor
					</button>

					<button
						type="button"
						disabled={exportingMapel || totalMapel === 0}
						aria-disabled={exportingMapel || totalMapel === 0}
						class="inline-flex h-9 cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-[#7e8b9b] bg-white px-3 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800"
						onclick={exportMapelExcel}
					>
						<Icon name="export" class="h-3.5 w-3.5" />
						{exportingMapel ? 'Mengekspor...' : 'Ekspor'}
					</button>

					{#if selectedKelas?.id}
						<a
							href={`/cetak/urutan-mapel?kelas_id=${selectedKelas.id}`}
							class="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl border border-[#7e8b9b] bg-white px-3 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800"
							title="Atur urutan dan kelompok mapel rapor"
						>
							<Icon name="menu-drawer" class="h-3.5 w-3.5" />
							Urutan Rapor
						</a>
					{/if}
				</div>
			{/if}
		</div>

		{#if daftarKelas.length > 0}
			<TingkatJurusanKelasPicker
				{kelompokList}
				{selectedGroupKey}
				{activeTingkatLabel}
				kelasList={daftarKelas}
				selectedKelasId={selectedKelas?.id ?? null}
				onSelectKelas={(id) => void selectKelas(id)}
			/>
		{/if}
	</div>

	{#if hasSelectedKelas && totalMapel > 0}
		<div class="mt-4 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
			<div class="flex flex-wrap items-center gap-1.5">
				{#each filterTabs as tab (tab.key)}
					{@const active = filterJenis === tab.key}
					<button
						type="button"
						class="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-xl border px-2.5 text-xs font-semibold transition-colors {active
							? 'border-blue-600 bg-blue-50 text-blue-800 dark:border-blue-400 dark:bg-blue-950/60 dark:text-blue-200'
							: tab.key === 'belum_dipetakan'
								? 'border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200'
								: 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800'}"
						onclick={() => (filterJenis = tab.key)}
					>
						<span>{tab.label}</span>
						<span
							class="rounded-md px-1.5 py-0.5 text-[11px] tabular-nums {active
								? 'bg-blue-600 text-white'
								: 'bg-slate-100 text-slate-700 dark:bg-zinc-800 dark:text-zinc-300'}"
						>
							{tab.count}
						</span>
					</button>
				{/each}

				{#if tpBelumCount > 0}
					<button
						type="button"
						aria-pressed={hanyaTpKosong}
						class="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-xl border px-2.5 text-xs font-semibold transition-colors {hanyaTpKosong
							? 'border-amber-600 bg-amber-600 text-white shadow-sm'
							: 'border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200'}"
						onclick={() => (hanyaTpKosong = !hanyaTpKosong)}
					>
						<span
							aria-hidden="true"
							class="h-2 w-2 rounded-full {hanyaTpKosong ? 'bg-white' : 'bg-amber-600'}"
						></span>
						<span>TP Kosong ({tpBelumCount})</span>
					</button>
				{:else}
					<span
						class="inline-flex h-8 items-center gap-1 rounded-xl border border-emerald-200 bg-emerald-50 px-2.5 text-xs font-semibold text-emerald-900 dark:border-emerald-800/70 dark:bg-emerald-950/40 dark:text-emerald-200"
					>
						<Icon name="check" class="h-3.5 w-3.5" />
						<span>Semua TP Terisi</span>
					</span>
				{/if}
			</div>

			<div class="relative w-full lg:w-72">
				<span
					aria-hidden="true"
					class="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-slate-500 dark:text-zinc-400"
				>
					<Icon name="search" class="h-4 w-4" />
				</span>
				<input
					type="search"
					aria-label="Cari mata pelajaran atau kode"
					placeholder="Cari mata pelajaran atau kode..."
					bind:value={cariMapel}
					class="h-9 w-full rounded-xl border border-[#7e8b9b] bg-white pr-8 pl-8 text-xs text-slate-900 placeholder:text-slate-500 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:placeholder:text-zinc-400 dark:focus:border-blue-400"
				/>
				{#if cariMapel}
					<button
						type="button"
						aria-label="Hapus pencarian"
						onclick={() => (cariMapel = '')}
						class="absolute top-1/2 right-2 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-zinc-400 dark:hover:bg-zinc-800"
					>
						<Icon name="close-sm" class="h-3.5 w-3.5" />
					</button>
				{/if}
			</div>
		</div>
	{/if}

	{#if !hasSelectedKelas}
		<div
			class="mt-4 flex items-center gap-2.5 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-3 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200"
		>
			<Icon name="info" class="h-4 w-4 shrink-0" />
			<span>Pilih tingkat, jurusan, dan kelas agar daftar mata pelajaran dapat ditampilkan.</span>
		</div>
	{:else if totalMapel === 0}
		<div
			class="mt-4 rounded-2xl border border-dashed border-slate-300 bg-slate-50/70 px-4 py-8 text-center dark:border-zinc-700 dark:bg-zinc-800/30"
		>
			<p class="text-sm font-semibold text-slate-900 dark:text-zinc-100">
				Belum ada mata pelajaran untuk {selectedKelas?.nama}
			</p>
			<p class="mx-auto mt-1 max-w-md text-xs text-slate-600 dark:text-zinc-400">
				Anda dapat menerapkan daftar mata pelajaran umum dalam satu klik, menambahkannya satu per
				satu, atau mengimpor dari Excel.
			</p>
			{#if canAddImportMapel}
				<div class="mt-4 flex flex-wrap items-center justify-center gap-2">
					<form
						method="POST"
						action="?/tambah_mapel_umum"
						use:enhance={() => {
							menerapkanUmum = true;
							toast({ message: 'Menerapkan mata pelajaran umum...', type: 'info' });
							return async ({ result }) => {
								menerapkanUmum = false;
								if (result.type === 'success') {
									await Promise.all([invalidate('app:mapel'), invalidate('app:asesmen-sumatif')]);
									const payload = result.data as { success?: string } | undefined;
									toast({
										message: payload?.success || 'Mata pelajaran umum berhasil diterapkan.',
										type: 'success'
									});
								} else if (result.type === 'failure') {
									const payload = result.data as { fail?: string } | undefined;
									toast({
										message: payload?.fail || 'Gagal menerapkan mata pelajaran umum.',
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
							disabled={menerapkanUmum}
							class="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl bg-blue-600 px-3.5 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-blue-700 disabled:opacity-50"
						>
							<Icon name="layers" class="h-4 w-4" />
							Terapkan Mapel Umum
						</button>
					</form>
					<a
						class="inline-flex h-9 items-center gap-1.5 rounded-xl border border-[#7e8b9b] bg-white px-3.5 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800"
						href={`/intrakurikuler/form${kelasQuery}`}
						use:modalRoute={'add-mapel'}
					>
						<Icon name="plus" class="h-4 w-4" />
						Tambah Manual
					</a>
					<button
						type="button"
						class="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl border border-[#7e8b9b] bg-white px-3.5 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800"
						onclick={() => (importMapelOpen = true)}
					>
						<Icon name="import" class="h-4 w-4" />
						Impor Excel
					</button>
				</div>
			{/if}
		</div>
	{:else if daftarMapelTersaring.length === 0}
		<div
			class="mt-4 rounded-xl border border-slate-200 bg-slate-50/70 px-4 py-6 text-center dark:border-zinc-800 dark:bg-zinc-800/40"
		>
			<p class="text-xs font-semibold text-slate-800 dark:text-zinc-200">
				Tidak ada mata pelajaran yang cocok dengan pencarian atau filter Anda.
			</p>
			{#if hasFilterAktif}
				<button
					type="button"
					class="mt-2.5 inline-flex h-8 cursor-pointer items-center rounded-xl border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-800 hover:bg-slate-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
					onclick={resetFilter}
				>
					Tampilkan Semua ({totalMapel})
				</button>
			{/if}
		</div>
	{:else}
		<div class="mt-4 space-y-4 md:hidden">
			{#each groupedMapel as section (section.key)}
				<section class="space-y-2">
					<h2
						class="rounded-lg bg-slate-100 px-3 py-1.5 text-xs font-bold tracking-wide text-slate-800 uppercase dark:bg-zinc-800 dark:text-zinc-100"
					>
						{section.letter}. {section.label}
					</h2>
					{#each section.items as entry (entry.item.id)}
						{@const mapel = entry.item}
						{@const kodeText = mapel.kode ?? '-'}
						<div
							class="rounded-xl border border-slate-200 bg-white p-3 dark:border-zinc-800 dark:bg-zinc-900 {entry.isSubItem
								? 'ml-3 border-l-4 border-l-slate-300 dark:border-l-zinc-600'
								: ''}"
						>
							<div class="flex items-start justify-between gap-2">
								<div class="min-w-0">
									<div class="flex flex-wrap items-center gap-1.5">
										<span
											class="text-xs font-semibold text-slate-500 tabular-nums dark:text-zinc-400"
										>
											{entry.nomor}.
										</span>
										<h3 class="text-sm font-semibold text-slate-900 dark:text-zinc-100">
											{mapel.namaLokal || mapel.nama}
										</h3>
									</div>
									{#if mapel.keteranganDapodik}
										<p class="mt-0.5 text-[11px] text-slate-600 dark:text-zinc-400">
											{mapel.keteranganDapodik}
										</p>
									{/if}
								</div>
								<span
									class="shrink-0 rounded-md bg-slate-100 px-2 py-0.5 font-mono text-[11px] font-semibold text-slate-800 dark:bg-zinc-800 dark:text-zinc-200"
								>
									{kodeText}
								</span>
							</div>

							<div
								class="mt-2 flex flex-wrap items-center gap-2 text-[11px] text-slate-600 dark:text-zinc-400"
							>
								<span
									>Jenis: <strong class="text-slate-800 dark:text-zinc-200"
										>{jenisMapel[mapel.jenis ?? 'wajib']}</strong
									></span
								>
								<span>·</span>
								<span
									>KKM: <strong class="text-slate-800 tabular-nums dark:text-zinc-200"
										>{formatKkm(mapel.kkm)}</strong
									></span
								>
							</div>

							<div
								class="mt-3 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-2.5 dark:border-zinc-800"
							>
								{#if canManageMapel}
									<a
										class="inline-flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-xl border px-3 text-xs font-semibold transition-colors {mapel.tpCount >
										0
											? 'border-emerald-200 bg-emerald-50 text-emerald-900 hover:bg-emerald-100 dark:border-emerald-800/70 dark:bg-emerald-950/40 dark:text-emerald-200'
											: 'border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200'}"
										href={`/intrakurikuler/${mapel.editTpMapelId ?? mapel.id}/tp-rl`}
									>
										<Icon name="edit" class="h-3.5 w-3.5" />
										<span>{mapel.tpCount > 0 ? `${mapel.tpCount} TP · Atur TP` : 'Isi TP'}</span>
									</a>
									<a
										class="inline-flex min-h-11 items-center justify-center gap-1 rounded-xl border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-800 hover:bg-slate-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
										href={`/intrakurikuler/${mapel.id}/edit${kelompokQuery}`}
										use:modalRoute={'edit-mapel'}
									>
										<Icon name="edit" class="h-3.5 w-3.5" />
										<span>Ubah</span>
									</a>
									<a
										class="inline-flex min-h-11 items-center justify-center rounded-xl border border-red-200 bg-red-50 px-3 text-xs font-semibold text-red-800 hover:bg-red-100 dark:border-red-900/60 dark:bg-red-950/50 dark:text-red-300"
										href={`/intrakurikuler/${mapel.id}/delete${kelompokQuery}`}
										aria-label={`Hapus ${mapel.namaLokal || mapel.nama}`}
										use:modalRoute={'delete-mapel'}
										onclick={(event) => handleDeleteClick(event, mapel)}
									>
										<Icon name="del" class="h-4 w-4" />
									</a>
								{:else}
									<span class="text-[11px] font-medium text-slate-600 dark:text-zinc-400">
										{mapel.tpCount > 0 ? `${mapel.tpCount} Tujuan Pembelajaran` : 'Belum ada TP'}
									</span>
								{/if}
							</div>
						</div>
					{/each}
				</section>
			{/each}
		</div>

		<div
			class="mt-4 hidden overflow-x-auto rounded-xl border border-slate-200 bg-white md:block dark:border-zinc-800 dark:bg-zinc-900"
		>
			<table class="w-full border-collapse text-xs">
				<thead>
					<tr
						class="border-b border-slate-200 bg-slate-50 text-left font-semibold text-slate-700 dark:border-zinc-800 dark:bg-zinc-800/80 dark:text-zinc-300"
					>
						<th class="px-3 py-2.5" style="width: 56px;">No</th>
						<th class="px-3 py-2.5" style="min-width: 220px;">Mata Pelajaran</th>
						<th class="px-3 py-2.5" style="min-width: 130px;">Jenis Mapel</th>
						<th class="px-3 py-2.5" style="width: 100px;">Kode</th>
						<th class="px-3 py-2.5" style="width: 80px;">KKM</th>
						<th class="px-3 py-2.5" style="width: 190px;">Tujuan Pembelajaran</th>
						<th class="px-3 py-2.5 text-center" style="width: 165px;">Aksi</th>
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
							{@const maxSectionNo = section.items.filter((x) => !x.isSubItem).length}
							<tr class="hover:bg-slate-50/80 dark:hover:bg-zinc-800/40">
								<td class="px-3 py-2.5 text-slate-600 tabular-nums dark:text-zinc-400">
									{#if canManageMapel && !entry.isSubItem && !hasFilterAktif}
										<input
											type="number"
											min="1"
											max={maxSectionNo}
											step="1"
											value={entry.nomor}
											disabled={savingUrutanMapelId === mapel.id}
											aria-label={`Nomor urut ${mapel.namaLokal || mapel.nama}`}
											title="Ubah nomor urut lalu tekan Enter (menggeser mapel lain tanpa menghapus)"
											class="h-7 w-12 rounded-lg border border-slate-300 bg-white px-1.5 text-center text-xs font-semibold text-slate-800 tabular-nums focus:border-blue-600 focus:outline-none disabled:opacity-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:focus:border-blue-400"
											onchange={(e) =>
												void commitUrutanPos(
													mapel.id,
													section.key,
													e.currentTarget.value,
													Number(entry.nomor)
												)}
											onkeydown={(e) => {
												if (e.key === 'Enter') {
													e.preventDefault();
													e.currentTarget.blur();
												}
											}}
										/>
									{:else}
										{entry.nomor}
									{/if}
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
										<p class="mt-0.5 text-[11px] font-normal text-slate-600 dark:text-zinc-400">
											{mapel.keteranganDapodik}
										</p>
									{/if}
								</td>
								<td class="px-3 py-2.5 whitespace-nowrap text-slate-700 dark:text-zinc-300"
									>{jenisMapel[mapel.jenis ?? 'wajib']}</td
								>
								<td class="px-3 py-2.5 font-mono text-xs text-slate-700 dark:text-zinc-300"
									>{mapel.kode ?? '-'}</td
								>
								<td class="px-3 py-2.5 text-slate-700 tabular-nums dark:text-zinc-300"
									>{formatKkm(mapel.kkm)}</td
								>
								<td class="px-3 py-2.5">
									{#if canManageMapel}
										<a
											class="inline-flex h-8 items-center gap-1.5 rounded-xl border px-2.5 text-xs font-semibold transition-colors {mapel.tpCount >
											0
												? 'border-emerald-200 bg-emerald-50 text-emerald-900 hover:bg-emerald-100 dark:border-emerald-800/70 dark:bg-emerald-950/40 dark:text-emerald-200 dark:hover:bg-emerald-900/50'
												: 'border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200 dark:hover:bg-amber-900/50'}"
											href={`/intrakurikuler/${mapel.editTpMapelId ?? mapel.id}/tp-rl`}
										>
											<span
												class="h-2 w-2 rounded-full {mapel.tpCount > 0
													? 'bg-emerald-600'
													: 'bg-amber-600'}"
												aria-hidden="true"
											></span>
											<span>
												{mapel.tpCount > 0 ? `${mapel.tpCount} TP · Atur` : 'Belum ada · Isi TP'}
											</span>
										</a>
									{:else}
										<span
											class="inline-flex h-8 items-center gap-1.5 rounded-xl border px-2.5 text-xs font-semibold {mapel.tpCount >
											0
												? 'border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-800/70 dark:bg-emerald-950/40 dark:text-emerald-200'
												: 'border-slate-200 bg-slate-100 text-slate-700 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-300'}"
										>
											{mapel.tpCount > 0 ? `${mapel.tpCount} TP` : 'Belum ada TP'}
										</span>
									{/if}
								</td>
								<td class="px-3 py-2.5">
									<div class="flex flex-row items-center justify-center gap-1.5">
										{#if canManageMapel}
											<a
												class="inline-flex h-8 items-center gap-1 rounded-lg border border-[#7e8b9b] bg-white px-2.5 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800"
												href={`/intrakurikuler/${mapel.id}/edit${kelompokQuery}`}
												title="Ubah mata pelajaran"
												use:modalRoute={'edit-mapel'}
											>
												<Icon name="edit" class="h-3.5 w-3.5" />
												<span>Ubah</span>
											</a>
											<a
												class="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-red-200 bg-red-50 text-red-700 transition-colors hover:bg-red-100 dark:border-red-900/60 dark:bg-red-950/50 dark:text-red-300 dark:hover:bg-red-950"
												href={`/intrakurikuler/${mapel.id}/delete${kelompokQuery}`}
												title="Hapus mata pelajaran"
												aria-label={`Hapus ${mapel.namaLokal || mapel.nama}`}
												use:modalRoute={'delete-mapel'}
												onclick={(event) => handleDeleteClick(event, mapel)}
											>
												<Icon name="del" class="h-3.5 w-3.5" />
											</a>
										{:else}
											<button
												type="button"
												class="inline-flex h-8 cursor-not-allowed items-center gap-1 rounded-lg border border-slate-200 bg-slate-100 px-2.5 text-xs font-semibold text-slate-500 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-400"
												disabled
												aria-disabled="true"
												title="Anda tidak memiliki izin untuk mengubah"
											>
												<Icon name="edit" class="h-3.5 w-3.5" />
												<span>Ubah</span>
											</button>
										{/if}
									</div>
								</td>
							</tr>
						{/each}
					{/each}
				</tbody>
			</table>
		</div>
	{/if}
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
