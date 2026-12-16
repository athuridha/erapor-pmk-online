import { kelompokTemplateKelas } from '$lib/excel/kolom-nilai';
import { fillTemplate } from '$lib/excel/template';
import { bobotMapelEfektif, konfigurasiNilaiDariSekolah } from '$lib/server/nilai-sumatif';
import { urutkanPeserta } from '$lib/nilai-sumatif-peserta';
import db from '$lib/server/db';
import { resolveSekolahAcademicContext } from '$lib/server/db/academic';
import { ensureAsesmenSumatifSchema } from '$lib/server/db/ensure-asesmen-sumatif';
import {
	tableAsesmenSumatif,
	tableAsesmenSumatifTujuan,
	tableKelas,
	tableMataPelajaran,
	tableMurid,
	tableTujuanPembelajaran
} from '$lib/server/db/schema';
import { excelResponse } from '$lib/server/excel-helpers';
import { muatWorkbook } from '$lib/server/import-data/excel';
import { canAccessKelas, managedWaliKelasIdSet } from '$lib/server/kelas-akses';
import { bolehAksesMapel, needsMapelFilter } from '$lib/server/mapel-access';
import { muridAgamaKey } from '$lib/server/mapel-picker';
import { muridAktifDiKelas } from '$lib/server/route-utils';
import { pksMapelOptions } from '$lib/statics';
import { error } from '@sveltejs/kit';
import { and, asc, eq } from 'drizzle-orm';
import { isAdminUser, isAuthorizedUser } from '../../../pengguna/permissions';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ locals, url }) => {
	const user = locals.user;
	if (!user) throw error(401, 'Silakan login terlebih dahulu.');
	if (!isAuthorizedUser(['input_nilai_asesmen_sumatif'], user)) {
		throw error(403, 'Anda tidak memiliki izin mengunduh template penilaian mapel.');
	}
	const sekolahId = locals.sekolah?.id ?? null;
	if (!sekolahId) throw error(401, 'Sekolah aktif tidak ditemukan.');

	const kelasId = Number(url.searchParams.get('kelas_id') ?? url.searchParams.get('kelasId') ?? '');
	const mapelId = Number(url.searchParams.get('mapel_id') ?? url.searchParams.get('mapelId') ?? '');
	if (!Number.isInteger(kelasId) || kelasId <= 0 || !Number.isInteger(mapelId) || mapelId <= 0) {
		throw error(400, 'Pilih kelas dan mata pelajaran terlebih dahulu.');
	}

	await ensureAsesmenSumatifSchema();

	const activeSemesterId =
		locals.activeSemesterId ?? (await resolveSekolahAcademicContext(sekolahId)).activeSemesterId;

	const kelas = await db.query.tableKelas.findFirst({
		columns: { id: true, nama: true, semesterId: true, fase: true },
		where: and(
			eq(tableKelas.id, kelasId),
			eq(tableKelas.sekolahId, sekolahId),
			activeSemesterId ? eq(tableKelas.semesterId, activeSemesterId) : undefined
		)
	});
	if (!kelas) throw error(404, 'Kelas tidak ditemukan pada semester aktif.');
	if (!(await canAccessKelas(user, sekolahId, kelasId))) {
		throw error(403, 'Anda tidak memiliki akses ke kelas ini.');
	}

	const mapel = await db.query.tableMataPelajaran.findFirst({
		columns: {
			id: true,
			nama: true,
			namaLokal: true,
			kelasId: true,
			pengaturanSts: true,
			bobotSumatifMerdeka: true,
			bobotFormatif: true,
			bobotSumatif: true,
			bobotAs: true
		},
		where: and(eq(tableMataPelajaran.id, mapelId), eq(tableMataPelajaran.kelasId, kelasId))
	});
	if (!mapel) throw error(404, 'Mata pelajaran tidak ditemukan di kelas ini.');

	const isWaliKelasTarget =
		!isAdminUser(user) &&
		(await managedWaliKelasIdSet(user, sekolahId, activeSemesterId)).has(kelasId);
	if (
		needsMapelFilter(user) &&
		!isWaliKelasTarget &&
		!(await bolehAksesMapel(user, mapel, { sekolahId, semesterId: activeSemesterId }))
	) {
		throw error(403, 'Anda tidak memiliki akses ke mata pelajaran ini.');
	}

	const [tujuan, allMurid, existingAsesmen, existingTujuanNilai] = await Promise.all([
		db.query.tableTujuanPembelajaran.findMany({
			columns: {
				id: true,
				mataPelajaranId: true,
				lingkupMateri: true,
				deskripsi: true,
				jenisAsesmen: true,
				bobot: true,
				bobotTp: true
			},
			with: { teknikPenilaian: { columns: { singkatan: true } } },
			where: eq(tableTujuanPembelajaran.mataPelajaranId, mapelId),
			orderBy: asc(tableTujuanPembelajaran.id)
		}),
		db.query.tableMurid.findMany({
			columns: { id: true, nama: true, agama: true },
			where: and(
				eq(tableMurid.sekolahId, sekolahId),
				eq(tableMurid.kelasId, kelasId),
				kelas.semesterId ? eq(tableMurid.semesterId, kelas.semesterId) : undefined,
				muridAktifDiKelas()
			)
		}),
		db.query.tableAsesmenSumatif.findMany({
			columns: {
				muridId: true,
				naLingkup: true,
				nilaiRevisi: true,
				nilaiUts: true,
				sts: true,
				sas: true
			},
			where: eq(tableAsesmenSumatif.mataPelajaranId, mapelId)
		}),
		db.query.tableAsesmenSumatifTujuan.findMany({
			columns: {
				muridId: true,
				tujuanPembelajaranId: true,
				nilai: true
			},
			where: eq(tableAsesmenSumatifTujuan.mataPelajaranId, mapelId)
		})
	]);

	// Filter students for PKS variant subjects only; Agama subjects follow normal class roster.
	const normMapel = mapel.nama.trim().toLowerCase();
	const religionKey =
		pksMapelOptions.find((o) => o.name.trim().toLowerCase() === normMapel)?.key ?? null;
	const muridList = religionKey
		? allMurid.filter((m) => muridAgamaKey(m.agama) === religionKey)
		: allMurid;

	const asesmenByMurid = new Map(existingAsesmen.map((a) => [a.muridId, a]));
	const kelompok = kelompokTemplateKelas(
		tujuan.map((t) => ({ ...t, teknikSingkatan: t.teknikPenilaian?.singkatan })),
		[mapelId],
		kelas.fase,
		new Set(muridList.some((m) => asesmenByMurid.get(m.id)?.sts != null) ? [mapelId] : [])
	);
	const scores = new Map<number, Record<number, number | null>>();
	for (const row of existingTujuanNilai) {
		const entries = scores.get(row.muridId) ?? {};
		entries[row.tujuanPembelajaranId] = row.nilai;
		scores.set(row.muridId, entries);
	}
	const Workbook = await muatWorkbook();
	const wb = fillTemplate(new Workbook(), {
		modeNa: url.searchParams.get('mode_na') === 'akhir' ? 'akhir' : 'langsung',
		mapelName: mapel.namaLokal?.trim() || mapel.nama,
		kelasName: kelas.nama,
		kelompok,
		bobot: bobotMapelEfektif(mapel, konfigurasiNilaiDariSekolah(locals.sekolah ?? null)).bobotAkhir,
		daftarMurid: urutkanPeserta(muridList).map((m) => ({
			nama: m.nama,
			mapelId,
			...asesmenByMurid.get(m.id),
			tpScores: scores.get(m.id)
		}))
	});
	return excelResponse(wb, `Template Nilai ${mapel.nama} - ${kelas.nama}.xlsx`);
};
