<script lang="ts">
	import { goto, onNavigate } from '$app/navigation';
	import { page } from '$app/state';
	import { tick } from 'svelte';
	import Icon from '$lib/components/icon.svelte';
	import { toast } from '$lib/components/toast.svelte';
	import { isAdminUser } from '../../routes/pengguna/permissions';

	type SwitcherProps = {
		variant?: 'sidebar' | 'rail';
		open?: boolean;
		onBeforeOpen?: () => void;
	};

	let { variant = 'sidebar', open = $bindable(false), onBeforeOpen }: SwitcherProps = $props();

	const SEMESTER_BOUND_PARAMS = [
		'kelas_id',
		'mapel_id',
		'mapel',
		'kelompok',
		'murid_id',
		'murid',
		'kelas',
		'projek',
		'ekstrakurikulerId',
		'kokurikulerId',
		'pengampu_id',
		'page'
	];

	let switchingId = $state<number | null>(null);
	let activatingId = $state<number | null>(null);
	let errorMsg = $state<string | null>(null);
	let containerEl = $state<HTMLDivElement | null>(null);
	let triggerEl = $state<HTMLButtonElement | null>(null);
	let listboxEl = $state<HTMLDivElement | null>(null);

	const user = $derived(page.data.user ?? null);
	const academicContext = $derived(page.data.academicContext ?? null);
	const tahunAjaranList = $derived(academicContext?.tahunAjaranList ?? []);
	const activeSemesterId = $derived(
		page.data.activeSemesterId ?? academicContext?.activeSemesterId ?? null
	);
	const defaultSemesterId = $derived(academicContext?.defaultSemesterId ?? null);

	const canManageAkademik = $derived.by(() => {
		if (!user) return false;
		if (isAdminUser(user)) return true;
		const perms = (user as { permissions?: string[] }).permissions ?? [];
		return perms.includes('informasi_umum_akademik');
	});

	const groupedYears = $derived.by(() =>
		tahunAjaranList
			.map((ta) => ({
				id: ta.id,
				nama: ta.nama,
				isAktif: ta.isAktif,
				semesters: [...(ta.semester ?? [])].sort((a, b) => {
					if (a.tipe === b.tipe) return a.id - b.id;
					return a.tipe === 'ganjil' ? -1 : 1;
				})
			}))
			.filter((ta) => ta.semesters.length > 0)
	);

	const activeSelection = $derived.by(() => {
		for (const ta of groupedYears) {
			const sem = ta.semesters.find((s) => s.id === activeSemesterId);
			if (sem) {
				return {
					tahunAjaranId: ta.id,
					tahunNama: ta.nama,
					semesterId: sem.id,
					semesterNama: sem.nama,
					semesterTipe: sem.tipe
				};
			}
		}
		return null;
	});

	function shortSemesterWord(tipe: 'ganjil' | 'genap', fallback: string): string {
		if (tipe === 'ganjil') return 'Ganjil';
		if (tipe === 'genap') return 'Genap';
		return fallback;
	}

	const sidebarLabel = $derived.by(() => {
		if (!activeSelection) return 'Belum ada semester';
		const semWord = shortSemesterWord(activeSelection.semesterTipe, activeSelection.semesterNama);
		return `${activeSelection.tahunNama} · ${semWord}`;
	});

	const fullLabel = $derived.by(() => {
		if (!activeSelection) return 'Belum ada semester';
		return `${activeSelection.tahunNama} · ${activeSelection.semesterNama}`;
	});

	function handleDefaultSelectChange(e: Event) {
		const select = e.currentTarget as HTMLSelectElement;
		const nextId = Number(select.value);
		if (!Number.isInteger(nextId) || nextId <= 0 || nextId === defaultSemesterId) return;

		let tahunNama = '';
		let semesterNama = '';
		for (const ta of groupedYears) {
			const sem = ta.semesters.find((s) => s.id === nextId);
			if (sem) {
				tahunNama = ta.nama;
				semesterNama = sem.nama;
				break;
			}
		}
		if (!tahunNama || !semesterNama) return;
		void activateSchoolDefault(nextId, tahunNama, semesterNama);
	}

	const isBusy = $derived(switchingId !== null || activatingId !== null);

	onNavigate(() => {
		open = false;
		errorMsg = null;
	});

	$effect(() => {
		if (typeof window === 'undefined' || !open) return;

		const onDocumentClick = (e: MouseEvent) => {
			const target = e.target as Node | null;
			if (containerEl && target && !containerEl.contains(target)) {
				open = false;
			}
		};

		const onWindowKeydown = (e: KeyboardEvent) => {
			if (e.key === 'Escape') {
				open = false;
				triggerEl?.focus();
			}
		};

		window.addEventListener('click', onDocumentClick, true);
		window.addEventListener('keydown', onWindowKeydown);
		return () => {
			window.removeEventListener('click', onDocumentClick, true);
			window.removeEventListener('keydown', onWindowKeydown);
		};
	});

	function getOptionButtons(): HTMLButtonElement[] {
		if (!listboxEl) return [];
		return Array.from(listboxEl.querySelectorAll<HTMLButtonElement>('button[role="option"]'));
	}

	async function openAndFocus(strategy: 'selected' | 'first' | 'last') {
		onBeforeOpen?.();
		errorMsg = null;
		open = true;
		await tick();
		const buttons = getOptionButtons();
		if (buttons.length === 0) return;
		if (strategy === 'last') {
			buttons[buttons.length - 1]?.focus();
			return;
		}
		if (strategy === 'selected') {
			const selectedBtn = buttons.find((b) => b.getAttribute('aria-selected') === 'true');
			if (selectedBtn) {
				selectedBtn.focus();
				return;
			}
		}
		buttons[0]?.focus();
	}

	function toggleOpen(e: MouseEvent) {
		e.stopPropagation();
		if (isBusy) return;
		if (open) {
			open = false;
			return;
		}
		void openAndFocus('selected');
	}

	function handleTriggerKeydown(e: KeyboardEvent) {
		if (isBusy) return;
		if (e.key === 'ArrowDown') {
			e.preventDefault();
			void openAndFocus('first');
		} else if (e.key === 'ArrowUp') {
			e.preventDefault();
			void openAndFocus('last');
		} else if (e.key === 'Escape' && open) {
			e.preventDefault();
			open = false;
		}
	}

	function handleListboxKeydown(e: KeyboardEvent) {
		const buttons = getOptionButtons();
		if (e.key === 'Escape') {
			e.preventDefault();
			open = false;
			triggerEl?.focus();
			return;
		}
		if (e.key === 'Tab') {
			open = false;
			return;
		}
		if (buttons.length === 0) return;

		const activeEl = document.activeElement as HTMLButtonElement | null;
		const idx = activeEl ? buttons.indexOf(activeEl) : -1;

		if (e.key === 'ArrowDown') {
			e.preventDefault();
			const next = idx >= 0 ? (idx + 1) % buttons.length : 0;
			buttons[next]?.focus();
		} else if (e.key === 'ArrowUp') {
			e.preventDefault();
			const prev = idx >= 0 ? (idx - 1 + buttons.length) % buttons.length : buttons.length - 1;
			buttons[prev]?.focus();
		} else if (e.key === 'Home') {
			e.preventDefault();
			buttons[0]?.focus();
		} else if (e.key === 'End') {
			e.preventDefault();
			buttons[buttons.length - 1]?.focus();
		}
	}

	async function selectSemester(semesterId: number, tahunNama: string, semesterNama: string) {
		if (isBusy) return;
		if (semesterId === activeSemesterId) {
			open = false;
			triggerEl?.focus();
			return;
		}

		switchingId = semesterId;
		errorMsg = null;

		try {
			const res = await fetch('/api/semester/switch', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ semesterId })
			});

			const payload = await res.json().catch(() => null);
			if (!res.ok || !payload?.success) {
				const msg =
					(payload && typeof payload.message === 'string' && payload.message) ||
					'Gagal mengganti semester. Muat ulang halaman lalu coba lagi.';
				errorMsg = msg;
				toast(msg, 'error');
				return;
			}

			open = false;
			toast(`Semester beralih ke ${tahunNama} ${semesterNama}.`, 'success');

			const nextUrl = new URL(page.url.href);
			for (const param of SEMESTER_BOUND_PARAMS) {
				nextUrl.searchParams.delete(param);
			}
			await goto(`${nextUrl.pathname}${nextUrl.search}${nextUrl.hash}`, {
				invalidateAll: true,
				replaceState: true
			});
		} catch {
			const msg = 'Gagal mengganti semester. Periksa koneksi lalu coba lagi.';
			errorMsg = msg;
			toast(msg, 'error');
		} finally {
			switchingId = null;
		}
	}

	async function activateSchoolDefault(
		semesterId: number,
		tahunNama: string,
		semesterNama: string
	) {
		if (isBusy) return;
		activatingId = semesterId;
		errorMsg = null;

		try {
			const res = await fetch('/api/semester/activate', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ semesterId })
			});

			const payload = await res.json().catch(() => null);
			if (!res.ok || !payload?.success) {
				const msg =
					(payload && typeof payload.message === 'string' && payload.message) ||
					'Gagal menetapkan semester aktif sekolah. Coba lagi.';
				errorMsg = msg;
				toast(msg, 'error');
				return;
			}

			open = false;
			toast(`Semester aktif sekolah diubah ke ${tahunNama} ${semesterNama}.`, 'success');

			const nextUrl = new URL(page.url.href);
			for (const param of SEMESTER_BOUND_PARAMS) {
				nextUrl.searchParams.delete(param);
			}
			await goto(`${nextUrl.pathname}${nextUrl.search}${nextUrl.hash}`, {
				invalidateAll: true,
				replaceState: true
			});
		} catch {
			const msg = 'Gagal menetapkan semester aktif sekolah. Periksa koneksi lalu coba lagi.';
			errorMsg = msg;
			toast(msg, 'error');
		} finally {
			activatingId = null;
		}
	}
