<script lang="ts">
	import FormEnhance from '$lib/components/form-enhance.svelte';
	import Icon from '$lib/components/icon.svelte';
	import type { CustomDocumentStyle } from '$lib/server/cetak/customization';

	let {
		settings = $bindable(),
		image,
		personal,
		ownImage,
		busy = $bindable(),
		disabled,
		onSaved
	}: {
		settings: CustomDocumentStyle;
		image?: string;
		personal: boolean;
		ownImage: boolean;
		busy: boolean;
		disabled: boolean;
		onSaved: () => void;
	} = $props();

	let files = $state<FileList>();
	let candidate = $state('');
	let error = $state('');
	const active = $derived(Boolean(image && settings.kopSource === 'custom'));
	const selected = $derived(files?.[0]);
	const inherited = $derived(personal && image && !ownImage);
	// The default four-line header occupies 100 CSS pixels between the A4 margins.
	const templateHeightMm = (100 * 25.4) / 96;
	const printableWidthMm = $derived(
		210 - (settings.marginLeft ?? 16) - (settings.marginRight ?? 16)
	);
	const recommendedHeight = $derived(Math.round((2100 * templateHeightMm) / printableWidthMm));
	let dimensions = $state<{ src: string; width: number; height: number }>();
	const matchingWidth = $derived(
		dimensions && dimensions.src === image
			? Math.round(
					(100 * templateHeightMm * dimensions.width) / (printableWidthMm * dimensions.height)
				)
			: null
	);

	$effect(() => {
		const file = selected;
		error = '';
		candidate = '';
		if (!file) return;
		if (file.size > 1_500_000 || !/^image\/(png|jpe?g|webp)$/i.test(file.type)) {
			error = 'Pilih gambar PNG, JPG, atau WebP dengan ukuran maksimal 1,5 MB.';
			return;
		}
		const url = URL.createObjectURL(file);
		candidate = url;
		return () => URL.revokeObjectURL(url);
	});
</script>

<section
	class="mb-5 space-y-3 border-b border-slate-200 pb-5 dark:border-zinc-700"
	aria-label="Kop Program Unggulan"
