<script lang="ts">
	import FormEnhance from '$lib/components/form-enhance.svelte';
	import Icon from '$lib/components/icon.svelte';

	let {
		onPasswordChanged
	}: {
		onPasswordChanged?: () => void;
	} = $props();

	let showNewPassword = $state(false);
	let showConfirmPassword = $state(false);
	let errorMessage = $state<string | null>(null);
	let loggingOut = $state(false);

	function handlePasswordSuccess({ form }: { form: HTMLFormElement }) {
		errorMessage = null;
		form.reset();
		onPasswordChanged?.();
	}

	function handlePasswordFailure({ data }: { data?: Record<string, unknown> }) {
		errorMessage =
			typeof data?.message === 'string'
				? data.message
				: 'Gagal memperbarui kata sandi. Periksa kembali isian Anda.';
	}

	async function handleLogout() {
		if (loggingOut) return;
		loggingOut = true;
		try {
			await fetch('/logout', { method: 'POST' });
		} finally {
			window.location.href = '/login';
		}
	}
</script>

<div class="space-y-4">
	<p class="text-xs leading-relaxed text-slate-600 dark:text-zinc-400">
		Akun Anda memakai kata sandi bawaan. Perbarui kata sandi sebelum menggunakan aplikasi.
	</p>

	{#if errorMessage}
		<div
			class="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2.5 text-xs font-medium text-red-800 dark:border-red-900/60 dark:bg-red-950/50 dark:text-red-200"
			role="alert"
		>
			<span aria-hidden="true" class="mt-0.5 shrink-0">
				<Icon name="warning" class="h-3.5 w-3.5" />
			</span>
			<span>{errorMessage}</span>
		</div>
	{/if}

	<FormEnhance
		action="/pengaturan?/change-password"
		showToast={false}
		submitStateChange={(sub) => {
			if (sub) errorMessage = null;
		}}
		onsuccess={handlePasswordSuccess}
		onfailure={handlePasswordFailure}
	>
		{#snippet children({ submitting, invalid })}
			<div class="space-y-3">
				<div>
					<label
						for="forced-newPassword"
						class="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-zinc-300"
					>
						Kata sandi baru
					</label>
					<div class="relative flex items-center">
						<span
							aria-hidden="true"
							class="pointer-events-none absolute left-3 flex items-center text-slate-400 dark:text-zinc-400"
						>
							<Icon name="lock" class="h-3.5 w-3.5" />
						</span>
						<input
							type={showNewPassword ? 'text' : 'password'}
							id="forced-newPassword"
							name="newPassword"
							required
							minlength={8}
							autocomplete="new-password"
							placeholder="Minimal 8 karakter"
							class="h-9 w-full rounded-xl border border-[#7e8b9b] bg-white pr-9 pl-8 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100 dark:placeholder:text-zinc-400"
						/>
						<button
							type="button"
							class="absolute right-2.5 flex items-center text-slate-400 hover:text-slate-700 dark:text-zinc-400 dark:hover:text-zinc-200"
							onclick={() => (showNewPassword = !showNewPassword)}
							aria-label="Lihat atau sembunyikan kata sandi"
						>
							<Icon name={showNewPassword ? 'eye-off' : 'eye'} class="h-3.5 w-3.5" />
						</button>
					</div>
				</div>

				<div>
					<label
						for="forced-confirmPassword"
						class="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-zinc-300"
					>
						Konfirmasi kata sandi baru
					</label>
					<div class="relative flex items-center">
						<span
							aria-hidden="true"
							class="pointer-events-none absolute left-3 flex items-center text-slate-400 dark:text-zinc-400"
						>
							<Icon name="lock" class="h-3.5 w-3.5" />
						</span>
						<input
							type={showConfirmPassword ? 'text' : 'password'}
							id="forced-confirmPassword"
							name="confirmPassword"
							required
							minlength={8}
							autocomplete="new-password"
							placeholder="Ulangi kata sandi baru"
							class="h-9 w-full rounded-xl border border-[#7e8b9b] bg-white pr-9 pl-8 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100 dark:placeholder:text-zinc-400"
						/>
						<button
							type="button"
							class="absolute right-2.5 flex items-center text-slate-400 hover:text-slate-700 dark:text-zinc-400 dark:hover:text-zinc-200"
							onclick={() => (showConfirmPassword = !showConfirmPassword)}
							aria-label="Lihat atau sembunyikan kata sandi"
						>
							<Icon name={showConfirmPassword ? 'eye-off' : 'eye'} class="h-3.5 w-3.5" />
						</button>
					</div>
				</div>

				<p class="text-[11px] text-slate-600 dark:text-zinc-400">
					Wajib minimal 8 karakter serta memuat kombinasi huruf dan angka.
				</p>

				<div
					class="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3 dark:border-zinc-800"
				>
					<button
						type="button"
						class="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800"
						onclick={handleLogout}
						disabled={submitting || loggingOut}
					>
						<Icon name="export" class="h-3.5 w-3.5" />
						{loggingOut ? 'Keluar...' : 'Keluar akun'}
					</button>
					<button
						class="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl bg-blue-600 px-4 text-xs font-semibold text-white transition-colors hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-blue-600 dark:hover:bg-blue-700"
						type="submit"
						disabled={submitting || invalid}
					>
						<Icon name="save" class="h-3.5 w-3.5" />
						{submitting ? 'Menyimpan...' : 'Simpan kata sandi'}
					</button>
				</div>
			</div>
		{/snippet}
	</FormEnhance>
</div>
