<script lang="ts">
	import { page } from '$app/state';
	import AdminBeranda from '$lib/components/dashboard/admin-beranda.svelte';
	import SekolahOverviewCard from '$lib/components/dashboard/sekolah-overview-card.svelte';
	import DashboardMetricsStrip from '$lib/components/dashboard/dashboard-metrics-strip.svelte';
	import ProgressCard from '$lib/components/dashboard/progress-card.svelte';
	import QuickActionsCard from '$lib/components/dashboard/quick-actions-card.svelte';
	import RingkasanKelasCard from '$lib/components/dashboard/ringkasan-kelas-card.svelte';
	import TeacherWorkspaceCard from '$lib/components/dashboard/teacher-workspace-card.svelte';
	import { computeNextEventMessage } from '$lib/utils/next-event-message';
	import { isSchoolDay } from '$lib/hari-sekolah';
	import { isFullAdmin as checkFullAdmin } from './pengguna/permissions';

	let { data } = $props();

	const sekolah = $derived((data.sekolah ?? null) as Sekolah | null);
	const activeModul = $derived(
		(data.activeModul as 'admin' | 'wali_kelas' | 'guru' | 'pembina_eskul' | undefined) ?? 'guru'
	);

	const userDisplayName = $derived.by(() => {
		const u = data.user as
			| { pegawaiName?: string | null; namaLengkap?: string | null; username?: string | null }
			| null
			| undefined;
		return u?.pegawaiName ?? u?.namaLengkap ?? u?.username ?? '';
	});

	const statistikDashboard = $derived(
		data.statistikDashboard ?? {
			rombel: { total: 0, perFase: [] },
			murid: { total: 0 },
			mapel: { total: 0, wajib: 0, mulok: 0, kokurikuler: 0, lainnya: 0 },
			ekstrakurikuler: { total: 0 },
			progress: {
				akademik: { percentage: 0, completed: 0, total: 0 },
				absensi: { percentage: 0, completed: 0, total: 0 },
				ekstrakurikuler: { percentage: 0, completed: 0, total: 0 },
				kokurikuler: { percentage: 0, completed: 0, total: 0 }
			}
		}
	);

	const dashboardExtras = $derived(
		data.dashboardExtras ?? {
			tanggalBagiRaport: null,
			tanggalMasuk: null,
			aiConfigured: false,
			totalPegawaiAktif: 0,
			mapelDiampu: [],
			eskulBinaan: []
		}
	);

	const mapelStats = $derived(
		statistikDashboard.mapel ?? { total: 0, wajib: 0, mulok: 0, kokurikuler: 0, lainnya: 0 }
	);
	const progressStats = $derived(
		statistikDashboard.progress ?? {
			akademik: { percentage: 0, completed: 0, total: 0 },
			absensi: { percentage: 0, completed: 0, total: 0 },
			ekstrakurikuler: { percentage: 0, completed: 0, total: 0 },
			kokurikuler: { percentage: 0, completed: 0, total: 0 }
		}
	);
	const ekstrakurikulerStats = $derived(statistikDashboard.ekstrakurikuler ?? { total: 0 });
	const mapelBaris = $derived(
		(mapelStats as { baris?: number }).baris ?? statistikDashboard.mapel?.total ?? 0
	);
	const nilaiSumatifKosong = $derived(
		(progressStats.akademik?.total ?? 0) > 0 && (progressStats.akademik?.completed ?? 0) === 0
	);
	const activeSemesterNama = $derived(
		(page.data as { activeSemesterNama?: string | null } | null)?.activeSemesterNama ?? null
	);
	const activeSemesterTipe = $derived(
		(page.data as { activeSemesterTipe?: string | null } | null)?.activeSemesterTipe ?? null
	);
	const appVersion = $derived((page.data as { appVersion?: string } | null)?.appVersion ?? '1.0.0');
	const isCloudD1 = $derived(Boolean((page.data as { isCloudD1?: boolean } | null)?.isCloudD1));
	const isFullAdminUser = $derived(checkFullAdmin(data.user ?? undefined));
	const kelasAktif = $derived(
		(page.data.kelasAktif as {
			id?: number;
			nama: string;
			fase?: string | null;
			jurusan?: { kode?: string | null; nama?: string | null } | null;
		} | null) ?? null
	);
	const kelasAktifLabel = $derived.by(() => {
		if (!kelasAktif) return activeModul === 'admin' ? 'Semua Kelas' : null;
		const base = kelasAktif.fase ? `${kelasAktif.nama} (${kelasAktif.fase})` : kelasAktif.nama;
		return kelasAktif.jurusan?.kode ? `${base} · ${kelasAktif.jurusan.kode}` : base;
	});

	const bellActive = $derived(data.bellActive ?? false);
	const hariSekolah = $derived((data.hariSekolah as number) ?? 6);
	const hariSekolahCustom = $derived((data.hariSekolahCustom as string | null) ?? null);
	const liburNasional = $derived((data.liburNasional as string[]) ?? []);
	const liburSemester = $derived(
		(data.liburSemester as Array<{ start: string; end: string }>) ?? []
	);
	const bellSettings = $derived(
		(data.bellSettings as {
			jamMulai: string;
			jamPelajaranMenit: number;
			durasiIstirahat: number;
			durasiUpacara: number;
		} | null) ?? null
	);
	const kegiatanCustom = $derived(
		(data.kegiatanCustom as Array<{ kode: string; nama: string; durasi: number | null }>) ?? []
	);
	const jadwalPelajaran = $derived(
		(data.jadwalPelajaran as Array<{
			hari: string;
			jamKe: number;
			kelasId: number;
			kodeKegiatan: string;
		}>) ?? []
	);
	const daftarKodeMapel = $derived((data.daftarKodeMapel as string[]) ?? []);
	const daftarKelas = $derived((data.daftarKelas as Array<{ id: number; nama: string }>) ?? []);

	const hariList = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
	const hariIndexMap: Record<number, string> = {
		0: 'minggu',
		1: 'senin',
		2: 'selasa',
		3: 'rabu',
		4: 'kamis',
		5: 'jumat',
		6: 'sabtu'
	};

	function toDateStr(date: Date): string {
		const y = date.getFullYear();
		const m = String(date.getMonth() + 1).padStart(2, '0');
		const d = String(date.getDate()).padStart(2, '0');
		return `${y}-${m}-${d}`;
	}

	function isHoliday(date: Date): boolean {
		if (
			!isSchoolDay(
				hariSekolah,
				hariSekolahCustom,
				date.getFullYear(),
				date.getMonth() + 1,
				date.getDate()
			)
		)
			return true;
		const dateStr = toDateStr(date);
		if (liburNasional.includes(dateStr)) return true;
		for (const range of liburSemester) {
			if (dateStr >= range.start && dateStr <= range.end) return true;
		}
		return false;
	}

	function timeToMinutes(t: string): number {
		const [h, m] = t.split(':').map(Number);
		return h * 60 + m;
	}

	function minutesToTime(m: number): string {
		const h = Math.floor(m / 60);
		const min = m % 60;
		return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
	}

	function getDurasiKode(kode: string, defaultDur: number): number {
		if (kode === 'UPB') return bellSettings?.durasiUpacara ?? 70;
		if (kode === 'IST') return bellSettings?.durasiIstirahat ?? 30;
		const custom = kegiatanCustom.find((k) => k.kode === kode);
		if (custom?.durasi != null) return custom.durasi;
		return defaultDur;
	}

	function labelUntukKode(kode: string, jamKe: number): string {
		if (kode === 'UPB') return 'Upacara';
		if (kode === 'IST') return 'Istirahat';
		if (kode === 'PLG') return 'Pulang';
		const custom = kegiatanCustom.find((k) => k.kode === kode);
		if (custom?.nama) return custom.nama;
		if (daftarKodeMapel.includes(kode)) return `Jam ke-${jamKe} (${kode})`;
		return kode || `Jam ke-${jamKe}`;
	}

	const kelasTerurut = $derived(
		[...daftarKelas].sort((a, b) => {
			const aNum = parseInt(a.nama.replace(/\D/g, '')) || 0;
			const bNum = parseInt(b.nama.replace(/\D/g, '')) || 0;
			return aNum - bNum;
		})
	);

	const jadwalMatrix = $derived.by(() => {
		const matrix: Record<string, Record<number, Record<number, string>>> = {};
		for (const entry of jadwalPelajaran) {
			if (!matrix[entry.hari]) matrix[entry.hari] = {};
			if (!matrix[entry.hari][entry.jamKe]) matrix[entry.hari][entry.jamKe] = {};
			matrix[entry.hari][entry.jamKe][entry.kelasId] = entry.kodeKegiatan;
		}
		return matrix;
	});

	function isAllSame(hari: string, jamKe: number): string | null {
		const codes = kelasTerurut.map((k) => jadwalMatrix[hari]?.[jamKe]?.[k.id] ?? '');
		const unique = [...new Set(codes.filter(Boolean))];
		if (unique.length === 1) return unique[0];
		return null;
	}

	function isFirstSubjectPeriod(hari: string, jamKe: number): boolean {
		for (let j = 1; j < jamKe; j++) {
			const codes = kelasTerurut.map((k) => jadwalMatrix[hari]?.[j]?.[k.id] ?? '');
			for (const c of codes) {
				if (c && daftarKodeMapel.includes(c)) return false;
			}
		}
		return true;
	}

	function computeWaktu(hari: string, jamKe: number): { start: string; end: string } | null {
		const jamMulai = bellSettings?.jamMulai ?? '07:00';
		const jamPelajaranMenit = bellSettings?.jamPelajaranMenit ?? 35;
		const jamMulaiMinutes = timeToMinutes(jamMulai);
		const daySchedule = jadwalMatrix[hari] ?? {};

		let currentMinutes = jamMulaiMinutes;
		for (let prevJamKe = 1; prevJamKe < jamKe; prevJamKe++) {
			const prevCodes = kelasTerurut.map((k) => daySchedule[prevJamKe]?.[k.id] ?? '');
			const uniquePrev = [...new Set(prevCodes.filter(Boolean))];
			let dur = jamPelajaranMenit;
			if (uniquePrev.length === 1) {
				dur = getDurasiKode(uniquePrev[0], dur);
			}
			currentMinutes += dur;
		}

		const codes = kelasTerurut.map((k) => daySchedule[jamKe]?.[k.id] ?? '');
		const unique = [...new Set(codes.filter(Boolean))];
		let dur = jamPelajaranMenit;
		if (unique.length === 1) {
			dur = getDurasiKode(unique[0], dur);
		}

		return { start: minutesToTime(currentMinutes), end: minutesToTime(currentMinutes + dur) };
	}

	const maxJam = $derived.by(() => {
		let max = 0;
		for (const hari of Object.keys(jadwalMatrix)) {
			const daySchedule = jadwalMatrix[hari];
			if (daySchedule) {
				const periods = Object.keys(daySchedule).map(Number);
				if (periods.length > 0) {
					max = Math.max(max, ...periods);
				}
			}
		}
		return max;
	});

	let _now = $state(new Date());
	$effect(() => {
		const id = setInterval(() => (_now = new Date()), 60_000);
		return () => clearInterval(id);
	});

	const isTodayHoliday = $derived(isHoliday(_now));

	let nextEventMessage = $derived.by(() =>
		computeNextEventMessage({
			now: _now,
			bellActive,
			isHoliday,
			hariList,
			getTodayHari: (dayIdx) => hariIndexMap[dayIdx],
			maxJam,
			getFirstKode: (hari, jamKe) => {
				let kode = isAllSame(hari, jamKe);
				if (!kode) {
					const daySchedule = jadwalMatrix[hari]?.[jamKe];
					if (daySchedule) {
						for (const kelas of kelasTerurut) {
							const c = daySchedule[kelas.id];
							if (c) return c;
						}
					}
				}
				return kode;
			},
			computeWaktu,
			daftarKodeMapel,
			isFirstSubjectPeriod,
			kegiatanCustom
		})
	);

	const hariIni = $derived.by(() => {
		const hariNama = hariList[_now.getDay()];
		const tgl = _now.toLocaleDateString('id-ID', {
			day: 'numeric',
			month: 'long',
			year: 'numeric'
		});
		return `${hariNama}, ${tgl}`;
	});

	const todaySchedule = $derived.by(() => {
		if (isTodayHoliday || maxJam <= 0) return [];
		const todayKey = hariIndexMap[_now.getDay()];
		const daySchedule = jadwalMatrix[todayKey];
		if (!daySchedule) return [];

		const nowMins = _now.getHours() * 60 + _now.getMinutes();
		const slots: Array<{
			jamKe: number;
			start: string;
			end: string;
			label: string;
			kode: string;
			isCurrent: boolean;
			isPast: boolean;
		}> = [];

		for (let j = 1; j <= maxJam; j++) {
			const shared = isAllSame(todayKey, j);
			const activeKelasCode = kelasAktif?.id ? (daySchedule[j]?.[kelasAktif.id] ?? '') : '';
			const fallbackCode = Object.values(daySchedule[j] ?? {}).find(Boolean) ?? '';
			const kode = shared || activeKelasCode || fallbackCode;
			if (!kode) continue;

			const w = computeWaktu(todayKey, j);
			if (!w) continue;
			const startMins = timeToMinutes(w.start);
			const endMins = timeToMinutes(w.end);
			slots.push({
				jamKe: j,
				start: w.start,
				end: w.end,
				label: labelUntukKode(kode, j),
				kode,
				isCurrent: nowMins >= startMins && nowMins < endMins,
				isPast: nowMins >= endMins
			});
		}
		return slots;
	});

	const genderSplit = $derived(
		data.ringkasanKelas
			? {
					lakiLaki: data.ringkasanKelas.ringkasan.totalLakiLaki,
					perempuan: data.ringkasanKelas.ringkasan.totalPerempuan
				}
			: null
	);

	const headlineKelengkapan = $derived(
		data.ringkasanKelas
			? data.ringkasanKelas.ringkasan.persenNilai
			: activeModul === 'pembina_eskul'
				? progressStats.ekstrakurikuler.percentage
				: progressStats.akademik.percentage
	);
