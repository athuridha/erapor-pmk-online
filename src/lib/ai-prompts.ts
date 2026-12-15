export type TeknikPenilaianPromptOption = {
	id: number;
	nama: string;
	singkatan: string;
	keterangan?: string | null;
};

export type GenerateTpPromptInput = {
	capaianPembelajaran?: string;
	mapelNama: string;
	kelasLabel: string;
	semesterAktif: string;
	maxLingkupMateri: number;
	maxTujuanPembelajaran: number;
	tingkatLabel?: string | null;
	fase?: string | null;
	jurusanKode?: string | null;
	jurusanNama?: string | null;
	jenjangLabel?: string | null;
	teknikPenilaianOptions?: TeknikPenilaianPromptOption[];
	sertakanSumatif?: boolean;
	sumatifPerTp?: boolean;
};

const TEKNIK_SYNONYMS: Array<{ patterns: RegExp; targetKeywords: string[] }> = [
	{
		patterns: /(kinerja|praktik|praktek|unjuk\s*kerja|demonstrasi|simulasi|lab|praktikum)/i,
		targetKeywords: ['kinerja', 'praktik', 'kj']
	},
	{
		patterns: /(tes\s*tulis|tertulis|ujian|ulangan|kuis|pilihan\s*ganda|uraian|essai|esai)/i,
		targetKeywords: ['tes tulis', 'tulis', 'tt']
	},
	{
		patterns: /(tes\s*lisan|lisan|wawancara|tanya\s*jawab|presentasi\s*lisan)/i,
		targetKeywords: ['tes lisan', 'lisan', 'tl']
	},
	{
		patterns: /(penugasan|tugas|mandiri|pekerjaan\s*rumah|\bpr\b|lkpd)/i,
		targetKeywords: ['penugasan', 'tugas', 'tg']
	},
	{
		patterns: /(portofolio|dokumentasi|rekam\s*jejak|kumpulan\s*karya)/i,
		targetKeywords: ['portofolio', 'pf']
	},
	{
		patterns: /(proyek|projek|karya|produk|investigasi|rancang)/i,
		targetKeywords: ['proyek', 'projek', 'pr']
	},
	{
		patterns: /(observasi|pengamatan|sikap|ceklis|checklist)/i,
		targetKeywords: ['observasi', 'pengamatan', 'ob']
	}
];

function stripPunct(value: string): string {
	return value
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, ' ')
		.replace(/\s+/g, ' ')
		.trim();
}

export function resolveTeknikPenilaianId(
	rawValue: string | number | null | undefined,
	options: TeknikPenilaianPromptOption[]
): number | null {
	if (!options.length || rawValue == null) return null;

	if (typeof rawValue === 'number') {
		return options.some((opt) => opt.id === rawValue) ? rawValue : null;
	}

	const trimmed = String(rawValue).trim();
	if (!trimmed) return null;

	if (/^\d+$/.test(trimmed)) {
		const numericId = Number(trimmed);
		const byId = options.find((opt) => opt.id === numericId);
		if (byId) return byId.id;
	}

	const lower = trimmed.toLowerCase().replace(/\s+/g, ' ');
	for (const opt of options) {
		if (opt.nama.trim().toLowerCase() === lower || opt.singkatan.trim().toLowerCase() === lower) {
			return opt.id;
		}
	}

	const cleanInput = stripPunct(lower);
	if (cleanInput) {
		for (const opt of options) {
			if (stripPunct(opt.nama) === cleanInput || stripPunct(opt.singkatan) === cleanInput) {
				return opt.id;
			}
		}

		for (const rule of TEKNIK_SYNONYMS) {
			if (!rule.patterns.test(lower)) continue;
			for (const kw of rule.targetKeywords) {
				const matched = options.find((opt) => {
					const namaClean = stripPunct(opt.nama);
					const singkatanClean = stripPunct(opt.singkatan);
					return namaClean.includes(kw) || singkatanClean === kw;
				});
				if (matched) return matched.id;
			}
		}

		for (const opt of options) {
			const namaClean = stripPunct(opt.nama);
			const singkatanClean = stripPunct(opt.singkatan);
			if (
				(namaClean.length >= 4 &&
					(cleanInput.includes(namaClean) || namaClean.includes(cleanInput))) ||
				(singkatanClean.length >= 2 && cleanInput === singkatanClean)
			) {
				return opt.id;
			}
		}
	}

	return null;
}

export function formatFaseLabel(fase: string | null | undefined): string {
	const trimmed = (fase ?? '').trim();
	if (!trimmed) return '';
	if (/^fase\s+/i.test(trimmed)) {
		const suffix = trimmed.replace(/^fase\s+/i, '').trim();
		return suffix ? `Fase ${suffix.toUpperCase()}` : '';
	}
	return `Fase ${trimmed.toUpperCase()}`;
}

