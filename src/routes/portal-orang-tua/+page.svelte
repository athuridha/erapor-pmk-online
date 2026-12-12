<script lang="ts">
	import { enhance } from '$app/forms';
	import type { SubmitFunction } from '@sveltejs/kit';
	import Icon from '$lib/components/icon.svelte';
	import { toast } from '$lib/components/toast.svelte';
	import { buildPageNumbers } from '$lib/utils/pagination';
	import type { PageData } from './$types';

	let { data, form } = $props();

	type ChildLink = {
		muridId: number;
		nama: string;
		nis: string;
		kelas: string;
		jurusanKode?: string | null;
		jurusanNama?: string | null;
		hubungan: string;
	};

	type AccountRow = {
		id: number;
		nama: string;
		telepon: string;
		isActive: boolean;
		mustChangePassword: boolean;
		lastPublishedAt: string | null;
		createdAt: string;
		children: ChildLink[];
	};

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

	let cariAkun = $state('');
	let filterStatus = $state<'semua' | 'aktif' | 'nonaktif' | 'belum_publikasi'>('semua');
	let halamanAkun = $state(1);
	const PER_HALAMAN = 20;

	let queryMurid = $state('');
	let filterKelasMurid = $state('semua');
	let selectedIds = $state<number[]>([]);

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

	const akunTersaring = $derived.by(() => {
		const q = cariAkun.trim().toLowerCase();
		return accounts.filter((account) => {
			if (filterStatus === 'aktif' && !account.isActive) return false;
			if (filterStatus === 'nonaktif' && account.isActive) return false;
			if (filterStatus === 'belum_publikasi' && account.lastPublishedAt) return false;
			if (!q) return true;
			if (account.nama.toLowerCase().includes(q) || account.telepon.toLowerCase().includes(q)) {
				return true;
			}
			return account.children.some(
				(c) =>
					c.nama.toLowerCase().includes(q) ||
					c.nis.toLowerCase().includes(q) ||
					c.kelas.toLowerCase().includes(q) ||
					(c.jurusanKode ?? '').toLowerCase().includes(q) ||
					(c.jurusanNama ?? '').toLowerCase().includes(q)
			);
		});
	});

	const totalHalamanAkun = $derived(Math.max(1, Math.ceil(akunTersaring.length / PER_HALAMAN)));
	const halamanEfektif = $derived(Math.min(halamanAkun, totalHalamanAkun));
	const akunHalaman = $derived(
		akunTersaring.slice((halamanEfektif - 1) * PER_HALAMAN, halamanEfektif * PER_HALAMAN)
	);
	const nomorHalaman = $derived(buildPageNumbers(halamanEfektif, totalHalamanAkun));

	const studentMap = $derived(new Map(students.map((s) => [s.id, s])));
	const selectedStudents = $derived(
		selectedIds
			.map((id) => studentMap.get(id))
			.filter((item): item is NonNullable<typeof item> => Boolean(item))
	);

	// Cap rendered list to 80 items so typing stays instant in schools with 1,000+ students.
	const filteredStudents = $derived.by(() => {
		const needle = queryMurid.trim().toLowerCase();
		return students
			.filter((student) => {
				if (filterKelasMurid !== 'semua' && student.kelas !== filterKelasMurid) return false;
				if (!needle) return true;
				return `${student.nama} ${student.nis} ${student.kelas} ${student.jurusanKode ?? ''} ${student.jurusanNama ?? ''}`
					.toLowerCase()
					.includes(needle);
			})
			.slice(0, 80);
	});

	function toggleStudent(id: number, checked: boolean) {
		selectedIds = checked
			? [...new Set([...selectedIds, id])]
			: selectedIds.filter((selectedId) => selectedId !== id);
	}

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
			selectedIds = [];
			queryMurid = '';
		}
	});
</script>

<svelte:window onkeydown={(e) => e.key === 'Escape' && tutupKonfirmasi()} />

