<script lang="ts">
	import { BOBOT_MAPEL_AWAL, bobotRaporValid, type BobotRapor } from '$lib/penilaian-merdeka';

	let {
		bobot,
		change,
		disabled = false
	}: {
		bobot: BobotRapor;
		change: (next: BobotRapor) => void;
		disabled?: boolean;
	} = $props();

	const fields = [
		{ key: 'lingkup', label: 'Formatif', code: 'F' },
		{ key: 'sts', label: 'Sumatif', code: 'S' },
		{ key: 'sas', label: 'Sumatif akhir', code: 'AS' }
	] as const;
	const total = $derived(bobot.lingkup + bobot.sts + bobot.sas);
	const valid = $derived(bobotRaporValid(bobot));
</script>

<fieldset {disabled} class="mt-4 min-w-0 space-y-3">
	<legend class="mb-2 text-sm font-semibold">Bobot akhir semester</legend>
	<div class="grid grid-cols-3 gap-2 sm:gap-3">
		{#each fields as field (field.key)}
			<label class="min-w-0 text-xs font-medium">
				<span class="block">{field.label}</span>
				<span class="input mt-1 flex h-11 w-full min-w-0 items-center gap-0.5 px-2 sm:px-3">
					<input
						id="mapel-bobot-{field.code.toLowerCase()}"
						name="bobot{field.code}"
						type="number"
						inputmode="numeric"
						min="0"
						max="100"
						step="1"
						required
						value={Number.isFinite(bobot[field.key]) ? bobot[field.key] : undefined}
						oninput={(e) => change({ ...bobot, [field.key]: e.currentTarget.valueAsNumber })}
						class="w-full min-w-0 text-base font-semibold tabular-nums"
					/>
					<span class="text-slate-500 dark:text-zinc-400">%</span>
				</span>
			</label>
		{/each}
	</div>
	<div class="flex flex-wrap items-center justify-between gap-2 text-xs">
		<span
			aria-live="polite"
			class="font-semibold tabular-nums {valid
				? 'text-emerald-700 dark:text-emerald-400'
				: 'text-red-700 dark:text-red-400'}"
		>
			{Number.isFinite(total) ? 'Total ' + total + '%' : 'Lengkapi ketiga bobot'}
		</span>
		<button
			type="button"
			class="min-h-9 rounded-lg border border-slate-300 px-2 font-semibold text-blue-700 hover:bg-blue-50 dark:border-zinc-600 dark:text-blue-300 dark:hover:bg-blue-950"
			onclick={() => change({ ...BOBOT_MAPEL_AWAL })}>Pakai 50% / 20% / 30%</button
		>
	</div>
	{#if !valid}
		<p role="alert" class="text-xs text-red-700 dark:text-red-400">
			Isi setiap bobot dengan bilangan bulat dari 0 sampai 100. Totalnya harus 100%.
		</p>
	{/if}
</fieldset>
