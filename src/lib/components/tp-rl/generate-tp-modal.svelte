<script lang="ts">
	import { deserialize } from '$app/forms';
	import { onMount, onDestroy } from 'svelte';
	import Icon from '$lib/components/icon.svelte';
	import { toast } from '$lib/components/toast.svelte';
	import type { MapelKelasDiampu } from '$lib/server/mapel-tp';
	import TargetKelasSyncPicker from './target-kelas-sync-picker.svelte';

	type TeknikOption = {
		id: number;
		nama: string;
		singkatan: string;
	};

	type GeneratedTpItem = {
		sumatif?: boolean;
		nomorTp?: number;
		contohTugas?: string;
		deskripsi: string;
		teknikPenilaianId: number | null;
	};

	type GeneratedGroup = {
		lingkupMateri: string;
		items: GeneratedTpItem[];
	};

	type ApiGeneratedGroup = {
		sumatif?: GeneratedTpItem;
		lingkupMateri: string;
		deskripsi?: string[];
		items?: Array<{
			deskripsi: string;
			teknikPenilaianId?: number | null;
			sumatif?: GeneratedTpItem;
		}>;
	};

	interface Props {
		mapelId: number;
		mapelName: string;
		kelasLabel: string;
		jurusanLabel?: string | null;
		currentKelasNama?: string;
		currentJurusanKode?: string | null;
		teknikPenilaianList?: TeknikOption[];
		kelasDiampuLain?: MapelKelasDiampu[];
		onCancel: () => void;
		onSuccess: (data?: Record<string, unknown>) => void;
	}

	let {
		mapelId,
		mapelName,
		kelasLabel,
		jurusanLabel = null,
		currentKelasNama = '',
		currentJurusanKode = null,
		teknikPenilaianList = [],
		kelasDiampuLain = [],
		onCancel,
		onSuccess
	}: Props = $props();

	let capaianPembelajaran = $state('');
	let maxLingkupMateri = $state(4);
	let maxTujuanPembelajaran = $state(3);
	let elapsed = $state(0);
	let warning = $state('');
	let request: AbortController | undefined;
	let contents: HTMLDivElement;
	let editingPrompt = $state(true);
	onDestroy(() => request?.abort());
	let generating = $state(false);
	let saving = $state(false);
	let terapkanSemuaKelas = $state(false);
	let selectedSyncIds = $state<number[]>([]);
	let errorMessage = $state('');
	let groups = $state<GeneratedGroup[]>([]);
	let fetchedTeknikList = $state<TeknikOption[]>([]);

	const availableTeknik = $derived(
		fetchedTeknikList.length > 0 ? fetchedTeknikList : teknikPenilaianList
	);

	let aiStatus = $state<'checking' | 'ready' | 'unconfigured'>('checking');
	let isAdminUser = $state(false);
	let canSumatif = $state(false);
	let modeSumatif = $state<'tp' | 'lingkup' | 'tanpa'>('tp');
	const sertakanSumatif = $derived(canSumatif && modeSumatif !== 'tanpa');

	const isFormEnabled = $derived(aiStatus === 'ready');

	const isAgamaFamily = $derived(
		/^pendidikan (agama|kepercayaan)/i.test(mapelName) || /^pendalaman kitab suci/i.test(mapelName)
	);

	const UNCONFIGURED_MESSAGE =
		'Fitur AI belum aktif. Silakan setel kunci API di halaman Pengaturan.';

	onMount(() => {
		(async () => {
			try {
				const response = await fetch('/api/ai/status', { signal: AbortSignal.timeout(15000) });
				const body = await response.json().catch(() => ({}));
				aiStatus = response.ok && body?.configured ? 'ready' : 'unconfigured';
				isAdminUser = Boolean(body?.isAdmin);
				canSumatif = Boolean(body?.canSumatif);
			} catch {
				aiStatus = 'unconfigured';
			}
		})();
	});

	const hasGenerated = $derived(groups.length > 0 && !editingPrompt);

	function resetError() {
		errorMessage = '';
	}

	async function handleGenerate() {
		if (generating || saving) return;
		resetError();
		if (!isFormEnabled) {
			errorMessage = UNCONFIGURED_MESSAGE;
			return;
		}
		if (!Number.isInteger(maxLingkupMateri) || maxLingkupMateri < 1 || maxLingkupMateri > 20) {
			errorMessage = 'Maksimal Lingkup Materi harus antara 1–20.';
			return;
		}
		if (
			!Number.isInteger(maxTujuanPembelajaran) ||
			maxTujuanPembelajaran < 1 ||
			maxTujuanPembelajaran > 20
		) {
			errorMessage = 'Maksimal Tujuan Pembelajaran harus antara 1–20.';
			return;
		}

		generating = true;
		elapsed = 0;
		request = new AbortController();
		const timer = setInterval(() => elapsed++, 1000);
		const deadline = setTimeout(() => request?.abort('timeout'), 55000);
		try {
			const response = await fetch('/api/ai/generate-tp', {
				signal: request.signal,
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({
					mapelId,
					sertakanSumatif,
					sumatifPerTp: sertakanSumatif && modeSumatif === 'tp',
					capaianPembelajaran: capaianPembelajaran.trim(),
					maxLingkupMateri,
					maxTujuanPembelajaran
				})
			});
			const body = await response.json().catch(() => ({}));
			request.signal.throwIfAborted();
			if (!response.ok) {
				errorMessage =
					body?.message ||
					(response.status === 504
						? 'Waktu tunggu AI habis. Kurangi jumlah lingkup atau TP, lalu coba lagi.'
						: 'Gagal membuat TP. Silakan coba lagi.');
				return;
			}
			const rawGroups = (body?.data?.groups ?? []) as ApiGeneratedGroup[];
			if (
				Array.isArray(body?.data?.teknikPenilaianList) &&
				body.data.teknikPenilaianList.length > 0
			) {
				fetchedTeknikList = body.data.teknikPenilaianList as TeknikOption[];
			}
			const nextGroups: GeneratedGroup[] = rawGroups
				.map((g) => {
					const items: GeneratedTpItem[] = [];
					function addSumatif(assessment?: GeneratedTpItem, nomorTp?: number) {
						items.push({
							sumatif: true,
							nomorTp,
							deskripsi: assessment?.deskripsi ?? '',
							teknikPenilaianId: assessment?.teknikPenilaianId ?? null,
							contohTugas: assessment?.contohTugas
						});
					}
					const tpList: NonNullable<ApiGeneratedGroup['items']> = g.items?.length
						? g.items
						: (g.deskripsi ?? []).map((deskripsi) => ({ deskripsi }));
					tpList.forEach((item, i) => {
						items.push({
							nomorTp: i + 1,
							deskripsi: item.deskripsi ?? '',
							teknikPenilaianId: item.teknikPenilaianId ?? null
						});
						if (sertakanSumatif && modeSumatif === 'tp') addSumatif(item.sumatif, i + 1);
					});
					if (sertakanSumatif && modeSumatif === 'lingkup') addSumatif(g.sumatif);
					return {
						lingkupMateri: g.lingkupMateri,
						items
					};
				})
				.filter((g) => g.items.length > 0);
			if (nextGroups.length === 0) {
				errorMessage = 'AI tidak menghasilkan lingkup materi. Coba lagi.';
				return;
			}
			groups = nextGroups;
			editingPrompt = false;
			warning = typeof body.data?.warning === 'string' ? body.data.warning : '';
			if (nextGroups.some((g) => g.items.some((i) => i.sumatif && !i.deskripsi)))
				warning +=
					' AI belum melengkapi semua kolom S. Isi deskripsinya atau hapus kolom yang tidak diperlukan.';
		} catch {
			errorMessage = request.signal.aborted
				? request.signal.reason === 'timeout'
					? 'Waktu tunggu AI habis. Kurangi jumlah lingkup atau TP, lalu coba lagi.'
					: 'Pembuatan TP dihentikan. Isian Anda tetap tersedia.'
				: 'Koneksi ke layanan AI terputus. Coba lagi.';
		} finally {
			clearInterval(timer);
			clearTimeout(deadline);
			request = undefined;
			generating = false;
			contents?.scrollTo({ top: 0 });
		}
	}

	function updateLingkupMateri(index: number, value: string) {
		groups = groups.map((group, groupIndex) =>
			groupIndex === index ? { ...group, lingkupMateri: value } : group
		);
	}

	function updateDeskripsi(groupIndex: number, tpIndex: number, value: string) {
		groups = groups.map((group, index) =>
			index === groupIndex
				? {
						...group,
						items: group.items.map((tp, tpIndex2) =>
							tpIndex2 === tpIndex ? { ...tp, deskripsi: value } : tp
						)
					}
				: group
		);
	}

	function updateTeknikPenilaian(groupIndex: number, tpIndex: number, teknikId: number | null) {
		groups = groups.map((group, index) =>
			index === groupIndex
				? {
						...group,
						items: group.items.map((tp, tpIndex2) =>
							tpIndex2 === tpIndex ? { ...tp, teknikPenilaianId: teknikId } : tp
						)
					}
				: group
		);
	}

	function removeDeskripsi(groupIndex: number, tpIndex: number) {
		groups = groups.map((group, index) =>
			index === groupIndex
				? { ...group, items: group.items.filter((_, tpIndex2) => tpIndex2 !== tpIndex) }
				: group
		);
	}

	function removeGroup(groupIndex: number) {
		groups = groups.filter((_, index) => index !== groupIndex);
	}

	function handleBackToForm() {
		editingPrompt = true;
		contents?.scrollTo({ top: 0 });
		resetError();
	}

	async function handleSave() {
		resetError();
		if (
			groups.some(
				(g) =>
					!g.lingkupMateri.trim() || !g.items.length || g.items.some((i) => !i.deskripsi.trim())
			)
		) {
			errorMessage = 'Lengkapi lingkup dan deskripsi atau hapus bagian yang tidak dipakai.';
			contents?.scrollTo({ top: 0 });
			return;
		}
		const cleaned = groups
			.map((group) => ({
				lingkupMateri: group.lingkupMateri.trim(),
				items: group.items
					.map((item) => ({
						sumatif: item.sumatif,
						nomorTp: item.nomorTp,
						deskripsi: item.deskripsi.trim(),
						teknikPenilaianId: item.teknikPenilaianId ?? null
					}))
					.filter((item) => item.deskripsi.length > 0)
			}))
			.filter((group) => group.lingkupMateri.length > 0 && group.items.length > 0);

		if (cleaned.length === 0) {
			errorMessage = 'Minimal satu lingkup materi dengan tujuan pembelajaran harus diisi.';
			return;
		}

		const formData = new FormData();
		cleaned.forEach((group, groupIndex) => {
			formData.append(`groups.${groupIndex}.lingkupMateri`, group.lingkupMateri);
			group.items.forEach((item, tpIndex) => {
				formData.append(
					`groups.${groupIndex}.jenisAsesmen.${tpIndex}`,
					item.sumatif ? 'sumatif' : 'formatif'
				);
				if (item.sumatif && item.nomorTp) {
					formData.append(`groups.${groupIndex}.tpAcuan.${tpIndex}`, String(item.nomorTp));
				}
				formData.append(`groups.${groupIndex}.deskripsi.${tpIndex}`, item.deskripsi);
				formData.append(
					`groups.${groupIndex}.teknikPenilaianId.${tpIndex}`,
					item.teknikPenilaianId ? String(item.teknikPenilaianId) : ''
				);
			});
		});
		if (terapkanSemuaKelas && selectedSyncIds.length > 0) {
			formData.append('terapkanSemuaKelas', '1');
			for (const targetId of selectedSyncIds) {
				formData.append('targetMapelIds', String(targetId));
			}
		}

		saving = true;
		try {
			const response = await fetch('?/aigenerate', {
				method: 'POST',
				headers: { 'x-sveltekit-action': 'true' },
				body: formData
			});
			const result = deserialize(await response.text());
			if (result.type === 'failure') {
				const failMsg = (result.data as { fail?: string } | undefined)?.fail;
				errorMessage = failMsg || 'Gagal menyimpan tujuan pembelajaran.';
				contents?.scrollTo({ top: 0 });
				return;
			}
			if (result.type !== 'success') {
				toast('Gagal menyimpan tujuan pembelajaran.', 'error');
				return;
			}
			const data = (result.data ?? {}) as Record<string, unknown>;
			toast(
				typeof data.message === 'string' ? data.message : 'Tujuan pembelajaran berhasil disimpan.',
				'success'
			);
			onSuccess(data);
		} catch {
			toast('Terjadi kesalahan saat menyimpan tujuan pembelajaran.', 'error');
		} finally {
			saving = false;
		}
	}

	function handleCancel() {
		if (generating || saving) return;
		onCancel();
	}
