import { formatFaseLabel, formatJurusanLabel } from '$lib/ai-prompts';
import { profilPelajarPancasilaDimensions, type DimensiProfilLulusanKey } from '$lib/statics';

/** Strip em dashes, outer quotes, and stray whitespace from model prose. */
export function sanitizeAiText(
	raw: string,
	options?: { maxLength?: number; stripTrailingPeriod?: boolean; lowercaseStart?: boolean }
): string {
	let text = raw
		.replace(/\u2014/g, ', ')
		.replace(/\s+\u2013\s+/g, ', ')
		.replace(/\r?\n+/g, ' ')
		.replace(/\s+/g, ' ')
		.replace(/\s+,/g, ',')
		.replace(/,\s*,+/g, ',')
		.trim();

	if (
		(text.startsWith('"') && text.endsWith('"')) ||
		(text.startsWith("'") && text.endsWith("'"))
	) {
		text = text.slice(1, -1).trim();
	}

	if (options?.stripTrailingPeriod) {
		text = text.replace(/[.!?]+$/u, '').trim();
	}

	if (options?.lowercaseStart && text.length > 0) {
		// Preserve acronyms like K3, SMK, LAN, SOP at the beginning.
		const firstWord = text.split(/\s+/)[0] ?? '';
		const isAcronym = firstWord.length >= 2 && firstWord === firstWord.toUpperCase();
		if (!isAcronym) {
			text = text.charAt(0).toLocaleLowerCase('id-ID') + text.slice(1);
		}
	}

	if (options?.maxLength && text.length > options.maxLength) {
		const slice = text.slice(0, options.maxLength);
		const lastSpace = slice.lastIndexOf(' ');
		text = (lastSpace > options.maxLength * 0.6 ? slice.slice(0, lastSpace) : slice).trim();
		if (options.stripTrailingPeriod) {
			text = text.replace(/[.,;:!?]+$/u, '').trim();
		}
	}

	return text;
}

/* ==================== 1. Catatan Wali Kelas ==================== */

export type CatatanWaliGaya = 'seimbang' | 'apresiatif' | 'motivasi_khusus';

export type CatatanWaliStudentContext = {
	muridId: number;
	nama: string;
	kelasNama?: string | null;
	fase?: string | null;
	jurusanLabel?: string | null;
	rataRata?: number | null;
	mapelDinilai?: number;
	totalMapel?: number;
	sakit?: number;
	izin?: number;
	alfa?: number;
	ekstrakurikuler?: string[];
	poinTotal?: number;
	poinJumlah?: number;
	catatanSaatIni?: string | null;
};

export type CatatanWaliPromptInput = {
	students: CatatanWaliStudentContext[];
	semesterLabel?: string | null;
	jenjangLabel?: string | null;
	gaya: CatatanWaliGaya;
	arahan?: string | null;
};

export type GeneratedCatatanWaliItem = {
	muridId: number;
	catatan: string;
};

const GAYA_DESC: Record<CatatanWaliGaya, string> = {
	seimbang:
		'Seimbang dan hangat: sebutkan hal positif yang menonjol lalu berikan saran konkret yang membangun untuk semester berikutnya.',
	apresiatif:
		'Apresiatif dan menyemangati: tonjolkan perkembangan baik murid dan dorong untuk terus mempertahankan konsistensinya.',
	motivasi_khusus:
		'Motivasi dan perhatian khusus: berikan dorongan lembut dan arahan nyata pada disiplin, kehadiran, atau ketuntasan belajar tanpa menghakimi.'
};

export function formatStudentContextSummary(student: CatatanWaliStudentContext): string {
	const parts: string[] = [];
	if (typeof student.rataRata === 'number' && Number.isFinite(student.rataRata)) {
		parts.push(`Rata-rata ${student.rataRata.toFixed(1).replace('.', ',')}`);
	}
	if ((student.sakit ?? 0) + (student.izin ?? 0) + (student.alfa ?? 0) > 0) {
		const absen: string[] = [];
		if (student.sakit) absen.push(`S:${student.sakit}`);
		if (student.izin) absen.push(`I:${student.izin}`);
		if (student.alfa) absen.push(`A:${student.alfa}`);
		parts.push(absen.join(' '));
	}
	if (student.ekstrakurikuler && student.ekstrakurikuler.length > 0) {
		parts.push(`Eskul: ${student.ekstrakurikuler.slice(0, 2).join(', ')}`);
	}
	if ((student.poinJumlah ?? 0) > 0) {
		parts.push(`Catatan poin: ${student.poinTotal ?? 0}`);
	}
	return parts.length > 0 ? parts.join(' · ') : 'Data nilai/presensi belum lengkap';
}

