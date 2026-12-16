<script lang="ts">
	import { onMount } from 'svelte';
	let {
		columns,
		stage,
		close
	}: {
		columns: { key: string; label: string; students: { id: number; nama: string }[] }[];
		stage: (key: string, id: number, score: string) => void;
		close: () => void;
	} = $props();
	let dialog: HTMLDialogElement;
	let key = $state('');
	let studentId = $state<number | undefined>();
	let score = $state('');
	const incomplete = $derived(columns.filter((c) => c.students.length));
	const column = $derived(incomplete.find((c) => c.key === key) ?? incomplete[0]);
	const total = $derived(incomplete.reduce((n, c) => n + c.students.length, 0));
	const student = $derived(column?.students.find((s) => s.id === studentId));
	const normalized = $derived(score.trim().replace(',', '.'));
	const valid = $derived(
		!!student && /^\d{1,3}(?:\.\d{1,2})?$/.test(normalized) && Number(normalized) <= 100
	);
	onMount(() => {
		dialog.showModal();
	});
</script>

<dialog bind:this={dialog} aria-labelledby="empty-grades" onclose={close} class="modal">
	<div class="modal-box space-y-4 text-sm">
		<h2 id="empty-grades" class="text-lg font-bold">Periksa nilai kosong</h2>
		{#if column}
			<p>
				Ada <strong>{total} nilai kosong</strong> di {incomplete.length} kolom yang bisa Anda isi. Kolom
				Revisi tidak dihitung.
			</p>
			<label class="block font-semibold"
				>Kolom penilaian
				<select
					class="select mt-1 w-full truncate"
					value={column.key}
					onchange={(e) => {
						key = e.currentTarget.value;
						studentId = undefined;
						score = '';
					}}
				>
					{#each incomplete as c (c.key)}
						<option value={c.key}>{c.label}</option>
					{/each}
				</select>
				<span class="mt-2 block text-xs font-normal"
					>{column.students.length} murid belum dinilai di kolom ini.</span
				>
			</label>
			<label class="block font-semibold"
				>Nama murid
				<select
					class="select mt-1 w-full truncate"
					bind:value={studentId}
					onchange={() => {
						score = '';
					}}
				>
					<option value={undefined} disabled>Pilih murid</option>
					{#each column.students as s (s.id)}
						<option value={s.id}>{s.nama}</option>
					{/each}
				</select>
			</label>
			<label class="block font-semibold"
				>Nilai (0–100)
				<input
					class="input mt-1 w-full"
					disabled={!student}
					inputmode="decimal"
					bind:value={score}
					maxlength="6"
				/>
			</label>
			{#if score && !valid}<p role="alert" class="text-error">
					Masukkan nilai 0–100 dengan maksimal dua angka desimal.
				</p>{/if}
			<p>Isian ini tetap di perangkat sampai Anda memilih Simpan Nilai di matriks.</p>
		{:else}
			<p>
				{columns.length
					? 'Semua kolom yang bisa Anda isi sudah lengkap.'
					: 'Belum ada kolom yang dapat diisi.'}
			</p>
		{/if}
		<div class="modal-action flex-wrap gap-2">
			<button type="button" class="btn min-h-11" onclick={close}>Tutup</button>
			{#if column}<button
					type="button"
					class="btn btn-primary min-h-11"
					disabled={!valid}
					onclick={() => {
						if (valid && student) stage(column.key, student.id, normalized);
					}}>Masukkan ke draf</button
				>{/if}
		</div>
	</div>
</dialog>
