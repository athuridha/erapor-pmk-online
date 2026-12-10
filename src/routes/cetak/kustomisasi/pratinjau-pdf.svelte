<script lang="ts">
	import type { PDFDocumentLoadingTask, PDFDocumentProxy, RenderTask } from 'pdfjs-dist';
	import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
	import Icon from '$lib/components/icon.svelte';

	let {
		file,
		busy,
		filename,
		documentKey
	}: { file: Blob | null; busy: boolean; filename: string; documentKey: string } = $props();

	let pdf = $state.raw<PDFDocumentProxy | null>(null);
	let downloadUrl = $state('');
	let pageNumber = $state(1);
	let zoom = $state(0);
	let width = $state(0);
	let height = $state(0);
	let canvas = $state<HTMLCanvasElement>();
	let scroller = $state<HTMLDivElement>();
	let loading = $state(false);
	let renderError = $state(false);

	$effect(() => {
		void documentKey;
		pageNumber = 1;
		zoom = 0;
	});

	$effect(() => {
		const current = file;
		pdf = null;
		renderError = false;
		if (!current) {
			downloadUrl = '';
			loading = false;
			return;
		}

		const url = URL.createObjectURL(current);
		downloadUrl = url;
		loading = true;
		let cancelled = false;
		let task: PDFDocumentLoadingTask | undefined;

		async function load() {
			try {
				const [library, buffer] = await Promise.all([
					import('pdfjs-dist/legacy/build/pdf.mjs'),
					current!.arrayBuffer()
				]);
				if (cancelled) return;
				library.GlobalWorkerOptions.workerSrc = workerUrl;
				task = library.getDocument({ data: buffer, useWasm: false });
				const document = await task.promise;
				if (!cancelled) pdf = document;
			} catch (error) {
				if (cancelled) return;
				renderError = true;
				loading = false;
				console.error('Unable to open print preview PDF', error);
			}
		}

		void load();
		return () => {
			cancelled = true;
			URL.revokeObjectURL(url);
			void task?.destroy().catch(() => {});
		};
	});

	$effect(() => {
		const document = pdf;
		const target = canvas;
		const availableWidth = width - 24;
		const availableHeight = height - 24;
		const scale = zoom;
		if (!document || !target || availableWidth <= 0 || availableHeight <= 0) return;
		const number = Math.min(pageNumber, document.numPages);

		let cancelled = false;
		let renderTask: RenderTask | undefined;
		loading = true;
		renderError = false;

		async function draw() {
			try {
				const page = await document!.getPage(number);
				if (cancelled) return;
				const natural = page.getViewport({ scale: 1 });
				const widthScale = availableWidth / natural.width;
				const cssScale = scale
					? widthScale * scale
					: Math.min(widthScale, availableHeight / natural.height);
				const viewport = page.getViewport({ scale: cssScale });
				const density = Math.min(window.devicePixelRatio || 1, 2, 2500 / viewport.width);
				target!.width = Math.ceil(viewport.width * density);
				target!.height = Math.ceil(viewport.height * density);
				target!.style.width = `${viewport.width}px`;
				target!.style.height = `${viewport.height}px`;
				renderTask = page.render({
					canvas: target!,
					viewport,
					transform: [density, 0, 0, density, 0, 0]
				});
				await renderTask.promise;
			} catch (error) {
				if (cancelled) return;
				renderError = true;
				console.error('Unable to render print preview page', error);
			} finally {
				if (!cancelled) loading = false;
			}
		}

		void draw();
		return () => {
			cancelled = true;
			renderTask?.cancel();
		};
	});

	const currentPage = $derived(pdf ? Math.min(pageNumber, pdf.numPages) : 1);
	const buttonClass =
		'inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg text-slate-700 hover:bg-slate-100 disabled:opacity-40 dark:text-zinc-200 dark:hover:bg-zinc-800';

	function goTo(page: number) {
		pageNumber = page;
		scroller?.scrollTo(0, 0);
	}
</script>

<div class="overflow-hidden rounded-xl border border-slate-200 dark:border-zinc-700">
	<div
		class="flex flex-wrap items-center justify-between gap-1 border-b border-slate-200 bg-white px-1.5 text-sm dark:border-zinc-700 dark:bg-zinc-900"
	>
		<div class="flex items-center">
			<button
				type="button"
				class={buttonClass}
				aria-label="Halaman sebelumnya"
				disabled={!pdf || currentPage <= 1}
				onclick={() => goTo(currentPage - 1)}
			>
				<span class="rotate-180" aria-hidden="true"><Icon name="right" class="h-4 w-4" /></span>
			</button>
			<span
				class="min-w-10 text-center text-xs tabular-nums"
				aria-live="polite"
				aria-label="Halaman"
			>
				{pdf ? `${currentPage} / ${pdf.numPages}` : '–'}
			</span>
			<button
				type="button"
				class={buttonClass}
				aria-label="Halaman berikutnya"
				disabled={!pdf || currentPage >= pdf.numPages}
				onclick={() => goTo(currentPage + 1)}
			>
				<span aria-hidden="true"><Icon name="right" class="h-4 w-4" /></span>
			</button>
		</div>
		<div class="flex items-center gap-0.5">
			<label class="flex items-center">
				<span class="sr-only">Perbesaran</span>
				<select
					class="min-h-11 rounded-lg bg-transparent px-1 text-xs font-medium dark:bg-zinc-900"
					bind:value={zoom}
					disabled={!pdf}
				>
					<option value={0}>Muat halaman</option>
					<option value={1}>Muat lebar</option>
					<option value={1.25}>125%</option>
					<option value={1.5}>150%</option>
					<option value={2}>200%</option>
				</select>
			</label>
			{#if downloadUrl && !busy}
				<a
					href={downloadUrl}
					download={filename}
					class={buttonClass}
					aria-label="Unduh PDF"
					title="Unduh PDF"
				>
					<span aria-hidden="true"><Icon name="download" class="h-4 w-4" /></span>
				</a>
			{:else}
				<button type="button" class={buttonClass} disabled aria-label="Unduh PDF">
					<span aria-hidden="true"><Icon name="download" class="h-4 w-4" /></span>
				</button>
			{/if}
		</div>
	</div>
	<div
		bind:this={scroller}
		bind:clientWidth={width}
		bind:clientHeight={height}
		class="relative h-[min(58dvh,44rem)] min-h-64 overflow-auto overscroll-contain bg-slate-200 p-3 xl:h-[min(65dvh,50rem)] dark:bg-zinc-800"
		aria-busy={busy || loading}
	>
		{#if renderError}
			<p
				class="mx-auto max-w-sm pt-12 text-center text-sm text-slate-700 dark:text-zinc-200"
				role="status"
			>
				PDF gagal ditampilkan di sini. Unduh PDF untuk membukanya.
			</p>
		{/if}
		<canvas
			bind:this={canvas}
			aria-label={`Pratinjau halaman ${currentPage}`}
			class="mx-auto block max-w-none bg-white shadow-md"
			class:hidden={!pdf || renderError}
		></canvas>
		{#if busy || loading}
			<div class="pointer-events-none sticky bottom-2 mt-2 flex justify-center" role="status">
				<span
					class="rounded-full border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 shadow-sm dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-200"
					>Menyiapkan PDF…</span
				>
			</div>
		{/if}
	</div>
</div>
