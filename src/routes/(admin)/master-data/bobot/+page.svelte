<script lang="ts">
	import FormEnhance from '$lib/components/form-enhance.svelte';
	import BobotRaporFields from '$lib/components/asesmen-sumatif/bobot-rapor-fields.svelte';
	import BobotSts from '$lib/components/asesmen-sumatif/bobot-sts.svelte';
	import { bobotRaporValid, type BobotRapor } from '$lib/penilaian-merdeka';
	import { defaultStsPlan, sumatifStsPlan, validStsPlan, type StsPlan } from '$lib/penilaian-sts';

	let { data } = $props();
	let bobot: BobotRapor = $derived(data.bobot);
	let includeSts = $state(false);
	let plan: StsPlan = $derived(data.bobot.lingkup === 0 ? sumatifStsPlan : defaultStsPlan);
	const valid = $derived(includeSts ? validStsPlan(plan) : bobotRaporValid(bobot));
</script>

<svelte:head><title>Bobot Penilaian - {data.sekolahNama}</title></svelte:head>
<div class="mx-auto max-w-3xl space-y-4 text-slate-900 dark:text-zinc-100">
	<header>
		<h1 class="text-xl font-bold">Bobot Penilaian</h1>
		<p class="mt-1 text-sm text-slate-600 dark:text-zinc-300">
			{data.sekolahNama} · Semester aktif
		</p>
	</header>
	<section
		class="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-4 sm:flex-row sm:items-center sm:justify-between sm:gap-6 sm:p-6 dark:border-zinc-800 dark:bg-zinc-900"
	>
		<div>
			<h2 class="font-semibold">Atur satu mata pelajaran</h2>
			<p class="mt-1 text-sm leading-relaxed text-slate-600 dark:text-zinc-300">
				Pilih kelas dan mapel, lalu buka <strong>Bobot Mapel</strong> atau
				<strong>STS / UTS</strong> di samping tombol Simpan Nilai.
			</p>
		</div>
		<a class="btn btn-outline min-h-11 shrink-0" href="/asesmen-sumatif">Buka Penilaian</a>
	</section>
	<section
		class="rounded-2xl border border-slate-200 bg-white p-4 sm:p-6 dark:border-zinc-800 dark:bg-zinc-900"
	>
		<h2 class="font-semibold">Bobot untuk mapel kosong</h2>
		<p class="mt-1 text-sm leading-relaxed text-slate-600 dark:text-zinc-300">
			<strong>{data.kosong} mapel</strong> bisa diperbarui. Mapel yang sudah dinilai, dikunci, atau sudah
			menggunakan STS dilewati.
		</p>
		<FormEnhance action="?/simpanBobot">
			{#snippet children({ submitting })}
				<input type="hidden" name="semesterId" value={data.semesterId ?? ''} />
				<label
					class="mt-4 flex cursor-pointer items-center justify-between gap-4 rounded-xl border border-blue-200 bg-blue-50 p-3 text-blue-950 dark:border-blue-800 dark:bg-blue-950/50 dark:text-blue-100"
				>
					<span>
						<span class="block text-sm font-semibold">Aktifkan STS / UTS</span>
						<span class="mt-1 block text-xs leading-relaxed"
							>Pisahkan nilai ujian tengah semester dari Sumatif (S). Bobot tiap periode bisa
							berbeda.</span
						>
					</span>
					<input
						type="checkbox"
						role="switch"
						class="toggle toggle-primary shrink-0"
						aria-label="Aktifkan STS / UTS"
						bind:checked={includeSts}
						disabled={submitting}
					/>
				</label>
				{#if includeSts}
					<input type="hidden" name="pengaturanSts" value={JSON.stringify(plan)} />
					<BobotSts {plan} goals={[]} change={(next) => (plan = next)} disabled={submitting} />
					<p class="mt-2 text-xs leading-relaxed text-slate-600 dark:text-zinc-300">
						Semua TP ikut dihitung. Untuk memilih TP tertentu, buka Bobot Mapel di halaman
						Penilaian.
					</p>
				{:else}
					<BobotRaporFields {bobot} change={(next) => (bobot = next)} disabled={submitting} />
				{/if}
				<div class="mt-5 flex justify-end border-t border-slate-200 pt-4 dark:border-zinc-800">
					<button
						class="btn btn-primary min-h-11 w-full sm:w-auto"
						disabled={!valid || !data.kosong || submitting}
						>{submitting
							? 'Menyimpan…'
							: !data.kosong
								? 'Tidak ada mapel kosong'
								: (includeSts ? 'Aktifkan STS di ' : 'Terapkan ke ') +
									data.kosong +
									' mapel'}</button
					>
				</div>
			{/snippet}
		</FormEnhance>
	</section>
</div>