export function buildCatatanWaliPrompt(input: CatatanWaliPromptInput): string {
	const studentLines = input.students.map((s) => {
		const detail: string[] = [`ID=${s.muridId}`, `Nama=${s.nama}`];
		if (s.kelasNama) detail.push(`Kelas=${s.kelasNama}`);
		if (s.jurusanLabel) detail.push(`Jurusan=${s.jurusanLabel}`);
		if (typeof s.rataRata === 'number' && Number.isFinite(s.rataRata)) {
			detail.push(
				`RataRataNilai=${s.rataRata.toFixed(1)} (${s.mapelDinilai ?? 0}/${s.totalMapel ?? 0} mapel)`
			);
		}
		if ((s.sakit ?? 0) + (s.izin ?? 0) + (s.alfa ?? 0) > 0) {
			detail.push(`Ketidakhadiran=Sakit:${s.sakit ?? 0}, Izin:${s.izin ?? 0}, Alfa:${s.alfa ?? 0}`);
		} else {
			detail.push('Ketidakhadiran=Tidak ada catatan alfa/sakit/izin');
		}
		if (s.ekstrakurikuler && s.ekstrakurikuler.length > 0) {
			detail.push(`Ekstrakurikuler=${s.ekstrakurikuler.join(', ')}`);
		}
		if ((s.poinJumlah ?? 0) > 0) {
			detail.push(`CatatanTataTertib=${s.poinJumlah} catatan (total poin ${s.poinTotal ?? 0})`);
		}
		if (s.catatanSaatIni?.trim()) {
			detail.push(`CatatanSebelumnya="${s.catatanSaatIni.trim().slice(0, 180)}"`);
		}
		return `- ${detail.join(' | ')}`;
	});

	const arahan = (input.arahan ?? '').trim();

	return `Kamu adalah wali kelas berpengalaman di ${input.jenjangLabel?.trim() || 'SMK'} yang menulis catatan rapor personal untuk orang tua dan murid dalam bahasa Indonesia yang hangat, lugas, dan alami.

KONTEKS:
- Semester: ${input.semesterLabel?.trim() || 'Semester aktif'}
- Gaya catatan: ${GAYA_DESC[input.gaya]}
${arahan ? `- Arahan tambahan dari wali kelas: ${arahan}\n` : ''}
DATA MURID:
${studentLines.join('\n')}

ATURAN WAJIB:
1. Buat tepat SATU catatan per murid (2 sampai 3 kalimat singkat, maksimal 320 karakter) yang terasa ditulis langsung oleh wali kelas.
2. Gunakan hanya fakta yang ada pada DATA MURID di atas. Jangan mengarang angka nilai, prestasi lomba, atau ketidakhadiran yang tidak tercantum.
3. Variasikan kalimat antar murid agar tidak terdengar salin-tempel.
4. Sapa murid secara natural (misalnya memakai nama panggilannya atau "Ananda <Nama>").
5. Hindari kata klise robotik dan DILARANG memakai tanda pisah panjang (em dash).

Jawab HANYA dengan JSON valid tanpa teks pengantar/penutup dengan format:
{"items":[{"muridId":1,"catatan":"teks catatan wali kelas"}]}`;
}

export function parseCatatanWaliPayload(
	parsed: unknown,
	allowedIds: number[]
): GeneratedCatatanWaliItem[] {
	const allowed = new Set(allowedIds);
	const rawList = Array.isArray(parsed)
		? parsed
		: parsed && typeof parsed === 'object'
			? ((parsed as Record<string, unknown>).items ??
				(parsed as Record<string, unknown>).catatan ??
				(parsed as Record<string, unknown>).data)
			: null;

	if (!Array.isArray(rawList)) {
		throw new Error('Format respons AI tidak sesuai untuk catatan wali kelas.');
	}

	const byId = new Map<number, string>();
	for (const entry of rawList) {
		if (!entry || typeof entry !== 'object') continue;
		const obj = entry as Record<string, unknown>;
		const id = Number(obj.muridId ?? obj.murid_id ?? obj.id);
		if (!Number.isInteger(id) || !allowed.has(id)) continue;
		const rawText = obj.catatan ?? obj.text ?? obj.deskripsi;
		if (typeof rawText !== 'string') continue;
		const clean = sanitizeAiText(rawText, { maxLength: 500 });
		if (clean) byId.set(id, clean);
	}

	const results = allowedIds
		.filter((id) => byId.has(id))
		.map((muridId) => ({ muridId, catatan: byId.get(muridId)! }));

	if (results.length === 0) {
		throw new Error('AI tidak menghasilkan catatan wali kelas yang valid.');
	}
	return results;
}

/* ==================== 2. Kegiatan Kokurikuler (8 DPL) ==================== */

export type KokurikulerPromptInput = {
	kelasLabel: string;
	fase?: string | null;
	jurusanKode?: string | null;
	jurusanNama?: string | null;
	jenjangLabel?: string | null;
	topik?: string | null;
	jumlah: number;
	dimensiPrioritas?: DimensiProfilLulusanKey[];
	existingKodes?: string[];
	existingTujuan?: string[];
};

export type GeneratedKokurikulerItem = {
	kode: string;
	dimensi: DimensiProfilLulusanKey[];
	tujuan: string;
};

const DIMENSI_LOOKUP = (() => {
	const map = new Map<string, DimensiProfilLulusanKey>();
	for (const dim of profilPelajarPancasilaDimensions) {
		map.set(dim.key.toLowerCase(), dim.key);
		map.set(dim.label.toLowerCase(), dim.key);
	}
	map.set('keimanan', 'ketakwaan');
	map.set('keimanan dan ketakwaan', 'ketakwaan');
	map.set('penalaran kritis', 'penalaran-kritis');
	map.set('berpikir kritis', 'penalaran-kritis');
	map.set('gotong royong', 'kolaborasi');
	map.set('mandiri', 'kemandirian');
	map.set('kreatif', 'kreativitas');
	return map;
})();

export function resolveDimensiKeys(raw: unknown): DimensiProfilLulusanKey[] {
	const list = Array.isArray(raw) ? raw : typeof raw === 'string' ? raw.split(/[,;/]+/) : [];
	const resolved = new Set<DimensiProfilLulusanKey>();
	for (const item of list) {
		if (typeof item !== 'string') continue;
		const norm = item.trim().toLowerCase().replace(/\s+/g, ' ');
		if (!norm) continue;
		const exact = DIMENSI_LOOKUP.get(norm);
		if (exact) {
			resolved.add(exact);
			continue;
		}
		for (const dim of profilPelajarPancasilaDimensions) {
			if (norm.includes(dim.key) || norm.includes(dim.label.toLowerCase())) {
				resolved.add(dim.key);
			}
		}
	}
	return Array.from(resolved);
}

