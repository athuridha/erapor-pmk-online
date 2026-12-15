import assert from 'node:assert/strict';
import test from 'node:test';
import {
	buildGenerateTpPrompt,
	buildRpmPrompt,
	formatFaseLabel,
	formatJurusanLabel,
	resolveTeknikPenilaianId
} from '../src/lib/ai-prompts.ts';
import {
	buildKelompokKelasList,
	composeNamaKelas,
	defaultFaseUntukTingkat,
	formatJurusanDisplay,
	groupKelasByJurusan,
	parseKomponenKelas,
	tingkatOptionsForJenjang
} from '../src/lib/tingkat.ts';

test('composeNamaKelas combines tingkat, jurusan code, and optional suffix cleanly', () => {
	assert.equal(
		composeNamaKelas({ tingkat: 'x', kodeJurusan: 'rpl', namaTambahan: '1' }),
		'X RPL 1'
	);
	assert.equal(composeNamaKelas({ tingkat: 'XI', kodeJurusan: 'mp', namaTambahan: '' }), 'XI MP');
	assert.equal(
		composeNamaKelas({ tingkat: 'XII', kodeJurusan: 'TKR', namaTambahan: '3' }),
		'XII TKR 3'
	);
	assert.equal(composeNamaKelas({ tingkat: 'X', kodeJurusan: '', namaTambahan: 'A' }), 'X A');
	assert.equal(
		composeNamaKelas({ tingkat: 'X', kodeJurusan: 'tjkt', namaTambahan: '  2  ' }),
		'X TJKT 2'
	);
});

test('parseKomponenKelas round-trips all 20 existing SMK Pratama Mulya class names', () => {
	const knownKodes = ['RPL', 'MP', 'TKR', 'TSM'];
	const existingClasses = [
		'X MP',
		'X RPL 1',
		'X RPL 2',
		'X RPL 3',
		'X TKR 1',
		'X TKR 2',
		'X TSM',
		'XI MP',
		'XI RPL 1',
		'XI RPL 2',
		'XI TKR 1',
		'XI TKR 2',
		'XI TSM',
		'XII MP',
		'XII RPL 1',
		'XII RPL 2',
		'XII TKR 1',
		'XII TKR 2',
		'XII TKR 3',
		'XII TSM'
	];

	for (const namaKelas of existingClasses) {
		const parsed = parseKomponenKelas(namaKelas, knownKodes);
		assert.ok(['X', 'XI', 'XII'].includes(parsed.tingkat), `expected tingkat for ${namaKelas}`);
		assert.ok(knownKodes.includes(parsed.kodeJurusan), `expected jurusan for ${namaKelas}`);
		const rebuilt = composeNamaKelas({
			tingkat: parsed.tingkat,
			kodeJurusan: parsed.kodeJurusan,
			namaTambahan: parsed.namaTambahan
		});
		assert.equal(rebuilt, namaKelas);
	}
});

test('parseKomponenKelas supports multi-word or unknown codes and trailing suffixes', () => {
	assert.deepEqual(parseKomponenKelas('X RPL 1 A', ['RPL']), {
		tingkat: 'X',
		kodeJurusan: 'RPL',
		namaTambahan: '1 A'
	});
	assert.deepEqual(parseKomponenKelas('X A', ['RPL']), {
		tingkat: 'X',
		kodeJurusan: '',
		namaTambahan: 'A'
	});
	assert.deepEqual(parseKomponenKelas('XI TKJ 2'), {
		tingkat: 'XI',
		kodeJurusan: 'TKJ',
		namaTambahan: '2'
	});
});

test('defaultFaseUntukTingkat and tingkatOptionsForJenjang match SMK rules', () => {
	assert.equal(defaultFaseUntukTingkat('X'), 'Fase E');
	assert.equal(defaultFaseUntukTingkat('XI'), 'Fase F');
	assert.equal(defaultFaseUntukTingkat('XII'), 'Fase F');
	assert.deepEqual(tingkatOptionsForJenjang('smk'), ['X', 'XI', 'XII']);
	assert.deepEqual(tingkatOptionsForJenjang('sma'), ['X', 'XI', 'XII']);
});

