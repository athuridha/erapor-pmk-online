<script module lang="ts">
	import type { MuridProgresSummary } from '$lib/server/murid-riwayat';
	export type BarisMurid = {
		id: number;
		nama: string;
		nis: string;
		nisn: string;
		agama: string;
		tempatLahir: string;
		tanggalLahir: string;
		status?: string | null;
		belumAdaKelas?: boolean;
		tanggalKeluar?: string | null;
		alasanKeluar?: string | null;
		tahunLulus?: string | null;
		kelas?: {
			id: number;
			nama: string;
			fase: string | null;
			jurusan?: { kode: string; nama: string } | null;
		} | null;
		ayah?: { nama: string } | null;
		progres?: MuridProgresSummary | null;
	};
</script>

<script lang="ts">
	import { formatNamaPeserta } from '$lib/nama-peserta';
	import Icon from '$lib/components/icon.svelte';
	import FormEnhance from '$lib/components/form-enhance.svelte';
	import { modalRoute, searchQueryMarker } from '$lib/utils';
	let {
		murids,
		pencarian,
		selectedIds,
		submitting,
		canEdit,
		canKelolaKelas,
		isAlumniMode,
		bisaKelola,
		ontoggle,
		onsemua,
		onkeluarkan,
		onpindah,
		onaktifkan
	}: {
		murids: BarisMurid[];
		pencarian: string | null;
		selectedIds: Set<number>;
		submitting: boolean;
		canEdit: boolean;
		canKelolaKelas: boolean;
		isAlumniMode: boolean;
		bisaKelola: (murid: BarisMurid) => boolean;
		ontoggle: (id: number, checked: boolean) => void;
		onsemua: (checked: boolean) => void;
		onkeluarkan: (murid: BarisMurid) => void;
		onpindah: (murid: BarisMurid) => void;
		onaktifkan: () => void;
	} = $props();
	let aksiTerbuka = $state<number | null>(null);
	const bisaDipilih = $derived(murids.filter(bisaKelola));
	const semuaDipilih = $derived(
		bisaDipilih.length > 0 && bisaDipilih.every((murid) => selectedIds.has(murid.id))
	);
	const adaPilihan = $derived(bisaDipilih.some((murid) => selectedIds.has(murid.id)));
</script>

<svelte:window
	onclick={(event) => {
		if (event.target instanceof Element && !event.target.closest('[data-student-actions]'))
			aksiTerbuka = null;
	}}
	onkeydown={(event) => {
		if (event.key === 'Escape' && aksiTerbuka !== null) {
			document.getElementById(`aksi-murid-${aksiTerbuka}`)?.focus();
			aksiTerbuka = null;
		}
	}}
/>

