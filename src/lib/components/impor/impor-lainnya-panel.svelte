<script lang="ts">
	import { page } from '$app/state';
	import { modeNaTersimpan } from '$lib/tampilan-na';
	import { deserialize } from '$app/forms';
	import { invalidate } from '$app/navigation';
	import ImportModalBody from '$lib/components/asesmen-sumatif/ImportModalBody.svelte';
	import Icon from '$lib/components/icon.svelte';
	import MuridBulkPhotoUploadModal from '$lib/components/murid-bulk-photo-upload-modal.svelte';
	import { toast } from '$lib/components/toast.svelte';
	import { profilPelajarPancasilaDimensionLabelByKey } from '$lib/statics';

	export type JenisImporLainnya =
		| 'guru'
		| 'foto_murid'
		| 'mapel'
		| 'tp_rl'
		| 'kokurikuler'
		| 'ekstrakurikuler'
		| 'nilai_asesmen'
		| 'nilai_kokurikuler'
		| 'nilai_ekstrakurikuler'
		| 'ketidakhadiran'
		| 'catatan_wali'
		| 'keputusan'
		| 'nilai_p5'
		| 'nilai_pkl'
		| 'rpm';

	type KelasItem = { id: number; nama: string; fase?: string | null };
	type MapelItem = { id: number; kelasId: number; nama: string };
	type KokurikulerItem = { id: number; kelasId: number; kode: string; tujuan: string };
	type EkstraItem = { id: number; kelasId: number; semuaKelas: boolean; nama: string };
	type P5ProjekItem = {
		id: number;
		kelasId: number;
		tema: string;
		judul: string;
		kelasNama: string;
	};
	type PklKelompokItem = { id: number; kelasId: number; nama: string; kelasNama: string };

	interface Props {
		jenis: JenisImporLainnya;
		isAdmin?: boolean;
		isPembinaEskul?: boolean;
		activeSemesterTipe?: 'ganjil' | 'genap' | null;
		kelasPilihan?: KelasItem[];
		kelasWaliPilihan?: KelasItem[];
		kelasAbsenPilihan?: KelasItem[];
		kelasKokurikulerPilihan?: KelasItem[];
		daftarMapel?: MapelItem[];
		daftarKokurikuler?: KokurikulerItem[];
		daftarEkstrakurikuler?: EkstraItem[];
		daftarP5Projek?: P5ProjekItem[];
		daftarPklKelompok?: PklKelompokItem[];
	}

	let {
		jenis,
		isAdmin = false,
		isPembinaEskul = false,
		activeSemesterTipe = null,
		kelasPilihan = [],
		kelasWaliPilihan = [],
		kelasAbsenPilihan = [],
		kelasKokurikulerPilihan = [],
		daftarMapel = [],
		daftarKokurikuler = [],
		daftarEkstrakurikuler = [],
		daftarP5Projek = [],
		daftarPklKelompok = []
	}: Props = $props();

	let fileInput = $state<HTMLInputElement | null>(null);
	let selectedFile = $state<File | null>(null);
	let selectedKelasId = $state('');
	let selectedItemId = $state('');
	let sandiMode = $state<'username' | 'tetap'>('username');
	let sandiTetap = $state('');
	let wajibGanti = $state(true);
	let perbaruiNama = $state(false);
	let loading = $state<'idle' | 'template' | 'upload'>('idle');
	let errorMessage = $state('');
	let successMessage = $state('');
	let isBulkPhotoOpen = $state(false);

	const isBusy = $derived(loading !== 'idle');
	const dimensiKeys = Object.keys(profilPelajarPancasilaDimensionLabelByKey);

	// Reset local form state whenever user switches active import type.
	$effect(() => {
		void jenis;
		selectedFile = null;
		selectedKelasId = '';
		selectedItemId = '';
		errorMessage = '';
		successMessage = '';
		if (fileInput) fileInput.value = '';
	});

	const mapelTampil = $derived.by(() => {
		const kId = Number(selectedKelasId);
		if (!kId) return [];
		return daftarMapel.filter((m) => m.kelasId === kId);
	});

	const kokurikulerTampil = $derived.by(() => {
		const kId = Number(selectedKelasId);
		if (!kId) return [];
		return daftarKokurikuler.filter((k) => k.kelasId === kId);
	});

	const ekstraTampil = $derived.by(() => {
		if (isPembinaEskul) return daftarEkstrakurikuler;
		const kId = Number(selectedKelasId);
		if (!kId) return [];
		return daftarEkstrakurikuler.filter((e) => e.semuaKelas || e.kelasId === kId);
	});

	const acceptAttr = $derived(
		jenis === 'guru'
			? '.xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv'
			: '.xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
	);

	function handleFileChange(event: Event) {
		const input = event.currentTarget as HTMLInputElement;
		const f = input.files?.[0] ?? null;
		errorMessage = '';
		successMessage = '';
		if (!f) {
			selectedFile = null;
			return;
		}
		const lower = f.name.toLowerCase();
		const validExt =
			jenis === 'guru'
				? lower.endsWith('.xlsx') || lower.endsWith('.csv')
				: lower.endsWith('.xlsx');
		if (!validExt) {
			selectedFile = null;
			input.value = '';
			errorMessage =
				jenis === 'guru'
					? 'Format berkas harus .xlsx atau .csv.'
					: 'Format berkas harus Excel (.xlsx).';
			return;
		}
		if (f.size > 5 * 1024 * 1024) {
			selectedFile = null;
			input.value = '';
			errorMessage = 'Ukuran berkas terlalu besar.';
			return;
		}
		selectedFile = f;
	}

	async function unduhBlobPost(url: string, fd: FormData, fallbackName: string) {
		loading = 'template';
		errorMessage = '';
		try {
			const res = await fetch(url, { method: 'POST', body: fd });
			if (!res.ok) {
				const errJson = (await res.json().catch(() => null)) as { message?: string } | null;
				errorMessage = errJson?.message || 'Gagal membuat template Excel.';
				return;
			}
			const blob = await res.blob();
			const dlUrl = URL.createObjectURL(blob);
			const a = document.createElement('a');
			a.href = dlUrl;
			const disp = res.headers.get('content-disposition') ?? '';
			const match = disp.match(/filename="?([^";\n]+)"?/i);
			a.download = match?.[1] ? decodeURIComponent(match[1]) : fallbackName;
			document.body.appendChild(a);
			a.click();
			URL.revokeObjectURL(dlUrl);
			document.body.removeChild(a);
		} catch {
			errorMessage = 'Koneksi terputus saat mengunduh template.';
		} finally {
			loading = 'idle';
		}
	}

	async function unduhBlobGet(url: string, fallbackName: string) {
		loading = 'template';
		errorMessage = '';
		try {
			const res = await fetch(url, { method: 'GET' });
			if (!res.ok) {
				const errJson = (await res.json().catch(() => null)) as { message?: string } | null;
				errorMessage = errJson?.message || 'Gagal membuat template Excel.';
				return;
			}
			const blob = await res.blob();
			const dlUrl = URL.createObjectURL(blob);
			const a = document.createElement('a');
			a.href = dlUrl;
			const disp = res.headers.get('content-disposition') ?? '';
			const match = disp.match(/filename="?([^";\n]+)"?/i);
			a.download = match?.[1] ? decodeURIComponent(match[1]) : fallbackName;
			document.body.appendChild(a);
			a.click();
			URL.revokeObjectURL(dlUrl);
			document.body.removeChild(a);
		} catch {
			errorMessage = 'Koneksi terputus saat mengunduh template.';
		} finally {
			loading = 'idle';
		}
	}

	async function unduhTemplate() {
		if (isBusy) return;
		if (jenis === 'nilai_asesmen') {
			if (!selectedKelasId || !selectedItemId) {
				errorMessage = 'Pilih kelas dan mata pelajaran dulu.';
				return;
			}
			await unduhBlobGet(
				`/api/asesmen-sumatif/template?mode_na=${modeNaTersimpan(page.data.user?.id)}&kelas_id=${selectedKelasId}&mapel_id=${selectedItemId}`,
				'Template Penilaian Mapel.xlsx'
			);
			return;
		}
		if (jenis === 'catatan_wali') {
			if (!selectedKelasId) {
				errorMessage = 'Pilih kelas dulu sebelum mengunduh template.';
				return;
			}
			await unduhBlobGet(
				`/api/catatan-wali-kelas/template?kelas_id=${selectedKelasId}`,
				'Template Catatan Wali Kelas.xlsx'
			);
			return;
		}
		if (jenis === 'keputusan') {
			if (!selectedKelasId) {
				errorMessage = 'Pilih kelas dulu sebelum mengunduh template.';
				return;
			}
			await unduhBlobGet(
				`/api/keputusan/template?kelas_id=${selectedKelasId}`,
				'Template Keputusan.xlsx'
			);
			return;
		}
		if (jenis === 'nilai_p5') {
			if (!selectedItemId) {
				errorMessage = 'Pilih projek P5 dulu sebelum mengunduh template.';
				return;
			}
			await unduhBlobGet(`/api/p5/template?projek_id=${selectedItemId}`, 'Template Nilai P5.xlsx');
			return;
		}
		if (jenis === 'nilai_pkl') {
			if (!selectedItemId) {
				errorMessage = 'Pilih kelompok PKL dulu sebelum mengunduh template.';
				return;
			}
			await unduhBlobGet(
				`/api/prakerin/template?kelompok_id=${selectedItemId}`,
				'Template Nilai PKL.xlsx'
			);
			return;
		}
		if (jenis === 'ketidakhadiran') {
			if (!selectedKelasId) {
				errorMessage = 'Pilih kelas dulu sebelum mengunduh template.';
				return;
			}
			const fd = new FormData();
			fd.append('kelasId', selectedKelasId);
			await unduhBlobPost(
				`/api/absen/rapor/template?kelas_id=${selectedKelasId}`,
				fd,
				'Template Ketidakhadiran Rapor.xlsx'
			);
			return;
		}
		if (jenis === 'nilai_kokurikuler') {
			if (!selectedKelasId || !selectedItemId) {
				errorMessage = 'Pilih kelas dan kegiatan kokurikuler dulu.';
				return;
			}
			const fd = new FormData();
			fd.append('kelasId', selectedKelasId);
			fd.append('kokurikulerId', selectedItemId);
			await unduhBlobPost(
				'/api/asesmen-kokurikuler/download-template',
				fd,
				'Template Nilai Kokurikuler.xlsx'
			);
			return;
		}
		if (jenis === 'nilai_ekstrakurikuler') {
			if ((!isPembinaEskul && !selectedKelasId) || !selectedItemId) {
				errorMessage = isPembinaEskul
					? 'Pilih ekstrakurikuler dulu.'
					: 'Pilih kelas dan ekstrakurikuler dulu.';
				return;
			}
			const fd = new FormData();
			if (!isPembinaEskul && selectedKelasId) fd.append('kelasId', selectedKelasId);
			fd.append('ekstrakurikulerId', selectedItemId);
			await unduhBlobPost(
				'/api/nilai-ekstrakurikuler/download-template',
				fd,
				'Template Nilai Ekstrakurikuler.xlsx'
			);
		}
	}

	async function submitForm(event: Event) {
		event.preventDefault();
		if (!selectedFile || isBusy) return;
		loading = 'upload';
		errorMessage = '';
		successMessage = '';

		try {
			if (jenis === 'guru') {
				const fd = new FormData();
				fd.append('file', selectedFile);
				fd.append('sandi', sandiMode);
				if (sandiMode === 'tetap') fd.append('sandi_tetap', sandiTetap);
				fd.append('wajib_ganti', wajibGanti ? 'ya' : 'tidak');
				if (perbaruiNama) fd.append('perbarui_nama', 'ya');
				await kirimSvelteAction('/master-data/pengguna/guru?/imporGuru', fd);
				return;
			}

			if (jenis === 'mapel') {
				if (!selectedKelasId) {
					errorMessage = 'Pilih kelas tujuan terlebih dahulu.';
					return;
				}
				const fd = new FormData();
				fd.append('kelasId', selectedKelasId);
				fd.append('file', selectedFile);
				await kirimSvelteAction('/intrakurikuler?/import_mapel', fd);
				return;
			}

			if (jenis === 'tp_rl') {
				if (!selectedKelasId || !selectedItemId) {
					errorMessage = 'Pilih kelas dan mata pelajaran terlebih dahulu.';
					return;
				}
				const fd = new FormData();
				fd.append('file', selectedFile);
				await kirimSvelteAction(`/intrakurikuler/${selectedItemId}/tp-rl?/import`, fd);
				return;
			}

			if (jenis === 'catatan_wali') {
				if (!selectedKelasId) {
					errorMessage = 'Pilih kelas terlebih dahulu.';
					return;
				}
				const fd = new FormData();
				fd.append('kelas_id', selectedKelasId);
				fd.append('file', selectedFile);
				await kirimJsonApi(`/api/catatan-wali-kelas/import?kelas_id=${selectedKelasId}`, fd);
				return;
			}

			if (jenis === 'keputusan') {
				if (!selectedKelasId) {
					errorMessage = 'Pilih kelas terlebih dahulu.';
					return;
				}
				const fd = new FormData();
				fd.append('kelas_id', selectedKelasId);
				fd.append('file', selectedFile);
				await kirimJsonApi(`/api/keputusan/import?kelas_id=${selectedKelasId}`, fd);
				return;
			}

			if (jenis === 'nilai_p5') {
				if (!selectedItemId) {
					errorMessage = 'Pilih projek P5 terlebih dahulu.';
					return;
				}
				const fd = new FormData();
				fd.append('projek_id', selectedItemId);
				fd.append('file', selectedFile);
				await kirimJsonApi(`/api/p5/import?projek_id=${selectedItemId}`, fd);
				return;
			}

			if (jenis === 'nilai_pkl') {
				if (!selectedItemId) {
					errorMessage = 'Pilih kelompok PKL terlebih dahulu.';
					return;
				}
				const fd = new FormData();
				fd.append('kelompok_id', selectedItemId);
				fd.append('file', selectedFile);
				await kirimJsonApi(`/api/prakerin/import?kelompok_id=${selectedItemId}`, fd);
				return;
			}

			if (jenis === 'kokurikuler') {
				if (!selectedKelasId) {
					errorMessage = 'Pilih kelas tujuan terlebih dahulu.';
					return;
				}
				const fd = new FormData();
				fd.append('kelasId', selectedKelasId);
				fd.append('file', selectedFile);
				await kirimSvelteAction('/kokurikuler?/import_kokurikuler', fd);
				return;
			}

			if (jenis === 'ekstrakurikuler') {
				if (!selectedKelasId) {
					errorMessage = 'Pilih cakupan kelas terlebih dahulu.';
					return;
				}
				const fd = new FormData();
				fd.append('kelasId', selectedKelasId);
				fd.append('file', selectedFile);
				await kirimSvelteAction('/ekstrakurikuler?/import_ekstra', fd);
				return;
			}

			if (jenis === 'ketidakhadiran') {
				if (!selectedKelasId) {
					errorMessage = 'Pilih kelas terlebih dahulu.';
					return;
				}
				const fd = new FormData();
				fd.append('kelasId', selectedKelasId);
				fd.append('file', selectedFile);
				await kirimJsonApi(`/api/absen/rapor/import?kelas_id=${selectedKelasId}`, fd);
				return;
			}

			if (jenis === 'nilai_kokurikuler') {
				if (!selectedKelasId || !selectedItemId) {
					errorMessage = 'Pilih kelas dan kegiatan kokurikuler terlebih dahulu.';
					return;
				}
				const fd = new FormData();
				fd.append('kelasId', selectedKelasId);
				fd.append('kokurikulerId', selectedItemId);
				fd.append('file', selectedFile);
				await kirimJsonApi('/api/asesmen-kokurikuler/import', fd);
				return;
			}

			if (jenis === 'nilai_ekstrakurikuler') {
				if ((!isPembinaEskul && !selectedKelasId) || !selectedItemId) {
					errorMessage = isPembinaEskul
						? 'Pilih ekstrakurikuler terlebih dahulu.'
						: 'Pilih kelas dan ekstrakurikuler terlebih dahulu.';
					return;
				}
				const fd = new FormData();
				if (!isPembinaEskul && selectedKelasId) fd.append('kelasId', selectedKelasId);
				fd.append('ekstrakurikulerId', selectedItemId);
				fd.append('file', selectedFile);
				await kirimJsonApi('/api/nilai-ekstrakurikuler/import', fd);
			}
		} catch {
			errorMessage = 'Koneksi ke server terputus saat mengimpor data. Coba lagi.';
		} finally {
			loading = 'idle';
		}
	}

	async function kirimSvelteAction(actionUrl: string, fd: FormData) {
		const res = await fetch(actionUrl, {
			method: 'POST',
			headers: { Accept: 'application/json' },
			body: fd
		});
		const parsed = deserialize(await res.text());
		if (parsed.type === 'failure') {
			errorMessage = String((parsed.data as { fail?: string })?.fail ?? 'Impor gagal diproses.');
			return;
		}
		if (parsed.type !== 'success') {
			errorMessage = 'Terjadi galat saat memproses berkas.';
			return;
		}
		const msg = String((parsed.data as { message?: string })?.message ?? 'Impor berhasil.');
		successMessage = msg;
		selectedFile = null;
		if (fileInput) fileInput.value = '';
		await invalidate('app:impor');
		toast({ message: msg, type: 'success', persist: true });
	}

	async function kirimJsonApi(url: string, fd: FormData) {
		const res = await fetch(url, { method: 'POST', body: fd });
		const body = (await res.json().catch(() => null)) as {
			success?: boolean;
			ok?: boolean;
			imported?: number;
			skipped?: number;
			errors?: string[];
			details?: { imported?: number; skipped?: number; errors?: string[] };
			message?: string;
			error?: string;
		} | null;
		const detailErrors = body?.details?.errors ?? body?.errors ?? [];
		const importedCount = body?.details?.imported ?? body?.imported;
		const ok =
			res.ok &&
			body?.success !== false &&
			!body?.error &&
			!(importedCount === 0 && detailErrors.length > 0);
		if (!ok) {
			errorMessage = detailErrors[0] || body?.message || body?.error || 'Impor gagal diproses.';
			return;
		}
		const baseMsg =
			body?.message ||
			(typeof body?.imported === 'number'
				? `Berhasil mengimpor ${body.imported} baris${body.skipped ? ` (${body.skipped} dilewati)` : ''}.`
				: 'Impor berhasil disimpan.');
		const msg = detailErrors.length > 0 ? `${baseMsg} Catatan: ${detailErrors[0]}` : baseMsg;
		successMessage = msg;
		selectedFile = null;
		if (fileInput) fileInput.value = '';
		await invalidate('app:impor');
		toast({ message: msg, type: 'success', persist: true });
	}

	const canSubmit = $derived.by(() => {
		if (!selectedFile || isBusy) return false;
		if (jenis === 'guru') return sandiMode === 'username' || sandiTetap.trim().length >= 8;
		if (
			jenis === 'mapel' ||
			jenis === 'kokurikuler' ||
			jenis === 'ekstrakurikuler' ||
			jenis === 'ketidakhadiran' ||
			jenis === 'catatan_wali'
		) {
			return Boolean(selectedKelasId);
		}
		if (jenis === 'keputusan') {
			return activeSemesterTipe === 'genap' && Boolean(selectedKelasId);
		}
		if (jenis === 'tp_rl' || jenis === 'nilai_asesmen' || jenis === 'nilai_kokurikuler') {
			return Boolean(selectedKelasId && selectedItemId);
		}
		if (jenis === 'nilai_ekstrakurikuler') {
			return Boolean((isPembinaEskul || selectedKelasId) && selectedItemId);
		}
		if (jenis === 'nilai_p5' || jenis === 'nilai_pkl') {
			return Boolean(selectedItemId);
		}
		return false;
	});
