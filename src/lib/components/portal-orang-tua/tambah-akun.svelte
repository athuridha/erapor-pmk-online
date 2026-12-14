<script lang="ts">
	import { formatNamaPeserta } from '$lib/nama-peserta';
	import { enhance } from '$app/forms';
	import type { SubmitFunction } from '@sveltejs/kit';
	import { onMount } from 'svelte';
	import Icon from '$lib/components/icon.svelte';
	import type { PortalStudent, PortalClass } from './types';
	let {
		students,
		classOptions,
		busy,
		error,
		onsubmit,
		onclose
	}: {
		students: PortalStudent[];
		classOptions: PortalClass[];
		busy: string | null;
		error?: string;
		onsubmit: SubmitFunction;
		onclose: () => void;
	} = $props();
	let dialog = $state<HTMLDialogElement | null>(null);
	let queryMurid = $state('');
	let filterKelasMurid = $state('semua');
	let selectedIds = $state<number[]>([]);
	onMount(() => {
		dialog?.showModal();
	});
	const studentMap = $derived(new Map(students.map((s) => [s.id, s])));
	const selectedStudents = $derived(
		selectedIds
			.map((id) => studentMap.get(id))
			.filter((item): item is NonNullable<typeof item> => Boolean(item))
	);

	// Cap rendered list to 80 items so typing stays instant in schools with 1,000+ students.
	const filteredStudents = $derived.by(() => {
		const needle = queryMurid.trim().toLowerCase();
		return students
			.filter((student) => {
				if (filterKelasMurid !== 'semua' && student.kelas !== filterKelasMurid) return false;
				if (!needle) return true;
				return `${student.nama} ${student.nis} ${student.kelas} ${student.jurusanKode ?? ''} ${student.jurusanNama ?? ''}`
					.toLowerCase()
					.includes(needle);
			})
			.slice(0, 80);
	});

	function toggleStudent(id: number, checked: boolean) {
		selectedIds = checked
			? [...new Set([...selectedIds, id])]
			: selectedIds.filter((selectedId) => selectedId !== id);
	}
</script>

<dialog
	bind:this={dialog}
	class="modal"
	aria-labelledby="judul-tambah-akun"
	oncancel={(event) => {
		if (busy === 'create') event.preventDefault();
		else onclose();
	}}
	{onclose}