export function buildKokurikulerPrompt(input: KokurikulerPromptInput): string {
	const faseClean = formatFaseLabel(input.fase);
	const jurusanLine = formatJurusanLabel(input.jurusanKode, input.jurusanNama);
	const dimensiList = profilPelajarPancasilaDimensions
		.map((d) => `- "${d.key}": ${d.label}`)
		.join('\n');
	const prioritas = (input.dimensiPrioritas ?? []).filter(Boolean);
	const existingKodes = (input.existingKodes ?? []).slice(0, 20);
	const existingTujuan = (input.existingTujuan ?? []).slice(0, 10);

	return `Kamu adalah penyusun program kokurikuler Kurikulum Merdeka untuk ${input.jenjangLabel?.trim() || 'SMK'}.

KONTEKS KELAS:
- Kelas: ${input.kelasLabel}
${faseClean ? `- Fase: ${faseClean}\n` : ''}${jurusanLine ? `- Jurusan / Kompetensi Keahlian: ${jurusanLine}\n` : ''}${input.topik?.trim() ? `- Fokus / Topik dari guru: ${input.topik.trim()}\n` : ''}${prioritas.length ? `- Prioritaskan dimensi berikut: ${prioritas.join(', ')}\n` : ''}${existingKodes.length ? `- Kode yang sudah terpakai (jangan diulang): ${existingKodes.join(', ')}\n` : ''}${existingTujuan.length ? `- Kegiatan yang sudah ada (buat kegiatan baru yang berbeda): ${existingTujuan.join('; ')}\n` : ''}
PILIHAN KUNCI DIMENSI (8 DPL) YANG VALID:
${dimensiList}

ATURAN WAJIB:
1. Buat tepat ${input.jumlah} kegiatan kokurikuler yang relevan dengan siswa kelas dan jurusan di atas.
2. Kolom "kode": kode singkat huruf kapital + angka (misal KK1, KK2, atau lanjutan dari kode yang sudah ada), unik, tanpa spasi.
3. Kolom "dimensi": array berisi 2 sampai 3 kunci dimensi PERSIS dari daftar KUNCI DIMENSI di atas (contoh: ["kolaborasi","kreativitas"]).
4. Kolom "tujuan": frasa tema/kegiatan kokurikuler konkret yang enak dibaca setelah frasa "terlihat dalam kegiatan dengan tema ..." di rapor (contoh: "kewirausahaan produk digital ramah lingkungan" atau "kampanye keselamatan kerja dan budaya 5R di bengkel"). Mulai huruf kecil, tanpa titik di akhir, maksimal 140 karakter, tanpa tanda pisah panjang.

Jawab HANYA dengan JSON valid tanpa teks lain:
{"items":[{"kode":"KK1","dimensi":["kolaborasi","kreativitas"],"tujuan":"frasa kegiatan kokurikuler"}]}`;
}

export function parseKokurikulerPayload(
	parsed: unknown,
	existingKodes: string[] = []
): GeneratedKokurikulerItem[] {
	const rawList = Array.isArray(parsed)
		? parsed
		: parsed && typeof parsed === 'object'
			? ((parsed as Record<string, unknown>).items ??
				(parsed as Record<string, unknown>).kokurikuler ??
				(parsed as Record<string, unknown>).data)
			: null;

	if (!Array.isArray(rawList)) {
		throw new Error('Format respons AI tidak sesuai untuk kegiatan kokurikuler.');
	}

	const usedCodes = new Set(existingKodes.map((k) => k.trim().toUpperCase()).filter(Boolean));
	const results: GeneratedKokurikulerItem[] = [];
	let seq = 1;

	for (const entry of rawList) {
		if (!entry || typeof entry !== 'object') continue;
		const obj = entry as Record<string, unknown>;
		const rawTujuan = obj.tujuan ?? obj.kegiatan ?? obj.deskripsi;
		if (typeof rawTujuan !== 'string') continue;
		const tujuan = sanitizeAiText(rawTujuan, {
			maxLength: 160,
			stripTrailingPeriod: true,
			lowercaseStart: true
		});
		if (!tujuan) continue;

		let dimensi = resolveDimensiKeys(obj.dimensi);
		if (dimensi.length === 0) {
			dimensi = ['kolaborasi', 'kemandirian'];
		}

		const rawKode =
			typeof obj.kode === 'string' ? obj.kode.trim().toUpperCase().replace(/\s+/g, '') : '';
		let kode = rawKode && rawKode.length <= 16 ? rawKode : `KK${seq}`;
		while (usedCodes.has(kode)) {
			seq += 1;
			kode = `KK${seq}`;
		}
		usedCodes.add(kode);
		seq += 1;

		results.push({ kode, dimensi, tujuan });
	}

	if (results.length === 0) {
		throw new Error('AI tidak menghasilkan kegiatan kokurikuler yang valid.');
	}
	return results;
}

/* ==================== 3. Tujuan Pembelajaran Ekstrakurikuler ==================== */

export type EkstraTpPromptInput = {
	namaEkstra: string;
	jenjangLabel?: string | null;
	kelasLabel?: string | null;
	semuaKelas?: boolean;
	fokus?: string | null;
	jumlah: number;
	existingTujuan?: string[];
};

