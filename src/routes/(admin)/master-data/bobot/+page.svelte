<script lang="ts">
	import FormEnhance from '$lib/components/form-enhance.svelte';
	import BobotRaporFields from '$lib/components/asesmen-sumatif/bobot-rapor-fields.svelte';
	import { bobotRaporValid, type BobotRapor } from '$lib/penilaian-merdeka';
	let { data } = $props();
	let bobot: BobotRapor = $derived(data.bobot);
	const valid = $derived(bobotRaporValid(bobot));
</script>

<svelte:head><title>Bobot Penilaian Sumatif - {data.sekolahNama}</title></svelte:head>
<div class="mx-auto max-w-3xl space-y-4 text-slate-900 dark:text-zinc-100">
	<header>
		<h1 class="text-xl font-bold">Bobot Penilaian Sumatif</h1>
		<p class="mt-1 text-sm text-slate-600 dark:text-zinc-300">
			{data.sekolahNama} · Semester aktif
		</p>
	</header>
	<section
		class="rounded-2xl border border-slate-200 bg-white p-4 sm:p-6 dark:border-zinc-800 dark:bg-zinc-900"
	>
		<h2 class="font-semibold">Bobot untuk mapel kosong</h2>
		<p class="mt-2 text-sm text-slate-600 dark:text-zinc-300">
			Atur persentase Formatif (F), Sumatif (S), dan Sumatif akhir (AS) untuk semester aktif.
		</p>
		<FormEnhance action="?/simpanBobot">
			{#snippet children({ submitting })}
				<input type="hidden" name="semesterId" value={data.semesterId ?? ''} />
				<BobotRaporFields {bobot} change={(next) => (bobot = next)} disabled={submitting} />
				<div
					class="mt-5 rounded-xl bg-blue-50 p-4 text-sm leading-relaxed text-blue-950 dark:bg-blue-950 dark:text-blue-100"
				>
					<strong>{data.kosong} mapel kosong dapat diperbarui.</strong>
					<p>
						Mapel yang sudah dinilai atau dikunci akan dilewati. Guru dapat mengubah bobot per mapel
						lewat Penilaian → Bobot Mapel.
					</p>
				</div>
				<div class="mt-5 flex justify-end">
					<button class="btn btn-primary min-h-11" disabled={!valid || !data.kosong || submitting}
						>{submitting ? 'Menyimpan…' : 'Terapkan ke mapel kosong'}</button
					>
				</div>
			{/snippet}
		</FormEnhance>
	</section>
</div>
