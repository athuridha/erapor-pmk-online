<script lang="ts">
	import { goto, invalidate } from '$app/navigation';
	import { page } from '$app/state';
	import FormEnhance from '$lib/components/form-enhance.svelte';
	import Icon from '$lib/components/icon.svelte';
	import DaftarKelas from '$lib/components/kelas/daftar-kelas.svelte';
	import type { RingkasanKelasRow } from '$lib/server/statistik-kelas';
	import { isAdminUser } from '../../../pengguna/permissions';
	import type { PageData } from './$types';

	let { data } = $props<{ data: PageData }>();
	let kelasHapus = $state<RingkasanKelasRow | null>(null);
	const bisaKelola = $derived(isAdminUser(page.data.user));
	const hapusTerhalang = $derived(
		kelasHapus != null && (kelasHapus.jumlahMurid > 0 || kelasHapus.jumlahMapel > 0)
	);

	function gantiFilterUrl(key: 'filterFase' | 'filterJurusan' | 'semester', value: string) {
		const params = new URLSearchParams(page.url.search);
		if (value && value !== 'semua') params.set(key, value);
		else params.delete(key);
		const query = params.toString();
		goto(`/master-data/kelas${query ? `?${query}` : ''}`, { invalidateAll: true });
	}

	function resetFilterUrl() {
		const params = new URLSearchParams(page.url.search);
		params.delete('filterFase');
		params.delete('filterJurusan');
		const query = params.toString();
		goto(`/master-data/kelas${query ? `?${query}` : ''}`, { keepFocus: true });
	}
</script>

<DaftarKelas
	daftarKelas={data.daftarKelas ?? []}
	ringkasan={data.ringkasan ?? null}
	semesterOptions={data.semesterOptions ?? []}
	semesterTerpilih={data.semesterTerpilih ?? null}
	jurusanOptions={data.jurusanOptions ?? []}
	filterJurusan={page.url.searchParams.get('filterJurusan') ?? ''}
	filterFase={page.url.searchParams.get('filterFase') ?? ''}
	{bisaKelola}
	onfilter={gantiFilterUrl}
	onresetfilter={resetFilterUrl}
	onhapus={(kelas) => (kelasHapus = kelas)}
/>
{#if kelasHapus}
	<dialog class="modal-open modal" open>
		<div
			class="modal-box max-w-md rounded-2xl border border-slate-200 bg-white p-5 shadow-xl dark:border-zinc-800 dark:bg-zinc-900"
		>
			<div class="flex items-start justify-between gap-3">
				<div>
					<h2 class="text-base font-bold text-slate-900 dark:text-zinc-100">
						Hapus Kelas {kelasHapus.nama}?
					</h2>
					<p class="mt-1 text-xs text-slate-600 dark:text-zinc-400">
						Tindakan ini akan menghapus data rombel dari semester terpilih.
					</p>
				</div>
				<button
					type="button"
					class="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
					onclick={() => (kelasHapus = null)}
					aria-label="Tutup dialog"
				>
					<Icon name="close" class="h-4 w-4" />
				</button>
			</div>

			{#if hapusTerhalang}
				<div
					class="mt-4 flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200"
				>
					<span aria-hidden="true" class="mt-0.5 shrink-0 text-amber-600 dark:text-amber-400">
						<Icon name="warning" class="h-4 w-4" />
					</span>
					<div class="space-y-1">
						<p class="font-semibold">Kelas belum dapat dihapus</p>
						<p>
							Kelas ini masih memiliki
							{#if kelasHapus.jumlahMurid > 0 && kelasHapus.jumlahMapel > 0}
								<strong>{kelasHapus.jumlahMurid} siswa</strong> dan
								<strong>{kelasHapus.jumlahMapel} mata pelajaran</strong>.
							{:else if kelasHapus.jumlahMurid > 0}
								<strong>{kelasHapus.jumlahMurid} siswa</strong>.
							{:else}
								<strong>{kelasHapus.jumlahMapel} mata pelajaran</strong>.
							{/if}
							Pindahkan siswa atau hapus mata pelajarannya terlebih dahulu.
						</p>
					</div>
				</div>
			{/if}

			<FormEnhance
				action="?/hapus"
				onsuccess={async () => {
					kelasHapus = null;
					await invalidate('app:kelas');
				}}
			>
				{#snippet children({ submitting })}
					<input type="hidden" name="id" value={kelasHapus?.id ?? ''} />
					<div class="mt-5 flex items-center justify-end gap-2">
						<button
							type="button"
							class="inline-flex h-9 items-center justify-center rounded-xl border border-slate-300 bg-white px-3.5 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800"
							onclick={() => (kelasHapus = null)}
							disabled={submitting}
						>
							Batal
						</button>
						<button
							type="submit"
							class="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl bg-rose-600 px-4 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-rose-700 disabled:cursor-not-allowed disabled:opacity-50"
							disabled={submitting || hapusTerhalang}
							aria-disabled={submitting || hapusTerhalang}
							title={hapusTerhalang
								? 'Kosongkan siswa dan mata pelajaran di kelas ini terlebih dahulu'
								: 'Hapus kelas'}
						>
							{#if submitting}
								<span class="loading loading-spinner loading-xs"></span>
							{:else}
								<Icon name="del" class="h-3.5 w-3.5" />
							{/if}
							Hapus Kelas
						</button>
					</div>
				{/snippet}
			</FormEnhance>
		</div>
		<form method="dialog" class="modal-backdrop">
			<button type="button" onclick={() => (kelasHapus = null)}>Tutup</button>
		</form>
	</dialog>
{/if}