export function buildEkstraTpPrompt(input: EkstraTpPromptInput): string {
	const existing = (input.existingTujuan ?? []).slice(0, 15);
	return `Kamu adalah pembina ekstrakurikuler di ${input.jenjangLabel?.trim() || 'SMK'} yang menyusun Tujuan Pembelajaran Ekstrakurikuler untuk rapor.

KONTEKS EKSTRAKURIKULER:
- Nama Ekstrakurikuler: ${input.namaEkstra.trim()}
- Lingkup Peserta: ${input.semuaKelas ? 'Semua kelas' : input.kelasLabel || 'Siswa aktif'}
${input.fokus?.trim() ? `- Fokus Pembinaan dari Pembina: ${input.fokus.trim()}\n` : ''}${existing.length ? `- Tujuan yang sudah ada (buat yang berbeda dan melengkapi):\n${existing.map((t, i) => `  ${i + 1}. ${t}`).join('\n')}\n` : ''}
ATURAN WAJIB:
1. Buat tepat ${input.jumlah} tujuan pembinaan/pembelajaran ekstrakurikuler yang konkret, terukur, dan mencakup aspek keterampilan serta sikap.
2. Format teks HARUS enak dibaca saat disambungkan pada kalimat rapor "Ananda [Nama] sangat baik dalam <tujuan>."
   Contoh benar: "menerapkan teknik dasar peraturan baris-berbaris dengan disiplin dan kompak"
   Contoh benar: "bekerja sama dalam tim untuk menyusun strategi permainan secara sportif"
3. Awali dengan huruf kecil, tanpa titik di akhir kalimat, maksimal 120 karakter per tujuan, tanpa tanda pisah panjang.

Jawab HANYA dengan JSON valid tanpa teks lain:
{"items":["tujuan pembelajaran 1","tujuan pembelajaran 2"]}`;
}

export function parseEkstraTpPayload(parsed: unknown): string[] {
	const rawList = Array.isArray(parsed)
		? parsed
		: parsed && typeof parsed === 'object'
			? ((parsed as Record<string, unknown>).items ??
				(parsed as Record<string, unknown>).tujuan ??
				(parsed as Record<string, unknown>).data)
			: null;

	if (!Array.isArray(rawList)) {
		throw new Error('Format respons AI tidak sesuai untuk tujuan ekstrakurikuler.');
	}

	const seen = new Set<string>();
	const items: string[] = [];
	for (const entry of rawList) {
		const rawText =
			typeof entry === 'string'
				? entry
				: entry && typeof entry === 'object'
					? ((entry as Record<string, unknown>).deskripsi ??
						(entry as Record<string, unknown>).tujuan)
					: null;
		if (typeof rawText !== 'string') continue;
		const clean = sanitizeAiText(rawText, {
			maxLength: 140,
			stripTrailingPeriod: true,
			lowercaseStart: true
		});
		if (!clean) continue;
		const key = clean.toLowerCase();
		if (seen.has(key)) continue;
		seen.add(key);
		items.push(clean);
	}

	if (items.length === 0) {
		throw new Error('AI tidak menghasilkan tujuan ekstrakurikuler yang valid.');
	}
	return items;
}

/* ==================== 4. Jurnal Mengajar ==================== */

export type JurnalCatatanPromptInput = {
	mapelNama: string;
	kelasLabel?: string | null;
	jurusanLabel?: string | null;
	lingkupMateri: string;
	tujuanPembelajaran?: string | null;
	tanggal?: string | null;
	suasana?: string | null;
	catatanAwal?: string | null;
};

export function buildJurnalCatatanPrompt(input: JurnalCatatanPromptInput): string {
	return `Kamu adalah guru yang mengisi catatan refleksi singkat pada Jurnal Mengajar harian.

DATA PERTEMUAN:
- Mata Pelajaran: ${input.mapelNama.trim()}
${input.kelasLabel ? `- Kelas: ${input.kelasLabel.trim()}\n` : ''}${input.jurusanLabel ? `- Jurusan: ${input.jurusanLabel.trim()}\n` : ''}${input.tanggal ? `- Tanggal: ${input.tanggal.trim()}\n` : ''}- Lingkup Materi: ${input.lingkupMateri.trim()}
${input.tujuanPembelajaran?.trim() ? `- Tujuan Pembelajaran: ${input.tujuanPembelajaran.trim()}\n` : ''}${input.suasana?.trim() ? `- Kondisi / Fokus Kelas: ${input.suasana.trim()}\n` : ''}${input.catatanAwal?.trim() ? `- Catatan kasar guru untuk dirapikan: ${input.catatanAwal.trim()}\n` : ''}
ATURAN WAJIB:
1. Tulis catatan jurnal mengajar 1 sampai 2 kalimat padat, lugas, dan realistis sesuai kondisi pembelajaran di kelas.
2. Sebutkan ketercapaian materi/aktivitas serta tindak lanjut singkat bila relevan.
3. WAJIB maksimal 270 karakter (batas kolom formulir adalah 300 karakter).
4. Hindari kata berbunga-bunga dan dilarang memakai tanda pisah panjang.

Jawab HANYA dengan JSON valid tanpa teks lain:
{"catatan":"teks catatan jurnal mengajar"}`;
}

export function parseJurnalCatatanPayload(parsed: unknown): string {
	let raw = '';
	if (typeof parsed === 'string') {
		raw = parsed;
	} else if (parsed && typeof parsed === 'object') {
		const obj = parsed as Record<string, unknown>;
		const candidate = obj.catatan ?? obj.text ?? obj.refleksi;
		if (typeof candidate === 'string') raw = candidate;
	}
	const clean = sanitizeAiText(raw, { maxLength: 295 });
	if (!clean) {
		throw new Error('AI tidak menghasilkan catatan jurnal yang valid.');
	}
	return clean;
}

/* ==================== 5a. Tujuan Pembelajaran PKL ==================== */

export type PklTujuanPromptInput = {
	jenjangLabel?: string | null;
	jurusanList: string[];
	bidangUsahaList: string[];
	fokus?: string | null;
	jumlah: number;
	existingTujuan?: string[];
};

