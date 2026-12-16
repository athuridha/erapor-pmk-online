import { and, eq, inArray, isNotNull, sql } from 'drizzle-orm';
import { error, json } from '@sveltejs/kit';
import { isAdminUser, isAuthorizedUser } from '../../../pengguna/permissions';
import { cekIdentitas } from '$lib/validasi-rapor';
import db from '$lib/server/db';
import {
	tableMurid as students,
	tableMataPelajaran as subjects,
	tableAsesmenSumatif as grades,
	tableAsesmenSumatifTujuan as scores,
	tableTujuanPembelajaran as goals,
	tableMuridEkstrakurikuler as members,
	tableNilaiEkstrakurikuler as extra,
	tableAbsensi
} from '$lib/server/db/schema';
import { muridAktifDiKelas } from '$lib/server/route-utils';
import { canAccessKelas } from '$lib/server/kelas-akses';
import { relevanMapelUntukMurid } from '$lib/server/mapel-picker';
import {
	bobotMapelEfektif,
	konfigurasiNilaiDariSekolah,
	nilaiSumatifEfektif
} from '$lib/server/nilai-sumatif';
import { loadKetidakhadiranSummaryForMurids } from '$lib/server/absen/rapor-ketidakhadiran';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async ({ locals, request }) => {
	const { user, sekolah, activeSemesterId } = locals;
	if (!user || !sekolah || !isAuthorizedUser(['cetak_dokumen'], user))
		error(403, 'Akses cetak rapor diperlukan.');
	if (!activeSemesterId) error(400, 'Pilih semester aktif.');
	const body = await request.json().catch(() => null);
	const ids: number[] = body?.ids;
	if (
		!Array.isArray(ids) ||
		!ids.length ||
		ids.length > 150 ||
		ids.some((v) => !Number.isSafeInteger(v) || v < 1) ||
		!['ras', 'rts'].includes(body.periode)
	)
		error(400, 'Pilih murid dan periode rapor.');
	const rts = body.periode === 'rts';
	const studentsInScope = await db.query.tableMurid.findMany({
		columns: {
			id: true,
			kelasId: true,
			semesterId: true,
			nama: true,
			nis: true,
			nisn: true,
			jenisKelamin: true,
			agama: true,
			tempatLahir: true,
			tanggalLahir: true,
			tanggalMasuk: true,
			pendidikanSebelumnya: true
		},
		where: and(
			eq(students.sekolahId, sekolah.id),
			eq(students.semesterId, activeSemesterId),
			inArray(students.id, ids),
			muridAktifDiKelas()
		),
		with: {
			kelas: {
				columns: { nama: true, sekolahId: true, semesterId: true },
				with: { waliKelas: { columns: { nama: true } } }
			},
			catatanWali: { columns: { catatan: true } }
		}
	});
	if (
		studentsInScope.length !== ids.length ||
		studentsInScope.some(
			(m) =>
				m.kelas?.sekolahId !== sekolah.id ||
				m.kelas.semesterId !== activeSemesterId ||
				(body.kelasId && Number(body.kelasId) !== m.kelasId)
		)
	)
		error(409, 'Daftar kelas berubah. Muat ulang halaman cetak.');
	const kelasIds = [...new Set(studentsInScope.map((m) => m.kelasId))];
	if (!isAdminUser(user))
		for (const id of kelasIds)
			if (!(await canAccessKelas(user, sekolah.id, id, { semesterId: activeSemesterId })))
				error(403, 'Kelas tidak dapat diakses.');
	const [mapels, values, assessed, attendance, present, activities] = await Promise.all([
		db.query.tableMataPelajaran.findMany({
			columns: {
				id: true,
				nama: true,
				namaLokal: true,
				urutan: true,
				kelasId: true,
				bobotFormatif: true,
				bobotSumatif: true,
				bobotAs: true,
				pengaturanSts: true,
				bobotSumatifMerdeka: true
			},
			with: { tujuanPembelajaran: { columns: { id: true, jenisAsesmen: true } } },
			where: and(inArray(subjects.kelasId, kelasIds), eq(subjects.kategori, 'intrakurikuler'))
		}),
		db.select().from(grades).where(inArray(grades.muridId, ids)),
		db
			.select({
				id: scores.muridId,
				mapel: scores.mataPelajaranId,
				tp: rts ? goals.id : sql<number>`0`,
				jenis: goals.jenisAsesmen,
				jumlah: sql<number>`count(*)`,
				deskripsi: sql<number>`max(length(trim(${goals.deskripsi})))`,
				min: sql<number>`min(${scores.nilai})`,
				max: sql<number>`max(${scores.nilai})`
			})
			.from(scores)
			.innerJoin(
				goals,
				and(
					eq(goals.id, scores.tujuanPembelajaranId),
					eq(goals.mataPelajaranId, scores.mataPelajaranId)
				)
			)
			.where(and(inArray(scores.muridId, ids), isNotNull(scores.nilai)))
			.groupBy(
				scores.muridId,
				scores.mataPelajaranId,
				goals.jenisAsesmen,
				...(rts ? [goals.id] : [])
			),
		loadKetidakhadiranSummaryForMurids(studentsInScope),
		db
			.selectDistinct({ id: tableAbsensi.muridId })
			.from(tableAbsensi)
			.where(inArray(tableAbsensi.muridId, ids)),
		db
			.select({ id: members.muridId, nilai: extra.kategori })
			.from(members)
			.leftJoin(
				extra,
				and(
					eq(extra.muridId, members.muridId),
					eq(extra.ekstrakurikulerId, members.ekstrakurikulerId)
				)
			)
			.where(inArray(members.muridId, ids))
	]);
	const byId = new Map(mapels.map((m) => [m.id, m]));
	const byGrade = new Map(values.map((v) => [v.muridId + '|' + v.mataPelajaranId, v]));
	function selected(id: number, tp: number) {
		const ids = byId.get(id)?.pengaturanSts?.tpIds;
		return !rts || !ids || ids.includes(tp);
	}
	const relevant = assessed.filter((s) => selected(s.mapel, s.tp));
	const amounts = new Map<string, { jumlah: number; min: number; max: number }>();
	for (const row of relevant) {
		const key = row.id + '|' + row.mapel + '|' + row.jenis,
			old = amounts.get(key);
		amounts.set(
			key,
			old
				? {
						jumlah: old.jumlah + row.jumlah,
						min: Math.min(row.min, old.min),
						max: Math.max(row.max, old.max)
					}
				: row
		);
	}
	const tp = new Set(
		relevant
			.filter((s) => s.deskripsi > 0)
			.filter(
				(s) =>
					s.jenis !== 'as' ||
					(!rts &&
						(byId.get(s.mapel)?.pengaturanSts
							? byId.get(s.mapel)?.pengaturanSts?.akhir.sas !== 0
							: byId.get(s.mapel)?.bobotSumatifMerdeka !== 100))
			)
			.map((s) => s.id + '|' + s.mapel)
	);
	const hadAttendance = new Set(present.map((p) => p.id));
	const missingExtra = new Set(activities.filter((e) => !e.nilai).map((e) => e.id));
	const config = konfigurasiNilaiDariSekolah(sekolah);
	const rows = studentsInScope.map((m) => {
		const catatan = cekIdentitas(m);
		const missing: string[] = [],
			invalid: string[] = [],
			incomplete: string[] = [],
			noTp: string[] = [];
		const expected = relevanMapelUntukMurid(
			mapels.filter((s) => s.kelasId === m.kelasId),
			m.agama
		);
		if (!expected.length) catatan.push('Belum ada mata pelajaran.');
		for (const subject of expected) {
			const key = m.id + '|' + subject.id,
				grade = byGrade.get(key),
				mapel = byId.get(subject.id)!;
			const name = mapel.namaLokal || subject.nama;
			const result = grade ? nilaiSumatifEfektif(grade, mapel, config) : null;
			const value = rts ? result?.nilaiAkhirRts : result?.nilaiAkhir;
			if (
				grade &&
				[grade.naLingkup, grade.sts, grade.sas, mapel.pengaturanSts ? grade.nilaiUts : null].some(
					(v) => v != null
				)
			) {
				const { bobotAkhir, bobotRts } = bobotMapelEfektif(mapel, config);
				const weights = rts ? bobotRts : bobotAkhir;
				const empty: string[] = [];
				const check = (
					kind: 'formatif' | 'sumatif' | 'as',
					label: string,
					score: number | null
				) => {
					const total = mapel.tujuanPembelajaran.filter(
						(t) => t.jenisAsesmen === kind && selected(mapel.id, t.id)
					).length;
					const filled = amounts.get(key + '|' + kind);
					if (filled && (filled.min < 0 || filled.max > 100))
						invalid.push(name + ' (' + label + ')');
					if (score == null) empty.push(label);
					else if (total && (filled?.jumlah ?? 0) < total)
						empty.push(label + ' terisi ' + (filled?.jumlah ?? 0) + '/' + total);
				};
				if (weights.lingkup > 0) check('formatif', 'F', grade.naLingkup);
				if (weights.sts > 0) check('sumatif', 'S', grade.sts);
				if ((weights.uts ?? 0) > 0 && grade.nilaiUts == null) empty.push('STS');
				if (!rts && bobotAkhir.sas > 0) check('as', 'AS', grade.sas);
				if (empty.length) incomplete.push(name + ' (' + empty.join(', ') + ')');
			}
			const checked = [
				value,
				grade?.naLingkup,
				grade?.sts,
				mapel.pengaturanSts ? grade?.nilaiUts : null,
				rts ? null : grade?.sas
			];
			if (checked.some((v) => v != null && (!Number.isFinite(v) || v < 0 || v > 100)))
				invalid.push(name);
			if (value == null) missing.push(name);
			else if (!tp.has(key)) noTp.push(name);
		}
		if (missing.length) catatan.push('Nilai kosong · ' + missing.join(', '));
		if (incomplete.length)
			catatan.push('Komponen berbobot belum lengkap · ' + incomplete.join(', '));
		if (invalid.length) catatan.push('Nilai di luar 0–100 · ' + invalid.join(', '));
		if (noTp.length) catatan.push('Capaian tanpa nilai TP atau deskripsi · ' + noTp.join(', '));
		if (!m.kelas.waliKelas?.nama) catatan.push('Wali kelas belum diatur.');
		if (!sekolah.kepalaSekolah?.nama) catatan.push('Kepala sekolah belum diatur.');
		if (!m.catatanWali?.catatan?.trim()) catatan.push('Catatan wali kelas kosong.');
		if (!attendance.get(m.id)?.hasRecord && !hadAttendance.has(m.id))
			catatan.push('Belum ada catatan kehadiran.');
		if (missingExtra.has(m.id)) catatan.push('Ada ekstrakurikuler yang belum dinilai.');
		return { id: m.id, nama: m.nama, kelas: m.kelas.nama, catatan };
	});
	return json({ rows }, { headers: { 'cache-control': 'private, no-store' } });
};
