<script lang="ts">
	import Icon from '$lib/components/icon.svelte';
	type Item = {
		id: number;
		nama: string;
		nis: string | null;
		periode: string;
		waktu: string;
		portal: boolean;
		semester: string | null;
		tahun: string | null;
		kelas: string | null;
	};
	let items = $state<Item[]>([]);
	let more = $state(false),
		loading = $state(false),
		query = $state(''),
		active = $state(''),
		issue = $state('');
	let panel = $state<HTMLDetailsElement>();
	async function load(next = false) {
		if (loading) return;
		if (!next) {
			active = query.trim();
			items = [];
			more = false;
		}
		loading = true;
		issue = '';
		const params = new URLSearchParams({ q: active });
		if (next) params.set('before', String(items.at(-1)?.id));
		try {
			const res = await fetch('/cetak/rapor/arsip?' + params, {
				headers: { Accept: 'application/json' }
			});
			const body = await res.json();
			if (!res.ok) {
				issue = body.message ?? 'Gagal memuat arsip.';
				return;
			}
			items = [...items, ...body.items];
			more = body.more;
		} catch {
			issue = 'Tidak dapat memuat arsip. Periksa koneksi lalu coba lagi.';
		} finally {
			loading = false;
		}
	}
</script>

<details
	class="group min-w-0 px-4 text-sm open:pb-4 sm:px-5 border-slate-200 not-first:border-t dark:border-zinc-800"
	bind:this={panel}
	ontoggle={() => {
		if (panel?.open) void load();
	}}
>
	<summary
		class="flex min-h-14 cursor-pointer list-none items-center gap-2.5 font-semibold text-slate-800 transition hover:text-blue-700 dark:text-zinc-100 dark:hover:text-blue-300"
		><Icon name="folder" class="size-[18px] text-slate-500 dark:text-zinc-400" />Arsip PDF rapor<span
			class="ml-auto text-slate-500 transition-transform group-open:rotate-180 dark:text-zinc-400"
			><Icon name="down" class="size-4" /></span
		></summary
	>
	<form
		class="mt-3 flex gap-2"
		onsubmit={(e) => {
			e.preventDefault();
			void load();
		}}
	>
		<input
			type="search"
			class="input min-w-0 flex-1"
			placeholder="Cari nama, NIS atau NISN"
			aria-label="Cari arsip rapor"
			bind:value={query}
		/>
		<button class="btn btn-primary" disabled={loading} type="submit">Cari</button>
	</form>
	<div class="mt-3 max-h-96 divide-y divide-slate-200 overflow-y-auto dark:divide-zinc-700">
		{#each items as item (item.id)}
			<div class="flex flex-wrap items-center justify-between gap-2 py-3">
				<div>
					<p class="font-semibold">{item.nama} · {item.nis || '—'}</p>
					<p class="mt-1 text-xs">
						{[item.kelas, item.tahun, item.semester, item.periode.toUpperCase()]
							.filter(Boolean)
							.join(' · ')}
					</p>
					<p class="mt-1 text-xs text-slate-500 dark:text-zinc-400">
						#{item.id} · {new Date(item.waktu).toLocaleString('id-ID', {
							timeZone: 'Asia/Jakarta'
						})} WIB · {item.portal ? 'Diterbitkan ke portal' : 'Arsip sekolah'}
					</p>
				</div>
				<a
					class="btn btn-sm btn-outline"
					data-sveltekit-reload
					href={'/cetak/rapor/arsip?id=' + item.id}
					download>Unduh PDF</a
				>
			</div>
		{:else}
			{#if !loading && !issue}<p>Belum ada arsip yang sesuai.</p>{/if}
		{/each}
	</div>
	{#if loading}<p role="status">Memuat arsip…</p>{:else if issue}<p role="alert">
			{issue}
		</p>{:else if more}<button type="button" class="btn btn-sm" onclick={() => load(true)}
			>Muat versi sebelumnya</button
		>{/if}
</details>
