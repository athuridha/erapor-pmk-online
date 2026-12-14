<script lang="ts">
	import { enhance } from '$app/forms';
	import type { SubmitFunction } from '@sveltejs/kit';
	import Icon from '$lib/components/icon.svelte';
	import { toast } from '$lib/components/toast.svelte';
	import RingkasanPortal from '$lib/components/portal-orang-tua/ringkasan.svelte';
	import DirektoriAkun from '$lib/components/portal-orang-tua/direktori-akun.svelte';
	import TambahAkun from '$lib/components/portal-orang-tua/tambah-akun.svelte';
	import type { ParentAccount as AccountRow } from '$lib/components/portal-orang-tua/types';
	import type { PageData } from './$types';

	let { data, form } = $props();

	type Feedback = {
		error?: string;
		created?: { nama: string; telepon: string; password: string; children: number };
		reset?: { nama: string; telepon: string; password: string };
		generated?: {
			accounts: number;
			links: number;
			phones: number;
			credentials?: Array<{ nama: string; telepon: string; password: string }>;
		};
		toggled?: { nama: string; active: boolean };
		deleted?: { nama: string };
		publish?: {
			students: number;
			parents: number;
			links: number;
			grades: number;
			attendance: number;
			schedules: number;
			subjects: number;
		};
	};

	const pageData = $derived(
		data as PageData & {
			portalTarget?: 'libsql' | 'd1' | 'local' | 'unconfigured';
			portalConfigured?: boolean;
			classes?: Array<{
				id: number;
				nama: string;
				jurusanKode?: string | null;
				jurusanNama?: string | null;
			}>;
			students?: Array<{
				id: number;
				nama: string;
				nis: string;
				kelas: string;
				jurusanKode?: string | null;
				jurusanNama?: string | null;
			}>;
		}
	);
	const feedback = $derived(form as Feedback | null);
	const accounts = $derived((pageData.accounts ?? []) as AccountRow[]);
	const students = $derived(pageData.students ?? []);
	const classOptions = $derived(pageData.classes ?? []);
	const targetMode = $derived(
		pageData.portalTarget ?? (pageData.portalConfigured ? 'd1' : 'unconfigured')
	);

	let tambahTerbuka = $state(false);

	let busy = $state<string | null>(null);
	let konfirmasi = $state<
		| { jenis: 'publikasi' }
		| { jenis: 'reset'; akun: AccountRow }
		| { jenis: 'hapus'; akun: AccountRow }
		| null
	>(null);

	function track(key: string, onDone?: () => void): SubmitFunction {
		return () => {
			busy = key;
			return async ({ update }) => {
				await update();
				busy = null;
				onDone?.();
			};
		};
	}

	const totalLinks = $derived(
		accounts.reduce((total, account) => total + (account.children?.length ?? 0), 0)
	);
	const totalAktif = $derived(accounts.filter((account) => account.isActive).length);
	const totalBelumPublikasi = $derived(
		accounts.filter((account) => account.isActive && !account.lastPublishedAt).length
	);

	const kredensialBaru = $derived(
		feedback?.created
			? {
					judul: `Akun orang tua berhasil dibuat: ${feedback.created.nama}`,
					nama: feedback.created.nama,
					telepon: feedback.created.telepon,
					password: feedback.created.password,
					catatan: `${feedback.created.children} siswa terhubung. Jalankan Publikasikan ke Portal agar akun aktif di portal daring.`
				}
			: feedback?.reset
				? {
						judul: `Kata sandi diatur ulang: ${feedback.reset.nama}`,
						nama: feedback.reset.nama,
						telepon: feedback.reset.telepon,
						password: feedback.reset.password,
						catatan:
							'Kata sandi baru berlaku di portal daring setelah Publikasikan ke Portal dijalankan.'
					}
				: null
	);

	const infoAksi = $derived.by(() => {
		if (feedback?.publish) {
			const p = feedback.publish;
			return {
				nada: 'sukses' as const,
				judul: 'Publikasi ke portal daring berhasil',
				isi: `${p.students} siswa, ${p.parents} akun orang tua, ${p.links} tautan siswa, ${p.subjects} mata pelajaran, ${p.grades} nilai, ${p.attendance} rekap presensi, dan ${p.schedules} baris jadwal telah diperbarui.`
			};
		}
		if (feedback?.generated) {
			const g = feedback.generated;
			return {
				nada: 'sukses' as const,
				judul: 'Sinkronisasi data wali selesai',
				isi: `${g.accounts} akun baru dibuat dan ${g.links} tautan siswa ditambahkan dari ${g.phones} nomor HP unik.`
			};
		}
		if (feedback?.toggled) {
			return {
				nada: 'info' as const,
				judul: `Akun ${feedback.toggled.nama} ${feedback.toggled.active ? 'diaktifkan' : 'dinonaktifkan'}`,
				isi: 'Jalankan Publikasikan ke Portal agar perubahan status ikut berlaku di portal daring.'
			};
		}
		if (feedback?.deleted) {
			return {
				nada: 'info' as const,
				judul: `Akun ${feedback.deleted.nama} dihapus dari e-Rapor`,
				isi: 'Jalankan Publikasikan ke Portal untuk menonaktifkan akses akun tersebut di portal daring.'
			};
		}
		return null;
	});

	function formatDate(value: string | null | undefined) {
		if (!value) return 'Belum dipublikasikan';
		const date = new Date(value);
		if (Number.isNaN(date.getTime())) return value;
		return new Intl.DateTimeFormat('id-ID', {
			dateStyle: 'medium',
			timeStyle: 'short'
		}).format(date);
	}

	async function salinKredensial(nama: string, telepon: string, sandi: string) {
		const teks = `Portal Orang Tua SMK Pratama Mulya Karawang\nNama: ${nama}\nID Masuk (No HP / NIS): ${telepon}\nKata Sandi: ${sandi}\nTautan: ${pageData.portalUrl}`;
		try {
			await navigator.clipboard.writeText(teks);
			toast('Kredensial berhasil disalin ke papan klip.', 'success');
		} catch {
			toast('Gagal menyalin otomatis. Salin teks kredensial secara manual.', 'warning');
		}
	}

	async function salinSemuaKredensial(
		rows: Array<{ nama: string; telepon: string; password: string }>
	) {
		const text = rows.map((row) => `${row.nama}\t${row.telepon}\t${row.password}`).join('\n');
		try {
			await navigator.clipboard.writeText(text);
			toast('Kredensial awal disalin. Simpan dan bagikan dengan aman.', 'success');
		} catch {
			toast('Gagal menyalin otomatis. Salin kredensial pada daftar secara manual.', 'warning');
		}
	}

	function tutupKonfirmasi() {
		if (busy === 'confirm') return;
		konfirmasi = null;
	}

	$effect(() => {
		if (feedback?.created) {
			tambahTerbuka = false;
		}
	});
