<script lang="ts">
	import { registerActions, type AgentAction } from '$lib/ai-agent';
	import { tick } from 'svelte';
	import { formatNamaPeserta } from '$lib/nama-peserta';
	import { goto, invalidate } from '$app/navigation';
	import FormEnhance from '$lib/components/form-enhance.svelte';
	import Icon from '$lib/components/icon.svelte';
	import { downloadTemplate, importNilai } from '$lib/components/nilai-ekstrakurikuler/api';
	import { toast } from '$lib/components/toast.svelte';
	import {
		ekstrakurikulerNilaiOptions,
		type EkstrakurikulerNilaiKategori
	} from '$lib/ekstrakurikuler';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();
	type Nilai = {
		muridId: number;
		kategori: EkstrakurikulerNilaiKategori | null;
		deskripsi: string;
	};
	let perubahan = $state<Record<number, Nilai>>({});
	let pencarian = $state('');
	let fileInput = $state<HTMLInputElement>();
	let transfer = $state(false);
	const terlihat = $derived(
		data.peserta.filter((murid) =>
			[murid.nama, murid.kelas, murid.nis].some((text) =>
				text.toLocaleLowerCase('id-ID').includes(pencarian.trim().toLocaleLowerCase('id-ID'))
			)
		)
	);
	const dirty = $derived(Object.values(perubahan));
	const field =
		'min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-base sm:text-sm dark:border-zinc-700 dark:bg-zinc-900';

	$effect(() => {
		void data.pilihan?.id;
		perubahan = {};
		pencarian = '';
	});

	function ubah(murid: PageData['peserta'][number], perubahanNilai: Partial<Nilai>) {
		const sebelumnya = perubahan[murid.id] ?? {
			muridId: murid.id,
			kategori: murid.kategori,
			deskripsi: murid.deskripsi ?? ''
		};
		perubahan[murid.id] = { ...sebelumnya, ...perubahanNilai };
	}

	async function unduh() {
		if (!data.pilihan) return;
		transfer = true;
		try {
			if (!(await downloadTemplate(data.pilihan.id, 0))) {
				toast({ message: 'Template gagal diunduh. Coba lagi.', type: 'error' });
			}
		} finally {
			transfer = false;
		}
	}

	async function impor(event: Event & { currentTarget: HTMLInputElement }) {
		const input = event.currentTarget;
		const picked = input.files?.[0];
		input.value = '';
		if (!picked || !data.pilihan) return;
		transfer = true;
		try {
			const hasil = await importNilai(picked, data.pilihan.id, 0);
			toast({
				message: hasil.message ?? 'Impor selesai.',
				type: hasil.success ? 'success' : 'error'
			});
			if (hasil.success) await invalidate('app:nilai-ekstrakurikuler');
		} finally {
			transfer = false;
		}
	}

	registerActions({
		dirty: () => dirty.length > 0 || transfer,
		list: () => {
			if (!data.pilihan || !data.peserta.length || transfer) return [];
			const topics = ['/nilai-ekstrakurikuler'];
			const tools: AgentAction[] = [{ label: 'Unduh template nilai ekskul', topics, run: unduh }];
			const missing = data.peserta.filter((murid) => {
				const nilai = perubahan[murid.id] ?? murid;
				return !nilai.kategori || !nilai.deskripsi?.trim();
			});
			tools.push({
				label: missing.length
					? 'Periksa ' + missing.length + ' anggota yang belum lengkap'
					: 'Periksa kelengkapan nilai ekskul',
				topics,
				run: async () => {
					if (!missing.length) {
						toast({ message: 'Semua anggota sudah memiliki predikat dan deskripsi.', type: 'success' });
						return;
					}
					pencarian = '';
					await tick();
					const first = missing[0];
					const nilai = perubahan[first.id] ?? first;
					const field = nilai.kategori ? 'textarea' : 'select';
					const control = document.querySelector<HTMLElement>('[data-eskul-member="' + first.id + '"] ' + field);
					control?.focus();
					control?.scrollIntoView({ block: 'center' });
				}
			});
			return tools;
		}
	});
</script>

