import db from '$lib/server/db';
import { invalidateAcademicCache, resolveSekolahAcademicContext } from '$lib/server/db/academic';
import type { AcademicContext } from '$lib/server/db/academic';
import { ensureJurusanSchema, simpanJurusanSekolah } from '$lib/server/db/ensure-jurusan';
import {
	tableAuthUser,
	tableJurusan,
	tableKelas,
	tablePegawai,
	tableSemester,
	tableTahunAjaran
} from '$lib/server/db/schema.js';
import {
	composeNamaKelas,
	defaultFaseUntukTingkat,
	parseKomponenKelas,
	tingkatOptionsForJenjang
} from '$lib/tingkat';
import { unflattenFormData } from '$lib/utils.js';
import { deletePegawaiIfOrphaned } from '$lib/server/pengguna-merge.js';
import { error, fail } from '@sveltejs/kit';
import { and, asc, eq, ne, sql } from 'drizzle-orm';
import { authority } from '../../../../../pengguna/utils.server';
import { isAdminUser } from '../../../../../pengguna/permissions';

type TingkatOption = { fase: string; label: string };

// Include 'slb', 'srt', and 'smk' explicitly so those schools get the correct phase options
const tingkatOptionsByJenjang: Record<
	'sd' | 'smp' | 'sma' | 'smk' | 'slb' | 'pkbm' | 'srt',
	TingkatOption[]
> = {
	sd: [
		{ fase: 'Fase A', label: 'Fase A' },
		{ fase: 'Fase B', label: 'Fase B' },
		{ fase: 'Fase C', label: 'Fase C' }
	],
	// SLB uses same phase grouping as SD for now
	slb: [
		{ fase: 'Fase A', label: 'Fase A' },
		{ fase: 'Fase B', label: 'Fase B' },
		{ fase: 'Fase C', label: 'Fase C' },
		{ fase: 'Fase D', label: 'Fase D' },
		{ fase: 'Fase E', label: 'Fase E' },
		{ fase: 'Fase F', label: 'Fase F' }
	],
	pkbm: [
		{ fase: 'Fase A', label: 'Fase A' },
		{ fase: 'Fase B', label: 'Fase B' },
		{ fase: 'Fase C', label: 'Fase C' },
		{ fase: 'Fase D', label: 'Fase D' },
		{ fase: 'Fase E', label: 'Fase E' },
		{ fase: 'Fase F', label: 'Fase F' }
	],
	srt: [
		{ fase: 'Fase A', label: 'Fase A' },
		{ fase: 'Fase B', label: 'Fase B' },
		{ fase: 'Fase C', label: 'Fase C' },
		{ fase: 'Fase D', label: 'Fase D' },
		{ fase: 'Fase E', label: 'Fase E' },
		{ fase: 'Fase F', label: 'Fase F' }
	],
	smp: [{ fase: 'Fase D', label: 'Fase D' }],
	sma: [
		{ fase: 'Fase E', label: 'Fase E (Kelas X)' },
		{ fase: 'Fase F', label: 'Fase F (Kelas XI & XII)' }
	],
	smk: [
		{ fase: 'Fase E', label: 'Fase E (Kelas X)' },
		{ fase: 'Fase F', label: 'Fase F (Kelas XI & XII)' }
	]
};

type KelasFormInput = {
	rombel?: string;
	tingkat?: string;
	jurusanId?: string | number;
	namaTambahan?: string;
	modeManual?: string;
	fase?: string;
	waliKelasId?: string | number;
	waliKelas?: Partial<Pick<Pegawai, 'nama' | 'nip'>>;
};

type TahunAjaranOption = typeof tableTahunAjaran.$inferSelect & {
	semester: (typeof tableSemester.$inferSelect)[];
};

function resolveEffectiveTahunAjaranId(
	existingId: number | null | undefined,
	academicContext: AcademicContext,
	options: TahunAjaranOption[]
): number | null {
	return (
		existingId ??
		academicContext.activeTahunAjaranId ??
		options.find((item) => item.isAktif)?.id ??
		options[0]?.id ??
		null
	);
}