</script>

{#if activeModul === 'admin' && data.adminDashboard && data.ringkasanKelas}
	<AdminBeranda
		{sekolah}
		userName={userDisplayName}
		user={data.user ?? null}
		{activeSemesterNama}
		{activeSemesterTipe}
		{kelasAktifLabel}
		{appVersion}
		{isCloudD1}
		isFullAdmin={isFullAdminUser}
		{bellActive}
		{hariIni}
		{nextEventMessage}
		{isTodayHoliday}
		tanggalBagiRaport={dashboardExtras.tanggalBagiRaport}
		aiConfigured={dashboardExtras.aiConfigured}
		totalPegawaiAktif={dashboardExtras.totalPegawaiAktif}
		rombel={statistikDashboard.rombel}
		mapel={mapelStats}
		{mapelBaris}
		ekstrakurikulerTotal={ekstrakurikulerStats.total}
		{progressStats}
		ringkasanKelas={data.ringkasanKelas}
		adminDashboard={data.adminDashboard}
		now={_now}
	/>
{:else}
	<div class="space-y-5">
		<SekolahOverviewCard
			{sekolah}
			userName={userDisplayName}
			{activeModul}
			{activeSemesterNama}
			{kelasAktifLabel}
			{bellActive}
			{hariIni}
			{nextEventMessage}
			{isTodayHoliday}
			tanggalBagiRaport={dashboardExtras.tanggalBagiRaport}
			now={_now}
		/>

		<DashboardMetricsStrip
			{activeModul}
			rombel={statistikDashboard.rombel}
			muridTotal={statistikDashboard.murid.total}
			{genderSplit}
			mapel={mapelStats}
			{mapelBaris}
			ekstrakurikulerTotal={ekstrakurikulerStats.total}
			totalPegawaiAktif={dashboardExtras.totalPegawaiAktif}
			totalGuruMengajar={data.ringkasanKelas?.ringkasan.totalGuru ?? 0}
			kelengkapanPersen={headlineKelengkapan}
			kelasPerluPerhatian={data.ringkasanKelas?.ringkasan.kelasPerluPerhatian ?? 0}
		/>

		<div class="grid grid-cols-1 items-start gap-5 xl:grid-cols-12">
			<div class="min-w-0 xl:col-span-8">
				{#if data.ringkasanKelas}
					<RingkasanKelasCard
						ringkasan={data.ringkasanKelas.ringkasan}
						daftarKelas={data.ringkasanKelas.daftarKelas}
					/>
				{:else}
					<TeacherWorkspaceCard
						{activeModul}
						{kelasAktif}
						muridTotal={statistikDashboard.murid.total}
						mapelDiampu={dashboardExtras.mapelDiampu}
						eskulBinaan={dashboardExtras.eskulBinaan}
						{todaySchedule}
						{isTodayHoliday}
					/>
				{/if}
			</div>

			<div class="flex min-w-0 flex-col gap-5 xl:col-span-4">
				<ProgressCard progress={progressStats} {nilaiSumatifKosong} {activeModul} />
				<QuickActionsCard aiConfigured={dashboardExtras.aiConfigured} />
			</div>
		</div>
	</div>
{/if}

<style>
	:global(.beranda-enter) {
		animation: beranda-rise 380ms cubic-bezier(0.22, 1, 0.36, 1) both;
	}

	@keyframes beranda-rise {
		from {
			opacity: 0;
			transform: translateY(8px);
		}
		to {
			opacity: 1;
			transform: translateY(0);
		}
	}

	@media (prefers-reduced-motion: reduce) {
		:global(.beranda-enter) {
			animation: none;
		}
	}
</style>
