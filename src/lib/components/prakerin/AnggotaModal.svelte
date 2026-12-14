<script lang="ts">
	import { formatNamaPeserta } from '$lib/nama-peserta';
	import FormEnhance from '$lib/components/form-enhance.svelte';
	import Icon from '$lib/components/icon.svelte';
	import { extractActionError } from './helpers';
	import type { Kelompok, MuridLite } from './types';

	let {
		kelompok = null,
		muridList = [],
		allKelompok = [],
		onClose,
		onSaved
	}: {
		kelompok: Kelompok | null;
		muridList: MuridLite[];
		allKelompok: Kelompok[];
		onClose: () => void;
		onSaved: () => void;
	} = $props();

	let memberToggle = $state<Record<number, boolean>>({});
	let search = $state('');
	let submitting = $state(false);
	let errorMessage = $state<string | null>(null);

	$effect(() => {
		if (kelompok) {
			memberToggle = {};
			search = '';
			errorMessage = null;
		}
	});

	const modalKelompokId = $derived(kelompok?.id ?? 0);

	const anggotaInitial = $derived.by(() => {
		if (!kelompok) return new Set<number>();
		return new Set(kelompok.anggota.map((a) => a.muridId));
	});

	/** Peta murid yang sudah terdaftar di kelompok lain supaya admin tahu status penempatannya. */
	const kelompokLainByMurid = $derived.by(() => {
		const map = new Map<number, string>();
		if (!kelompok) return map;
		for (const item of allKelompok) {
			if (item.id === kelompok.id) continue;
			const label = item.nama?.trim() || `Kelompok ${item.id}`;
			for (const a of item.anggota) {
				if (!map.has(a.muridId)) map.set(a.muridId, label);
			}
		}
		return map;
	});

	const candidates = $derived.by(() => {
		if (!kelompok) return [] as MuridLite[];
		return muridList.filter((m) => m.kelasId === kelompok.kelasId);
	});

	const filtered = $derived.by(() => {
		const q = search.trim().toLowerCase();
		if (!q) return candidates;
		return candidates.filter(
			(murid) =>
				murid.nama.toLowerCase().includes(q) || (murid.nisn ?? '').toLowerCase().includes(q)
		);
	});

	function isChecked(muridId: number) {
		return memberToggle[muridId] ?? anggotaInitial.has(muridId);
	}

	function toggle(muridId: number) {
		const nextChecked = !isChecked(muridId);
		const next = { ...memberToggle };
		if (nextChecked === anggotaInitial.has(muridId)) {
			delete next[muridId];
		} else {
			next[muridId] = nextChecked;
		}
		memberToggle = next;
	}

	const terpilihCount = $derived(candidates.filter((m) => isChecked(m.id)).length);
	const tambahCount = $derived(
		Object.entries(memberToggle).filter(([id, val]) => val && !anggotaInitial.has(Number(id)))
			.length
	);
	const hapusCount = $derived(
		Object.entries(memberToggle).filter(([id, val]) => !val && anggotaInitial.has(Number(id)))
			.length
	);
	const adaPerubahan = $derived(tambahCount > 0 || hapusCount > 0);
	const semuaTampilTercentang = $derived(
		filtered.length > 0 && filtered.every((m) => isChecked(m.id))
	);

	function togolSemuaTampil() {
		const target = !semuaTampilTercentang;
		const next = { ...memberToggle };
		for (const murid of filtered) {
			if (anggotaInitial.has(murid.id) === target) delete next[murid.id];
			else next[murid.id] = target;
		}
		memberToggle = next;
	}
</script>

<svelte:window
	onkeydown={(event) => {
		if (kelompok && event.key === 'Escape') onClose();
	}}
/>