export function buildPklTujuanPrompt(input: PklTujuanPromptInput): string {
	const existing = (input.existingTujuan ?? []).slice(0, 15);
	return `Kamu adalah koordinator PKL (Praktik Kerja Lapangan) di ${input.jenjangLabel?.trim() || 'SMK'} yang menyusun daftar Tujuan Pembelajaran / Aspek Penilaian untuk Rapor PKL sesuai Kurikulum Merdeka SMK.

KONTEKS SEKOLAH & DUDI:
${input.jurusanList.length ? `- Kompetensi Keahlian / Jurusan: ${input.jurusanList.join(', ')}\n` : ''}${input.bidangUsahaList.length ? `- Bidang Usaha Perusahaan Mitra: ${input.bidangUsahaList.join(', ')}\n` : ''}${input.fokus?.trim() ? `- Fokus Tambahan dari Koordinator: ${input.fokus.trim()}\n` : ''}${existing.length ? `- Tujuan PKL yang sudah ada (buat tujuan baru yang berbeda):\n${existing.map((t, i) => `  ${i + 1}. ${t}`).join('\n')}\n` : ''}
ATURAN WAJIB:
1. Buat tepat ${input.jumlah} tujuan pembelajaran PKL yang mencakup keseimbangan soft skills (budaya kerja, K3, disiplin, komunikasi tim) dan kompetensi teknis/kewirausahaan dunia kerja.
2. Mulai setiap tujuan dengan kata kerja operasional (contoh: "Menerapkan prosedur keselamatan dan kesehatan kerja (K3) sesuai standar dunia kerja").
3. Ringkas, jelas, maksimal 140 karakter per tujuan, tanpa penomoran di depan teks, tanpa tanda pisah panjang.

Jawab HANYA dengan JSON valid tanpa teks lain:
{"items":["Tujuan pembelajaran PKL 1","Tujuan pembelajaran PKL 2"]}`;
}

export function parsePklTujuanPayload(parsed: unknown): string[] {
	const rawList = Array.isArray(parsed)
		? parsed
		: parsed && typeof parsed === 'object'
			? ((parsed as Record<string, unknown>).items ??
				(parsed as Record<string, unknown>).tujuan ??
				(parsed as Record<string, unknown>).data)
			: null;

	if (!Array.isArray(rawList)) {
		throw new Error('Format respons AI tidak sesuai untuk tujuan PKL.');
	}

	const seen = new Set<string>();
	const items: string[] = [];
	for (const entry of rawList) {
		const rawText =
			typeof entry === 'string'
				? entry
				: entry && typeof entry === 'object'
					? ((entry as Record<string, unknown>).deskripsi ??
						(entry as Record<string, unknown>).tujuan)
					: null;
		if (typeof rawText !== 'string') continue;
		const clean = sanitizeAiText(rawText.replace(/^\d+[.)]\s*/, ''), { maxLength: 160 });
		if (!clean) continue;
		const key = clean.toLowerCase();
		if (seen.has(key)) continue;
		seen.add(key);
		items.push(clean);
	}

	if (items.length === 0) {
		throw new Error('AI tidak menghasilkan tujuan PKL yang valid.');
	}
	return items;
}

/* ==================== 5b. Deskripsi & Catatan Penilaian PKL ==================== */

export type PklCatatanStudentInput = {
	muridId: number;
	nama: string;
	scores: Array<{ tujuanId: number; skor: number | null; predikat: string | null }>;
};

export type PklCatatanPromptInput = {
	perusahaanNama?: string | null;
	bidangUsaha?: string | null;
	kelasLabel?: string | null;
	jurusanLabel?: string | null;
	tujuanList: Array<{ id: number; deskripsi: string }>;
	students: PklCatatanStudentInput[];
};

export type GeneratedPklCatatanStudent = {
	muridId: number;
	deskripsiByTujuan: Record<number, string>;
	catatanUmum: string;
};

export function buildPklCatatanPrompt(input: PklCatatanPromptInput): string {
	const tujuanLines = input.tujuanList.map((t) => `- tujuanId=${t.id}: ${t.deskripsi}`).join('\n');
	const studentLines = input.students
		.map((s) => {
			const scoreParts = s.scores.map((sc) =>
				sc.skor != null
					? `tujuanId=${sc.tujuanId} -> ${sc.skor} (${sc.predikat ?? ''})`
					: `tujuanId=${sc.tujuanId} -> belum ada skor`
			);
			return `- muridId=${s.muridId} | Nama=${s.nama} | Skor: ${scoreParts.join('; ')}`;
		})
		.join('\n');

	return `Kamu adalah pembimbing PKL SMK yang menyusun deskripsi capaian per tujuan pembelajaran serta catatan umum pembimbing untuk Rapor PKL.

KONTEKS PENEMPATAN:
- Perusahaan Mitra: ${input.perusahaanNama?.trim() || 'Tempat PKL'}
${input.bidangUsaha?.trim() ? `- Bidang Usaha: ${input.bidangUsaha.trim()}\n` : ''}${input.kelasLabel ? `- Kelas: ${input.kelasLabel.trim()}\n` : ''}${input.jurusanLabel ? `- Jurusan: ${input.jurusanLabel.trim()}\n` : ''}
DAFTAR TUJUAN PEMBELAJARAN PKL:
${tujuanLines}

DATA NILAI MURID:
${studentLines}

ATURAN WAJIB:
1. Untuk setiap murid, buat "deskripsi" per tujuanId yang SUDAH memiliki skor (1 kalimat singkat maksimal 150 karakter) yang selaras dengan tingkat skor/predikatnya (Sangat Baik = sangat terampil & mandiri, Baik = mampu melaksanakan dengan konsisten, Cukup = mampu dengan arahan, Perlu Bimbingan = masih membutuhkan pendampingan intensif).
2. Jika suatu tujuanId belum ada skor, lewati tujuanId tersebut dari array "aspek".
3. Buat juga "catatanUmum" (1 sampai 2 kalimat, maksimal 220 karakter) yang merangkum etos kerja dan rekomendasi pengembangan murid selama PKL.
4. Gunakan bahasa Indonesia profesional, variatif antar murid, dan DILARANG memakai tanda pisah panjang.

Jawab HANYA dengan JSON valid tanpa teks lain:
{"items":[{"muridId":1,"aspek":[{"tujuanId":10,"deskripsi":"deskripsi capaian"}],"catatanUmum":"catatan pembimbing"}]}`;
}