test('buildKelompokKelasList prefers DB jurusan metadata and preserves fallback', () => {
	const groups = buildKelompokKelasList([
		{
			id: 1,
			nama: 'X RPL 1',
			jurusan: { id: 1, kode: 'RPL', nama: 'Rekayasa Perangkat Lunak' }
		},
		{
			id: 2,
			nama: 'X RPL 2',
			jurusan: { id: 1, kode: 'RPL', nama: 'Rekayasa Perangkat Lunak' }
		},
		{
			id: 3,
			nama: 'XI TSM'
		}
	]);

	assert.equal(groups.length, 2);
	assert.equal(groups[0].key, 'X::RPL');
	assert.equal(groups[0].jurusan, 'RPL');
	assert.equal(groups[0].jurusanNama, 'Rekayasa Perangkat Lunak');
	assert.deepEqual(groups[0].kelasIds, [1, 2]);

	assert.equal(groups[1].key, 'XI::TSM');
	assert.equal(groups[1].jurusan, 'TSM');
	assert.equal(groups[1].jurusanNama, null);
});

test('buildGenerateTpPrompt works with blank CP and normalizes Fase without duplication', () => {
	assert.equal(formatFaseLabel('Fase E'), 'Fase E');
	assert.equal(formatFaseLabel('E'), 'Fase E');
	assert.equal(
		formatJurusanLabel('RPL', 'Rekayasa Perangkat Lunak'),
		'Rekayasa Perangkat Lunak (RPL)'
	);

	const promptAuto = buildGenerateTpPrompt({
		capaianPembelajaran: '',
		mapelNama: 'Pemrograman Web dan Perangkat Bergerak',
		kelasLabel: 'Kelas XI RPL 1 (Fase F)',
		semesterAktif: 'Semester Ganjil',
		maxLingkupMateri: 6,
		maxTujuanPembelajaran: 8,
		tingkatLabel: 'XI',
		fase: 'Fase F',
		jurusanKode: 'RPL',
		jurusanNama: 'Rekayasa Perangkat Lunak',
		jenjangLabel: 'SMK'
	});

	assert.match(promptAuto, /Mata Pelajaran: Pemrograman Web dan Perangkat Bergerak/);
	assert.match(promptAuto, /Jenjang: SMK/);
	assert.match(promptAuto, /Kelas: Tingkat XI \(Kelas XI RPL 1 \(Fase F\)\)/);
	assert.match(promptAuto, /Fase: Fase F/);
	assert.doesNotMatch(promptAuto, /Fase Fase/);
	assert.match(promptAuto, /Jurusan \/ Kompetensi Keahlian: Rekayasa Perangkat Lunak \(RPL\)/);
	assert.match(promptAuto, /Capaian Pembelajaran belum diisi manual/);

	const promptManual = buildGenerateTpPrompt({
		capaianPembelajaran: 'Peserta didik mampu memahami basis data relasional.',
		mapelNama: 'Basis Data',
		kelasLabel: 'Kelas XI RPL 1',
		semesterAktif: 'Semester Ganjil',
		maxLingkupMateri: 4,
		maxTujuanPembelajaran: 5,
		tingkatLabel: 'XI',
		fase: 'F',
		jurusanKode: 'RPL',
		jurusanNama: 'Rekayasa Perangkat Lunak',
		jenjangLabel: 'SMK'
	});

	assert.match(promptManual, /CAPAIAN PEMBELAJARAN \/ CATATAN TAMBAHAN:/);
	assert.match(promptManual, /basis data relasional/);
	assert.match(promptManual, /Fase: Fase F/);
});

