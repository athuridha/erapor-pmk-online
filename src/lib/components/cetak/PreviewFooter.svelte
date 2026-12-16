<script lang="ts">
	import Icon from '$lib/components/icon.svelte';
	import { showModal } from '$lib/components/global-modal.svelte';
	import AturKriteriaModal from './AturKriteriaModal.svelte';
	import { toast } from '$lib/components/toast.svelte';
	import { deletePiagamBg } from '$lib/components/piagam-bg.client';
	import PiagamBgUploadBody from '$lib/components/PiagamBgUploadBody.svelte';

	let {
		isPiagamSelected = false,
		canWatermark,
		selectedTemplate = '1',
		onSetKriteria = () => {},
		kritCukup = 85,
		kritBaik = 95,
		isRaporSelected = false,
		tpMode = 'full-desc',
		onToggleFullTP = () => {},
		kelasId = null,
		showBgLogo = false,
		onToggleBgLogo = () => {},
		showPkl = true,
		onToggleShowPkl = () => {}
	}: {
		isPiagamSelected: boolean;
		canWatermark: boolean;
		selectedTemplate: '1' | '2';
		isRaporSelected: boolean;
		tpMode: 'compact' | 'full-desc';
		onToggleFullTP: (value: 'compact' | 'full-desc') => void;
		onSetKriteria: (cukup: number | null, baik: number | null) => void;
		kritCukup: number;
		kritBaik: number;
		kelasId: string | number | null;
		showBgLogo?: boolean;
		onToggleBgLogo?: (value: boolean) => void;
		showPkl?: boolean;
		onToggleShowPkl?: (value: boolean) => void;
	} = $props();

	async function handleDeleteBg() {
		showModal({
			title: 'Hapus Background Piagam',
			body: `Hapus background piagam template ${selectedTemplate}?<br />Ini akan mengembalikan background ke default.`,
			dismissible: true,
			onNegative: {
				label: 'Batal',
				action: ({ close }) => close()
			},
			onPositive: {
				label: 'Hapus',
				icon: 'del',
				action: async ({ close }) => {
					try {
						await deletePiagamBg(selectedTemplate);
						toast('Background piagam dikembalikan ke default.', 'success');
					} catch (err) {
						console.error(err);
						toast('Gagal menghapus background piagam.', 'error');
					} finally {
						close();
					}
				}
			}
		});
	}

	function handleUploadBg() {
		showModal({
			title: `Unggah Background Piagam: Template ${selectedTemplate}`,
			body: PiagamBgUploadBody,
			bodyProps: {
				template: selectedTemplate,
				onUploaded: null
			},
			dismissible: true
		});
	}

	let isDownloadingBA = $state(false);

	async function handleDownloadBA() {
		if (!kelasId) {
			toast('Kelas tidak ditemukan.', 'error');
			return;
		}

		isDownloadingBA = true;
		try {
			const response = await fetch('/api/cetak/ba', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ kelasId: Number(kelasId) })
			});

			if (!response.ok) {
				const errorData = await response.json().catch(() => ({}));
				throw new Error(errorData?.error ?? 'Gagal membuat Berita Acara.');
			}

			const blob = await response.blob();
			const url = URL.createObjectURL(blob);
			const a = document.createElement('a');
			a.href = url;
			a.download = `BA_Rapor_${new Date().toLocaleDateString('id-ID', {
				year: 'numeric',
				month: '2-digit',
				day: '2-digit'
			})}.xlsx`;
			document.body.appendChild(a);
			a.click();
			document.body.removeChild(a);
			URL.revokeObjectURL(url);
			toast('Berita Acara berhasil diunduh.', 'success');
		} catch (err) {
			console.error('Error downloading BA:', err);
			toast(err instanceof Error ? err.message : 'Gagal mendownload Berita Acara.', 'error');
		} finally {
			isDownloadingBA = false;
		}
	}

	function openCriteria() {
		showModal({
			title: 'Atur Kriteria Penilaian Intrakurikuler',
			body: AturKriteriaModal,
			dismissible: true,
			onPositive: {
				label: 'Simpan',
				action: ({ close }: { close: () => void }) => {
					const clearEl = document.getElementById('krit-clear') as HTMLInputElement | null;
					if (clearEl?.checked) {
						onSetKriteria(null, null);
						close();
						return;
					}
					// read inputs from dialog DOM
					const cuk = document.getElementById('krit-cukup') as HTMLInputElement | null;
					const baik = document.getElementById('krit-baik') as HTMLInputElement | null;
					let cval = 85;
					let bval = 95;
					if (cuk) cval = Math.round(Number(cuk.value) || cval);
					if (baik) bval = Math.round(Number(baik.value) || bval);
					if (bval < cval) {
						const tmp = bval;
						bval = cval;
						cval = tmp;
					}
					onSetKriteria(cval, bval);
					close();
				}
			},
			bodyProps: { cukupUpper: kritCukup, baikUpper: kritBaik },
			// show cancel button too
			onNegative: { label: 'Batal' }
		});
	}
	let expanded = $state(false);
	const actionClass =
		'flex min-h-11 w-full items-center gap-2.5 rounded-lg px-2 text-left text-sm font-medium text-slate-700 transition hover:bg-blue-50 hover:text-blue-700 disabled:cursor-not-allowed disabled:opacity-50 dark:text-zinc-200 dark:hover:bg-zinc-800 dark:hover:text-blue-300';