export function formatJurusanLabel(
	jurusanKode?: string | null,
	jurusanNama?: string | null
): string {
	const kode = (jurusanKode ?? '').trim().toUpperCase();
	const nama = (jurusanNama ?? '').trim();
	if (nama && kode && nama.toUpperCase() !== kode) {
		return `${nama} (${kode})`;
	}
	return nama || kode;
}

export function buildGenerateTpPrompt(input: GenerateTpPromptInput): string {
	const cp = (input.capaianPembelajaran ?? '').trim();
	const faseClean = formatFaseLabel(input.fase);
	const jurusanLine = formatJurusanLabel(input.jurusanKode, input.jurusanNama);
	const tingkatTrim = (input.tingkatLabel ?? '').trim();
	const kelasBase = input.kelasLabel.trim();
	const kelasLine =
		tingkatTrim &&
		kelasBase &&
		!kelasBase.toLowerCase().includes(`tingkat ${tingkatTrim.toLowerCase()}`)
			? `Tingkat ${tingkatTrim} (${kelasBase})`
			: kelasBase;

	const contextLines = [
		`- Mata Pelajaran: ${input.mapelNama.trim()}`,
		input.jenjangLabel?.trim() ? `- Jenjang: ${input.jenjangLabel.trim()}` : '',
		kelasLine ? `- Kelas: ${kelasLine}` : '',
		faseClean ? `- Fase: ${faseClean}` : '',
		jurusanLine ? `- Jurusan / Kompetensi Keahlian: ${jurusanLine}` : '',
		input.semesterAktif.trim() ? `- Semester: ${input.semesterAktif.trim()}` : ''
	].filter(Boolean);

	const sourceInstruction = cp
		? `CAPAIAN PEMBELAJARAN / CATATAN TAMBAHAN:
${cp}

Berdasarkan konteks pembelajaran dan Capaian Pembelajaran di atas, generate maksimal ${input.maxLingkupMateri} Lingkup Materi, tiap lingkup materi maksimal terdiri atas ${input.maxTujuanPembelajaran} Tujuan Pembelajaran.`
		: `Capaian Pembelajaran belum diisi manual. Susun langsung Lingkup Materi dan Tujuan Pembelajaran yang paling relevan dengan Kurikulum Merdeka${input.jenjangLabel?.trim() ? ` jenjang ${input.jenjangLabel.trim()}` : ''} untuk mata pelajaran, kelas/tingkat, fase, semester${jurusanLine ? `, serta konteks kejuruan ${jurusanLine}` : ''} di atas. Generate maksimal ${input.maxLingkupMateri} Lingkup Materi, tiap lingkup materi maksimal terdiri atas ${input.maxTujuanPembelajaran} Tujuan Pembelajaran.`;

	const teknikOptions = (input.teknikPenilaianOptions ?? []).filter((opt) => opt.nama?.trim());
	const hasTeknikOptions = teknikOptions.length > 0;
	const teknikBlock = hasTeknikOptions
		? `

PILIHAN TEKNIK PENILAIAN TERSEDIA:
${teknikOptions
	.map(
		(opt) =>
			`- ${opt.nama.trim()} (${opt.singkatan.trim()})${opt.keterangan?.trim() ? `: ${opt.keterangan.trim()}` : ''}`
	)
	.join('\n')}

Pilih teknikPenilaian yang paling tepat untuk SETIAP Tujuan Pembelajaran berdasarkan kompetensi yang dinilai (mis. keterampilan/praktik -> Kinerja / Praktik, pembuatan karya -> Proyek, pemahaman konsep -> Tes Tulis atau Penugasan, sikap/proses -> Observasi). Nilai "teknikPenilaian" HARUS persis sama dengan salah satu nama pada daftar PILIHAN TEKNIK PENILAIAN TERSEDIA di atas.`
		: '';

	const perTp = input.sertakanSumatif && input.sumatifPerTp;
	const technique = teknikOptions[0]?.nama.trim() ?? '';
	const sumatif = {
		deskripsi: 'kompetensi yang dibuktikan murid secara mandiri',
		teknikPenilaian: technique,
		contohTugas: 'contoh tugas singkat dan hasil yang dapat diperiksa'
	};
	const instruksiS = input.sertakanSumatif
		? [
				'TP adalah kompetensi yang hendak dicapai. Pilih teknik formatif (F) untuk umpan balik selama latihan.',
				perTp
					? 'Di DALAM setiap objek tujuanPembelajaran tambahkan satu objek sumatif (S) khusus untuk mengukur TP itu. Jangan menggabungkan beberapa TP.'
					: 'Tambahkan satu objek sumatif (S) per lingkup untuk mengukur gabungan TP dalam lingkup itu.',
				'Deskripsi S harus menunjukkan ketercapaian TP melalui kinerja atau hasil terukur sesuai konteks jurusan. Awali dengan kata kerja huruf kecil, maksimal 95 karakter, cocok setelah kata "mampu" di rapor.',
				'Pilih teknikPenilaian S sesuai bukti yang diperlukan, misalnya praktik, proyek atau tes tertulis. Pada contohTugas tulis satu tugas mandiri yang spesifik beserta kriteria keberhasilannya, maksimal 160 karakter.',
				'Jangan buat asesmen akhir semester (AS), skor atau nama murid.'
			].join(' ')
		: '';
	const exampleTp =
		hasTeknikOptions || perTp
			? {
					deskripsi: 'tujuan pembelajaran 1',
					teknikPenilaian: technique,
					...(perTp ? { sumatif } : {})
				}
			: 'tujuan pembelajaran 1';
	const jsonExample = JSON.stringify({
		lingkupMateri: [
			{
				nama: 'nama lingkup materi',
				tujuanPembelajaran: [exampleTp],
				...(input.sertakanSumatif && !perTp ? { sumatif } : {})
			}
		]
	});

	return `KONTEKS PEMBELAJARAN:
${contextLines.join('\n')}

${sourceInstruction} Tujuan Pembelajaran harus terstruktur menggunakan Taksonomi SOLO yang akan digunakan pada pendekatan pembelajaran mendalam. Tujuan Pembelajaran gunakan huruf kecil di awal kalimat, tanpa titik di akhir kalimat, maksimal 95 karakter. Pilih hanya materi yang relevan. Tidak perlu memenuhi jumlah maksimal atau mengulang TP. ${instruksiS}${teknikBlock}

Jawab HANYA dengan JSON tanpa teks lain, dengan format:
${jsonExample}`;
}

