<script lang="ts">
	import { deserialize } from '$app/forms';
	import { invalidate } from '$app/navigation';
	import Icon from '$lib/components/icon.svelte';
	import { toast } from '$lib/components/toast.svelte';

	type SheetMeta = {
		key: string;
		sheet: string;
		judul: string;
		ringkas: string;
		kunci: string;
		kolom: Array<{ label: string; wajib: boolean; petunjuk: string }>;
	};
	type Aksi = 'baru' | 'ubah' | 'tetap' | 'gagal';
	type BarisPratinjau = {
		sheet: string;
		no: number;
		kunci: string;
		aksi: Aksi;
		ringkas: string;
		alasan?: string;
	};
	type RingkasanSheet = {
		key: string;
		nama: string;
		baru: number;
		ubah: number;
		tetap: number;
		gagal: number;
	};
	type PratinjauPokok = {
		baris: BarisPratinjau[];
		ringkasan: RingkasanSheet[];
		akanDitulis: number;
	};
	type HasilPokok = { dibuat: number; diubah: number; gagal: number; pesan: string[] };

	interface Props {
		sheets: SheetMeta[];
	}

	let { sheets }: Props = $props();

	let fileInput = $state<HTMLInputElement | null>(null);
	let selectedFile = $state<File | null>(null);
	let loading = $state<'idle' | 'preview' | 'apply'>('idle');
	let errorMessage = $state('');
	let pratinjau = $state<PratinjauPokok | null>(null);
	let hasil = $state<HasilPokok | null>(null);
	let saring = $state<'ditulis' | 'gagal' | 'semua'>('ditulis');

	const isBusy = $derived(loading !== 'idle');
	const semuaBaris = $derived(pratinjau?.baris ?? []);
	const tampil = $derived(
		semuaBaris
			.filter((b) => {
				if (saring === 'semua') return true;
				if (saring === 'gagal') return b.aksi === 'gagal';
				return b.aksi === 'baru' || b.aksi === 'ubah';
			})
			.slice(0, 200)
	);

	function lencana(aksi: Aksi) {
		if (aksi === 'baru') {
			return 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/50 dark:text-emerald-300';
		}
		if (aksi === 'ubah') {
			return 'border-blue-200 bg-blue-50 text-blue-800 dark:border-blue-900/60 dark:bg-blue-950/50 dark:text-blue-300';
		}
		if (aksi === 'gagal') {
			return 'border-red-200 bg-red-50 text-red-700 dark:border-red-900/60 dark:bg-red-950/50 dark:text-red-300';
		}
		return 'border-slate-200 bg-slate-100 text-slate-700 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-300';
	}

	function handleFile(event: Event) {
		const input = event.currentTarget as HTMLInputElement;
		const f = input.files?.[0] ?? null;
		errorMessage = '';
		pratinjau = null;
		hasil = null;
		if (!f) {
			selectedFile = null;
			return;
		}
		if (!f.name.toLowerCase().endsWith('.xlsx')) {
			selectedFile = null;
			input.value = '';
			errorMessage = 'Berkas data pokok harus berformat Excel (.xlsx).';
			return;
		}
		if (f.size > 2 * 1024 * 1024) {
			selectedFile = null;
			input.value = '';
			errorMessage = 'Ukuran berkas maksimal 2 MB.';
			return;
		}
		selectedFile = f;
	}

	async function jalankan(mode: 'preview' | 'apply') {
		if (!selectedFile || isBusy) return;
		loading = mode;
		errorMessage = '';
		if (mode === 'preview') hasil = null;

		try {
			const fd = new FormData();
			fd.append('file', selectedFile);
			const res = await fetch(mode === 'preview' ? '?/pratinjauPokok' : '?/simpanPokok', {
				method: 'POST',
				headers: { Accept: 'application/json' },
				body: fd
			});
			const parsed = deserialize(await res.text());
			if (parsed.type === 'failure') {
				errorMessage = String((parsed.data as { fail?: string })?.fail ?? 'Proses impor gagal.');
				return;
			}
			if (parsed.type !== 'success') {
				errorMessage = 'Terjadi galat saat memproses berkas.';
				return;
			}
			const data = parsed.data as {
				message?: string;
				pratinjau?: PratinjauPokok;
				hasil?: HasilPokok;
			};
			if (mode === 'preview' && data.pratinjau) {
				pratinjau = data.pratinjau;
				saring = data.pratinjau.akanDitulis > 0 ? 'ditulis' : 'semua';
			} else if (mode === 'apply' && data.hasil) {
				hasil = data.hasil;
				pratinjau = null;
				selectedFile = null;
				if (fileInput) fileInput.value = '';
				await invalidate('app:impor');
				toast({
					message: data.message || 'Impor data pokok selesai.',
					type:
						data.hasil.gagal > 0 && data.hasil.dibuat + data.hasil.diubah === 0
							? 'error'
							: 'success',
					persist: true
				});
			}
		} catch {
			errorMessage = 'Koneksi ke server terputus. Coba ulangi.';
		} finally {
			loading = 'idle';
		}
	}
