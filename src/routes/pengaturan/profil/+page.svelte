<script lang="ts">
	import FormEnhance from '$lib/components/form-enhance.svelte';
	import Icon from '$lib/components/icon.svelte';
	import { jenisKelamin } from '$lib/statics';
	import { statusKepegawaianOptions } from '$lib/profile';

	let { data } = $props();
	// svelte-ignore state_referenced_locally
	const profile = data.profile;

	const initialNama = profile?.pegawai?.nama ?? profile?.namaLengkap ?? '';
	const initialNip = profile?.pegawai?.nip ?? '';

	let namaLengkap = $state(initialNama);
	let nip = $state(initialNip);
	let tempatLahir = $state(profile?.tempatLahir ?? '');
	let tanggalLahir = $state(profile?.tanggalLahir ?? '');
	let jenisKelaminValue = $state(profile?.jenisKelamin ?? '');
	let ijazah = $state(profile?.ijazah ?? '');
	let tahunIjazah = $state(profile?.tahunIjazah != null ? String(profile.tahunIjazah) : '');
	let statusKepegawaian = $state(profile?.statusKepegawaian ?? '');
</script>

<section
	class="rounded-2xl border border-slate-200/75 bg-white p-4 shadow-[0_2px_10px_-4px_rgba(15,23,42,0.06)] sm:p-5 dark:border-zinc-800 dark:bg-zinc-900"
