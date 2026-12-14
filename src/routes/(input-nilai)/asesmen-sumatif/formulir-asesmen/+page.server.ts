import db from '$lib/server/db';
import { resolveSekolahAcademicContext } from '$lib/server/db/academic';
import { formatNamaPeserta } from '$lib/nama-peserta';
import { ensureAsesmenSumatifSchema } from '$lib/server/db/ensure-asesmen-sumatif';
import { canAccessKelas } from '$lib/server/kelas-akses';
import { markRekapKelasStale } from '$lib/server/rekap-nilai';
import {
	tableAsesmenSumatif,
	tableAsesmenSumatifTujuan,
	tableKelas,
	tableMataPelajaran,
	tableMurid,
	tableTujuanPembelajaran
} from '$lib/server/db/schema';
import { unflattenFormData } from '$lib/utils';
import { fail, error, redirect } from '@sveltejs/kit';
import { and, asc, eq, inArray, isNull, or } from 'drizzle-orm';
import { authority } from '../../../pengguna/utils.server';
import {
	buildGuruMapelPicker,
	buildMapelPicker,
	namaVarianUntukMurid
} from '$lib/server/mapel-picker';
import { bolehAksesMapel, getAksesMapelUser, needsMapelFilter } from '$lib/server/mapel-access';
import { catatAudit } from '$lib/admin/audit.server';
import { loadKunciNilai, pastikanNilaiTidakTerkunci } from '$lib/server/nilai-kunci';
import {
	bobotMapelEfektif,
	konfigurasiNilaiDariSekolah,
	effectiveColumnBobot,
	hitungRataBerbobot,
	hitungNilaiAkhirRts,
	hitungNilaiAkhirSumatif,
	nilaiEfektifAkhir,
	type JenisAsesmen
} from '$lib/server/nilai-sumatif';

const DEFAULT_LINGKUP = 'Tanpa lingkup materi';

function parseJenisAsesmen(value: unknown): JenisAsesmen {
	if (value === 'sumatif' || value === 'as') return value;
	return 'formatif';
}

function weightedAverageFromTujuan(
	rows: Array<{ lingkupMateri: string | null; bobot: number | null; nilai: number | null }>
): number | null {
	const groups = new Map<string, { bobot: number; values: number[] }>();
	for (const row of rows) {
		if (row.nilai == null) continue;
		const key = (row.lingkupMateri ?? '').trim().toLowerCase() || `tp-${groups.size}`;
		const existing = groups.get(key);
		const bobot = effectiveColumnBobot(row.bobot);
		if (existing) {
			existing.values.push(row.nilai);
			if (existing.bobot <= 0 && bobot > 0) existing.bobot = bobot;
		} else {
			groups.set(key, { bobot, values: [row.nilai] });
		}
	}
	if (!groups.size) return null;
	const entries = Array.from(groups.values()).map((g) => ({
		nilai: g.values.reduce((sum, v) => sum + v, 0) / g.values.length,
		bobot: g.bobot
	}));
	return hitungRataBerbobot(entries);
}

function normalize(value: string | null | undefined) {
	return value?.trim().toLowerCase() ?? '';
}

function normalizeLingkup(value: string | null | undefined) {
	const trimmed = value?.trim();
	return trimmed && trimmed.length > 0 ? trimmed : DEFAULT_LINGKUP;
}

function normalizeScore(value: number | null | undefined) {
	if (value == null || Number.isNaN(value)) return null;
	return Math.round(Number(value) * 100) / 100;
}

function parseScore(raw: unknown, label: string, errors: string[]) {
	if (raw == null) return null;
	const text = typeof raw === 'string' ? raw.trim() : String(raw).trim();
	if (!text) return null;
	const normalized = text.replace(',', '.');
	const pattern = /^(?:100(?:\.0{1,2})?|\d{1,2}(?:\.\d{1,2})?)$/;
	if (!pattern.test(normalized)) {
		errors.push(`Nilai ${label} harus dalam rentang 0-100 dengan maksimal 2 desimal.`);
		return null;
	}
	const score = Number.parseFloat(normalized);
	if (!Number.isFinite(score) || score < 0 || score > 100) {
		errors.push(`Nilai ${label} harus dalam rentang 0-100 dengan maksimal 2 desimal.`);
		return null;
	}
	return Math.round(score * 100) / 100;
}

