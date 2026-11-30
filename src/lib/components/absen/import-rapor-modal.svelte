<script lang="ts">
	import { onMount } from 'svelte';

	type Props = {
		setUploader?: (fn: () => File | null) => void;
	};

	let { setUploader }: Props = $props();

	let selectedFile = $state<File | undefined>(undefined);

	function onFileChange(e: Event) {
		const input = e.currentTarget as HTMLInputElement;
		const file = input.files?.[0];
		if (file) {
			selectedFile = file;
		}
	}

	onMount(() => {
		setUploader?.(() => selectedFile ?? null);
	});

	$effect(() => {
		setUploader?.(() => selectedFile ?? null);
	});
</script>

<div class="space-y-2.5 p-1">
	<label class="block space-y-1.5">
		<span class="block text-xs font-semibold text-slate-700 dark:text-zinc-300">
			Pilih file Excel (.xlsx)
		</span>
		<input
			type="file"
			class="file-input file-input-bordered w-full rounded-xl border-[#7e8b9b] bg-white text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100"
			accept=".xlsx"
			onchange={onFileChange}
			aria-label="Pilih file Excel ketidakhadiran"
		/>
	</label>
	<p class="text-[11px] leading-relaxed text-slate-500 dark:text-zinc-400">
		Gunakan file dari tombol <strong>Unduh Template</strong> atau spreadsheet dengan kolom
		<strong>Nama Murid</strong> (atau <strong>NIS/NISN</strong>), <strong>Sakit</strong>,
		<strong>Izin</strong>, dan <strong>Alfa</strong>. Sel angka yang dikosongkan otomatis diisi
		<strong>0</strong>.
	</p>
</div>
