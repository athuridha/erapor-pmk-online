<script lang="ts" module>
	export const releaseId = '2026-12-16-sts';
	export const releaseTitle = 'Nilai UTS kini punya kolom sendiri';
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

<p class="leading-relaxed">
	Kolom <strong>Sumatif Tengah Semester (STS)</strong> bersifat opsional. Nilai dan bobot lama tetap berlaku
	sampai Anda menyimpan perubahan.
</p>
<ol class="my-4 list-decimal space-y-2 pl-5 text-sm leading-relaxed marker:font-semibold">
	<li>
		Buka <strong>Input Nilai Mapel</strong>, pilih kelas dan mata pelajaran, lalu aktifkan STS di
		<strong>Bobot Mapel</strong>
		(di HP, <strong>Bobot</strong>).
	</li>
	<li>
		Atur bobot dan pilih TP yang sudah diujikan. Pilih <strong>Gunakan nilai sumatif saja</strong> untuk
		menjadikan formatif sebagai umpan balik. Periksa kedua periode sebelum menyimpan.
	</li>
	<li>
		Isi kolom <strong>STS / UTS</strong> di matriks atau unduh ulang template Excel. Jika STS hanya untuk
		rapor tengah semester, beri bobot STS 0% di akhir semester.
	</li>
</ol>
<p
	class="rounded-xl bg-amber-50 px-3 py-2.5 text-sm leading-relaxed text-amber-950 dark:bg-amber-950/50 dark:text-amber-100"
>
	<strong>Sudah memasukkan UTS di kolom S?</strong> Jangan masukkan lagi ke STS agar nilainya tidak dihitung
	dua kali.
</p>
<details class="mt-4 border-t border-slate-200 pt-3 dark:border-zinc-700">
	<summary class="mb-2 cursor-pointer text-sm font-semibold">Pembaruan sebelumnya</summary>
	<time datetime="2026-12-15" class="text-xs font-semibold text-blue-700 dark:text-blue-300"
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
</details>