</script>

{#if jenis === 'foto_murid'}
	<div class="space-y-4 text-xs">
		<div
			class="rounded-xl border border-slate-200/80 bg-slate-50/75 p-4 text-slate-700 dark:border-zinc-800 dark:bg-zinc-800/40 dark:text-zinc-300"
		>
			<p class="font-semibold text-slate-900 dark:text-zinc-100">
				Cara penamaan berkas foto massal
			</p>
			<ul class="mt-2 list-disc space-y-1 pl-5 leading-relaxed">
				<li>
					Gunakan format <strong>JPG</strong> atau <strong>PNG</strong> (atau berkas
					<strong>.zip</strong> berisi kumpulan foto).
				</li>
				<li>
					Namai tiap foto sesuai <strong>NIS</strong> atau <strong>NISN</strong> murid agar sistem mencocokkannya
					otomatis.
				</li>
			</ul>
		</div>
		<div class="flex flex-wrap items-center gap-2">
			<button
				type="button"
				onclick={() => (isBulkPhotoOpen = true)}
				class="inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-xl bg-blue-600 px-4 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-blue-700 focus-visible:ring-2 focus-visible:ring-blue-500/40 focus-visible:outline-none sm:h-9 sm:min-h-0"
			>
				<span aria-hidden="true"><Icon name="image" class="h-3.5 w-3.5" /></span>
				Buka Pengunggah Foto Massal
			</button>
			<a
				href="/master-data/murid/photos"
				class="inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-xl border border-[#7e8b9b] bg-white px-3.5 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-50 sm:h-9 sm:min-h-0 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800"
			>
				Lihat Galeri Foto Murid
			</a>
		</div>
	</div>

	<MuridBulkPhotoUploadModal
		bind:isOpen={isBulkPhotoOpen}
		onSuccess={() => {
			isBulkPhotoOpen = false;
			void invalidate('app:impor');
		}}
	/>
{:else if jenis === 'rpm'}
	<div class="space-y-4 text-xs">
		<div
			class="rounded-xl border border-slate-200/80 bg-slate-50/75 p-4 text-slate-700 dark:border-zinc-800 dark:bg-zinc-800/40 dark:text-zinc-300"
		>
			<p class="font-semibold text-slate-900 dark:text-zinc-100">
				Impor JSON Rencana Pembelajaran (RPM)
			</p>
			<p class="mt-1 leading-relaxed">
				Berkas JSON RPM dimuat langsung ke pratinjau editor dan pencetak PDF pada halaman RPM tanpa
				menimpa tabel database. Gunakan tombol <strong>Import JSON</strong> di halaman RPM untuk memuat
				dokumen maupun lampirannya.
			</p>
		</div>
		<a
			href="/rpm"
			class="inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-xl bg-blue-600 px-4 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-blue-700 sm:h-9 sm:min-h-0"
		>
			<span aria-hidden="true"><Icon name="right" class="h-3.5 w-3.5" /></span>
			Buka Halaman RPM
		</a>
	</div>
{:else}
	<div class="space-y-4">
		<!-- Panduan format & tombol template bila ada -->
		{#if jenis === 'ketidakhadiran' || jenis === 'catatan_wali' || jenis === 'keputusan' || jenis === 'nilai_asesmen' || jenis === 'nilai_kokurikuler' || jenis === 'nilai_ekstrakurikuler' || jenis === 'nilai_p5' || jenis === 'nilai_pkl'}
			{@const templateDisabled =
				isBusy ||
				(jenis === 'keputusan' && activeSemesterTipe !== 'genap') ||
				((jenis === 'ketidakhadiran' ||
					jenis === 'catatan_wali' ||
					jenis === 'keputusan' ||
					jenis === 'nilai_asesmen' ||
					jenis === 'nilai_kokurikuler' ||
					(jenis === 'nilai_ekstrakurikuler' && !isPembinaEskul)) &&
					!selectedKelasId) ||
				((jenis === 'nilai_asesmen' ||
					jenis === 'nilai_kokurikuler' ||
					jenis === 'nilai_ekstrakurikuler' ||
					jenis === 'nilai_p5' ||
					jenis === 'nilai_pkl') &&
					!selectedItemId)}
			<div
				class="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-blue-200/80 bg-blue-50/75 px-3.5 py-3 text-xs dark:border-blue-900/60 dark:bg-blue-950/35"
			>
				<div class="space-y-0.5 text-slate-700 dark:text-zinc-200">
					<p class="font-semibold text-slate-900 dark:text-zinc-100">
						Unduh template sesuai target pilihan
					</p>
					<p class="text-[11px] leading-relaxed text-slate-600 dark:text-zinc-400">
						{#if jenis === 'ketidakhadiran'}
							Pilih kelas lalu unduh template berisi daftar murid serta kolom Sakit, Izin, dan Alfa.
						{:else if jenis === 'catatan_wali'}
							Pilih kelas lalu unduh template berisi daftar murid dan catatan wali kelas saat ini.
						{:else if jenis === 'keputusan'}
							Pilih kelas lalu unduh template dengan pilihan dropdown Naik/Tinggal Kelas atau
							Lulus/Tidak Lulus (khusus semester genap).
						{:else if jenis === 'nilai_asesmen'}
							Pilih kelas dan mata pelajaran lalu unduh template berisi struktur Lingkup Materi, TP,
							STS, dan SAS lengkap dengan nilai saat ini.
						{:else if jenis === 'nilai_p5'}
							Pilih projek P5 lalu unduh template berisi anggota projek dan 5 dimensi
							(BB/MB/BSH/BSB).
						{:else if jenis === 'nilai_pkl'}
							Pilih kelompok PKL lalu unduh template berisi anggota, kolom TP PKL, dan Catatan PKL.
						{:else if jenis === 'nilai_kokurikuler'}
							Pilih kelas dan kegiatan kokurikuler lalu unduh template penilaiannya.
						{:else}
							{isPembinaEskul
								? 'Pilih ekstrakurikuler binaan Anda lalu unduh template penilaian pesertanya.'
								: 'Pilih kelas dan ekstrakurikuler lalu unduh template penilaian pesertanya.'}
						{/if}
					</p>
				</div>
				<button
					type="button"
					onclick={unduhTemplate}
					disabled={templateDisabled}
					aria-disabled={templateDisabled}
					class="inline-flex min-h-[44px] shrink-0 cursor-pointer items-center gap-1.5 rounded-xl border border-blue-300 bg-white px-3 text-xs font-semibold text-blue-700 shadow-2xs transition-colors hover:bg-blue-50 disabled:cursor-not-allowed disabled:opacity-50 sm:h-9 sm:min-h-0 dark:border-blue-800 dark:bg-zinc-900 dark:text-blue-300 dark:hover:bg-zinc-800"
				>
					{#if loading === 'template'}
						<span class="loading loading-spinner loading-xs" aria-hidden="true"></span>
					{:else}
						<span aria-hidden="true"><Icon name="download" class="h-3.5 w-3.5" /></span>
					{/if}
					Unduh Template
				</button>
			</div>
		{:else if jenis === 'tp_rl'}
			<div
				class="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200/80 bg-slate-50/75 px-3.5 py-3 text-xs text-slate-700 dark:border-zinc-800 dark:bg-zinc-800/40 dark:text-zinc-300"
			>
				<div class="min-w-0 flex-1">
					<p class="font-semibold text-slate-900 dark:text-zinc-100">
						Format Excel TP & Lingkup Materi
					</p>
					<p class="mt-0.5 text-[11px] leading-relaxed text-slate-600 dark:text-zinc-400">
						Kolom wajib: <strong>Lingkup Materi</strong> dan <strong>Tujuan Pembelajaran</strong>.
						Kosongkan kolom Lingkup Materi pada baris berikutnya untuk menambahkan TP dalam lingkup
						yang sama.
					</p>
				</div>
				<a
					href="/api/impor/template/tp-rl"
					download="Template Impor TP dan Lingkup Materi.xlsx"
					class="inline-flex min-h-[44px] shrink-0 cursor-pointer items-center gap-1.5 rounded-xl border border-blue-300 bg-white px-3 text-xs font-semibold text-blue-700 shadow-2xs transition-colors hover:bg-blue-50 focus-visible:ring-2 focus-visible:ring-blue-500/40 focus-visible:outline-none sm:h-9 sm:min-h-0 dark:border-blue-800 dark:bg-zinc-900 dark:text-blue-300 dark:hover:bg-zinc-800"
				>
					<span aria-hidden="true"><Icon name="download" class="h-3.5 w-3.5" /></span>
					Unduh Template
				</a>
			</div>
		{:else if jenis === 'guru'}
			<div
				class="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200/80 bg-slate-50/75 px-3.5 py-3 text-xs text-slate-700 dark:border-zinc-800 dark:bg-zinc-800/40 dark:text-zinc-300"
			>
				<div class="min-w-0 flex-1">
					<p class="font-semibold text-slate-900 dark:text-zinc-100">
						Format Daftar Guru (.xlsx / .csv)
					</p>
					<p class="mt-0.5 text-[11px] leading-relaxed text-slate-600 dark:text-zinc-400">
						Template baru memuat 20 kolom lengkap: <strong>Username</strong>,
						<strong>Nama Lengkap</strong>, NIK, NIY, NUPTK, JK, TTL, Alamat, No HP, Email, Status
						Kepegawaian, Jabatan, Golongan, Status Aktif, TMT, Pendidikan, Prodi, Peran, dan Kata
						Sandi. Berkas 2 kolom lama dan ekspor GTK Dapodik juga tetap diterima.
					</p>
				</div>
				<a
					href="/api/impor/template/guru"
					download="Template Impor Daftar Guru.xlsx"
					class="inline-flex min-h-[44px] shrink-0 cursor-pointer items-center gap-1.5 rounded-xl border border-blue-300 bg-white px-3 text-xs font-semibold text-blue-700 shadow-2xs transition-colors hover:bg-blue-50 focus-visible:ring-2 focus-visible:ring-blue-500/40 focus-visible:outline-none sm:h-9 sm:min-h-0 dark:border-blue-800 dark:bg-zinc-900 dark:text-blue-300 dark:hover:bg-zinc-800"
				>
					<span aria-hidden="true"><Icon name="download" class="h-3.5 w-3.5" /></span>
					Unduh Template
				</a>
			</div>
		{:else if jenis === 'mapel'}
			<div
				class="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200/80 bg-slate-50/75 px-3.5 py-3 text-xs text-slate-700 dark:border-zinc-800 dark:bg-zinc-800/40 dark:text-zinc-300"
			>
				<div class="min-w-0 flex-1">
					<p class="font-semibold text-slate-900 dark:text-zinc-100">
						Format Excel Mapel Intrakurikuler
					</p>
					<p class="mt-0.5 text-[11px] leading-relaxed text-slate-600 dark:text-zinc-400">
						Kolom: <strong>Mata Pelajaran</strong>, <strong>Kode</strong> (opsional),
						<strong>Jenis</strong> (wajib / pilihan / mulok / kejuruan), <strong>KKM</strong>,
						<strong>Lingkup Materi</strong>, dan <strong>Tujuan Pembelajaran</strong>.
					</p>
				</div>
				<a
					href="/api/impor/template/mapel"
					download="Template Impor Mapel Intrakurikuler.xlsx"
					class="inline-flex min-h-[44px] shrink-0 cursor-pointer items-center gap-1.5 rounded-xl border border-blue-300 bg-white px-3 text-xs font-semibold text-blue-700 shadow-2xs transition-colors hover:bg-blue-50 focus-visible:ring-2 focus-visible:ring-blue-500/40 focus-visible:outline-none sm:h-9 sm:min-h-0 dark:border-blue-800 dark:bg-zinc-900 dark:text-blue-300 dark:hover:bg-zinc-800"
				>
					<span aria-hidden="true"><Icon name="download" class="h-3.5 w-3.5" /></span>
					Unduh Template
				</a>
			</div>
		{:else if jenis === 'kokurikuler'}
			<div
				class="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200/80 bg-slate-50/75 px-3.5 py-3 text-xs text-slate-700 dark:border-zinc-800 dark:bg-zinc-800/40 dark:text-zinc-300"
			>
				<div class="min-w-0 flex-1">
					<p class="font-semibold text-slate-900 dark:text-zinc-100">
						Format Excel Kegiatan Kokurikuler
					</p>
					<p class="mt-0.5 text-[11px] leading-relaxed text-slate-600 dark:text-zinc-400">
						Kolom wajib: <strong>Kode</strong>, <strong>Dimensi</strong> (dipisah koma:
						{dimensiKeys.join(', ')}), dan <strong>Kegiatan</strong>.
					</p>
				</div>
				<a
					href="/api/impor/template/kokurikuler"
					download="Template Impor Kokurikuler.xlsx"
					class="inline-flex min-h-[44px] shrink-0 cursor-pointer items-center gap-1.5 rounded-xl border border-blue-300 bg-white px-3 text-xs font-semibold text-blue-700 shadow-2xs transition-colors hover:bg-blue-50 focus-visible:ring-2 focus-visible:ring-blue-500/40 focus-visible:outline-none sm:h-9 sm:min-h-0 dark:border-blue-800 dark:bg-zinc-900 dark:text-blue-300 dark:hover:bg-zinc-800"
				>
					<span aria-hidden="true"><Icon name="download" class="h-3.5 w-3.5" /></span>
					Unduh Template
				</a>
			</div>
		{:else if jenis === 'ekstrakurikuler'}
			<div
				class="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200/80 bg-slate-50/75 px-3.5 py-3 text-xs text-slate-700 dark:border-zinc-800 dark:bg-zinc-800/40 dark:text-zinc-300"
			>
				<div class="min-w-0 flex-1">
					<p class="font-semibold text-slate-900 dark:text-zinc-100">
						Format Excel Ekstrakurikuler
					</p>
					<p class="mt-0.5 text-[11px] leading-relaxed text-slate-600 dark:text-zinc-400">
						Kolom wajib: <strong>Ekstrakurikuler</strong> dan <strong>Tujuan</strong>. Baris tujuan
						berikutnya untuk ekstrakurikuler yang sama boleh mengosongkan kolom Ekstrakurikuler.
					</p>
				</div>
				<a
					href="/api/impor/template/ekstrakurikuler"
					download="Template Impor Ekstrakurikuler.xlsx"
					class="inline-flex min-h-[44px] shrink-0 cursor-pointer items-center gap-1.5 rounded-xl border border-blue-300 bg-white px-3 text-xs font-semibold text-blue-700 shadow-2xs transition-colors hover:bg-blue-50 focus-visible:ring-2 focus-visible:ring-blue-500/40 focus-visible:outline-none sm:h-9 sm:min-h-0 dark:border-blue-800 dark:bg-zinc-900 dark:text-blue-300 dark:hover:bg-zinc-800"
				>
					<span aria-hidden="true"><Icon name="download" class="h-3.5 w-3.5" /></span>
					Unduh Template
				</a>
			</div>
		{/if}

		{#if jenis === 'keputusan' && activeSemesterTipe !== 'genap'}
			<div
				class="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200"
			>
				<span aria-hidden="true"><Icon name="info" class="mt-0.5 h-4 w-4 shrink-0" /></span>
				<span>
					Keputusan kenaikan kelas atau kelulusan hanya aktif pada <strong>semester genap</strong>.
					Ubah semester aktif di halaman Akademik terlebih dahulu bila ingin mengimpor keputusan.
				</span>
			</div>
		{/if}

		{#if errorMessage}
			<div
				role="alert"
				class="flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800 dark:border-red-900/60 dark:bg-red-950/50 dark:text-red-200"
			>
				<span aria-hidden="true"
					><Icon
						name="warning"
						class="mt-0.5 h-4 w-4 shrink-0 text-red-600 dark:text-red-400"
					/></span
				>
				<span>{errorMessage}</span>
			</div>
		{/if}

		{#if successMessage}
			<div
				role="status"
				class="rounded-xl border border-emerald-200 bg-emerald-50/80 px-3.5 py-2.5 text-xs font-medium text-emerald-900 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-200"
			>
				{successMessage}
			</div>
		{/if}

		<form class="space-y-3.5" onsubmit={submitForm}>
			<!-- Selector Kelas & Sub-item sesuai jenis -->
			{#if jenis === 'mapel' || jenis === 'tp_rl' || jenis === 'kokurikuler' || jenis === 'ekstrakurikuler' || jenis === 'nilai_asesmen' || jenis === 'ketidakhadiran' || jenis === 'catatan_wali' || jenis === 'keputusan' || jenis === 'nilai_kokurikuler' || jenis === 'nilai_ekstrakurikuler'}
				{@const sembunyikanKelasEkstra = jenis === 'nilai_ekstrakurikuler' && isPembinaEskul}
				{@const daftarKls =
					jenis === 'nilai_kokurikuler'
						? kelasKokurikulerPilihan
						: jenis === 'mapel' ||
							  jenis === 'kokurikuler' ||
							  jenis === 'ekstrakurikuler' ||
							  jenis === 'ketidakhadiran' ||
							  jenis === 'catatan_wali' ||
							  jenis === 'keputusan' ||
							  jenis === 'nilai_ekstrakurikuler'
							? kelasWaliPilihan.length > 0
								? kelasWaliPilihan
								: kelasAbsenPilihan
							: kelasPilihan}
				<div
					class="grid grid-cols-1 gap-3 {!sembunyikanKelasEkstra &&
					(jenis === 'tp_rl' ||
						jenis === 'nilai_asesmen' ||
						jenis === 'nilai_kokurikuler' ||
						jenis === 'nilai_ekstrakurikuler')
						? 'sm:grid-cols-2'
						: ''}"
				>
					{#if !sembunyikanKelasEkstra}
						<div>
							<label
								for="impor-lainnya-kelas"
								class="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-zinc-300"
							>
								{jenis === 'ekstrakurikuler' ? 'Cakupan Kelas' : 'Kelas Tujuan'}
							</label>
							<div class="relative flex items-center">
								<select
									id="impor-lainnya-kelas"
									bind:value={selectedKelasId}
									onchange={() => {
										selectedItemId = '';
										errorMessage = '';
									}}
									disabled={isBusy}
									class="min-h-[44px] w-full cursor-pointer appearance-none rounded-xl border border-[#7e8b9b] bg-white pr-8 pl-3 text-xs font-medium text-slate-900 focus:border-blue-600 focus-visible:ring-2 focus-visible:ring-blue-500/40 focus-visible:outline-none sm:h-9 sm:min-h-0 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
								>
									<option value="">Pilih kelas...</option>
									{#if jenis === 'ekstrakurikuler' && isAdmin}
										<option value="semua">Umum (Berlaku untuk Semua Kelas)</option>
									{/if}
									{#each daftarKls as k (k.id)}
										<option value={String(k.id)}>{k.nama}{k.fase ? ` (${k.fase})` : ''}</option>
									{/each}
								</select>
								<span
									aria-hidden="true"
									class="pointer-events-none absolute right-2.5 flex items-center text-slate-500 dark:text-zinc-400"
								>
									<Icon name="down" class="h-3.5 w-3.5" />
								</span>
							</div>
						</div>
					{/if}

					{#if jenis === 'tp_rl' || jenis === 'nilai_asesmen'}
						<div>
							<label
								for="impor-lainnya-mapel"
								class="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-zinc-300"
							>
								Mata Pelajaran
							</label>
							<div class="relative flex items-center">
								<select
									id="impor-lainnya-mapel"
									bind:value={selectedItemId}
									disabled={isBusy || !selectedKelasId}
									class="min-h-[44px] w-full cursor-pointer appearance-none rounded-xl border border-[#7e8b9b] bg-white pr-8 pl-3 text-xs font-medium text-slate-900 focus:border-blue-600 focus-visible:ring-2 focus-visible:ring-blue-500/40 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-60 sm:h-9 sm:min-h-0 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
								>
									<option value="">
										{!selectedKelasId
											? 'Pilih kelas dulu...'
											: mapelTampil.length
												? 'Pilih mata pelajaran...'
												: 'Belum ada mapel yang tersedia di kelas ini'}
									</option>
									{#each mapelTampil as item (item.id)}
										<option value={String(item.id)}>{item.nama}</option>
									{/each}
								</select>
								<span
									aria-hidden="true"
									class="pointer-events-none absolute right-2.5 flex items-center text-slate-500 dark:text-zinc-400"
								>
									<Icon name="down" class="h-3.5 w-3.5" />
								</span>
							</div>
						</div>
					{:else if jenis === 'nilai_kokurikuler'}
						<div>
							<label
								for="impor-lainnya-koku"
								class="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-zinc-300"
							>
								Kegiatan Kokurikuler
							</label>
							<div class="relative flex items-center">
								<select
									id="impor-lainnya-koku"
									bind:value={selectedItemId}
									disabled={isBusy || !selectedKelasId}
									class="min-h-[44px] w-full cursor-pointer appearance-none rounded-xl border border-[#7e8b9b] bg-white pr-8 pl-3 text-xs font-medium text-slate-900 focus:border-blue-600 focus-visible:ring-2 focus-visible:ring-blue-500/40 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-60 sm:h-9 sm:min-h-0 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
								>
									<option value="">
										{!selectedKelasId
											? 'Pilih kelas dulu...'
											: kokurikulerTampil.length
												? 'Pilih kegiatan...'
												: 'Belum ada kegiatan di kelas ini'}
									</option>
									{#each kokurikulerTampil as item (item.id)}
										<option value={String(item.id)}>{item.kode} - {item.tujuan}</option>
									{/each}
								</select>
								<span
									aria-hidden="true"
									class="pointer-events-none absolute right-2.5 flex items-center text-slate-500 dark:text-zinc-400"
								>
									<Icon name="down" class="h-3.5 w-3.5" />
								</span>
							</div>
						</div>
					{:else if jenis === 'nilai_ekstrakurikuler'}
						<div>
							<label
								for="impor-lainnya-ekstra"
								class="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-zinc-300"
							>
								Ekstrakurikuler
							</label>
							<div class="relative flex items-center">
								<select
									id="impor-lainnya-ekstra"
									bind:value={selectedItemId}
									disabled={isBusy || (!isPembinaEskul && !selectedKelasId)}
									class="min-h-[44px] w-full cursor-pointer appearance-none rounded-xl border border-[#7e8b9b] bg-white pr-8 pl-3 text-xs font-medium text-slate-900 focus:border-blue-600 focus-visible:ring-2 focus-visible:ring-blue-500/40 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-60 sm:h-9 sm:min-h-0 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
								>
									<option value="">
										{!isPembinaEskul && !selectedKelasId
											? 'Pilih kelas dulu...'
											: ekstraTampil.length
												? isPembinaEskul
													? 'Pilih ekstrakurikuler binaan...'
													: 'Pilih ekstrakurikuler...'
												: isPembinaEskul
													? 'Belum ada ekstrakurikuler yang Anda bina'
													: 'Belum ada ekstrakurikuler di kelas ini'}
									</option>
									{#each ekstraTampil as item (item.id)}
										<option value={String(item.id)}>
											{item.nama}{item.semuaKelas ? ' (Umum)' : ''}
										</option>
									{/each}
								</select>
								<span
									aria-hidden="true"
									class="pointer-events-none absolute right-2.5 flex items-center text-slate-500 dark:text-zinc-400"
								>
									<Icon name="down" class="h-3.5 w-3.5" />
								</span>
							</div>
						</div>
					{/if}
				</div>
			{:else if jenis === 'nilai_p5'}
				<div>
					<label
						for="impor-lainnya-p5"
						class="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-zinc-300"
					>
						Projek P5
					</label>
					<div class="relative flex items-center">
						<select
							id="impor-lainnya-p5"
							bind:value={selectedItemId}
							disabled={isBusy}
							class="min-h-[44px] w-full cursor-pointer appearance-none rounded-xl border border-[#7e8b9b] bg-white pr-8 pl-3 text-xs font-medium text-slate-900 focus:border-blue-600 focus-visible:ring-2 focus-visible:ring-blue-500/40 focus-visible:outline-none sm:h-9 sm:min-h-0 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
						>
							<option value="">
								{daftarP5Projek.length
									? 'Pilih projek P5...'
									: 'Belum ada projek P5 pada semester aktif'}
							</option>
							{#each daftarP5Projek as p (p.id)}
								<option value={String(p.id)}>
									{p.judul}{p.kelasNama ? ` (${p.kelasNama})` : ''} - {p.tema}
								</option>
							{/each}
						</select>
						<span
							aria-hidden="true"
							class="pointer-events-none absolute right-2.5 flex items-center text-slate-500 dark:text-zinc-400"
						>
							<Icon name="down" class="h-3.5 w-3.5" />
						</span>
					</div>
				</div>
			{:else if jenis === 'nilai_pkl'}
				<div>
					<label
						for="impor-lainnya-pkl"
						class="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-zinc-300"
					>
						Kelompok PKL / Prakerin
					</label>
					<div class="relative flex items-center">
						<select
							id="impor-lainnya-pkl"
							bind:value={selectedItemId}
							disabled={isBusy}
							class="min-h-[44px] w-full cursor-pointer appearance-none rounded-xl border border-[#7e8b9b] bg-white pr-8 pl-3 text-xs font-medium text-slate-900 focus:border-blue-600 focus-visible:ring-2 focus-visible:ring-blue-500/40 focus-visible:outline-none sm:h-9 sm:min-h-0 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
						>
							<option value="">
								{daftarPklKelompok.length
									? 'Pilih kelompok PKL...'
									: 'Belum ada kelompok PKL pada semester aktif'}
							</option>
							{#each daftarPklKelompok as k (k.id)}
								<option value={String(k.id)}>
									{k.nama}{k.kelasNama ? ` (${k.kelasNama})` : ''}
								</option>
							{/each}
						</select>
						<span
							aria-hidden="true"
							class="pointer-events-none absolute right-2.5 flex items-center text-slate-500 dark:text-zinc-400"
						>
							<Icon name="down" class="h-3.5 w-3.5" />
						</span>
					</div>
				</div>
			{/if}

			<!-- Opsi khusus Impor Daftar Guru -->
			{#if jenis === 'guru'}
				<div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
					<div>
						<label
							for="impor-guru-sandi"
							class="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-zinc-300"
						>
							Kata sandi awal
						</label>
						<div class="relative flex items-center">
							<select
								id="impor-guru-sandi"
								bind:value={sandiMode}
								disabled={isBusy}
								class="min-h-[44px] w-full cursor-pointer appearance-none rounded-xl border border-[#7e8b9b] bg-white pr-8 pl-3 text-xs font-medium text-slate-900 focus:border-blue-600 focus-visible:ring-2 focus-visible:ring-blue-500/40 focus-visible:outline-none sm:h-9 sm:min-h-0 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
							>
								<option value="username">Sama dengan username</option>
								<option value="tetap">Sama untuk semua akun</option>
							</select>
							<span
								aria-hidden="true"
								class="pointer-events-none absolute right-2.5 flex items-center text-slate-500 dark:text-zinc-400"
							>
								<Icon name="down" class="h-3.5 w-3.5" />
							</span>
						</div>
						{#if sandiMode === 'tetap'}
							<input
								type="password"
								bind:value={sandiTetap}
								placeholder="Kata sandi bersama, minimal 8 karakter"
								autocomplete="new-password"
								disabled={isBusy}
								class="mt-2 min-h-[44px] w-full rounded-xl border border-[#7e8b9b] bg-white px-3 text-xs text-slate-900 focus:border-blue-600 focus-visible:ring-2 focus-visible:ring-blue-500/40 focus-visible:outline-none sm:h-9 sm:min-h-0 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
							/>
						{/if}
					</div>
					<div class="flex flex-col justify-center gap-2 pt-1 text-xs">
						<label class="flex cursor-pointer items-center gap-2 text-slate-700 dark:text-zinc-300">
							<input
								type="checkbox"
								class="checkbox checkbox-sm"
								bind:checked={wajibGanti}
								disabled={isBusy}
							/>
							<span>Wajib ganti kata sandi saat login pertama</span>
						</label>
						<label class="flex cursor-pointer items-center gap-2 text-slate-700 dark:text-zinc-300">
							<input
								type="checkbox"
								class="checkbox checkbox-sm"
								bind:checked={perbaruiNama}
								disabled={isBusy}
							/>
							<span>Perbarui profil dan data guru untuk akun yang sudah ada</span>
						</label>
					</div>
				</div>
			{/if}

			{#if jenis === 'nilai_asesmen'}
				{#key selectedKelasId + '-' + selectedItemId}
					<ImportModalBody
						kelasId={Number(selectedKelasId)}
						mapelId={String(selectedItemId)}
						selesai={() => {
							void invalidate('app:impor');
						}}
					/>
				{/key}
			{:else}
				<div>
					<label
						for="impor-lainnya-file"
						class="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-zinc-300"
					>
						{jenis === 'guru' ? 'Pilih berkas (.xlsx atau .csv)' : 'Pilih berkas Excel (.xlsx)'}
					</label>
					<input
						id="impor-lainnya-file"
						bind:this={fileInput}
						type="file"
						accept={acceptAttr}
						onchange={handleFileChange}
						disabled={isBusy}
						class="file-input file-input-bordered min-h-[44px] w-full cursor-pointer rounded-xl border-[#7e8b9b] bg-white text-xs text-slate-900 focus:border-blue-600 focus-visible:ring-2 focus-visible:ring-blue-500/40 focus-visible:outline-none sm:min-h-0 dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100"
					/>
				</div>

				<div class="flex justify-end">
					<button
						type="submit"
						disabled={!canSubmit}
						aria-disabled={!canSubmit}
						class="inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-xl bg-blue-600 px-4 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-blue-700 focus-visible:ring-2 focus-visible:ring-blue-500/40 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50 sm:h-9 sm:min-h-0"
					>
						{#if loading === 'upload'}
							<span class="loading loading-spinner loading-xs" aria-hidden="true"></span>
							Mengimpor...
						{:else}
							<span aria-hidden="true"><Icon name="import" class="h-3.5 w-3.5" /></span>
							Mulai Impor
						{/if}
					</button>
				</div>
			{/if}
		</form>
	</div>
{/if}