>
	<div class="flex flex-wrap items-center justify-between gap-2">
		<h2 class="text-base font-semibold">Kop Rapor Program Unggulan</h2>
		{#if image}
			<div
				class="flex rounded-lg bg-slate-100 p-1 text-sm dark:bg-zinc-800"
				role="group"
				aria-label="Jenis kop"
			>
				{#each ['template', 'custom'] as const as mode (mode)}
					<button
						type="button"
						class="min-h-10 rounded-md px-3 font-medium aria-pressed:bg-white aria-pressed:text-blue-700 aria-pressed:shadow-sm dark:aria-pressed:bg-zinc-950 dark:aria-pressed:text-blue-300"
						aria-pressed={settings.kopSource === mode}
						disabled={disabled || busy}
						onclick={() => (settings.kopSource = mode)}
						>{mode === 'template' ? 'Teks dan logo' : 'Gambar utuh'}</button
					>
				{/each}
			</div>
		{/if}
	</div>
	<p class="text-sm text-slate-600 dark:text-zinc-400">
		Gambar menggantikan seluruh kop, termasuk logo, teks, dan bingkai.
		{personal
			? 'Unggahan langsung dipakai untuk semua program di akunmu.'
			: 'Unggahan langsung menjadi kop bawaan sekolah untuk semua program.'}
	</p>
	<FormEnhance
		action="?/uploadGambar"
		enctype="multipart/form-data"
		submitStateChange={(value) => (busy = value)}
		onsuccess={({ form }) => {
			form.reset();
			files = undefined;
			onSaved();
		}}
	>
		{#snippet children({ submitting })}
			<input type="hidden" name="jenis" value="kop" />
			<input type="hidden" name="dokumen" value="rapor-program-unggulan" />
			<label
				class="block cursor-pointer rounded-xl border border-dashed border-slate-400 p-3 text-center focus-within:ring-2 focus-within:ring-blue-500 dark:border-zinc-600"
			>
				<input
					class="sr-only"
					type="file"
					name="file"
					bind:files
					required
					aria-label="Pilih gambar kop"
					accept="image/png,image/jpeg,image/webp"
					disabled={disabled || busy}
				/>
				{#if candidate || image}
					<img
						src={candidate || image}
						alt="Gambar kop"
						class="mb-2 max-h-32 w-full rounded-md bg-white object-contain"
						onload={({ currentTarget }) => {
							if (!(currentTarget instanceof HTMLImageElement)) return;
							dimensions = {
								src: currentTarget.src,
								width: currentTarget.naturalWidth,
								height: currentTarget.naturalHeight
							};
						}}
						onerror={() => (error = 'Gambar tidak terbaca. Pilih berkas lain.')}
					/>
				{/if}
				<span
					class="inline-flex min-h-9 items-center gap-2 text-sm font-semibold text-blue-700 dark:text-blue-300"
				>
					<Icon name="image" class="h-4 w-4" />
					{image || selected ? 'Ganti gambar kop' : 'Pilih gambar kop'}
				</span>
				<span class="block text-xs break-all text-slate-600 dark:text-zinc-400">
					{selected?.name ??
						(inherited ? 'Gambar dari sekolah' : 'PNG, JPG, atau WebP hingga 1,5 MB')}
				</span>
			</label>
			<p class="mt-2 text-sm text-slate-600 dark:text-zinc-400">
				Disarankan <strong class="text-slate-900 dark:text-zinc-100"
					>2100 × {recommendedHeight} piksel</strong
				>
				untuk ukuran kop bawaan {printableWidthMm} × 26,5 mm pada lebar 100%.
			</p>
			{#if error}
				<p role="alert" class="mt-2 text-sm text-red-600 dark:text-red-300">{error}</p>
			{/if}
			{#if selected}
				<div class="mt-3 flex flex-wrap gap-2">
					<button
						type="submit"
						class="btn btn-primary min-h-11"
						disabled={!candidate || !!error || disabled || busy}
					>
						{submitting ? 'Mengunggah…' : 'Unggah dan pakai kop'}
					</button>
					<button
						type="button"
						class="btn btn-ghost min-h-11"
						disabled={busy}
						onclick={(event) => {
							event.currentTarget.form?.reset();
							files = undefined;
						}}>Batal</button
					>
				</div>
			{/if}
		{/snippet}
	</FormEnhance>

	{#if active}
		<label class="flex items-center gap-3 text-sm font-medium">
			Lebar kop
			<input
				type="range"
				class="min-h-10 min-w-0 flex-1 accent-blue-600"
				min="50"
				max="100"
				bind:value={settings.kopWidth}
				disabled={disabled || busy}
			/>
			<span class="w-12 text-right tabular-nums">{settings.kopWidth}%</span>
		</label>
		{#if !selected && matchingWidth !== null && matchingWidth !== settings.kopWidth}
			{#if matchingWidth >= 50 && matchingWidth <= 100}
				<button
					type="button"
					class="min-h-10 text-sm font-semibold text-blue-700 hover:underline dark:text-blue-300"
					disabled={busy || disabled}
					onclick={() => {
						if (matchingWidth !== null) settings.kopWidth = matchingWidth;
					}}>Samakan tinggi dengan kop bawaan ({matchingWidth}%)</button
				>
			{:else}
				<p class="text-sm text-slate-600 dark:text-zinc-400">
					Proporsi gambar ini berbeda. Gunakan ukuran yang disarankan agar tinggi kop sesuai.
				</p>
			{/if}
		{/if}
	{/if}
	<FormEnhance
		action="?/hapusGambar"
		class={ownImage && !selected ? '' : 'hidden'}
		onsuccess={onSaved}
		submitStateChange={(value) => (busy = value)}
	>
		{#snippet children({ submitting })}
			<input type="hidden" name="jenis" value="kop" />
			<input type="hidden" name="dokumen" value="rapor-program-unggulan" />
			<button
				type="button"
				class="inline-flex min-h-10 items-center gap-1.5 text-sm font-medium text-red-700 dark:text-red-300"
				disabled={busy || disabled || !ownImage || !!selected}
				onclick={(event) => {
					if (
						confirm(
							personal
								? 'Hapus gambar kop pribadi dan ikuti pengaturan sekolah?'
								: 'Hapus gambar kop sekolah dan kembali ke kop teks?'
						)
					)
						event.currentTarget.form?.requestSubmit();
				}}
			>
				<Icon name="del" class="h-4 w-4" />
				{submitting ? 'Menghapus…' : 'Hapus gambar kop'}
			</button>
		{/snippet}
	</FormEnhance>
</section>
