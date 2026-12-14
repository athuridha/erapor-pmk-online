<script lang="ts">
	import { formatNamaPeserta } from '$lib/nama-peserta';
	import Icon from '$lib/components/icon.svelte';
	import { toast } from '$lib/components/toast.svelte';
	import type { CatatanWaliGaya } from '$lib/ai-assist-prompts';

	type MuridItem = {
		id: number;
		nama: string;
		catatan: string | null;
	};

	type GeneratedRow = {
		muridId: number;
		nama: string;
		catatan: string;
		ringkasanKonteks: string;
		selected: boolean;
	};

	let {
		open = $bindable(false),
		muridList,
		onSaved
	}: {
		open: boolean;
		muridList: MuridItem[];
		onSaved?: () => void | Promise<void>;
	} = $props();

	const CHUNK_SIZE = 10;

	let statusLoading = $state(false);
	let aiConfigured = $state<boolean | null>(null);
	let isAdmin = $state(false);

	let scope = $state<'empty' | 'all'>('empty');
	let gaya = $state<CatatanWaliGaya>('seimbang');
	let arahan = $state('');

	let generating = $state(false);
	let saving = $state(false);
	let progressDone = $state(0);
	let progressTotal = $state(0);
	let errorMessage = $state('');
	let rows = $state<GeneratedRow[]>([]);
	let abortController: AbortController | null = null;

	const emptyMurid = $derived(muridList.filter((m) => !(m.catatan ?? '').trim()));
	const targetMurid = $derived(scope === 'empty' ? emptyMurid : muridList);
	const selectedRows = $derived(rows.filter((r) => r.selected && r.catatan.trim().length > 0));
	const allSelected = $derived(rows.length > 0 && rows.every((r) => r.selected));
	const progressPct = $derived(
		progressTotal > 0 ? Math.min(100, Math.round((progressDone / progressTotal) * 100)) : 0
	);

	$effect(() => {
		if (!open) return;
		scope = emptyMurid.length > 0 ? 'empty' : 'all';
		errorMessage = '';
		void checkStatus();
	});

	async function checkStatus() {
		statusLoading = true;
		try {
			const resp = await fetch('/api/ai/status');
			if (resp.ok) {
				const payload = await resp.json();
				aiConfigured = Boolean(payload?.configured);
				isAdmin = Boolean(payload?.isAdmin);
			}
		} catch {
			// Ignore transient check failure; generate will surface errors if any.
		} finally {
			statusLoading = false;
		}
	}

	function handleClose() {
		if (generating && abortController) {
			abortController.abort();
			abortController = null;
			generating = false;
		}
		if (saving) return;
		open = false;
		errorMessage = '';
	}

	function toggleAll(checked: boolean) {
		rows = rows.map((r) => ({ ...r, selected: checked }));
	}

	async function handleGenerate() {
		if (generating || targetMurid.length === 0) return;
		errorMessage = '';
		generating = true;
		rows = [];
		progressDone = 0;
		progressTotal = targetMurid.length;

		abortController = new AbortController();
		const collected: GeneratedRow[] = [];

		try {
			for (let offset = 0; offset < targetMurid.length; offset += CHUNK_SIZE) {
				if (abortController.signal.aborted) break;
				const slice = targetMurid.slice(offset, offset + CHUNK_SIZE);
				const resp = await fetch('/api/ai/catatan-wali', {
					method: 'POST',
					headers: { 'content-type': 'application/json' },
					signal: abortController.signal,
					body: JSON.stringify({
						muridIds: slice.map((m) => m.id),
						gaya,
						arahan: arahan.trim()
					})
				});
				const payload = await resp.json().catch(() => ({}));
				if (!resp.ok) {
					throw new Error(
						typeof payload?.message === 'string' && payload.message.trim()
							? payload.message
							: 'Gagal membuat catatan wali kelas dengan AI.'
					);
				}

				const items = Array.isArray(payload?.items) ? payload.items : [];
				for (const item of items) {
					collected.push({
						muridId: Number(item.muridId),
						nama: String(item.nama ?? ''),
						catatan: String(item.catatan ?? ''),
						ringkasanKonteks: String(item.ringkasanKonteks ?? ''),
						selected: true
					});
				}
				rows = [...collected];
				progressDone = Math.min(targetMurid.length, offset + slice.length);
			}

			if (collected.length === 0 && !abortController.signal.aborted) {
				errorMessage = 'AI tidak mengembalikan catatan yang dapat digunakan. Coba ulangi.';
			}
		} catch (err) {
			if (err instanceof Error && err.name === 'AbortError') {
				if (collected.length > 0) {
					errorMessage = `Proses dihentikan. ${collected.length} catatan yang sudah selesai tetap dapat Anda simpan.`;
				}
			} else {
				errorMessage =
					err instanceof Error ? err.message : 'Terjadi kesalahan saat menghubungi layanan AI.';
			}
		} finally {
			generating = false;
			abortController = null;
		}
	}

	function stopGenerating() {
		if (abortController) {
			abortController.abort();
		}
	}

	async function handleSave() {
		if (saving || selectedRows.length === 0) return;
		saving = true;
		errorMessage = '';
		try {
			const formData = new FormData();
			formData.set(
				'items',
				JSON.stringify(
					selectedRows.map((r) => ({
						muridId: r.muridId,
						catatan: r.catatan.trim()
					}))
				)
			);
			const resp = await fetch('?/saveBatch', { method: 'POST', body: formData });
			const payload = await resp.json().catch(() => ({}));
			if (!resp.ok || payload?.type === 'failure') {
				const failMsg =
					typeof payload?.data?.fail === 'string'
						? payload.data.fail
						: 'Gagal menyimpan catatan wali kelas.';
				errorMessage = failMsg;
				return;
			}
			toast(`Catatan berhasil disimpan untuk ${selectedRows.length} murid.`, 'success');
			rows = [];
			open = false;
			await onSaved?.();
		} catch {
			errorMessage = 'Gagal terhubung ke server saat menyimpan catatan.';
		} finally {
			saving = false;
		}
	}
