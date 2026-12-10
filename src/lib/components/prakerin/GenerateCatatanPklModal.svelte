<script lang="ts">
	import Icon from '$lib/components/icon.svelte';
	import { toast } from '$lib/components/toast.svelte';

	type StudentInput = {
		muridId: number;
		nama: string;
		scores: Array<{ tujuanId: number; skor: number | null }>;
	};

	export type GeneratedPklResult = {
		muridId: number;
		deskripsiByTujuan: Record<number, string>;
		catatanUmum: string;
	};

	let {
		open = $bindable(false),
		kelompokId,
		students,
		onApply
	}: {
		open: boolean;
		kelompokId: number;
		students: StudentInput[];
		onApply: (items: GeneratedPklResult[], overwrite: boolean) => void;
	} = $props();

	const CHUNK_SIZE = 6;

	let statusLoading = $state(false);
	let aiConfigured = $state<boolean | null>(null);
	let isAdmin = $state(false);

	let overwriteExisting = $state(false);
	let generating = $state(false);
	let progressDone = $state(0);
	let progressTotal = $state(0);
	let errorMessage = $state('');
	let abortController: AbortController | null = null;

	const eligibleStudents = $derived(students.filter((s) => s.scores.some((sc) => sc.skor != null)));
	const progressPct = $derived(
		progressTotal > 0 ? Math.min(100, Math.round((progressDone / progressTotal) * 100)) : 0
	);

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
			// Ignore transient check error.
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
		open = false;
		errorMessage = '';
	}

	async function handleGenerate() {
		if (generating || eligibleStudents.length === 0) return;
		generating = true;
		errorMessage = '';
		progressDone = 0;
		progressTotal = eligibleStudents.length;
		abortController = new AbortController();

		const collected: GeneratedPklResult[] = [];
		try {
			for (let offset = 0; offset < eligibleStudents.length; offset += CHUNK_SIZE) {
				if (abortController.signal.aborted) break;
				const slice = eligibleStudents.slice(offset, offset + CHUNK_SIZE);
				const resp = await fetch('/api/ai/prakerin-catatan', {
					method: 'POST',
					headers: { 'content-type': 'application/json' },
					signal: abortController.signal,
					body: JSON.stringify({
						kelompokId,
						students: slice
					})
				});
				const payload = await resp.json().catch(() => ({}));
				if (!resp.ok) {
					throw new Error(
						typeof payload?.message === 'string' && payload.message.trim()
							? payload.message
							: 'Gagal menyusun deskripsi PKL dengan AI.'
					);
				}
				const items = Array.isArray(payload?.items) ? (payload.items as GeneratedPklResult[]) : [];
				collected.push(...items);
				progressDone = Math.min(eligibleStudents.length, offset + slice.length);
			}

			if (collected.length > 0) {
				onApply(collected, overwriteExisting);
				toast(
					`Draf deskripsi dan catatan AI diterapkan ke ${collected.length} murid. Periksa lalu klik Simpan Nilai.`,
					'success'
				);
				open = false;
			} else if (!abortController.signal.aborted) {
				errorMessage = 'AI tidak mengembalikan deskripsi. Coba ulangi.';
			}
		} catch (err) {
			if (err instanceof Error && err.name === 'AbortError') {
				if (collected.length > 0) {
					onApply(collected, overwriteExisting);
					toast(`Proses dihentikan; ${collected.length} draf murid sudah diterapkan.`, 'info');
					open = false;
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
</script>

{#if open}
	<div
		class="modal modal-open bg-slate-950/50 backdrop-blur-[2px]"
		role="dialog"
		aria-modal="true"
		aria-labelledby="ai-pkl-catatan-title"
		tabindex="-1"
		onkeydown={(event) => {
			if (event.key === 'Escape') handleClose();
		}}
	>
		<div
			class="modal-box flex max-h-[85vh] w-full max-w-lg flex-col rounded-2xl border border-slate-200/80 bg-white p-0 text-slate-900 shadow-2xl dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-100"
		>
			<header
				class="flex items-start justify-between gap-3 border-b border-slate-200 px-5 py-4 dark:border-zinc-800"
			>
				<div class="min-w-0">
					<h2
						id="ai-pkl-catatan-title"
						class="flex items-center gap-2 text-base font-bold text-slate-900 dark:text-zinc-100"
					>
						<Icon name="sparkles" class="h-4.5 w-4.5 shrink-0 text-blue-600 dark:text-blue-400" />
						<span>Susun Deskripsi &amp; Catatan PKL dengan AI</span>
					</h2>
					<p class="mt-0.5 text-xs text-slate-600 dark:text-zinc-400">
						AI membaca skor (0-100) yang sudah Anda isi untuk menyusun deskripsi capaian tiap tujuan
						serta catatan pembimbing.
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

			<div class="space-y-4 px-5 py-4 text-xs">
				{#if statusLoading}
					<div class="flex items-center gap-2 text-slate-600 dark:text-zinc-400">
						<span class="loading loading-spinner loading-xs" aria-hidden="true"></span>
						<span>Memeriksa status konfigurasi AI...</span>
					</div>
				{:else if aiConfigured === false}
					<div
						role="alert"
						class="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-amber-950 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200"
					>
						<Icon
							name="warning"
							class="mt-0.5 h-4 w-4 shrink-0 text-amber-700 dark:text-amber-400"
						/>
						<div class="space-y-1.5">
							<p class="font-semibold">Integrasi AI belum dikonfigurasi.</p>
							<p>
								{#if isAdmin}
									Atur kunci API terlebih dahulu di menu Pengaturan bagian Integrasi AI.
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
						class="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-rose-900 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-200"
					>
						<Icon name="error" class="mt-0.5 h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" />
						<span>{errorMessage}</span>
					</div>
				{/if}

				{#if eligibleStudents.length === 0}
					<div
						class="rounded-xl border border-amber-200 bg-amber-50/80 p-3.5 text-amber-950 dark:border-amber-900/60 dark:bg-amber-950/35 dark:text-amber-200"
					>
						Belum ada murid dengan nilai skor (0-100). Masukkan angka skor minimal untuk satu aspek
						terlebih dahulu agar AI dapat menyusun deskripsi yang akurat.
					</div>
				{:else if generating}
					<div
						class="space-y-2.5 rounded-xl border border-blue-200 bg-blue-50/75 p-4 dark:border-blue-900/60 dark:bg-blue-950/35"
					>
						<div class="flex items-center justify-between gap-2">
							<span class="flex items-center gap-2 font-semibold text-blue-900 dark:text-blue-200">
								<span class="loading loading-spinner loading-xs" aria-hidden="true"></span>
								<span>Menyusun draf {progressDone} dari {progressTotal} murid...</span>
							</span>
							<span class="font-semibold text-blue-800 tabular-nums dark:text-blue-300">
								{progressPct}%
							</span>
						</div>
						<div class="h-2 w-full overflow-hidden rounded-full bg-blue-200/80 dark:bg-zinc-800">
							<div
								class="h-full rounded-full bg-blue-600 transition-all"
								style={`width: ${Math.max(10, progressPct)}%`}
							></div>
						</div>
					</div>
				{:else}
					<div
						class="rounded-xl border border-slate-200 bg-slate-50/80 p-3.5 text-slate-700 dark:border-zinc-800 dark:bg-zinc-950/60 dark:text-zinc-300"
					>
						Ditemukan <strong class="text-slate-900 dark:text-zinc-100"
							>{eligibleStudents.length} murid</strong
						>
						yang sudah memiliki skor nilai. Hasil AI akan langsung dimasukkan ke kolom formulir agar
						bisa Anda tinjau sebelum menekan <strong>Simpan Nilai</strong>.
					</div>

					<label class="flex cursor-pointer items-start gap-2.5 text-slate-800 dark:text-zinc-200">
						<input
							type="checkbox"
							class="checkbox checkbox-sm mt-0.5"
							bind:checked={overwriteExisting}
						/>
						<span>
							<strong class="block font-semibold">Perbarui juga kolom yang sudah terisi</strong>
							<span class="text-[11px] text-slate-600 dark:text-zinc-400">
								Jika tidak dicentang, AI hanya mengisi deskripsi dan catatan yang masih kosong.
							</span>
						</span>
					</label>
				{/if}
			</div>

			<footer
				class="flex flex-col-reverse gap-2 border-t border-slate-200 px-5 py-3.5 sm:flex-row sm:items-center sm:justify-end dark:border-zinc-800"
			>
				{#if generating}
					<button
						type="button"
						class="inline-flex min-h-11 cursor-pointer items-center justify-center rounded-xl border border-rose-300 bg-rose-50 px-4 text-xs font-semibold text-rose-700 hover:bg-rose-100 sm:min-h-9 dark:border-rose-900/60 dark:bg-rose-950/50 dark:text-rose-300"
						onclick={() => abortController?.abort()}
					>
						Hentikan
					</button>
				{:else}
					<button
						type="button"
						class="inline-flex min-h-11 cursor-pointer items-center justify-center rounded-xl border border-[#7e8b9b] bg-white px-4 text-xs font-semibold text-slate-800 hover:bg-slate-50 sm:min-h-9 dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800"
						onclick={handleClose}
					>
						Batal
					</button>
					<button
						type="button"
						class="inline-flex min-h-11 cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-blue-600 px-4 text-xs font-semibold text-white transition-colors hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:cursor-not-allowed disabled:opacity-50 sm:min-h-9"
						onclick={handleGenerate}
						disabled={eligibleStudents.length === 0 || aiConfigured === false}
						aria-disabled={eligibleStudents.length === 0 || aiConfigured === false}
					>
						<Icon name="sparkles" class="h-3.5 w-3.5" />
						<span>Susun Draf ({eligibleStudents.length} Murid)</span>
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
