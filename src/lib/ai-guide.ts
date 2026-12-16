export type GuidePage = {
	path: string;
	title: string;
	group?: string;
	moduleId?: keyof typeof moduleNames;
};
export type GuideAnswer = {
	answer: string;
	steps: string[];
	links: string[];
	fallback?: string;
	topic?: string;
	target?: string;
};
export type GuideTurn = { question: string; reply: GuideAnswer };

export const moduleNames = {
	admin: 'Admin / Operator',
	guru: 'Guru Mapel',
	wali_kelas: 'Wali Kelas',
	pembina_eskul: 'Pembina Ekstrakurikuler'
};

export function guidePages(items: MenuItem[]): GuidePage[] {
	const pages: GuidePage[] = [];
	for (const item of items) {
		if (item.path) pages.push({ path: item.path, title: item.title });
		for (const child of item.subMenu ?? []) {
			if (child.path) pages.push({ path: child.path, title: child.title, group: item.title });
		}
	}
	return [
		...pages,
		{ path: '/pengaturan', title: 'Pengaturan' },
		{ path: '/pengaturan/profil', title: 'Profil Saya', group: 'Menu akun' }
	];
}

// Match only static menu routes. Query strings, record IDs and page content stay in the browser.
export function currentGuidePage(pages: GuidePage[], pathname: string) {
	return pages
		.filter(({ path }) => pathname === path || pathname.startsWith(path + '/'))
		.sort((a, b) => b.path.length - a.path.length)[0];
}

const starters: Record<string, string[]> = {
	'/': ['Bagaimana cara mulai menggunakan e-Rapor?', 'Bagaimana cara mengganti semester?'],
	'/asesmen-sumatif': [
		'Kenapa ada bobot lingkup 0%?',
		'Bagaimana cara impor nilai dari Excel?',
		'Bagaimana cara memulihkan nilai yang salah?'
	],
	'/intrakurikuler': ['Bagaimana cara menambah TP?', 'Apa bedanya TP dan lingkup materi?'],
	'/cetak': ['Apa yang perlu dicek sebelum cetak rapor?', 'Bagaimana cara mengarsipkan PDF rapor?'],
	'/cetak/kustomisasi': [
		'Bagaimana mengatur watermark per dokumen?',
		'Bagaimana cara melihat pratinjau cetak?'
	],
	'/impor': ['Bagaimana cara memakai template Excel?', 'Apa yang harus dicek sebelum impor?'],
	'/rpm': ['Bagaimana cara membuat RPM?', 'Bagaimana cara membuka RPM dari Excel?'],
	'/presensi-murid': [
		'Bagaimana cara mengisi kehadiran murid?',
		'Bagaimana cara melihat rekap presensi?'
	],
	'/nilai-ekstrakurikuler': [
		'Siapa yang bisa mengisi nilai ekskul?',
		'Bagaimana cara mencatat predikat ekskul?'
	],
	'/pengaturan': ['Bagaimana cara mengubah profil?', 'Bagaimana cara mengganti kata sandi?']
};

export function guideQuestions(current?: GuidePage) {
	return [
		...(starters[current?.path ?? ''] ?? [
			'Apa yang bisa saya lakukan di halaman ini?',
			'Bagaimana langkah pertamanya?'
		]),
		'Kenapa menu yang saya cari tidak muncul?'
	].slice(0, 3);
}

export function cleanGuideText(text: string) {
	return text
		.trim()
		.replace(/\b[\w.+-]+@[\w.-]+\.[a-z]{2,}\b/gi, '[email]')
		.replace(/(?:\+?\d[ .-]?){8,}/g, '[nomor] ')
		.replace(
			/\b(?:password|kata sandi|sandi|token|api key)\s*(?:saya\s*)?[:=]\s*\S+/gi,
			'[rahasia]'
		);
}