</script>

{#if open}
	<div
		class="modal modal-open bg-slate-950/50 backdrop-blur-[2px]"
		role="dialog"
		aria-modal="true"
		aria-labelledby="ai-catatan-wali-title"
		tabindex="-1"
		onkeydown={(event) => {
			if (event.key === 'Escape') handleClose();
		}}
	>
		<div
			class="modal-box flex max-h-[90vh] w-full max-w-3xl flex-col rounded-2xl border border-slate-200/80 bg-white p-0 text-slate-900 shadow-2xl dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-100"
		>
			<header
				class="flex items-start justify-between gap-3 border-b border-slate-200 px-5 py-4 dark:border-zinc-800"
			>
				<div class="min-w-0">
					<h2
						id="ai-catatan-wali-title"
						class="flex items-center gap-2 text-base font-bold text-slate-900 dark:text-zinc-100"
					>
						<Icon name="sparkles" class="h-4.5 w-4.5 shrink-0 text-blue-600 dark:text-blue-400" />
						<span>Buat Catatan Wali Kelas dengan AI</span>
					</h2>
					<p class="mt-0.5 text-xs text-slate-600 dark:text-zinc-400">
						Draf personal per murid disusun dari rekap nilai, kehadiran, ekstrakurikuler, dan poin.
						Anda dapat menyunting semua teks sebelum menyimpan.
					</p>
				</div>
				<button
					type="button"
					class="inline-flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-xl text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 sm:h-8 sm:w-8 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
					onclick={handleClose}
					aria-label="Tutup dialog"
				>
					<Icon name="close" class="h-4 w-4" />
				</button>
			</header>

			<div class="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
				{#if statusLoading}
					<div class="flex items-center gap-2 text-xs text-slate-600 dark:text-zinc-400">
						<span class="loading loading-spinner loading-xs" aria-hidden="true"></span>
						<span>Memeriksa status konfigurasi AI...</span>
					</div>
				{:else if aiConfigured === false}
					<div
						role="alert"
						class="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-950 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200"
					>
						<Icon
							name="warning"
							class="mt-0.5 h-4 w-4 shrink-0 text-amber-700 dark:text-amber-400"
						/>
						<div class="space-y-1.5">
							<p class="font-semibold">Integrasi AI belum dikonfigurasi.</p>
							<p>
								{#if isAdmin}
									Atur kunci API terlebih dahulu di halaman Pengaturan agar seluruh guru dan wali
									kelas dapat memakai fitur ini.
								{:else}
									Minta admin sekolah untuk menambahkan kunci API pada menu Pengaturan bagian
									Integrasi AI.
								{/if}
							</p>
							{#if isAdmin}
								<a
									href="/pengaturan#ai-key"
									class="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-amber-900 px-3 text-xs font-semibold text-white transition-colors hover:bg-amber-950 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 dark:bg-amber-500 dark:text-zinc-950 dark:hover:bg-amber-400"
								>
									Buka Pengaturan AI
								</a>
							{/if}
						</div>
					</div>
				{/if}

				{#if errorMessage}
					<div
						role="alert"
						class="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-900 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-200"
					>
						<Icon name="error" class="mt-0.5 h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" />
						<span>{errorMessage}</span>
					</div>
				{/if}

				{#if rows.length === 0 && !generating}
					<div class="space-y-4">
						<fieldset class="space-y-2">
							<legend class="text-xs font-semibold text-slate-800 dark:text-zinc-200">
								Murid yang dibuatkan catatan
							</legend>
							<div class="grid grid-cols-1 gap-2 sm:grid-cols-2">
								<label
									class={`flex min-h-11 cursor-pointer items-start gap-2.5 rounded-xl border p-3 text-xs transition-colors ${
										scope === 'empty'
											? 'border-blue-600 bg-blue-50/70 dark:border-blue-500 dark:bg-blue-950/35'
											: 'border-[#7e8b9b] bg-white hover:bg-slate-50 dark:border-zinc-700 dark:bg-zinc-900 dark:hover:bg-zinc-800'
									}`}
								>
									<input
										type="radio"
										name="ai-catatan-scope"
										class="radio radio-sm radio-primary mt-0.5"
										value="empty"
										bind:group={scope}
										disabled={emptyMurid.length === 0}
									/>
									<div>
										<span class="block font-semibold text-slate-900 dark:text-zinc-100">
											Belum memiliki catatan ({emptyMurid.length} murid)
										</span>
										<span class="text-[11px] text-slate-600 dark:text-zinc-400">
											Catatan yang sudah Anda tulis tetap aman tidak berubah.
										</span>
									</div>
								</label>
								<label
									class={`flex min-h-11 cursor-pointer items-start gap-2.5 rounded-xl border p-3 text-xs transition-colors ${
										scope === 'all'
											? 'border-blue-600 bg-blue-50/70 dark:border-blue-500 dark:bg-blue-950/35'
											: 'border-[#7e8b9b] bg-white hover:bg-slate-50 dark:border-zinc-700 dark:bg-zinc-900 dark:hover:bg-zinc-800'
									}`}
								>
									<input
										type="radio"
										name="ai-catatan-scope"
										class="radio radio-sm radio-primary mt-0.5"
										value="all"
										bind:group={scope}
									/>
									<div>
										<span class="block font-semibold text-slate-900 dark:text-zinc-100">
											Semua murid di halaman ini ({muridList.length} murid)
										</span>
										<span class="text-[11px] text-slate-600 dark:text-zinc-400">
											Perbarui draf untuk seluruh daftar yang sedang tampil.
										</span>
									</div>
								</label>
							</div>
						</fieldset>

						<div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
							<div class="space-y-1.5">
								<label
									for="ai-catatan-gaya"
									class="block text-xs font-semibold text-slate-800 dark:text-zinc-200"
								>
									Gaya bahasa catatan
								</label>
								<div class="relative flex items-center">
									<select
										id="ai-catatan-gaya"
										bind:value={gaya}
										class="h-11 w-full appearance-none rounded-xl border border-[#7e8b9b] bg-white pr-8 pl-3 text-xs font-medium text-slate-900 focus-visible:border-blue-600 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 sm:h-9 dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100"
									>
										<option value="seimbang">Seimbang dan hangat (apresiasi + saran)</option>
										<option value="apresiatif">Apresiatif dan menyemangati</option>
										<option value="motivasi_khusus">Motivasi dan penguatan disiplin</option>
									</select>
									<span
										aria-hidden="true"
										class="pointer-events-none absolute right-2.5 flex items-center text-slate-500 dark:text-zinc-400"
									>
										<Icon name="down" class="h-3.5 w-3.5" />
									</span>
								</div>
							</div>

							<div class="space-y-1.5">
								<label
									for="ai-catatan-arahan"
									class="block text-xs font-semibold text-slate-800 dark:text-zinc-200"
								>
									Arahan tambahan (opsional)
								</label>
								<input
									id="ai-catatan-arahan"
									type="text"
									maxlength="240"
									bind:value={arahan}
									placeholder="Mis. Ingatkan persiapan PKL dan kedisiplinan"
									class="h-11 w-full rounded-xl border border-[#7e8b9b] bg-white px-3 text-xs text-slate-900 placeholder:text-slate-500 focus-visible:border-blue-600 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 sm:h-9 dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100 dark:placeholder:text-zinc-400"
								/>
							</div>
						</div>
					</div>
				{/if}

				{#if generating}
					<div
						class="space-y-2.5 rounded-xl border border-blue-200 bg-blue-50/75 p-4 dark:border-blue-900/60 dark:bg-blue-950/35"
					>
						<div class="flex items-center justify-between gap-2 text-xs">
							<span class="flex items-center gap-2 font-semibold text-blue-900 dark:text-blue-200">
								<span class="loading loading-spinner loading-xs" aria-hidden="true"></span>
								<span>Menyusun catatan {progressDone} dari {progressTotal} murid...</span>
							</span>
							<span class="font-semibold text-blue-800 tabular-nums dark:text-blue-300">
								{progressPct}%
							</span>
						</div>
						<div class="h-2 w-full overflow-hidden rounded-full bg-blue-200/80 dark:bg-zinc-800">
							<div
								class="h-full rounded-full bg-blue-600 transition-all"
								style={`width: ${Math.max(8, progressPct)}%`}
							></div>
						</div>
						<p class="text-[11px] text-blue-900/80 dark:text-blue-200/80">
							Diproses bertahap maksimal {CHUNK_SIZE} murid per panggilan agar tetap stabil.
						</p>
					</div>
				{/if}

				{#if rows.length > 0}
					<div class="space-y-3">
						<div class="flex flex-wrap items-center justify-between gap-2">
							<label
								class="inline-flex cursor-pointer items-center gap-2 text-xs font-semibold text-slate-800 dark:text-zinc-200"
							>
								<input
									type="checkbox"
									class="checkbox checkbox-sm"
									checked={allSelected}
									disabled={generating || saving}
									onchange={(e) => toggleAll(e.currentTarget.checked)}
								/>
								<span>Pilih semua ({selectedRows.length}/{rows.length} dipilih)</span>
							</label>
							{#if !generating}
								<button
									type="button"
									class="inline-flex min-h-9 cursor-pointer items-center gap-1.5 rounded-xl border border-[#7e8b9b] bg-white px-3 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800"
									onclick={() => {
										rows = [];
										errorMessage = '';
									}}
									disabled={saving}
								>
									Ubah Pengaturan
								</button>
							{/if}
						</div>

						<div class="space-y-2.5">
							{#each rows as row, idx (row.muridId)}
								{@const namaPeserta = formatNamaPeserta(row.nama)}
								<div
									class="rounded-xl border border-slate-200 bg-slate-50/70 p-3 dark:border-zinc-800 dark:bg-zinc-950/60"
								>
									<div class="mb-2 flex flex-wrap items-center justify-between gap-2">
										<label
											class="flex cursor-pointer items-center gap-2 text-xs font-semibold text-slate-900 dark:text-zinc-100"
										>
											<input
												type="checkbox"
												class="checkbox checkbox-sm"
												bind:checked={rows[idx].selected}
												disabled={saving}
											/>
											<span>{idx + 1}. {namaPeserta}</span>
										</label>
										<span
											class="rounded-md bg-white px-2 py-0.5 text-[11px] font-medium text-slate-600 ring-1 ring-slate-200 dark:bg-zinc-900 dark:text-zinc-300 dark:ring-zinc-700"
										>
											{row.ringkasanKonteks}
										</span>
									</div>
									<label for={`ai-catatan-input-${row.muridId}`} class="sr-only">
										Catatan untuk {namaPeserta}
									</label>
									<textarea
										id={`ai-catatan-input-${row.muridId}`}
										rows="3"
										bind:value={rows[idx].catatan}
										disabled={saving}
										class="w-full rounded-xl border border-[#7e8b9b] bg-white p-2.5 text-xs leading-relaxed text-slate-900 focus-visible:border-blue-600 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100"
									></textarea>
								</div>
							{/each}
						</div>
					</div>
				{/if}
			</div>

			<footer
				class="flex flex-col-reverse gap-2 border-t border-slate-200 px-5 py-3.5 sm:flex-row sm:items-center sm:justify-end dark:border-zinc-800"
			>
				{#if generating}
					<button
						type="button"
						class="inline-flex min-h-11 cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-rose-300 bg-rose-50 px-4 text-xs font-semibold text-rose-700 transition-colors hover:bg-rose-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 sm:min-h-9 dark:border-rose-900/60 dark:bg-rose-950/50 dark:text-rose-300"
						onclick={stopGenerating}
					>
						Hentikan
					</button>
				{:else if rows.length > 0}
					<button
						type="button"
						class="inline-flex min-h-11 cursor-pointer items-center justify-center rounded-xl border border-[#7e8b9b] bg-white px-4 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 sm:min-h-9 dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800"
						onclick={handleClose}
						disabled={saving}
					>
						Batal
					</button>
					<button
						type="button"
						class="inline-flex min-h-11 cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-blue-600 px-4 text-xs font-semibold text-white transition-colors hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:cursor-not-allowed disabled:opacity-50 sm:min-h-9"
						onclick={handleSave}
						disabled={saving || selectedRows.length === 0}
						aria-disabled={saving || selectedRows.length === 0}
						aria-busy={saving}
					>
						{#if saving}
							<span class="loading loading-spinner loading-xs" aria-hidden="true"></span>
							<span>Menyimpan...</span>
						{:else}
							<Icon name="save" class="h-3.5 w-3.5" />
							<span>Simpan {selectedRows.length} Catatan</span>
						{/if}
					</button>
				{:else}
					<button
						type="button"
						class="inline-flex min-h-11 cursor-pointer items-center justify-center rounded-xl border border-[#7e8b9b] bg-white px-4 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 sm:min-h-9 dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800"
						onclick={handleClose}
					>
						Batal
					</button>
					<button
						type="button"
						class="inline-flex min-h-11 cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-blue-600 px-4 text-xs font-semibold text-white transition-colors hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:cursor-not-allowed disabled:opacity-50 sm:min-h-9"
						onclick={handleGenerate}
						disabled={targetMurid.length === 0 || aiConfigured === false}
						aria-disabled={targetMurid.length === 0 || aiConfigured === false}
					>
						<Icon name="sparkles" class="h-3.5 w-3.5" />
						<span>Buat Catatan ({targetMurid.length} Murid)</span>
					</button>
				{/if}
			</footer>
		</div>
		<form method="dialog" class="modal-backdrop bg-transparent">
			<button
				type="submit"
				aria-label="Tutup dialog"
				onclick={(event) => {
					event.preventDefault();
					handleClose();
				}}
			>
				Tutup
			</button>
		</form>
	</div>
{/if}