<div class="space-y-5">
	<section
		class="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-[0_2px_10px_-4px_rgba(15,23,42,0.06)] sm:p-5 dark:border-zinc-800 dark:bg-zinc-900"
	>
		<div class="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
			<div class="min-w-0 space-y-1">
				<div class="flex flex-wrap items-center gap-2">
					<h1
						class="text-xl font-bold tracking-tight text-slate-900 sm:text-2xl dark:text-zinc-100"
					>
						Portal Orang Tua
					</h1>
					{#if targetMode === 'libsql' || targetMode === 'd1'}
						<span
							class="inline-flex items-center gap-1.5 rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-800 dark:border-emerald-800/70 dark:bg-emerald-950/50 dark:text-emerald-300"
						>
							<Icon name="check" class="h-3 w-3" />
							<span>{targetMode === 'libsql' ? 'libSQL Portal Siap' : 'D1 Portal Siap'}</span>
						</span>
					{:else if targetMode === 'local'}
						<span
							class="inline-flex items-center gap-1.5 rounded-md border border-blue-200 bg-blue-50 px-2 py-0.5 text-[11px] font-semibold text-blue-800 dark:border-blue-800/70 dark:bg-blue-950/50 dark:text-blue-300"
						>
							<Icon name="check" class="h-3 w-3" />
							<span>DB Lokal Portal Aktif</span>
						</span>
					{:else}
						<span
							class="inline-flex items-center gap-1.5 rounded-md border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800 dark:border-amber-800/70 dark:bg-amber-950/50 dark:text-amber-300"
						>
							<Icon name="warning" class="h-3 w-3" />
							<span>Database Portal Belum Diatur</span>
						</span>
					{/if}
				</div>
				<p class="text-xs text-slate-600 sm:text-[13px] dark:text-zinc-300">
					Kelola akun orang tua atau wali siswa, lalu publikasikan nilai, presensi, jadwal, dan
					catatan wali kelas ke portal daring.
				</p>
				<div
					class="flex flex-wrap items-center gap-x-4 gap-y-1 pt-1 text-xs text-slate-600 dark:text-zinc-300"
				>
					<span>
						Sinkronisasi terakhir:
						<strong class="font-semibold text-slate-900 tabular-nums dark:text-zinc-100">
							{formatDate(pageData.lastPublish)}
						</strong>
					</span>
					<a
						class="inline-flex items-center gap-1 font-semibold text-blue-700 hover:underline focus-visible:rounded focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 dark:text-blue-400"
						href={pageData.portalUrl}
						target="_blank"
						rel="noreferrer"
					>
						<span>Buka Portal Publik</span>
						<span aria-hidden="true"><Icon name="export" class="h-3.5 w-3.5" /></span>
					</a>
				</div>
			</div>

			<div class="flex flex-wrap items-center gap-2">
				<a
					class="inline-flex min-h-10 cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 active:bg-slate-100 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800"
					href="/portal-orang-tua/export"
				>
					<span aria-hidden="true"><Icon name="download" class="h-4 w-4" /></span>
					<span>Unduh Kredensial (.csv)</span>
				</a>
				<button
					type="button"
					class="inline-flex min-h-10 cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-blue-600 px-4 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 active:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-50"
					onclick={() => (konfirmasi = { jenis: 'publikasi' })}
					disabled={busy === 'confirm'}
				>
					<span aria-hidden="true"><Icon name="telegram" class="h-4 w-4" /></span>
					<span>Publikasikan ke Portal</span>
				</button>
			</div>
		</div>

		{#if targetMode === 'unconfigured'}
			<div
				class="mt-4 flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50/90 px-3.5 py-3 text-xs text-amber-950 dark:border-amber-900/60 dark:bg-amber-950/35 dark:text-amber-200"
				role="status"
			>
				<span aria-hidden="true" class="mt-0.5 shrink-0 text-amber-700 dark:text-amber-400">
					<Icon name="info" class="h-4 w-4" />
				</span>
				<div>
					<p class="font-semibold">Variabel lingkungan database portal belum lengkap</p>
					<p class="mt-0.5 leading-relaxed">
						Anda tetap dapat membuat akun orang tua dan mengunduh CSV kredensial sekarang. Sebelum
						menjalankan publikasi daring, atur koneksi database portal pada pengaturan server.
					</p>
				</div>
			</div>
		{/if}

		<div
			class="mt-4 grid grid-cols-2 divide-y divide-slate-200 rounded-xl border border-slate-200/80 bg-slate-50/70 sm:grid-cols-4 sm:divide-x sm:divide-y-0 dark:divide-zinc-800 dark:border-zinc-800 dark:bg-zinc-800/40"
		>
			<div class="px-3.5 py-2.5">
				<div class="text-[11px] font-medium text-slate-600 dark:text-zinc-300">Siswa Aktif</div>
				<div class="mt-0.5 text-lg font-bold text-slate-900 tabular-nums dark:text-zinc-100">
					{students.length}
				</div>
				<div class="truncate text-[11px] text-slate-600 dark:text-zinc-400">
					{pageData.semester
						? `${pageData.semester.nama}${pageData.semester.tahunAjaran ? ` · ${pageData.semester.tahunAjaran}` : ''}`
						: 'Semester belum diatur'}
				</div>
			</div>
			<div class="px-3.5 py-2.5">
				<div class="text-[11px] font-medium text-slate-600 dark:text-zinc-300">
					Nomor HP Wali Terdata
				</div>
				<div class="mt-0.5 text-lg font-bold text-slate-900 tabular-nums dark:text-zinc-100">
					{pageData.contactCount}
				</div>
				<div class="text-[11px] text-slate-600 dark:text-zinc-400">
					siap dibuatkan akun otomatis
				</div>
			</div>
			<div class="px-3.5 py-2.5">
				<div class="text-[11px] font-medium text-slate-600 dark:text-zinc-300">Akun Orang Tua</div>
				<div class="mt-0.5 text-lg font-bold text-slate-900 tabular-nums dark:text-zinc-100">
					{accounts.length}
				</div>
				<div class="text-[11px] text-slate-600 tabular-nums dark:text-zinc-400">
					{totalAktif} aktif{totalBelumPublikasi > 0
						? ` · ${totalBelumPublikasi} menunggu kirim`
						: ''}
				</div>
			</div>
			<div class="px-3.5 py-2.5">
				<div class="text-[11px] font-medium text-slate-600 dark:text-zinc-300">Tautan Siswa</div>
				<div class="mt-0.5 text-lg font-bold text-slate-900 tabular-nums dark:text-zinc-100">
					{totalLinks}
				</div>
				<div class="text-[11px] text-slate-600 dark:text-zinc-400">
					1 akun dapat memuat kakak-adik
				</div>
			</div>
		</div>
	</section>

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

	<div class="grid grid-cols-1 items-start gap-5 xl:grid-cols-12">
		<section
			class="rounded-2xl border border-slate-200/80 bg-white shadow-[0_2px_10px_-4px_rgba(15,23,42,0.06)] xl:col-span-8 dark:border-zinc-800 dark:bg-zinc-900"
		>
			<div
				class="flex flex-col gap-3 border-b border-slate-200 p-4 sm:flex-row sm:items-start sm:justify-between sm:p-5 dark:border-zinc-800"
			>
				<div class="min-w-0">
					<h2 class="text-base font-bold tracking-tight text-slate-900 dark:text-zinc-100">
						Direktori Akun Orang Tua / Wali
					</h2>
					<p class="mt-0.5 text-xs text-slate-600 dark:text-zinc-300">
						Orang tua dapat masuk memakai Nomor HP wali atau NIS siswa. Siswa yang belum memiliki
						nomor HP wali otomatis dibuatkan akun berbasis NIS (sandi awal 6 angka terakhir).
					</p>
				</div>
				<form method="POST" action="?/generate" use:enhance={track('generate')}>
					<button
						class="inline-flex min-h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 active:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800"
						type="submit"
						disabled={busy === 'generate'}
					>
						{#if busy === 'generate'}
							<span class="loading loading-spinner loading-xs" aria-hidden="true"></span>
							<span>Memproses...</span>
						{:else}
							<span aria-hidden="true"><Icon name="users" class="h-3.5 w-3.5" /></span>
							<span>Buat Otomatis (No HP &amp; NIS)</span>
						{/if}
					</button>
				</form>
			</div>

			<div class="border-b border-slate-100 px-4 py-3 sm:px-5 dark:border-zinc-800/80">
				<div class="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
					<div class="sm:col-span-2">
						<label for="cari-akun-portal" class="sr-only">Cari akun orang tua atau siswa</label>
						<div
							class="flex h-9 items-center gap-2 rounded-xl border border-slate-300 bg-white px-2.5 transition-colors focus-within:border-blue-600 dark:border-zinc-700 dark:bg-zinc-900 dark:focus-within:border-blue-400"
						>
							<span aria-hidden="true" class="shrink-0 text-slate-600 dark:text-zinc-400">
								<Icon name="search" class="h-3.5 w-3.5" />
							</span>
							<input
								id="cari-akun-portal"
								type="search"
								placeholder="Cari nama wali, nomor HP, atau nama/NIS siswa..."
								class="min-w-0 flex-1 bg-transparent text-xs text-slate-900 placeholder:text-slate-600 focus:outline-none dark:text-zinc-100 dark:placeholder:text-zinc-400"
								value={cariAkun}
								oninput={(e) => {
									cariAkun = (e.currentTarget as HTMLInputElement).value;
									halamanAkun = 1;
								}}
							/>
						</div>
					</div>
					<div class="relative">
						<label for="filter-status-portal" class="sr-only">Filter status akun</label>
						<select
							id="filter-status-portal"
							class="h-9 w-full cursor-pointer appearance-none rounded-xl border border-slate-300 bg-white pr-8 pl-3 text-xs font-medium text-slate-900 transition-colors focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:border-blue-400"
							value={filterStatus}
							onchange={(e) => {
								filterStatus = (e.currentTarget as HTMLSelectElement).value as typeof filterStatus;
								halamanAkun = 1;
							}}
						>
							<option value="semua">Semua status ({accounts.length})</option>
							<option value="aktif">Aktif ({totalAktif})</option>
							<option value="nonaktif">Nonaktif ({accounts.length - totalAktif})</option>
							<option value="belum_publikasi">Menunggu publikasi ({totalBelumPublikasi})</option>
						</select>
						<span
							aria-hidden="true"
							class="pointer-events-none absolute inset-y-0 right-2.5 flex items-center text-slate-600 dark:text-zinc-400"
						>
							<Icon name="down" class="h-3.5 w-3.5" />
						</span>
					</div>
				</div>
			</div>

			<div class="p-4 sm:p-5">
				{#if akunTersaring.length === 0}
					<div
						class="rounded-xl border border-dashed border-slate-300 px-4 py-10 text-center dark:border-zinc-700"
					>
						<p class="text-sm font-semibold text-slate-800 dark:text-zinc-200">
							{accounts.length === 0
								? 'Belum ada akun orang tua terdaftar'
								: 'Tidak ada akun yang cocok dengan pencarian'}
						</p>
						<p class="mx-auto mt-1 max-w-md text-xs text-slate-600 dark:text-zinc-300">
							{accounts.length === 0
								? 'Klik Buat Otomatis dari Data Wali di kanan atas untuk membuat akun dari nomor HP orang tua, atau isi formulir manual.'
								: 'Ubah kata kunci pencarian atau pilih filter Semua status.'}
						</p>
					</div>
				{:else}
					<div class="space-y-3 md:hidden">
						{#each akunHalaman as account (account.id)}
							<div
								class="rounded-xl border border-slate-200/85 bg-white p-3.5 dark:border-zinc-800 dark:bg-zinc-900"
							>
								<div class="flex items-start justify-between gap-2">
									<div class="min-w-0">
										<p class="truncate font-semibold text-slate-900 dark:text-zinc-100">
											{account.nama}
										</p>
										<p class="mt-0.5 font-mono text-xs text-slate-600 dark:text-zinc-300">
											{account.telepon}
										</p>
									</div>
									<span
										class="inline-flex shrink-0 items-center rounded-md border px-2 py-0.5 text-[11px] font-semibold {account.isActive
											? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-800/70 dark:bg-emerald-950/60 dark:text-emerald-300'
											: 'border-slate-200 bg-slate-100 text-slate-700 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-300'}"
									>
										{account.isActive ? 'Aktif' : 'Nonaktif'}
									</span>
								</div>

								<div class="mt-2.5 space-y-1">
									{#each account.children as child (child.muridId)}
										<div
											class="rounded-lg bg-slate-50 px-2.5 py-1.5 text-xs text-slate-800 dark:bg-zinc-800/60 dark:text-zinc-200"
										>
											<span class="font-medium">{child.nama}</span>
											<span class="text-slate-600 dark:text-zinc-300">
												· {child.kelas || 'Tanpa kelas'} · {child.hubungan}
											</span>
										</div>
									{:else}
										<span
											class="inline-flex items-center rounded-md border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-800 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-300"
										>
											Belum ada siswa terhubung
										</span>
									{/each}
								</div>

								<div
									class="mt-2.5 flex items-center justify-between text-[11px] text-slate-600 dark:text-zinc-400"
								>
									<span>Kirim: {formatDate(account.lastPublishedAt)}</span>
									{#if account.mustChangePassword}
										<span>Wajib ganti sandi</span>
									{/if}
								</div>

								<div
									class="mt-3 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-2.5 dark:border-zinc-800"
								>
									<button
										type="button"
										class="inline-flex min-h-10 flex-1 cursor-pointer items-center justify-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-100 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200"
										onclick={() => (konfirmasi = { jenis: 'reset', akun: account })}
									>
										<span aria-hidden="true"><Icon name="key" class="h-3.5 w-3.5" /></span>
										<span>Atur Ulang</span>
									</button>
									<form
										method="POST"
										action="?/toggle"
										class="flex-1"
										use:enhance={track(`toggle:${account.id}`)}
									>
										<input type="hidden" name="id" value={account.id} />
										<div class="relative flex items-center">
											<select
												name="status"
												aria-label={`Status akun ${account.nama}`}
												value={account.isActive ? 'aktif' : 'nonaktif'}
												disabled={busy === `toggle:${account.id}`}
												onchange={(e) => {
													const current = account.isActive ? 'aktif' : 'nonaktif';
													if (e.currentTarget.value !== current) {
														e.currentTarget.form?.requestSubmit();
													}
												}}
												class="min-h-10 w-full cursor-pointer appearance-none rounded-lg border pr-7 pl-2.5 text-xs font-semibold transition-colors focus:border-blue-600 focus:outline-none disabled:cursor-not-allowed disabled:opacity-50 dark:focus:border-blue-400 {account.isActive
													? 'border-emerald-600/50 bg-emerald-50 text-emerald-900 dark:border-emerald-700/70 dark:bg-emerald-950/50 dark:text-emerald-200'
													: 'border-slate-300 bg-white text-slate-800 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200'}"
											>
												<option value="aktif">Aktif</option>
												<option value="nonaktif">Nonaktif</option>
											</select>
											<span
												aria-hidden="true"
												class="pointer-events-none absolute right-2 flex items-center text-slate-500 dark:text-zinc-400"
											>
												<Icon name="down" class="h-3.5 w-3.5" />
											</span>
										</div>
									</form>
									<button
										type="button"
										class="inline-flex min-h-10 cursor-pointer items-center justify-center rounded-lg border border-rose-200 px-3 text-xs font-semibold text-rose-700 transition-colors hover:bg-rose-50 dark:border-rose-900/60 dark:text-rose-400 dark:hover:bg-rose-950/40"
										onclick={() => (konfirmasi = { jenis: 'hapus', akun: account })}
										aria-label="Hapus akun {account.nama}"
									>
										<span aria-hidden="true"><Icon name="del" class="h-3.5 w-3.5" /></span>
									</button>
								</div>
							</div>
						{/each}
					</div>

					<div
						class="hidden overflow-x-auto rounded-xl border border-slate-200/80 md:block dark:border-zinc-800"
					>
						<table class="w-full border-collapse text-left text-xs">
							<thead
								class="border-b border-slate-200 bg-slate-50/80 font-semibold text-slate-700 dark:border-zinc-800 dark:bg-zinc-800/80 dark:text-zinc-300"
							>
								<tr>
									<th class="px-3.5 py-2.5">Orang Tua / Wali</th>
									<th class="px-3.5 py-2.5">Siswa Terhubung</th>
									<th class="px-3.5 py-2.5">Status</th>
									<th class="px-3.5 py-2.5">Sinkronisasi</th>
									<th class="px-3.5 py-2.5 text-right">Aksi</th>
								</tr>
							</thead>
							<tbody class="divide-y divide-slate-200/70 dark:divide-zinc-800">
								{#each akunHalaman as account (account.id)}
									<tr class="transition-colors hover:bg-slate-50/70 dark:hover:bg-zinc-800/40">
										<td class="px-3.5 py-3 align-top">
											<div class="font-semibold text-slate-900 dark:text-zinc-100">
												{account.nama}
											</div>
											<div class="mt-0.5 font-mono text-[11px] text-slate-600 dark:text-zinc-400">
												{account.telepon}
											</div>
										</td>
										<td class="px-3.5 py-3 align-top">
											{#if account.children.length > 0}
												<ul class="space-y-1">
													{#each account.children as child (child.muridId)}
														<li class="text-slate-800 dark:text-zinc-200">
															<span class="font-medium">{child.nama}</span>
															<span class="text-slate-600 dark:text-zinc-400">
																({child.kelas || '-'} · {child.hubungan})
															</span>
														</li>
													{/each}
												</ul>
											{:else}
												<span
													class="inline-flex items-center rounded-md border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-800 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-300"
												>
													Belum terhubung
												</span>
											{/if}
										</td>
										<td class="px-3.5 py-3 align-top">
											<span
												class="inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-semibold {account.isActive
													? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-800/70 dark:bg-emerald-950/60 dark:text-emerald-300'
													: 'border-slate-200 bg-slate-100 text-slate-700 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-300'}"
											>
												{account.isActive ? 'Aktif' : 'Nonaktif'}
											</span>
											{#if account.mustChangePassword}
												<div class="mt-1 text-[11px] text-slate-600 dark:text-zinc-400">
													Wajib ganti sandi
												</div>
											{/if}
										</td>
										<td
											class="px-3.5 py-3 align-top text-slate-600 tabular-nums dark:text-zinc-400"
										>
											{formatDate(account.lastPublishedAt)}
										</td>
										<td class="px-3.5 py-3 align-top text-right">
											<div class="inline-flex flex-wrap items-center justify-end gap-1.5">
												<button
													type="button"
													class="inline-flex h-8 cursor-pointer items-center rounded-lg border border-slate-200 bg-white px-2.5 text-[11px] font-semibold text-slate-700 transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800"
													onclick={() => (konfirmasi = { jenis: 'reset', akun: account })}
												>
													Atur Ulang Sandi
												</button>
												<form
													method="POST"
													action="?/toggle"
													use:enhance={track(`toggle:${account.id}`)}
												>
													<input type="hidden" name="id" value={account.id} />
													<div class="relative inline-flex items-center">
														<select
															name="status"
															aria-label={`Status akun ${account.nama}`}
															value={account.isActive ? 'aktif' : 'nonaktif'}
															disabled={busy === `toggle:${account.id}`}
															onchange={(e) => {
																const current = account.isActive ? 'aktif' : 'nonaktif';
																if (e.currentTarget.value !== current) {
																	e.currentTarget.form?.requestSubmit();
																}
															}}
															class="h-8 cursor-pointer appearance-none rounded-lg border pr-7 pl-2.5 text-[11px] font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:cursor-not-allowed disabled:opacity-50 {account.isActive
																? 'border-emerald-600/50 bg-emerald-50 text-emerald-900 dark:border-emerald-700/70 dark:bg-emerald-950/50 dark:text-emerald-200'
																: 'border-slate-300 bg-white text-slate-800 hover:bg-slate-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800'}"
														>
															<option value="aktif">Aktif</option>
															<option value="nonaktif">Nonaktif</option>
														</select>
														<span
															aria-hidden="true"
															class="pointer-events-none absolute right-2 flex items-center text-slate-500 dark:text-zinc-400"
														>
															<Icon name="down" class="h-3 w-3" />
														</span>
													</div>
												</form>
												<button
													type="button"
													class="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border border-rose-200 bg-white text-rose-700 transition-colors hover:bg-rose-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-600 dark:border-rose-900/60 dark:bg-zinc-900 dark:text-rose-400 dark:hover:bg-rose-950/40"
													onclick={() => (konfirmasi = { jenis: 'hapus', akun: account })}
													title="Hapus akun {account.nama}"
													aria-label="Hapus akun {account.nama}"
												>
													<span aria-hidden="true"><Icon name="del" class="h-3.5 w-3.5" /></span>
												</button>
											</div>
										</td>
									</tr>
								{/each}
							</tbody>
						</table>
					</div>

					{#if totalHalamanAkun > 1}
						<div class="mt-4 flex flex-wrap items-center justify-between gap-2 text-xs">
							<span class="text-slate-600 tabular-nums dark:text-zinc-400">
								Menampilkan {(halamanEfektif - 1) * PER_HALAMAN + 1} sampai
								{Math.min(halamanEfektif * PER_HALAMAN, akunTersaring.length)} dari
								{akunTersaring.length} akun
							</span>
							<div class="flex items-center gap-1">
								<button
									type="button"
									class="inline-flex h-8 cursor-pointer items-center rounded-lg border border-slate-200 px-2.5 font-semibold text-slate-700 transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40 dark:border-zinc-700 dark:text-zinc-200 dark:hover:bg-zinc-800"
									disabled={halamanEfektif <= 1}
									onclick={() => (halamanAkun = Math.max(1, halamanEfektif - 1))}
								>
									Sebelumnya
								</button>
								{#each nomorHalaman as item, idx (`${item}-${idx}`)}
									{#if item === '…'}
										<span class="px-1.5 text-slate-600 dark:text-zinc-400">…</span>
									{:else}
										<button
											type="button"
											class="inline-flex h-8 min-w-8 cursor-pointer items-center justify-center rounded-lg border px-2 font-semibold tabular-nums transition-colors {item ===
											halamanEfektif
												? 'border-blue-600 bg-blue-600 text-white'
												: 'border-slate-200 text-slate-700 hover:bg-slate-50 dark:border-zinc-700 dark:text-zinc-200 dark:hover:bg-zinc-800'}"
											onclick={() => (halamanAkun = Number(item))}
										>
											{item}
										</button>
									{/if}
								{/each}
								<button
									type="button"
									class="inline-flex h-8 cursor-pointer items-center rounded-lg border border-slate-200 px-2.5 font-semibold text-slate-700 transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40 dark:border-zinc-700 dark:text-zinc-200 dark:hover:bg-zinc-800"
									disabled={halamanEfektif >= totalHalamanAkun}
									onclick={() => (halamanAkun = Math.min(totalHalamanAkun, halamanEfektif + 1))}
								>
									Berikutnya
								</button>
							</div>
						</div>
					{/if}
				{/if}
			</div>
		</section>

		<aside
			class="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-[0_2px_10px_-4px_rgba(15,23,42,0.06)] sm:p-5 xl:col-span-4 dark:border-zinc-800 dark:bg-zinc-900"
		>
			<h2 class="text-base font-bold tracking-tight text-slate-900 dark:text-zinc-100">
				Tambah Akun Manual
			</h2>
			<p class="mt-0.5 text-xs text-slate-600 dark:text-zinc-300">
				Gunakan formulir ini bila nomor HP orang tua belum tercatat pada master data siswa.
			</p>

			<form method="POST" action="?/create" class="mt-4 space-y-3.5" use:enhance={track('create')}>
				<div>
					<label
						for="portal-telepon"
						class="mb-1 block text-xs font-semibold text-slate-700 dark:text-zinc-200"
					>
						Nomor HP Wali atau NIS Siswa
					</label>
					<input
						id="portal-telepon"
						class="h-9 w-full rounded-xl border border-slate-300 bg-white px-3 font-mono text-xs text-slate-900 placeholder:font-sans placeholder:text-slate-600 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:placeholder:text-zinc-400"
						name="telepon"
						type="text"
						inputmode="numeric"
						placeholder="Contoh: 081234567890 atau NIS 242521221"
						required
					/>
					<p class="mt-1 text-[11px] text-slate-600 dark:text-zinc-400">
						Kata sandi awal otomatis memakai 6 angka terakhir dari Nomor HP atau NIS di atas.
					</p>
				</div>

				<div>
					<label
						for="portal-nama"
						class="mb-1 block text-xs font-semibold text-slate-700 dark:text-zinc-200"
					>
						Nama Lengkap Orang Tua / Wali
					</label>
					<input
						id="portal-nama"
						class="h-9 w-full rounded-xl border border-slate-300 bg-white px-3 text-xs text-slate-900 placeholder:text-slate-600 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:placeholder:text-zinc-400"
						name="nama"
						type="text"
						placeholder="Masukkan nama orang tua atau wali"
						required
					/>
				</div>

				<div class="space-y-2">
					<div class="flex items-center justify-between">
						<label
							for="portal-cari-anak"
							class="text-xs font-semibold text-slate-700 dark:text-zinc-200"
						>
							Hubungkan Siswa
						</label>
						<span class="text-[11px] font-medium text-slate-600 tabular-nums dark:text-zinc-400">
							{selectedIds.length} dipilih
						</span>
					</div>

					{#if selectedStudents.length > 0}
						<div
							class="flex flex-wrap gap-1.5 rounded-xl border border-blue-200/80 bg-blue-50/70 p-2 dark:border-blue-900/60 dark:bg-blue-950/30"
						>
							{#each selectedStudents as item (item.id)}
								<span
									class="inline-flex items-center gap-1 rounded-lg bg-white px-2 py-1 text-[11px] font-medium text-slate-800 shadow-2xs dark:bg-zinc-800 dark:text-zinc-100"
								>
									<span class="max-w-36 truncate">{item.nama}</span>
									<button
										type="button"
										class="inline-flex h-5 w-5 cursor-pointer items-center justify-center rounded text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-zinc-300 dark:hover:bg-zinc-700 dark:hover:text-zinc-100"
										onclick={() => toggleStudent(item.id, false)}
										aria-label="Lepas pilihan {item.nama}"
									>
										<span aria-hidden="true"><Icon name="close-sm" class="h-3 w-3" /></span>
									</button>
								</span>
							{/each}
						</div>
					{/if}

					<div class="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-1">
						{#if classOptions.length > 0}
							<div class="relative">
								<label for="portal-filter-kelas" class="sr-only">Filter kelas siswa</label>
								<select
									id="portal-filter-kelas"
									class="h-9 w-full cursor-pointer appearance-none rounded-xl border border-slate-300 bg-white pr-8 pl-3 text-xs font-medium text-slate-900 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
									bind:value={filterKelasMurid}
								>
									<option value="semua">Semua kelas</option>
									{#each classOptions as kls (kls.id)}
										<option value={kls.nama}>
											{kls.nama}{kls.jurusanKode ? ` (${kls.jurusanKode})` : ''}
										</option>
									{/each}
								</select>
								<span
									aria-hidden="true"
									class="pointer-events-none absolute inset-y-0 right-2.5 flex items-center text-slate-600 dark:text-zinc-400"
								>
									<Icon name="down" class="h-3.5 w-3.5" />
								</span>
							</div>
						{/if}
						<input
							id="portal-cari-anak"
							class="h-9 w-full rounded-xl border border-slate-300 bg-white px-3 text-xs text-slate-900 placeholder:text-slate-600 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:placeholder:text-zinc-400"
							type="search"
							placeholder="Cari nama atau NIS siswa..."
							bind:value={queryMurid}
						/>
					</div>

					<div
						class="max-h-60 space-y-0.5 overflow-y-auto rounded-xl border border-slate-200/80 bg-slate-50/75 p-2 dark:border-zinc-800 dark:bg-zinc-800/40"
					>
						{#each filteredStudents as student (student.id)}
							<label
								class="flex cursor-pointer items-start gap-2.5 rounded-lg p-2 text-xs transition-colors hover:bg-white dark:hover:bg-zinc-800"
							>
								<input
									class="checkbox checkbox-sm mt-0.5 cursor-pointer"
									type="checkbox"
									checked={selectedIds.includes(student.id)}
									onchange={(event) => toggleStudent(student.id, event.currentTarget.checked)}
								/>
								<span class="min-w-0">
									<span class="block truncate font-medium text-slate-900 dark:text-zinc-100">
										{student.nama}
									</span>
									<span class="text-[11px] text-slate-600 dark:text-zinc-300">
										<span class="font-mono">{student.nis}</span> · {student.kelas || 'Tanpa kelas'}
									</span>
								</span>
							</label>
						{:else}
							<p class="p-3 text-center text-xs text-slate-600 dark:text-zinc-300">
								Tidak ada siswa yang sesuai pencarian.
							</p>
						{/each}
					</div>

					{#each selectedIds as id (id)}
						<input type="hidden" name="muridIds" value={id} />
					{/each}
				</div>

				<button
					class="inline-flex min-h-10 w-full cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-blue-600 px-4 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 active:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-50"
					type="submit"
					disabled={!selectedIds.length || busy === 'create'}
					aria-disabled={!selectedIds.length || busy === 'create'}
					title={!selectedIds.length ? 'Pilih minimal satu siswa terlebih dahulu' : undefined}
				>
					{#if busy === 'create'}
						<span class="loading loading-spinner loading-xs" aria-hidden="true"></span>
						<span>Menyimpan Akun...</span>
					{:else}
						<span aria-hidden="true"><Icon name="plus" class="h-4 w-4" /></span>
						<span>Simpan Akun Orang Tua</span>
					{/if}
				</button>
			</form>

			<div
				class="mt-5 rounded-xl border border-slate-200/75 bg-slate-50/70 p-3.5 text-xs text-slate-600 dark:border-zinc-800 dark:bg-zinc-800/40 dark:text-zinc-300"
			>
				<p class="font-semibold text-slate-800 dark:text-zinc-100">Cara kerja publikasi</p>
				<p class="mt-1 leading-relaxed">
					Setiap publikasi memperbarui data nilai sumatif, rekap ketidakhadiran, jadwal pelajaran,
					dan catatan wali kelas pada semester aktif. Akun orang tua yang sudah ada tetap aman.
				</p>
			</div>
		</aside>
	</div>
</div>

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
							akan dikembalikan ke 6 digit terakhir nomor HP, dan orang tua wajib mengganti sandi saat
							masuk kembali.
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
