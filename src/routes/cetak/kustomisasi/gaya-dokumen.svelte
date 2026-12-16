<script lang="ts">
	import type { CustomDocumentStyle, DokumenCetak } from '$lib/server/cetak/customization';

	let {
		settings = $bindable(),
		kopAktif,
		defaults,
		doc,
		baseMargin,
		baseWatermarkWidth,
		baseWatermarkOpacity,
		onEditGambar
	}: {
		settings: CustomDocumentStyle;
		kopAktif: boolean;
		defaults: CustomDocumentStyle;
		doc: DokumenCetak;
		baseMargin: string;
		baseWatermarkWidth: string;
		baseWatermarkOpacity: number;
		onEditGambar: () => void;
	} = $props();

	const margins = [
		{ key: 'marginTop', label: 'Atas' },
		{ key: 'marginRight', label: 'Kanan' },
		{ key: 'marginBottom', label: 'Bawah' },
		{ key: 'marginLeft', label: 'Kiri' }
	] as const;
	const colors = [
		{ key: 'tableHeaderColor', label: 'Latar kepala tabel', fallback: '#e2e8f0' },
		{ key: 'tableHeaderText', label: 'Teks kepala tabel', fallback: '#0f172a' }
	] as const;
	const hasTableHeaders = $derived(
		[
			'rapor',
			'buku-induk',
			'transkrip-nilai',
			'rapor-program-unggulan',
			'daftar-hadir-rapor'
		].includes(doc)
	);
	const hasPhoto = $derived(['biodata', 'buku-induk', 'transkrip-nilai'].includes(doc));
	const isCustom = $derived(
		Object.keys(defaults).some((key) => {
			const field = key as keyof CustomDocumentStyle;
			return (settings[field] ?? null) !== defaults[field];
		})
	);
	const controlClass =
		'min-h-11 w-full min-w-0 rounded-lg border border-slate-300 bg-white px-3 text-base text-slate-900 placeholder:text-slate-500 sm:text-sm dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100';
</script>

{#snippet colorField(
	key: 'titleColor' | 'tableHeaderColor' | 'tableHeaderText',
	label: string,
	fallback: string
)}
	<div class="flex min-w-0 flex-col gap-1.5">
		<label class="text-sm font-medium" for={`print-${key}`}>{label}</label>
		<div class="flex gap-1.5">
			<input
				type="color"
				class="min-h-11 w-11 shrink-0 cursor-pointer rounded-lg border border-slate-300 bg-white p-1 dark:border-zinc-600 dark:bg-zinc-900"
				value={settings[key] || fallback}
				aria-label={`Pilih ${label.toLowerCase()}`}
				oninput={(event) => (settings[key] = event.currentTarget.value)}
			/>
			<input
				type="text"
				id={`print-${key}`}
				maxlength="7"
				pattern={'#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})'}
				spellcheck="false"
				placeholder="Bawaan"
				class={controlClass}
				bind:value={settings[key]}
			/>
		</div>
	</div>
{/snippet}