</script>

{#if user}
	<div
		class={variant === 'rail' ? 'group/rail relative' : 'relative mb-2 shrink-0'}
		data-semester-dropdown
		bind:this={containerEl}
	>
		{#if variant === 'rail'}
			<button
				bind:this={triggerEl}
				type="button"
				onclick={toggleOpen}
				onkeydown={handleTriggerKeydown}
				disabled={isBusy}
				aria-haspopup="listbox"
				aria-expanded={open}
				aria-controls="sidebar-rail-semester-listbox"
				aria-label={activeSelection ? `Pilih semester, saat ini ${fullLabel}` : 'Pilih semester'}
				class="flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-xl transition-colors disabled:cursor-wait disabled:opacity-70 {open
					? 'bg-[#ebf3fe] text-blue-700 dark:bg-blue-950/50 dark:text-blue-300'
					: 'text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100'}"
			>
				<Icon name="calendar" class="h-[18px] w-[18px]" />
			</button>
			{#if !open}
				<span
					aria-hidden="true"
					class="pointer-events-none invisible absolute top-1/2 left-full z-50 ml-3 -translate-y-1/2 whitespace-nowrap rounded-lg border border-slate-200/90 bg-white px-2.5 py-1 text-xs font-semibold text-slate-800 opacity-0 shadow-md transition-opacity duration-150 group-hover/rail:visible group-hover/rail:opacity-100 group-focus-within/rail:visible group-focus-within/rail:opacity-100 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
				>
					{activeSelection ? `Semester: ${sidebarLabel}` : 'Pilih semester'}
				</span>
			{/if}
		{:else}
			<span id="sidebar-semester-label" class="sr-only">Pilih semester aktif</span>
			<button
				id="sidebar-semester-select"
				bind:this={triggerEl}
				type="button"
				onclick={toggleOpen}
				onkeydown={handleTriggerKeydown}
				disabled={isBusy}
				aria-haspopup="listbox"
				aria-labelledby="sidebar-semester-label sidebar-semester-select"
				aria-expanded={open}
				aria-controls="sidebar-semester-listbox"
				title={activeSelection ? `Semester sesi: ${fullLabel}` : 'Pilih semester'}
				class="flex h-11 w-full cursor-pointer items-center gap-2.5 rounded-xl border border-slate-200/90 bg-slate-50/90 px-2.5 text-left transition-colors hover:border-slate-300 hover:bg-slate-100/80 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-blue-600 disabled:cursor-wait disabled:opacity-70 lg:h-10 dark:border-zinc-700/90 dark:bg-zinc-800/80 dark:hover:border-zinc-600 dark:hover:bg-zinc-800"
			>
				<span
					aria-hidden="true"
					class="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-blue-50 text-blue-600 dark:bg-blue-950/70 dark:text-blue-400"
				>
					<Icon name="calendar" class="h-4 w-4" />
				</span>
				<span class="min-w-0 flex-1">
					<span class="block truncate text-xs font-semibold text-slate-900 dark:text-zinc-100">
						{isBusy ? 'Menyimpan...' : sidebarLabel}
					</span>
				</span>
				<span
					aria-hidden="true"
					class="flex shrink-0 items-center text-slate-500 dark:text-zinc-400"
				>
					{#if isBusy}
						<span
							class="h-3.5 w-3.5 animate-spin rounded-full border-2 border-blue-600 border-t-transparent dark:border-blue-400"
						></span>
					{:else}
						<Icon name="chevron-up-down" class="h-4 w-4" />
					{/if}
				</span>
			</button>
		{/if}

		{#if open}
			<div
				id={variant === 'rail' ? 'sidebar-rail-semester-listbox' : 'sidebar-semester-listbox'}
				class={variant === 'rail'
					? 'absolute top-0 left-full z-50 ml-3 w-72 rounded-xl border border-slate-200/90 bg-white p-1.5 shadow-lg shadow-slate-900/10 ring-1 ring-slate-900/5 dark:border-zinc-700 dark:bg-zinc-900 dark:shadow-black/40 dark:ring-white/5'
					: 'absolute inset-x-0 top-full z-50 mt-1.5 rounded-xl border border-slate-200/90 bg-white p-1.5 shadow-lg shadow-slate-900/10 ring-1 ring-slate-900/5 dark:border-zinc-700 dark:bg-zinc-900 dark:shadow-black/40 dark:ring-white/5'}
			>
				<div class="border-b border-slate-200 px-2 py-1.5 dark:border-zinc-800">
					<p class="text-xs font-semibold text-slate-900 dark:text-zinc-100">Pilih Semester</p>
					<p class="mt-0.5 text-[11px] text-slate-600 dark:text-zinc-400">
						Data yang ditampilkan mengikuti semester pilihan Anda.
					</p>
					{#if canManageAkademik && activeSelection && defaultSemesterId != null && activeSelection.semesterId !== defaultSemesterId}
						<p
							class="mt-1.5 rounded-lg bg-amber-50 px-2 py-1 text-[11px] font-medium text-amber-900 dark:bg-amber-950/40 dark:text-amber-200"
						>
							Anda sedang meninjau semester di luar default sekolah.
						</p>
					{/if}
				</div>

				{#if errorMsg}
					<div
						role="alert"
						class="mx-1 mt-1.5 rounded-xl border border-red-200 bg-red-50 px-2.5 py-2 text-xs font-medium text-red-800 dark:border-red-900/60 dark:bg-red-950/50 dark:text-red-200"
					>
						{errorMsg}
					</div>
				{/if}

				{#if groupedYears.length === 0}
					<div class="px-2.5 py-4 text-center">
						<p class="text-xs font-semibold text-slate-800 dark:text-zinc-200">
							Belum ada semester tersedia.
						</p>
						<p class="mt-1 text-[11px] text-slate-600 dark:text-zinc-400">
							Tambahkan tahun ajaran dan semester di menu Akademik untuk mulai mengelola data.
						</p>
					</div>
				{:else}
					<div
						bind:this={listboxEl}
						role="listbox"
						tabindex="-1"
						aria-label="Daftar tahun ajaran dan semester"
						onkeydown={handleListboxKeydown}
						class="max-h-56 space-y-1.5 overflow-y-auto py-1.5"
					>
						{#each groupedYears as ta (ta.id)}
							<div>
								<div class="px-2 py-1 text-[11px] font-semibold text-slate-600 dark:text-zinc-400">
									Tahun Ajaran {ta.nama}
								</div>
								<div class="space-y-0.5">
									{#each ta.semesters as sem (sem.id)}
										{@const isSelected = sem.id === activeSemesterId}
										{@const isDefault = defaultSemesterId != null && sem.id === defaultSemesterId}
										{@const isSwitchingThis = switchingId === sem.id}
										<button
											type="button"
											role="option"
											aria-selected={isSelected}
											disabled={isBusy}
											onclick={() => selectSemester(sem.id, ta.nama, sem.nama)}
											class="flex min-h-10 w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-xs transition-colors focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-blue-600 disabled:cursor-wait {isSelected
												? 'bg-blue-50 font-semibold text-blue-900 dark:bg-blue-950/60 dark:text-blue-100'
												: 'font-medium text-slate-800 hover:bg-slate-100 dark:text-zinc-200 dark:hover:bg-zinc-800'}"
										>
											<span class="min-w-0 flex-1 truncate">{sem.nama}</span>
											<span class="flex shrink-0 items-center gap-1">
												{#if isSwitchingThis}
													<span class="text-[11px] font-medium text-blue-700 dark:text-blue-300">
														Memuat...
													</span>
												{:else if isSelected && isDefault}
													<span
														class="rounded-md bg-blue-600 px-1.5 py-0.5 text-[11px] font-semibold text-white"
													>
														Aktif
													</span>
												{:else if isSelected}
													<span
														class="rounded-md bg-blue-100 px-1.5 py-0.5 text-[11px] font-semibold text-blue-900 dark:bg-blue-900/70 dark:text-blue-100"
													>
														Dilihat
													</span>
												{:else if isDefault}
													<span
														class="rounded-md bg-slate-200 px-1.5 py-0.5 text-[11px] font-medium text-slate-800 dark:bg-zinc-800 dark:text-zinc-200"
													>
														Default
													</span>
												{/if}
											</span>
										</button>
									{/each}
								</div>
							</div>
						{/each}
					</div>
				{/if}

				{#if canManageAkademik && groupedYears.length > 0}
					<div class="border-t border-slate-200 px-1.5 pt-2 pb-1 dark:border-zinc-800">
						<label class="block">
							<span class="block text-[11px] font-semibold text-slate-700 dark:text-zinc-300">
								Semester Aktif Sekolah
							</span>
							<div class="relative mt-1 flex items-center">
								<select
									aria-label="Tetapkan semester aktif sekolah untuk semua pengguna"
									disabled={isBusy}
									value={defaultSemesterId != null ? String(defaultSemesterId) : ''}
									onchange={handleDefaultSelectChange}
									class="h-8.5 w-full cursor-pointer appearance-none truncate rounded-lg border border-slate-300 bg-white pr-7 pl-2.5 text-xs font-medium text-slate-900 transition-colors hover:border-slate-400 focus:border-blue-600 focus:outline-none disabled:cursor-wait disabled:opacity-60 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:border-blue-400"
								>
									{#if defaultSemesterId == null}
										<option value="" disabled>Pilih semester aktif</option>
									{/if}
									{#each groupedYears as ta (ta.id)}
										<optgroup label={`Tahun Ajaran ${ta.nama}`}>
											{#each ta.semesters as sem (sem.id)}
												<option value={String(sem.id)}>
													{ta.nama} · {sem.nama}
												</option>
											{/each}
										</optgroup>
									{/each}
								</select>
								<span
									aria-hidden="true"
									class="pointer-events-none absolute right-2 flex items-center text-slate-500 dark:text-zinc-400"
								>
									<Icon name="down" class="h-3.5 w-3.5" />
								</span>
							</div>
						</label>
						<p class="mt-1 text-[11px] text-slate-600 dark:text-zinc-400">
							{activatingId !== null
								? 'Menyimpan perubahan...'
								: 'Berlaku default untuk semua akun.'}
						</p>
					</div>
				{/if}

				{#if canManageAkademik}
					<div class="border-t border-slate-200 pt-1.5 dark:border-zinc-800">
						<a
							href="/akademik"
							onclick={() => (open = false)}
							class="flex min-h-10 w-full items-center gap-2 rounded-lg px-2 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-blue-600 dark:text-zinc-200 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
						>
							<span aria-hidden="true" class="text-slate-500 dark:text-zinc-400">
								<Icon name="gear" class="h-3.5 w-3.5" />
							</span>
							<span>Kelola Tahun Ajaran dan Semester</span>
						</a>
					</div>
				{/if}
			</div>
		{/if}
	</div>
{/if}
