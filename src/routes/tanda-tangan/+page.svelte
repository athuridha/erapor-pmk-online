<script lang="ts">
	import { formatNiy } from '$lib/niy';
	import { invalidateAll } from '$app/navigation';
	import Icon from '$lib/components/icon.svelte';
	import SignaturePad from '$lib/components/settings/signature-pad.svelte';
	import type { PageData } from './$types';

	let { data } = $props<{ data: PageData }>();

	interface Penandatangan {
		pegawaiId: number;
		nama: string;
		nip: string;
		peran: 'Kepala Sekolah' | 'Wali Kelas' | 'Guru Program Unggulan' | 'Guru';
		kelas: string[];
		programUnggulan?: string[];
		hasSignature: boolean;
		signatureUrl: string | null;
		bisaUbah: boolean;
	}

	const penandatangan = $derived((data.penandatangan ?? []) as Penandatangan[]);
	let cari = $state('');
	const penandatanganTampil = $derived.by(() => {
		const q = cari.trim().toLowerCase();
		if (!q) return penandatangan;
		return penandatangan.filter(
			(o) =>
				o.nama.toLowerCase().includes(q) ||
				formatNiy(o.nip).toLowerCase().includes(q) ||
				o.peran.toLowerCase().includes(q) ||
				o.kelas.some((k) => k.toLowerCase().includes(q)) ||
				(o.programUnggulan ?? []).some((p) => p.toLowerCase().includes(q))
		);
	});
</script>

<div class="space-y-4">
	<header class="flex flex-wrap items-end justify-between gap-3">
		<div class="space-y-1">
			<h1 class="text-xl font-bold tracking-tight text-slate-900 dark:text-zinc-100">
				Tanda Tangan
			</h1>
			<p class="text-xs text-slate-600 dark:text-zinc-400">
				Unggah atau gambar tanda tangan digital kepala sekolah, wali kelas, dan guru pengampu
				program unggulan. Tanda tangan dipakai otomatis di dokumen cetak (rapor, rapor program
				unggulan, piagam, daftar hadir, dan jurnal).
			</p>
		</div>
		{#if penandatangan.length > 4}
			<div class="relative w-full sm:w-64">
				<span
					aria-hidden="true"
					class="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-slate-400"
				>
					<Icon name="search" class="h-4 w-4" />
				</span>
				<input
					type="search"
					class="h-9 w-full rounded-xl border border-slate-300 bg-white pr-3 pl-9 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
					placeholder="Cari nama, NIY, kelas, program..."
					bind:value={cari}
				/>
			</div>
		{/if}
	</header>

	{#if penandatangan.length === 0}
		<div
			class="flex items-center gap-2.5 rounded-xl border border-blue-200/80 bg-blue-50/70 px-4 py-3 text-xs text-blue-900 dark:border-blue-900/60 dark:bg-blue-950/40 dark:text-blue-200"
		>
			<Icon name="info" class="h-4 w-4 shrink-0" />
			<span>
				Belum ada penandatangan yang terdaftar. Atur kepala sekolah, wali kelas, atau guru pengampu
				program unggulan terlebih dahulu.
			</span>
		</div>
	{:else if penandatanganTampil.length === 0}
		<div
			class="rounded-2xl border border-dashed border-slate-300 bg-white px-4 py-8 text-center text-xs text-slate-500 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-400"
		>
			Tidak ada penandatangan yang cocok dengan pencarian "{cari}".
		</div>
	{:else}
		<div class="grid grid-cols-1 gap-4 lg:grid-cols-2">
			{#each penandatanganTampil as orang (orang.pegawaiId)}
				{@const niy = formatNiy(orang.nip)}
				<section
					class="rounded-2xl border border-slate-200/75 bg-white p-4 shadow-[0_2px_10px_-4px_rgba(15,23,42,0.06)] sm:p-5 dark:border-zinc-800 dark:bg-zinc-900"
				>
					<div class="flex flex-col gap-3">
						<header
							class="flex flex-wrap items-start justify-between gap-2 border-b border-slate-100 pb-3 dark:border-zinc-800"
						>
							<div>
								<h2 class="text-base font-bold text-slate-900 dark:text-zinc-100">{orang.nama}</h2>
								<p class="mt-0.5 text-xs text-slate-500 dark:text-zinc-400">
									{orang.peran}
									{#if niy}
										&middot; {niy}{/if}
								</p>
								{#if orang.kelas.length > 0}
									<p class="mt-1 text-xs font-medium text-slate-700 dark:text-zinc-300">
										Wali Kelas: {orang.kelas.join(', ')}
									</p>
								{/if}
								{#if orang.programUnggulan && orang.programUnggulan.length > 0}
									<p class="mt-1 text-xs font-medium text-blue-700 dark:text-blue-300">
										Program Unggulan: {orang.programUnggulan.join(', ')}
									</p>
								{/if}
							</div>
							<span
								class="inline-flex items-center rounded-md px-2 py-0.5 text-[11px] font-semibold {orang.hasSignature
									? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-300'
									: 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'}"
							>
								{orang.hasSignature ? 'Sudah ada' : 'Belum ada'}
							</span>
						</header>

						<SignaturePad
							pegawaiId={orang.pegawaiId}
							existingSrc={orang.signatureUrl}
							canEdit={orang.bisaUbah}
							simpanDi={async () => {
								await invalidateAll();
							}}
						/>
					</div>
				</section>
			{/each}
		</div>
	{/if}
</div>