</script>

{#snippet toggle(label: string, checked: boolean, update: (value: boolean) => void)}
	<button
		type="button"
		role="switch"
		aria-checked={checked}
		onclick={() => update(!checked)}
		class="flex min-h-11 w-full items-center justify-between gap-3 text-left text-sm font-medium text-slate-700 hover:text-blue-700 dark:text-zinc-200 dark:hover:text-blue-300"
	>
		{label}
		<span
			aria-hidden="true"
			class="inline-flex h-[22px] w-10 shrink-0 items-center rounded-full p-[3px] transition-colors {checked
				? 'bg-blue-600'
				: 'bg-slate-300 dark:bg-zinc-600'}"
		>
			<span
				class="size-4 rounded-full bg-white shadow-xs transition-transform motion-reduce:transition-none {checked
					? 'translate-x-[18px]'
					: ''}"
			></span>
		</span>
	</button>
{/snippet}

{#if isRaporSelected}
	<button
		type="button"
		class="more flex min-h-11 w-full items-center justify-between gap-2 border-t border-slate-200 text-sm font-semibold text-slate-700 dark:border-zinc-800 dark:text-zinc-200"
		aria-expanded={expanded}
		onclick={() => (expanded = !expanded)}
	>
		Opsi rapor
		<Icon name={expanded ? 'up' : 'down'} class="size-4" />
	</button>
{/if}
<div class:collapsed={isRaporSelected && !expanded} class="options">
	{#if isRaporSelected}
		<label for="tp-mode-select" class="mb-1.5 block text-sm font-medium">Capaian kompetensi</label>
		<div class="relative mb-2">
			<select
				id="tp-mode-select"
				class="app-select"
				value={tpMode}
				onchange={(e) => onToggleFullTP(e.currentTarget.value as 'compact' | 'full-desc')}
			>
				<option value="full-desc">Semua TP</option>
				<option value="compact">Ringkas (maks. 2 TP)</option>
			</select>
			<span
				class="pointer-events-none absolute inset-y-0 right-3 flex items-center text-slate-500 dark:text-zinc-400"
				><Icon name="down" class="size-4" /></span
			>
		</div>
	{/if}
	{#if canWatermark}
		{@render toggle('Watermark', showBgLogo, onToggleBgLogo)}
	{/if}
	{#if isRaporSelected}
		{@render toggle('Tabel nilai PKL', showPkl, onToggleShowPkl)}
		<div class="mt-2 border-t border-slate-200 pt-2 dark:border-zinc-800">
			<div class="-mx-2">
				<button type="button" class={actionClass} onclick={openCriteria}>
					<Icon name="percent" class="size-4.5" /> Kriteria penilaian
					<span class="ml-auto text-xs text-slate-500 tabular-nums dark:text-zinc-400"
						>{kritCukup} / {kritBaik}</span
					>
					<Icon name="right" class="size-3.5" />
				</button>
				<button
					type="button"
					class={actionClass}
					disabled={!kelasId || isDownloadingBA}
					aria-disabled={!kelasId || isDownloadingBA}
					onclick={handleDownloadBA}
				>
					<Icon name="download" class="size-4.5" />
					{isDownloadingBA ? 'Menyiapkan…' : 'Unduh berita acara'}
					<span class="ml-auto text-xs text-slate-500 dark:text-zinc-400">XLSX</span>
				</button>
			</div>
		</div>
	{:else if isPiagamSelected}
		<div class="-mx-2">
			<button type="button" class={actionClass} onclick={handleUploadBg}
				><Icon name="image" class="size-4" />Ganti latar piagam</button
			>
			<button type="button" class={actionClass} onclick={handleDeleteBg}
				><Icon name="del" class="size-4 text-red-600 dark:text-red-400" />Hapus latar piagam</button
			>
		</div>
	{/if}
</div>

<style>
	@container print (width >= 49rem) {
		.more {
			display: none;
		}
	}
	@container print (width < 49rem) {
		.collapsed {
			display: none;
		}
	}
</style>