<table class="student-table" class:selectable={canKelolaKelas && !isAlumniMode}>
	<caption class="sr-only">Identitas, kelas, biodata, dan orang tua murid</caption>
	<thead
		><tr
			>{#if canKelolaKelas && !isAlumniMode}<th class="selection-cell" scope="col"
					><input
						type="checkbox"
						class="checkbox checkbox-sm"
						checked={semuaDipilih}
						indeterminate={adaPilihan && !semuaDipilih}
						disabled={submitting || bisaDipilih.length === 0}
						aria-label="Pilih semua murid yang dapat dikelola"
						onchange={(event) => onsemua(event.currentTarget.checked)}
					/></th
				>{/if}<th class="identity-cell" scope="col">Murid / Identitas</th><th
				class="class-cell"
				scope="col">Kelas</th
			><th class="personal-cell" scope="col">Biodata</th><th class="parent-cell" scope="col"
				>Ayah</th
			><th class="actions-cell" scope="col"><span class="sr-only">Aksi</span></th></tr
		></thead
	>
	<tbody
		>{#each murids as murid (murid.id)}{@const namaPeserta = formatNamaPeserta(
				murid.nama
			)}{@const canKelolaBaris = bisaKelola(murid)}<tr class:selected={selectedIds.has(murid.id)}>
				{#if canKelolaKelas && !isAlumniMode}<td class="selection-cell"
						><input
							type="checkbox"
							class="checkbox checkbox-sm"
							checked={selectedIds.has(murid.id)}
							onchange={(event) => ontoggle(murid.id, event.currentTarget.checked)}
							aria-label={`Pilih ${namaPeserta}`}
							disabled={submitting || !canKelolaBaris}
						/></td
					>{/if}
				<td class="identity-cell"
					><div class="flex flex-wrap items-center gap-2">
						<a
							href={`/master-data/murid/${murid.id}`}
							use:modalRoute={'detail-murid'}
							class="font-semibold text-slate-900 hover:text-blue-600 hover:underline dark:text-zinc-100 dark:hover:text-blue-400"
							>{@html searchQueryMarker(pencarian, namaPeserta)}</a
						>{#if murid.status === 'keluar'}<span class="status-badge keluar">Keluar</span
							>{:else if murid.status === 'pindah'}<span class="status-badge pindah">Pindah</span
							>{:else if murid.status === 'lulus'}<span class="status-badge lulus"
								>Lulus{murid.tahunLulus ? ` ${murid.tahunLulus}` : ''}</span
							>{/if}
					</div>
					<div class="mt-2 space-y-1 text-[11px] text-slate-500 dark:text-zinc-400">
						<p>
							<span class="inline-block w-9 text-slate-400 dark:text-zinc-500">NIS</span><span
								class="font-mono">{murid.nis || '—'}</span
							>
						</p>
						<p>
							<span class="inline-block w-9 text-slate-400 dark:text-zinc-500">NISN</span><span
								class="font-mono">{murid.nisn || '—'}</span
							>
						</p>
					</div>
					{#if murid.status === 'keluar' && murid.alasanKeluar}<p
							class="mt-2 text-[11px] leading-relaxed text-red-600 dark:text-red-400"
						>
							{murid.alasanKeluar}{murid.tanggalKeluar ? ` (${murid.tanggalKeluar})` : ''}
						</p>{/if}</td
				>
				<td class="class-cell" data-label="Kelas"
					><div>
						{#if murid.belumAdaKelas}<span class="text-xs text-amber-700 dark:text-amber-400"
								>Belum ada kelas</span
							>{:else}<p class="text-xs font-medium text-slate-700 dark:text-zinc-200">
								{murid.kelas?.nama ?? '—'}
							</p>
							{#if murid.kelas?.fase || murid.kelas?.jurusan}<p
									class="mt-1 text-[11px] text-slate-400 dark:text-zinc-500"
									title={murid.kelas?.jurusan?.nama}
								>
									{[murid.kelas?.fase, murid.kelas?.jurusan?.kode].filter(Boolean).join(' · ')}
								</p>{/if}{/if}{#if murid.progres}<div
								class="mt-2 space-y-1 text-[10px] leading-relaxed text-slate-500 dark:text-zinc-400"
								title={murid.progres.jejakRingkas}
							>
								<p>{murid.progres.awalLabel}</p>
								{#if murid.progres.isPosisiBerbeda}<p
										class="font-medium text-blue-600 dark:text-blue-400"
									>
										{murid.progres.posisiSekarangTipe === 'aktif'
											? `Sekarang: ${murid.progres.posisiSekarangLabel}`
											: murid.progres.posisiSekarangLabel}
									</p>{/if}
							</div>{/if}
					</div></td
				>
				<td class="personal-cell" data-label="Biodata"
					><div class="space-y-1 text-xs leading-relaxed text-slate-600 dark:text-zinc-300">
						<p>
							{murid.agama || 'Agama belum diisi'}
						</p>
						<p class="text-[11px] text-slate-400 dark:text-zinc-500">
							{#if murid.tempatLahir || murid.tanggalLahir}
								{murid.tempatLahir}{murid.tempatLahir && murid.tanggalLahir ? ', ' : ''}<span
									class="whitespace-nowrap">{murid.tanggalLahir}</span
								>
							{:else}
								Tempat/tanggal lahir belum diisi
							{/if}
						</p>
					</div></td
				>
				<td class="parent-cell" data-label="Ayah"
					><span class="text-xs leading-relaxed text-slate-600 dark:text-zinc-300"
						>{murid.ayah?.nama || '—'}</span
					></td
				>
				<td class="actions-cell"
					><div class="flex items-center justify-end gap-1.5">
						<a
							href={`/master-data/murid/${murid.id}`}
							use:modalRoute={'detail-murid'}
							class="detail-button">Detail</a
						>{#if canKelolaBaris || murid.status === 'lulus' || canEdit}<div
								class="relative shrink-0"
								data-student-actions
								role="group"
								aria-label={`Aksi murid ${namaPeserta}`}
								onfocusout={(event) => {
									if (!event.currentTarget.contains(event.relatedTarget as Node | null))
										aksiTerbuka = null;
								}}
							>
								<button
									id={`aksi-murid-${murid.id}`}
									type="button"
									class="more-button"
									aria-label={`Aksi lainnya untuk ${namaPeserta}`}
									aria-expanded={aksiTerbuka === murid.id}
									aria-controls={aksiTerbuka === murid.id ? `menu-murid-${murid.id}` : undefined}
									onclick={() => (aksiTerbuka = aksiTerbuka === murid.id ? null : murid.id)}
									><Icon name="more-vertical" class="h-4 w-4" /></button
								>{#if aksiTerbuka === murid.id}<div
										id={`menu-murid-${murid.id}`}
										class="student-menu"
									>
										{#if canKelolaBaris}<a
												href={`/master-data/murid/form/${murid.id}`}
												use:modalRoute={'edit-murid'}
												onclick={() => (aksiTerbuka = null)}
												><Icon name="edit" class="h-4 w-4" /> Ubah data murid</a
											>{#if murid.status !== 'lulus'}{#if murid.status === 'keluar'}<FormEnhance
														action="?/aktifkanMurid"
														onsuccess={() => {
															aksiTerbuka = null;
															onaktifkan();
														}}
														>{#snippet children({ submitting: subAktif })}<input
																type="hidden"
																name="muridId"
																value={murid.id}
															/><button type="submit" disabled={subAktif} aria-disabled={subAktif}
																><Icon name="check" class="h-4 w-4" /> Aktifkan kembali</button
															>{/snippet}</FormEnhance
													>{:else}<button
														type="button"
														onclick={() => {
															aksiTerbuka = null;
															onkeluarkan(murid);
														}}><Icon name="close" class="h-4 w-4" /> Keluarkan murid</button
													>{/if}{/if}{/if}
										{#if murid.status === 'lulus'}<a
												href={`/cetak/buku-induk.pdf?murid_id=${murid.id}&bg_logo=1`}
												target="_blank"
												rel="noopener"><Icon name="book" class="h-4 w-4" /> Cetak buku induk</a
											><a
												href={`/cetak/transkrip-nilai.pdf?murid_id=${murid.id}&bg_logo=1`}
												target="_blank"
												rel="noopener"
												><Icon name="print" class="h-4 w-4" /> Cetak transkrip nilai</a
											>{/if}
										{#if canEdit && !(isAlumniMode && murid.status === 'lulus')}{#if murid.status !== 'lulus'}<button
													type="button"
													onclick={() => {
														aksiTerbuka = null;
														onpindah(murid);
													}}><Icon name="move" class="h-4 w-4" /> Pindah kelas</button
												>{/if}<a
												href={`/master-data/murid/${murid.id}/delete`}
												use:modalRoute={'delete-murid'}
												class="delete-action"
												onclick={() => (aksiTerbuka = null)}
												><Icon name="del" class="h-4 w-4" /> Hapus murid</a
											>{/if}
									</div>{/if}
							</div>{/if}
					</div></td
				>
			</tr>{:else}<tr class="empty-row"
				><td colspan={canKelolaKelas && !isAlumniMode ? 6 : 5}
					><div class="flex flex-col items-center px-5 py-16 text-center">
						<span
							class="mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-slate-100 text-slate-400 dark:bg-zinc-800"
							><Icon name={pencarian ? 'search' : 'users'} class="h-6 w-6" /></span
						>
						<p class="font-semibold text-slate-800 dark:text-zinc-200">
							{pencarian ? 'Murid tidak ditemukan' : 'Belum ada data murid'}
						</p>
						<p class="mt-2 text-sm text-slate-500 dark:text-zinc-400">
							Coba ubah filter atau kata kunci pencarian.
						</p>
					</div></td
				></tr
			>{/each}</tbody
	>
</table>

<style>
	.student-table {
		width: 100%;
		table-layout: fixed;
		border-collapse: collapse;
		font-size: 0.8125rem;
	}
	.student-table th {
		border-block: 1px solid var(--color-slate-200);
		padding: 0.75rem;
		background: var(--color-slate-50);
		color: var(--color-slate-500);
		text-align: left;
		font-size: 0.6875rem;
		font-weight: 600;
	}
	.student-table td {
		padding: 1rem 0.75rem;
		vertical-align: top;
		overflow-wrap: anywhere;
	}
	.student-table tbody tr + tr {
		border-top: 1px solid var(--color-slate-100);
	}
	.student-table tbody tr:hover {
		background: var(--color-slate-50);
	}
	.student-table tbody tr.selected {
		background: var(--color-blue-50);
	}
	.student-table .selection-cell {
		width: 3rem;
		padding-left: 1.5rem;
		padding-right: 0.5rem;
	}
	.student-table .identity-cell {
		width: 30%;
	}
	.student-table:not(.selectable) .identity-cell {
		padding-left: 1.5rem;
	}
	.student-table .class-cell {
		width: 21%;
	}
	.student-table .parent-cell {
		width: 16%;
	}
	.student-table .actions-cell {
		width: 9rem;
		padding-right: 1.5rem;
	}
	.detail-button {
		display: inline-flex;
		flex-shrink: 0;
		min-height: 2.25rem;
		align-items: center;
		justify-content: center;
		border: 1px solid var(--color-slate-200);
		border-radius: 0.5rem;
		padding: 0.375rem 0.75rem;
		background: white;
		font-size: 0.75rem;
		font-weight: 500;
		color: var(--color-slate-700);
		white-space: nowrap;
	}
	.detail-button:hover {
		border-color: var(--color-blue-200);
		background: var(--color-blue-50);
		color: var(--color-blue-600);
	}
	.more-button {
		display: inline-flex;
		width: 2.25rem;
		height: 2.25rem;
		flex-shrink: 0;
		align-items: center;
		justify-content: center;
		border-radius: 0.5rem;
		color: var(--color-slate-400);
		cursor: pointer;
	}
	.more-button:hover,
	.more-button[aria-expanded='true'] {
		background: var(--color-slate-100);
		color: var(--color-slate-700);
	}
	.status-badge {
		border-radius: 0.375rem;
		padding: 0.125rem 0.375rem;
		font-size: 0.625rem;
		font-weight: 500;
	}
	.status-badge.keluar {
		background: var(--color-red-50);
		color: var(--color-red-700);
	}
	.status-badge.pindah {
		background: var(--color-amber-50);
		color: var(--color-amber-700);
	}
	.status-badge.lulus {
		background: var(--color-emerald-50);
		color: var(--color-emerald-700);
	}
	.student-menu {
		position: absolute;
		top: calc(100% + 0.375rem);
		right: 0;
		z-index: 20;
		width: 13rem;
		padding: 0.25rem;
		border: 1px solid var(--color-slate-200);
		border-radius: 0.75rem;
		background: white;
		box-shadow: 0 12px 30px rgb(15 23 42 / 0.12);
	}
	.student-menu :is(a, button) {
		display: flex;
		width: 100%;
		min-height: 2.5rem;
		align-items: center;
		gap: 0.5rem;
		border-radius: 0.375rem;
		padding: 0.625rem 0.75rem;
		color: var(--color-slate-600);
		font-size: 0.75rem;
		text-align: left;
		cursor: pointer;
	}
	.student-menu :is(a, button):hover {
		background: var(--color-slate-50);
	}
	.student-menu .delete-action {
		color: var(--color-red-600);
	}
	.student-menu button:disabled {
		opacity: 0.4;
		cursor: not-allowed;
	}
	.student-table :is(a, button, input):focus-visible {
		outline: 2px solid var(--color-blue-500);
		outline-offset: 3px;
	}
	:global([data-theme='dark']) .student-table th {
		border-color: var(--color-zinc-800);
		background: var(--color-zinc-800);
		color: var(--color-zinc-400);
	}
	:global([data-theme='dark']) .student-table tbody tr + tr {
		border-color: var(--color-zinc-800);
	}
	:global([data-theme='dark']) .student-table tbody tr:hover {
		background: rgb(39 39 42 / 0.5);
	}
	:global([data-theme='dark']) .student-table tbody tr.selected {
		background: rgb(23 37 84 / 0.35);
	}
	:global([data-theme='dark']) :is(.detail-button, .student-menu) {
		border-color: var(--color-zinc-700);
		background: var(--color-zinc-900);
		color: var(--color-zinc-200);
	}
	:global([data-theme='dark'])
		:is(.detail-button:hover, .more-button:hover, .more-button[aria-expanded='true']) {
		background: var(--color-zinc-800);
		color: var(--color-zinc-100);
	}
	:global([data-theme='dark']) .student-menu :is(a, button) {
		color: var(--color-zinc-300);
	}
	:global([data-theme='dark']) .student-menu :is(a, button):hover {
		background: var(--color-zinc-800);
	}
	:global([data-theme='dark']) .student-menu .delete-action {
		color: var(--color-red-400);
	}
	:global([data-theme='dark']) .status-badge.keluar {
		background: var(--color-red-950);
		color: var(--color-red-300);
	}
	:global([data-theme='dark']) .status-badge.pindah {
		background: var(--color-amber-950);
		color: var(--color-amber-300);
	}
	:global([data-theme='dark']) .status-badge.lulus {
		background: var(--color-emerald-950);
		color: var(--color-emerald-300);
	}
	@media (max-width: 1279px) {
		.student-table,
		.student-table tbody {
			display: block;
		}
		.student-table thead {
			display: none;
		}
		.student-table tbody tr:not(.empty-row) {
			display: grid;
			grid-template-columns: 1.25rem minmax(0, 1fr) auto;
			gap: 0.875rem;
			border-top: 1px solid var(--color-slate-100);
			padding: 1.5rem;
		}
		.student-table td {
			display: block;
			padding: 0;
			width: auto !important;
		}
		.student-table .selection-cell {
			grid-column: 1;
			grid-row: 1;
			padding: 0.125rem 0 0;
		}
		.student-table .identity-cell {
			grid-column: 2;
			grid-row: 1;
			padding: 0;
		}
		.student-table:not(.selectable) .identity-cell {
			grid-column: 1 / 3;
			padding: 0;
		}
		.student-table .actions-cell {
			grid-column: 3;
			grid-row: 1;
			padding: 0;
		}
		.student-table :is(.class-cell, .personal-cell, .parent-cell) {
			grid-column: 2 / -1;
			display: grid;
			grid-template-columns: 4rem minmax(0, 1fr);
			gap: 0.75rem;
		}
		.student-table:not(.selectable) :is(.class-cell, .personal-cell, .parent-cell) {
			grid-column: 1 / -1;
		}
		.student-table td[data-label]::before {
			content: attr(data-label);
			color: var(--color-slate-400);
			font-size: 0.6875rem;
			padding-top: 0.125rem;
		}
		:global([data-theme='dark']) .student-table tbody tr:not(.empty-row) {
			border-color: var(--color-zinc-800);
		}
	}
	@media (max-width: 639px) {
		.student-table tbody tr:not(.empty-row) {
			column-gap: 0.625rem;
			padding: 1.25rem;
		}
		.detail-button {
			min-height: 2.75rem;
			padding-inline: 0.625rem;
		}
		.more-button {
			width: 2.75rem;
			height: 2.75rem;
		}
		.student-table .actions-cell > div {
			gap: 0;
		}
	}
</style>