function resolveEffectiveSemesterId(
	tahunAjaranId: number | null,
	preferredSemesterId: number | null | undefined,
	academicContext: AcademicContext,
	options: TahunAjaranOption[]
): number | null {
	if (!tahunAjaranId) return null;
	const tahun = options.find((item) => item.id === tahunAjaranId);
	if (!tahun) return null;

	if (
		preferredSemesterId &&
		tahun.semester.some((semester) => semester.id === preferredSemesterId)
	) {
		return preferredSemesterId;
	}

	const candidates = [
		academicContext.activeSemesterId,
		tahun.semester.find((item) => item.isAktif)?.id,
		tahun.semester.find((item) => item.tipe === 'ganjil')?.id,
		tahun.semester[0]?.id ?? null
	].filter((value): value is number => typeof value === 'number');

	return (
		candidates.find((value) => tahun.semester.some((semester) => semester.id === value)) ?? null
	);
}

export async function load({ params, locals }) {
	if (!locals.user || !isAdminUser(locals.user)) {
		throw error(403, 'Hanya admin dan kepala sekolah yang dapat mengelola kelas.');
	}
	authority('informasi_umum_kelas');

	const meta: PageMeta = { title: 'Form Kelas' };
	const jenjangRaw = (locals.sekolah?.jenjangPendidikan ?? '').toLowerCase();
	const jenjang =
		jenjangRaw in tingkatOptionsByJenjang
			? (jenjangRaw as keyof typeof tingkatOptionsByJenjang)
			: undefined;
	const tingkatOptions = jenjang ? tingkatOptionsByJenjang[jenjang] : [];

	if (!locals.sekolah?.id) error(400, `Sekolah aktif tidak ditemukan`);

	const sekolahId = locals.sekolah.id;
	await ensureJurusanSchema();

	const [academicContext, daftarJurusan] = await Promise.all([
		resolveSekolahAcademicContext(sekolahId),
		db.query.tableJurusan.findMany({
			where: eq(tableJurusan.sekolahId, sekolahId),
			columns: { id: true, kode: true, nama: true },
			orderBy: asc(tableJurusan.kode)
		})
	]);
	const tahunAjaranOptions = academicContext.tahunAjaranList as TahunAjaranOption[];

	let kelas = null as
		| (typeof tableKelas.$inferSelect & {
				waliKelas: Pegawai | null;
				jurusan?: typeof tableJurusan.$inferSelect | null;
				semester?: typeof tableSemester.$inferSelect | null;
				tahunAjaran?: typeof tableTahunAjaran.$inferSelect | null;
		  })
		| null;

	if (params?.id) {
		const kelasRow = await db.query.tableKelas.findFirst({
			where: and(eq(tableKelas.id, +params.id), eq(tableKelas.sekolahId, sekolahId)),
			with: { waliKelas: true, jurusan: true, semester: true, tahunAjaran: true }
		});
		if (!kelasRow) error(404, `Data kelas tidak ditemukan`);
		if (
			academicContext.activeSemesterId &&
			kelasRow.semesterId !== academicContext.activeSemesterId
		) {
			error(404, `Data kelas tidak ditemukan pada semester aktif`);
		}
		kelas = kelasRow;
	}

	const tingkatKelasOptions = tingkatOptionsForJenjang(jenjangRaw || 'smk');
	const structuredInit = (() => {
		if (!kelas) {
			const defaultTingkat = tingkatKelasOptions[0] ?? 'X';
			const defaultFase = defaultFaseUntukTingkat(defaultTingkat);
			return {
				tingkat: defaultTingkat,
				jurusanId: '' as number | string,
				namaTambahan: '',
				fase: tingkatOptions.some((o) => o.fase === defaultFase) ? defaultFase : '',
				rombelManual: '',
				modeManual: false
			};
		}

		const parsed = parseKomponenKelas(
			kelas.nama,
			daftarJurusan.map((j) => j.kode)
		);
		const matchedJurusan =
			(kelas.jurusanId != null ? daftarJurusan.find((j) => j.id === kelas.jurusanId) : undefined) ??
			(parsed.kodeJurusan
				? daftarJurusan.find((j) => j.kode.toUpperCase() === parsed.kodeJurusan.toUpperCase())
				: undefined);
		const expected = composeNamaKelas({
			tingkat: parsed.tingkat,
			kodeJurusan: matchedJurusan?.kode ?? '',
			namaTambahan: parsed.namaTambahan
		});
		const normalizedExisting = kelas.nama.trim().replace(/\s+/g, ' ').toLowerCase();
		const modeManual =
			!parsed.tingkat ||
			!tingkatKelasOptions.includes(parsed.tingkat) ||
			expected.toLowerCase() !== normalizedExisting;
		const tingkatInit = tingkatKelasOptions.includes(parsed.tingkat)
			? parsed.tingkat
			: (tingkatKelasOptions[0] ?? 'X');
		const faseInit = kelas.fase ?? defaultFaseUntukTingkat(tingkatInit);

		return {
			tingkat: tingkatInit,
			jurusanId: (matchedJurusan?.id ?? '') as number | string,
			namaTambahan: parsed.namaTambahan,
			fase: faseInit,
			rombelManual: kelas.nama,
			modeManual
		};
	})();

	const defaultTahunAjaranId = resolveEffectiveTahunAjaranId(
		kelas?.tahunAjaranId,
		academicContext,
		tahunAjaranOptions
	);

	const defaultSemesterId = resolveEffectiveSemesterId(
		defaultTahunAjaranId,
		kelas?.semesterId,
		academicContext,
		tahunAjaranOptions
	);

	const selectedTahunAjaran = tahunAjaranOptions.find(
		(option) => option.id === defaultTahunAjaranId
	);
	const selectedSemester = selectedTahunAjaran?.semester.find(
		(item) => item.id === defaultSemesterId
	);

	const academicLock = {
		tahunAjaranId: defaultTahunAjaranId,
		semesterId: defaultSemesterId,
		tahunAjaranLabel: selectedTahunAjaran
			? `${selectedTahunAjaran.nama}${selectedTahunAjaran.isAktif ? ' (aktif)' : ''}`
			: null,
		semesterLabel: selectedSemester
			? `${selectedSemester.nama}${selectedSemester.isAktif ? ' (aktif)' : ''}`
			: null
	};

	const formInit: Record<string, unknown> = {
		rombel: kelas?.nama ?? '',
		fase: kelas?.fase ?? ''
	};
	if (kelas?.waliKelas) {
		formInit.waliKelas = {
			nama: kelas.waliKelas.nama,
			nip: kelas.waliKelas.nip
		};
	}

	// Daftar pegawai (pendidik + tenaga kependidikan) untuk combobox "Wali Kelas"
	// — logika sama dengan "Nama Mata Pelajaran": bila data tersedia → pilih dari
	// daftar. Tendik Dapodik tidak bisa jadi wali kelas di Dapodik, di sini bisa.
	const pegawaiRows = await db
		.select({
			id: tablePegawai.id,
			nama: tablePegawai.nama,
			nip: tablePegawai.nip,
			userType: tableAuthUser.type
		})
		.from(tablePegawai)
		.leftJoin(tableAuthUser, eq(tablePegawai.id, tableAuthUser.pegawaiId))
		.where(eq(tablePegawai.sekolahId, sekolahId));

	const seenId = new Set<number>();
	const waliKelasOptions = [];
	for (const p of pegawaiRows) {
		const nameKey = (p.nama || '').trim();
		if (!nameKey || nameKey === '-' || seenId.has(p.id)) continue;
		seenId.add(p.id);
		waliKelasOptions.push({
			id: p.id,
			nama: p.nama,
			nip: p.nip || null,
			isWaliKelas: p.userType === 'wali_kelas'
		});
	}
	waliKelasOptions.sort((a, b) => {
		if (a.isWaliKelas && !b.isWaliKelas) return -1;
		if (!a.isWaliKelas && b.isWaliKelas) return 1;
		return a.nama.localeCompare(b.nama);
	});

	const canResetWalas = isAdminUser(locals.user);

	return {
		meta,
		tingkatOptions,
		tingkatKelasOptions,
		daftarJurusan,
		structuredInit,
		kelas,
		academicLock,
		formInit,
		waliKelasOptions,
		canResetWalas
	};
}

