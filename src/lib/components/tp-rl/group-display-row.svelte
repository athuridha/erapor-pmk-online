<script lang="ts">
	import Icon from '$lib/components/icon.svelte';
	import type { TujuanPembelajaranGroup } from './types';

	interface Props {
		rowNumber: number;
		group: TujuanPembelajaranGroup;
		isSelected: boolean;
		isEditingBobot: boolean;
		bobotDraftValue: string;
		bobotDisplayValue: string;
		onToggleSelection: (checked: boolean) => void;
		onBobotInput: (value: string) => void;
		onEdit: () => void;
		onDelete: () => void;
		areActionsDisabled: boolean;
	}

	let {
		rowNumber,
		group,
		isSelected,
		isEditingBobot,
		bobotDraftValue,
		bobotDisplayValue,
		onToggleSelection,
		onBobotInput,
		onEdit,
		onDelete,
		areActionsDisabled
	}: Props = $props();

	function handleSelectionChange(event: Event) {
		onToggleSelection((event.currentTarget as HTMLInputElement).checked);
	}

	function handleBobotChange(event: Event) {
		onBobotInput((event.currentTarget as HTMLInputElement).value);
	}
</script>

<tr
	class="transition-colors {isSelected
		? 'bg-blue-50/55 dark:bg-blue-950/25'
		: 'hover:bg-slate-50/75 dark:hover:bg-zinc-800/40'}"
>
	<td class="w-12 px-3.5 py-3.5 text-center align-top">
		<div class="flex h-5 items-center justify-center">
			<input
				type="checkbox"
				class="checkbox checkbox-sm cursor-pointer rounded border-slate-300 checked:border-blue-600 checked:bg-blue-600 checked:text-white disabled:cursor-not-allowed dark:border-zinc-600"
				aria-label={`Pilih lingkup materi ${group.lingkupMateri}`}
				checked={isSelected}
				onchange={handleSelectionChange}
				disabled={areActionsDisabled}
			/>
		</div>
	</td>

	<td
		class="w-12 px-2.5 py-3.5 text-center align-top text-xs leading-5 font-medium text-slate-500 tabular-nums dark:text-zinc-400"
	>
		{rowNumber}
	</td>

	<td
		class="w-[22%] min-w-44 px-3.5 py-3.5 align-top text-xs leading-5 font-semibold text-slate-900 dark:text-zinc-100"
	>
		{group.lingkupMateri}
	</td>

	<td class="w-28 px-3.5 py-3.5 align-top whitespace-nowrap">
		{#if isEditingBobot}
			<div class="relative inline-flex items-center">
				<input
					type="text"
					inputmode="decimal"
					aria-label={`Bobot ${group.lingkupMateri}`}
					class="h-8 w-20 rounded-lg border border-slate-300 bg-white pr-6 pl-2.5 text-xs font-semibold text-slate-900 tabular-nums focus:border-blue-600 focus:outline-none dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100"
					value={bobotDraftValue}
					onfocus={(e) => e.currentTarget.select()}
					oninput={handleBobotChange}
				/>
				<span
					aria-hidden="true"
					class="pointer-events-none absolute right-2 text-[11px] font-medium text-slate-500 dark:text-zinc-400"
				>
					%
				</span>
			</div>
		{:else}
			<span
				class="inline-flex items-center rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-xs font-semibold text-slate-800 tabular-nums dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200"
			>
				{bobotDisplayValue}%
			</span>
		{/if}
	</td>

	<td class="min-w-72 px-3.5 py-3.5 align-top">
		<ol class="space-y-2.5">
			{#each group.items as item, itemIndex (item.id)}
				<li class="flex items-start gap-2">
					<span
						class="w-5 shrink-0 text-xs leading-5 font-semibold text-slate-500 tabular-nums dark:text-zinc-400"
					>
						{itemIndex + 1}.
					</span>
					<div class="min-w-0 flex-1 space-y-1">
						<p class="text-xs leading-5 text-slate-700 dark:text-zinc-200">
							{item.deskripsi}
							{#if item.deskripsiDiRapor === false}
								<span class="ml-1 text-xs font-medium text-slate-500 dark:text-zinc-400"
									>· Nilai saja</span
								>
							{/if}
						</p>
						{#if item.teknikPenilaian}
							<div>
								<span
									class="inline-flex items-center gap-1 rounded-md border border-blue-200/80 bg-blue-50 px-2 py-0.5 text-[11px] font-medium text-blue-700 dark:border-blue-900/60 dark:bg-blue-950/50 dark:text-blue-300"
									title={`Teknik Penilaian: ${item.teknikPenilaian.nama}`}
								>
									<span class="font-semibold">{item.teknikPenilaian.singkatan}</span>
									<span aria-hidden="true" class="opacity-60">·</span>
									<span>{item.teknikPenilaian.nama}</span>
								</span>
							</div>
						{/if}
					</div>
				</li>
			{/each}
		</ol>
	</td>

	<td class="w-24 px-3.5 py-3.5 text-right align-top whitespace-nowrap">
		<div class="inline-flex items-center justify-end gap-1.5">
			<button
				class="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-700 transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:cursor-not-allowed disabled:opacity-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800"
				type="button"
				title="Edit lingkup dan tujuan pembelajaran"
				aria-label={`Edit lingkup materi ${group.lingkupMateri}`}
				onclick={onEdit}
				disabled={areActionsDisabled}
				aria-disabled={areActionsDisabled}
			>
				<Icon name="edit" class="h-3.5 w-3.5" />
			</button>
			<button
				class="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border border-rose-200 bg-white text-rose-600 transition-colors hover:bg-rose-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-600 disabled:cursor-not-allowed disabled:opacity-50 dark:border-rose-900/60 dark:bg-zinc-900 dark:text-rose-400 dark:hover:bg-rose-950/40"
				type="button"
				title="Hapus lingkup dan tujuan pembelajaran"
				aria-label={`Hapus lingkup materi ${group.lingkupMateri}`}
				onclick={onDelete}
				disabled={areActionsDisabled}
				aria-disabled={areActionsDisabled}
			>
				<Icon name="del" class="h-3.5 w-3.5" />
			</button>
		</div>
	</td>
</tr>
