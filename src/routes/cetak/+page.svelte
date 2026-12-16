<script lang="ts">
	import { downloadPdfParts } from '$lib/components/cetak/download-pdf';
	import { untrack } from 'svelte';
	import { isAuthorizedUser } from '../pengguna/permissions';
	import { registerActions, type AgentAction } from '$lib/ai-agent';
	import { periksaRapor } from '$lib/components/cetak/PeriksaRapor.svelte';
	import { menurutNama } from '$lib/urutan-nama';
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

	function initialDocument(): DocumentType {
		const requested = page.url.searchParams.get('doc');
		return (
			documentOptions.find((option) => option.value === requested)?.value ??
			(documentOptions.some((option) => option.value === 'rapor') ? 'rapor' : 'jurnal-mengajar')
		);
	}
	let selectedDocument = $state<DocumentType>(untrack(initialDocument));
	$effect(() => {
		if (!documentOptions.some((option) => option.value === selectedDocument)) {
			selectedDocument = initialDocument();
		}
	});
	let selectedRaporPeriode = $state<RaporPeriode>('ras');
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
	let downloadProgress = $state('');

	// show TP listing: 'compact' | 'full-desc'
	let fullTP = $state<'compact' | 'full-desc'>('full-desc');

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

	// Keep the chosen document when the class picker updates only kelas_id.
	const requestedDoc = $derived(page.url.searchParams.get('doc'));
	$effect(() => {
		const requested = requestedDoc;
		if (requested && untrack(() => documentOptions.some((option) => option.value === requested))) {
			selectedDocument = requested as DocumentType;
		}
	});

	$effect(() => {
		const group = page.url.searchParams.get('kelompok');
		const program = page.url.searchParams.get('program');
		selectedPklKelompokId = pklKelompokList.some((item) => String(item.id) === group)
			? (group ?? '')
			: '';
		selectedProgramUnggulanId = programUnggulanList.some((item) => String(item.id) === program)
			? (program ?? '')
			: '';
		selectedP5ProjekId = '';
		searchTerm = '';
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
			return rows.sort(menurutNama);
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
			return [...byMurid.values()].sort(menurutNama);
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
			return [...byMurid.values()].sort(menurutNama);
		}
		return baseDaftarMurid;
	});
	const downloadDisabled = $derived(
		downloadLoading || (isPiagamSelected ? !hasPiagamRankingOptions : !daftarMurid.length)
	);

	const selectedDocumentEntry = $derived(
		documentOptions.find((option) => option.value === selectedDocument) ?? null
	);

	async function handleDownloadBulk() {
		const documentType = selectedDocument;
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
			const requests: { url: string; body?: string }[] = [];
			const filename = `${selectedDocumentEntry?.label || documentType}-${kelasAktifLabel ? kelasAktifLabel.replace(/\s+/g, '') : 'Semua-Kelas'}-${muridList.length}murid.pdf`;
			if (documentType === 'rapor-pkl') {
				const params = new URLSearchParams();
				if (selectedPklKelompokId) params.set('kelompok', selectedPklKelompokId);
				else params.set('semua', '1');
				if (data.kelasId) params.set('kelas_id', String(data.kelasId));
				params.set('bg_logo', showBgLogo ? '1' : '0');
				requests.push({ url: `/cetak/rapor-pkl.pdf?${params.toString()}` });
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
				requests.push({ url: `/cetak/rapor-p5.pdf?projek=${selectedP5Ids.join(',')}` });
			} else if (documentType === 'rapor-program-unggulan') {
				// Omit programs with no members in the selected class. A request per
				// program also bounds the number of sheets when printing across classes.
				for (const program of programUnggulanList) {
					if (
						!program.anggota.length ||
						(selectedProgramUnggulanId && String(program.id) !== selectedProgramUnggulanId)
					)
						continue;
					const params = new URLSearchParams({
						program: String(program.id),
						bg_logo: showBgLogo ? '1' : '0',
						download: '1'
					});
					if (data.kelasId) params.set('kelas_id', String(data.kelasId));
					requests.push({ url: `/cetak/rapor-program-unggulan.pdf?${params}` });
				}
			} else {
				const size = 8;
				for (let offset = 0; offset < muridList.length; offset += size) {
					requests.push({
						url: '/api/pdf/bulk',
						body: JSON.stringify({
							docType: documentType,
							muridIds: muridList.slice(offset, offset + size).map((m) => m.id),
							kelasId: data.kelasId ? Number(data.kelasId) : undefined,
							tpMode: fullTP,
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
			}
			const blob = await downloadPdfParts(requests, (part, count) => {
				downloadProgress = `${part}/${count}`;
			});
			const url = URL.createObjectURL(blob);
			const a = document.createElement('a');
			a.href = url;
			a.download = filename;
			a.click();
			setTimeout(() => URL.revokeObjectURL(url), 30_000);

			toast('PDF berhasil dibuat!', 'success');
		} catch (err) {
			console.error('Bulk download error:', err);
			const errorMsg = err instanceof Error ? err.message : 'Gagal membuat PDF';
			toast(errorMsg, 'error');
		} finally {
			downloadProgress = '';
			downloadLoading = false;
		}
	}

	registerActions({
		dirty: () => downloadLoading,
		list: () => {
			if (downloadLoading) return [];
			const tools: AgentAction[] = [];
			const period = selectedRaporPeriode || 'ras';
			if (
				documentOptions.some((doc) => doc.value === 'rapor') &&
				aktifKelasId &&
				baseDaftarMurid.length
			) {
				tools.push({
					label:
						'Periksa rapor ' + (period === 'rts' ? 'tengah' : 'akhir') + ' semester satu kelas',
					topics: ['/cetak', 'arsip', 'cek-rapor'],
					run: () =>
						periksaRapor({
							ids: baseDaftarMurid.map((m: MuridData) => m.id),
							kelasId: aktifKelasId,
							periode: period,
							label: 'Siapkan cetak',
							lanjut: () => {
								selectedDocument = 'rapor';
								selectedRaporPeriode = period;
							}
						})
				});
			}
			for (const doc of documentOptions) {
				if (doc.value === selectedDocument) continue;
				tools.push({
					label: 'Siapkan ' + doc.label,
					topics: ['/cetak'],
					run: () => (selectedDocument = doc.value)
				});
			}
			return tools;
		}
	});
</script>

<div class="space-y-4 sm:space-y-5">
	<PreviewHeader
		{selectedDocument}
		{academicContext}
		canCustomize={isAuthorizedUser(['cetak_dokumen'], data.user ?? undefined)}
	/>

	<DocumentMuridSelector
		canPublishReports={data.canPublishReports}
		canArchiveReports={data.canArchiveReports}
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
		{downloadProgress}
		bind:jurnalTanggalMulai
		bind:jurnalTanggalSelesai
		bind:jurnalMapelId
		{daftarMapelJurnal}
		bind:bukuTamuTanggalMulai
		bind:bukuTamuTanggalSelesai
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
	/>
</div>