</script>

<div class="space-y-4">
	<div
		class="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-blue-200/80 bg-blue-50/75 px-3.5 py-3 text-xs dark:border-blue-900/60 dark:bg-blue-950/35"
	>
		<div class="space-y-0.5 text-slate-700 dark:text-zinc-200">
			<p class="font-semibold text-slate-900 dark:text-zinc-100">
				Workbook Multi-Sheet (Guru, Kelas, Murid, Mapel)
			</p>
			<p class="text-[11px] leading-relaxed text-slate-600 dark:text-zinc-400">
				Isi satu sheet saja atau keempatnya sekaligus dalam satu berkas `.xlsx`. Data yang cocok
				diperbarui, yang belum ada ditambahkan.
			</p>
		</div>
		<a
			href="/import-data/template"
			download="Template Impor Data Pokok.xlsx"
			class="inline-flex min-h-[44px] shrink-0 cursor-pointer items-center gap-1.5 rounded-xl border border-blue-300 bg-white px-3 text-xs font-semibold text-blue-700 shadow-2xs transition-colors hover:bg-blue-50 focus-visible:ring-2 focus-visible:ring-blue-500/40 focus-visible:outline-none sm:h-9 sm:min-h-0 dark:border-blue-800 dark:bg-zinc-900 dark:text-blue-300 dark:hover:bg-zinc-800"
		>
			<span aria-hidden="true"><Icon name="download" class="h-3.5 w-3.5" /></span>
			Unduh Template Pokok
		</a>
	</div>

	<div class="grid grid-cols-1 gap-2 sm:grid-cols-2">
		{#each sheets as s (s.key)}
			<div
				class="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3 text-xs dark:border-zinc-800 dark:bg-zinc-800/40"
			>
				<p class="font-semibold text-slate-900 dark:text-zinc-100">Sheet {s.sheet}</p>
				<p class="mt-0.5 text-[11px] text-slate-600 dark:text-zinc-400">
					{s.ringkas} Kunci: <strong>{s.kunci}</strong>.
				</p>
			</div>
		{/each}
	</div>

	{#if errorMessage}
		<div
			role="alert"
			class="flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800 dark:border-red-900/60 dark:bg-red-950/50 dark:text-red-200"
		>
			<span aria-hidden="true"
				><Icon
					name="warning"
					class="mt-0.5 h-4 w-4 shrink-0 text-red-600 dark:text-red-400"
				/></span
			>
			<span>{errorMessage}</span>
		</div>
	{/if}

	{#if hasil}
		<div
			role="status"
			class="space-y-1.5 rounded-xl border px-4 py-3 text-xs {hasil.gagal
				? 'border-amber-200 bg-amber-50/80 text-amber-950 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-100'
				: 'border-emerald-200 bg-emerald-50/80 text-emerald-950 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-100'}"
		>
			<p class="font-semibold">
				{hasil.dibuat} data baru, {hasil.diubah} diperbarui{hasil.gagal
					? `, ${hasil.gagal} gagal`
					: ''}.
			</p>
			{#each hasil.pesan.slice(0, 8) as pesan, i (i)}
				<p class="text-[11px]">{pesan}</p>
			{/each}
		</div>
	{/if}

	<form
		class="space-y-3"
		onsubmit={(e) => {
			e.preventDefault();
			void jalankan('preview');
		}}
	>
		<div>
			<label
				for="pusat-impor-pokok-file"
				class="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-zinc-300"
			>
				Berkas Excel Data Pokok (.xlsx)
			</label>
			<input
				id="pusat-impor-pokok-file"
				bind:this={fileInput}
				type="file"
				accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
				onchange={handleFile}
				disabled={isBusy}
				class="file-input file-input-bordered min-h-[44px] w-full cursor-pointer rounded-xl border-[#7e8b9b] bg-white text-xs text-slate-900 focus:border-blue-600 focus-visible:ring-2 focus-visible:ring-blue-500/40 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-60 sm:min-h-0 dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100"
			/>
		</div>
		<div class="flex justify-end">
			<button
				type="submit"
				disabled={isBusy || !selectedFile}
				aria-disabled={isBusy || !selectedFile}
				class="inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-xl bg-blue-600 px-4 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-blue-700 focus-visible:ring-2 focus-visible:ring-blue-500/40 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50 sm:h-9 sm:min-h-0"
			>
				{#if loading === 'preview'}
					<span class="loading loading-spinner loading-xs" aria-hidden="true"></span>
					Memeriksa...
				{:else}
					<span aria-hidden="true"><Icon name="eye" class="h-3.5 w-3.5" /></span>
					Pratinjau Data Pokok
				{/if}
			</button>
		</div>
	</form>

	{#if pratinjau}
		<div class="space-y-3 border-t border-slate-200/80 pt-4 dark:border-zinc-800">
			<div class="flex flex-wrap items-center justify-between gap-2">
				<div class="flex flex-wrap gap-1.5 text-xs tabular-nums">
					{#each pratinjau.ringkasan as r (r.key)}
						<span
							class="inline-flex items-center rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 font-medium text-slate-700 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200"
						>
							{r.nama}: {r.baru} baru, {r.ubah} ubah, {r.tetap} tetap{r.gagal
								? `, ${r.gagal} gagal`
								: ''}
						</span>
					{/each}
				</div>
				<div
					role="group"
					aria-label="Saring pratinjau data pokok"
					class="inline-flex rounded-xl border border-slate-200 bg-slate-50 p-0.5 text-xs dark:border-zinc-700 dark:bg-zinc-800"
				>
					<button
						type="button"
						class="cursor-pointer rounded-lg px-2.5 py-1 font-semibold {saring === 'ditulis'
							? 'bg-blue-600 text-white'
							: 'text-slate-700 dark:text-zinc-300'}"
						onclick={() => (saring = 'ditulis')}
					>
						Ditulis ({pratinjau.akanDitulis})
					</button>
					<button
						type="button"
						class="cursor-pointer rounded-lg px-2.5 py-1 font-semibold {saring === 'gagal'
							? 'bg-blue-600 text-white'
							: 'text-slate-700 dark:text-zinc-300'}"
						onclick={() => (saring = 'gagal')}
					>
						Gagal ({semuaBaris.filter((b) => b.aksi === 'gagal').length})
					</button>
					<button
						type="button"
						class="cursor-pointer rounded-lg px-2.5 py-1 font-semibold {saring === 'semua'
							? 'bg-blue-600 text-white'
							: 'text-slate-700 dark:text-zinc-300'}"
						onclick={() => (saring = 'semua')}
					>
						Semua ({semuaBaris.length})
					</button>
				</div>
			</div>

			{#if tampil.length > 0}
				<div
					class="max-h-72 overflow-auto rounded-xl border border-slate-200/80 bg-white dark:border-zinc-800 dark:bg-zinc-900"
				>
					<table class="w-full border-collapse text-xs">
						<thead class="sticky top-0 z-10">
							<tr
								class="border-b border-slate-200 bg-slate-50 text-left font-semibold text-slate-700 dark:border-zinc-800 dark:bg-zinc-800 dark:text-zinc-300"
							>
								<th class="px-3 py-2">Sheet</th>
								<th class="w-12 px-3 py-2">Baris</th>
								<th class="w-24 px-3 py-2">Status</th>
								<th class="px-3 py-2">Data</th>
								<th class="px-3 py-2">Keterangan</th>
							</tr>
						</thead>
						<tbody class="divide-y divide-slate-100 dark:divide-zinc-800/80">
							{#each tampil as row (`${row.sheet}-${row.no}-${row.kunci}`)}
								<tr>
									<td class="px-3 py-2 capitalize text-slate-600 dark:text-zinc-400">{row.sheet}</td
									>
									<td class="px-3 py-2 font-mono text-slate-600 dark:text-zinc-400"
										>{row.no || '-'}</td
									>
									<td class="px-3 py-2">
										<span
											class="inline-flex rounded-md border px-2 py-0.5 text-[11px] font-semibold {lencana(
												row.aksi
											)}"
										>
											{row.aksi}
										</span>
									</td>
									<td class="px-3 py-2 font-medium text-slate-900 dark:text-zinc-100"
										>{row.kunci}</td
									>
									<td class="px-3 py-2 text-slate-600 dark:text-zinc-300">
										{row.alasan ?? row.ringkas}
									</td>
								</tr>
							{/each}
						</tbody>
					</table>
				</div>
			{:else}
				<p class="py-2 text-xs text-slate-600 dark:text-zinc-400">
					Tidak ada baris pada filter ini.
				</p>
			{/if}

			<div class="flex flex-wrap items-center justify-between gap-2">
				<span class="text-xs text-slate-600 dark:text-zinc-400">
					Menulis {pratinjau.akanDitulis} baris ke semester aktif.
				</span>
				<button
					type="button"
					onclick={() => void jalankan('apply')}
					disabled={isBusy || pratinjau.akanDitulis === 0}
					aria-disabled={isBusy || pratinjau.akanDitulis === 0}
					class="inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-xl bg-blue-600 px-4 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-blue-700 focus-visible:ring-2 focus-visible:ring-blue-500/40 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50 sm:h-9 sm:min-h-0"
				>
					{#if loading === 'apply'}
						<span class="loading loading-spinner loading-xs" aria-hidden="true"></span>
						Menyimpan...
					{:else}
						<span aria-hidden="true"><Icon name="save" class="h-3.5 w-3.5" /></span>
						Simpan Data Pokok
					{/if}
				</button>
			</div>
		</div>
	{/if}
</div>