export type RpmPromptInput = {
	mapelNama: string;
	kelasLabel: string;
	fase: string | null;
	capaianPembelajaran?: string;
	lingkupMateri: string;
	tujuanPembelajaran: string[];
	inputCustom: string;
	karakteristik?: string;
	profilLulusan?: string[];
	jurusanKode?: string | null;
	jurusanNama?: string | null;
	jenjangLabel?: string | null;
};

export const RPM_CHUNK_MAP = {
	all: {
		keys: ['k1', 'k2', 'k3', 'k4', 'k5', 'k6', 'k7', 'k8', 'k9', 'k10', 'k11', 'k12', 'k13', 'k14'],
		items: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]
	},
	desain: { keys: ['k1', 'k2', 'k3', 'k4', 'k5', 'k6'], items: [1, 2, 3, 4, 5, 6] },
	pengalaman: { keys: ['k7', 'k8', 'k9', 'k10', 'k11'], items: [7, 8, 9, 10, 11] },
	asesmen: { keys: ['k12', 'k13', 'k14'], items: [12] }
} as const;

export function buildRpmPrompt(input: RpmPromptInput, chunk: keyof typeof RPM_CHUNK_MAP): string {
	const { mapelNama, kelasLabel, fase } = input;
	const faseClean = formatFaseLabel(fase);
	const jurusanLine = formatJurusanLabel(input.jurusanKode, input.jurusanNama);
	const jenjangClean = (input.jenjangLabel ?? '').trim();
	const capaianPembelajaran = (input.capaianPembelajaran ?? '').trim();
	const lingkupMateri = input.lingkupMateri.trim();
	const tujuanPembelajaran = input.tujuanPembelajaran.map((tp, i) => `${i + 1}. ${tp}`).join('\n');
	const inputCustom = input.inputCustom.trim();
	const karakteristik = input.karakteristik?.trim();
	const profilLulusan = (input.profilLulusan ?? []).map((d) => d.trim()).filter(Boolean);
	const dimensiText =
		profilLulusan.length > 0
			? profilLulusan.map((d, i) => `${i + 1}. ${d}`).join('\n')
			: '(belum dipilih)';

	const spec = RPM_CHUNK_MAP[chunk];
	const nAsesmen = Math.max(input.tujuanPembelajaran?.length ?? 0, 1);
	const nTP = input.tujuanPembelajaran?.length ?? 0;
	const baseKeys: string[] = [];
	for (let i = 1; i <= 11; i++) baseKeys.push(`k${i}`);
	for (let i = 0; i < nAsesmen; i++) baseKeys.push(`k${12 + i}`);
	for (let i = 0; i < nTP; i++) baseKeys.push(`k${12 + nAsesmen + i}`);
	const keys: readonly string[] =
		chunk === 'all' || (spec.keys[0] ?? '').startsWith('k12') ? baseKeys : spec.keys;
	const itTp = `0. TUJUAN PEMBELAJARAN — TULIS ULANG dalam RUMUSAN ABCD untuk setiap TP yang dipilih (jangan mengubah makna): berbentuk "(condition), murid dapat (behavior) (degree)". Condition diawali "melalui/by/…" (mis. "Melalui diskusi kelompok", "Dengan mengamati tayangan video", "Melalui proyek"), degree memakai kata TERUKUR/dinilai (mis. "dengan tepat", "secara runtut", "sesuai kriteria"). Contoh: TP "menyebutkan contoh keberagaman budaya di lingkungan tempat tinggal" → "Melalui diskusi kelompok, murid dapat menyebutkan contoh keberagaman budaya di lingkungan tempat tinggal dengan tepat". JUMLAH sesuai TP yang dipilih (${nTP}). CONDITION yang kamu tulis pada tiap rumusan WAJIB konsisten muncul di "Metode Pembelajaran:" pada bagian "model" (mis. condition "melalui diskusi" ⇒ Metode memuat "diskusi") DAN benar-benar dilaksanakan di langkah-langkah kegiatan pembelajaran.`;

	const jurusanSuffix = jurusanLine ? ` jurusan ${jurusanLine}` : '';
	const it1 = `1. "karakteristik": ${
		karakteristik
			? `gunakan persis teks berikut: "${karakteristik}"`
			: `deskripsi singkat karakteristik umum peserta didik ${kelasLabel}${jurusanSuffix} yang menjadi dasar pembelajaran (mis. keragaman gaya belajar, tingkat keingintahuan, kemampuan berinkuiri), maksimal 1–2 kalimat. JANGAN mulai dengan frasa "Peserta didik kelas …", langsung tulis karakteristiknya saja (mis. "memiliki rasa ingin tahu tinggi terhadap lingkungan sekitar dan menyukai belajar berbasis pengalaman langsung").`
	}`;
	const it2 = `2. "model": nama dan strategi model pembelajaran yang paling cocok untuk tujuan pembelajaran di baris pertama, lalu baris berikutnya adalah "Langkah:", baris berikutnya deretan tahapan utamanya dengan tanda panah (→), lalu baris berikutnya "Metode Pembelajaran:" diikuti daftar metode yang digunakan (dipisah koma, mis. diskusi kelompok kecil, presentasi, tanya jawab, demonstrasi). Format persis seperti ini:
Model Pembelajaran Inkuiri (Inquiry Learning) dengan integrasi kegiatan role playing dan pembuatan poster.
Langkah:
Orientasi → Merumuskan masalah → Mengumpulkan data → Menganalisis data → Menyimpulkan → Refleksi
Metode Pembelajaran:
Diskusi kelompok kecil, presentasi, dan tanya jawab
Urutan tahapan pada "Langkah:" ini WAJIB dipakai persis (dengan urutan yang sama) sebagai penanda langkah-langkah pada fase memahami dan mengaplikasi. Seluruh metode pada "Metode Pembelajaran:" ini WAJIB benar-benar muncul dan diterapkan di dalam langkah-langkah kegiatan pembelajaran (mis. diskusi kelompok kecil tampak pada salah satu langkah, presentasi tampak pada langkah lain).`;
	const it3 = `3. "lintasDisiplinIlmu": keterkaitan lintas disiplin ilmu dengan 2–3 mata pelajaran lain beserta aktivitas konkretnya, sebagai daftar bernomor, contoh: "1. Bahasa Indonesia (membaca dan menulis laporan hasil observasi)" lalu "2. Seni Budaya (membuat poster pelestarian)". Setiap aktivitas lintas disiplin ini WAJIB diwujudkan sebagai langkah kegiatan nyata di fase "memahami" dan/atau "mengaplikasi".`;
	const it4 = `4. "kemitraanPembelajaran": TIDAK WAJIB. Hanya isi bila materi pembelajaran memang memerlukan kemitraan dengan pihak luar, misalnya penanggulangan bencana, kunjungan industri, praktik lapangan, atau materi yang menuntut narasumber/masyarakat/profesi lain. ANALISA tujuan pembelajaran yang dipilih: bila TIDAK memerlukan pihak luar, isi kunci ini dengan STRING KOSONG "". Bila diisi, tulis mitra + bentuk kolaborasinya (1–2 kalimat) dan mitra itu HARUS benar-benar dilibatkan di langkah "memahami" dan/atau "mengaplikasi".`;
	const it5 = `5. "lingkunganPembelajaran": pengaturan lingkungan belajar yang mendukung ketercapaian tujuan (tempat, penataan, suasana), 1–2 kalimat.`;
	const it6 = `6. "pemanfaatanDigital": pemanfaatan teknologi digital yang relevan dengan tujuan pembelajaran (misal video animasi, simulasi, aplikasi interaktif), 1–2 kalimat. Media digital yang disebutkan di sini WAJIB dipakai kembali secara nyata di langkah "memahami" dan/atau "mengaplikasi".`;
	const it7 = `7. "kegiatanAwal": PERSIS TIGA langkah bernomor (1., 2., 3., …). DUA langkah pertama WAJIB berurutan: (1) berdoa bersama sesuai keyakinan masing-masing, (2) mengecek kehadiran dan kesiapan belajar murid. Langkah-langkah pembuka yang memang dilakukan guru (berdoa dipimpin, cek kehadiran, persiapan peralatan) boleh memakai GURU sebagai subjek — contoh: "Guru mengecek kehadiran dan membimbing murid menyiapkan perlengkapan belajar". Selanjutnya kegiatan yang membangun kesadaran (berkesadaran) dan motivasi murid, dijelaskan RINCI: siapa melakukan apa (guru dan murid), bagaimana, dan perkiraan durasi dalam menit; bila sesuai sertakan ice breaking. Kegiatan awal HARUS mengakomodir pengalaman belajar yang beragam sesuai karakteristik murid (diferensiasi pembuka, pilihan kegiatan sesuai gaya belajar/kesiapan/minat) dan menyebutkan diferensiasinya. Terapkan nilai Dimensi Profil Lulusan yang dipilih secara konkret di langkah TANPA menyebut nama dimensinya.`;
	const it8 = `8. "memahami": TIGA hingga ENAM langkah BERNOMOR (1., 2., 3., …) yang berurutan PERSIS mengikuti tahapan "Langkah:" pada "model". Setiap langkah dijelaskan RINCI: aktivitas guru, aktivitas murid, media/bahan yang digunakan, dan perkiraan durasi dalam menit, lalu diakhiri penanda "(tahapan model - N menit)", contoh: "1. Murid mengamati tayangan video 'Jejak Budaya' yang dipandu guru, lalu mengidentifikasi contoh keberagaman budaya (mengumpulkan data - 10 menit)." Terapkan nilai Dimensi Profil Lulusan secara konkret TANPA menyebut nama dimensinya, memakai media digital dari "pemanfaatanDigital", kegiatan lintas disiplin dari "lintasDisiplinIlmu" dengan penanda "(Bahasa Indonesia: …)", dan bila "kemitraanPembelajaran" terisi, melibatkan mitra tersebut dengan penandanya (mis. "(bersama narasumber budayawan)"). Tiap langkah memuat aktivitas konkret dengan media nyata dan, bila ada pertanyaan/instruksi, ditulis lengkap dalam tanda kutip.`;
	const it9 = `9. "mengaplikasi": TIGA hingga ENAM langkah BERNOMOR (1., 2., 3., …) yang MELANJUTKAN urutan tahapan "Langkah:" pada "model" dari fase memahami. Setiap langkah dijelaskan RINCI: aktivitas guru, aktivitas murid, media/bahan, dan perkiraan durasi dalam menit, lalu diakhiri penanda "(tahapan model - N menit)", contoh: "2. Murid berdiskusi dalam kelompok kecil merumuskan masalah terkait pelestarian budaya lokal dengan bimbingan guru menggunakan worksheet digital terstruktur (merumuskan masalah - 12 menit)." Terapkan nilai Dimensi Profil Lulusan secara konkret TANPA menyebut nama dimensinya, memakai media digital dari "pemanfaatanDigital", kegiatan lintas disiplin dari "lintasDisiplinIlmu" dengan penanda "(Seni Budaya dan Prakarya: membuat poster)", dan bila "kemitraanPembelajaran" terisi, melibatkan mitra tersebut dengan penandanya (mis. "(bersama narasumber budayawan)"). Tiap langkah memuat aktivitas konkret dengan media nyata dan, bila ada pertanyaan/instruksi, ditulis lengkap dalam tanda kutip. Contoh format langkah: "Murid bekerja dalam kelompok kecil merancang poster ajakan melestarikan budaya lokal secara gotong royong (membuat produk - 15 menit)".`;
	const it10 = `10. "merefleksi": DUA hingga TIGA langkah fase Merefleksi dengan prinsip berkesadaran dan bermakna, sebagai daftar bernomor. Setiap langkah dijelaskan RINCI: bentuk refleksi, pertanyaan pemantik, dan perkiraan durasi dalam menit. Terapkan nilai Dimensi Profil Lulusan melalui pertanyaan/aktivitas refleksi TANPA menyebut nama dimensinya. Pertanyaan pemantik ditulis LENGKAP dalam tanda kutip, contoh: Murid menuliskan satu hal berharga dan menjawab pemantik "Bagaimana pengalaman belajarmu hari ini memengaruhimu?" (5 menit).`;
	const it11 = `11. "penutup": DUA langkah penutup yang bermakna dan menggembirakan, sebagai daftar bernomor dengan perkiraan durasi dalam menit. WAJIB menyertakan penegasan nilai-nilai yang telah dikembangkan hari ini TANPA menyebut nama dimensinya. RINCIKAN pula langkah yang memfasilitasi tindakan saling memuliakan antara guru dan murid pada kegiatan akhir: misalnya saling mengucapkan terima kasih, saling mengapresiasi kontribusi, murid menyampaikan penghargaan kepada guru dan sebaliknya, salam hangat/doa penutup, serta penguatan nilai saling menghormati. Jelaskan siapa melakukan apa agar tindakan saling memuliakan itu jelas.`;
	const it12 = `12. "asesmen": buat Assessment for Learning SEBANYAK JUMLAH TUJUAN PEMBELAJARAN yang dipilih di atas (satu assessment utk satu TP). Bila TP berjumlah ${nAsesmen}, buat ${nAsesmen} assessment. TIDAK BOLEH ADA YANG KOSONG. Bagian "Aspek yang Dinilai:" pada tiap assessment HARUS mencantumkan kompetensi dari TP yang menjadi sasarannya. Tiap item memuat tiga bagian berlabel "Teknik & Instrumen:", "Aspek yang Dinilai:", dan "Prinsip Assessment:", dipisahkan baris. Contoh format per item:
Teknik & Instrumen:
Observasi proses inkuiri dan keterlibatan dalam role playing menggunakan lembar observasi.
Aspek yang Dinilai:
Keaktifan, rasa ingin tahu, kemampuan bekerja sama.
Prinsip Assessment:
Menilai proses dan keterlibatan murid selama pembelajaran.`;

	const ITEMS: Record<number, string> = {
		1: it1,
		2: it2,
		3: it3,
		4: it4,
		5: it5,
		6: it6,
		7: it7,
		8: it8,
		9: it9,
		10: it10,
		11: it11,
		12: it12
	};
	const selectedItems = spec.items.map((n) => ITEMS[n]).join('\n');
	const introBlock = chunk === 'all' || chunk === 'desain' ? itTp : '';

	const KEY_USAGE: Record<string, string> = {
		k1: 'karakteristik murid',
		k2: 'model pembelajaran dan langkahnya',
		k3: 'lintas disiplin ilmu',
		k4: 'kemitraan pembelajaran',
		k5: 'lingkungan pembelajaran',
		k6: 'pemanfaatan digital',
		k7: 'kegiatan awal',
		k8: 'langkah memahami',
		k9: 'langkah mengaplikasi',
		k10: 'langkah merefleksi',
		k11: 'penutup'
	};
	for (let i = 0; i < nAsesmen; i++) KEY_USAGE[`k${12 + i}`] = `asesmen for learning #${i + 1}`;
	for (let i = 0; i < nTP; i++)
		KEY_USAGE[`k${12 + nAsesmen + i}`] = `tujuan pembelajaran ABCD #${i + 1}`;
	const formatJson = `{${keys.map((k) => `"${k}":"${KEY_USAGE[k]}"`).join(',')}}`;

	const pentingBlock = `Berdasarkan data di atas, buatlah elemen-elemen yang diminta berikut. PENTING: seluruh langkah kegiatan pembelajaran (kegiatan awal, memahami, mengaplikasi, merefleksi, penutup) dan asesmen HARUS menerapkan Dimensi Profil Lulusan yang dipilih di atas secara KONKRET di dalam aktivitasnya, tetapi JANGAN menyebutkan nama dimensi di dalam teks langkah — wujudkan nilai dimensinya lewat aktivitas (mis. kerja sama kelompok, berpikir kritis melalui pertanyaan pemantik, menghargai perbedaan), tanpa menulis "(Dimensi …)". Sesuaikan pula cara, media, ritme, dan tingkat pendampingan dengan karakteristik peserta didik (diferensiasi bila relevan). Media digital yang kamu tulis di "pemanfaatanDigital" WAJIB benar-benar DIPAKAI di dalam langkah-langkah kegiatan pembelajaran: sebutkan kembali penggunaan media digital tersebut secara konkret pada langkah fase "memahami" dan/atau "mengaplikasi" (mis. "guru menayangkan video animasi…", "murid menggunakan aplikasi…"), sehingga isi bagian Pemanfaatan Digital konsisten dengan langkah-langkahnya. Kegiatan lintas disiplin ilmu di "lintasDisiplinIlmu" WAJIB juga benar-benar DIPAKAI di dalam langkah "memahami" dan/atau "mengaplikasi": setiap aktivitas lintas disiplin muncul sebagai langkah kongkret dengan penanda nama mata pelajarannya, mis. "…(Bahasa Indonesia: menyusun teks deskripsi)", "…(Seni Budaya dan Prakarya: mengidentifikasi motif kain tradisional)". Mitra pembelajaran: bila "kemitraanPembelajaran" terisi (hanya untuk materi yang memang memerlukan mitra), mitra itu WAJIB benar-benar DILIBATKAN di dalam langkah kegiatan. Tampilkan keterlibatannya (mis. narasumber, budayawan, masyarakat sekitar, atau profesi lain) sebagai aktivitas nyata di langkah "memahami" dan/atau "mengaplikasi" lengkap dengan penandanya, mis. "…(bersama narasumber budayawan)", "…(kunjungan ke pelaku UMKM setempat)". Bila kunci kemitraan KOSONG, jangan memaksakan mitra di langkah kegiatan.`;

	const brevityBlock = `ATURAN KERINGKASAN (WAJIB):
- Karakteristik maksimal 1 kalimat; model maksimal 5 baris; lintas disiplin 2 butir singkat; kemitraan/lingkungan/pemanfaatan digital masing-masing maksimal 1 kalimat.
- Kegiatan awal 3 langkah; memahami 3-6 langkah (fleksibel sesuai kebutuhan); mengaplikasi 3-6 langkah; merefleksi 2-3 langkah; penutup 2-3 langkah; tiap asesmen maksimal 3 kalimat.
- Setiap langkah TEPAT SATU kalimat langsung ke aktivitas, ditutup penanda "(tahapan - N menit)".
- JANGAN menulis narasi panjang atau penjelasan berlebihan. Tulis langsung aktivitas singkat.`;

	const aturanBlock = `ATURAN PENOMORAN, BAHASA, & SINTAKS MODEL:
- Tiap langkah pada kegiatan awal, memahami, mengaplikasi, merefleksi, dan penutup WAJIB bernomor urut (1., 2., 3., …), tiap langkah pada baris/paragraf tersendiri.
- Seluruh langkah kegiatan ditulis BERPUSAT PADA MURID: murid sebagai pelaku/subjek kalimat, guru hanya pihak yang memfasilitasi/mendampingi. Walaupun kegiatan diarahkan guru, kalimat tetap berfokus pada kegiatan murid. Contoh SALAH: "guru meminta murid mengamati video pembelajaran"; contoh BENAR: "murid mengamati video pembelajaran yang ditampilkan oleh guru". Awali langkah dengan murid sebagai subjek (mis. "murid …", "murid dibimbing oleh guru untuk …"), bukan dengan guru.
- PENGECUALIAN KEGIATAN AWAL: pada "kegiatanAwal", langkah yang memang dilakukan GURU (mis. mengecek kehadiran, memastikan kesiapan/peralatan belajar, memandu doa bersama, menyampaikan pengantar) boleh ditulis dengan GURU sebagai subjek agar kalimat tidak kaku — contoh benar: "Guru mengecek kehadiran dan memastikan kesiapan belajar murid"; "Guru memandu doa bersama". Sedangkan langkah kegiatan inti (memahami/mengaplikasi/dst.) tetap murid-pelaku.
- Setiap langkah kegiatan diakhiri penanda "(tahapan model - N menit)", contoh: "(merumuskan masalah - 12 menit)", "(menganalisis data - 10 menit)", "(menyimpulkan - 8 menit)", "(refleksi - 5 menit)". Gunakan nama tahapan PERSIS dari "Langkah:" model, huruf kecil.
- LANGKAH WAJIB SPESIFIK: tulis aktivitas konkret, bukan frasa umum. Sertakan media/alat nyata (nama video, lembar kerja, aplikasi), hasil/keluaran murid, dan jika ada pertanyaan/instruksi tulis LENGKAP dalam tanda kutip — contoh: Murid menjawab pertanyaan pemantik guru tentang pelajaran berharga yang diperoleh, contoh "Bagaimana cara kita menghargai keragaman tradisi di sekitar tempat tinggal kita?" (5 menit). Jangan menulis "menjawab pertanyaan pemantik" tanpa isi pertanyaannya.
- Setiap langkah kegiatan (kegiatan awal, memahami, mengaplikasi, merefleksi, penutup) TANPA TERKECUALI WAJIB memuat perkiraan waktu berupa "N menit".
- URUTAN SINTAKS WAJIB: seluruh tahapan yang tertulis di "Langkah:" pada "model" (mis. Orientasi → Merumuskan masalah → Mengumpulkan data → Menganalisis data → Menyimpulkan → Refleksi) harus muncul BERURUTAN, lengkap, tanpa lompatan atau penukaran urutan di seluruh langkah kegiatan: tahap Orientasi diwujudkan sebagai langkah orientasi/pengantar (di akhir kegiatan awal atau awal memahami), dilanjutkan tahap berikutnya (Merumuskan masalah, Mengumpulkan data, …) berurutan di memahami dan mengaplikasi. Periksa ulang agar penanda tahap di langkah-langkah mengikuti urutan ini PERSIS.
- Terapkan nilai Dimensi Profil Lulusan secara konkret dalam setiap langkah TANPA menyebutkan nama dimensinya.`;

	const closingBlock = `Seluruh teks dalam bahasa Indonesia yang baik dan benar sesuai EYD, terstruktur, tidak bertele-tele, mudah dipahami, dan relevan dengan capaian serta tujuan pembelajaran yang diberikan. Pastikan seluruh "PERMINTAAN TAMBAHAN DARI GURU" di atas benar-benar diwujudkan di dalam hasil generate.

Jawab HANYA dengan JSON tanpa teks lain, dengan KUNCI NETRAL yang TEPAT sebagai berikut (jangan mengganti atau menambah nama kunci):
${formatJson}
Isi setiap kunci sesuai deskripsi item bernomor di atas (k1=karakteristik, k2=model, k3=lintas, k4=kemitraan, k5=lingkungan, k6=digital, k7=kegiatan awal, k8=memahami, k9=mengaplikasi, k10=merefleksi, k11=penutup, k12–k14=asesmen).`;

	const asesmenNote = keys.some((k) => k.startsWith('k12'))
		? '\nCatatan: setiap "asesmen for learning #N" adalah satu teks utuh (bukan array) yang wajib memuat bagian "Teknik & Instrumen:", "Aspek yang Dinilai:", dan "Prinsip Assessment:". Banyaknya asesmen PERSIS sama dengan jumlah Tujuan Pembelajaran yang dipilih (satu asesmen untuk tiap TP).'
		: '';

	const showPentling = chunk === 'all' || chunk === 'desain' || chunk === 'pengalaman';
	const showAturan = chunk === 'all' || chunk === 'pengalaman';

	const cpText =
		capaianPembelajaran ||
		`(tidak diisi manual; susun selaras dengan Kurikulum Merdeka${jenjangClean ? ` ${jenjangClean}` : ''} untuk mata pelajaran ${mapelNama}, ${kelasLabel}${jurusanSuffix})`;

	return `Kamu adalah pendidik profesional yang ahli dalam Kurikulum Merdeka dan pendekatan Pembelajaran Mendalam (Deep Learning). Buatlah Rencana Pembelajaran Mendalam (RPM) yang berkualitas tinggi, sesuai kaidah penulisan EYD, mudah dipahami, singkat, padat, dan jelas.

DATA PEMBELAJARAN:
- Mata Pelajaran: ${mapelNama}
${jenjangClean ? `- Jenjang: ${jenjangClean}\n` : ''}- Kelas: ${kelasLabel}
${jurusanLine ? `- Jurusan / Kompetensi Keahlian: ${jurusanLine}\n` : ''}- Fase: ${faseClean || 'belum ditentukan'}
- Lingkup Materi: ${lingkupMateri}

CAPAIAN PEMBELAJARAN:
${cpText}

TUJUAN PEMBELAJARAN YANG DIPILIH:
${tujuanPembelajaran || '(belum ada tujuan pembelajaran dipilih)'}

DIMENSI PROFIL LULUSAN YANG DIPILIH (WAJIB diintegrasikan ke dalam langkah-langkah pembelajaran):
${dimensiText}
${karakteristik ? `\nKARAKTERISTIK PESERTA DIDIK (sumber informasi untuk MENYESUAIKAN seluruh langkah pembelajaran):\n${karakteristik}\nGunakan persis teks di atas sebagai isian bagian "karakteristik" (jangan diubah), dan jadikan seluruh langkah kegiatan pembelajaran (kegiatan awal, memahami, mengaplikasi, merefleksi, penutup) serta pemilihan model, media, dan asesmen selaras dengan karakteristik tersebut (mis. diferensiasi, tingkat pendampingan, media yang sesuai, ritme kegiatan).` : ''}
${inputCustom ? `\nPERMINTAAN TAMBAHAN DARI GURU (WAJIB diterapkan pada hasil generate, bukan sekadar komentar):\n${inputCustom}\nJadikan permintaan ini sebagai ketentuan yang harus dipenuhi dalam RPM: misalnya memakai model pembelajaran tertentu, menyertakan kegiatan tertentu (seperti ice breaking), menekankan materi spesifik, atau mengatur kerincian langkah pembelajaran. Integrasikan secara wajar ke elemen dan langkah yang paling sesuai.` : ''}

${showPentling ? `\n${pentingBlock}\n` : ''}
${brevityBlock}
${showAturan ? `\n${aturanBlock}\n` : ''}
${introBlock}

${selectedItems}

${closingBlock}
${asesmenNote}`;
}