export function parsePklCatatanPayload(
	parsed: unknown,
	allowedMuridIds: number[],
	allowedTujuanIds: number[]
): GeneratedPklCatatanStudent[] {
	const muridSet = new Set(allowedMuridIds);
	const tujuanSet = new Set(allowedTujuanIds);
	const rawList = Array.isArray(parsed)
		? parsed
		: parsed && typeof parsed === 'object'
			? ((parsed as Record<string, unknown>).items ??
				(parsed as Record<string, unknown>).students ??
				(parsed as Record<string, unknown>).data)
			: null;

	if (!Array.isArray(rawList)) {
		throw new Error('Format respons AI tidak sesuai untuk deskripsi PKL.');
	}

	const results: GeneratedPklCatatanStudent[] = [];
	const seen = new Set<number>();

	for (const entry of rawList) {
		if (!entry || typeof entry !== 'object') continue;
		const obj = entry as Record<string, unknown>;
		const muridId = Number(obj.muridId ?? obj.murid_id ?? obj.id);
		if (!Number.isInteger(muridId) || !muridSet.has(muridId) || seen.has(muridId)) continue;

		const deskripsiByTujuan: Record<number, string> = {};
		const rawAspek = obj.aspek ?? obj.deskripsiByTujuan ?? obj.tujuan;
		if (Array.isArray(rawAspek)) {
			for (const item of rawAspek) {
				if (!item || typeof item !== 'object') continue;
				const aObj = item as Record<string, unknown>;
				const tId = Number(aObj.tujuanId ?? aObj.tujuan_id ?? aObj.id);
				if (!Number.isInteger(tId) || !tujuanSet.has(tId)) continue;
				const text = aObj.deskripsi ?? aObj.catatan ?? aObj.text;
				if (typeof text !== 'string') continue;
				const clean = sanitizeAiText(text, { maxLength: 180 });
				if (clean) deskripsiByTujuan[tId] = clean;
			}
		} else if (rawAspek && typeof rawAspek === 'object') {
			for (const [k, v] of Object.entries(rawAspek as Record<string, unknown>)) {
				const tId = Number(k);
				if (!Number.isInteger(tId) || !tujuanSet.has(tId) || typeof v !== 'string') continue;
				const clean = sanitizeAiText(v, { maxLength: 180 });
				if (clean) deskripsiByTujuan[tId] = clean;
			}
		}

		const rawCatatan = obj.catatanUmum ?? obj.catatan_umum ?? obj.catatan ?? '';
		const catatanUmum =
			typeof rawCatatan === 'string' ? sanitizeAiText(rawCatatan, { maxLength: 260 }) : '';

		if (Object.keys(deskripsiByTujuan).length === 0 && !catatanUmum) continue;
		seen.add(muridId);
		results.push({ muridId, deskripsiByTujuan, catatanUmum });
	}

	if (results.length === 0) {
		throw new Error('AI tidak menghasilkan deskripsi atau catatan PKL yang valid.');
	}
	return results;
}

/* ==================== 6. Ide Projek P5 ==================== */

export type P5IdePromptInput = {
	tema: string;
	kelasLabel?: string | null;
	fase?: string | null;
	jurusanKode?: string | null;
	jurusanNama?: string | null;
	jenjangLabel?: string | null;
	fokus?: string | null;
	existingJudul?: string[];
};

export type GeneratedP5Ide = {
	judul: string;
	catatan: string;
};

export function buildP5IdePrompt(input: P5IdePromptInput): string {
	const faseClean = formatFaseLabel(input.fase);
	const jurusanLine = formatJurusanLabel(input.jurusanKode, input.jurusanNama);
	const existing = (input.existingJudul ?? []).slice(0, 10);

	return `Kamu adalah fasilitator Projek Penguatan Profil Pelajar Pancasila (P5) di ${input.jenjangLabel?.trim() || 'SMK'}.

KONTEKS PROJEK:
- Tema Resmi P5: ${input.tema.trim()}
${input.kelasLabel ? `- Kelas: ${input.kelasLabel.trim()}\n` : ''}${faseClean ? `- Fase: ${faseClean}\n` : ''}${jurusanLine ? `- Jurusan / Kompetensi Keahlian: ${jurusanLine}\n` : ''}${input.fokus?.trim() ? `- Minat / Catatan Guru: ${input.fokus.trim()}\n` : ''}${existing.length ? `- Projek yang sudah ada di kelas ini (usulkan ide berbeda): ${existing.join('; ')}\n` : ''}
ATURAN WAJIB:
1. Berikan tepat 3 ide projek P5 yang realistis dilaksanakan di lingkungan sekolah/SMK dalam satu semester.
2. "judul": judul projek singkat, konkret, menarik (maksimal 85 karakter).
3. "catatan": deskripsi ringkas tujuan dan produk akhir projek (1 sampai 2 kalimat, maksimal 180 karakter).
4. Gunakan bahasa Indonesia yang lugas, tanpa kata berlebihan, dan dilarang memakai tanda pisah panjang.

Jawab HANYA dengan JSON valid tanpa teks lain:
{"items":[{"judul":"Judul Projek P5","catatan":"Deskripsi singkat kegiatan dan luaran projek."}]}`;
}

