<script lang="ts">
	import Icon from '$lib/components/icon.svelte';
	import { toast } from '$lib/components/toast.svelte';

	type DraftRow = {
		deskripsi: string;
		selected: boolean;
	};

	let {
		open = $bindable(false),
		ekstrakurikulerId,
		ekstrakurikulerNama,
		onSaved
	}: {
		open: boolean;
		ekstrakurikulerId: number;
		ekstrakurikulerNama: string;
		onSaved?: () => void | Promise<void>;
	} = $props();

	let statusLoading = $state(false);
	let aiConfigured = $state<boolean | null>(null);
	let isAdmin = $state(false);

	let fokus = $state('');
	let jumlah = $state(5);
	let generating = $state(false);
	let saving = $state(false);
	let errorMessage = $state('');
	let rows = $state<DraftRow[]>([]);

	const selectedRows = $derived(rows.filter((r) => r.selected && r.deskripsi.trim().length > 0));

	$effect(() => {
		if (!open) return;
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

	async function handleGenerate() {
		if (generating) return;
		generating = true;
		errorMessage = '';
		try {
			const resp = await fetch('/api/ai/ekstrakurikuler-tp', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({
					ekstrakurikulerId,
					fokus: fokus.trim(),
					jumlah
				})
			});
			const payload = await resp.json().catch(() => ({}));
			if (!resp.ok) {
				errorMessage =
					typeof payload?.message === 'string'
						? payload.message
						: 'Gagal menyusun tujuan ekstrakurikuler dengan AI.';
				return;
			}
			const items = Array.isArray(payload?.items) ? payload.items : [];
			rows = items.map((text: unknown) => ({ deskripsi: String(text ?? ''), selected: true }));
			if (!rows.length) {
				errorMessage = 'AI tidak mengembalikan tujuan ekstrakurikuler. Coba jalankan ulang.';
			}
		} catch {
			errorMessage = 'Gagal menghubungi layanan AI.';
		} finally {
			generating = false;
		}
	}

	async function handleSave() {
		if (saving || selectedRows.length === 0) return;
		saving = true;
		errorMessage = '';
		try {
			const formData = new FormData();
			formData.set('ekstrakurikulerId', String(ekstrakurikulerId));
			formData.set('items', JSON.stringify(selectedRows.map((r) => r.deskripsi.trim())));
			const resp = await fetch('?/bulkCreate', { method: 'POST', body: formData });
			const payload = await resp.json().catch(() => ({}));
			if (!resp.ok || payload?.type === 'failure') {
				errorMessage =
					typeof payload?.data?.fail === 'string'
						? payload.data.fail
						: 'Gagal menyimpan tujuan ekstrakurikuler.';
				return;
			}
			toast(`${selectedRows.length} tujuan ekstrakurikuler berhasil ditambahkan.`, 'success');
			rows = [];
			open = false;
			await onSaved?.();
		} catch {
			errorMessage = 'Gagal terhubung ke server saat menyimpan tujuan.';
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
		aria-labelledby="ai-ekstra-tp-title"
		tabindex="-1"
		onkeydown={(event) => {
			if (event.key === 'Escape') handleClose();
		}}
	>
		<div
			class="modal-box flex max-h-[90vh] w-full max-w-2xl flex-col rounded-2xl border border-slate-200/80 bg-white p-0 text-slate-900 shadow-2xl dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-100"
		>
			<header
				class="flex items-start justify-between gap-3 border-b border-slate-200 px-5 py-4 dark:border-zinc-800"
			>
				<div class="min-w-0">
					<h2
						id="ai-ekstra-tp-title"
						class="flex items-center gap-2 text-base font-bold text-slate-900 dark:text-zinc-100"
					>
						<Icon name="sparkles" class="h-4.5 w-4.5 shrink-0 text-blue-600 dark:text-blue-400" />
						<span>Buat Tujuan Ekstrakurikuler dengan AI</span>
					</h2>
					<p class="mt-0.5 text-xs text-slate-600 dark:text-zinc-400">
						Ekstrakurikuler: <strong class="text-slate-900 dark:text-zinc-100"
							>{ekstrakurikulerNama}</strong
						>. Format frasa langsung selaras dengan deskripsi rapor.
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

				{#if rows.length === 0}
					<div class="space-y-3.5">
						<div class="space-y-1.5">
							<label
								for="ai-ekstra-jumlah"
								class="block text-xs font-semibold text-slate-800 dark:text-zinc-200"
							>
								Jumlah tujuan pembelajaran
							</label>
							<div class="relative flex items-center sm:w-56">
								<select
									id="ai-ekstra-jumlah"
									bind:value={jumlah}
									disabled={generating}
									class="h-11 w-full appearance-none rounded-xl border border-[#7e8b9b] bg-white pr-8 pl-3 text-xs font-medium text-slate-900 focus-visible:border-blue-600 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 sm:h-9 dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100"
								>
									{#each [3, 4, 5, 6, 8] as n (n)}
										<option value={n}>{n} tujuan pembelajaran</option>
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

						<div class="space-y-1.5">
							<label
								for="ai-ekstra-fokus"
								class="block text-xs font-semibold text-slate-800 dark:text-zinc-200"
							>
								Fokus materi atau target latihan (opsional)
							</label>
							<textarea
								id="ai-ekstra-fokus"
								rows="2"
								maxlength="240"
								bind:value={fokus}
								disabled={generating}
								placeholder="Mis. Teknik dasar, kekompakan tim, persiapan lomba tingkat kabupaten"
								class="w-full rounded-xl border border-[#7e8b9b] bg-white p-2.5 text-xs text-slate-900 placeholder:text-slate-500 focus-visible:border-blue-600 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100 dark:placeholder:text-zinc-400"
							></textarea>
						</div>
					</div>
				{:else}
					<div class="space-y-3">
						<div class="flex flex-wrap items-center justify-between gap-2">
							<p class="text-xs font-semibold text-slate-800 dark:text-zinc-200">
								Pratinjau tujuan ({selectedRows.length}/{rows.length} dipilih)
							</p>
							<button
								type="button"
								class="inline-flex min-h-9 cursor-pointer items-center rounded-xl border border-[#7e8b9b] bg-white px-3 text-xs font-semibold text-slate-800 hover:bg-slate-50 dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800"
								onclick={() => (rows = [])}
								disabled={saving}
							>
								Buat Ulang
							</button>
						</div>

						<div class="space-y-2">
							{#each rows as row, idx (idx)}
								<div
									class="flex items-start gap-2.5 rounded-xl border border-slate-200 bg-slate-50/70 p-3 dark:border-zinc-800 dark:bg-zinc-950/60"
								>
									<input
										type="checkbox"
										class="checkbox checkbox-sm mt-1"
										aria-label={`Pilih tujuan ${idx + 1}`}
										bind:checked={rows[idx].selected}
										disabled={saving}
									/>
									<div class="min-w-0 flex-1">
										<label for={`ai-ekstra-tp-${idx}`} class="sr-only">
											Tujuan ekstrakurikuler {idx + 1}
										</label>
										<textarea
											id={`ai-ekstra-tp-${idx}`}
											rows="2"
											bind:value={rows[idx].deskripsi}
											disabled={saving}
											class="w-full rounded-xl border border-[#7e8b9b] bg-white p-2 text-xs text-slate-900 focus-visible:border-blue-600 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100"
										></textarea>
										<p class="mt-1 text-[11px] text-slate-600 dark:text-zinc-400">
											Contoh di rapor: "Ananda [Nama] sangat baik dalam {row.deskripsi.trim() ||
												'...'}."
										</p>
									</div>
								</div>
							{/each}
						</div>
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
				{#if rows.length > 0}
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
							<span>Simpan {selectedRows.length} Tujuan</span>
						{/if}
					</button>
				{:else}
					<button
						type="button"
						class="inline-flex min-h-11 cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-blue-600 px-4 text-xs font-semibold text-white transition-colors hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:cursor-not-allowed disabled:opacity-50 sm:min-h-9"
						onclick={handleGenerate}
						disabled={generating || aiConfigured === false}
						aria-disabled={generating || aiConfigured === false}
						aria-busy={generating}
					>
						{#if generating}
							<span class="loading loading-spinner loading-xs" aria-hidden="true"></span>
							<span>Menyusun tujuan...</span>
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
