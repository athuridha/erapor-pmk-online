<script lang="ts">
	import Icon from '$lib/components/icon.svelte';
	type AcademicContext = {
		activeSemesterId: number | null;
		tahunAjaranList: Array<{
			nama: string;
			semester: Array<{ id: number; nama: string }>;
		}>;
	} | null;

	let {
		selectedDocument,
		canCustomize,
		academicContext = null
	}: {
		selectedDocument: string;
		canCustomize: boolean;
		academicContext: AcademicContext;
	} = $props();

	const activeSemester = $derived.by(() => {
		const context = academicContext;
		if (!context?.activeSemesterId) return null;
		for (const tahun of context.tahunAjaranList ?? []) {
			const match = tahun.semester.find((item) => item.id === context.activeSemesterId);
			if (match) {
				return {
					...match,
					tahunAjaranNama: tahun.nama
				};
			}
		}
		return null;
	});

	const customizable = $derived(
		!['rapor-pkl', 'rapor-p5', 'buku-tamu', 'jurnal-mengajar'].includes(selectedDocument)
	);
</script>

<header class="flex flex-wrap items-center justify-between gap-x-2 gap-y-3">
	<div>
		<h1 class="text-xl font-bold tracking-tight text-slate-950 sm:text-2xl dark:text-zinc-50">
			Cetak Dokumen
		</h1>
		<p class="mt-1 flex items-center gap-1.5 text-xs text-slate-600 sm:text-sm dark:text-zinc-400">
			<Icon name="calendar" class="size-4" />
			{#if activeSemester}
				{activeSemester.tahunAjaranNama} · Semester {activeSemester.nama.replace(
					/^semester\s+/i,
					''
				)}
			{:else}
				Semester belum dipilih
			{/if}
		</p>
	</div>
	{#if canCustomize && customizable}
		<a
			href="/cetak/kustomisasi?dokumen={selectedDocument}"
			class="inline-flex min-h-11 items-center gap-2 rounded-xl border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-800 shadow-xs transition hover:border-blue-300 hover:text-blue-700 sm:px-4 sm:text-sm dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:border-blue-400"
		>
			<Icon name="edit" class="size-4" />
			{#if selectedDocument === 'rapor-program-unggulan'}
				<span>Atur kop<span class="hidden sm:inline">&nbsp;dan tampilan</span></span>
			{:else}
				<span>Kustomisasi<span class="hidden sm:inline">&nbsp;cetak</span></span>
			{/if}
		</a>
	{/if}
</header>
