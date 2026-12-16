import { isKepalaSekolahUser } from '../../routes/pengguna/permissions';
import type { VideoId } from './videos';

type TutorialContext = {
	user?: { type?: string; operatorLevel?: string | null } | null;
	activeModul?: string;
	canAccessAdmin?: boolean;
	canAccessWaliKelas?: boolean;
	isPembinaEkstrakurikuler?: boolean;
};

// The first item is the default when opening the sidebar or changing modules.
export function tutorialChoices(data: TutorialContext): VideoId[] {
	const { activeModul, user } = data;
	if (activeModul === 'pembina_eskul' || user?.type === 'pembina_eskul') {
		return ['ekskul', 'guru', 'alur', 'bantuan'];
	}

	const kepala = isKepalaSekolahUser(user);
	const active: VideoId =
		activeModul === 'admin'
			? kepala
				? 'kepala'
				: 'admin'
			: activeModul === 'wali_kelas'
				? 'wali'
				: 'guru';
	const choices = new Set<VideoId>([active]);
	if (data.canAccessAdmin) choices.add('admin');
	if (data.canAccessAdmin || kepala) choices.add('kepala');
	choices.add('guru');
	if (data.canAccessWaliKelas || data.canAccessAdmin) choices.add('wali');
	if (data.isPembinaEkstrakurikuler || data.canAccessAdmin) choices.add('ekskul');
	choices.add('alur');
	choices.add('bantuan');
	return [...choices];
}

// Zero-based chapter indices are shared by both versions in chapters.json.
// More specific paths precede their parents.
const topics: [string, Partial<Record<VideoId, number>>][] = [
	['/sekolah/tahun-ajaran', { admin: 3, alur: 1 }],
	['/sekolah', { admin: 2 }],
	['/master-data/tahun_ajaran', { admin: 3, alur: 1 }],
	['/master-data/semester', { admin: 3, alur: 1 }],
	['/akademik', { admin: 4, alur: 2 }],
	['/master-data/kelas', { admin: 5, alur: 3 }],
	['/master-data/murid', { admin: 6, wali: 2, alur: 3 }],
	['/master-data/pengguna', { admin: 7, alur: 4 }],
	['/master-data/pengampu', { admin: 8, alur: 4 }],
	['/master-data/bobot', { admin: 9 }],
	['/master-data/jurusan', { admin: 1 }],
	['/master-data/mata_pelajaran', { admin: 1 }],
	['/wali-kelas', { admin: 7, alur: 4 }],
	['/pengaturan/profil', { guru: 1 }],
	['/rpm', { guru: 11 }],
	['/portal-orang-tua', { admin: 12, alur: 11 }],
	['/kunci-nilai', { admin: 10, kepala: 5, alur: 9 }],
	['/audit', { kepala: 3 }],
	['/tanda-tangan', { kepala: 4, wali: 9, alur: 10 }],
	['/intrakurikuler', { guru: 2, alur: 5 }],
	['/teknik-penilaian', { guru: 3 }],
	['/asesmen-sumatif', { guru: 4, alur: 6 }],
	['/asesmen-formatif', { guru: 4, alur: 6 }],
	['/nilai-akhir', { guru: 9 }],
	['/jurnal-mengajar', { guru: 10, alur: 7 }],
	['/presensi-murid', { wali: 3 }],
	['/prakerin', { wali: 4 }],
	['/kokurikuler', { wali: 4 }],
	['/legger', { kepala: 2, wali: 5, alur: 8 }],
	['/catatan-wali-kelas', { wali: 6 }],
	['/keputusan', { wali: 7 }],
	['/ekstrakurikuler', { ekskul: 2, wali: 4 }],
	['/nilai-ekstrakurikuler', { ekskul: 4 }],
	['/cetak/kustomisasi', { admin: 11, kepala: 6, wali: 9, alur: 10 }],
	['/cetak', { admin: 11, kepala: 6, wali: 8, alur: 10 }]
];

export function importTutorial(id: VideoId): { id: VideoId; chapter: number } {
	if (id === 'admin' || id === 'wali') return { id, chapter: 6 };
	if (id === 'ekskul') return { id, chapter: 5 };
	return { id: 'bantuan', chapter: 0 };
}

export function tutorialHref(pathname: string, data: TutorialContext): string {
	if (pathname === '/impor') {
		const { id, chapter } = importTutorial(tutorialChoices(data)[0]);
		return `/tutorial?video=${id}&bab=${chapter}`;
	}
	const topic = topics.find(([path]) => pathname === path || pathname.startsWith(path + '/'));
	if (topic) {
		const chapters = topic[1];
		const choices = tutorialChoices(data);
		const [active] = choices;
		const video =
			chapters[active] !== undefined
				? active
				: (Object.keys(chapters) as VideoId[]).find((id) => choices.includes(id));
		if (video) return `/tutorial?video=${video}&bab=${chapters[video]}`;
	}
	return '/tutorial';
}