>
	<div
		class="manual-dialog modal-box flex max-h-[90dvh] max-w-2xl flex-col rounded-2xl border border-slate-200 bg-white p-0 text-slate-900 shadow-xl dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-100"
	>
		<header
			class="flex shrink-0 items-start justify-between gap-3 border-b border-slate-200 p-5 sm:px-6 dark:border-zinc-800"
		>
			<div>
				<h2 id="judul-tambah-akun" class="text-lg font-semibold">Tambah akun orang tua</h2>
				<p class="mt-1 text-xs leading-relaxed text-slate-500 dark:text-zinc-400">
					Isi identitas wali, lalu pilih satu atau beberapa siswa yang terhubung.
				</p>
			</div>
			<button
				type="button"
				class="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 disabled:opacity-40 dark:hover:bg-zinc-800"
				aria-label="Tutup form tambah akun"
				disabled={busy === 'create'}
				onclick={onclose}><Icon name="close" class="h-4 w-4" /></button
			>
		</header>
		<div class="min-h-0 overflow-y-auto px-5 pb-5 sm:px-6 sm:pb-6">
			{#if error}<p
					role="alert"
					class="mt-4 rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300"
				>
					{error}
				</p>{/if}
			<form method="POST" action="?/create" class="mt-4 space-y-3.5" use:enhance={onsubmit}>
				<div>
					<label
						for="portal-telepon"
						class="mb-1 block text-xs font-semibold text-slate-700 dark:text-zinc-200"
					>
						Nomor HP Wali atau NIS Siswa
					</label>
					<input
						id="portal-telepon"
						class="h-9 w-full rounded-xl border border-slate-300 bg-white px-3 font-mono text-xs text-slate-900 placeholder:font-sans placeholder:text-slate-600 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:placeholder:text-zinc-400"
						name="telepon"
						type="text"
						inputmode="numeric"
						placeholder="Masukkan nomor HP wali atau NIS siswa"
						required
					/>
					<p class="mt-1 text-[11px] text-slate-600 dark:text-zinc-400">
						Kata sandi sementara dibuat otomatis dan ditampilkan setelah akun disimpan.
					</p>
				</div>

				<div>
					<label
						for="portal-nama"
						class="mb-1 block text-xs font-semibold text-slate-700 dark:text-zinc-200"
					>
						Nama Lengkap Orang Tua / Wali
					</label>
					<input
						id="portal-nama"
						class="h-9 w-full rounded-xl border border-slate-300 bg-white px-3 text-xs text-slate-900 placeholder:text-slate-600 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:placeholder:text-zinc-400"
						name="nama"
						type="text"
						placeholder="Masukkan nama orang tua atau wali"
						required
					/>
				</div>

				<div class="space-y-2">
					<div class="flex items-center justify-between">
						<label
							for="portal-cari-anak"
							class="text-xs font-semibold text-slate-700 dark:text-zinc-200"
						>
							Hubungkan Siswa
						</label>
						<span class="text-[11px] font-medium text-slate-600 tabular-nums dark:text-zinc-400">
							{selectedIds.length} dipilih
						</span>
					</div>

					{#if selectedStudents.length > 0}
						<div
							class="flex flex-wrap gap-1.5 rounded-xl border border-blue-200/80 bg-blue-50/70 p-2 dark:border-blue-900/60 dark:bg-blue-950/30"
						>
							{#each selectedStudents as item (item.id)}
								{@const namaPeserta = formatNamaPeserta(item.nama)}
								<span
									class="inline-flex items-center gap-1 rounded-lg bg-white px-2 py-1 text-[11px] font-medium text-slate-800 shadow-2xs dark:bg-zinc-800 dark:text-zinc-100"
								>
									<span class="max-w-36 truncate">{namaPeserta}</span>
									<button
										type="button"
										class="inline-flex h-5 w-5 cursor-pointer items-center justify-center rounded text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-zinc-300 dark:hover:bg-zinc-700 dark:hover:text-zinc-100"
										onclick={() => toggleStudent(item.id, false)}
										aria-label="Lepas pilihan {namaPeserta}"
									>
										<span aria-hidden="true"><Icon name="close-sm" class="h-3 w-3" /></span>
									</button>
								</span>
							{/each}
						</div>
					{/if}

					<div class="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-1">
						{#if classOptions.length > 0}
							<div class="relative">
								<label for="portal-filter-kelas" class="sr-only">Filter kelas siswa</label>
								<select
									id="portal-filter-kelas"
									class="h-9 w-full cursor-pointer appearance-none rounded-xl border border-slate-300 bg-white pr-8 pl-3 text-xs font-medium text-slate-900 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
									bind:value={filterKelasMurid}
								>
									<option value="semua">Semua kelas</option>
									{#each classOptions as kls (kls.id)}
										<option value={kls.nama}>
											{kls.nama}{kls.jurusanKode ? ` (${kls.jurusanKode})` : ''}
										</option>
									{/each}
								</select>
								<span
									aria-hidden="true"
									class="pointer-events-none absolute inset-y-0 right-2.5 flex items-center text-slate-600 dark:text-zinc-400"
								>
									<Icon name="down" class="h-3.5 w-3.5" />
								</span>
							</div>
						{/if}
						<input
							id="portal-cari-anak"
							class="h-9 w-full rounded-xl border border-slate-300 bg-white px-3 text-xs text-slate-900 placeholder:text-slate-600 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:placeholder:text-zinc-400"
							type="search"
							placeholder="Cari nama atau NIS siswa..."
							bind:value={queryMurid}
						/>
					</div>

					<div
						class="max-h-60 space-y-0.5 overflow-y-auto rounded-xl border border-slate-200/80 bg-slate-50/75 p-2 dark:border-zinc-800 dark:bg-zinc-800/40"
					>
						{#each filteredStudents as student (student.id)}
							<label
								class="flex cursor-pointer items-start gap-2.5 rounded-lg p-2 text-xs transition-colors hover:bg-white dark:hover:bg-zinc-800"
							>
								<input
									class="checkbox checkbox-sm mt-0.5 cursor-pointer"
									type="checkbox"
									checked={selectedIds.includes(student.id)}
									onchange={(event) => toggleStudent(student.id, event.currentTarget.checked)}
								/>
								<span class="min-w-0">
									<span class="block truncate font-medium text-slate-900 dark:text-zinc-100">
										{formatNamaPeserta(student.nama)}
									</span>
									<span class="text-[11px] text-slate-600 dark:text-zinc-300">
										<span class="font-mono">{student.nis}</span> · {student.kelas || 'Tanpa kelas'}
									</span>
								</span>
							</label>
						{:else}
							<p class="p-3 text-center text-xs text-slate-600 dark:text-zinc-300">
								Tidak ada siswa yang sesuai pencarian.
							</p>
						{/each}
					</div>

					{#each selectedIds as id (id)}
						<input type="hidden" name="muridIds" value={id} />
					{/each}
				</div>

				<button
					class="inline-flex min-h-10 w-full cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-blue-600 px-4 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 active:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-50"
					type="submit"
					disabled={!selectedIds.length || busy === 'create'}
					aria-disabled={!selectedIds.length || busy === 'create'}
					title={!selectedIds.length ? 'Pilih minimal satu siswa terlebih dahulu' : undefined}
				>
					{#if busy === 'create'}
						<span class="loading loading-spinner loading-xs" aria-hidden="true"></span>
						<span>Menyimpan Akun...</span>
					{:else}
						<span aria-hidden="true"><Icon name="plus" class="h-4 w-4" /></span>
						<span>Simpan akun</span>
					{/if}
				</button>
			</form>
		</div>
	</div>
	<form method="dialog" class="modal-backdrop">
		<button type="button" onclick={onclose} disabled={busy === 'create'}>Tutup</button>
	</form>
</dialog>

<style>
	.manual-dialog :is(input:not([type='checkbox']), select) {
		min-height: 2.75rem;
		border-radius: 0.5rem;
		border-color: var(--color-slate-200);
	}
	.manual-dialog :is(input, select, button):focus-visible {
		outline: 2px solid var(--color-blue-500);
		outline-offset: -2px;
	}
	.manual-dialog form > button[type='submit'] {
		min-height: 2.75rem;
		border-radius: 0.5rem;
	}
	:global([data-theme='dark']) .manual-dialog :is(input:not([type='checkbox']), select) {
		border-color: var(--color-zinc-700);
	}
</style>
