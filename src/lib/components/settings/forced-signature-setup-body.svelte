<script lang="ts">
	import Icon from '$lib/components/icon.svelte';
	import SignaturePad from '$lib/components/settings/signature-pad.svelte';
	import { toast } from '$lib/components/toast.svelte';

	let {
		pegawaiId,
		namaPegawai = 'Wali Kelas',
		kelasNames = [],
		onSignatureSaved
	}: {
		pegawaiId: number;
		namaPegawai?: string;
		kelasNames?: string[];
		onSignatureSaved?: () => void | Promise<void>;
	} = $props();

	let loggingOut = $state(false);

	async function handleLogout() {
		if (loggingOut) return;
		loggingOut = true;
		try {
			const res = await fetch('/logout', { method: 'POST' });
			if (res.redirected) {
				window.location.href = res.url;
				return;
			}
			window.location.href = '/login';
		} catch {
			toast({ message: 'Gagal keluar akun. Coba muat ulang halaman.', type: 'error' });
		} finally {
			loggingOut = false;
		}
	}
</script>

<div class="space-y-4">
	<header class="border-b border-slate-100 pb-3 dark:border-zinc-800">
		<div class="flex items-start gap-2.5">
			<div
				class="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-amber-100 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300"
			>
				<Icon name="pen" class="h-4 w-4" />
			</div>
			<div class="min-w-0">
				<h2 class="text-base font-bold text-slate-900 dark:text-zinc-100">
					Lengkapi Tanda Tangan Wali Kelas
				</h2>
				<p class="mt-0.5 text-xs text-slate-500 dark:text-zinc-400">
					Tanda tangan ini dipakai saat mencetak rapor, biodata, dan piagam. Buat langsung di kanvas
					atau unggah gambar PNG/JPG terlebih dahulu.
				</p>
			</div>
		</div>

		<div
			class="mt-3 flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs dark:border-zinc-800 dark:bg-zinc-900/60"
		>
			<span class="font-semibold text-slate-800 dark:text-zinc-100">{namaPegawai}</span>
			{#if kelasNames.length > 0}
				<span class="text-slate-400 dark:text-zinc-500">|</span>
				<span class="text-slate-600 dark:text-zinc-300">
					Wali Kelas {kelasNames.join(', ')}
				</span>
			{/if}
		</div>
	</header>

	<SignaturePad
		{pegawaiId}
		canEdit={true}
		simpanDi={async () => {
			await onSignatureSaved?.();
		}}
	/>

	<footer
		class="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3 text-[11px] text-slate-500 dark:border-zinc-800 dark:text-zinc-400"
	>
		<span>Tanda tangan dapat diperbarui kapan saja di menu Tanda Tangan.</span>
		<button
			type="button"
			class="inline-flex items-center gap-1 rounded-lg px-2 py-1 font-medium text-slate-600 hover:bg-slate-100 hover:text-slate-900 disabled:opacity-50 dark:text-zinc-300 dark:hover:bg-zinc-800"
			disabled={loggingOut}
			onclick={handleLogout}
		>
			<Icon name="power" class="h-3.5 w-3.5" />
			{loggingOut ? 'Keluar...' : 'Keluar'}
		</button>
	</footer>
</div>