export function parseP5IdePayload(parsed: unknown): GeneratedP5Ide[] {
	const rawList = Array.isArray(parsed)
		? parsed
		: parsed && typeof parsed === 'object'
			? ((parsed as Record<string, unknown>).items ??
				(parsed as Record<string, unknown>).projek ??
				(parsed as Record<string, unknown>).data)
			: null;

	if (!Array.isArray(rawList)) {
		throw new Error('Format respons AI tidak sesuai untuk ide projek P5.');
	}

	const results: GeneratedP5Ide[] = [];
	const seen = new Set<string>();
	for (const entry of rawList) {
		if (!entry || typeof entry !== 'object') continue;
		const obj = entry as Record<string, unknown>;
		const rawJudul = obj.judul ?? obj.nama ?? obj.title;
		const rawCatatan = obj.catatan ?? obj.deskripsi ?? obj.ringkasan ?? '';
		if (typeof rawJudul !== 'string') continue;
		const judul = sanitizeAiText(rawJudul, { maxLength: 100, stripTrailingPeriod: true });
		if (!judul) continue;
		const key = judul.toLowerCase();
		if (seen.has(key)) continue;
		seen.add(key);
		const catatan =
			typeof rawCatatan === 'string' ? sanitizeAiText(rawCatatan, { maxLength: 220 }) : '';
		results.push({ judul, catatan });
	}

	if (results.length === 0) {
		throw new Error('AI tidak menghasilkan ide projek P5 yang valid.');
	}
	return results.slice(0, 5);
}

/* ==================== 7. Program Unggulan ==================== */

export type ProgramUnggulanMateriPromptInput = {
	namaProgram: string;
	judul?: string | null;
	standarKompetensi: string;
	labelKolomMateri?: string | null;
	jenjangLabel?: string | null;
	jumlah: number;
	topik?: string | null;
	existingJudul?: string[];
};

export type GeneratedProgramUnggulanMateri = {
	judul: string;
	subMateri: string[];
};

export function buildProgramUnggulanMateriPrompt(input: ProgramUnggulanMateriPromptInput): string {
	const existing = (input.existingJudul ?? []).slice(0, 12);

	return `Kamu adalah guru ahli yang menyusun materi Program Unggulan (penguatan kompetensi) di ${input.jenjangLabel?.trim() || 'SMK'}.

KONTEKS PROGRAM:
- Nama Program: ${input.namaProgram.trim()}
${input.judul?.trim() ? `- Judul Rapor: ${input.judul.trim()}\n` : ''}- Standar Kompetensi: ${input.standarKompetensi.trim()}
${input.labelKolomMateri?.trim() ? `- Judul Kolom Materi di rapor: ${input.labelKolomMateri.trim()}\n` : ''}${input.topik?.trim() ? `- Arahan / Catatan Guru: ${input.topik.trim()}\n` : ''}${existing.length ? `- Materi yang sudah ada (jangan diulang): ${existing.join('; ')}\n` : ''}
ATURAN WAJIB:
1. Susun tepat ${input.jumlah} materi pokok yang berurutan dari dasar ke lanjut dan sesuai Standar Kompetensi.
2. "judul": nama materi pokok singkat dan jelas (maksimal 70 karakter).
3. "subMateri": daftar 3 sampai 6 sub materi konkret yang diajarkan pada materi tersebut. Tiap sub materi berupa frasa pendek (maksimal 60 karakter), tanpa nomor atau huruf di depan.
4. Gunakan bahasa Indonesia yang lugas dan dilarang memakai tanda pisah panjang.

Jawab HANYA dengan JSON valid tanpa teks lain:
{"items":[{"judul":"Nama Materi Pokok","subMateri":["Sub materi pertama","Sub materi kedua"]}]}`;
}

export function parseProgramUnggulanMateriPayload(
	parsed: unknown
): GeneratedProgramUnggulanMateri[] {
	const rawList = Array.isArray(parsed)
		? parsed
		: parsed && typeof parsed === 'object'
			? ((parsed as Record<string, unknown>).items ??
				(parsed as Record<string, unknown>).materi ??
				(parsed as Record<string, unknown>).data)
			: null;

	if (!Array.isArray(rawList)) {
		throw new Error('Format respons AI tidak sesuai untuk materi program unggulan.');
	}

	const results: GeneratedProgramUnggulanMateri[] = [];
	const seen = new Set<string>();
	for (const entry of rawList) {
		if (!entry || typeof entry !== 'object') continue;
		const obj = entry as Record<string, unknown>;
		const rawJudul = obj.judul ?? obj.nama ?? obj.materi;
		if (typeof rawJudul !== 'string') continue;
		const judul = sanitizeAiText(rawJudul, { maxLength: 90, stripTrailingPeriod: true });
		if (!judul) continue;
		const key = judul.toLowerCase();
		if (seen.has(key)) continue;
		seen.add(key);

		const rawSub = obj.subMateri ?? obj.sub_materi ?? obj.sub ?? [];
		const subList = Array.isArray(rawSub)
			? rawSub
			: typeof rawSub === 'string'
				? rawSub.split(/\r?\n/)
				: [];
		const subMateri: string[] = [];
		for (const item of subList) {
			if (typeof item !== 'string') continue;
			const cleaned = sanitizeAiText(item.replace(/^\s*(?:[a-zA-Z][.)]|\d+[.)]|[-*•])\s+/, ''), {
				maxLength: 80,
				stripTrailingPeriod: true
			});
			if (cleaned && !subMateri.includes(cleaned)) subMateri.push(cleaned);
		}
		results.push({ judul, subMateri: subMateri.slice(0, 8) });
	}

	if (results.length === 0) {
		throw new Error('AI tidak menghasilkan materi program unggulan yang valid.');
	}
	return results.slice(0, 10);
}

