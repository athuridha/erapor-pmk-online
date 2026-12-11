<script lang="ts">
	import { onMount, tick } from 'svelte';
	import { resolve } from '$app/paths';
	import Icon from '$lib/components/icon.svelte';
	import { toast } from '$lib/components/toast.svelte';
	import PdfPreviewModal from '$lib/components/cetak/PdfPreviewModal.svelte';
	import { isFullAdmin } from '../../../routes/pengguna/permissions';
	import type { PageData } from '../../../routes/rpm/$types';
	import {
		readRpmWorkbook,
		writeRpmWorkbook,
		type Lampiran,
		type AsesmenLampiran,
		type RubrikRow
	} from './workbook';
	import {
		profilPelajarPancasilaDimensions,
		profilPelajarPancasilaDimensionLabelByKey,
		type DimensiProfilLulusanKey
	} from '$lib/statics';

	type Generated = {
		karakteristik: string;
		model: string;
		lintasDisiplinIlmu: string;
		kemitraanPembelajaran: string;
		lingkunganPembelajaran: string;
		pemanfaatanDigital: string;
		kegiatanAwal: string;
		memahami: string;
		mengaplikasi: string;
		merefleksi: string;
		penutup: string;
		asesmen: string[];
		tujuanPembelajaran: string[];
	};

	type StringFieldKey = {
		[K in keyof Generated]: Generated[K] extends string ? K : never;
	}[keyof Generated];

	let { data }: { data: PageData } = $props();
	type Step = 'persiapan' | 'rpm' | 'lampiran';
	const steps: Array<{ id: Step; label: string }> = [
		{ id: 'persiapan', label: 'Persiapan' },
		{ id: 'rpm', label: 'Isi RPM' },
		{ id: 'lampiran', label: 'Lampiran' }
	];
	let step = $state<Step>('persiapan');
	let stepHeading = $state<HTMLHeadingElement>();
	let backupInput = $state<HTMLInputElement>();
	let readingExcel = $state(false);
	let writingExcel = $state(false);

	const DIMENSI_PROFIL_LULUSAN_OPTIONS = profilPelajarPancasilaDimensions.map((d) => ({
		key: d.key,
		label: profilPelajarPancasilaDimensionLabelByKey[d.key]
	}));

	let capaianPembelajaran = $state('');
	// svelte-ignore state_referenced_locally
	let mapelId = $state<number>(data.pickerMapelId ?? 0);
	let lingkupMateri = $state('');
	let tpIds = $state<number[]>([]);
	let inputCustom = $state('');
	let karakteristikInput = $state('');
	let profilLulusan = $state<DimensiProfilLulusanKey[]>([]);
	let agamaKey = $state('');

	const profilLulusanLabels = $derived(
		profilLulusan.map((k) => profilPelajarPancasilaDimensionLabelByKey[k] ?? k)
	);

	let generated = $state<Generated | null>(null);
	let generating = $state(false);
	let printing = $state(false);
	let errorMessage = $state('');
	let aiStatus = $state<'checking' | 'ready' | 'unconfigured'>('checking');
	let isAdminUserState = $state(false);
	let pdfUrl = $state('');
	let pdfTitle = $state('');
	let pdfOpen = $state(false);
	let importError = $state('');
	let savedDraft = $state('');
	let draftError = $state('');

	let lampiran = $state<Lampiran | null>(null);
	let lampiranGenerating = $state(false);
	let lampiranError = $state('');
	let combiningPdf = $state(false);
	let lampiranCustom = $state('');
	const draftData = $derived({
		mapelId,
		agamaKey,
		lingkupMateri,
		capaianPembelajaran,
		karakteristikInput,
		inputCustom,
		profilLulusan,
		tpIds,
		generated,
		lampiran,
		lampiranCustom
	});
	const draftSnapshot = $derived(JSON.stringify(draftData));
	const draftChanged = $derived(Boolean(savedDraft && savedDraft !== draftSnapshot));

	const kelasAktif = $derived(data.kelasAktif);
	const kelasAktifJurusan = $derived.by(() => {
		const jur = (
			kelasAktif as { jurusan?: { kode?: string; nama?: string } | null } | null | undefined
		)?.jurusan;
		if (!jur?.kode && !jur?.nama) return null;
		if (jur.nama && jur.kode && jur.nama.toUpperCase() !== jur.kode.toUpperCase()) {
			return `${jur.nama} (${jur.kode})`;
		}
		return jur.nama ?? jur.kode ?? null;
	});
	const selectedMapel = $derived(data.mapelList.find((m) => m.id === mapelId));
	const isAgamaFamily = $derived(
		selectedMapel
			? /^pendidikan (agama|kepercayaan)/i.test(selectedMapel.nama) ||
					/^pendalaman kitab suci/i.test(selectedMapel.nama)
			: false
	);

	// Pemilih "agama" saat wali_kelas/admin memilih PABP (Pendidikan Agama dan
	// Budi Pekerti) — mapel efektif memakai varian agama yang dipilih.
	const showAgamaSelect = $derived.by(() => {
		const u = data.user as { type?: string; ownKelasIds?: number[] } | undefined;
		const uType = u?.type ?? '';
		const isWaliOwnClass =
			uType === 'user' && kelasAktif?.id != null && (u?.ownKelasIds ?? []).includes(kelasAktif.id);
		if (!isWaliOwnClass && !['admin', 'kepala_sekolah', 'wali_kelas'].includes(uType)) {
			return false;
		}
		return (
			!!selectedMapel &&
			/^(pendidikan (agama|kepercayaan) dan budi pekerti)/i.test(selectedMapel.nama)
		);
	});
	const agamaOptions = $derived(
		(data.agamaOptions ?? []) as Array<{
			key: string;
			label: string;
			nama: string;
			mapelId: number;
		}>
	);
	const agamaChoice = $derived(agamaOptions.find((o) => o.key === agamaKey));
	const activeMapelId = $derived(showAgamaSelect && agamaChoice ? agamaChoice.mapelId : mapelId);
	const mapelNama = $derived(
		showAgamaSelect && agamaChoice ? agamaChoice.nama : (selectedMapel?.nama ?? '')
	);

	const kelasTps = $derived(
		data.tujuanPembelajaranList.filter((tp) => tp.mataPelajaranId === activeMapelId)
	);
	const lingkupOptions = $derived(
		[...new Set(kelasTps.map((tp) => tp.lingkupMateri).filter(Boolean))].sort()
	);
	const tpOptions = $derived(
		kelasTps.filter((tp) => !lingkupMateri || tp.lingkupMateri === lingkupMateri)
	);
	const selectedTps = $derived(data.tujuanPembelajaranList.filter((tp) => tpIds.includes(tp.id)));
	const preparationError = $derived(
		!selectedMapel
			? 'Pilih mata pelajaran.'
			: showAgamaSelect && !agamaKey
				? 'Pilih agama.'
				: !lingkupMateri.trim()
					? 'Isi lingkup materi.'
					: ''
	);

	const canGenerate = $derived(
		aiStatus === 'ready' &&
			mapelId > 0 &&
			!preparationError &&
			lingkupMateri.trim().length > 0 &&
			profilLulusan.length > 0
	);
	const generateTitle = $derived.by(() => {
		if (aiStatus !== 'ready') return 'Fitur AI belum aktif. Setel kunci API di halaman Pengaturan.';
		if (!mapelId) return 'Mata pelajaran wajib dipilih.';
		if (showAgamaSelect && !agamaKey)
			return 'Pilih agama terlebih dahulu agar menggunakan varian PABP yang sesuai.';
		if (!lingkupMateri.trim()) return 'Lingkup materi wajib dipilih.';
		if (profilLulusan.length === 0)
			return 'Pilih minimal satu Dimensi Profil Lulusan agar langkah pembelajaran selaras.';
		return undefined;
	});

	onMount(() => {
		restoreDraft();
		(async () => {
			try {
				const response = await fetch('/api/ai/status');
				const body = await response.json().catch(() => ({}));
				aiStatus = response.ok && body?.configured ? 'ready' : 'unconfigured';
				isAdminUserState = Boolean(body?.isAdmin);
			} catch {
				aiStatus = 'unconfigured';
			}
		})();
		return () => {
			if (pdfUrl) URL.revokeObjectURL(pdfUrl);
		};
	});

	async function showStep(next: Step) {
		step = next;
		await tick();
		stepHeading?.focus({ preventScroll: true });
		stepHeading?.scrollIntoView({ block: 'nearest' });
	}

	function startWriting() {
		if (preparationError) {
			errorMessage = preparationError;
			return;
		}
		errorMessage = '';
		generated ??= {
			karakteristik: karakteristikInput,
			model: '',
			lintasDisiplinIlmu: '',
			kemitraanPembelajaran: '',
			lingkunganPembelajaran: '',
			pemanfaatanDigital: '',
			kegiatanAwal: '',
			memahami: '',
			mengaplikasi: '',
			merefleksi: '',
			penutup: '',
			asesmen: [],
			tujuanPembelajaran: selectedTps.map((tp) => tp.deskripsi)
		};
		void showStep('rpm');
	}

	function handleMapelChange(event: Event) {
		mapelId = Number((event.currentTarget as HTMLSelectElement).value) || 0;
		agamaKey = '';
		lingkupMateri = '';
		tpIds = [];
	}

	function handleLingkupChange(event: Event) {
		lingkupMateri = (event.currentTarget as HTMLInputElement).value;
		tpIds = [];
	}

	function toggleTp(id: number, checked: boolean) {
		tpIds = checked ? [...tpIds, id] : tpIds.filter((x) => x !== id);
	}

	function toggleDimensi(key: DimensiProfilLulusanKey, checked: boolean) {
		profilLulusan = checked
			? [...new Set([...profilLulusan, key])]
			: profilLulusan.filter((x) => x !== key);
	}

	function resetError() {
		errorMessage = '';
	}

	async function handleGenerate() {
		resetError();
		if (!canGenerate) {
			errorMessage = generateTitle ?? 'Lengkapi data terlebih dahulu.';
			return;
		}
		if (
			generated &&
			!window.confirm('Ganti RPM dengan draf baru dari AI? Lampiran perlu dibuat lagi.')
		)
			return;
		generating = true;
		try {
			const response = await fetch('/api/ai/rpm', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({
					mapelId: activeMapelId,
					capaianPembelajaran: capaianPembelajaran.trim(),
					lingkupMateri: lingkupMateri.trim(),
					tujuanPembelajaranIds: tpIds,
					inputCustom: inputCustom.trim(),
					karakteristik: karakteristikInput.trim(),
					profilLulusan: profilLulusanLabels
				})
			});
			const body = await response.json().catch(() => ({}));
			if (!response.ok) {
				errorMessage = body?.message || 'Gagal generate RPM.';
				return;
			}
			const result = (body?.data?.generated ?? null) as Generated | null;
			if (!result) {
				errorMessage = 'AI tidak menghasilkan konten RPM. Coba lagi.';
			} else {
				generated = {
					...result,
					tujuanPembelajaran: result.tujuanPembelajaran?.length
						? result.tujuanPembelajaran
						: selectedTps.map((tp) => tp.deskripsi)
				};
				lampiran = null;
				void showStep('rpm');
			}
		} catch {
			errorMessage = 'Terjadi kesalahan saat menghubungi layanan AI. Coba lagi.';
		} finally {
			generating = false;
		}
	}

	function updateGenerated<K extends keyof Generated>(key: K, value: Generated[K]) {
		if (!generated) return;
		generated = { ...generated, [key]: value };
	}

	function rpmPdfPayload() {
		if (!generated || !kelasAktif) return null;
		return {
			mapelNama,
			penyusun: isFullAdmin(data.user)
				? '-'
				: ((data.user as { pegawaiName?: string | null } | undefined)?.pegawaiName ?? '-'),
			kelasLabel: kelasAktif.nama,
			jurusan: kelasAktifJurusan,
			fase: kelasAktif.fase ?? null,
			karakteristik: generated.karakteristik,
			lingkupMateri: lingkupMateri.trim(),
			profilLulusan: profilLulusanLabels,
			capaianPembelajaran:
				capaianPembelajaran.trim() ||
				`Pembelajaran ${mapelNama} Kelas ${kelasAktif.nama}${kelasAktifJurusan ? ` (${kelasAktifJurusan})` : ''}`,
			lintasDisiplinIlmu: generated.lintasDisiplinIlmu,
			tujuanPembelajaran: nonempty(generated.tujuanPembelajaran),
			model: generated.model,
			kemitraanPembelajaran: generated.kemitraanPembelajaran,
			lingkunganPembelajaran: generated.lingkunganPembelajaran,
			pemanfaatanDigital: generated.pemanfaatanDigital,
			kegiatanAwal: generated.kegiatanAwal,
			memahami: generated.memahami,
			mengaplikasi: generated.mengaplikasi,
			merefleksi: generated.merefleksi,
			penutup: generated.penutup,
			asesmen: nonempty(generated.asesmen)
		};
	}

	function lampiranPdfPayload() {
		if (!generated || !kelasAktif || !lampiran) return null;
		return {
			mapelNama,
			kelasLabel: kelasAktif.nama,
			jurusan: kelasAktifJurusan,
			penyusun:
				data.user?.type === 'admin'
					? '-'
					: ((data.user as { pegawaiName?: string | null } | undefined)?.pegawaiName ?? '-'),
			formatif: lampiran.formatif,
			sumatif: lampiran.sumatif,
			lkpd: lampiran.lkpd
		};
	}

	async function handlePrintPdf() {
		const payload = rpmPdfPayload();
		if (!payload || !kelasAktif) return;
		printing = true;
		resetError();
		try {
			const response = await fetch('/api/pdf/rpm', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify(payload)
			});
			if (!response.ok) {
				const body = await response.json().catch(() => ({}));
				errorMessage = body?.message || 'Gagal membuat PDF.';
				return;
			}
			const blob = await response.blob();
			if (pdfUrl) URL.revokeObjectURL(pdfUrl);
			pdfUrl = URL.createObjectURL(blob);
			pdfTitle = `RPM - Kelas ${kelasAktif.nama}`;
			pdfOpen = true;
		} catch {
			errorMessage = 'Terjadi kesalahan saat membuat PDF.';
		} finally {
			printing = false;
		}
	}

	function handlePdfDownload() {
		if (!pdfUrl) return;
		const anchor = document.createElement('a');
		anchor.href = pdfUrl;
		anchor.download = 'rpm.pdf';
		document.body.appendChild(anchor);
		anchor.click();
		document.body.removeChild(anchor);
		toast('PDF RPM diunduh.', 'success');
	}

	function handlePdfClose() {
		if (pdfUrl) URL.revokeObjectURL(pdfUrl);
		pdfUrl = '';
		pdfOpen = false;
	}

	function lampiranPayload() {
		if (!generated || !kelasAktif) return null;
		return {
			mapelNama,
			kelasLabel: kelasAktif.nama,
			kelasId: kelasAktif.id,
			jurusan: kelasAktifJurusan,
			fase: kelasAktif.fase ?? null,
			lingkupMateri: lingkupMateri.trim(),
			capaianPembelajaran:
				capaianPembelajaran.trim() ||
				`Pembelajaran ${mapelNama} Kelas ${kelasAktif.nama}${kelasAktifJurusan ? ` (${kelasAktifJurusan})` : ''}`,
			tujuanPembelajaran: nonempty(generated.tujuanPembelajaran),
			asesmen: nonempty(generated.asesmen),
			karakteristik: generated.karakteristik,
			profilLulusan: profilLulusanLabels,
			model: generated.model,
			inputCustom: lampiranCustom.trim(),
			kegiatanAwal: generated.kegiatanAwal,
			memahami: generated.memahami,
			mengaplikasi: generated.mengaplikasi,
			merefleksi: generated.merefleksi,
			penutup: generated.penutup
		};
	}

	function lampiranAsesmen(value: unknown): AsesmenLampiran {
		if (!value || typeof value !== 'object') {
			const flat = typeof value === 'string' ? value.trim() : '';
			return flat
				? { uraian: flat, instrumen: '', rubrik: [] }
				: { uraian: '', instrumen: '', rubrik: [] };
		}
		const o = value as Record<string, unknown>;
		const t = (x: unknown): string => (typeof x === 'string' ? x.trim() : '');
		const rowOf = (r: unknown): RubrikRow => {
			if (r && typeof r === 'object') {
				const row = r as Record<string, unknown>;
				return {
					aspek: t(row?.aspek),
					indikator: t(row?.indikator),
					skor: t(row?.skor),
					kriteria: t(row?.kriteria)
				};
			}
			return { aspek: String(r ?? '').trim(), indikator: '', skor: '', kriteria: '' };
		};
		const rubrik = Array.isArray(o.rubrik)
			? (o.rubrik as unknown[])
					.map(rowOf)
					.filter((r) => r.aspek || r.kriteria || r.indikator || r.skor)
			: typeof o.rubrik === 'string'
				? o.rubrik
						.split(/\n+/)
						.map((line) => line.trim())
						.filter((line) => /^\d+\.|^[-*]/.test(line))
						.map((line) => rowOf(line.replace(/^(\d+\.|[-*])\s*/, '')))
						.filter((r) => r.aspek)
				: [];
		return { uraian: t(o.uraian), instrumen: t(o.instrumen), rubrik };
	}

	function emptyLampiran(): Lampiran {
		return { formatif: lampiranAsesmen(null), sumatif: lampiranAsesmen(null), lkpd: '' };
	}

	function readLampiran(payload: Record<string, unknown>): Lampiran | null {
		if (payload.formatif == null || payload.sumatif == null || typeof payload.lkpd !== 'string')
			return null;
		return {
			formatif: lampiranAsesmen(payload.formatif),
			sumatif: lampiranAsesmen(payload.sumatif),
			lkpd: payload.lkpd
		};
	}

	async function handleGenerateLampiran() {
		const payload = lampiranPayload();
		if (!payload || !generated) return;
		lampiranError = '';
		lampiranGenerating = true;
		try {
			const response = await fetch('/api/ai/lampiran', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify(payload)
			});
			const body = await response.json().catch(() => ({}));
			if (!response.ok) {
				lampiranError = body?.message || 'Gagal generate lampiran.';
				return;
			}
			const g = body?.data?.generated as Lampiran | null;
			if (!g) {
				lampiranError = 'AI tidak menghasilkan lampiran. Coba lagi.';
				return;
			}
			lampiran = g;
		} catch {
			lampiranError = 'Terjadi kesalahan saat menghubungi layanan AI. Coba lagi.';
		} finally {
			lampiranGenerating = false;
		}
	}

	async function handleLampiranPdf() {
		const payload = lampiranPdfPayload();
		if (!payload) return;
		printing = true;
		resetError();
		try {
			const response = await fetch('/api/pdf/lampiran', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify(payload)
			});
			if (!response.ok) {
				const body = await response.json().catch(() => ({}));
				errorMessage = body?.message || 'Gagal membuat PDF lampiran.';
				return;
			}
			const blob = await response.blob();
			if (pdfUrl) URL.revokeObjectURL(pdfUrl);
			pdfUrl = URL.createObjectURL(blob);
			pdfTitle = 'Lampiran RPM';
			pdfOpen = true;
		} catch {
			errorMessage = 'Terjadi kesalahan saat membuat PDF lampiran.';
		} finally {
			printing = false;
		}
	}

	async function handleCombinePdf() {
		const rpm = rpmPdfPayload();
		const lampiran = lampiranPdfPayload();
		if (!rpm || !lampiran) return;
		combiningPdf = true;
		resetError();
		try {
			const response = await fetch('/api/pdf/combine', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ rpm, lampiran })
			});
			if (!response.ok) {
				const body = await response.json().catch(() => ({}));
				errorMessage = body?.message || 'Gagal menggabungkan PDF.';
				return;
			}
			const blob = await response.blob();
			const url = URL.createObjectURL(blob);
			const anchor = document.createElement('a');
			anchor.href = url;
			anchor.download = 'rpm-dan-lampiran.pdf';
			document.body.appendChild(anchor);
			anchor.click();
			document.body.removeChild(anchor);
			window.setTimeout(() => URL.revokeObjectURL(url), 1000);
			toast('PDF RPM + Lampiran diunduh.', 'success');
		} catch {
			errorMessage = 'Terjadi kesalahan saat menggabungkan PDF.';
		} finally {
			combiningPdf = false;
		}
	}

	function strOrEmpty(v: unknown): string {
		return typeof v === 'string' ? v : '';
	}
	function asRecord(v: unknown): Record<string, unknown> {
		return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
	}
	function nonempty(items: string[]) {
		return items.map((item) => item.trim()).filter(Boolean);
	}

	async function handleImportFile(event: Event) {
		const input = event.currentTarget as HTMLInputElement;
		const file = input.files?.[0];
		if (!file) return;
		input.value = '';
		importError = '';
		readingExcel = true;
		try {
			const payload = await readRpmWorkbook(file);
			if (generated && !window.confirm('Ganti isi RPM dan lampiran dengan isi berkas Excel ini?'))
				return;
			if (!applyRpmContent(payload)) return;
			lampiran = payload.lampiran;
			void showStep('rpm');
			toast('RPM dari Excel dibuka.', 'success');
		} catch (error) {
			const message = error instanceof Error ? error.message : '';
			importError = /^(Pilih berkas|Format Excel|Kolom mata pelajaran)/.test(message)
				? message
				: 'Berkas Excel tidak bisa dibuka. Gunakan berkas dari tombol Unduh Excel.';
		} finally {
			readingExcel = false;
		}
	}

	async function handleDownloadExcel() {
		writingExcel = true;
		importError = '';
		try {
			const payload = rpmPdfPayload();
			const blob = await writeRpmWorkbook({
				mapelNama,
				kelas: kelasAktif?.nama ?? '',
				lingkupMateri: lingkupMateri.trim(),
				capaianPembelajaran: capaianPembelajaran.trim(),
				karakteristik: generated?.karakteristik ?? karakteristikInput,
				model: payload?.model ?? '',
				lintasDisiplinIlmu: payload?.lintasDisiplinIlmu ?? '',
				kemitraanPembelajaran: payload?.kemitraanPembelajaran ?? '',
				lingkunganPembelajaran: payload?.lingkunganPembelajaran ?? '',
				pemanfaatanDigital: payload?.pemanfaatanDigital ?? '',
				kegiatanAwal: payload?.kegiatanAwal ?? '',
				memahami: payload?.memahami ?? '',
				mengaplikasi: payload?.mengaplikasi ?? '',
				merefleksi: payload?.merefleksi ?? '',
				penutup: payload?.penutup ?? '',
				tujuanPembelajaran: payload?.tujuanPembelajaran ?? selectedTps.map((tp) => tp.deskripsi),
				asesmen: payload?.asesmen ?? [],
				dimensiProfilLulusan: profilLulusanLabels,
				lampiran
			});
			const url = URL.createObjectURL(blob);
			const link = document.createElement('a');
			link.href = url;
			link.download = 'rpm.xlsx';
			link.click();
			window.setTimeout(() => URL.revokeObjectURL(url), 1000);
			toast('Berkas Excel RPM diunduh.', 'success');
		} catch (error) {
			importError =
				error instanceof Error && error.message.startsWith('Ada isian')
					? error.message
					: 'Excel gagal dibuat. Coba unduh lagi.';
		} finally {
			writingExcel = false;
		}
	}

	function applyRpmContent(g: Record<string, unknown>): boolean {
		if (typeof g.model !== 'string' || typeof g.kegiatanAwal !== 'string') return false;

		const next: Generated = {
			karakteristik: strOrEmpty(g.karakteristik),
			model: strOrEmpty(g.model),
			lintasDisiplinIlmu: strOrEmpty(g.lintasDisiplinIlmu),
			kemitraanPembelajaran: strOrEmpty(g.kemitraanPembelajaran),
			lingkunganPembelajaran: strOrEmpty(g.lingkunganPembelajaran),
			pemanfaatanDigital: strOrEmpty(g.pemanfaatanDigital),
			kegiatanAwal: strOrEmpty(g.kegiatanAwal),
			memahami: strOrEmpty(g.memahami),
			mengaplikasi: strOrEmpty(g.mengaplikasi),
			merefleksi: strOrEmpty(g.merefleksi),
			penutup: strOrEmpty(g.penutup),
			asesmen: Array.isArray(g.asesmen) ? (g.asesmen as unknown[]).map(String).filter(Boolean) : [],
			tujuanPembelajaran: Array.isArray(g.tujuanPembelajaran)
				? (g.tujuanPembelajaran as unknown[]).map(String).filter(Boolean)
				: []
		};
		generated = next;

		// Pulihkan input terkait (agar preview & cetak konsisten).
		lingkupMateri = strOrEmpty(g.lingkupMateri);
		capaianPembelajaran = strOrEmpty(g.capaianPembelajaran);
		karakteristikInput = strOrEmpty(g.karakteristik);

		const mapelNama = strOrEmpty(g.mapelNama);
		const agamaMatch = agamaOptions.find((o) => o.nama === mapelNama);
		if (mapelNama) {
			const match = data.mapelList.find((m) => m.nama === mapelNama);
			if (match) {
				mapelId = match.id;
				agamaKey = agamaMatch?.key ?? '';
			} else {
				const family =
					agamaMatch &&
					data.mapelList.find((m) =>
						/^pendidikan (agama|kepercayaan) dan budi pekerti/i.test(m.nama)
					);
				mapelId = family?.id ?? 0;
				agamaKey = family ? agamaMatch.key : '';
			}
		}

		const labelToKey = new Map<string, string>();
		for (const [key, label] of Object.entries(profilPelajarPancasilaDimensionLabelByKey)) {
			labelToKey.set(label, key);
		}
		const dims = Array.isArray(g.dimensiProfilLulusan)
			? (g.dimensiProfilLulusan as unknown[]).map(String)
			: [];
		profilLulusan = dims
			.map((l) => (labelToKey.get(l) ?? '') as DimensiProfilLulusanKey)
			.filter(Boolean);

		const tps = Array.isArray(g.tujuanPembelajaran)
			? (g.tujuanPembelajaran as unknown[]).map(String)
			: [];
		tpIds = tps
			.map((d) => kelasTps.find((tp) => tp.deskripsi === d)?.id)
			.filter((id): id is number => typeof id === 'number');

		return true;
	}

	function saveDraft() {
		if (!data.draftKey) return;
		draftError = '';
		try {
			localStorage.setItem(data.draftKey, JSON.stringify({ ...draftData, step }));
			savedDraft = draftSnapshot;
			toast('Draf RPM tersimpan.', 'success');
		} catch {
			draftError = 'Draf tidak tersimpan. Gunakan Unduh Excel untuk menyimpan salinan.';
		}
	}

	function restoreDraft() {
		if (!data.draftKey) return;
		try {
			const raw = localStorage.getItem(data.draftKey);
			if (!raw) return;
			const draf = asRecord(JSON.parse(raw));
			if (draf.generated) applyRpmContent(asRecord(draf.generated));
			const match = data.mapelList.find((item) => item.id === draf.mapelId);
			mapelId = match?.id ?? 0;
			agamaKey =
				match && agamaOptions.some((item) => item.key === draf.agamaKey)
					? strOrEmpty(draf.agamaKey)
					: '';
			lingkupMateri = strOrEmpty(draf.lingkupMateri);
			capaianPembelajaran = strOrEmpty(draf.capaianPembelajaran);
			karakteristikInput = strOrEmpty(draf.karakteristikInput);
			inputCustom = strOrEmpty(draf.inputCustom);
			lampiranCustom = strOrEmpty(draf.lampiranCustom);
			const dimensi = Array.isArray(draf.profilLulusan) ? draf.profilLulusan : [];
			profilLulusan = DIMENSI_PROFIL_LULUSAN_OPTIONS.filter((item) =>
				dimensi.includes(item.key)
			).map((item) => item.key);
			const tujuan = Array.isArray(draf.tpIds) ? draf.tpIds : [];
			tpIds = kelasTps.filter((item) => tujuan.includes(item.id)).map((item) => item.id);
			lampiran = readLampiran(asRecord(draf.lampiran));
			if (generated && (draf.step === 'rpm' || draf.step === 'lampiran')) step = draf.step;
			savedDraft = draftSnapshot;
		} catch {
			draftError = 'Draf di browser ini tidak bisa dibuka.';
		}
	}

	const inputClass =
		'w-full min-w-0 rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-base text-slate-950 outline-offset-2 focus-visible:outline-2 focus-visible:outline-blue-600 disabled:opacity-60 sm:text-sm dark:border-zinc-600 dark:bg-zinc-950 dark:text-zinc-100 dark:focus-visible:outline-blue-400';
	const labelClass = 'block space-y-1.5 text-sm font-semibold text-slate-800 dark:text-zinc-100';
	const buttonClass =
		'inline-flex min-h-11 items-center justify-center gap-2 rounded-lg px-3.5 text-sm font-semibold outline-offset-2 transition-colors focus-visible:outline-2 focus-visible:outline-blue-600 disabled:cursor-not-allowed disabled:opacity-50 motion-reduce:transition-none';
	const primaryButton = `${buttonClass} bg-blue-700 text-white hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500`;
	const secondaryButton = `${buttonClass} border border-slate-300 bg-white text-slate-800 hover:bg-slate-50 dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800`;