const BOBOT_TOTAL = 100;

function sanitizeBobot(value: number | null | undefined) {
	if (value == null || Number.isNaN(value)) return 0;
	const finite = Number(value);
	if (!Number.isFinite(finite) || finite <= 0) return 0;
	return Math.round(finite * 100) / 100;
}

function deriveLingkupBobot(
	tujuanList: Array<{ lingkupMateri: string | null; bobot: number | null }>
) {
	const groups = new Map<string, { bobot: number; isManual: boolean }>();

	for (const tujuan of tujuanList) {
		const lingkup = normalizeLingkup(tujuan.lingkupMateri);
		const sanitized = sanitizeBobot(tujuan.bobot);
		const existing = groups.get(lingkup);
		if (!existing) {
			groups.set(lingkup, { bobot: sanitized, isManual: sanitized > 0 });
			continue;
		}
		if (!existing.isManual && sanitized > 0) {
			existing.bobot = sanitized;
			existing.isManual = true;
		}
	}

	let manualSum = 0;
	const autoKeys: string[] = [];

	for (const [key, entry] of groups.entries()) {
		if (entry.isManual && entry.bobot > 0) {
			manualSum += entry.bobot;
		} else {
			autoKeys.push(key);
		}
	}

	let remaining = BOBOT_TOTAL - manualSum;
	if (!Number.isFinite(remaining) || remaining < 0) {
		remaining = 0;
	}

	const autoValue = autoKeys.length > 0 ? Math.round((remaining / autoKeys.length) * 100) / 100 : 0;

	const result = new Map<string, number>();

	for (const [key, entry] of groups.entries()) {
		if (entry.isManual && entry.bobot > 0) {
			result.set(key, entry.bobot);
		} else {
			result.set(key, autoKeys.length > 0 ? autoValue : 0);
		}
	}

	return result;
}