>
	<div class="space-y-4">
		<header class="border-b border-slate-200 pb-4 dark:border-zinc-800">
			<h1 class="text-xl font-bold tracking-tight text-slate-900 dark:text-zinc-100">
				Profil Saya
			</h1>
		</header>

		<FormEnhance action="?/save">
			{#snippet children({ submitting })}
				<div class="grid grid-cols-1 gap-4 sm:grid-cols-2">
					<label class="flex flex-col gap-1.5">
						<span class="text-xs font-semibold text-slate-700 dark:text-zinc-300">Nama lengkap</span
						>
						<input
							type="text"
							class="validator h-9 w-full rounded-xl border border-[#7e8b9b] bg-white px-3 text-xs text-slate-900 placeholder:text-slate-500 focus:border-blue-600 focus:outline-none dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100 dark:placeholder:text-zinc-400 dark:focus:border-blue-400"
							bind:value={namaLengkap}
							name="namaLengkap"
							required
						/>
					</label>
					<label class="flex flex-col gap-1.5">
						<span class="text-xs font-semibold text-slate-700 dark:text-zinc-300"
							>NIP (opsional)</span
						>
						<input
							type="text"
							class="validator h-9 w-full rounded-xl border border-[#7e8b9b] bg-white px-3 text-xs text-slate-900 placeholder:text-slate-500 focus:border-blue-600 focus:outline-none dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100 dark:placeholder:text-zinc-400 dark:focus:border-blue-400"
							bind:value={nip}
							name="nip"
						/>
					</label>

					<label class="flex flex-col gap-1.5">
						<span class="text-xs font-semibold text-slate-700 dark:text-zinc-300">Tempat lahir</span
						>
						<input
							type="text"
							class="validator h-9 w-full rounded-xl border border-[#7e8b9b] bg-white px-3 text-xs text-slate-900 placeholder:text-slate-500 focus:border-blue-600 focus:outline-none dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100 dark:placeholder:text-zinc-400 dark:focus:border-blue-400"
							placeholder="Contoh: Pontianak"
							bind:value={tempatLahir}
							name="tempatLahir"
						/>
					</label>
					<label class="flex flex-col gap-1.5">
						<span class="text-xs font-semibold text-slate-700 dark:text-zinc-300"
							>Tanggal lahir</span
						>
						<input
							type="date"
							class="validator h-9 w-full rounded-xl border border-[#7e8b9b] bg-white px-3 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:border-blue-400"
							bind:value={tanggalLahir}
							name="tanggalLahir"
						/>
					</label>

					<label class="flex flex-col gap-1.5">
						<span class="text-xs font-semibold text-slate-700 dark:text-zinc-300"
							>Jenis kelamin</span
						>
						<div class="relative flex items-center">
							<select
								class="validator h-9 w-full appearance-none truncate rounded-xl border border-[#7e8b9b] bg-white pr-8 pl-3 text-xs font-medium text-slate-900 focus:border-blue-600 focus:outline-none dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:border-blue-400"
								bind:value={jenisKelaminValue}
								name="jenisKelamin"
							>
								<option value="" disabled>Pilih jenis kelamin</option>
								{#each Object.entries(jenisKelamin) as [value, label] (value)}
									<option {value}>{label}</option>
								{/each}
							</select>
							<span
								aria-hidden="true"
								class="pointer-events-none absolute right-2.5 flex items-center text-slate-500 dark:text-zinc-400"
							>
								<Icon name="down" class="h-3.5 w-3.5" />
							</span>
						</div>
					</label>
					<label class="flex flex-col gap-1.5">
						<span class="text-xs font-semibold text-slate-700 dark:text-zinc-300"
							>Ijazah terakhir</span
						>
						<input
							type="text"
							class="validator h-9 w-full rounded-xl border border-[#7e8b9b] bg-white px-3 text-xs text-slate-900 placeholder:text-slate-500 focus:border-blue-600 focus:outline-none dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100 dark:placeholder:text-zinc-400 dark:focus:border-blue-400"
							placeholder="Contoh: S1 PGSD"
							bind:value={ijazah}
							name="ijazah"
						/>
					</label>

					<label class="flex flex-col gap-1.5">
						<span class="text-xs font-semibold text-slate-700 dark:text-zinc-300"
							>Tahun lulus ijazah</span
						>
						<input
							type="number"
							min="1900"
							max="3000"
							inputmode="numeric"
							class="validator h-9 w-full rounded-xl border border-[#7e8b9b] bg-white px-3 text-xs text-slate-900 placeholder:text-slate-500 focus:border-blue-600 focus:outline-none dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100 dark:placeholder:text-zinc-400 dark:focus:border-blue-400"
							placeholder="Contoh: 2012"
							bind:value={tahunIjazah}
							name="tahunIjazah"
						/>
					</label>
					<label class="flex flex-col gap-1.5">
						<span class="text-xs font-semibold text-slate-700 dark:text-zinc-300"
							>Status kepegawaian</span
						>
						<div class="relative flex items-center">
							<select
								class="validator h-9 w-full appearance-none truncate rounded-xl border border-[#7e8b9b] bg-white pr-8 pl-3 text-xs font-medium text-slate-900 focus:border-blue-600 focus:outline-none dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:border-blue-400"
								bind:value={statusKepegawaian}
								name="statusKepegawaian"
							>
								<option value="" disabled>Pilih status kepegawaian</option>
								{#each statusKepegawaianOptions as option (option)}
									<option value={option}>{option}</option>
								{/each}
							</select>
							<span
								aria-hidden="true"
								class="pointer-events-none absolute right-2.5 flex items-center text-slate-500 dark:text-zinc-400"
							>
								<Icon name="down" class="h-3.5 w-3.5" />
							</span>
						</div>
					</label>
				</div>

				<div
					class="mt-6 flex justify-end gap-2 border-t border-slate-200 pt-4 dark:border-zinc-800"
				>
					<a
						class="inline-flex h-9 items-center rounded-xl border border-[#7e8b9b] bg-white px-3.5 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-50 dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800"
						href="/pengaturan">Batal</a
					>
					<button
						class="inline-flex h-9 items-center gap-1.5 rounded-xl bg-blue-600 px-4 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
						type="submit"
						disabled={submitting}
					>
						<Icon name="save" class="h-4 w-4" />
						{submitting ? 'Menyimpan…' : 'Simpan Profil'}
					</button>
				</div>
			{/snippet}
		</FormEnhance>
	</div>
</section>
