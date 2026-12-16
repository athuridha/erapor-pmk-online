<script lang="ts">
	import Icon from '$lib/components/icon.svelte';
	import { periksaRapor } from './PeriksaRapor.svelte';
	import { onDestroy } from 'svelte';
	import { toast } from '$lib/components/toast.svelte';
	import { formatNamaPeserta } from '$lib/nama-peserta';

	type Student = { id: number; nama: string; nis?: string | null };
	let {
		students,
		canPublishReports,
		options,
		disabled
	}: {
		students: Student[];
		canPublishReports: boolean;
		options: [string, string][];
		disabled: boolean;
	} = $props();

	const params = $derived(Object.fromEntries(options));
	const period = $derived(params.rapor_periode === 'ras' ? 'akhir semester' : 'tengah semester');
	let selection = $state('');
	let running = $state(false);
	let total = $state(0);
	let completed = $state(0);
	let failed = $state<Student[]>([]);
	let message = $state('');
	let stopped = $state(false);
	onDestroy(() => {
		stopped = true;
	});

	function reset() {
		total = 0;
		completed = 0;
		failed = [];
		message = '';
	}

	let archivedOnly = $state(false);
	function publish(retry = false, only = false) {
		if (running || disabled) return;
		const selected = retry
			? [...failed]
			: selection === 'all' && params.kelas_id
				? [...students]
				: students.filter((student) => String(student.id) === selection);
		if (!selected.length) return;
		const target =
			selected.length === 1 ? formatNamaPeserta(selected[0].nama) : selected.length + ' siswa';
		const settings = { ...params };
		periksaRapor({
			ids: selected.map((s) => s.id),
			periode: settings.rapor_periode,
			kelasId: settings.kelas_id,
			label: only ? 'Simpan PDF final' : 'Terbitkan ke portal',
			info: only
				? 'Simpan rapor ' +
					period +
					' untuk ' +
					target +
					' ke arsip privat sekolah. Portal tetap seperti semula.'
				: 'Terbitkan rapor ' +
					period +
					' untuk ' +
					target +
					' ke portal orang tua. PDF lama tetap tersimpan di arsip sekolah.',
			lanjut: () => void finalize(selected, settings, only)
		});
	}
	async function finalize(selected: Student[], settings: Record<string, string>, only: boolean) {
		archivedOnly = only;
		reset();
		total = selected.length;
		running = true;
		stopped = false;
		try {
			for (const student of selected) {
				if (stopped) break;
				try {
					const response = await fetch(only ? '/cetak/rapor/arsip' : '/cetak/rapor/terbitkan', {
						method: 'POST',
						headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
						body: JSON.stringify({ ...settings, murid_id: student.id }),
						redirect: 'error'
					});
					const result = await response.json().catch(() => null);
					if (!response.ok || !result?.publishedAt) {
						failed.push(student);
						message = result?.message || 'Rapor gagal diterbitkan. Silakan coba lagi.';
						if ([401, 403, 503].includes(response.status)) stopped = true;
					}
				} catch {
					failed.push(student);
					message = 'Periksa koneksi dan sesi masuk, lalu coba lagi.';
					stopped = true;
				}
				completed++;
			}
			if (!stopped && !failed.length)
				toast(
					only
						? 'PDF final tersimpan di arsip sekolah.'
						: 'Rapor tersimpan di arsip dan terbit di portal.',
					'success'
				);
			if (completed < total) failed.push(...selected.slice(completed));
		} finally {
			running = false;
		}
	}
</script>

<details class="group min-w-0 px-4 text-sm open:pb-4 sm:px-5">
	<summary
		class="flex min-h-14 cursor-pointer list-none items-center gap-2.5 font-semibold text-slate-800 transition hover:text-blue-700 dark:text-zinc-100 dark:hover:text-blue-300"
		><Icon name="check-square" class="size-[18px] text-slate-500 dark:text-zinc-400" />Finalisasi
		rapor<span
			class="ml-auto text-slate-500 transition-transform group-open:rotate-180 dark:text-zinc-400"
			><Icon name="down" class="size-4" /></span
		></summary
	>
	<p class="mt-2 text-slate-600 dark:text-zinc-300">
		Rapor {period} mengikuti pengaturan cetak. Setiap versi disimpan terpisah.{#if canPublishReports}
			Pilih Arsipkan PDF untuk menyimpan tanpa membagikan ke portal.{/if}
	</p>
	<div class="mt-3 flex flex-col gap-2">
		<select
			aria-label="Pilih siswa untuk penerbitan rapor"
			class="select h-11 w-full min-w-0"
			bind:value={selection}
			disabled={running}
			onchange={reset}
		>
			<option value="" disabled>Pilih siswa</option>
			{#if params.kelas_id}
				<option value="all">Semua siswa di kelas ini ({students.length})</option>
			{/if}
			{#each students as student (student.id)}
				<option value={String(student.id)}
					>{formatNamaPeserta(student.nama)}{student.nis ? ' · ' + student.nis : ''}</option
				>
			{/each}
		</select>
		{#if running}
			<button
				type="button"
				class="btn btn-outline"
				disabled={stopped}
				onclick={() => (stopped = true)}
			>
				{stopped ? 'Menghentikan…' : 'Hentikan setelah siswa ini'}
			</button>
		{:else}
			<button
				type="button"
				class="btn btn-outline"
				disabled={!selection || disabled}
				onclick={() => publish(false, true)}>Arsipkan PDF</button
			>{#if canPublishReports}<button
					type="button"
					class="btn btn-primary"
					disabled={!selection || disabled}
					onclick={() => publish()}
				>
					Terbitkan ke portal</button
				>{/if}
		{/if}
	</div>
	{#if !params.kelas_id}
		<p class="mt-2 text-xs">
			Pilih kelas di pengaturan cetak untuk menerbitkan satu kelas sekaligus.
		</p>
	{/if}
	{#if total}
		<div class="mt-3" role="status">
			{#if running}
				<progress class="progress progress-primary w-full" value={completed} max={total}></progress>
				Memproses {Math.min(completed + 1, total)} dari {total} siswa. Biarkan halaman ini terbuka.
			{:else}
				{total - failed.length} dari {total} rapor {archivedOnly
					? 'sudah diarsipkan'
					: 'sudah diterbitkan'}.
				{#if failed.length}
					<p class="mt-1 text-red-700 dark:text-red-300">{message}</p>
					<p class="my-2">
						Belum selesai untuk {failed
							.map((student) => formatNamaPeserta(student.nama))
							.join(', ')}.
					</p>
					<button
						class="btn btn-outline btn-sm"
						type="button"
						{disabled}
						onclick={() => publish(true, archivedOnly)}
					>
						Coba lagi ({failed.length})
					</button>
				{/if}
			{/if}
		</div>
	{/if}
</details>