export async function load({ url, locals, depends, parent }) {
	depends('app:asesmen-sumatif/formulir');
	const { user: enrichedUser } = await parent();
	const muridIdParam = url.searchParams.get('murid_id');
	const mapelIdParam = url.searchParams.get('mapel_id');

	const muridId = muridIdParam ? Number(muridIdParam) : Number.NaN;
	const mapelId = mapelIdParam ? Number(mapelIdParam) : Number.NaN;

	if (!Number.isInteger(muridId) || !Number.isInteger(mapelId)) {
		throw error(400, 'Parameter asesmen tidak valid.');
	}

	const sekolahId = locals.sekolah?.id ?? null;
	if (!sekolahId) {
		throw error(401, 'Sekolah aktif tidak ditemukan.');
	}
	const activeSemesterId =
		locals.activeSemesterId ?? (await resolveSekolahAcademicContext(sekolahId)).activeSemesterId;

	const murid = await db.query.tableMurid.findFirst({
		columns: { id: true, nama: true, kelasId: true, agama: true },
		where: and(
			eq(tableMurid.id, muridId),
			eq(tableMurid.sekolahId, sekolahId),
			activeSemesterId ? eq(tableMurid.semesterId, activeSemesterId) : undefined
		)
	});

	if (!murid) {
		throw error(404, 'Data murid tidak ditemukan.');
	}
	const kelasRow = await db.query.tableKelas.findFirst({
		columns: { id: true },
		where: and(
			eq(tableKelas.id, murid.kelasId),
			eq(tableKelas.sekolahId, sekolahId),
			activeSemesterId ? eq(tableKelas.semesterId, activeSemesterId) : undefined
		)
	});
	if (!kelasRow) {
		throw error(404, 'Kelas murid tidak ditemukan pada semester aktif.');
	}
	if (!(await canAccessKelas(locals.user, sekolahId, murid.kelasId))) {
		throw error(403, 'Anda tidak memiliki akses ke kelas ini.');
	}

	const mapel = await db.query.tableMataPelajaran.findFirst({
		columns: {
			id: true,
			nama: true,
			kelasId: true,
			kkm: true,
			bobotFormatif: true,
			bobotSumatif: true,
			bobotAs: true
		},
		where: eq(tableMataPelajaran.id, mapelId)
	});

	if (!mapel || mapel.kelasId !== murid.kelasId) {
		throw error(404, 'Mata pelajaran tidak ditemukan untuk murid ini.');
	}

	// Backstop varian agama/PKS: mapel induk maupun varian selalu dialihkan ke
	// varian sesuai agama murid (menutup akses URL langsung varian yang salah).
	{
		const targetVariant = namaVarianUntukMurid(mapel.nama, murid.agama);
		if (targetVariant && normalize(targetVariant) !== normalize(mapel.nama)) {
			const kelasMapels = await db.query.tableMataPelajaran.findMany({
				columns: { id: true, nama: true, kelasId: true },
				where: eq(tableMataPelajaran.kelasId, murid.kelasId)
			});
			const variantRecord = kelasMapels.find((r) => normalize(r.nama) === normalize(targetVariant));
			if (variantRecord) {
				const params = new URLSearchParams();
				params.set('murid_id', String(murid.id));
				params.set('mapel_id', String(variantRecord.id));
				throw redirect(303, `${url.pathname}?${params.toString()}`);
			}
		}
	}

	// Permission check: Allow admin, kepala_sekolah unconditionally.
	// wali_kelas on own class gets full access; on non-own class and user (guru mapel),
	// restrict to assigned mata pelajaran only.
	const smUserType = (locals.user as { type?: string } | null)?.type;
	if (smUserType !== 'admin' && smUserType !== 'kepala_sekolah') {
		if (needsMapelFilter(enrichedUser, murid.kelasId) && locals.user?.id) {
			const boleh = await bolehAksesMapel(locals.user, mapel);
			if (!boleh) {
				throw redirect(303, '/forbidden?required=mapel_id');
			}
		} else if (smUserType !== 'wali_kelas') {
			authority('input_nilai_asesmen_sumatif');
		}
	}

	// Daftar mapel kelas untuk select pindah mapel di form (pola halaman daftar).
	// Varian agama/PKS digabung; label memakai namaLokal fallback nama.
	// Guru mapel ('user') hanya melihat mapel yang di-assign kepadanya.
	const mapelRows = await db.query.tableMataPelajaran.findMany({
		columns: { id: true, nama: true, namaLokal: true },
		where: eq(tableMataPelajaran.kelasId, murid.kelasId),
		orderBy: asc(tableMataPelajaran.nama)
	});
	const guruUser = needsMapelFilter(enrichedUser, murid.kelasId)
		? (locals.user as { id?: number; mataPelajaranId?: number | null } | null)
		: null;
	let picker;
	if (guruUser?.id) {
		const akses = await getAksesMapelUser(
			{
				id: guruUser.id,
				mataPelajaranId: guruUser.mataPelajaranId
			},
			murid.kelasId
		);
		picker = buildGuruMapelPicker(mapelRows, akses.ids, akses.names, mapel.id);
	} else {
		picker = buildMapelPicker(mapelRows, mapel.id);
	}

	await ensureAsesmenSumatifSchema();

	const tujuanPembelajaran = await db.query.tableTujuanPembelajaran.findMany({
		columns: {
			id: true,
			deskripsi: true,
			lingkupMateri: true,
			bobot: true,
			teknikPenilaianId: true,
			jenisAsesmen: true
		},
		with: {
			teknikPenilaian: {
				columns: { id: true, nama: true, singkatan: true, keterangan: true }
			}
		},
		where: and(
			eq(tableTujuanPembelajaran.mataPelajaranId, mapel.id),
			or(
				eq(tableTujuanPembelajaran.jenisAsesmen, 'formatif'),
				isNull(tableTujuanPembelajaran.jenisAsesmen)
			)
		),
		orderBy: [asc(tableTujuanPembelajaran.lingkupMateri), asc(tableTujuanPembelajaran.id)]
	});

	const hasLingkupComplete = tujuanPembelajaran.every(
		(t) => normalizeLingkup(t.lingkupMateri) !== DEFAULT_LINGKUP
	);

	const tujuanIds = tujuanPembelajaran.map((item) => item.id);
	const lingkupBobotMap = deriveLingkupBobot(tujuanPembelajaran);

	const nilaiTujuan = tujuanIds.length
		? await db.query.tableAsesmenSumatifTujuan.findMany({
				columns: { tujuanPembelajaranId: true, nilai: true },
				where: and(
					eq(tableAsesmenSumatifTujuan.muridId, murid.id),
					inArray(tableAsesmenSumatifTujuan.tujuanPembelajaranId, tujuanIds)
				)
			})
		: [];

	const nilaiMap = new Map(
		nilaiTujuan.map((item) => [item.tujuanPembelajaranId, normalizeScore(item.nilai)])
	);

	const sumatifRecord = await db.query.tableAsesmenSumatif.findFirst({
		columns: {
			naLingkup: true,
			stsTes: true,
			stsNonTes: true,
			sts: true,
			sasTes: true,
			sasNonTes: true,
			sas: true,
			nilaiAkhir: true,
			nilaiAkhirRts: true
		},
		where: and(
			eq(tableAsesmenSumatif.muridId, murid.id),
			eq(tableAsesmenSumatif.mataPelajaranId, mapel.id)
		)
	});

	const entries = tujuanPembelajaran.map((item, index) => {
		const lingkupMateri = normalizeLingkup(item.lingkupMateri);
		const bobot = lingkupBobotMap.get(lingkupMateri) ?? null;
		return {
			index: index + 1,
			tujuanPembelajaranId: item.id,
			deskripsi: item.deskripsi,
			lingkupMateri,
			bobot,
			teknikPenilaianId: item.teknikPenilaianId ?? null,
			teknikPenilaian: item.teknikPenilaian ?? null,
			nilai: nilaiMap.has(item.id) ? (nilaiMap.get(item.id) ?? null) : null
		};
	});

	const kunciNilai = await loadKunciNilai([mapel.id]);
	const infoKunci = kunciNilai.get(mapel.id) ?? null;

	const meta: PageMeta = { title: `Form Asesmen Sumatif - ${mapel.nama}` };
	const konfigurasiSekolah = konfigurasiNilaiDariSekolah(locals.sekolah ?? null);
	const mapelBobot = bobotMapelEfektif(mapel, konfigurasiSekolah);

	return {
		meta,
		murid: { id: murid.id, nama: formatNamaPeserta(murid.nama) },
		kelasId: murid.kelasId,
		mapelList: picker.mapelList,
		pickerMapelId: picker.pickerMapelId,
		mapel: { id: mapel.id, nama: mapel.nama, kkm: mapel.kkm ?? 0 },
		terkunci: Boolean(infoKunci),
		dikunciOleh: infoKunci?.dikunciOleh ?? null,
		hasTujuan: entries.length > 0,
		hasLingkupComplete,
		entries,
		sumatifWeights: {
			lingkup: mapelBobot.bobotAkhir.lingkup,
			sts: mapelBobot.bobotAkhir.sts,
			sas: mapelBobot.bobotAkhir.sas
		},
		sumatifWeightsRts: {
			lingkup: mapelBobot.bobotRts.lingkup,
			sts: mapelBobot.bobotRts.sts
		},
		initialScores: {
			naLingkup: normalizeScore(sumatifRecord?.naLingkup ?? null),
			stsTes: normalizeScore(sumatifRecord?.stsTes ?? null),
			stsNonTes: normalizeScore(sumatifRecord?.stsNonTes ?? null),
			sts: normalizeScore(sumatifRecord?.sts ?? null),
			sasTes: normalizeScore(sumatifRecord?.sasTes ?? null),
			sasNonTes: normalizeScore(sumatifRecord?.sasNonTes ?? null),
			sas: normalizeScore(sumatifRecord?.sas ?? null),
			nilaiAkhir: normalizeScore(sumatifRecord?.nilaiAkhir ?? null)
		}
	};
}