</script>

<dialog
	class="modal bg-slate-950/45 backdrop-blur-[2px]"
	open
	onclose={handleCancel}
	oncancel={(event) => {
		if (generating || saving) event.preventDefault();
	}}
>
	{#snippet UnconfiguredMessage()}
		<span>
			{#if isAdminUser}
				Fitur AI belum aktif. Setel kunci API di halaman
				<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- deep link to settings page AI key card -->
				<a class="font-medium underline hover:opacity-80" href="/pengaturan#ai-key">Pengaturan</a>.
			{:else}
				Fitur AI belum aktif. Hubungi admin sekolah untuk mengaktifkannya.
			{/if}
		</span>
	{/snippet}
	<div
		class="modal-box flex max-h-[90vh] flex-col rounded-2xl border border-slate-200/80 bg-white p-5 text-slate-900 shadow-2xl sm:w-full sm:max-w-3xl dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-100"
	>
		<div class="mb-3 flex shrink-0 items-start justify-between gap-3">
			<div>
				<h3 class="text-base font-semibold tracking-tight text-slate-900 dark:text-zinc-100">
					Generate TP dan Penilaian {mapelName}
					{kelasLabel}
				</h3>
				<p class="mt-0.5 text-xs text-slate-500 dark:text-zinc-400">
					Periksa deskripsi dan teknik penilaian. Contoh tugas hanya sebagai panduan.
				</p>
			</div>
			<button
				type="button"
				class="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700 disabled:opacity-50 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
				onclick={handleCancel}
				disabled={generating || saving}
				aria-label="Tutup"
			>
				<Icon name="close" class="h-4 w-4" />
			</button>
		</div>

		<div bind:this={contents} class="min-h-0 flex-1 space-y-4 overflow-y-auto px-0.5">
			{#if aiStatus !== 'unconfigured'}
				<div
					class="flex items-start gap-2.5 rounded-xl border border-blue-200/80 bg-blue-50/80 px-3.5 py-2.5 text-xs text-blue-900 dark:border-blue-900/60 dark:bg-blue-950/40 dark:text-blue-200"
					role="note"
				>
					<Icon name="info" class="mt-0.5 h-4 w-4 shrink-0 text-blue-600 dark:text-blue-400" />
					{#if isAgamaFamily}
						<span>
							Khusus sekolah negeri, pastikan menggunakan Capaian Pembelajaran dari
							<a
								class="font-medium underline hover:text-blue-700 dark:hover:text-blue-300"
								href="https://drive.google.com/file/d/1kZnNYVitjQQqHtqVHGhuiMTdNFDqF3v1/view"
								target="_blank"
								rel="noreferrer">Keputusan Kepala BKPDM Nomor 020 Tahun 2026</a
							>.
						</span>
					{:else}
						<span>
							Khusus sekolah negeri, pastikan menggunakan Capaian Pembelajaran dari
							<a
								class="font-medium underline hover:text-blue-700 dark:hover:text-blue-300"
								href="https://uploads.belajar.id/document/files/Kepka_BSKAP_No_01k17e8396ajn15j3hcw0k773b.pdf"
								target="_blank"
								rel="noreferrer">Keputusan Kepala BSKAP Nomor 046 tahun 2025</a
							>.
						</span>
					{/if}
				</div>
			{/if}

			{#if errorMessage}
				<div
					class="flex items-start gap-2.5 rounded-xl border border-red-200/80 bg-red-50/90 px-3.5 py-2.5 text-xs text-red-900 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-200"
					role="alert"
				>
					<Icon name="error" class="mt-0.5 h-4 w-4 shrink-0 text-red-600 dark:text-red-400" />
					{#if errorMessage.startsWith('Fitur AI belum aktif')}
						{@render UnconfiguredMessage()}
					{:else}
						<span>{errorMessage}</span>
					{/if}
				</div>
			{/if}

			{#if aiStatus === 'checking'}
				<div
					class="flex items-center gap-2.5 rounded-xl border border-blue-200/80 bg-blue-50/80 px-3.5 py-2.5 text-xs text-blue-900 dark:border-blue-900/60 dark:bg-blue-950/40 dark:text-blue-200"
				>
					<span class="loading loading-spinner loading-xs"></span>
					<span>Memeriksa ketersediaan fitur AI…</span>
				</div>
			{:else if aiStatus === 'unconfigured'}
				<div
					class="flex items-start gap-2.5 rounded-xl border border-amber-200/80 bg-amber-50/90 px-3.5 py-2.5 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200"
					role="alert"
				>
					<Icon name="warning" class="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
					{@render UnconfiguredMessage()}
				</div>
			{/if}

			{#if !hasGenerated}
				{#if groups.length}
					<button
						type="button"
						disabled={generating}
						class="text-xs font-semibold text-blue-700 underline underline-offset-2 dark:text-blue-300"
						onclick={() => {
							editingPrompt = false;
							resetError();
						}}>Lihat hasil sebelumnya</button
					>
				{/if}
				<div class="flex flex-col gap-4">
					<div
						class="rounded-xl border border-slate-200/80 bg-slate-50/80 p-3 dark:border-zinc-800 dark:bg-zinc-800/50"
					>
						<p class="text-[11px] font-semibold text-slate-600 dark:text-zinc-300">
							Konteks Otomatis AI
						</p>
						<div class="mt-2 flex flex-wrap gap-1.5 text-xs">
							<span
								class="inline-flex items-center rounded-lg border border-slate-200 bg-white px-2.5 py-1 font-medium text-slate-700 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200"
							>
								Mapel: {mapelName}
							</span>
							{#if kelasLabel}
								<span
									class="inline-flex items-center rounded-lg border border-slate-200 bg-white px-2.5 py-1 font-medium text-slate-700 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200"
								>
									Kelas: {kelasLabel}
								</span>
							{/if}
							{#if jurusanLabel}
								<span
									class="inline-flex items-center rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-1 font-semibold text-blue-700 dark:border-blue-900/60 dark:bg-blue-950/50 dark:text-blue-300"
								>
									Jurusan: {jurusanLabel}
								</span>
							{/if}
						</div>
						<p class="mt-2 text-[11px] text-slate-500 dark:text-zinc-400">
							AI sudah otomatis mengenali mata pelajaran, tingkat kelas, fase, jurusan, dan daftar
							teknik penilaian sekolah. Anda bisa langsung klik Generate.
						</p>
					</div>

					<label class="block space-y-1.5">
						<span class="block text-xs font-medium text-slate-700 dark:text-zinc-300"
							>Capaian Pembelajaran / Catatan Tambahan (Opsional)</span
						>
						<textarea
							class="min-h-36 w-full rounded-xl border border-[#7e8b9b] bg-white p-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none disabled:cursor-not-allowed disabled:bg-slate-50 disabled:text-slate-400 dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100 dark:placeholder:text-zinc-400"
							bind:value={capaianPembelajaran}
							placeholder="Opsional. Kosongkan untuk langsung generate otomatis sesuai mapel, kelas, dan jurusan di atas, atau tempel CP/catatan khusus."
							disabled={!isFormEnabled || generating}></textarea>
					</label>

					{#if canSumatif}
						<label class="block space-y-1.5 text-xs font-medium">
							<span>Penilaian Sumatif (S) berdasarkan TP</span>
							<select
								id="gen-mode-sumatif"
								disabled={generating}
								bind:value={modeSumatif}
								class="w-full rounded-xl border border-slate-400 bg-white px-3 py-2.5 text-sm dark:border-zinc-600 dark:bg-zinc-900"
							>
								<option value="tp">Satu asesmen S untuk setiap TP</option>
								<option value="lingkup">Satu asesmen S untuk seluruh TP per lingkup</option>
								<option value="tanpa">Hanya buat TP dan Formatif (F)</option>
							</select>
							<span class="block font-normal leading-relaxed text-slate-600 dark:text-zinc-300">
								{#if sertakanSumatif}
									AI menyarankan tugas, kompetensi, dan teknik untuk menilai {modeSumatif === 'tp'
										? 'tiap TP secara terpisah'
										: 'beberapa TP dalam satu asesmen'}. Anda tetap mengisi nilai murid.
								{:else}Setiap TP menjadi satu kolom F untuk umpan balik.{/if}
								Kolom AS tetap seperti semula.
							</span>
						</label>
					{/if}
					<div class="grid grid-cols-1 gap-4 sm:grid-cols-2">
						<label class="block space-y-1.5">
							<span class="block text-xs font-medium text-slate-700 dark:text-zinc-300"
								>Maksimal Lingkup Materi</span
							>
							<input
								type="number"
								class="h-9 w-full rounded-xl border border-[#7e8b9b] bg-white px-3 text-xs text-slate-900 focus:border-blue-600 focus:outline-none disabled:cursor-not-allowed disabled:bg-slate-50 disabled:text-slate-400 dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100"
								bind:value={maxLingkupMateri}
								min="1"
								max="20"
								step="1"
								disabled={!isFormEnabled || generating}
							/>
						</label>

						<label class="block space-y-1.5">
							<span class="block text-xs font-medium text-slate-700 dark:text-zinc-300"
								>Maksimal TP per Lingkup</span
							>
							<input
								type="number"
								class="h-9 w-full rounded-xl border border-[#7e8b9b] bg-white px-3 text-xs text-slate-900 focus:border-blue-600 focus:outline-none disabled:cursor-not-allowed disabled:bg-slate-50 disabled:text-slate-400 dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100"
								bind:value={maxTujuanPembelajaran}
								min="1"
								max="20"
								step="1"
								disabled={!isFormEnabled || generating}
							/>
						</label>
					</div>
				</div>
			{:else}
				<div class="flex flex-col gap-3">
					{#if warning}<p
							role="status"
							class="rounded-lg bg-amber-50 p-3 text-sm text-amber-950 dark:bg-amber-950 dark:text-amber-100"
						>
							{warning}
						</p>{/if}
					<p class="text-xs leading-relaxed text-slate-600 dark:text-zinc-300">
						Kolom baru akan muncul di Penilaian Mapel dan template Excel. Kolom yang sudah sama akan
						dilewati.
					</p>
					{#each groups as group, groupIndex (groupIndex)}
						<div
							class="rounded-xl border border-slate-200/80 bg-slate-50/65 p-3.5 dark:border-zinc-800 dark:bg-zinc-800/45"
						>
							<div class="mb-2.5 flex items-center gap-2">
								<span class="shrink-0 text-xs font-semibold text-slate-700 dark:text-zinc-300">
									Lingkup {groupIndex + 1}
								</span>
								<input
									type="text"
									class="h-9 w-full rounded-xl border border-[#7e8b9b] bg-white px-3 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100"
									value={group.lingkupMateri}
									oninput={(event) =>
										updateLingkupMateri(
											groupIndex,
											(event.currentTarget as HTMLInputElement).value
										)}
									aria-label="Nama lingkup materi"
								/>
								<button
									type="button"
									class="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-red-200/80 bg-red-50 text-red-700 transition-colors hover:bg-red-100 dark:border-red-900/60 dark:bg-red-950/50 dark:text-red-300 dark:hover:bg-red-950"
									title="Hapus lingkup materi ini"
									onclick={() => removeGroup(groupIndex)}
								>
									<Icon name="del" class="h-3.5 w-3.5" />
								</button>
							</div>
							<div class="flex flex-col gap-2">
								{#each group.items as item, tpIndex (tpIndex)}
									<div
										class="rounded-xl border p-2.5 {item.sumatif
											? 'border-amber-200 bg-amber-50 dark:border-amber-800 dark:bg-amber-950/40'
											: 'border-blue-100 bg-white dark:border-zinc-700 dark:bg-zinc-900'}"
									>
										<div
											class="mb-2 text-xs font-semibold {item.sumatif
												? 'text-amber-900 dark:text-amber-200'
												: 'text-blue-800 dark:text-blue-300'}"
										>
											{item.sumatif
												? item.nomorTp
													? 'Sumatif (S) · TP ' + item.nomorTp
													: 'Sumatif (S) per lingkup'
												: 'Formatif (F) · TP ' + item.nomorTp}
										</div>
										{#if item.sumatif && item.contohTugas}
											<p class="mb-2 text-xs leading-relaxed">
												<strong>Contoh tugas</strong> · {item.contohTugas}
											</p>
										{/if}
										<div class="flex items-start gap-2">
											<textarea
												class="min-h-16 w-full rounded-xl border border-[#7e8b9b] bg-white p-2.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-zinc-600 dark:bg-zinc-950 dark:text-zinc-100"
												value={item.deskripsi}
												maxlength="100"
												oninput={(event) =>
													updateDeskripsi(
														groupIndex,
														tpIndex,
														(event.currentTarget as HTMLTextAreaElement).value
													)}
												aria-label={item.sumatif
													? 'Deskripsi Sumatif'
													: `Tujuan pembelajaran ${item.nomorTp}`}></textarea>
											<button
												type="button"
												class="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-red-200/80 bg-red-50 text-red-700 transition-colors hover:bg-red-100 dark:border-red-900/60 dark:bg-red-950/50 dark:text-red-300 dark:hover:bg-red-950"
												title={item.sumatif
													? 'Hapus kolom Sumatif'
													: 'Hapus tujuan pembelajaran ini'}
												onclick={() => removeDeskripsi(groupIndex, tpIndex)}
											>
												<Icon name="del" class="h-3.5 w-3.5" />
											</button>
										</div>
										{#if availableTeknik.length > 0}
											<div class="mt-2 flex flex-wrap items-center justify-between gap-2">
												<label
													for={`gen-teknik-${groupIndex}-${tpIndex}`}
													class="text-[11px] font-medium text-slate-600 dark:text-zinc-400"
												>
													Teknik Penilaian:
												</label>
												<div class="relative flex w-full min-w-0 items-center sm:w-56">
													<select
														id={`gen-teknik-${groupIndex}-${tpIndex}`}
														class="h-8 w-full cursor-pointer appearance-none truncate rounded-lg border border-slate-300 bg-white pr-7 pl-2.5 text-xs font-medium text-slate-900 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
														value={item.teknikPenilaianId ? String(item.teknikPenilaianId) : ''}
														onchange={(e) => {
															const val = (e.currentTarget as HTMLSelectElement).value;
															updateTeknikPenilaian(groupIndex, tpIndex, val ? Number(val) : null);
														}}
													>
														<option value="">Pilih Teknik (Opsional)</option>
														{#each availableTeknik as teknik (teknik.id)}
															<option value={String(teknik.id)}>
																{teknik.nama} ({teknik.singkatan})
															</option>
														{/each}
													</select>
													<span
														aria-hidden="true"
														class="pointer-events-none absolute right-2 flex items-center text-slate-400 dark:text-zinc-400"
													>
														<Icon name="down" class="h-3 w-3" />
													</span>
												</div>
											</div>
										{/if}
									</div>
								{/each}
							</div>
						</div>
					{/each}
					<TargetKelasSyncPicker
						{kelasDiampuLain}
						{currentKelasNama}
						{currentJurusanKode}
						label="Terapkan juga ke kelas lain"
						bind:enabled={terapkanSemuaKelas}
						bind:selectedIds={selectedSyncIds}
					/>
				</div>
			{/if}
		</div>

		{#if generating}
			<div
				class="mt-3 flex shrink-0 items-center justify-between gap-2 rounded-xl bg-blue-50 px-3 py-2 text-xs text-blue-900 dark:bg-blue-950 dark:text-blue-100"
			>
				<span role="status"
					>Menyusun TP dan teknik penilaian… <span class="tabular-nums">{elapsed} detik</span></span
				>
				<button
					type="button"
					class="min-h-9 font-semibold underline underline-offset-2"
					onclick={() => request?.abort('manual')}>Hentikan</button
				>
			</div>
		{/if}
		<div
			class="mt-4 flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-slate-200/70 pt-3 dark:border-zinc-800"
		>
			<button
				class="inline-flex h-9 items-center justify-center rounded-xl border border-[#7e8b9b] bg-white px-4 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50 dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800"
				type="button"
				onclick={handleCancel}
				disabled={generating || saving}
			>
				Batal
			</button>

			<div class="flex flex-wrap items-center gap-2">
				{#if hasGenerated}
					<button
						class="inline-flex h-9 items-center justify-center rounded-xl border border-[#7e8b9b] bg-white px-4 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50 dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800"
						type="button"
						onclick={handleBackToForm}
						disabled={generating || saving}
					>
						Buat ulang
					</button>
					<button
						class="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl bg-blue-600 px-4 text-xs font-medium text-white shadow-sm transition-colors hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
						type="button"
						onclick={handleSave}
						disabled={saving}
						aria-busy={saving}
					>
						{#if saving}
							<span class="loading loading-spinner loading-xs"></span>
						{:else}
							<Icon name="save" class="h-3.5 w-3.5" />
						{/if}
						Simpan kolom
					</button>
				{:else}
					<button
						class="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl bg-blue-600 px-4 text-xs font-medium text-white shadow-sm transition-colors hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
						type="button"
						onclick={handleGenerate}
						disabled={generating || !isFormEnabled}
						aria-busy={generating}
					>
						{#if generating}
							<span class="loading loading-spinner loading-xs"></span>
						{:else}
							<Icon name="sparkles" class="h-3.5 w-3.5" />
						{/if}
						{generating ? 'Memproses…' : 'Generate'}
					</button>
				{/if}
			</div>
		</div>
	</div>
	<form method="dialog" class="modal-backdrop bg-transparent">
		<button
			type="button"
			disabled={generating || saving || groups.length > 0}
			onclick={handleCancel}
			aria-label="Tutup di luar formulir"
		></button>
	</form>
</dialog>