</script>

<svelte:window onkeydown={(e) => e.key === 'Escape' && tutupKonfirmasi()} />

<div class="space-y-5">
	<RingkasanPortal
		{targetMode}
		portalUrl={pageData.portalUrl}
		lastPublish={formatDate(pageData.lastPublish)}
		semester={pageData.semester
			? `${pageData.semester.nama}${pageData.semester.tahunAjaran ? ` · ${pageData.semester.tahunAjaran}` : ''}`
			: 'Semester belum diatur'}
		students={students.length}
		contacts={pageData.contactCount ?? 0}
		accounts={accounts.length}
		activeAccounts={totalAktif}
		pendingAccounts={totalBelumPublikasi}
		links={totalLinks}
		busy={busy === 'confirm'}
		onpublish={() => (konfirmasi = { jenis: 'publikasi' })}
	/>

	{#if feedback?.error}
		<div
			class="flex items-start gap-2.5 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-950 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-200"
			role="alert"
		>
			<span aria-hidden="true" class="mt-0.5 shrink-0 text-rose-600 dark:text-rose-400">
				<Icon name="error" class="h-4 w-4" />
			</span>
			<span>{feedback.error}</span>
		</div>
	{/if}

	{#if kredensialBaru}
		<div
			class="flex flex-col gap-3 rounded-2xl border border-emerald-200 bg-emerald-50/90 px-4 py-3.5 text-xs text-emerald-950 sm:flex-row sm:items-center sm:justify-between dark:border-emerald-900/60 dark:bg-emerald-950/35 dark:text-emerald-200"
			role="status"
		>
			<div class="flex items-start gap-2.5">
				<span aria-hidden="true" class="mt-0.5 shrink-0 text-emerald-700 dark:text-emerald-400">
					<Icon name="key" class="h-4 w-4" />
				</span>
				<div>
					<p class="font-semibold">{kredensialBaru.judul}</p>
					<p class="mt-0.5">
						Nomor HP <strong class="font-mono">{kredensialBaru.telepon}</strong> · Kata sandi
						<strong class="font-mono">{kredensialBaru.password}</strong>
					</p>
					<p class="mt-0.5 text-emerald-900 dark:text-emerald-300">{kredensialBaru.catatan}</p>
				</div>
			</div>
			<button
				type="button"
				class="inline-flex min-h-9 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-emerald-300 bg-white px-3 text-xs font-semibold text-emerald-900 transition-colors hover:bg-emerald-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700 dark:border-emerald-800 dark:bg-zinc-900 dark:text-emerald-200 dark:hover:bg-zinc-800"
				onclick={() =>
					salinKredensial(kredensialBaru.nama, kredensialBaru.telepon, kredensialBaru.password)}
			>
				<span aria-hidden="true"><Icon name="copy" class="h-3.5 w-3.5" /></span>
				<span>Salin Kredensial</span>
			</button>
		</div>
	{/if}

	{#if infoAksi}
		<div
			class="flex items-start gap-2.5 rounded-2xl border px-4 py-3 text-xs {infoAksi.nada ===
			'sukses'
				? 'border-emerald-200 bg-emerald-50/90 text-emerald-950 dark:border-emerald-900/60 dark:bg-emerald-950/35 dark:text-emerald-200'
				: 'border-blue-200 bg-blue-50/90 text-blue-950 dark:border-blue-900/60 dark:bg-blue-950/35 dark:text-blue-200'}"
			role="status"
		>
			<span
				aria-hidden="true"
				class="mt-0.5 shrink-0 {infoAksi.nada === 'sukses'
					? 'text-emerald-700 dark:text-emerald-400'
					: 'text-blue-700 dark:text-blue-400'}"
			>
				<Icon name={infoAksi.nada === 'sukses' ? 'success' : 'info'} class="h-4 w-4" />
			</span>
			<div>
				<p class="font-semibold">{infoAksi.judul}</p>
				<p class="mt-0.5 tabular-nums">{infoAksi.isi}</p>
			</div>
		</div>
	{/if}

	{#if feedback?.generated?.credentials?.length}
		<section
			class="rounded-2xl border border-amber-200 bg-amber-50/90 p-4 text-xs text-amber-950 dark:border-amber-900/60 dark:bg-amber-950/35 dark:text-amber-200"
			aria-label="Kredensial sementara akun baru"
		>
			<div class="flex flex-wrap items-start justify-between gap-3">
				<div>
					<h2 class="font-semibold">Kata sandi sementara akun baru</h2>
					<p class="mt-1">
						Daftar ini hanya tampil setelah pembuatan. Salin dan bagikan secara aman.
					</p>
				</div>
				<button
					type="button"
					class="btn btn-sm"
					onclick={() => salinSemuaKredensial(feedback?.generated?.credentials ?? [])}
				>
					Salin daftar
				</button>
			</div>
			<div
				class="mt-3 max-h-64 overflow-auto rounded-xl border border-amber-200 bg-white dark:border-amber-900 dark:bg-zinc-900"
			>
				{#each feedback.generated.credentials as credential (credential.telepon)}
					<div
						class="grid gap-1 border-b border-amber-100 px-3 py-2 last:border-b-0 sm:grid-cols-[1fr_1fr_1.2fr] dark:border-amber-900/50"
					>
						<span>{credential.nama}</span>
						<span class="font-mono">{credential.telepon}</span>
						<span class="break-all font-mono">{credential.password}</span>
					</div>
				{/each}
			</div>
		</section>
	{/if}

	{#if pageData.contactCount === 0 && accounts.length === 0}
		<div
			class="flex items-start gap-2.5 rounded-2xl border border-amber-200 bg-amber-50/90 px-4 py-3 text-xs text-amber-950 dark:border-amber-900/60 dark:bg-amber-950/35 dark:text-amber-200"
		>
			<span aria-hidden="true" class="mt-0.5 shrink-0 text-amber-700 dark:text-amber-400">
				<Icon name="warning" class="h-4 w-4" />
			</span>
			<div>
				<p class="font-semibold">Belum ada nomor HP orang tua atau wali pada data siswa</p>
				<p class="mt-0.5">
					Lengkapi kolom kontak orang tua di menu
					<a
						class="font-semibold text-blue-700 underline hover:text-blue-800 dark:text-blue-400"
						href="/master-data/murid">Data Siswa</a
					>, lalu klik <strong>Buat Otomatis dari Data Wali</strong>, atau tambahkan akun melalui
					formulir manual.
				</p>
			</div>
		</div>
	{/if}

	<DirektoriAkun
		{accounts}
		{busy}
		ontrack={track}
		ontambah={() => (tambahTerbuka = true)}
		onreset={(akun) => (konfirmasi = { jenis: 'reset', akun })}
		onhapus={(akun) => (konfirmasi = { jenis: 'hapus', akun })}
	/>
	<details
		class="rounded-xl border border-slate-200 bg-white px-5 py-3 text-xs text-slate-500 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400"
	>
		<summary class="cursor-pointer font-medium text-slate-700 dark:text-zinc-300"
			>Cara kerja publikasi</summary
		>
		<p class="mt-2 max-w-3xl leading-relaxed">
			Publikasi memperbarui nilai sumatif, rekap ketidakhadiran, jadwal pelajaran, dan catatan wali
			kelas pada semester aktif. Publikasikan kembali setelah membuat akun atau mengubah sandi dan
			status akun agar perubahan berlaku di portal daring.
		</p>
	</details>
</div>

{#if tambahTerbuka}
	<TambahAkun
		{students}
		{classOptions}
		{busy}
		error={feedback?.error}
		onsubmit={track('create')}
		onclose={() => (tambahTerbuka = false)}
	/>
{/if}
{#if konfirmasi}
	<dialog class="modal-open modal" open aria-labelledby="judul-dialog-konfirmasi">
		<div
			class="modal-box max-w-md rounded-2xl border border-slate-200 bg-white p-5 shadow-xl dark:border-zinc-800 dark:bg-zinc-900"
		>
			<div class="flex items-start justify-between gap-3">
				<div>
					<h2
						id="judul-dialog-konfirmasi"
						class="text-base font-bold text-slate-900 dark:text-zinc-100"
					>
						{#if konfirmasi.jenis === 'publikasi'}
							Publikasikan Data ke Portal Orang Tua?
						{:else if konfirmasi.jenis === 'reset'}
							Atur Ulang Kata Sandi {konfirmasi.akun.nama}?
						{:else}
							Hapus Akun {konfirmasi.akun.nama}?
						{/if}
					</h2>
					<p class="mt-1 text-xs leading-relaxed text-slate-600 dark:text-zinc-300">
						{#if konfirmasi.jenis === 'publikasi'}
							Data nilai, presensi, jadwal pelajaran, dan catatan wali kelas di portal publik akan
							diperbarui mengikuti semester aktif saat ini ({totalAktif} akun aktif).
						{:else if konfirmasi.jenis === 'reset'}
							Kata sandi akun nomor <strong class="font-mono">{konfirmasi.akun.telepon}</strong>
							akan diganti dengan kata sandi sementara yang dibuat otomatis. Orang tua wajib menggantinya
							saat masuk kembali.
						{:else}
							Akun nomor <strong class="font-mono">{konfirmasi.akun.telepon}</strong> beserta
							{konfirmasi.akun.children.length} tautan siswa akan dihapus dari daftar ini.
						{/if}
					</p>
				</div>
				<button
					type="button"
					class="inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-zinc-300 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
					onclick={tutupKonfirmasi}
					disabled={busy === 'confirm'}
					aria-label="Tutup dialog konfirmasi"
				>
					<span aria-hidden="true"><Icon name="close" class="h-4 w-4" /></span>
				</button>
			</div>

			<form
				method="POST"
				action={konfirmasi.jenis === 'publikasi'
					? '?/publish'
					: konfirmasi.jenis === 'reset'
						? '?/reset'
						: '?/delete'}
				class="mt-5 flex items-center justify-end gap-2"
				use:enhance={track('confirm', () => {
					konfirmasi = null;
				})}
			>
				{#if konfirmasi.jenis !== 'publikasi'}
					<input type="hidden" name="id" value={konfirmasi.akun.id} />
				{/if}
				<button
					type="button"
					class="inline-flex min-h-9 cursor-pointer items-center justify-center rounded-xl border border-slate-300 bg-white px-3.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800"
					onclick={tutupKonfirmasi}
					disabled={busy === 'confirm'}
				>
					Batal
				</button>
				<button
					type="submit"
					class="inline-flex min-h-9 cursor-pointer items-center justify-center gap-1.5 rounded-xl px-4 text-xs font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50 {konfirmasi.jenis ===
					'hapus'
						? 'bg-rose-600 hover:bg-rose-700'
						: 'bg-blue-600 hover:bg-blue-700'}"
					disabled={busy === 'confirm'}
				>
					{#if busy === 'confirm'}
						<span class="loading loading-spinner loading-xs" aria-hidden="true"></span>
						<span>Memproses...</span>
					{:else if konfirmasi.jenis === 'publikasi'}
						<span aria-hidden="true"><Icon name="telegram" class="h-3.5 w-3.5" /></span>
						<span>Publikasikan Sekarang</span>
					{:else if konfirmasi.jenis === 'reset'}
						<span>Atur Ulang Sandi</span>
					{:else}
						<span aria-hidden="true"><Icon name="del" class="h-3.5 w-3.5" /></span>
						<span>Hapus Akun</span>
					{/if}
				</button>
			</form>
		</div>
		<form method="dialog" class="modal-backdrop">
			<button type="button" onclick={tutupKonfirmasi}>Tutup</button>
		</form>
	</dialog>
{/if}
