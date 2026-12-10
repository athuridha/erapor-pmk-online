<script lang="ts">
	import { page } from '$app/state';
	import PreviewHeader from '$lib/components/cetak/PreviewHeader.svelte';
	import DocumentMuridSelector from '$lib/components/cetak/DocumentMuridSelector.svelte';
	import { toast } from '$lib/components/toast.svelte';
	import { DEFAULT_RAPOR_CRITERIA, type RaporPeriode } from '$lib/rapor-params';

	type DocumentType =
		| 'cover'
		| 'biodata'
		| 'rapor'
		| 'daftar-hadir-rapor'
		| 'rapor-pkl'
		| 'rapor-p5'
		| 'rapor-program-unggulan'
		| 'piagam'
		| 'buku-induk'
		| 'transkrip-nilai'
		| 'jurnal-mengajar'
		| 'buku-tamu';
	type MuridData = {
		id: number;
		nama: string;
		nis?: string | null;
		nisn?: string | null;
		pklKelompokId?: number;
		p5ProjekIds?: number[];
		programUnggulanIds?: number[];
	};

	let { data } = $props();

	const userType = $derived((page.data.user as { type?: string } | null)?.type);
	const activeModul = $derived(
		(page.data as { activeModul?: 'admin' | 'wali_kelas' | 'guru' } | null)?.activeModul ??
			(userType === 'user' ? 'guru' : userType === 'wali_kelas' ? 'wali_kelas' : 'admin')
	);

	const documentOptions = $derived.by<Array<{ value: DocumentType; label: string }>>(() => {
		const all: Array<{ value: DocumentType; label: string }> = [
			{ value: 'cover', label: 'Cover' },
			{ value: 'biodata', label: 'Biodata' },
			{ value: 'rapor', label: 'Rapor' },
			{ value: 'daftar-hadir-rapor', label: 'Daftar Hadir Pengambilan Rapor' },
			{ value: 'rapor-pkl', label: 'Rapor PKL' },
			{ value: 'rapor-p5', label: 'Rapor P5' },
			{ value: 'rapor-program-unggulan', label: 'Rapor Program Unggulan' },
			{ value: 'piagam', label: 'Piagam' },
			{ value: 'buku-induk', label: 'Buku Induk' },
			{ value: 'transkrip-nilai', label: 'Transkrip Nilai' },
			{ value: 'jurnal-mengajar', label: 'Jurnal Mengajar' },
			{ value: 'buku-tamu', label: 'Buku Tamu' }
		];
		if (activeModul === 'guru' || (userType === 'user' && activeModul !== 'wali_kelas')) {
			const hasPu = (data.programUnggulanList ?? []).length > 0;
			return all.filter(
				(o) => o.value === 'jurnal-mengajar' || (hasPu && o.value === 'rapor-program-unggulan')
			);
		}
		if (activeModul === 'wali_kelas' || (userType !== 'admin' && userType !== 'kepala_sekolah')) {
			return all.filter((o) => o.value !== 'buku-tamu');
		}
		return all;
	});

	let selectedDocument = $state<DocumentType | ''>('');

	$effect(() => {
		if (selectedDocument && !documentOptions.some((option) => option.value === selectedDocument)) {
			selectedDocument = '';
		}
	});
	let selectedRaporPeriode = $state<RaporPeriode | ''>('');
	let daftarHadirPeriode = $state<'ras' | 'rts'>('ras');
	let daftarHadirTanggal = $state('');
	let daftarHadirIsiOrtu = $state<'0' | '1'>('0');
	let selectedTranskripMode = $state<'ringkas' | 'rinci'>('ringkas');
	let nomorTranskrip = $state('');
	let tanggalTranskrip = $state('');
	let selectedPklKelompokId = $state('');
	let selectedP5ProjekId = $state('');
	let selectedProgramUnggulanId = $state('');
	let selectedTemplate = $state<'1' | '2'>('1');
	let searchTerm = $state('');
	let showBgLogo = $state(true);
	// svelte-ignore state_referenced_locally
	let showPkl = $state<boolean>(data.defaultShowPkl ?? true);
	let downloadLoading = $state(false);

	// show TP listing: 'compact' | 'full-desc'
	let fullTP = $state<'compact' | 'full-desc'>('compact');

	let kritCukup = $state<number>(DEFAULT_RAPOR_CRITERIA.kritCukup);
	let kritBaik = $state<number>(DEFAULT_RAPOR_CRITERIA.kritBaik);
	let kriteriaVersion = $state(0);

	const aktifKelasId = $derived(data.kelasId ? Number(data.kelasId) : null);

	$effect(() => {
		const kelasId = aktifKelasId;
		const version = kriteriaVersion;
		let cancelled = false;
		fetch(`/api/sekolah/rapor-kriteria${kelasId ? `?kelas_id=${kelasId}` : ''}`)
			.then(async (res) => {
				if (!res.ok) return null;
				return await res.json();
			})
			.then((json) => {
				if (cancelled || !json) return;
				if (version !== kriteriaVersion) return;
				const lc = json?.cukup;
				const lb = json?.baik;
				if (lc !== undefined && !Number.isNaN(Number(lc))) kritCukup = Number(lc);
				if (lb !== undefined && !Number.isNaN(Number(lb))) kritBaik = Number(lb);
			})
			.catch(() => {
				// ignore
			});
		return () => {
			cancelled = true;
		};
	});

	// Jurnal mengajar date range & subject filter
	let jurnalTanggalMulai = $state('');
	let jurnalTanggalSelesai = $state('');
	let jurnalMapelId = $state('');

	const daftarMapelJurnal = $derived(data.daftarMapelJurnal ?? []);

	$effect(() => {
		if (jurnalMapelId && !daftarMapelJurnal.some((m) => String(m.id) === jurnalMapelId)) {
			jurnalMapelId = '';
		}
	});

	// Buku tamu date range
	let bukuTamuTanggalMulai = $state('');
	let bukuTamuTanggalSelesai = $state('');

	$effect(() => {
		jurnalTanggalMulai = data.tanggalMasuk || '';
		jurnalTanggalSelesai = data.tanggalBagiRaport || '';
		bukuTamuTanggalMulai = data.tanggalMasuk || '';
		bukuTamuTanggalSelesai = data.tanggalBagiRaport || '';
		daftarHadirTanggal = data.tanggalBagiRaport || '';
	});
	const isJurnalMengajar = $derived(selectedDocument === 'jurnal-mengajar');
	const isBukuTamu = $derived(selectedDocument === 'buku-tamu');
	const isPiagamSelected = $derived(selectedDocument === 'piagam');

	const academicContext = $derived(data.academicContext ?? null);
	const kelasAktif = $derived(page.data.kelasAktif ?? null);
	const kelasAktifLabel = $derived.by(() => {
		if (!kelasAktif) return null;
		return kelasAktif.fase ? `${kelasAktif.nama} - ${kelasAktif.fase}` : kelasAktif.nama;
	});

	const pklKelompokList = $derived(data.pklKelompokList ?? []);
	const pklKelompokOptions = $derived(
		pklKelompokList.map((k) => ({
			id: k.id,
			label: `${k.nama}${k.perusahaan ? ` - ${k.perusahaan}` : ''}${!data.kelasId && k.kelasNama ? ` (${k.kelasNama})` : ''}`
		}))
	);
	const p5ProjekList = $derived(data.p5ProjekList ?? []);
	const p5ProjekOptions = $derived(
		p5ProjekList.map((p) => ({
			id: p.id,
			label: `${p.judul}${p.tema ? ` (${p.tema})` : ''}${!data.kelasId && p.kelasNama ? ` - ${p.kelasNama}` : ''}`
		}))
	);
	const programUnggulanList = $derived(data.programUnggulanList ?? []);
	const programUnggulanOptions = $derived(
		programUnggulanList.map((p) => ({
			id: p.id,
			label: `${p.nama}${p.guruNama ? ` (${p.guruNama})` : ''}`
		}))
	);

	let appliedQueryKey = '';
	$effect(() => {
		const search = page.url.search;
		if (search === appliedQueryKey) return;
		appliedQueryKey = search;
		const docParam = page.url.searchParams.get('doc') as DocumentType | null;
		if (docParam && documentOptions.some((o) => o.value === docParam)) {
			selectedDocument = docParam;
		}
		const kelompokParam = page.url.searchParams.get('kelompok');
		if (kelompokParam && pklKelompokList.some((k) => String(k.id) === kelompokParam)) {
			selectedPklKelompokId = kelompokParam;
		}
		const programParam = page.url.searchParams.get('program');
		if (programParam && programUnggulanList.some((p) => String(p.id) === programParam)) {
			selectedProgramUnggulanId = programParam;
		}
	});

	const piagamRankingOptions = $derived(data.piagamRankingOptions ?? []);
	const hasPiagamRankingOptions = $derived(piagamRankingOptions.length > 0);
	const baseDaftarMurid = $derived(data.daftarMurid ?? []);
	const daftarMurid = $derived.by<MuridData[]>(() => {
		if (selectedDocument === 'rapor-pkl') {
			const groups = selectedPklKelompokId
				? pklKelompokList.filter((k) => String(k.id) === selectedPklKelompokId)
				: pklKelompokList;
			const rows: MuridData[] = [];
			for (const g of groups) {
				for (const a of g.anggota) {
					rows.push({
						id: a.muridId,
						nama: a.nama,
						nis: a.nis,
						nisn: a.nisn,
						pklKelompokId: g.id
					});
				}
			}
			return rows.sort((a, b) => a.nama.localeCompare(b.nama, 'id'));
		}
		if (selectedDocument === 'rapor-p5') {
			const projects = selectedP5ProjekId
				? p5ProjekList.filter((p) => String(p.id) === selectedP5ProjekId)
				: p5ProjekList;
			const byMurid = new Map<number, MuridData & { p5ProjekIds: number[] }>();
			for (const p of projects) {
				for (const a of p.anggota) {
					const existing = byMurid.get(a.muridId);
					if (existing) {
						if (!existing.p5ProjekIds.includes(p.id)) existing.p5ProjekIds.push(p.id);
					} else {
						byMurid.set(a.muridId, {
							id: a.muridId,
							nama: a.nama,
							nis: a.nis,
							nisn: a.nisn,
							p5ProjekIds: [p.id]
						});
					}
				}
			}
			return [...byMurid.values()].sort((a, b) => a.nama.localeCompare(b.nama, 'id'));
		}
		if (selectedDocument === 'rapor-program-unggulan') {
			const programs = selectedProgramUnggulanId
				? programUnggulanList.filter((p) => String(p.id) === selectedProgramUnggulanId)
				: programUnggulanList;
			const byMurid = new Map<number, MuridData & { programUnggulanIds: number[] }>();
			for (const prog of programs) {
				for (const a of prog.anggota) {
					const existing = byMurid.get(a.muridId);
					if (existing) {
						if (!existing.programUnggulanIds.includes(prog.id)) {
							existing.programUnggulanIds.push(prog.id);
						}
					} else {
						byMurid.set(a.muridId, {
							id: a.muridId,
							nama: a.nama,
							nis: a.nis,
							nisn: a.nisn,
							programUnggulanIds: [prog.id]
						});
					}
				}
			}
			return [...byMurid.values()].sort((a, b) => a.nama.localeCompare(b.nama, 'id'));
		}
		return baseDaftarMurid;
	});
	const muridCount = $derived(daftarMurid.length);
	const hasMurid = $derived(muridCount > 0);

	const hasSelectionOptions = $derived(
		isJurnalMengajar
			? Boolean(jurnalTanggalMulai && jurnalTanggalSelesai)
			: isBukuTamu
				? Boolean(bukuTamuTanggalMulai && bukuTamuTanggalSelesai)
				: isPiagamSelected
					? hasPiagamRankingOptions
					: hasMurid
	);

	const downloadDisabled = $derived(!selectedDocument || !hasSelectionOptions || downloadLoading);

	const selectedDocumentEntry = $derived(
		documentOptions.find((option) => option.value === selectedDocument) ?? null
	);

	const headingTitle = $derived.by(() => {
		const parts: string[] = ['Cetak'];
		const label = selectedDocumentEntry?.label?.trim();
		if (label) parts.push(label);
		return parts.join(' - ');
	});

	function handlePreviewJurnal() {
		if (!isJurnalMengajar) return;
		if (!jurnalTanggalMulai || !jurnalTanggalSelesai) {
			toast('Pilih rentang tanggal terlebih dahulu', 'warning');
			return;
		}
		const params = new URLSearchParams({
			tanggal_mulai: jurnalTanggalMulai,
			tanggal_selesai: jurnalTanggalSelesai
		});
		if (data.kelasId != null && String(data.kelasId).trim() !== '') {
			params.set('kelas_id', String(data.kelasId));
		}
		if (jurnalMapelId) {
			params.set('mapel_id', jurnalMapelId);
		}
		window.open(`/api/pdf/jurnal-mengajar?${params}`, '_blank', 'noopener,noreferrer');
	}

	function handlePreviewBukuTamu() {
		if (!isBukuTamu) return;
		if (!bukuTamuTanggalMulai || !bukuTamuTanggalSelesai) {
			toast('Pilih rentang tanggal terlebih dahulu', 'warning');
			return;
		}
		const params = new URLSearchParams({
			tanggal_mulai: bukuTamuTanggalMulai,
			tanggal_selesai: bukuTamuTanggalSelesai
		});
		window.open(`/api/pdf/buku-tamu?${params}`, '_blank', 'noopener,noreferrer');
	}

	async function handleDownloadBulk() {
		const documentType = selectedDocument;
		if (!documentType) {
			toast('Pilih dokumen terlebih dahulu', 'warning');
			return;
		}

		let muridList: MuridData[];
		if (isPiagamSelected) {
			muridList = piagamRankingOptions.map((option) => ({
				id: option.muridId,
				nama: option.nama,
				nis: null,
				nisn: null
			}));
		} else {
			muridList = daftarMurid;
		}

		if (!muridList.length) {
			const message = isPiagamSelected
				? 'Tidak ada data peringkat piagam untuk kelas ini.'
				: 'Tidak ada murid di kelas ini.';
			toast(message, 'warning');
			return;
		}

		downloadLoading = true;
		try {
			let res: Response;
			if (documentType === 'rapor-pkl') {
				const params = new URLSearchParams();
				if (selectedPklKelompokId) params.set('kelompok', selectedPklKelompokId);
				else params.set('semua', '1');
				if (data.kelasId) params.set('kelas_id', String(data.kelasId));
				params.set('bg_logo', showBgLogo ? '1' : '0');
				res = await fetch(`/cetak/rapor-pkl.pdf?${params.toString()}`);
			} else if (documentType === 'rapor-p5') {
				const selectedP5Ids = (
					selectedP5ProjekId
						? p5ProjekList.filter((p) => String(p.id) === selectedP5ProjekId)
						: p5ProjekList
				).map((p) => p.id);
				if (!selectedP5Ids.length) {
					toast('Belum ada projek P5 untuk kelas ini.', 'warning');
					downloadLoading = false;
					return;
				}
				res = await fetch(`/cetak/rapor-p5.pdf?projek=${selectedP5Ids.join(',')}`);
			} else if (documentType === 'rapor-program-unggulan') {
				const selectedProgramIds = (
					selectedProgramUnggulanId
						? programUnggulanList.filter((p) => String(p.id) === selectedProgramUnggulanId)
						: programUnggulanList
				).map((p) => p.id);
				if (!selectedProgramIds.length) {
					toast('Belum ada Program Unggulan untuk dicetak.', 'warning');
					downloadLoading = false;
					return;
				}
				const params = new URLSearchParams({
					program: selectedProgramIds.join(','),
					bg_logo: showBgLogo ? '1' : '0',
					download: '1'
				});
				if (data.kelasId) params.set('kelas_id', String(data.kelasId));
				res = await fetch(`/cetak/rapor-program-unggulan.pdf?${params.toString()}`);
			} else {
				res = await fetch('/api/pdf/bulk', {
					method: 'POST',
					headers: { 'Content-Type': 'application/json' },
					body: JSON.stringify({
						docType: documentType,
						muridIds: muridList.map((m) => m.id),
						kelasId: data.kelasId ? Number(data.kelasId) : undefined,
						tpMode: fullTP === 'full-desc' ? 'full-desc' : undefined,
						criteria: { kritCukup, kritBaik },
						template: documentType === 'piagam' ? selectedTemplate : undefined,
						docLabel: selectedDocumentEntry?.label ?? documentType,
						kelasLabel: kelasAktifLabel ? kelasAktifLabel.replace(/\s+/g, '') : 'Semua-Kelas',
						bgLogo: showBgLogo,
						showPkl: documentType === 'rapor' ? showPkl : undefined,
						raporPeriode:
							documentType === 'rapor' && selectedRaporPeriode ? selectedRaporPeriode : undefined,
						transkripMode: documentType === 'transkrip-nilai' ? selectedTranskripMode : undefined,
						nomorTranskrip:
							documentType === 'transkrip-nilai' && nomorTranskrip.trim()
								? nomorTranskrip.trim()
								: undefined,
						tanggalTranskrip:
							documentType === 'transkrip-nilai' && tanggalTranskrip.trim()
								? tanggalTranskrip.trim()
								: undefined
					})
				});
			}

			if (!res.ok) {
				const errBody = await res.json().catch(() => ({}));
				throw new Error(errBody?.message || 'Gagal membuat PDF bulk');
			}

			const blob = await res.blob();
			const filename = `${selectedDocumentEntry?.label || documentType}-${kelasAktifLabel ? kelasAktifLabel.replace(/\s+/g, '') : 'Semua-Kelas'}-${muridList.length}murid.pdf`;
			const url = URL.createObjectURL(blob);
			const a = document.createElement('a');
			a.href = url;
			a.download = filename;
			a.click();
			URL.revokeObjectURL(url);

			toast('PDF berhasil dibuat!', 'success');
		} catch (err) {
			console.error('Bulk download error:', err);
			const errorMsg = err instanceof Error ? err.message : 'Gagal membuat PDF';
			toast(errorMsg, 'error');
		} finally {
			downloadLoading = false;
		}
	}
