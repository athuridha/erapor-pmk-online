<script lang="ts">
	import { deserialize } from '$app/forms';
	import { invalidate } from '$app/navigation';
	import { onMount } from 'svelte';
	import { toast } from '$lib/components/toast.svelte';
	import BobotRaporFields from './bobot-rapor-fields.svelte';
	import { bobotRaporValid, snapshotBobot, type BobotRapor } from '$lib/penilaian-merdeka';
	import type { MatriksMurid, SumatifWeightsInfo } from './matriks-table.svelte';

	let {
		students,
		weights,
		subject,
		locked,
		dirty,
		close
	}: {
		students: MatriksMurid[];
		weights: Record<number, SumatifWeightsInfo>;
		subject: string;
		locked: boolean;
		dirty: boolean;
		close: () => void;
	} = $props();
	let dialog: HTMLDialogElement;
	let pilihan = $state<number>();
	const ids = $derived([
		...new Set(students.filter((m) => m.canNilai && m.mapelId != null).map((m) => m.mapelId!))
	]);
	const id = $derived(pilihan ?? ids[0]);
	const current = $derived(weights[id]);
	const rows = $derived(students.filter((m) => m.canNilai && m.mapelId === id));
	let input = $state<BobotRapor>();
	let confirmed = $state(false);
	let saving = $state(false);
	let error = $state('');
	const bobot = $derived(input ?? current);
	const valid = $derived(bobotRaporValid(bobot));
	const hasGrades = $derived(
		rows.some((m) => m.naLingkup != null || m.sts != null || m.sas != null)
	);
	const unchanged = $derived(
		current &&
			current.lingkup === bobot.lingkup &&
			current.sts === bobot.sts &&
			current.sas === bobot.sas
	);
	const ready = $derived(
		current && valid && !saving && !locked && !dirty && !unchanged && (!hasGrades || confirmed)
	);
	onMount(() => {
		dialog.showModal();
	});

	function changeWeight(value: BobotRapor) {
		input = value;
		confirmed = false;
		error = '';
	}
	async function submit() {
		if (!ready) return;
		saving = true;
		error = '';
		const body = new FormData();
		body.set('mapelId', String(id));
		body.set('bobotF', String(bobot.lingkup));
		body.set('bobotS', String(bobot.sts));
		body.set('bobotAS', String(bobot.sas));
		body.set('konfirmasi', '1');
		body.set('snapshot', snapshotBobot(rows, current));
		try {
			const res = await fetch('?/simpanBobotMapel', { method: 'POST', body });
			const result = deserialize(await res.text());
			if (result.type !== 'success') {
				error =
					result.type === 'failure'
						? String(result.data?.fail ?? 'Gagal menyimpan bobot.')
						: 'Periksa koneksi dan coba lagi.';
				confirmed = false;
				return;
			}
			await invalidate('app:asesmen-sumatif');
			toast('Bobot rapor diperbarui. Nilai yang diinput guru tetap tersimpan.', 'success');
			close();
		} catch {
			error = 'Periksa koneksi dan muat ulang untuk memastikan bobot tersimpan.';
		} finally {
			saving = false;
		}
	}
</script>

<dialog
	bind:this={dialog}
	class="modal modal-bottom sm:modal-middle bg-slate-950/40"
	aria-labelledby="judul-bobot-mapel"
	oncancel={(event) => {
		event.preventDefault();
		if (!saving) close();
	}}
>
	<div
		class="modal-box flex max-h-[94dvh] w-full max-w-md flex-col overflow-hidden bg-white p-0 text-slate-900 sm:max-h-[90dvh] dark:bg-zinc-900 dark:text-zinc-100"
	>
		<div class="overflow-y-auto px-4 pt-4 sm:px-6 sm:pt-5">
			<h2 class="text-lg font-bold" id="judul-bobot-mapel">Bobot Mapel</h2>
			<p class="mt-1 text-sm font-medium">{subject}</p>
			{#if ids.length > 1}
				<label class="mt-2 block text-sm"
					>Pilih mapel
					<select
						class="select w-full"
						value={id}
						disabled={saving}
						onchange={(e) => {
							pilihan = Number(e.currentTarget.value);
							input = undefined;
							confirmed = false;
							error = '';
						}}
					>
						{#each ids as key (key)}
							<option value={key}
								>{students.find((m) => m.mapelId === key)?.agamaLabel ?? 'Mapel ' + key}</option
							>
						{/each}
					</select>
				</label>
			{/if}
			{#if current}
				<p class="mt-1 text-xs text-slate-500 dark:text-zinc-400">
					Saat ini · F {current.lingkup}% · S {current.sts}% · AS {current.sas}%
				</p>
				<BobotRaporFields {bobot} change={changeWeight} disabled={saving || locked || dirty} />
				<p class="mt-2 text-xs leading-relaxed text-slate-600 dark:text-zinc-300">
					{#if bobot.lingkup === 0 && bobot.sts > 0}
						Bobot Formatif 0%. Nilai tengah semester hanya memakai S.
					{:else if bobot.lingkup + bobot.sts > 0}
						Nilai tengah semester mengikuti perbandingan bobot Formatif dan Sumatif.
					{:else}
						Nilai tengah semester mengikuti pengaturan sekolah.
					{/if}
				</p>
			{/if}
		</div>
		<footer
			class="space-y-3 border-t border-slate-200 px-4 py-4 text-xs dark:border-zinc-700 sm:px-6"
		>
			{#if error}<p class="text-red-600 dark:text-red-400" role="alert">{error}</p>{/if}
			{#if locked || dirty || !current}
				<p class="text-amber-700 dark:text-amber-300">
					{locked
						? 'Nilai sudah dikunci.'
						: dirty
							? 'Simpan draf nilai sebelum mengubah bobot.'
							: 'Tidak ada mapel yang bisa diubah.'}
				</p>
			{:else if unchanged}
				<p>Bobot ini sudah digunakan.</p>
			{:else if valid && hasGrades}
				<label class="flex items-start gap-2 leading-relaxed"
					><input
						type="checkbox"
						class="checkbox checkbox-sm checkbox-primary"
						bind:checked={confirmed}
						disabled={saving}
					/>Hitung ulang nilai rapor mapel ini. Nilai yang saya masukkan dan nilai revisi tetap
					tersimpan.</label
				>
			{/if}
			<div class="flex justify-end gap-2">
				<button type="button" class="btn min-h-11" disabled={saving} onclick={close}>Batal</button>
				<button type="button" class="btn btn-primary min-h-11" disabled={!ready} onclick={submit}
					>{saving ? 'Menyimpan…' : 'Simpan bobot'}</button
				>
			</div>
		</footer>
	</div>
</dialog>