{#if kelompok}
	<div
		class="modal modal-open bg-slate-950/45 backdrop-blur-[2px]"
		tabindex="-1"
		role="dialog"
		aria-modal="true"
		aria-labelledby="pkl-anggota-modal-title"
		onkeydown={(event) => {
			if (event.key === 'Escape') onClose();
		}}
	>
		<dialog
			class="modal-box relative z-10 max-h-[90dvh] w-full max-w-lg overflow-y-auto rounded-2xl border border-slate-200/80 bg-white p-5 text-slate-900 shadow-2xl dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-100"
			open
		>
			<div
				class="flex items-start justify-between gap-3 border-b border-slate-200 pb-3 dark:border-zinc-800"
			>
				<div class="min-w-0">
					<h2
						id="pkl-anggota-modal-title"
						class="text-base font-bold text-slate-900 dark:text-zinc-100"
					>
						Kelola Anggota Kelompok
					</h2>
					<p class="mt-0.5 truncate text-xs text-slate-600 dark:text-zinc-400">
						{kelompok.nama ?? `Kelompok ${kelompok.id}`} · {kelompok.kelas?.nama ?? '-'}
					</p>
				</div>
				<button
					type="button"
					class="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 dark:text-zinc-300 dark:hover:bg-zinc-800"
					onclick={onClose}
					aria-label="Tutup dialog"
				>
					<span aria-hidden="true"><Icon name="close" class="h-4 w-4" /></span>
				</button>
			</div>

			{#if errorMessage}
				<div
					role="alert"
					class="mt-3 flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2.5 text-xs text-rose-900 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-200"
				>
					<span aria-hidden="true" class="mt-0.5 shrink-0 text-rose-600 dark:text-rose-400">
						<Icon name="error" class="h-4 w-4" />
					</span>
					<span>{errorMessage}</span>
				</div>
			{/if}

			<FormEnhance
				id="form-atur-anggota"
				action="?/aturAnggota"
				submitStateChange={(v) => (submitting = v)}
				onsuccess={() => {
					errorMessage = null;
					onSaved();
				}}
				onfailure={({ data: payload }) => {
					errorMessage = extractActionError(payload, 'Anggota kelompok gagal diperbarui.');
				}}
			>
				<input name="kelompokId" value={modalKelompokId} hidden />
				{#if candidates.length === 0}
					<div
						class="mt-4 flex items-center gap-2.5 rounded-xl border border-amber-200/80 bg-amber-50/80 px-4 py-3 text-xs text-amber-950 dark:border-amber-900/50 dark:bg-amber-950/40 dark:text-amber-200"
					>
						<span aria-hidden="true" class="shrink-0 text-amber-600 dark:text-amber-400">
							<Icon name="warning" class="h-4 w-4" />
						</span>
						<span>Belum ada murid aktif di kelas {kelompok.kelas?.nama ?? 'ini'}.</span>
					</div>
				{:else}
					<div class="mt-4 flex flex-col gap-2 sm:flex-row sm:items-center">
						<div class="relative flex grow items-center">
							<label for="pkl-anggota-search" class="sr-only">Cari nama atau NISN murid</label>
							<span
								aria-hidden="true"
								class="pointer-events-none absolute left-3 flex items-center text-slate-500 dark:text-zinc-400"
							>
								<Icon name="search" class="h-3.5 w-3.5" />
							</span>
							<input
								id="pkl-anggota-search"
								type="search"
								class="h-11 w-full rounded-xl border border-[#7e8b9b] bg-white pr-3 pl-8 text-xs text-slate-900 placeholder:text-slate-500 focus-visible:border-blue-600 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 sm:h-9 dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100 dark:placeholder:text-zinc-400"
								placeholder="Cari nama atau NISN murid..."
								bind:value={search}
								autocomplete="off"
							/>
						</div>
						<button
							type="button"
							class="inline-flex min-h-11 shrink-0 items-center justify-center gap-1.5 rounded-xl border border-[#7e8b9b] bg-white px-3 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 sm:min-h-9 dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800"
							onclick={togolSemuaTampil}
						>
							<span aria-hidden="true"><Icon name="check-square" class="h-3.5 w-3.5" /></span>
							<span>{semuaTampilTercentang ? 'Lepas Semua' : 'Centang Semua'}</span>
						</button>
					</div>

					<div
						class="mt-2.5 flex flex-wrap items-center gap-2 text-xs text-slate-600 dark:text-zinc-300"
					>
						<span>
							Terpilih <strong class="text-slate-900 tabular-nums dark:text-zinc-100"
								>{terpilihCount}</strong
							>
							dari <span class="tabular-nums">{candidates.length}</span> murid
						</span>
						{#if tambahCount > 0}
							<span
								class="inline-flex items-center rounded-md bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-800 tabular-nums dark:bg-emerald-950/60 dark:text-emerald-300"
							>
								+{tambahCount} ditambah
							</span>
						{/if}
						{#if hapusCount > 0}
							<span
								class="inline-flex items-center rounded-md bg-rose-50 px-2 py-0.5 text-[11px] font-semibold text-rose-800 tabular-nums dark:bg-rose-950/60 dark:text-rose-300"
							>
								-{hapusCount} dihapus
							</span>
						{/if}
					</div>

					<div
						class="mt-2.5 max-h-72 space-y-1 overflow-y-auto rounded-xl border border-slate-200/90 bg-slate-50/70 p-1.5 dark:border-zinc-800 dark:bg-zinc-800/40"
					>
						{#each filtered as murid (murid.id)}
							{@const otherGroup = kelompokLainByMurid.get(murid.id)}
							<label
								class="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg px-2.5 py-2 transition-colors hover:bg-white dark:hover:bg-zinc-800"
							>
								<input
									type="checkbox"
									class="checkbox checkbox-sm"
									checked={isChecked(murid.id)}
									onchange={() => toggle(murid.id)}
								/>
								<span class="min-w-0 grow text-xs">
									<span class="block truncate font-semibold text-slate-900 dark:text-zinc-100">
										{formatNamaPeserta(murid.nama)}
									</span>
									<span
										class="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-600 dark:text-zinc-400"
									>
										{#if murid.nisn}
											<span class="font-mono tabular-nums">NISN {murid.nisn}</span>
										{/if}
										{#if otherGroup}
											<span
												class="rounded bg-amber-100/90 px-1.5 py-0.5 text-[10px] font-medium text-amber-900 dark:bg-amber-950/70 dark:text-amber-200"
											>
												Juga di: {otherGroup}
											</span>
										{/if}
									</span>
								</span>
								{#if anggotaInitial.has(murid.id)}
									<span
										class="inline-flex shrink-0 items-center rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-800 dark:border-emerald-900/50 dark:bg-emerald-950/40 dark:text-emerald-300"
									>
										Terdaftar
									</span>
								{/if}
							</label>
						{:else}
							<p class="px-2 py-6 text-center text-xs text-slate-600 dark:text-zinc-400">
								Tidak ada murid yang cocok dengan pencarian "{search}".
							</p>
						{/each}
					</div>

					{#each Object.entries(memberToggle) as [muridId, checked] (muridId)}
						{@const muridIdNum = Number(muridId)}
						{@const wasMember = anggotaInitial.has(muridIdNum)}
						{#if checked && !wasMember}
							<input name="add" value={muridIdNum} hidden />
						{:else if !checked && wasMember}
							<input name="remove" value={muridIdNum} hidden />
						{/if}
					{/each}
				{/if}
			</FormEnhance>

			<div
				class="mt-5 flex flex-col-reverse gap-2 border-t border-slate-200 pt-4 sm:flex-row sm:justify-end dark:border-zinc-800"
			>
				<button
					type="button"
					class="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl border border-[#7e8b9b] bg-white px-4 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 sm:min-h-9 dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800"
					onclick={onClose}
				>
					<span aria-hidden="true"><Icon name="close" class="h-3.5 w-3.5" /></span>
					<span>Batal</span>
				</button>
				<button
					type="submit"
					form="form-atur-anggota"
					class="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl bg-blue-600 px-4 text-xs font-semibold text-white transition-colors hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:cursor-not-allowed disabled:opacity-50 sm:min-h-9"
					disabled={submitting || !adaPerubahan}
					aria-busy={submitting}
					title={!adaPerubahan ? 'Belum ada perubahan anggota' : ''}
				>
					{#if submitting}
						<span class="loading loading-spinner loading-xs" aria-hidden="true"></span>
						<span>Menyimpan...</span>
					{:else}
						<span aria-hidden="true"><Icon name="save" class="h-3.5 w-3.5" /></span>
						<span>Simpan Anggota</span>
					{/if}
				</button>
			</div>
		</dialog>
		<form method="dialog" class="modal-backdrop bg-transparent">
			<button
				type="submit"
				aria-label="Tutup dialog"
				onclick={(event) => {
					event.preventDefault();
					onClose();
				}}
			>
				tutup
			</button>
		</form>
	</div>
{/if}
