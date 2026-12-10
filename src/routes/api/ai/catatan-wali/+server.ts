import {
	buildCatatanWaliPrompt,
	formatStudentContextSummary,
	parseCatatanWaliPayload,
	type CatatanWaliGaya,
	type CatatanWaliStudentContext
} from '$lib/ai-assist-prompts';
import { formatJurusanLabel } from '$lib/ai-prompts';
import { getAiSettings } from '$lib/server/ai';
import { formatAiApiError, requestAiJson, resolveSekolahKelasContext } from '$lib/server/ai-assist';
import db from '$lib/server/db';
import { resolveSekolahAcademicContext } from '$lib/server/db/academic';
import { queryInChunks } from '$lib/server/db/chunk';
import { DEFAULT_SMK_JURUSAN_MAP, ensureJurusanSchema } from '$lib/server/db/ensure-jurusan';
import {
	tableCatatanWaliKelas,
	tableEkstrakurikuler,
	tableJurusan,
	tableKehadiranMurid,
	tableKelas,
	tableMurid,
	tableMuridEkstrakurikuler,
	tablePoinPelanggaran,
	tablePoinSiswa,
	tableRekapMurid
} from '$lib/server/db/schema';
import { isWaliKelasAccount } from '$lib/server/kelas-akses';
import { normalizeKodeJurusan, parseKelasKelompok } from '$lib/tingkat';
import { json } from '@sveltejs/kit';
import { and, eq, inArray } from 'drizzle-orm';

const MAX_BATCH_MURID = 15;
const ALLOWED_GAYA = new Set<CatatanWaliGaya>(['seimbang', 'apresiatif', 'motivasi_khusus']);

const RESPONSE_SCHEMA = {
	type: 'object',
	properties: {
		items: {
			type: 'array',
			items: {
				type: 'object',
				properties: {
					muridId: { type: 'integer' },
					catatan: { type: 'string' }
				},
				required: ['muridId', 'catatan']
			}
		}
	},
	required: ['items']
};

