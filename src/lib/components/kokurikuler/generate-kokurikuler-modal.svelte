<script lang="ts">
	import Icon from '$lib/components/icon.svelte';
	import { toast } from '$lib/components/toast.svelte';
	import { profilPelajarPancasilaDimensions, type DimensiProfilLulusanKey } from '$lib/statics';

	type KelasOption = { id: number; nama: string; fase: string | null };

	type EditableItem = {
		kode: string;
		dimensi: DimensiProfilLulusanKey[];
		tujuan: string;
		selected: boolean;
	};

	let {
		open = $bindable(false),
		kelasId,
		kelasOptions = [],
		onSaved
	}: {
		open: boolean;
		kelasId: number | null;
		kelasOptions: KelasOption[];
		onSaved?: () => void | Promise<void>;
	} = $props();

	let statusLoading = $state(false);
	let aiConfigured = $state<boolean | null>(null);
	let isAdmin = $state(false);

	let selectedKelasId = $state<number>(0);
	let topik = $state('');
	let jumlah = $state(4);
	let prioritasDimensi = $state<DimensiProfilLulusanKey[]>([]);

	let generating = $state(false);
	let saving = $state(false);
	let errorMessage = $state('');
	let items = $state<EditableItem[]>([]);

	const effectiveKelasId = $derived(kelasId ?? selectedKelasId);
	const selectedItems = $derived(
		items.filter((it) => it.selected && it.kode.trim() && it.tujuan.trim() && it.dimensi.length > 0)
	);

	$effect(() => {
		if (!open) return;
		if (kelasId) {
			selectedKelasId = kelasId;
		} else if (!selectedKelasId && kelasOptions.length > 0) {
			selectedKelasId = kelasOptions[0].id;
		}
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
			// Ignore transient check failure.
		} finally {
			statusLoading = false;
		}
	}

	function handleClose() {
		if (generating || saving) return;
		open = false;
		errorMessage = '';
	}

	function togglePrioritas(key: DimensiProfilLulusanKey) {
		prioritasDimensi = prioritasDimensi.includes(key)
			? prioritasDimensi.filter((k) => k !== key)
			: [...prioritasDimensi, key];
	}

	function toggleItemDimensi(idx: number, key: DimensiProfilLulusanKey) {
		const current = items[idx].dimensi;
		const next = current.includes(key) ? current.filter((k) => k !== key) : [...current, key];
		items[idx].dimensi = next;
	}

	async function handleGenerate() {
		if (generating || !effectiveKelasId) return;
		generating = true;
		errorMessage = '';
		try {
			const resp = await fetch('/api/ai/kokurikuler', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({
					kelasId: effectiveKelasId,
					topik: topik.trim(),
					jumlah,
					dimensiPrioritas: prioritasDimensi
				})
			});
			const payload = await resp.json().catch(() => ({}));
			if (!resp.ok) {
				errorMessage =
					typeof payload?.message === 'string'
						? payload.message
						: 'Gagal menyusun kegiatan kokurikuler dengan AI.';
				return;
			}
			const list = Array.isArray(payload?.items) ? payload.items : [];
			items = list.map(
				(it: { kode?: string; dimensi?: DimensiProfilLulusanKey[]; tujuan?: string }) => ({
					kode: String(it.kode ?? ''),
					dimensi: Array.isArray(it.dimensi) ? [...it.dimensi] : [],
					tujuan: String(it.tujuan ?? ''),
					selected: true
				})
			);
			if (!items.length) {
				errorMessage = 'AI tidak menghasilkan kegiatan kokurikuler. Coba ulangi.';
			}
		} catch {
			errorMessage = 'Gagal menghubungi layanan AI.';
		} finally {
			generating = false;
		}
	}

	async function handleSave() {
		if (saving || !effectiveKelasId || selectedItems.length === 0) return;
		saving = true;
		errorMessage = '';
		try {
			const formData = new FormData();
			formData.append('kelasId', String(effectiveKelasId));
			formData.set(
				'items',
				JSON.stringify(
					selectedItems.map((it) => ({
						kode: it.kode.trim().toUpperCase(),
						dimensi: it.dimensi,
						tujuan: it.tujuan.trim()
					}))
				)
			);
			const resp = await fetch('?/bulkAdd', { method: 'POST', body: formData });
			const payload = await resp.json().catch(() => ({}));
			if (!resp.ok || payload?.type === 'failure') {
				errorMessage =
					typeof payload?.data?.fail === 'string'
						? payload.data.fail
						: 'Gagal menyimpan kegiatan kokurikuler.';
				return;
			}
			toast(`${selectedItems.length} kegiatan kokurikuler berhasil disimpan.`, 'success');
			items = [];
			open = false;
			await onSaved?.();
		} catch {
			errorMessage = 'Gagal terhubung ke server saat menyimpan data.';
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
		aria-labelledby="ai-kokurikuler-title"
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
						id="ai-kokurikuler-title"
						class="flex items-center gap-2 text-base font-bold text-slate-900 dark:text-zinc-100"
					>
						<Icon name="sparkles" class="h-4.5 w-4.5 shrink-0 text-blue-600 dark:text-blue-400" />
						<span>Buat Kegiatan Kokurikuler (8 DPL) dengan AI</span>
					</h2>
					<p class="mt-0.5 text-xs text-slate-600 dark:text-zinc-400">
						Susun kode, dimensi profil lulusan, dan kegiatan kokurikuler sesuai kelas serta jurusan.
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
									Atur kunci API terlebih dahulu di halaman Pengaturan bagian Integrasi AI.
								{:else}
									Hubungi admin sekolah untuk mengaktifkan kunci API di Pengaturan.
								{/if}
							</p>
							{#if isAdmin}
								<a
									href="/pengaturan#ai-key"
									class="inline-flex min-h-9 items-center rounded-lg bg-amber-900 px-3 text-xs font-semibold text-white hover:bg-amber-950 dark:bg-amber-500 dark:text-zinc-950"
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

				{#if items.length === 0}
					<div class="space-y-4">
						<div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
							{#if !kelasId}
								<div class="space-y-1.5">
									<label
										for="ai-koku-kelas"
										class="block text-xs font-semibold text-slate-800 dark:text-zinc-200"
									>
										Kelas tujuan
									</label>
									<div class="relative flex items-center">
										<select
											id="ai-koku-kelas"
											bind:value={selectedKelasId}
											disabled={generating}
											class="h-11 w-full appearance-none rounded-xl border border-[#7e8b9b] bg-white pr-8 pl-3 text-xs font-medium text-slate-900 focus-visible:border-blue-600 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 sm:h-9 dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100"
										>
											{#each kelasOptions as kelas (kelas.id)}
												<option value={kelas.id}>
													{kelas.nama}{kelas.fase ? ` (${kelas.fase})` : ''}
												</option>
											{/each}
										</select>
										<span
											aria-hidden="true"
											class="pointer-events-none absolute right-2.5 flex items-center text-slate-500 dark:text-zinc-400"
										>
											<Icon name="down" class="h-3.5 w-3.5" />
										</span>
									</div>
								</div>
							{/if}

							<div class="space-y-1.5">
								<label
									for="ai-koku-jumlah"
									class="block text-xs font-semibold text-slate-800 dark:text-zinc-200"
								>
									Jumlah kegiatan
								</label>
								<div class="relative flex items-center">
									<select
										id="ai-koku-jumlah"
										bind:value={jumlah}
										disabled={generating}
										class="h-11 w-full appearance-none rounded-xl border border-[#7e8b9b] bg-white pr-8 pl-3 text-xs font-medium text-slate-900 focus-visible:border-blue-600 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 sm:h-9 dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100"
									>
										{#each [2, 3, 4, 5, 6] as n (n)}
											<option value={n}>{n} kegiatan kokurikuler</option>
										{/each}
									</select>
									<span
										aria-hidden="true"
										class="pointer-events-none absolute right-2.5 flex items-center text-slate-500 dark:text-zinc-400"
									>
										<Icon name="down" class="h-3.5 w-3.5" />
									</span>
								</div>
							</div>
						</div>

						<div class="space-y-1.5">
							<label
								for="ai-koku-topik"
								class="block text-xs font-semibold text-slate-800 dark:text-zinc-200"
							>
								Tema atau fokus kegiatan (opsional)
							</label>
							<input
								id="ai-koku-topik"
								type="text"
								maxlength="240"
								bind:value={topik}
								disabled={generating}
								placeholder="Mis. Kewirausahaan digital, budaya kerja 5R, atau peduli lingkungan sekolah"
								class="h-11 w-full rounded-xl border border-[#7e8b9b] bg-white px-3 text-xs text-slate-900 placeholder:text-slate-500 focus-visible:border-blue-600 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 sm:h-9 dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100 dark:placeholder:text-zinc-400"
							/>
						</div>

						<fieldset class="space-y-2">
							<legend class="text-xs font-semibold text-slate-800 dark:text-zinc-200">
								Prioritas 8 DPL (opsional, kosongkan agar AI memilih otomatis)
							</legend>
							<div class="flex flex-wrap gap-1.5">
								{#each profilPelajarPancasilaDimensions as dim (dim.key)}
									{@const active = prioritasDimensi.includes(dim.key)}
									<button
										type="button"
										onclick={() => togglePrioritas(dim.key)}
										disabled={generating}
										class={`min-h-9 cursor-pointer rounded-xl border px-3 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 ${
											active
												? 'border-blue-600 bg-blue-600 text-white'
												: 'border-[#7e8b9b] bg-white text-slate-800 hover:bg-slate-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800'
										}`}
									>
										{dim.label}
									</button>
								{/each}
							</div>
						</fieldset>
					</div>
				{:else}
					<div class="space-y-3">
						<div class="flex flex-wrap items-center justify-between gap-2">
							<p class="text-xs font-semibold text-slate-800 dark:text-zinc-200">
								Pratinjau hasil ({selectedItems.length}/{items.length} siap disimpan)
							</p>
							<button
								type="button"
								class="inline-flex min-h-9 cursor-pointer items-center rounded-xl border border-[#7e8b9b] bg-white px-3 text-xs font-semibold text-slate-800 hover:bg-slate-50 dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800"
								onclick={() => (items = [])}
								disabled={saving}
							>
								Atur Ulang
							</button>
						</div>

						{#each items as item, idx (idx)}
							<div
								class="space-y-2.5 rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 dark:border-zinc-800 dark:bg-zinc-950/60"
							>
								<div class="flex flex-wrap items-center gap-2.5">
									<input
										type="checkbox"
										class="checkbox checkbox-sm"
										aria-label={`Pilih kegiatan ${idx + 1}`}
										bind:checked={items[idx].selected}
										disabled={saving}
									/>
									<div class="w-32">
										<label for={`ai-koku-kode-${idx}`} class="sr-only">Kode kegiatan</label>
										<input
											id={`ai-koku-kode-${idx}`}
											type="text"
											bind:value={items[idx].kode}
											disabled={saving}
											placeholder="Kode"
											class="h-9 w-full rounded-lg border border-[#7e8b9b] bg-white px-2.5 font-mono text-xs font-semibold uppercase text-slate-900 focus-visible:border-blue-600 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100"
										/>
									</div>
									<span class="text-[11px] text-slate-600 dark:text-zinc-400">
										Pilih minimal 1 dimensi DPL
									</span>
								</div>

								<div class="flex flex-wrap gap-1.5">
									{#each profilPelajarPancasilaDimensions as dim (dim.key)}
										{@const checked = item.dimensi.includes(dim.key)}
										<button
											type="button"
											onclick={() => toggleItemDimensi(idx, dim.key)}
											disabled={saving}
											class={`min-h-8 cursor-pointer rounded-lg border px-2.5 text-[11px] font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 ${
												checked
													? 'border-blue-600 bg-blue-50 text-blue-800 dark:border-blue-500 dark:bg-blue-950/60 dark:text-blue-200'
													: 'border-slate-300 bg-white text-slate-600 hover:bg-slate-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800'
											}`}
										>
											{dim.label}
										</button>
									{/each}
								</div>

								<div>
									<label for={`ai-koku-tujuan-${idx}`} class="sr-only">
										Deskripsi kegiatan kokurikuler {idx + 1}
									</label>
									<textarea
										id={`ai-koku-tujuan-${idx}`}
										rows="2"
										bind:value={items[idx].tujuan}
										disabled={saving}
										class="w-full rounded-xl border border-[#7e8b9b] bg-white p-2.5 text-xs text-slate-900 focus-visible:border-blue-600 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100"
									></textarea>
								</div>
							</div>
						{/each}
					</div>
				{/if}
			</div>

			<footer
				class="flex flex-col-reverse gap-2 border-t border-slate-200 px-5 py-3.5 sm:flex-row sm:items-center sm:justify-end dark:border-zinc-800"
			>
				<button
					type="button"
					class="inline-flex min-h-11 cursor-pointer items-center justify-center rounded-xl border border-[#7e8b9b] bg-white px-4 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 sm:min-h-9 dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800"
					onclick={handleClose}
					disabled={generating || saving}
				>
					Batal
				</button>
				{#if items.length > 0}
					<button
						type="button"
						class="inline-flex min-h-11 cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-blue-600 px-4 text-xs font-semibold text-white transition-colors hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:cursor-not-allowed disabled:opacity-50 sm:min-h-9"
						onclick={handleSave}
						disabled={saving || selectedItems.length === 0}
						aria-disabled={saving || selectedItems.length === 0}
						aria-busy={saving}
					>
						{#if saving}
							<span class="loading loading-spinner loading-xs" aria-hidden="true"></span>
							<span>Menyimpan...</span>
						{:else}
							<Icon name="save" class="h-3.5 w-3.5" />
							<span>Simpan {selectedItems.length} Kegiatan</span>
						{/if}
					</button>
				{:else}
					<button
						type="button"
						class="inline-flex min-h-11 cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-blue-600 px-4 text-xs font-semibold text-white transition-colors hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:cursor-not-allowed disabled:opacity-50 sm:min-h-9"
						onclick={handleGenerate}
						disabled={generating || !effectiveKelasId || aiConfigured === false}
						aria-disabled={generating || !effectiveKelasId || aiConfigured === false}
						aria-busy={generating}
					>
						{#if generating}
							<span class="loading loading-spinner loading-xs" aria-hidden="true"></span>
							<span>Menyusun kegiatan...</span>
						{:else}
							<Icon name="sparkles" class="h-3.5 w-3.5" />
							<span>Buat dengan AI</span>
						{/if}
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
