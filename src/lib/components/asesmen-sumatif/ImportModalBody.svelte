<script lang="ts">
	import { toast } from '$lib/components/toast.svelte';
	import type { PratinjauNilai } from '$lib/riwayat-nilai';
	import PerbandinganNilai from './PerbandinganNilai.svelte';
	let { kelasId, mapelId, selesai }: { kelasId: number; mapelId: string; selesai: () => void } =
		$props();
	let files = $state<FileList>();
	let preview = $state<PratinjauNilai | null>(null);
	let busy = $state(false);
	let message = $state('');
	let input = $state<HTMLInputElement>();
	async function submit() {
		const file = files?.[0];
		if (!file || !kelasId || !mapelId || busy) return;
		const data = new FormData();
		data.set('kelas_id', String(kelasId));
		data.set('mapel_id', mapelId);
		data.set('file', file);
		if (preview) data.set('konfirmasi', preview.token);
		busy = true;
		message = '';
		try {
			const res = await fetch('/api/asesmen-sumatif/import', {
				method: 'POST',
				body: data,
				headers: { Accept: 'application/json' }
			});
			const result = await res.json().catch(() => null);
			if (!res.ok || !result) {
				message = result?.error || result?.message || 'Impor gagal. Periksa berkas dan sesi masuk.';
				preview = null;
				return;
			}
			if (result.preview) {
				preview = result.preview;
				return;
			}
			if (!result.details?.imported) {
				message = 'Tidak ada nilai baru yang tersimpan.';
				return;
			}
			toast(result.message, 'success');
			preview = null;
			if (input) input.value = '';
			files = undefined;
			selesai();
		} catch {
			message = 'Koneksi terputus. Periksa nilai yang tersimpan sebelum mencoba lagi.';
			preview = null;
		} finally {
			busy = false;
		}
	}
</script>

<div class="space-y-3 text-sm">
	<label class="block text-xs font-semibold"
		>Berkas nilai (.xlsx)
		<input
			type="file"
			class="file-input file-input-bordered mt-2 w-full rounded-xl text-xs"
			accept=".xlsx"
			disabled={busy}
			bind:this={input}
			bind:files
			onchange={() => {
				preview = null;
				message = '';
			}}
		/>
	</label>
	{#if preview}
		<p class="font-semibold">
			{preview.rows.length} murid dengan perubahan · {preview.skipped} baris dilewati
		</p>
		{#if preview.errors.length}
			<details
				class="rounded-xl bg-amber-50 p-3 text-xs text-amber-900 dark:bg-amber-950 dark:text-amber-200"
				open
			>
				<summary class="cursor-pointer font-semibold"
					>Periksa {preview.errors.length} baris bermasalah</summary
				>
				<div class="max-h-28 overflow-y-auto">
					{#each preview.errors as issue, i (i)}<p class="mt-1">{issue}</p>{/each}
				</div>
			</details>
		{/if}
		{#if preview.rows.length}
			<p class="text-xs">
				Nilai akhir lama → baru. Buka nama murid untuk melihat rincian. Belum ada yang disimpan.
			</p>
			<PerbandinganNilai rows={preview.rows} />
		{:else}<p>Tidak ada perubahan untuk disimpan.</p>{/if}
	{:else}
		<p class="text-xs text-slate-500 dark:text-zinc-400">
			Isi nilai 0–100. Sel kosong mempertahankan nilai lama. Periksa hasilnya sebelum menyimpan.
		</p>
	{/if}
	{#if message}<p
			role="alert"
			class="rounded-lg bg-red-50 p-3 text-xs text-red-800 dark:bg-red-950 dark:text-red-200"
		>
			{message}
		</p>{/if}
	<div class="flex flex-wrap justify-end gap-2">
		{#if preview}<button
				class="btn btn-sm btn-ghost"
				type="button"
				disabled={busy}
				onclick={() => (preview = null)}>Kembali</button
			>{/if}
		<button
			class="btn btn-sm btn-primary min-h-10"
			type="button"
			onclick={submit}
			disabled={busy || !files?.length || !kelasId || !mapelId || preview?.rows.length === 0}
		>
			{busy
				? preview
					? 'Menyimpan…'
					: 'Memeriksa…'
				: preview
					? 'Simpan perubahan (' + preview.rows.length + ')'
					: 'Pratinjau nilai'}
		</button>
	</div>
</div>