<div class="space-y-4">
	<div class="flex flex-wrap items-start justify-between gap-2">
		<div>
			<h2 class="text-base font-semibold">Tata letak dokumen</h2>
			<p class="mt-1 text-xs text-slate-600 dark:text-zinc-400">
				Kolom kosong mengikuti pengaturan umum atau template.
			</p>
		</div>
		<button
			type="button"
			disabled={!isCustom}
			onclick={() => (settings = { ...defaults })}
			class="min-h-11 rounded-lg border border-slate-300 px-3 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40 dark:border-zinc-600 dark:text-zinc-200 dark:hover:bg-zinc-800"
		>
			Reset tampilan
		</button>
	</div>

	{#if !kopAktif}
	<fieldset class="rounded-xl border border-slate-200 p-3 dark:border-zinc-700">
		<legend class="px-1.5 text-sm font-semibold">Logo sekolah</legend>
		<div class="grid gap-3 sm:grid-cols-2">
			<label class="flex min-w-0 flex-col gap-1.5 text-sm font-medium">
				Sumber logo
				<select class={controlClass} bind:value={settings.logoSource}>
					<option value="template">Bawaan dokumen</option>
					<option value="global">Pakai logo umum</option>
					<option value="custom">Pakai logo khusus</option>
					<option value="none">Tanpa logo sekolah</option>
				</select>
			</label>
			{#if settings.logoSource !== 'none' && (settings.logoSource !== 'template' || (doc !== 'biodata' && doc !== 'rapor'))}
				<label class="flex min-w-0 flex-col gap-1.5 text-sm font-medium">
					Ukuran logo kop (mm)
					<input
						type="number"
						min="8"
						max={doc === 'cover' ? 80 : 35}
						placeholder={doc === 'daftar-hadir-rapor'
							? '17'
							: doc === 'rapor-program-unggulan'
								? '18'
								: 'Bawaan'}
						class={controlClass}
						aria-describedby="ukuran-logo-kop-bantuan"
						bind:value={settings.kopLogoSize}
					/>
				</label>
			{/if}
		</div>
		<p id="ukuran-logo-kop-bantuan" class="mt-2 text-xs text-slate-600 dark:text-zinc-400">
			{#if settings.logoSource === 'template' && (doc === 'biodata' || doc === 'rapor')}
				Pilih sumber untuk menambahkan logo di bagian atas dokumen.
			{:else if settings.logoSource !== 'none'}
				Kosongkan ukuran untuk memakai ukuran bawaan dokumen.
			{/if}
		</p>
		{#if settings.logoSource === 'custom'}
			<button
				type="button"
				class="min-h-11 cursor-pointer text-sm font-semibold text-blue-700 underline dark:text-blue-300"
				onclick={onEditGambar}>Pilih logo dokumen</button
			>
		{/if}
	</fieldset>
	{/if}

	<fieldset class="rounded-xl border border-slate-200 p-3 dark:border-zinc-700">
		<legend class="px-1.5 text-sm font-semibold"
			>{doc === 'piagam' ? 'Jarak isi dari tepi (mm)' : 'Margin halaman (mm)'}</legend
		>
		<div class="grid grid-cols-2 gap-2.5 min-[1500px]:grid-cols-4">
			{#each margins as field (field.key)}
				<label class="flex min-w-0 flex-col gap-1.5 text-sm font-medium">
					{field.label}
					<input
						type="number"
						min="5"
						max="35"
						placeholder={doc === 'piagam' ? 'Bawaan' : baseMargin}
						class={controlClass}
						bind:value={settings[field.key]}
					/>
				</label>
			{/each}
		</div>
	</fieldset>

	<fieldset class="rounded-xl border border-slate-200 p-3 dark:border-zinc-700">
		<legend class="px-1.5 text-sm font-semibold">Huruf dan judul</legend>
		<div class="grid gap-3 sm:grid-cols-2">
			<label class="flex min-w-0 flex-col gap-1.5 text-sm font-medium">
				Jenis huruf
				<select class={controlClass} bind:value={settings.fontFamily}>
					<option value="">Bawaan template</option>
					<option value="sans">Sans serif</option>
					<option value="serif">EB Garamond</option>
				</select>
			</label>
			<label class="flex min-w-0 flex-col gap-1.5 text-sm font-medium">
				Ukuran judul (pt)
				<input
					type="number"
					min="10"
					max="34"
					class={controlClass}
					placeholder="Bawaan"
					bind:value={settings.titleSize}
				/>
			</label>
			{@render colorField('titleColor', 'Warna judul', '#0f172a')}
			<label class="flex min-w-0 flex-col gap-1.5 text-sm font-medium">
				Ukuran huruf dasar (pt)
				<input
					type="number"
					min="8"
					max="20"
					class={controlClass}
					placeholder="Bawaan"
					bind:value={settings.fontSize}
				/>
			</label>
			<label class="flex min-w-0 flex-col gap-1.5 text-sm font-medium">
				Jarak antarbaris
				<input
					type="number"
					min="1"
					max="2.5"
					step="0.1"
					class={controlClass}
					placeholder="Bawaan"
					bind:value={settings.lineHeight}
				/>
			</label>
		</div>
	</fieldset>

	{#if doc !== 'piagam'}
		<fieldset class="rounded-xl border border-slate-200 p-3 dark:border-zinc-700">
			<legend class="px-1.5 text-sm font-semibold">Tabel</legend>
			<label class="flex max-w-xs flex-col gap-1.5 text-sm font-medium">
				Jarak dalam sel (px)
				<input
					type="number"
					min="0"
					max="12"
					class={controlClass}
					placeholder="Bawaan"
					bind:value={settings.cellPadding}
				/>
			</label>
			{#if hasTableHeaders}
				<div class="grid gap-3 sm:grid-cols-2">
					{#each colors as color (color.key)}
						{@render colorField(color.key, color.label, color.fallback)}
					{/each}
				</div>
				<label class="mt-2 flex min-h-11 cursor-pointer items-center gap-2 text-sm">
					<input
						type="checkbox"
						class="toggle toggle-primary toggle-sm"
						bind:checked={settings.stripeRows}
					/>
					Warnai baris selang-seling
				</label>
			{/if}
		</fieldset>
	{/if}
	{#if hasPhoto}
		<label
			class="flex max-w-xs flex-col gap-1.5 rounded-xl border border-slate-200 p-3 text-sm font-medium dark:border-zinc-700"
		>
			Foto murid
			<select class={controlClass} bind:value={settings.showPhoto}>
				<option value={null}>Ikuti pengaturan umum</option>
				<option value={true}>Tampilkan foto</option>
				<option value={false}>Sembunyikan foto</option>
			</select>
		</label>
	{/if}

	<fieldset class="rounded-xl border border-slate-200 p-3 dark:border-zinc-700">
		<legend class="px-1.5 text-sm font-semibold">Watermark</legend>
		<label class="mb-3 flex flex-col gap-1.5 text-sm font-medium">
			Sumber watermark
			<select class={controlClass} bind:value={settings.watermarkSource}>
				<option value="global">Ikuti watermark umum</option>
				<option value="custom">Atur untuk dokumen ini</option>
				<option value="none">Tanpa watermark</option>
			</select>
		</label>
		{#if settings.watermarkSource === 'custom'}
			<button
				type="button"
				class="mb-3 min-h-11 cursor-pointer text-sm font-semibold text-blue-700 underline dark:text-blue-300"
				onclick={onEditGambar}>Pilih gambar dokumen</button
			>
		{/if}
		{#if settings.watermarkSource !== 'none'}
			<label class="mb-3 flex flex-col gap-1.5 text-sm font-medium">
				Opasitas (%)
				<input
					type="number"
					min="0"
					max="100"
					class={controlClass}
					placeholder={String(Math.round(baseWatermarkOpacity * 100))}
					bind:value={settings.watermarkOpacity}
				/>
			</label>
			<label class="flex flex-col gap-1.5 text-sm font-medium">
				Ukuran watermark
				<select class={controlClass} bind:value={settings.watermarkMode}>
					<option value="sized">Atur ukuran</option>
					<option value="page">Penuhi halaman</option>
				</select>
			</label>
			{#if settings.watermarkMode === 'page'}
				<p class="mt-2 text-xs text-slate-600 dark:text-zinc-400">
					Gambar mengisi lembar PDF sampai tepi dan dapat terpotong agar pas.
				</p>
			{:else}
				<div class="mt-3 grid grid-cols-2 gap-3">
					<label class="flex min-w-0 flex-col gap-1.5 text-sm font-medium">
						Lebar (%)
						<input
							type="number"
							min="10"
							max="100"
							placeholder={baseWatermarkWidth}
							class={controlClass}
							bind:value={settings.watermarkWidth}
						/>
					</label>
					<label class="flex min-w-0 flex-col gap-1.5 text-sm font-medium">
						Tinggi (%)
						<input
							type="number"
							min="10"
							max="100"
							placeholder="Otomatis"
							class={controlClass}
							bind:value={settings.watermarkHeight}
						/>
					</label>
					<label class="flex min-w-0 flex-col gap-1.5 text-sm font-medium">
						Kiri ke kanan (%)
						<input
							type="number"
							min="20"
							max="80"
							placeholder="50 (tengah)"
							class={controlClass}
							bind:value={settings.watermarkX}
						/>
					</label>
					<label class="flex min-w-0 flex-col gap-1.5 text-sm font-medium">
						Atas ke bawah (%)
						<input
							type="number"
							min="20"
							max="80"
							placeholder="50 (tengah)"
							class={controlClass}
							bind:value={settings.watermarkY}
						/>
					</label>
				</div>
			{/if}
		{/if}
	</fieldset>
</div>
