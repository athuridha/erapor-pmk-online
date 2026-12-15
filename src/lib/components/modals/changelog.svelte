<script lang="ts" module>
	export const releaseId = '2026-12-15';
	export const releaseTitle = 'Yang baru di e-Rapor';
</script>

<script lang="ts">
	import Icon from '$lib/components/icon.svelte';

	const changes = [
		{
			icon: 'plus',
			title: 'Kolom Sumatif sesuai kebutuhan',
			text: 'Jika belum ada asesmen, bagian Sumatif (S) masih kosong. Pilih + untuk menambah kolom. Nilai lama tetap tersimpan.'
		},
		{
			icon: 'sparkles',
			title: 'Usulan asesmen dari AI',
			text: 'Pilih satu atau beberapa TP. AI akan menyarankan deskripsi dan teknik penilaian. Periksa usulannya sebelum menyimpan.'
		},
		{
			icon: 'download',
			title: 'Template Excel mengikuti tabel nilai',
			text: 'Unduh ulang template setelah menambah kolom. Nilai S dan AS masuk ke kolom masing-masing.'
		},
		{
			icon: 'edit',
			title: 'Bobot penilaian',
			text: 'Bobot tiap TP bisa dibagi rata atau diatur sendiri. Buka Bobot Mapel untuk mengatur F, S, dan AS. Pilih Bobot langsung atau Bobot di akhir untuk mengubah tampilan NA.'
		}
	] as const;
</script>

<time datetime={releaseId} class="text-xs font-semibold text-blue-700 dark:text-blue-300"
	>15 Desember 2026</time
>
<ul class="mt-2 space-y-3">
	{#each changes as item (item.title)}
		<li class="flex items-start gap-3">
			<span
				class="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg bg-blue-50 text-blue-700 dark:bg-blue-950 dark:text-blue-300"
				aria-hidden="true"
			>
				<Icon name={item.icon} class="size-4" />
			</span>
			<div>
				<h4 class="text-sm font-semibold">{item.title}</h4>
				<p class="mt-0.5 text-sm leading-5 text-slate-600 dark:text-zinc-300">{item.text}</p>
			</div>
		</li>
	{/each}
</ul>