<div class="mx-auto max-w-5xl space-y-4">
	<div class="flex flex-wrap items-start justify-between gap-3">
		<div>
			<h1 class="text-2xl font-semibold">Nilai Ekstrakurikuler</h1>
			<p class="mt-1 text-sm text-slate-600 dark:text-zinc-400">
				Isi satu kategori nilai dan deskripsi untuk setiap anggota.
			</p>
		</div>
		<a href={data.anggotaHref} class="btn btn-outline min-h-11"
			><Icon name="users" class="h-4 w-4" /> Atur Anggota</a
		>
	</div>

	{#if !data.pilihan}
		<p class="rounded-xl border border-slate-200 p-5 text-sm dark:border-zinc-700">
			Belum ada ekstrakurikuler binaan pada semester aktif. Hubungi admin untuk menetapkan pembina.
		</p>
	{:else}
		<div
			class="rounded-xl border border-slate-200 bg-white p-4 dark:border-zinc-700 dark:bg-zinc-900"
		>
			<div class="grid gap-3 sm:grid-cols-2">
				<label class="flex flex-col gap-1 text-sm font-medium">
					Ekstrakurikuler
					<select
						class={field}
						value={data.pilihan.id}
						onchange={(e) =>
							goto('/nilai-ekstrakurikuler?ekstrakurikuler_id=' + e.currentTarget.value)}
					>
						{#each data.kegiatan as ekstra (ekstra.id)}<option value={ekstra.id}
								>{ekstra.nama}</option
							>{/each}
					</select>
				</label>
				{#if data.peserta.length}
					<label class="flex flex-col gap-1 text-sm font-medium">
						Cari anggota
						<input
							type="search"
							class={field}
							bind:value={pencarian}
							placeholder="Nama, NIS, atau kelas"
						/>
					</label>
				{/if}
			</div>
			{#if data.peserta.length}
				<div class="mt-4 flex flex-wrap gap-2">
					<button type="button" class="btn btn-outline min-h-11" disabled={transfer} onclick={unduh}
						>Unduh Template</button
					>
					<input type="file" bind:this={fileInput} accept=".xlsx" onchange={impor} class="hidden" />
					<button
						type="button"
						class="btn btn-outline min-h-11"
						disabled={transfer || dirty.length > 0}
						onclick={() => fileInput?.click()}
					>
						{transfer ? 'Memproses…' : 'Impor Nilai'}
					</button>
				</div>
			{/if}
		</div>
		{#if !data.peserta.length}
			<p class="rounded-xl border border-slate-200 p-5 text-sm dark:border-zinc-700">
				Tambahkan anggota di menu Ekstrakurikuler sebelum mengisi nilai.
			</p>
		{:else}
			<FormEnhance
				action="?/simpan"
				onsuccess={() => {
					perubahan = {};
				}}
			>
				{#snippet children({ submitting })}
					<input type="hidden" name="ekstrakurikulerId" value={data.pilihan?.id} />
					<input type="hidden" name="nilai" value={JSON.stringify(dirty)} />
					<div
						class="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white dark:divide-zinc-700 dark:border-zinc-700 dark:bg-zinc-900"
					>
						{#each terlihat as murid (murid.id)}
							{@const namaPeserta = formatNamaPeserta(murid.nama)}
							{@const kategori = perubahan[murid.id]
								? perubahan[murid.id].kategori
								: murid.kategori}
							<div data-eskul-member={murid.id} class="grid gap-3 p-4 sm:grid-cols-[minmax(0,1fr)_9rem_minmax(0,2fr)]">
								<div>
									<p class="font-semibold">{namaPeserta}</p>
									<p class="text-sm text-slate-600 dark:text-zinc-400">
										{murid.kelas} · {murid.nis}
									</p>
								</div>
								<label class="flex flex-col gap-1 text-sm font-medium">
									Nilai
									<select
										class={field}
										aria-label={'Nilai ' + namaPeserta}
										value={kategori ?? ''}
										onchange={(e) => {
											const next = (e.currentTarget.value || null) as Nilai['kategori'];
											ubah(
												murid,
												next === null ? { kategori: null, deskripsi: '' } : { kategori: next }
											);
										}}
									>
										<option value="">Belum dinilai</option>
										{#each ekstrakurikulerNilaiOptions as option (option.value)}<option
												value={option.value}>{option.label}</option
											>{/each}
									</select>
								</label>
								<label class="flex flex-col gap-1 text-sm font-medium">
									Deskripsi
									<textarea
										rows="2"
										class={field}
										maxlength="1000"
										aria-label={'Deskripsi ' + namaPeserta}
										disabled={!kategori}
										value={perubahan[murid.id]?.deskripsi ?? murid.deskripsi ?? ''}
										oninput={(e) => ubah(murid, { deskripsi: e.currentTarget.value })}></textarea>
								</label>
							</div>
						{:else}
							<p class="p-4 text-sm">Anggota tidak ditemukan. Coba kata pencarian lain.</p>
						{/each}
					</div>
					<div class="mt-4 flex flex-wrap items-center justify-end gap-3">
						{#if dirty.length}<span role="status" class="text-sm"
								>{dirty.length} anggota belum disimpan</span
							>{/if}
						<button
							class="btn btn-primary min-h-11"
							type="submit"
							disabled={submitting || !dirty.length}
						>
							{submitting ? 'Menyimpan…' : 'Simpan Nilai'}
						</button>
					</div>
				{/snippet}
			</FormEnhance>
		{/if}
	{/if}
</div>
