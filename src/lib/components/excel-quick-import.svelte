<script lang="ts">
	import Icon from '$lib/components/icon.svelte';
	import { toast } from '$lib/components/toast.svelte';

	interface Props {
		templateUrl: string;
		importUrl: string;
		formFields?: Record<string, string>;
		disabled?: boolean;
		disabledTitle?: string;
		compact?: boolean;
		onSuccess?: () => void | Promise<void>;
	}

	let {
		templateUrl,
		importUrl,
		formFields = {},
		disabled = false,
		disabledTitle = '',
		compact = false,
		onSuccess
	}: Props = $props();

	let fileInput = $state<HTMLInputElement | null>(null);
	let uploading = $state(false);

	function openPicker() {
		if (disabled || uploading) return;
		fileInput?.click();
	}

	async function handleFileSelect(event: Event) {
		const input = event.currentTarget as HTMLInputElement;
		const file = input.files?.[0] ?? null;
		if (!file) return;

		if (!file.name.toLowerCase().endsWith('.xlsx')) {
			input.value = '';
			toast('Format berkas harus Excel (.xlsx).', 'error');
			return;
		}
		if (file.size > 5 * 1024 * 1024) {
			input.value = '';
			toast('Ukuran berkas maksimal 5 MB.', 'error');
			return;
		}

		uploading = true;
		try {
			const fd = new FormData();
			for (const [k, v] of Object.entries(formFields)) {
				fd.append(k, v);
			}
			fd.append('file', file);

			const res = await fetch(importUrl, { method: 'POST', body: fd });
			const body = (await res.json().catch(() => null)) as {
				success?: boolean;
				message?: string;
				error?: string;
			} | null;

			if (!res.ok || body?.success === false || body?.error) {
				toast(body?.message || body?.error || 'Impor Excel gagal diproses.', 'error');
				return;
			}

			toast(body?.message || 'Data Excel berhasil diimpor.', 'success');
			await onSuccess?.();
		} catch {
			toast('Koneksi terputus saat mengimpor Excel.', 'error');
		} finally {
			uploading = false;
			input.value = '';
		}
	}

	const btnHeight = $derived(compact ? 'h-8 px-3' : 'min-h-11 px-3.5 sm:min-h-9');
</script>

<input
	bind:this={fileInput}
	type="file"
	accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
	class="hidden"
	onchange={handleFileSelect}
/>

{#if disabled}
	<button
		type="button"
		disabled
		aria-disabled="true"
		title={disabledTitle || 'Impor belum tersedia'}
		class="inline-flex {btnHeight} cursor-not-allowed items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 text-xs font-semibold text-slate-400 opacity-60 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-500"
	>
		<Icon name="download" class="h-3.5 w-3.5" />
		<span>Template Excel</span>
	</button>
{:else}
	<a
		href={templateUrl}
		class="inline-flex {btnHeight} items-center justify-center gap-1.5 rounded-xl border border-[#7e8b9b] bg-white text-xs font-semibold text-slate-800 shadow-2xs transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800"
		title="Unduh template Excel yang sudah berisi daftar siswa"
	>
		<Icon name="download" class="h-3.5 w-3.5" />
		<span>Template Excel</span>
	</a>
{/if}

<button
	type="button"
	onclick={openPicker}
	disabled={disabled || uploading}
	aria-disabled={disabled || uploading}
	title={disabled ? disabledTitle || 'Impor belum tersedia' : 'Unggah berkas Excel (.xlsx)'}
	class="inline-flex {btnHeight} cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-emerald-300 bg-emerald-50 text-xs font-semibold text-emerald-800 shadow-2xs transition-colors hover:bg-emerald-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600 disabled:cursor-not-allowed disabled:opacity-50 dark:border-emerald-800/70 dark:bg-emerald-950/50 dark:text-emerald-200 dark:hover:bg-emerald-900/50"
>
	{#if uploading}
		<span class="loading loading-spinner loading-xs" aria-hidden="true"></span>
		<span>Mengimpor...</span>
	{:else}
		<Icon name="import" class="h-3.5 w-3.5" />
		<span>Impor Excel</span>
	{/if}
</button>