export const actions = {
	save: async ({ request, locals }) => {
		const formPayload = unflattenFormData<{
			muridId?: string;
			mapelId?: string;
			entries?: Record<string, { tujuanPembelajaranId?: string; nilai?: string }>;
			sasTes?: string;
			sasNonTes?: string;
			stsTes?: string;
			stsNonTes?: string;
		}>(await request.formData());

		const muridId = Number(formPayload.muridId ?? '');
		const mapelId = Number(formPayload.mapelId ?? '');

		if (!Number.isInteger(muridId) || !Number.isInteger(mapelId)) {
			return fail(400, { fail: 'Data murid atau mata pelajaran tidak valid.' });
		}

		const sekolahId = locals.sekolah?.id ?? null;
		if (!sekolahId) {
			return fail(401, { fail: 'Sekolah aktif tidak ditemukan.' });
		}
		const activeSemesterId =
			locals.activeSemesterId ?? (await resolveSekolahAcademicContext(sekolahId)).activeSemesterId;

		const murid = await db.query.tableMurid.findFirst({
			columns: { id: true, kelasId: true, nama: true, agama: true },
			where: and(
				eq(tableMurid.id, muridId),
				eq(tableMurid.sekolahId, sekolahId),
				activeSemesterId ? eq(tableMurid.semesterId, activeSemesterId) : undefined
			)
		});

		if (!murid) {
			return fail(404, { fail: 'Murid tidak ditemukan.' });
		}
		const kelasRow = await db.query.tableKelas.findFirst({
			columns: { id: true, semesterId: true },
			where: and(
				eq(tableKelas.id, murid.kelasId),
				eq(tableKelas.sekolahId, sekolahId),
				activeSemesterId ? eq(tableKelas.semesterId, activeSemesterId) : undefined
			)
		});
		if (!kelasRow) {
			return fail(404, { fail: 'Kelas tidak ditemukan pada semester aktif.' });
		}
		if (!(await canAccessKelas(locals.user, sekolahId, murid.kelasId))) {
			return fail(403, { fail: 'Anda tidak memiliki akses ke kelas ini.' });
		}

		const mapel = await db.query.tableMataPelajaran.findFirst({
			columns: {
				id: true,
				kelasId: true,
				nama: true,
				bobotFormatif: true,
				bobotSumatif: true,
				bobotAs: true
			},
			where: eq(tableMataPelajaran.id, mapelId)
		});
		if (!mapel || mapel.kelasId !== murid.kelasId) {
			return fail(404, { fail: 'Mata pelajaran tidak ditemukan.' });
		}
		const targetVariant = namaVarianUntukMurid(mapel.nama, murid.agama);
		if (targetVariant && normalize(targetVariant) !== normalize(mapel.nama)) {
			return fail(400, {
				fail: 'Mata pelajaran tidak sesuai dengan agama murid yang dipilih.'
			});
		}

		// Permission check: Allow admin, kepala_sekolah unconditionally.
		// wali_kelas on own class gets full access; on non-own class and user (guru mapel),
		// restrict to assigned mata pelajaran only.
		const saveSmUserType = (locals.user as { type?: string } | null)?.type;
		if (saveSmUserType !== 'admin' && saveSmUserType !== 'kepala_sekolah') {
			let needsMapelCheck = saveSmUserType === 'user';
			if (saveSmUserType === 'wali_kelas' && locals.user) {
				const pegawaiId = (locals.user as { pegawaiId?: number | null }).pegawaiId;
				if (!pegawaiId) {
					return fail(403, { fail: 'Anda tidak memiliki akses ke mata pelajaran ini.' });
				}
				const ownKelas = await db.query.tableKelas.findFirst({
					columns: { id: true },
					where: and(eq(tableKelas.id, mapel.kelasId), eq(tableKelas.waliKelasId, pegawaiId))
				});
				if (!ownKelas) needsMapelCheck = true;
			}
			if (needsMapelCheck && locals.user?.id) {
				const boleh = await bolehAksesMapel(locals.user, mapel);
				if (!boleh) {
					return fail(403, { fail: 'Anda tidak memiliki akses ke mata pelajaran ini.' });
				}
			} else if (saveSmUserType !== 'wali_kelas') {
				authority('input_nilai_asesmen_sumatif');
			}
		}

		await ensureAsesmenSumatifSchema();
		await pastikanNilaiTidakTerkunci(mapel.id, mapel.nama);

		// Nilai akhir lama dicatat untuk jejak audit & mempertahankan nilaiRevisi jika sudah ada.
		const nilaiSebelum = await db.query.tableAsesmenSumatif.findFirst({
			columns: { id: true, nilaiAkhir: true, nilaiRevisi: true },
			where: and(
				eq(tableAsesmenSumatif.muridId, murid.id),
				eq(tableAsesmenSumatif.mataPelajaranId, mapel.id)
			)
		});

		const allTujuanList = await db.query.tableTujuanPembelajaran.findMany({
			columns: { id: true, lingkupMateri: true, bobot: true, jenisAsesmen: true },
			where: eq(tableTujuanPembelajaran.mataPelajaranId, mapel.id),
			orderBy: [asc(tableTujuanPembelajaran.lingkupMateri), asc(tableTujuanPembelajaran.id)]
		});
		const tujuanList = allTujuanList.filter(
			(t) => parseJenisAsesmen(t.jenisAsesmen) === 'formatif'
		);
		const customSumatifList = allTujuanList.filter(
			(t) => parseJenisAsesmen(t.jenisAsesmen) === 'sumatif'
		);
		const customAsList = allTujuanList.filter((t) => parseJenisAsesmen(t.jenisAsesmen) === 'as');

		if (!tujuanList.length) {
			return fail(400, { fail: 'Belum ada tujuan pembelajaran untuk mata pelajaran ini.' });
		}

		// Ensure every tujuan has a non-empty lingkup; require teacher to set this first.
		const tujuanLingkupComplete = tujuanList.every(
			(t) => normalizeLingkup(t.lingkupMateri) !== DEFAULT_LINGKUP
		);
		if (!tujuanLingkupComplete) {
			return fail(400, {
				fail: "Semua kolom 'Lingkup Materi' pada tujuan pembelajaran harus diisi sebelum menyimpan penilaian sumatif. Silakan lengkapi Lingkup Materi di menu Intrakurikuler."
			});
		}

		const lingkupBobotMap = deriveLingkupBobot(tujuanList);
		const tujuanSet = new Set(tujuanList.map((item) => item.id));
		const rawEntries = Object.values(formPayload.entries ?? {});
		const entriesByTujuan = new Map<number, { nilai?: string }>();

		for (const entry of rawEntries) {
			const tujuanIdRaw = entry?.tujuanPembelajaranId ?? '';
			const tujuanId = Number(tujuanIdRaw);
			if (!Number.isInteger(tujuanId) || !tujuanSet.has(tujuanId)) {
				continue;
			}
			if (!entriesByTujuan.has(tujuanId)) {
				entriesByTujuan.set(tujuanId, { nilai: entry?.nilai });
			}
		}

		const errors: string[] = [];
		const nilaiByTujuan = new Map<number, number | null>();

		tujuanList.forEach((tujuan, index) => {
			const payload = entriesByTujuan.get(tujuan.id);
			const nilai = parseScore(payload?.nilai, `tujuan pembelajaran nomor ${index + 1}`, errors);
			nilaiByTujuan.set(tujuan.id, nilai);
		});

		const stsTes = parseScore(formPayload.stsTes, 'tes Sumatif Tengah Semester', errors);
		const stsNonTes = parseScore(formPayload.stsNonTes, 'non tes Sumatif Tengah Semester', errors);

		const sasTes = parseScore(formPayload.sasTes, 'tes Sumatif Akhir Semester', errors);
		const sasNonTes = parseScore(formPayload.sasNonTes, 'non tes Sumatif Akhir Semester', errors);

		if (errors.length) {
			return fail(400, { fail: errors[0] });
		}

		const grouped = new Map<
			string,
			{
				bobot: number | null;
				values: number[];
			}
		>();

		for (const tujuan of tujuanList) {
			const lingkup = normalizeLingkup(tujuan.lingkupMateri);
			let group = grouped.get(lingkup);
			if (!group) {
				group = {
					bobot: lingkupBobotMap.get(lingkup) ?? null,
					values: []
				};
				grouped.set(lingkup, group);
			} else if (group.bobot == null) {
				const derivedBobot = lingkupBobotMap.get(lingkup);
				if (derivedBobot != null) {
					group.bobot = derivedBobot;
				}
			}
			const nilai = nilaiByTujuan.get(tujuan.id) ?? null;
			if (nilai != null) {
				group.values.push(nilai);
			}
		}

		let weightedSum = 0;
		let totalWeight = 0;
		let averageSum = 0;
		let averageCount = 0;

		for (const group of grouped.values()) {
			if (!group.values.length) continue;
			const avg = group.values.reduce((total, value) => total + value, 0) / group.values.length;
			const roundedAvg = Math.round(avg * 100) / 100;
			averageSum += roundedAvg;
			averageCount += 1;
			const bobot = group.bobot ?? 0;
			if (bobot > 0) {
				weightedSum += roundedAvg * bobot;
				totalWeight += bobot;
			}
		}

		let naLingkup: number | null = null;
		if (totalWeight > 0) {
			naLingkup = Math.round((weightedSum / totalWeight) * 100) / 100;
		} else if (averageCount > 0) {
			naLingkup = Math.round((averageSum / averageCount) * 100) / 100;
		}

		const stsValues = [stsTes, stsNonTes].filter((value): value is number => value != null);
		let sts: number | null = null;
		if (stsValues.length) {
			const sum = stsValues.reduce((total, value) => total + value, 0);
			sts = Math.round((sum / stsValues.length) * 100) / 100;
		} else if (customSumatifList.length > 0) {
			const customIds = customSumatifList.map((t) => t.id);
			const customScores = await db.query.tableAsesmenSumatifTujuan.findMany({
				columns: { tujuanPembelajaranId: true, nilai: true },
				where: and(
					eq(tableAsesmenSumatifTujuan.muridId, murid.id),
					inArray(tableAsesmenSumatifTujuan.tujuanPembelajaranId, customIds)
				)
			});
			const scoreById = new Map(customScores.map((s) => [s.tujuanPembelajaranId, s.nilai]));
			sts = weightedAverageFromTujuan(
				customSumatifList.map((t) => ({
					lingkupMateri: t.lingkupMateri,
					bobot: t.bobot,
					nilai: scoreById.get(t.id) ?? null
				}))
			);
		}

		const sasValues = [sasTes, sasNonTes].filter((value): value is number => value != null);
		let sas: number | null = null;
		if (sasValues.length) {
			const sum = sasValues.reduce((total, value) => total + value, 0);
			sas = Math.round((sum / sasValues.length) * 100) / 100;
		} else if (customAsList.length > 0) {
			const customIds = customAsList.map((t) => t.id);
			const customScores = await db.query.tableAsesmenSumatifTujuan.findMany({
				columns: { tujuanPembelajaranId: true, nilai: true },
				where: and(
					eq(tableAsesmenSumatifTujuan.muridId, murid.id),
					inArray(tableAsesmenSumatifTujuan.tujuanPembelajaranId, customIds)
				)
			});
			const scoreById = new Map(customScores.map((s) => [s.tujuanPembelajaranId, s.nilai]));
			sas = weightedAverageFromTujuan(
				customAsList.map((t) => ({
					lingkupMateri: t.lingkupMateri,
					bobot: t.bobot,
					nilai: scoreById.get(t.id) ?? null
				}))
			);
		}

		// Bobot mengikuti per-mapel (jika diatur) atau fallback ke default sekolah.
		const konfigurasi = konfigurasiNilaiDariSekolah(locals.sekolah ?? null);
		const mapelBobot = bobotMapelEfektif(mapel, konfigurasi);

		// Compute nilaiAkhirRTS using RTS bobot (Formatif + Sumatif saja, tanpa AS)
		const nilaiAkhirRts = hitungNilaiAkhirRts({ naLingkup, sts }, mapelBobot.bobotRts);

		// Compute final nilaiAkhir preserving any existing manual nilaiRevisi
		const nilaiAkhirAsli = hitungNilaiAkhirSumatif({ naLingkup, sts, sas }, mapelBobot.bobotAkhir);
		const nilaiRevisi = nilaiSebelum?.nilaiRevisi ?? null;
		const nilaiAkhir = nilaiEfektifAkhir(nilaiAkhirAsli, nilaiRevisi);

		const hasTujuanScores = Array.from(nilaiByTujuan.values()).some((value) => value != null);
		const shouldPersistAggregate =
			hasTujuanScores ||
			stsTes != null ||
			stsNonTes != null ||
			sts != null ||
			sasTes != null ||
			sasNonTes != null ||
			sas != null ||
			naLingkup != null ||
			nilaiAkhir != null;

		const now = new Date().toISOString();

		await db.transaction(async (tx) => {
			for (const tujuan of tujuanList) {
				const nilai = nilaiByTujuan.get(tujuan.id) ?? null;
				if (nilai == null) {
					await tx
						.delete(tableAsesmenSumatifTujuan)
						.where(
							and(
								eq(tableAsesmenSumatifTujuan.muridId, murid.id),
								eq(tableAsesmenSumatifTujuan.tujuanPembelajaranId, tujuan.id)
							)
						);
					continue;
				}

				await tx
					.insert(tableAsesmenSumatifTujuan)
					.values({
						muridId: murid.id,
						mataPelajaranId: mapel.id,
						tujuanPembelajaranId: tujuan.id,
						nilai,
						updatedAt: now
					})
					.onConflictDoUpdate({
						target: [
							tableAsesmenSumatifTujuan.muridId,
							tableAsesmenSumatifTujuan.tujuanPembelajaranId
						],
						set: {
							nilai,
							mataPelajaranId: mapel.id,
							updatedAt: now
						}
					});
			}

			if (!shouldPersistAggregate) {
				await tx
					.delete(tableAsesmenSumatif)
					.where(
						and(
							eq(tableAsesmenSumatif.muridId, murid.id),
							eq(tableAsesmenSumatif.mataPelajaranId, mapel.id)
						)
					);
				return;
			}

			await tx
				.insert(tableAsesmenSumatif)
				.values({
					muridId: murid.id,
					mataPelajaranId: mapel.id,
					naLingkup,
					stsTes,
					stsNonTes,
					sts,
					sasTes,
					sasNonTes,
					sas,
					nilaiAkhirAsli,
					nilaiRevisi,
					nilaiAkhir,
					nilaiAkhirRts,
					updatedAt: now
				})
				.onConflictDoUpdate({
					target: [tableAsesmenSumatif.muridId, tableAsesmenSumatif.mataPelajaranId],
					set: {
						naLingkup,
						stsTes,
						stsNonTes,
						sts,
						sasTes,
						sasNonTes,
						sas,
						nilaiAkhirAsli,
						nilaiAkhir,
						nilaiAkhirRts,
						updatedAt: now
					}
				});
		});

		await markRekapKelasStale(murid.kelasId, kelasRow.semesterId);

		const nilaiLama = nilaiSebelum?.nilaiAkhir ?? null;
		if (nilaiLama !== nilaiAkhir) {
			await catatAudit({
				sekolahId,
				userId: locals.user?.id ?? null,
				aktor: locals.user?.username ?? null,
				aksi: 'update_nilai',
				entitas: 'asesmen_sumatif',
				entitasId: mapel.id,
				ringkasan: `Nilai akhir ${mapel.nama} - ${murid.nama}`,
				detail: {
					muridId: murid.id,
					nilaiLama,
					nilaiBaru: nilaiAkhir
				}
			});
		}

		return {
			message: 'Penilaian sumatif berhasil disimpan.',
			payload: {
				tujuanScores: tujuanList.map((tujuan) => ({
					tujuanPembelajaranId: tujuan.id,
					nilai: nilaiByTujuan.get(tujuan.id) ?? null
				})),
				aggregates: {
					naLingkup,
					stsTes,
					stsNonTes,
					sts,
					sasTes,
					sasNonTes,
					sas,
					nilaiAkhir,
					nilaiAkhirRts
				}
			}
		};
	}
};