export const actions = {
	async tambahJurusan({ request, locals }) {
		if (!locals.user || !isAdminUser(locals.user)) {
			return fail(403, { fail: 'Hanya admin dan kepala sekolah yang dapat menambah jurusan.' });
		}
		authority('informasi_umum_kelas');

		const sekolahId = locals.sekolah?.id;
		if (!sekolahId) {
			return fail(401, { fail: 'Sekolah aktif tidak ditemukan.' });
		}

		const formData = await request.formData();
		const hasil = await simpanJurusanSekolah({
			sekolahId,
			kode: String(formData.get('kode') ?? ''),
			nama: String(formData.get('nama') ?? '')
		});
		if (!hasil.ok) {
			return fail(hasil.status, { fail: hasil.fail });
		}

		return {
			message: `Jurusan ${hasil.jurusan.kode} berhasil ditambahkan.`,
			jurusan: hasil.jurusan
		};
	},

	async save({ request, params, locals }) {
		if (!locals.user || !isAdminUser(locals.user)) {
			return fail(403, { fail: 'Hanya admin dan kepala sekolah yang dapat mengelola kelas.' });
		}
		authority('informasi_umum_kelas');

		if (!locals.sekolah?.id) error(400, `Sekolah aktif tidak ditemukan`);

		const sekolahId = locals.sekolah.id;
		await ensureJurusanSchema();

		const formData = unflattenFormData<KelasFormInput>(await request.formData());
		const modeManual = String(formData.modeManual ?? '') === '1';
		const tingkat = String(formData.tingkat ?? '').trim();
		const namaTambahan = String(formData.namaTambahan ?? '').trim();
		const jurusanIdRaw = Number(formData.jurusanId ?? 0);
		const targetJurusanId =
			Number.isInteger(jurusanIdRaw) && jurusanIdRaw > 0 ? jurusanIdRaw : null;

		let targetJurusan: { id: number; kode: string; nama: string } | null = null;
		if (targetJurusanId) {
			const row = await db.query.tableJurusan.findFirst({
				columns: { id: true, kode: true, nama: true },
				where: and(eq(tableJurusan.id, targetJurusanId), eq(tableJurusan.sekolahId, sekolahId))
			});
			if (!row) {
				return fail(400, { fail: 'Jurusan tidak ditemukan di sekolah aktif.' });
			}
			targetJurusan = row;
		}

		let rombel = '';
		if (modeManual) {
			rombel = formData.rombel?.trim() ?? '';
		} else {
			if (!tingkat) {
				return fail(400, { fail: 'Tingkat kelas wajib dipilih.' });
			}
			rombel = composeNamaKelas({
				tingkat,
				kodeJurusan: targetJurusan?.kode ?? '',
				namaTambahan
			});
		}

		const fase = formData.fase?.trim() || null;
		const waliPegawaiIdRaw = Number(formData.waliKelasId ?? 0);
		const targetWaliKelasId =
			Number.isInteger(waliPegawaiIdRaw) && waliPegawaiIdRaw > 0 ? waliPegawaiIdRaw : null;

		if (!rombel) {
			return fail(400, { fail: `Nama rombel wajib diisi.` });
		}

		const timestamp = new Date().toISOString();

		if (targetWaliKelasId) {
			const waliRow = await db.query.tablePegawai.findFirst({
				columns: { id: true },
				where: and(eq(tablePegawai.id, targetWaliKelasId), eq(tablePegawai.sekolahId, sekolahId))
			});
			if (!waliRow) {
				return fail(400, { fail: 'Wali kelas tidak ditemukan di sekolah aktif.' });
			}
		}

		const academicContext = await resolveSekolahAcademicContext(sekolahId);
		const tahunAjaranOptions = academicContext.tahunAjaranList as TahunAjaranOption[];

		let existingKelas: {
			id: number;
			waliKelasId: number | null;
			tahunAjaranId: number | null;
			semesterId: number | null;
		} | null = null;

		if (params.id) {
			existingKelas =
				(await db.query.tableKelas.findFirst({
					columns: {
						id: true,
						waliKelasId: true,
						tahunAjaranId: true,
						semesterId: true
					},
					where: and(eq(tableKelas.id, +params.id), eq(tableKelas.sekolahId, sekolahId))
				})) ?? null;
			if (!existingKelas) error(404, `Data kelas tidak ditemukan`);
			if (
				academicContext.activeSemesterId &&
				existingKelas.semesterId !== academicContext.activeSemesterId
			) {
				return fail(403, { fail: 'Data kelas bukan bagian dari semester aktif.' });
			}
		}

		const tahunAjaranId = resolveEffectiveTahunAjaranId(
			existingKelas?.tahunAjaranId,
			academicContext,
			tahunAjaranOptions
		);

		if (!tahunAjaranId) {
			return fail(400, {
				fail: `Tahun ajaran aktif belum diatur. Atur melalui menu Rapor sebelum menyimpan data kelas.`
			});
		}

		const semesterId = resolveEffectiveSemesterId(
			tahunAjaranId,
			existingKelas?.semesterId,
			academicContext,
			tahunAjaranOptions
		);

		if (!semesterId) {
			return fail(400, {
				fail: `Semester aktif belum diatur pada tahun ajaran terpilih. Atur melalui menu Rapor sebelum menyimpan data kelas.`
			});
		}

		const semester = await db.query.tableSemester.findFirst({
			where: and(eq(tableSemester.id, semesterId), eq(tableSemester.tahunAjaranId, tahunAjaranId)),
			with: { tahunAjaran: true }
		});

		if (!semester || semester.tahunAjaran.sekolahId !== sekolahId) {
			return fail(400, { fail: `Semester tidak valid untuk sekolah aktif.` });
		}

		const duplikatKelas = await db.query.tableKelas.findFirst({
			columns: { id: true, nama: true },
			where: existingKelas
				? and(
						eq(tableKelas.sekolahId, sekolahId),
						eq(tableKelas.semesterId, semesterId),
						sql`LOWER(trim(${tableKelas.nama})) = ${rombel.toLowerCase()}`,
						ne(tableKelas.id, existingKelas.id)
					)
				: and(
						eq(tableKelas.sekolahId, sekolahId),
						eq(tableKelas.semesterId, semesterId),
						sql`LOWER(trim(${tableKelas.nama})) = ${rombel.toLowerCase()}`
					)
		});
		if (duplikatKelas) {
			return fail(400, { fail: `Kelas "${rombel}" sudah terdaftar pada semester ini.` });
		}

		const replacedPegawaiIds: number[] = [];
		await db.transaction(async (tx) => {
			let savedKelasId: number;

			if (params.id) {
				const kelas = await tx.query.tableKelas.findFirst({
					columns: {
						id: true,
						waliKelasId: true
					},
					where: and(eq(tableKelas.id, +params.id), eq(tableKelas.sekolahId, sekolahId))
				});
				if (!kelas) error(404, `Data kelas tidak ditemukan`);

				if (kelas.waliKelasId && kelas.waliKelasId !== targetWaliKelasId) {
					replacedPegawaiIds.push(kelas.waliKelasId);
				}

				await tx
					.update(tableKelas)
					.set({
						nama: rombel,
						fase,
						jurusanId: targetJurusan?.id ?? null,
						sekolahId,
						waliKelasId: targetWaliKelasId,
						tahunAjaranId,
						semesterId,
						updatedAt: timestamp
					})
					.where(eq(tableKelas.id, kelas.id));

				savedKelasId = kelas.id;
			} else {
				const [inserted] = await tx
					.insert(tableKelas)
					.values({
						nama: rombel,
						fase,
						jurusanId: targetJurusan?.id ?? null,
						sekolahId,
						tahunAjaranId,
						semesterId,
						waliKelasId: targetWaliKelasId,
						createdAt: timestamp,
						updatedAt: timestamp
					})
					.returning({ id: tableKelas.id });

				savedKelasId = inserted.id;
			}

			// Sinkronkan akun wali_kelas jika pegawai terpilih punya akun
			if (targetWaliKelasId) {
				await tx
					.update(tableAuthUser)
					.set({ kelasId: savedKelasId, updatedAt: timestamp })
					.where(
						and(
							eq(tableAuthUser.pegawaiId, targetWaliKelasId),
							eq(tableAuthUser.type, 'wali_kelas')
						)
					);
			}
		});

		// Pegawai yang tidak lagi dirujuk siapa pun (kelas/akun/kepala sekolah)
		// boleh dihapus — baris yang masih dipakai (mis. kepala sekolah) tetap aman.
		for (const id of replacedPegawaiIds) {
			await deletePegawaiIfOrphaned(id);
		}
		invalidateAcademicCache(sekolahId);
		return { message: `Data kelas berhasil disimpan` };
	},

	/** Reset wali kelas: lepas pegawai lama, ganti dengan guru (find-or-create by nama). */
	async reset_walas({ request, params, locals }) {
		if (!locals.user || !isAdminUser(locals.user)) {
			error(403, 'Hanya admin/kepala sekolah yang dapat mengganti wali kelas.');
		}
		authority('informasi_umum_kelas');

		if (!locals.sekolah?.id) error(400, `Sekolah aktif tidak ditemukan`);
		if (!params.id) error(400, `ID kelas tidak valid`);

		const formData = await request.formData();
		const namaGuru = String(formData.get('namaGuru') ?? '').trim();
		if (!namaGuru) return fail(400, { fail: `Nama guru wajib diisi.` });

		const sekolahId = locals.sekolah.id;
		const academicContext = await resolveSekolahAcademicContext(sekolahId);
		let oldWaliPegawaiId: number | null = null;
		let newWaliPegawaiId: number | null = null;

		await db.transaction(async (tx) => {
			const kelas = await tx.query.tableKelas.findFirst({
				columns: { id: true, waliKelasId: true, semesterId: true },
				where: and(eq(tableKelas.id, +params.id!), eq(tableKelas.sekolahId, sekolahId))
			});
			if (!kelas) error(404, `Data kelas tidak ditemukan`);
			if (
				academicContext.activeSemesterId &&
				kelas.semesterId !== academicContext.activeSemesterId
			) {
				error(403, `Data kelas bukan bagian dari semester aktif`);
			}
			oldWaliPegawaiId = kelas.waliKelasId;

			// Find-or-create pegawai berdasarkan nama (hindari duplikat person).
			const existing = await tx.query.tablePegawai.findFirst({
				columns: { id: true, sekolahId: true },
				where: and(
					sql`LOWER(trim(${tablePegawai.nama})) = ${namaGuru.toLowerCase()}`,
					eq(tablePegawai.sekolahId, sekolahId)
				)
			});
			if (existing) {
				newWaliPegawaiId = existing.id;
				// Pegawai lama tanpa sekolah_id (insert lama) — isi sekarang agar
				// muncul di dropdown Guru Pengampu.
				if (!existing.sekolahId) {
					await tx.update(tablePegawai).set({ sekolahId }).where(eq(tablePegawai.id, existing.id));
				}
			} else {
				const [pegawai] = await tx
					.insert(tablePegawai)
					.values({
						nama: namaGuru,
						nip: '',
						sekolahId,
						updatedAt: new Date().toISOString()
					})
					.returning({ id: tablePegawai.id });
				newWaliPegawaiId = pegawai?.id ?? null;
			}
			if (!newWaliPegawaiId) error(500, `Gagal membuat data pegawai wali kelas`);

			await tx
				.update(tableKelas)
				.set({ waliKelasId: newWaliPegawaiId, updatedAt: new Date().toISOString() })
				.where(eq(tableKelas.id, kelas.id));
		});

		// Lepas pegawai lama bila tidak lagi dirujuk siapa pun.
		if (oldWaliPegawaiId && oldWaliPegawaiId !== newWaliPegawaiId) {
			await deletePegawaiIfOrphaned(oldWaliPegawaiId);
		}
		invalidateAcademicCache(sekolahId);

		return { message: `Wali kelas berhasil direset ke ${namaGuru}.` };
	}
};