export type ProgramUnggulanDeskripsiPromptInput = {
	namaProgram: string;
	standarKompetensi: string;
	jenjangLabel?: string | null;
	siswa: Array<{
		muridId: number;
		nama: string;
		predikatAkhir: string;
		materi: Array<{ judul: string; predikat: string }>;
	}>;
};

export type GeneratedProgramUnggulanDeskripsi = {
	muridId: number;
	deskripsi: string;
};

export function buildProgramUnggulanDeskripsiPrompt(
	input: ProgramUnggulanDeskripsiPromptInput
): string {
	const lines = input.siswa
		.map((s) => {
			const materi = s.materi.map((m) => `${m.judul}=${m.predikat}`).join('; ');
			return `- muridId ${s.muridId} | ${s.nama} | predikat akhir ${s.predikatAkhir} | ${materi}`;
		})
		.join('\n');

	return `Kamu adalah guru ${input.jenjangLabel?.trim() || 'SMK'} yang menulis deskripsi kompetensi pada rapor Program Unggulan.

PROGRAM:
- Nama: ${input.namaProgram.trim()}
- Standar Kompetensi: ${input.standarKompetensi.trim()}

KETERANGAN PREDIKAT: A = Sangat Baik, B = Baik, C = Cukup.

DATA SISWA (materi=predikat):
${lines}

ATURAN WAJIB:
1. Tulis satu deskripsi per siswa, 1 sampai 2 kalimat, maksimal 220 karakter.
2. Sebutkan materi yang paling dikuasai (predikat tertinggi) dan, bila ada predikat C, materi yang masih perlu penguatan.
3. Jangan menulis nama siswa, jangan menyebut huruf predikat, dan jangan mencantumkan angka.
4. Gunakan bahasa Indonesia baku yang positif dan dilarang memakai tanda pisah panjang.

Jawab HANYA dengan JSON valid tanpa teks lain:
{"items":[{"muridId":123,"deskripsi":"Deskripsi kompetensi siswa."}]}`;
}

export function parseProgramUnggulanDeskripsiPayload(
	parsed: unknown,
	validMuridIds: number[]
): GeneratedProgramUnggulanDeskripsi[] {
	const rawList = Array.isArray(parsed)
		? parsed
		: parsed && typeof parsed === 'object'
			? ((parsed as Record<string, unknown>).items ??
				(parsed as Record<string, unknown>).deskripsi ??
				(parsed as Record<string, unknown>).data)
			: null;

	if (!Array.isArray(rawList)) {
		throw new Error('Format respons AI tidak sesuai untuk deskripsi program unggulan.');
	}

	const allowed = new Set(validMuridIds);
	const seen = new Set<number>();
	const results: GeneratedProgramUnggulanDeskripsi[] = [];
	for (const entry of rawList) {
		if (!entry || typeof entry !== 'object') continue;
		const obj = entry as Record<string, unknown>;
		const muridId = Number(obj.muridId ?? obj.murid_id ?? obj.id);
		if (!Number.isInteger(muridId) || !allowed.has(muridId) || seen.has(muridId)) continue;
		const raw = obj.deskripsi ?? obj.catatan ?? obj.teks;
		if (typeof raw !== 'string') continue;
		const deskripsi = sanitizeAiText(raw, { maxLength: 260 });
		if (!deskripsi) continue;
		seen.add(muridId);
		results.push({ muridId, deskripsi });
	}

	if (results.length === 0) {
		throw new Error('AI tidak menghasilkan deskripsi program unggulan yang valid.');
	}
	return results;
}

export type ProgramUnggulanStandarPromptInput = {
	namaProgram: string;
	judul?: string | null;
	labelKolomMateri?: string | null;
	jenjangLabel?: string | null;
};

export function buildProgramUnggulanStandarPrompt(
	input: ProgramUnggulanStandarPromptInput
): string {
	return `Kamu adalah guru ahli di ${input.jenjangLabel?.trim() || 'SMK'} yang menyusun Standar Kompetensi untuk rapor Program Unggulan (penguatan kompetensi).

KONTEKS PROGRAM:
- Nama Program: ${input.namaProgram.trim()}
${input.judul?.trim() ? `- Judul Rapor: ${input.judul.trim()}\n` : ''}${input.labelKolomMateri?.trim() ? `- Level / Kolom Materi: ${input.labelKolomMateri.trim()}\n` : ''}
ATURAN WAJIB:
1. Tulis 1 kalimat ringkas Standar Kompetensi yang konkret dan operasional (maksimal 120 karakter), diawali kata kerja operasional seperti "Menerapkan", "Menguasai", "Memahami", atau "Mengembangkan".
2. Jangan menuliskan prefiks "Standar Kompetensi:" di awal teks.
3. Gunakan bahasa Indonesia baku tanpa tanda pisah panjang.

Jawab HANYA dengan JSON valid tanpa teks lain:
{"standarKompetensi":"Menerapkan Teknik Pengolahan dan Produksi Karya Desain Grafis"}`;
}

export function parseProgramUnggulanStandarPayload(parsed: unknown): string {
	if (!parsed || typeof parsed !== 'object') {
		throw new Error('Format respons AI tidak sesuai untuk standar kompetensi.');
	}
	const obj = parsed as Record<string, unknown>;
	const raw = obj.standarKompetensi ?? obj.standar_kompetensi ?? obj.standar ?? obj.teks;
	if (typeof raw !== 'string') {
		throw new Error('AI tidak menghasilkan standar kompetensi yang valid.');
	}
	const cleaned = sanitizeAiText(raw.replace(/^standar\s+kompetensi\s*:\s*/i, ''), {
		maxLength: 160,
		stripTrailingPeriod: true
	});
	if (!cleaned) {
		throw new Error('AI tidak menghasilkan standar kompetensi yang valid.');
	}
	return cleaned;
}