export const POST = async ({ request, locals }) => {
	const user = locals.user;
	const sekolahId = locals.sekolah?.id;
	if (!user || !sekolahId) {
		return json({ message: 'Sesi berakhir. Silakan login kembali.' }, { status: 401 });
	}

	const isStaff = user.type === 'admin' || user.type === 'kepala_sekolah';
	if (!isStaff && !(await isWaliKelasAccount(user))) {
		return json(
			{ message: 'Anda tidak memiliki izin untuk membuat catatan wali kelas.' },
			{ status: 403 }
		);
	}

	let body: { muridIds?: unknown; gaya?: unknown; arahan?: unknown };
	try {
		body = await request.json();
	} catch {
		return json({ message: 'Data permintaan tidak valid.' }, { status: 400 });
	}

	const muridIds = Array.isArray(body.muridIds)
		? Array.from(
				new Set(
					body.muridIds
						.map((v) => Number(v))
						.filter((n): n is number => Number.isInteger(n) && n > 0)
				)
			)
		: [];

	if (muridIds.length === 0) {
		return json({ message: 'Pilih minimal satu murid terlebih dahulu.' }, { status: 400 });
	}
	if (muridIds.length > MAX_BATCH_MURID) {
		return json(
			{ message: `Maksimal ${MAX_BATCH_MURID} murid per permintaan AI.` },
			{ status: 400 }
		);
	}

	const gaya: CatatanWaliGaya =
		typeof body.gaya === 'string' && ALLOWED_GAYA.has(body.gaya as CatatanWaliGaya)
			? (body.gaya as CatatanWaliGaya)
			: 'seimbang';
	const arahan = typeof body.arahan === 'string' ? body.arahan.trim().slice(0, 300) : '';

	const settings = await getAiSettings(user);
	if (!settings) {
		const isAdmin = user.type === 'admin' || user.type === 'kepala_sekolah';
		return json(
			{
				message: isAdmin
					? 'Kunci API AI belum dikonfigurasi. Atur kunci API di menu Pengaturan bagian Integrasi AI.'
					: 'Fitur AI belum diaktifkan oleh admin sekolah. Hubungi admin untuk mengatur kunci API di Pengaturan.'
			},
			{ status: 400 }
		);
	}

	const academicContext = await resolveSekolahAcademicContext(sekolahId);
	const activeSemesterId = academicContext.activeSemesterId;
	const semesterLabel = academicContext.activeSemesterNama
		? `${academicContext.activeSemesterNama}${academicContext.activeTahunAjaranNama ? ` ${academicContext.activeTahunAjaranNama}` : ''}`
		: 'Semester aktif';

	const muridRows = await db
		.select({
			id: tableMurid.id,
			nama: tableMurid.nama,
			kelasId: tableMurid.kelasId,
			semesterId: tableMurid.semesterId,
			kelasNama: tableKelas.nama,
			kelasFase: tableKelas.fase,
			waliKelasId: tableKelas.waliKelasId
		})
		.from(tableMurid)
		.innerJoin(tableKelas, eq(tableMurid.kelasId, tableKelas.id))
		.where(
			and(
				eq(tableMurid.sekolahId, sekolahId),
				activeSemesterId ? eq(tableMurid.semesterId, activeSemesterId) : undefined,
				inArray(tableMurid.id, muridIds)
			)
		);

	if (muridRows.length === 0) {
		return json({ message: 'Data murid tidak ditemukan pada semester aktif.' }, { status: 404 });
	}

	if (!isStaff) {
		const pegawaiId = (user as { pegawaiId?: number | null }).pegawaiId;
		if (!pegawaiId || muridRows.some((m) => m.waliKelasId !== pegawaiId)) {
			return json(
				{ message: 'Anda hanya dapat membuat catatan AI untuk murid di kelas perwalian Anda.' },
				{ status: 403 }
			);
		}
	}

	const validIds = muridRows.map((m) => m.id);
	await ensureJurusanSchema().catch(() => {});

	const [sekolahCtx, jurusanRows, rekapRows, kehadiranRows, catatanRows, ekstraRows, poinRows] =
		await Promise.all([
			resolveSekolahKelasContext(sekolahId),
			db.query.tableJurusan
				.findMany({
					columns: { kode: true, nama: true },
					where: eq(tableJurusan.sekolahId, sekolahId)
				})
				.catch(() => []),
			activeSemesterId
				? queryInChunks(validIds, (ids) =>
						db
							.select({
								muridId: tableRekapMurid.muridId,
								nilaiRataRata: tableRekapMurid.nilaiRataRata,
								mapelDinilai: tableRekapMurid.mapelDinilai,
								mapelRelevan: tableRekapMurid.mapelRelevan,
								sakit: tableRekapMurid.sakit,
								izin: tableRekapMurid.izin,
								alfa: tableRekapMurid.alfa,
								punyaPresensi: tableRekapMurid.punyaPresensi
							})
							.from(tableRekapMurid)
							.where(
								and(
									eq(tableRekapMurid.sekolahId, sekolahId),
									eq(tableRekapMurid.semesterId, activeSemesterId),
									inArray(tableRekapMurid.muridId, ids)
								)
							)
					).catch(() => [])
				: Promise.resolve([]),
			queryInChunks(validIds, (ids) =>
				db
					.select({
						muridId: tableKehadiranMurid.muridId,
						sakit: tableKehadiranMurid.sakit,
						izin: tableKehadiranMurid.izin,
						alfa: tableKehadiranMurid.alfa
					})
					.from(tableKehadiranMurid)
					.where(inArray(tableKehadiranMurid.muridId, ids))
			).catch(() => []),
			queryInChunks(validIds, (ids) =>
				db
					.select({
						muridId: tableCatatanWaliKelas.muridId,
						catatan: tableCatatanWaliKelas.catatan
					})
					.from(tableCatatanWaliKelas)
					.where(inArray(tableCatatanWaliKelas.muridId, ids))
			).catch(() => []),
			queryInChunks(validIds, (ids) =>
				db
					.select({
						muridId: tableMuridEkstrakurikuler.muridId,
						nama: tableEkstrakurikuler.nama
					})
					.from(tableMuridEkstrakurikuler)
					.innerJoin(
						tableEkstrakurikuler,
						eq(tableMuridEkstrakurikuler.ekstrakurikulerId, tableEkstrakurikuler.id)
					)
					.where(inArray(tableMuridEkstrakurikuler.muridId, ids))
			).catch(() => []),
			queryInChunks(validIds, (ids) =>
				db
					.select({
						muridId: tablePoinSiswa.muridId,
						poin: tablePoinPelanggaran.poin
					})
					.from(tablePoinSiswa)
					.innerJoin(
						tablePoinPelanggaran,
						eq(tablePoinSiswa.pelanggaranId, tablePoinPelanggaran.id)
					)
					.where(and(eq(tablePoinSiswa.sekolahId, sekolahId), inArray(tablePoinSiswa.muridId, ids)))
			).catch(() => [])
		]);

	const jurusanMap = new Map<string, string>();
	for (const [k, v] of Object.entries(DEFAULT_SMK_JURUSAN_MAP)) {
		jurusanMap.set(normalizeKodeJurusan(k), v);
	}
	for (const j of jurusanRows) {
		const norm = normalizeKodeJurusan(j.kode);
		if (norm && j.nama.trim()) jurusanMap.set(norm, j.nama.trim());
	}

	const rekapByMurid = new Map(rekapRows.map((r) => [r.muridId, r]));
	const kehadiranByMurid = new Map(kehadiranRows.map((r) => [r.muridId, r]));
	const catatanByMurid = new Map(catatanRows.map((r) => [r.muridId, r.catatan ?? '']));

	const ekstraByMurid = new Map<number, string[]>();
	for (const row of ekstraRows) {
		const list = ekstraByMurid.get(row.muridId) ?? [];
		if (row.nama && !list.includes(row.nama)) list.push(row.nama);
		ekstraByMurid.set(row.muridId, list);
	}

	const poinByMurid = new Map<number, { total: number; count: number }>();
	for (const row of poinRows) {
		const current = poinByMurid.get(row.muridId) ?? { total: 0, count: 0 };
		current.total += row.poin ?? 0;
		current.count += 1;
		poinByMurid.set(row.muridId, current);
	}

	const muridById = new Map(muridRows.map((m) => [m.id, m]));
	const orderedIds = muridIds.filter((id) => muridById.has(id));

	const studentContexts: CatatanWaliStudentContext[] = orderedIds.map((id) => {
		const murid = muridById.get(id)!;
		const rekap = rekapByMurid.get(id);
		const manualKehadiran = kehadiranByMurid.get(id);
		const sakit = rekap?.punyaPresensi
			? rekap.sakit
			: (manualKehadiran?.sakit ?? rekap?.sakit ?? 0);
		const izin = rekap?.punyaPresensi ? rekap.izin : (manualKehadiran?.izin ?? rekap?.izin ?? 0);
		const alfa = rekap?.punyaPresensi ? rekap.alfa : (manualKehadiran?.alfa ?? rekap?.alfa ?? 0);
		const parsedKelas = parseKelasKelompok(murid.kelasNama);
		const jurusanKode =
			sekolahCtx.isSmk && parsedKelas.jurusan ? normalizeKodeJurusan(parsedKelas.jurusan) : null;
		const jurusanLabel = jurusanKode
			? formatJurusanLabel(jurusanKode, jurusanMap.get(jurusanKode) ?? null)
			: null;
		const poin = poinByMurid.get(id);

		return {
			muridId: id,
			nama: murid.nama,
			kelasNama: murid.kelasNama,
			fase: murid.kelasFase,
			jurusanLabel,
			rataRata: rekap?.nilaiRataRata ?? null,
			mapelDinilai: rekap?.mapelDinilai ?? 0,
			totalMapel: rekap?.mapelRelevan ?? 0,
			sakit,
			izin,
			alfa,
			ekstrakurikuler: ekstraByMurid.get(id) ?? [],
			poinTotal: poin?.total ?? 0,
			poinJumlah: poin?.count ?? 0,
			catatanSaatIni: catatanByMurid.get(id) ?? null
		};
	});

	const contextById = new Map(studentContexts.map((c) => [c.muridId, c]));

	try {
		const generated = await requestAiJson({
			settings,
			prompt: buildCatatanWaliPrompt({
				students: studentContexts,
				semesterLabel,
				jenjangLabel: sekolahCtx.jenjangLabel,
				gaya,
				arahan
			}),
			responseSchema: RESPONSE_SCHEMA,
			parse: (raw) => parseCatatanWaliPayload(raw, orderedIds)
		});

		return json({
			items: generated.map((item) => {
				const ctx = contextById.get(item.muridId)!;
				return {
					muridId: item.muridId,
					nama: ctx.nama,
					catatan: item.catatan,
					ringkasanKonteks: formatStudentContextSummary(ctx)
				};
			})
		});
	} catch (err) {
		const { status, message } = formatAiApiError(err);
		return json({ message }, { status });
	}
};
