<script lang="ts">
	import { sumatifStsPlan, type StsPlan } from '$lib/penilaian-sts';
	import type { MatriksTp } from './matriks-table.svelte';
	let {
		plan,
		goals,
		change,
		disabled
	}: { plan: StsPlan; goals: MatriksTp[]; change: (v: StsPlan) => void; disabled: boolean } =
		$props();
	const periods = [
		{ key: 'tengah', title: 'Tengah semester' },
		{ key: 'akhir', title: 'Akhir semester' }
	] as const;
	const fields = [
		{ key: 'lingkup', label: 'F' },
		{ key: 'sts', label: 'S' },
		{ key: 'uts', label: 'STS' },
		{ key: 'sas', label: 'AS' }
	] as const;
	function toggle(id: number) {
		const ids = new Set(plan.tpIds ?? goals.map((t) => t.id));
		if (ids.has(id)) ids.delete(id);
		else ids.add(id);
		change({ ...plan, tpIds: goals.filter((t) => ids.has(t.id)).map((t) => t.id) });
	}
</script>

<fieldset class="mt-4 min-w-0 space-y-4" {disabled}>
	<div class="flex flex-wrap items-center justify-between gap-1.5">
		<span class="text-xs text-slate-600 dark:text-zinc-300">Contoh bobot, bisa diubah</span>
		<button
			type="button"
			class="rounded-lg border border-blue-200 px-2 py-2 text-xs font-semibold text-blue-700 dark:border-blue-800 dark:text-blue-300"
			onclick={() => change({ ...sumatifStsPlan, tpIds: plan.tpIds })}
			>Gunakan nilai sumatif saja</button
		>
	</div>
	{#each periods as period (period.key)}
		{@const weights = plan[period.key]}
		{@const total = Object.values(weights).reduce((a: number, b: number) => a + b, 0)}
		<div>
			<div class="mb-2 flex items-center justify-between">
				<h3 class="text-sm font-semibold">{period.title}</h3>
				<span
					class="text-xs font-semibold tabular-nums {total === 100
						? 'text-emerald-700 dark:text-emerald-400'
						: 'text-red-600 dark:text-red-400'}"
					aria-live="polite"
					>{Number.isFinite(total) ? 'Total ' + total + '%' : 'Belum lengkap'}</span
				>
			</div>
			<div class="grid grid-cols-4 gap-1.5 sm:gap-3">
				{#each fields as field (field.key)}
					{@const active = field.key !== 'sas' || period.key === 'akhir'}
					{@const score = field.key === 'sas' ? plan.akhir.sas : weights[field.key]}
					<label
						class="min-w-0 text-xs font-semibold {field.key === 'uts'
							? 'text-blue-700 dark:text-blue-300'
							: ''}"
					>
						{field.label}
						<span
							class="mt-1 flex h-11 items-center rounded-xl border border-slate-300 px-1.5 focus-within:border-blue-500 sm:px-3 dark:border-zinc-600 {active
								? ''
								: 'bg-slate-100 opacity-60 dark:bg-zinc-800'}"
						>
							<input
								type="number"
								class="min-w-0 flex-1 text-base tabular-nums outline-none"
								inputmode="numeric"
								min="0"
								max="100"
								step="1"
								disabled={!active}
								aria-label={period.title + ' ' + field.label}
								placeholder="–"
								value={active && Number.isFinite(score) ? score : undefined}
								oninput={(e) =>
									change({
										...plan,
										[period.key]: { ...weights, [field.key]: e.currentTarget.valueAsNumber }
									})}
							/>
							{#if active}<span class="text-xs text-slate-500 dark:text-zinc-400">%</span>{/if}
						</span>
					</label>
				{/each}
			</div>
		</div>
	{/each}
	<p class="text-xs leading-relaxed text-slate-600 dark:text-zinc-300">
		Total tiap periode harus 100%. Jika UTS sudah masuk S, pisahkan dulu agar tidak dihitung dua
		kali. Isi STS 0% di akhir semester jika hanya dipakai untuk rapor tengah semester.
	</p>
	{#if plan.tengah.uts === 0 && plan.akhir.uts === 0}<p
			role="alert"
			class="text-xs text-red-600 dark:text-red-400"
		>
			Beri bobot STS pada salah satu periode atau nonaktifkan STS.
		</p>{/if}
	{#if goals.length}
		<div class="border-t border-slate-200 pt-3 dark:border-zinc-700">
			<h3 class="text-sm font-semibold">TP dan asesmen tengah semester</h3>
			<label class="flex min-h-11 items-center gap-2 text-sm"
				><input
					type="checkbox"
					class="checkbox checkbox-sm checkbox-primary"
					checked={plan.tpIds === null}
					onchange={(e) =>
						change({ ...plan, tpIds: e.currentTarget.checked ? null : goals.map((t) => t.id) })}
				/>Semua F dan S, termasuk yang baru</label
			>
			{#if plan.tpIds !== null}
				<p class="mb-2 text-xs text-slate-600 dark:text-zinc-300">
					Pilih yang sudah diujikan sampai UTS. Kolom baru tidak otomatis ikut. Akhir semester tetap
					memakai semua kolom.
				</p>
				<div class="divide-y divide-slate-200 dark:divide-zinc-700">
					{#each goals as goal (goal.id)}
						<label class="flex min-h-11 items-start gap-2 py-2 text-sm">
							<input
								class="checkbox checkbox-sm checkbox-primary"
								type="checkbox"
								checked={plan.tpIds.includes(goal.id)}
								onchange={() => toggle(goal.id)}
							/>
							<span
								><span class="font-semibold"
									>{goal.jenisAsesmen === 'formatif' ? 'F' : 'S'} · {goal.lingkupMateri}</span
								><span class="mt-1 block text-xs text-slate-600 dark:text-zinc-300"
									>{goal.deskripsi}</span
								></span
							>
						</label>
					{/each}
				</div>
			{/if}
		</div>
	{/if}
</fieldset>

<style>
	input::-webkit-inner-spin-button,
	input::-webkit-outer-spin-button {
		appearance: none;
	}
	input[type='number'] {
		appearance: textfield;
	}
</style>
