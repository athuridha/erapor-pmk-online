<script lang="ts">
	import Icon from '$lib/components/icon.svelte';
</script>

<div class="flex flex-col gap-5">
	<section
		class="rounded-2xl border border-slate-200/75 bg-white p-6 text-center shadow-[0_2px_10px_-4px_rgba(15,23,42,0.06)] sm:p-8 dark:border-zinc-800 dark:bg-zinc-900"
	>
		<div class="mx-auto max-w-xl">
			<h1 class="text-2xl font-bold tracking-tight text-slate-900 md:text-3xl dark:text-zinc-100">
				Lisensi
			</h1>
			<p class="mt-2.5 text-sm leading-relaxed text-slate-600 dark:text-zinc-400">
				Perangkat lunak ini bersifat tertutup (bukan open source) dan dilisensikan secara khusus
				untuk penggunaan internal SMK Pratama Mulya Karawang.
			</p>
			<div
				class="mt-4 inline-flex flex-wrap items-center justify-center gap-x-2 gap-y-1 rounded-full border border-slate-200 bg-slate-50 px-3.5 py-1.5 text-xs text-slate-700 dark:border-zinc-700 dark:bg-zinc-800/70 dark:text-zinc-300"
			>
				<span>
					Hak Cipta © 2026
					<strong class="font-semibold text-slate-900 dark:text-zinc-100">Amara Thuridha</strong>
				</span>
				<span aria-hidden="true">·</span>
				<a
					href="https://athuridha.space"
					target="_blank"
					rel="noreferrer"
					class="font-semibold text-blue-600 hover:underline dark:text-blue-400"
				>
					athuridha.space
				</a>
			</div>
		</div>
	</section>

	<section class="grid gap-4 sm:grid-cols-3">
		<div
			class="flex gap-3 rounded-2xl border border-slate-200/75 bg-white p-4 shadow-[0_2px_10px_-4px_rgba(15,23,42,0.06)] dark:border-zinc-800 dark:bg-zinc-900"
		>
			<Icon name="school" class="mt-0.5 h-5 w-5 shrink-0 text-blue-600 dark:text-blue-400" />
			<div>
				<p class="text-sm font-bold text-slate-900 dark:text-zinc-100">Khusus SMK Pratama Mulya</p>
				<p class="mt-0.5 text-xs leading-relaxed text-slate-600 dark:text-zinc-400">
					Hak pakai diberikan secara eksklusif untuk operasional internal SMK Pratama Mulya
					Karawang.
				</p>
			</div>
		</div>
		<div
			class="flex gap-3 rounded-2xl border border-slate-200/75 bg-white p-4 shadow-[0_2px_10px_-4px_rgba(15,23,42,0.06)] dark:border-zinc-800 dark:bg-zinc-900"
		>
			<Icon name="lock" class="mt-0.5 h-5 w-5 shrink-0 text-red-600 dark:text-red-400" />
			<div>
				<p class="text-sm font-bold text-slate-900 dark:text-zinc-100">
					Tertutup (Bukan Open Source)
				</p>
				<p class="mt-0.5 text-xs leading-relaxed text-slate-600 dark:text-zinc-400">
					Kode sumber dan aplikasi tidak bersifat terbuka. Dilarang menyalin, memodifikasi, atau
					membagikan ulang.
				</p>
			</div>
		</div>
		<div
			class="flex gap-3 rounded-2xl border border-slate-200/75 bg-white p-4 shadow-[0_2px_10px_-4px_rgba(15,23,42,0.06)] dark:border-zinc-800 dark:bg-zinc-900"
		>
			<Icon name="info" class="mt-0.5 h-5 w-5 shrink-0 text-emerald-700 dark:text-emerald-400" />
			<div>
				<p class="text-sm font-bold text-slate-900 dark:text-zinc-100">Hak Cipta Dilindungi</p>
				<p class="mt-0.5 text-xs leading-relaxed text-slate-600 dark:text-zinc-400">
					Seluruh hak cipta dimiliki oleh Amara Thuridha (athuridha.space). Penggunaan pihak lain
					wajib izin tertulis.
				</p>
			</div>
		</div>
	</section>

	<section
		class="space-y-4 rounded-2xl border border-slate-200/75 bg-white p-5 shadow-[0_2px_10px_-4px_rgba(15,23,42,0.06)] dark:border-zinc-800 dark:bg-zinc-900"
	>
		<h2 class="text-base font-bold text-slate-900 dark:text-zinc-100">Hak Penggunaan Terbatas</h2>
		<ul
			class="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-slate-50/70 dark:divide-zinc-800 dark:border-zinc-800 dark:bg-zinc-800/40"
		>
			<li class="flex flex-col gap-1 p-4">
				<p class="text-sm font-semibold text-slate-900 dark:text-zinc-100">
					Operasional internal sekolah
				</p>
				<p class="text-xs leading-relaxed text-slate-600 dark:text-zinc-400">
					Digunakan oleh kepala sekolah, operator, guru, wali kelas, pembina, dan orang tua/wali
					murid SMK Pratama Mulya Karawang sesuai akun resmi.
				</p>
			</li>
			<li class="flex flex-col gap-1 p-4">
				<p class="text-sm font-semibold text-slate-900 dark:text-zinc-100">
					Lingkungan resmi sekolah
				</p>
				<p class="text-xs leading-relaxed text-slate-600 dark:text-zinc-400">
					Dijalankan pada infrastruktur dan domain resmi yang dikelola untuk SMK Pratama Mulya
					Karawang.
				</p>
			</li>
			<li class="flex flex-col gap-1 p-4">
				<p class="text-sm font-semibold text-slate-900 dark:text-zinc-100">
					Pemeliharaan terotorisasi
				</p>
				<p class="text-xs leading-relaxed text-slate-600 dark:text-zinc-400">
					Pembaruan, konfigurasi, dan pengembangan hanya dilakukan oleh pengembang atau pihak dengan
					izin tertulis dari pemegang hak cipta.
				</p>
			</li>
		</ul>
	</section>

	<section
		class="space-y-4 rounded-2xl border border-slate-200/75 bg-white p-5 shadow-[0_2px_10px_-4px_rgba(15,23,42,0.06)] dark:border-zinc-800 dark:bg-zinc-900"
	>
		<h2 class="text-base font-bold text-slate-900 dark:text-zinc-100">Larangan</h2>
		<p class="text-sm text-slate-700 dark:text-zinc-300">
			Perangkat lunak ini <strong class="text-red-700 dark:text-red-400">tidak boleh</strong> digunakan
			di luar ketentuan lisensi:
		</p>
		<ul
			class="list-disc space-y-1.5 pl-5 text-xs leading-relaxed text-slate-700 dark:text-zinc-300"
		>
			<li>
				Menggunakan perangkat lunak ini untuk sekolah, lembaga, instansi, atau pihak lain di luar
				SMK Pratama Mulya Karawang.
			</li>
			<li>
				Menyalin, menggandakan, memublikasikan, atau mendistribusikan ulang sebagian maupun seluruh
				kode sumber atau aplikasi ini.
			</li>
			<li>
				Memodifikasi, melakukan rekayasa balik (reverse engineering), atau membuat karya turunan
				dari perangkat lunak ini.
			</li>
			<li>
				Menjual, menyewakan, memindahtangankan lisensi, atau memonetisasi perangkat lunak ini dalam
				bentuk apa pun.
			</li>
			<li>Menghapus atau mengubah pemberitahuan hak cipta dan identitas pemegang lisensi.</li>
		</ul>
		<div
			role="alert"
			class="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200"
		>
			<Icon name="alert" class="mt-0.5 h-4 w-4 shrink-0" />
			<span>
				Membutuhkan izin resmi atau kerja sama lisensi untuk instansi lain? Hubungi Amara Thuridha
				melalui
				<a
					href="https://athuridha.space"
					target="_blank"
					rel="noreferrer"
					class="font-semibold underline hover:opacity-80">athuridha.space</a
				>.
			</span>
		</div>
	</section>

	<section class="grid gap-4 lg:grid-cols-2">
		<div
			class="space-y-3 rounded-2xl border border-slate-200/75 bg-white p-5 shadow-[0_2px_10px_-4px_rgba(15,23,42,0.06)] dark:border-zinc-800 dark:bg-zinc-900"
		>
			<h2 class="text-base font-bold text-slate-900 dark:text-zinc-100">
				Kepemilikan &amp; Lisensi
			</h2>
			<ul
				class="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-slate-50/70 dark:divide-zinc-800 dark:border-zinc-800 dark:bg-zinc-800/40"
			>
				<li class="flex flex-col gap-1 p-3.5">
					<p class="text-xs font-bold text-slate-900 dark:text-zinc-100">Pemegang hak cipta</p>
					<p class="text-xs text-slate-600 dark:text-zinc-400">
						Amara Thuridha (<a
							href="https://athuridha.space"
							target="_blank"
							rel="noreferrer"
							class="font-medium text-blue-600 hover:underline dark:text-blue-400"
							>https://athuridha.space</a
						>)
					</p>
				</li>
				<li class="flex flex-col gap-1 p-3.5">
					<p class="text-xs font-bold text-slate-900 dark:text-zinc-100">Penerima hak pakai</p>
					<p class="text-xs text-slate-600 dark:text-zinc-400">SMK Pratama Mulya Karawang</p>
				</li>
				<li class="flex flex-col gap-1 p-3.5">
					<p class="text-xs font-bold text-slate-900 dark:text-zinc-100">Status lisensi</p>
					<p class="text-xs text-slate-600 dark:text-zinc-400">
						Lisensi tertutup (Proprietary / All Rights Reserved), bukan open source.
					</p>
				</li>
			</ul>
		</div>

		<div
			class="space-y-3 rounded-2xl border border-slate-200/75 bg-white p-5 shadow-[0_2px_10px_-4px_rgba(15,23,42,0.06)] dark:border-zinc-800 dark:bg-zinc-900"
		>
			<h2 class="text-base font-bold text-slate-900 dark:text-zinc-100">Cakupan Lisensi</h2>
			<p class="text-xs text-slate-700 dark:text-zinc-300">Lisensi ini berlaku untuk:</p>
			<ul
				class="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-slate-50/70 dark:divide-zinc-800 dark:border-zinc-800 dark:bg-zinc-800/40"
			>
				<li class="flex flex-col gap-1 p-3.5">
					<p class="text-xs font-bold text-slate-900 dark:text-zinc-100">Seluruh kode sumber</p>
					<p class="text-xs text-slate-600 dark:text-zinc-400">
						Semua berkas kode dalam sistem e-Rapor ini.
					</p>
				</li>
				<li class="flex flex-col gap-1 p-3.5">
					<p class="text-xs font-bold text-slate-900 dark:text-zinc-100">Aset visual</p>
					<p class="font-mono text-xs text-slate-600 dark:text-zinc-400">
						logo.png, logo.ico, favicon.ico, favicon.png, bipmap2.png
					</p>
				</li>
				<li class="flex flex-col gap-1 p-3.5">
					<p class="text-xs font-bold text-slate-900 dark:text-zinc-100">Ikon pihak ketiga</p>
					<p class="text-xs text-slate-600 dark:text-zinc-400">
						<code>src/lib/icons/</code> berasal dari Feather Icons (lisensi MIT).
					</p>
				</li>
			</ul>
			<p class="text-xs text-slate-500 dark:text-zinc-400">
				Aset lain di luar daftar di atas tetap mengikuti lisensi masing-masing.
			</p>
		</div>
	</section>

	<section
		class="space-y-3 rounded-2xl border border-slate-200/75 bg-white p-5 shadow-[0_2px_10px_-4px_rgba(15,23,42,0.06)] dark:border-zinc-800 dark:bg-zinc-900"
	>
		<h2 class="text-base font-bold text-slate-900 dark:text-zinc-100">Penafian</h2>
		<div
			role="alert"
			class="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-3 text-xs leading-relaxed text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200"
		>
			<Icon name="alert" class="mt-0.5 h-4 w-4 shrink-0" />
			<span>
				Perangkat lunak ini disediakan <strong>"sebagaimana adanya"</strong> (AS IS), tanpa jaminan dalam
				bentuk apa pun, baik tersurat maupun tersirat. Pemegang hak cipta tidak bertanggung jawab atas
				kerusakan, kehilangan data, gangguan operasional, atau kerugian lainnya yang timbul akibat penggunaan
				perangkat lunak ini.
			</span>
		</div>
	</section>

	<footer
		class="flex flex-col gap-1 rounded-2xl border border-slate-200/75 bg-white px-5 py-4 text-xs shadow-[0_2px_10px_-4px_rgba(15,23,42,0.06)] sm:flex-row sm:items-center sm:justify-between dark:border-zinc-800 dark:bg-zinc-900"
	>
		<p class="text-slate-600 dark:text-zinc-400">Pemegang hak cipta &amp; lisensi</p>
		<a
			class="font-semibold text-slate-900 hover:underline dark:text-zinc-100"
			href="https://athuridha.space"
			target="_blank"
			rel="noreferrer">Amara Thuridha, athuridha.space</a
		>
	</footer>
</div>