test('buildRpmPrompt supports optional CP and injects SMK jurusan context', () => {
	const rpmPrompt = buildRpmPrompt(
		{
			mapelNama: 'Pemeliharaan Sasis dan Pemindah Tenaga',
			kelasLabel: 'Kelas XII TKR 1',
			fase: 'Fase F',
			capaianPembelajaran: '',
			lingkupMateri: 'Sistem Rem Hidrolik',
			tujuanPembelajaran: ['menganalisis cara kerja sistem rem hidrolik'],
			inputCustom: '',
			profilLulusan: ['Bernalar Kritis'],
			jurusanKode: 'TKR',
			jurusanNama: 'Teknik Kendaraan Ringan',
			jenjangLabel: 'SMK'
		},
		'all'
	);

	assert.match(rpmPrompt, /- Jenjang: SMK/);
	assert.match(rpmPrompt, /- Jurusan \/ Kompetensi Keahlian: Teknik Kendaraan Ringan \(TKR\)/);
	assert.match(rpmPrompt, /\(tidak diisi manual; susun selaras dengan Kurikulum Merdeka SMK/);
	assert.doesNotMatch(rpmPrompt, /Fase Fase/);
});

test('resolveTeknikPenilaianId resolves exact name, singkatan, id, synonym fallback, and returns null when unknown', () => {
	const options = [
		{ id: 1, nama: 'Tes Tulis', singkatan: 'TT', keterangan: 'Soal uraian/PG' },
		{ id: 2, nama: 'Kinerja / Praktik', singkatan: 'KJ', keterangan: 'Unjuk kerja praktik' },
		{ id: 3, nama: 'Proyek', singkatan: 'PR', keterangan: 'Tugas berbasis proyek' },
		{ id: 4, nama: 'Portofolio', singkatan: 'PF', keterangan: 'Kumpulan karya siswa' }
	];

	assert.equal(resolveTeknikPenilaianId('Tes Tulis', options), 1);
	assert.equal(resolveTeknikPenilaianId('KJ', options), 2);
	assert.equal(resolveTeknikPenilaianId(3, options), 3);
	assert.equal(resolveTeknikPenilaianId('4', options), 4);
	assert.equal(resolveTeknikPenilaianId('praktikum lab', options), 2);
	assert.equal(resolveTeknikPenilaianId('ujian uraian', options), 1);
	assert.equal(resolveTeknikPenilaianId('kumpulan karya', options), 4);
	assert.equal(resolveTeknikPenilaianId('tidak ada', options), null);
	assert.equal(resolveTeknikPenilaianId('', options), null);
	assert.equal(resolveTeknikPenilaianId(null, options), null);
});

test('buildGenerateTpPrompt emits teknikPenilaianOptions section and object JSON schema', () => {
	const prompt = buildGenerateTpPrompt({
		capaianPembelajaran: '',
		mapelNama: 'Pemrograman Berorientasi Objek',
		kelasLabel: 'Kelas XI RPL 1 (Fase F)',
		semesterAktif: 'Semester Ganjil',
		maxLingkupMateri: 4,
		maxTujuanPembelajaran: 5,
		tingkatLabel: 'XI',
		fase: 'Fase F',
		jurusanKode: 'RPL',
		jurusanNama: 'Rekayasa Perangkat Lunak',
		jenjangLabel: 'SMK',
		teknikPenilaianOptions: [
			{ id: 1, nama: 'Tes Tulis', singkatan: 'TT', keterangan: 'Ujian konsep teori' },
			{ id: 2, nama: 'Kinerja / Praktik', singkatan: 'KJ', keterangan: 'Praktik langsung' }
		]
	});

	assert.match(prompt, /PILIHAN TEKNIK PENILAIAN TERSEDIA:/);
	assert.match(prompt, /- Tes Tulis \(TT\): Ujian konsep teori/);
	assert.match(prompt, /- Kinerja \/ Praktik \(KJ\): Praktik langsung/);
	assert.match(prompt, /"deskripsi":"tujuan pembelajaran 1","teknikPenilaian":"Tes Tulis"/);
});

test('formatJurusanDisplay formats nama and uppercased kode without duplication', () => {
	assert.equal(
		formatJurusanDisplay({ kode: 'rpl', nama: 'Rekayasa Perangkat Lunak' }),
		'Rekayasa Perangkat Lunak (RPL)'
	);
	assert.equal(formatJurusanDisplay({ kode: 'rpl', nama: 'RPL' }), 'RPL');
	assert.equal(formatJurusanDisplay({ kode: 'tkr', nama: '' }), 'TKR');
	assert.equal(formatJurusanDisplay({ kode: '', nama: 'Teknik Mesin' }), 'Teknik Mesin');
	assert.equal(formatJurusanDisplay(null), null);
	assert.equal(formatJurusanDisplay({ kode: '', nama: '' }), null);
});

test('groupKelasByJurusan groups by DB relation first then heuristic, keeps Umum last, and sorts classes naturally', () => {
	const grouped = groupKelasByJurusan([
		{ id: 1, nama: 'XII A', fase: 'Fase F' },
		{
			id: 2,
			nama: 'X RPL 10',
			fase: 'Fase E',
			jurusan: { id: 10, kode: 'rpl', nama: 'Rekayasa Perangkat Lunak' }
		},
		{
			id: 3,
			nama: 'X RPL 2',
			fase: 'Fase E',
			jurusan: { id: 10, kode: 'RPL', nama: 'Rekayasa Perangkat Lunak' }
		},
		{ id: 4, nama: 'XI TKR 1', fase: 'Fase F' },
		{ id: 5, nama: 'X mp', fase: 'Fase E' }
	]);

	assert.deepEqual(
		grouped.map((g) => g.kode),
		['MP', 'RPL', 'TKR', null]
	);
	assert.equal(grouped[1].label, 'RPL - Rekayasa Perangkat Lunak');
	assert.deepEqual(
		grouped[1].items.map((k) => k.nama),
		['X RPL 2', 'X RPL 10']
	);
	assert.equal(grouped[3].key, '__umum__');
	assert.equal(grouped[3].label, 'Umum');
	assert.deepEqual(
		grouped[3].items.map((k) => k.nama),
		['XII A']
	);
});

test('TP generation requests a separate S per scope only when selected', () => {
	const context = {
		mapelNama: 'Informatika',
		kelasLabel: 'X TSM',
		semesterAktif: 'Ganjil',
		maxLingkupMateri: 4,
		maxTujuanPembelajaran: 3,
		teknikPenilaianOptions: [{ id: 7, nama: 'Kinerja / Praktik', singkatan: 'KJ' }]
	};
	const example = (sertakanSumatif) =>
		JSON.parse(
			buildGenerateTpPrompt({ ...context, sertakanSumatif })
				.trim()
				.split('\n')
				.at(-1)
		).lingkupMateri[0];
	const both = example(true);
	assert.equal(both.sumatif.teknikPenilaian, 'Kinerja / Praktik');
	assert.equal(both.tujuanPembelajaran[0].teknikPenilaian, 'Kinerja / Praktik');
	assert.equal(example(false).sumatif, undefined);
});

test('one S per TP keeps the task and technique next to its own TP', () => {
	const context = {
		mapelNama: 'Informatika',
		kelasLabel: 'X TSM',
		semesterAktif: 'Ganjil',
		maxLingkupMateri: 2,
		maxTujuanPembelajaran: 3,
		sumatifPerTp: true
	};
	for (const sertakanSumatif of [true, false]) {
		const prompt = buildGenerateTpPrompt({ ...context, sertakanSumatif });
		const item = JSON.parse(prompt.trim().split('\n').at(-1)).lingkupMateri[0];
		assert.equal(item.sumatif, undefined);
		if (sertakanSumatif) {
			assert.ok(item.tujuanPembelajaran[0].sumatif.contohTugas);
			assert.ok(item.tujuanPembelajaran[0].sumatif.deskripsi);
			assert.equal(item.tujuanPembelajaran[0].sumatif.teknikPenilaian, '');
		} else assert.equal(typeof item.tujuanPembelajaran[0], 'string');
	}
});