</script>

<div
	class="rounded-2xl border border-slate-200/75 bg-white p-4 shadow-[0_2px_10px_-4px_rgba(15,23,42,0.06)] sm:p-5 dark:border-zinc-800 dark:bg-zinc-900"
>
	<PreviewHeader {headingTitle} {kelasAktifLabel} {academicContext} />

	<DocumentMuridSelector
		bind:selectedDocument
		bind:selectedTemplate
		bind:selectedRaporPeriode
		bind:daftarHadirPeriode
		bind:daftarHadirTanggal
		bind:daftarHadirIsiOrtu
		bind:selectedTranskripMode
		bind:nomorTranskrip
		bind:tanggalTranskrip
		{pklKelompokOptions}
		bind:selectedPklKelompokId
		{p5ProjekOptions}
		bind:selectedP5ProjekId
		{programUnggulanOptions}
		bind:selectedProgramUnggulanId
		bind:searchTerm
		{daftarMurid}
		{piagamRankingOptions}
		{documentOptions}
		onBulkDownload={handleDownloadBulk}
		{downloadDisabled}
		{downloadLoading}
		bind:jurnalTanggalMulai
		bind:jurnalTanggalSelesai
		bind:jurnalMapelId
		{daftarMapelJurnal}
		bind:bukuTamuTanggalMulai
		bind:bukuTamuTanggalSelesai
		muridCount={daftarMurid.length}
		isRaporSelected={selectedDocument === 'rapor'}
		isRaporPklSelected={selectedDocument === 'rapor-pkl' ||
			selectedDocument === 'rapor-program-unggulan'}
		isBiodataSelected={selectedDocument === 'biodata'}
		isBukuIndukSelected={selectedDocument === 'buku-induk'}
		isTranskripSelected={selectedDocument === 'transkrip-nilai'}
		{kritCukup}
		{kritBaik}
		tpMode={fullTP}
		kelasId={data.kelasId}
		{showBgLogo}
		onToggleBgLogo={(value: boolean) => {
			showBgLogo = value;
		}}
		{showPkl}
		onToggleShowPkl={(value: boolean) => {
			showPkl = value;
		}}
		onSetKriteria={(cukup: number | null, baik: number | null) => {
			if (cukup != null && baik != null) {
				kritCukup = cukup;
				kritBaik = baik;
			}
			fetch('/api/sekolah/rapor-kriteria', {
				method: 'PUT',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({
					cukup: cukup ?? null,
					baik: baik ?? null,
					kelas_id: aktifKelasId ?? undefined
				})
			})
				.then(async (res) => {
					if (res.ok) {
						const payload = await res.json().catch(() => ({}));
						kriteriaVersion++;
						toast(payload?.message ?? 'Kriteria rapor tersimpan di server.', 'success');
					} else {
						const payload = await res.json().catch(() => ({}));
						console.error('Gagal menyimpan kriteria rapor', payload);
						toast(payload?.error ?? 'Gagal menyimpan kriteria rapor.', 'error');
					}
				})
				.catch((err) => {
					console.error('Error saving kriteria rapor', err);
					toast('Gagal menyimpan kriteria rapor (jaringan).', 'error');
				});
		}}
		onToggleFullTP={(value: 'compact' | 'full-desc') => {
			fullTP = value;
		}}
		onBgRefresh={() => {}}
		onPreviewJurnal={handlePreviewJurnal}
		onPreviewBukuTamu={handlePreviewBukuTamu}
	/>
</div>
