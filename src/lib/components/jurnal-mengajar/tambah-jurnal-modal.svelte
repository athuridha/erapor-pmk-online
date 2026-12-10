<script lang="ts">
	import FormEnhance from '$lib/components/form-enhance.svelte';
	import { setLoading } from '$lib/components/global-modal.svelte';
	import Icon from '$lib/components/icon.svelte';

	interface TujuanPembelajaranItem {
		id: number;
		deskripsi: string;
		lingkupMateri: string;
		mataPelajaranId: number;
	}

	interface MataPelajaranItem {
		id: number;
		nama: string;
		kode: string | null;
	}

	interface EditData {
		id: number;
		kelasId: number;
		mataPelajaranId: number;
		lingkupMateri: string;
		tujuanPembelajaranId: number | null;
		catatan: string;
	}

	interface Props {
		editData: EditData | null;
		tanggal?: string;
		kelasId?: number;
		mapelId?: number | null;
		mataPelajaranList: MataPelajaranItem[];
		tujuanPembelajaranList: TujuanPembelajaranItem[];
		onAction?: (actions: { submit: () => void }) => void;
		onSuccess?: (params: { data?: Record<string, unknown> }) => void | Promise<void>;
	}

	let {
		editData,
		tanggal,
		kelasId,
		mapelId,
		mataPelajaranList,
		tujuanPembelajaranList,
		onAction,
		onSuccess
	}: Props = $props();

	const defaultKelasId = $derived(editData?.kelasId ?? kelasId ?? 0);
	const defaultMapelId = $derived(editData?.mataPelajaranId ?? mapelId ?? 0);

	// Form state
	// svelte-ignore state_referenced_locally
	let formKelasId = $state(defaultKelasId);
	// svelte-ignore state_referenced_locally
	let formMapelId = $state(defaultMapelId);
	// svelte-ignore state_referenced_locally
	let formLingkupMateri = $state(editData?.lingkupMateri ?? '');
	// svelte-ignore state_referenced_locally
	let formTujuanPembelajaranId = $state(editData?.tujuanPembelajaranId ?? null);
	// svelte-ignore state_referenced_locally
	let formCatatan = $state(editData?.catatan ?? '');
	let aiSuasana = $state('');
	let aiLoading = $state(false);
	let aiError = $state('');

	const SUASANA_OPTIONS = [
		'Kondusif dan tuntas',
		'Praktik bengkel/lab lancar',
		'Perlu penguatan latihan'
	];

	const formId = 'tambah-jurnal-form';

	const filteredLingkupMateri = $derived.by(() => {
		const set = new Set<string>();
		for (const tp of tujuanPembelajaranList) {
			if (formMapelId && tp.mataPelajaranId === formMapelId && tp.lingkupMateri) {
				set.add(tp.lingkupMateri);
			}
		}
		return Array.from(set).sort();
	});

	const filteredTujuanPembelajaran = $derived.by(() => {
		return tujuanPembelajaranList.filter(
			(tp) =>
				tp.lingkupMateri === formLingkupMateri &&
				(formMapelId === 0 || tp.mataPelajaranId === formMapelId)
		);
	});

	const selectedMapelNama = $derived(
		mataPelajaranList.find((mp) => mp.id === formMapelId)?.nama ?? ''
	);
	const selectedTpDeskripsi = $derived(
		filteredTujuanPembelajaran.find((tp) => tp.id === formTujuanPembelajaranId)?.deskripsi ?? ''
	);

	async function generateCatatanWithAi() {
		if (aiLoading || !formLingkupMateri.trim()) return;
		aiLoading = true;
		aiError = '';
		try {
			const resp = await fetch('/api/ai/jurnal-mengajar', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({
					kelasId: formKelasId || undefined,
					mataPelajaranId: formMapelId || undefined,
					mapelNama: selectedMapelNama,
					lingkupMateri: formLingkupMateri,
					tujuanPembelajaran: selectedTpDeskripsi,
					tanggal: tanggal ?? '',
					suasana: aiSuasana,
					catatanAwal: formCatatan.trim()
				})
			});
			const payload = await resp.json().catch(() => ({}));
			if (!resp.ok) {
				aiError =
					typeof payload?.message === 'string'
						? payload.message
						: 'Gagal menyusun catatan jurnal dengan AI.';
				return;
			}
			if (typeof payload?.catatan === 'string' && payload.catatan.trim()) {
				formCatatan = payload.catatan.trim().slice(0, 300);
			} else {
				aiError = 'AI tidak mengembalikan catatan.';
			}
		} catch {
			aiError = 'Gagal menghubungi layanan AI.';
		} finally {
			aiLoading = false;
		}
	}

	function handleSuccess({ data }: { form: HTMLFormElement; data?: Record<string, unknown> }) {
		void onSuccess?.({ data });
	}

	$effect(() => {
		onAction?.({
			submit: () => (document.getElementById(formId) as HTMLFormElement | null)?.requestSubmit()
		});
	});

	// When mapel changes, reset lingkupMateri if current selection is invalid
	$effect(() => {
		if (formLingkupMateri && !filteredLingkupMateri.includes(formLingkupMateri)) {
			formLingkupMateri = '';
			formTujuanPembelajaranId = null;
		}
	});

	// When lingkup materi changes, reset TP if current TP doesn't belong to the new lingkup
	$effect(() => {
		if (formLingkupMateri && formTujuanPembelajaranId) {
			const valid = filteredTujuanPembelajaran.some((tp) => tp.id === formTujuanPembelajaranId);
			if (!valid) {
				formTujuanPembelajaranId = null;
			}
		}
	});