</script>

<svelte:head>
	<title>Rencana Pembelajaran Mendalam</title>
</svelte:head>

{#snippet dimensionChoices()}
	<fieldset>
		<legend class="text-sm font-semibold">Dimensi profil lulusan</legend>
		<div class="mt-2 grid gap-x-4 sm:grid-cols-2">
			{#each DIMENSI_PROFIL_LULUSAN_OPTIONS as option (option.key)}
				<label class="flex min-h-11 cursor-pointer items-center gap-2.5 text-sm">
					<input
						type="checkbox"
						class="checkbox checkbox-primary checkbox-sm"
						checked={profilLulusan.includes(option.key)}
						onchange={(event) => toggleDimensi(option.key, event.currentTarget.checked)}
					/>
					<span>{option.label}</span>
				</label>
			{/each}
		</div>
	</fieldset>
{/snippet}

{#snippet textField(label: string, key: StringFieldKey, rows = 3)}
	<label class={labelClass}>
		<span>{label}</span>
		<textarea
			class={inputClass}
			{rows}
			value={generated?.[key] ?? ''}
			oninput={(event) => updateGenerated(key, event.currentTarget.value)}></textarea>
	</label>
{/snippet}

{#snippet assessmentEditor(title: string, assessment: AsesmenLampiran)}
	<div class="space-y-4 py-5">
		<h3 class="text-base font-semibold">{title}</h3>
		<label class={labelClass}>
			<span>Teknik dan pelaksanaan</span>
			<textarea class={inputClass} rows="3" bind:value={assessment.uraian}></textarea>
		</label>
		<label class={labelClass}>
			<span>Instrumen asesmen</span>
			<textarea class={inputClass} rows="5" bind:value={assessment.instrumen}></textarea>
		</label>
		<details class="rounded-lg border border-slate-200 dark:border-zinc-700">
			<summary class="cursor-pointer px-3 py-3 text-sm font-semibold"
				>Rubrik {assessment.rubrik.length ? `(${assessment.rubrik.length} aspek)` : ''}</summary
			>
			<div class="space-y-3 px-3 pb-3">
				{#each assessment.rubrik as row, index (row)}
					<fieldset
						class="grid gap-3 border-t border-slate-200 pt-3 sm:grid-cols-2 dark:border-zinc-700"
					>
						<legend class="pr-2 text-sm font-semibold">Aspek {index + 1}</legend>
						<label class={labelClass}
							>Aspek <input class={inputClass} bind:value={row.aspek} /></label
						>
						<label class={labelClass}
							>Indikator <input class={inputClass} bind:value={row.indikator} /></label
						>
						<label class={labelClass}>Skor <input class={inputClass} bind:value={row.skor} /></label
						>
						<label class={labelClass}
							>Kriteria <input class={inputClass} bind:value={row.kriteria} /></label
						>
						<button
							class={`${buttonClass} w-fit text-red-700 dark:text-red-300`}
							type="button"
							onclick={() => assessment.rubrik.splice(index, 1)}>Hapus aspek</button
						>
					</fieldset>
				{/each}
				<button
					class={secondaryButton}
					type="button"
					onclick={() =>
						assessment.rubrik.push({ aspek: '', indikator: '', skor: '', kriteria: '' })}
					>Tambah aspek</button
				>
			</div>
		</details>
	</div>
{/snippet}

<div class="mx-auto max-w-6xl space-y-4 text-slate-900 dark:text-zinc-100">
	<header
		class="overflow-hidden rounded-2xl border border-blue-100 bg-white dark:border-zinc-700 dark:bg-zinc-900"
	>
		<div class="flex flex-wrap items-start justify-between gap-4 px-4 py-5 sm:px-6 sm:py-6">
			<div class="min-w-0">
				<h1
					class="max-w-3xl text-2xl font-bold tracking-tight text-slate-950 sm:text-3xl dark:text-white"
				>
					Rencana Pembelajaran Mendalam
				</h1>
				{#if kelasAktif}
					<p class="mt-2 text-sm text-slate-600 dark:text-zinc-300">
						Kelas {kelasAktif.nama}{kelasAktif.fase
							? ` · ${kelasAktif.fase}`
							: ''}{kelasAktifJurusan ? ` · ${kelasAktifJurusan}` : ''}
					</p>
				{/if}
			</div>
			<div class="flex flex-wrap gap-2">
				<input
					bind:this={backupInput}
					type="file"
					accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
					onchange={handleImportFile}
					hidden
				/>
				<button
					type="button"
					class={secondaryButton}
					onclick={() => backupInput?.click()}
					disabled={readingExcel || generating || lampiranGenerating}
				>
					<Icon name="import" class="h-4 w-4" />{readingExcel ? 'Membuka Excel…' : 'Buka Excel'}
				</button>
				<button
					type="button"
					class={secondaryButton}
					onclick={handleDownloadExcel}
					disabled={writingExcel || !kelasAktif}
				>
					<Icon name="download" class="h-4 w-4" />{writingExcel
						? 'Menyiapkan Excel…'
						: 'Unduh Excel'}
				</button>
			</div>
		</div>
		<nav
			class="grid grid-cols-3 border-t border-slate-200 px-2 sm:px-4 dark:border-zinc-700"
			aria-label="Bagian RPM"
		>
			{#each steps as item (item.id)}
				<button
					type="button"
					class="min-h-12 border-b-2 px-2 text-center text-sm font-semibold focus-visible:outline-2 focus-visible:outline-offset-[-3px] focus-visible:outline-blue-600 disabled:cursor-not-allowed disabled:opacity-50 {step ===
					item.id
						? 'border-blue-600 bg-blue-50 text-blue-800 dark:border-blue-400 dark:bg-blue-950/50 dark:text-blue-200'
						: 'border-transparent text-slate-600 hover:bg-slate-50 dark:text-zinc-300 dark:hover:bg-zinc-800'}"
					aria-current={step === item.id ? 'step' : undefined}
					disabled={(item.id !== 'persiapan' && !generated) || generating}
					onclick={() => showStep(item.id)}>{item.label}</button
				>
			{/each}
		</nav>
	</header>

	{#if importError || draftError}
		<p
			role="alert"
			class="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900 dark:border-red-900 dark:bg-red-950/40 dark:text-red-200"
		>
			{importError || draftError}
		</p>
	{/if}

	<div class="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(15rem,19rem)]">
		<section
			class="min-w-0 rounded-2xl border border-slate-200 bg-white p-4 sm:p-6 dark:border-zinc-700 dark:bg-zinc-900"
			aria-labelledby="rpm-step-title"
		>
			{#if step === 'persiapan'}
				<h2
					id="rpm-step-title"
					bind:this={stepHeading}
					tabindex="-1"
					class="scroll-mt-20 text-xl font-bold"
				>
					Persiapan
				</h2>
				<div class="mt-5 space-y-5">
					<div class="grid gap-4 sm:grid-cols-2">
						<label class={labelClass}>
							<span>Mata pelajaran</span>
							<select
								class={inputClass}
								value={mapelId}
								onchange={handleMapelChange}
								disabled={!data.mapelList.length}
							>
								<option value={0}
									>{data.mapelList.length
										? 'Pilih mata pelajaran'
										: 'Belum ada mata pelajaran'}</option
								>
								{#each data.mapelList as mapel (mapel.id)}<option value={mapel.id}
										>{mapel.nama}</option
									>{/each}
							</select>
						</label>
						{#if showAgamaSelect}
							<label class={labelClass}>
								<span>Agama</span>
								<select
									class={inputClass}
									bind:value={agamaKey}
									onchange={() => {
										lingkupMateri = '';
										tpIds = [];
									}}
								>
									<option value="">Pilih agama</option>
									{#each agamaOptions as option (option.key)}<option value={option.key}
											>{option.label}</option
										>{/each}
								</select>
							</label>
						{/if}
						<label class={labelClass}>
							<span>Lingkup materi</span>
							<input
								class={inputClass}
								value={lingkupMateri}
								oninput={handleLingkupChange}
								list="rpm-lingkup"
								disabled={!mapelId}
								placeholder="Pilih atau ketik materi"
							/>
							<datalist id="rpm-lingkup">
								{#each lingkupOptions as option (option)}<option value={option}></option>{/each}
							</datalist>
						</label>
					</div>
					{#if tpOptions.length && lingkupMateri.trim()}
						<fieldset>
							<legend class="text-sm font-semibold">Tujuan dari daftar sekolah</legend>
							<div
								class="mt-2 max-h-56 overflow-y-auto rounded-lg border border-slate-200 px-3 py-1 dark:border-zinc-700"
							>
								{#each tpOptions as tp (tp.id)}
									<label class="flex min-h-11 cursor-pointer items-center gap-2.5 text-sm">
										<input
											class="checkbox checkbox-primary checkbox-sm"
											type="checkbox"
											checked={tpIds.includes(tp.id)}
											onchange={(event) => toggleTp(tp.id, event.currentTarget.checked)}
										/>
										<span>{tp.deskripsi}</span>
									</label>
								{/each}
							</div>
						</fieldset>
					{/if}
					<details class="rounded-lg border border-slate-200 dark:border-zinc-700">
						<summary class="cursor-pointer px-3 py-3 text-sm font-semibold">
							Dimensi profil lulusan{profilLulusan.length
								? ` · ${profilLulusan.length} dipilih`
								: ''}
						</summary>
						<div class="px-3 pb-3">{@render dimensionChoices()}</div>
					</details>
					<details class="rounded-lg border border-slate-200 dark:border-zinc-700">
						<summary class="cursor-pointer px-3 py-3 text-sm font-semibold"
							>Capaian, karakteristik murid, dan arahan AI</summary
						>
						<div class="space-y-4 px-3 pb-4">
							<label class={labelClass}
								>Capaian pembelajaran <textarea
									class={inputClass}
									rows="4"
									bind:value={capaianPembelajaran}></textarea></label
							>
							<p class="text-sm text-slate-600 dark:text-zinc-300">
								{#if isAgamaFamily}
									<a
										class="underline underline-offset-2"
										href="https://drive.google.com/file/d/1kZnNYVitjQQqHtqVHGhuiMTdNFDqF3v1/view"
										target="_blank"
										rel="noreferrer">Referensi capaian pembelajaran agama</a
									>
								{:else}
									<a
										class="underline underline-offset-2"
										href="https://uploads.belajar.id/document/files/Kepka_BSKAP_No_01k17e8396ajn15j3hcw0k773b.pdf"
										target="_blank"
										rel="noreferrer">Referensi capaian pembelajaran</a
									>
								{/if}
							</p>
							<label class={labelClass}
								>Karakteristik murid <textarea
									class={inputClass}
									rows="3"
									bind:value={karakteristikInput}></textarea></label
							>
							<label class={labelClass}
								>Arahan untuk AI <textarea class={inputClass} rows="3" bind:value={inputCustom}
								></textarea></label
							>
						</div>
					</details>
					{#if errorMessage}<p
							role="alert"
							class="text-sm font-medium text-red-700 dark:text-red-300"
						>
							{errorMessage}
						</p>{/if}
					<div
						class="grid gap-2 border-t border-slate-200 pt-4 sm:flex sm:flex-wrap dark:border-zinc-700"
					>
						<button
							type="button"
							class={primaryButton}
							onclick={startWriting}
							disabled={generating || !!preparationError}
							>{generated ? 'Lanjut menyunting' : 'Tulis RPM'}</button
						>
						<button
							type="button"
							class={secondaryButton}
							onclick={handleGenerate}
							disabled={generating || !canGenerate}
							title={generateTitle}
						>
							<Icon name="sparkles" class="h-4 w-4" />{generating
								? 'Menyusun draf…'
								: 'Buat draf dengan AI'}
						</button>
					</div>
					{#if preparationError || (aiStatus === 'ready' && !profilLulusan.length)}
						<p class="text-sm text-slate-600 dark:text-zinc-300">
							{preparationError || 'Pilih minimal satu dimensi untuk membuat draf dengan AI.'}
						</p>
					{/if}
				</div>
			{:else if step === 'rpm' && generated}
				<h2
					id="rpm-step-title"
					bind:this={stepHeading}
					tabindex="-1"
					class="scroll-mt-20 text-xl font-bold"
				>
					Isi RPM
				</h2>
				<div class="mt-4 divide-y divide-slate-200 dark:divide-zinc-700">
					<details open>
						<summary class="cursor-pointer py-3 text-base font-semibold"
							>Identifikasi dan tujuan</summary
						>
						<div class="space-y-4 pb-5">
							{@render textField('Karakteristik murid', 'karakteristik')}
							<label class={labelClass}
								>Capaian pembelajaran <textarea
									class={inputClass}
									rows="3"
									bind:value={capaianPembelajaran}></textarea></label
							>
							<label class={labelClass}
								>Tujuan pembelajaran <span
									class="block text-sm font-normal text-slate-600 dark:text-zinc-300"
									>Tulis satu tujuan per baris.</span
								>
								<textarea
									class={inputClass}
									rows="4"
									value={generated.tujuanPembelajaran.join('\n')}
									oninput={(event) =>
										updateGenerated('tujuanPembelajaran', event.currentTarget.value.split('\n'))}
								></textarea>
							</label>
							{@render dimensionChoices()}
						</div>
					</details>
					<details>
						<summary class="cursor-pointer py-3 text-base font-semibold"
							>Desain pembelajaran</summary
						>
						<div class="space-y-4 pb-5">
							{@render textField('Model dan strategi', 'model', 4)}
							{@render textField('Lintas disiplin ilmu', 'lintasDisiplinIlmu')}
							{@render textField('Kemitraan pembelajaran', 'kemitraanPembelajaran')}
							{@render textField('Lingkungan pembelajaran', 'lingkunganPembelajaran')}
							{@render textField('Pemanfaatan digital', 'pemanfaatanDigital')}
						</div>
					</details>
					<details>
						<summary class="cursor-pointer py-3 text-base font-semibold">Pengalaman belajar</summary
						>
						<div class="space-y-4 pb-5">
							{@render textField('Kegiatan awal', 'kegiatanAwal', 4)}
							{@render textField('Memahami', 'memahami', 4)}
							{@render textField('Mengaplikasi', 'mengaplikasi', 4)}
							{@render textField('Merefleksi', 'merefleksi', 4)}
							{@render textField('Penutup', 'penutup', 4)}
						</div>
					</details>
					<details>
						<summary class="cursor-pointer py-3 text-base font-semibold"
							>Asesmen pembelajaran</summary
						>
						<div class="space-y-4 pb-5">
							{#each generated.asesmen as asesmen, index (index)}
								<label class={labelClass}>
									<span>Asesmen {index + 1}</span>
									<textarea
										class={inputClass}
										rows="4"
										value={asesmen}
										oninput={(event) => {
											const next = [...(generated?.asesmen ?? [])];
											next[index] = event.currentTarget.value;
											updateGenerated('asesmen', next);
										}}></textarea>
								</label>
							{/each}
							<button
								class={secondaryButton}
								type="button"
								onclick={() => updateGenerated('asesmen', [...(generated?.asesmen ?? []), ''])}
								>Tambah asesmen</button
							>
						</div>
					</details>
				</div>
			{:else if step === 'lampiran' && generated}
				<h2
					id="rpm-step-title"
					bind:this={stepHeading}
					tabindex="-1"
					class="scroll-mt-20 text-xl font-bold"
				>
					Lampiran
				</h2>
				{#if !lampiran}
					<p class="mt-2 text-sm text-slate-600 dark:text-zinc-300">
						Tambahkan penilaian formatif, sumatif, rubrik, dan lembar kerja murid.
					</p>
				{/if}
				<div class="mt-5 space-y-4">
					{#if aiStatus === 'ready' && !lampiran}
						<label class={labelClass}
							>Arahan untuk AI (opsional) <textarea
								class={inputClass}
								rows="2"
								bind:value={lampiranCustom}></textarea></label
						>
					{/if}
					{#if lampiranError}<p
							role="alert"
							class="text-sm font-medium text-red-700 dark:text-red-300"
						>
							{lampiranError}
						</p>{/if}
					{#if lampiran}
						<div class="divide-y divide-slate-200 dark:divide-zinc-700">
							{@render assessmentEditor('Penilaian formatif', lampiran.formatif)}
							{@render assessmentEditor('Penilaian sumatif', lampiran.sumatif)}
							<label class={`${labelClass} pt-4`}
								>Lembar kerja murid <textarea class={inputClass} rows="6" bind:value={lampiran.lkpd}
								></textarea></label
							>
						</div>
					{:else}
						<div class="grid gap-2 sm:flex sm:flex-wrap">
							<button
								class={primaryButton}
								type="button"
								onclick={() => (lampiran = emptyLampiran())}
								disabled={lampiranGenerating}>Tulis lampiran</button
							>
							{#if aiStatus === 'ready'}
								<button
									class={secondaryButton}
									type="button"
									onclick={handleGenerateLampiran}
									disabled={lampiranGenerating || !!preparationError}
								>
									<Icon name="sparkles" class="h-4 w-4" />{lampiranGenerating
										? 'Menyusun lampiran…'
										: 'Buat lampiran dengan AI'}
								</button>
							{/if}
						</div>
					{/if}
				</div>
			{/if}
		</section>

		<aside
			class="min-w-0 space-y-4 rounded-2xl border border-slate-200 bg-white p-4 lg:sticky lg:top-20 dark:border-zinc-700 dark:bg-zinc-900"
			aria-label="Simpan dan cetak RPM"
		>
			<div class="space-y-1">
				<h2 class="text-base font-bold">{mapelNama || 'Dokumen RPM'}</h2>
				{#if lingkupMateri}<p class="break-words text-sm text-slate-600 dark:text-zinc-300">
						{lingkupMateri}
					</p>{/if}
			</div>
			{#if aiStatus === 'unconfigured' && step === 'persiapan'}
				<p
					class="border-t border-slate-200 pt-3 text-sm text-slate-600 dark:border-zinc-700 dark:text-zinc-300"
				>
					{#if isAdminUserState}
						AI belum disiapkan. <a
							class="font-semibold underline underline-offset-2"
							href={`${resolve('/pengaturan')}#ai-key`}>Buka pengaturan AI</a
						>.
					{:else}
						AI belum tersedia untuk akun ini. RPM bisa ditulis langsung pada formulir.
					{/if}
				</p>
			{/if}
			{#if data.draftKey}
				<div class="space-y-2 border-t border-slate-200 pt-3 dark:border-zinc-700">
					<button type="button" class={`${secondaryButton} w-full`} onclick={saveDraft}>
						<Icon name="save" class="h-4 w-4" />Simpan draf
					</button>
					<p class="min-h-5 text-sm text-slate-600 dark:text-zinc-300" role="status">
						{draftChanged
							? 'Ada perubahan yang belum disimpan.'
							: savedDraft
								? 'Draf tersimpan di browser ini.'
								: 'Satu draf per kelas di browser ini.'}
					</p>
				</div>
			{/if}
			{#if generated}
				<div class="space-y-2 border-t border-slate-200 pt-3 dark:border-zinc-700">
					{#if errorMessage && step !== 'persiapan'}<p
							role="alert"
							class="text-sm text-red-700 dark:text-red-300"
						>
							{errorMessage}
						</p>{/if}
					{#if preparationError}<p class="text-sm text-slate-600 dark:text-zinc-300">
							{preparationError} Lengkapi di bagian Persiapan sebelum mencetak.
						</p>{/if}
					<button
						type="button"
						class={`${primaryButton} w-full`}
						onclick={handlePrintPdf}
						disabled={printing || combiningPdf || !!preparationError}
					>
						<Icon name="print" class="h-4 w-4" />{printing
							? 'Menyiapkan PDF…'
							: 'Pratinjau PDF RPM'}
					</button>
					{#if lampiran}
						<button
							type="button"
							class={`${secondaryButton} w-full`}
							onclick={handleLampiranPdf}
							disabled={printing || combiningPdf || !!preparationError}
							>Pratinjau PDF lampiran</button
						>
						<button
							type="button"
							class={`${secondaryButton} w-full`}
							onclick={handleCombinePdf}
							disabled={printing || combiningPdf || !!preparationError}
						>
							{combiningPdf ? 'Menggabungkan PDF…' : 'Unduh PDF gabungan'}
						</button>
					{/if}
				</div>
			{/if}
		</aside>
	</div>
</div>

<PdfPreviewModal
	{pdfUrl}
	{pdfTitle}
	bind:open={pdfOpen}
	onDownload={handlePdfDownload}
	onClose={handlePdfClose}
/>