</script>

<FormEnhance
	action="?/save"
	id={formId}
	class="space-y-4"
	onsuccess={handleSuccess}
	submitStateChange={setLoading}
>
	<input type="hidden" name="id" value={editData?.id ?? ''} />
	<input type="hidden" name="kelasId" value={formKelasId} />
	<input type="hidden" name="tanggal" value={tanggal ?? ''} />

	{#if mataPelajaranList.length > 0}
		<fieldset class="space-y-1.5">
			<label class="block text-xs font-medium text-slate-700 dark:text-zinc-300" for="jurnal-mapel"
				>Mata Pelajaran</label
			>
			<div class="relative flex items-center">
				<select
					id="jurnal-mapel"
					class="h-9 w-full appearance-none truncate rounded-xl border border-[#7e8b9b] bg-white pr-8 pl-3 text-xs font-medium text-slate-900 focus:border-blue-600 focus:outline-none dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100"
					name="mataPelajaranId"
					value={formMapelId}
					onchange={(e) => {
						formMapelId = Number((e.currentTarget as HTMLSelectElement).value);
					}}
				>
					<option value="" disabled>Pilih Mata Pelajaran</option>
					{#each mataPelajaranList as mp (mp.id)}
						<option value={mp.id}>{mp.nama}</option>
					{/each}
				</select>
				<span
					aria-hidden="true"
					class="pointer-events-none absolute right-2.5 flex items-center text-slate-400 dark:text-zinc-400"
				>
					<Icon name="down" class="h-3.5 w-3.5" />
				</span>
			</div>
		</fieldset>
	{/if}

	<fieldset class="space-y-1.5">
		<label class="block text-xs font-medium text-slate-700 dark:text-zinc-300" for="jurnal-lingkup"
			>Lingkup Materi</label
		>
		<div class="relative flex items-center">
			<select
				id="jurnal-lingkup"
				class="h-9 w-full appearance-none truncate rounded-xl border border-[#7e8b9b] bg-white pr-8 pl-3 text-xs font-medium text-slate-900 focus:border-blue-600 focus:outline-none dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100"
				name="lingkupMateri"
				value={formLingkupMateri}
				onchange={(e) => {
					formLingkupMateri = (e.currentTarget as HTMLSelectElement).value;
				}}
				required
			>
				<option value="" disabled>Pilih Lingkup Materi</option>
				{#each filteredLingkupMateri as lm (lm)}
					<option value={lm}>{lm}</option>
				{/each}
			</select>
			<span
				aria-hidden="true"
				class="pointer-events-none absolute right-2.5 flex items-center text-slate-400 dark:text-zinc-400"
			>
				<Icon name="down" class="h-3.5 w-3.5" />
			</span>
		</div>
	</fieldset>

	<fieldset class="space-y-1.5">
		<label class="block text-xs font-medium text-slate-700 dark:text-zinc-300" for="jurnal-tp"
			>Tujuan Pembelajaran</label
		>
		<div class="relative flex items-center">
			<select
				id="jurnal-tp"
				class="h-9 w-full appearance-none truncate rounded-xl border border-[#7e8b9b] bg-white pr-8 pl-3 text-xs font-medium text-slate-900 focus:border-blue-600 focus:outline-none dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100"
				name="tujuanPembelajaranId"
				value={formTujuanPembelajaranId ?? ''}
				onchange={(e) => {
					const val = (e.currentTarget as HTMLSelectElement).value;
					formTujuanPembelajaranId = val ? Number(val) : null;
				}}
			>
				<option value="">Pilih Tujuan Pembelajaran</option>
				{#each filteredTujuanPembelajaran as tp (tp.id)}
					<option value={tp.id}>{tp.deskripsi}</option>
				{/each}
			</select>
			<span
				aria-hidden="true"
				class="pointer-events-none absolute right-2.5 flex items-center text-slate-400 dark:text-zinc-400"
			>
				<Icon name="down" class="h-3.5 w-3.5" />
			</span>
		</div>
		{#if !formLingkupMateri}
			<p class="text-[11px] text-slate-500 dark:text-zinc-400">
				Pilih lingkup materi terlebih dahulu
			</p>
		{/if}
	</fieldset>

	<fieldset class="space-y-2">
		<div class="flex flex-wrap items-center justify-between gap-2">
			<label
				class="block text-xs font-medium text-slate-700 dark:text-zinc-300"
				for="jurnal-catatan">Catatan</label
			>
			<button
				type="button"
				class="inline-flex min-h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-[#7e8b9b] bg-white px-2.5 text-[11px] font-semibold text-slate-800 transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:cursor-not-allowed disabled:opacity-50 dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800"
				onclick={generateCatatanWithAi}
				disabled={aiLoading || !formLingkupMateri.trim()}
				aria-disabled={aiLoading || !formLingkupMateri.trim()}
				aria-busy={aiLoading}
				title={!formLingkupMateri.trim()
					? 'Pilih lingkup materi dulu untuk memakai bantuan AI'
					: 'Susun atau rapikan catatan jurnal dengan AI'}
			>
				{#if aiLoading}
					<span class="loading loading-spinner loading-xs" aria-hidden="true"></span>
					<span>Menyusun...</span>
				{:else}
					<Icon name="sparkles" class="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
					<span>{formCatatan.trim() ? 'Rapikan dengan AI' : 'Buat dengan AI'}</span>
				{/if}
			</button>
		</div>

		<div class="flex flex-wrap gap-1.5" role="group" aria-label="Kondisi kelas untuk bantuan AI">
			{#each SUASANA_OPTIONS as opsi (opsi)}
				{@const active = aiSuasana === opsi}
				<button
					type="button"
					onclick={() => (aiSuasana = active ? '' : opsi)}
					disabled={aiLoading}
					class={`min-h-7 cursor-pointer rounded-lg border px-2 text-[11px] font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 ${
						active
							? 'border-blue-600 bg-blue-50 text-blue-800 dark:border-blue-500 dark:bg-blue-950/60 dark:text-blue-200'
							: 'border-slate-300 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-zinc-700 dark:bg-zinc-800/60 dark:text-zinc-300 dark:hover:bg-zinc-800'
					}`}
				>
					{opsi}
				</button>
			{/each}
		</div>

		{#if aiError}
			<p role="alert" class="text-[11px] font-medium text-rose-700 dark:text-rose-400">
				{aiError}
			</p>
		{/if}

		<textarea
			id="jurnal-catatan"
			class="min-h-24 w-full rounded-xl border border-[#7e8b9b] bg-white p-3 text-xs text-slate-900 placeholder:text-slate-400 focus-visible:border-blue-600 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100 dark:placeholder:text-zinc-400"
			name="catatan"
			rows="3"
			maxlength="300"
			value={formCatatan}
			oninput={(e) => {
				formCatatan = (e.currentTarget as HTMLTextAreaElement).value;
			}}
			placeholder="Tuliskan catatan (maksimal 300 karakter)"
			spellcheck="false"></textarea>
		<p class="text-[11px] text-slate-600 dark:text-zinc-400">{formCatatan.length}/300 karakter</p>
	</fieldset>
</FormEnhance>
