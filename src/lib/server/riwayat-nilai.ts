import { midScores, weightedSts } from '$lib/penilaian-sts';
import { createHash, randomUUID } from 'node:crypto';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { error } from '@sveltejs/kit';
import {
	bandingkanNilai,
	komponenNilai,
	type Nilai,
	type Snapshot,
	type Angka
} from '$lib/riwayat-nilai';
import db from './db';
import { chunk } from './db/chunk';
import {
	tableRiwayatNilai as history,
	tableAsesmenSumatif as grades,
	tableAsesmenSumatifTujuan as scores,
	tableTujuanPembelajaran as goals,
	tableMataPelajaran as subjects,
	tableKelas as classes,
	tableMurid as students,
	tableAsesmenFormatif as mastery,
	tableKunciNilai as locks
} from './db/schema';

export type GradePatch = {
	muridId: number;
	mapelId: number;
	nilai: Partial<Nilai> | null;
	tp?: Record<number, Angka>;
	rekap?: boolean;
	tuntas?: Record<number, boolean>;
	restore?: { expected: string; target: Snapshot };
};
type Options = {
	sekolahId: number;
	semesterId: number | null | undefined;
	user: { id: number; username: string };
	sumber: typeof history.$inferSelect.sumber;
	patches: GradePatch[];
	preview?: boolean;
	token?: string;
	fileHash?: string;
};
const keys = Object.keys(komponenNilai) as (keyof Nilai)[];
const normalize = (row: Partial<Nilai>) =>
	Object.fromEntries(keys.map((k) => [k, row[k] ?? null])) as Nilai;
const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const pair = (student: number, subject: number) => student + '|' + subject;

async function plan(reader: Pick<typeof db, 'select'>, opts: Options) {
	const { patches, sekolahId, semesterId } = opts;
	if (!semesterId || !patches.length) error(400, 'Pilih semester dan data nilai terlebih dahulu.');
	const ids = [...new Set(patches.map((p) => p.mapelId))];
	const muridIds = [...new Set(patches.map((p) => p.muridId))];
	const includeMastery = patches.some((p) => p.tuntas || p.restore?.target.tuntas);
	const [mapels, roster, columns, values, points, masteryRows] = await Promise.all([
		reader
			.select({
				id: subjects.id,
				nama: subjects.nama,
				kelasId: subjects.kelasId,
				locked: locks.id,
				f: subjects.bobotFormatif,
				s: subjects.bobotSumatif,
				a: subjects.bobotAs,
				merdeka: subjects.bobotSumatifMerdeka,
				pengaturanSts: subjects.pengaturanSts
			})
			.from(subjects)
			.innerJoin(classes, eq(classes.id, subjects.kelasId))
			.leftJoin(locks, eq(locks.mataPelajaranId, subjects.id))
			.where(
				and(
					inArray(subjects.id, ids),
					eq(classes.sekolahId, sekolahId),
					eq(classes.semesterId, semesterId)
				)
			),
		reader
			.select({ id: students.id, nama: students.nama, kelasId: students.kelasId })
			.from(students)
			.where(
				and(
					eq(students.sekolahId, sekolahId),
					eq(students.semesterId, semesterId),
					inArray(students.id, muridIds)
				)
			),
		reader
			.select({
				id: goals.id,
				mapel: goals.mataPelajaranId,
				jenis: goals.jenisAsesmen,
				bobot: goals.bobot,
				tp: goals.bobotTp,
				lingkup: goals.lingkupMateri,
				deskripsi: goals.deskripsi
			})
			.from(goals)
			.where(inArray(goals.mataPelajaranId, ids))
			.orderBy(goals.id),
		reader
			.select()
			.from(grades)
			.where(and(inArray(grades.mataPelajaranId, ids), inArray(grades.muridId, muridIds))),
		reader
			.select()
			.from(scores)
			.where(and(inArray(scores.mataPelajaranId, ids), inArray(scores.muridId, muridIds))),
		includeMastery
			? reader
					.select()
					.from(mastery)
					.where(and(inArray(mastery.mataPelajaranId, ids), inArray(mastery.muridId, muridIds)))
			: []
	]);
	if (mapels.some((m) => m.locked != null))
		error(403, 'Nilai sudah dikunci. Tidak ada perubahan yang disimpan.');
	const studentsById = new Map(roster.map((r) => [r.id, r]));
	const subjectsById = new Map(
		mapels.map((m) => {
			const tp = columns.filter((t) => t.mapel === m.id);
			const labels: Record<number, string> = {};
			const count = { formatif: 0, sumatif: 0, as: 0 };
			for (const t of tp) {
				const jenis = t.jenis ?? 'formatif';
				const prefix = { formatif: 'F', sumatif: 'S', as: 'AS' }[jenis];
				labels[t.id] =
					prefix + ' ' + ++count[jenis] + ' · ' + (t.lingkup || t.deskripsi).slice(0, 60);
			}
			const { pengaturanSts, ...legacy } = m;
			const midColumns = {
				formatif: tp
					.filter((t) => (t.jenis ?? 'formatif') === 'formatif')
					.map((t) => ({ id: t.id, lingkupMateri: t.lingkup, bobot: t.bobot, bobotTp: t.tp })),
				sumatif: tp.filter((t) => t.jenis === 'sumatif')
			};
			return [
				m.id,
				{ ...m, midColumns, labels, struktur: digest([pengaturanSts ? m : legacy, tp]) }
			] as const;
		})
	);
	const byPair = new Map(values.map((g) => [pair(g.muridId, g.mataPelajaranId), g]));
	const details = new Map<string, Map<number, (typeof points)[number]>>();
	for (const p of points) {
		const key = pair(p.muridId, p.mataPelajaranId);
		const bucket = details.get(key) ?? new Map();
		bucket.set(p.tujuanPembelajaranId, p);
		details.set(key, bucket);
	}
	const statuses = new Map<string, Map<number, typeof mastery.$inferSelect>>();
	for (const row of masteryRows) {
		const key = pair(row.muridId, row.mataPelajaranId);
		const bucket = statuses.get(key) ?? new Map();
		bucket.set(row.tujuanPembelajaranId, row);
		statuses.set(key, bucket);
	}
	const seen = new Set<string>();
	const changes = [];
	for (const patch of patches) {
		const { muridId, mapelId, restore } = patch;
		const key = pair(muridId, mapelId);
		const subject = subjectsById.get(mapelId),
			student = studentsById.get(muridId);
		if (!subject || !student || subject.kelasId !== student.kelasId)
			error(409, 'Kelas atau data murid berubah. Muat ulang halaman.');
		if (seen.has(key)) error(400, 'Ada baris nilai ganda.');
		seen.add(key);
		const old = byPair.get(key),
			tpRows = details.get(key);
		const before: Snapshot = {
			nilai: old ? normalize(old) : null,
			tp: {},
			struktur: subject.struktur
		};
		for (const p of tpRows?.values() ?? [])
			if (p.nilai != null) before.tp[p.tujuanPembelajaranId] = p.nilai;
		const statusRows = statuses.get(key);
		if (patch.tuntas || restore?.target.tuntas) {
			before.tuntas = {};
			for (const [id, row] of statusRows ?? []) before.tuntas[id] = row.tuntas;
		}
		const previousShape =
			before.nilai?.nilaiUts == null && before.nilai
				? { ...before, nilai: { ...before.nilai, nilaiUts: undefined } }
				: before;
		if (
			restore &&
			JSON.stringify(before) !== restore.expected &&
			JSON.stringify(previousShape) !== restore.expected
		)
			error(
				409,
				'Nilai atau susunan asesmen sudah berubah untuk ' +
					student.nama +
					'. Periksa riwayat terbaru. Tidak ada nilai yang dipulihkan.'
			);
		const after: Snapshot = restore?.target ?? {
			nilai: patch.nilai === null ? null : normalize({ ...before.nilai, ...patch.nilai }),
			tp: { ...before.tp },
			struktur: before.struktur
		};
		for (const [key, point] of Object.entries(patch.tp ?? {})) {
			const id = Number(key);
			if (!subject.labels[id]) error(409, 'Kolom penilaian berubah. Muat ulang halaman.');
			if (point === null) delete after.tp[id];
			else after.tp[id] = point;
		}
		const config = subject.pengaturanSts;
		if (config && after.nilai && !restore && !patch.rekap) {
			const grade = after.nilai;
			const mid = midScores(config, grade, subject.midColumns, (id) => after.tp[id]);
			grade.nilaiAkhirRts = weightedSts(mid, config.tengah);
			grade.nilaiAkhirAsli = weightedSts(grade, config.akhir);
			grade.nilaiAkhir = grade.nilaiRevisi ?? grade.nilaiAkhirAsli;
		}
		// A class recap supplies only the final score. Keep existing assessment components intact.
		if (patch.rekap && after.nilai && after.nilai.nilaiAkhir != null) {
			const value = after.nilai.nilaiAkhir;
			if (value === before.nilai?.nilaiAkhir) continue;
			if (
				old?.nilaiUts != null ||
				old?.naLingkup != null ||
				old?.sts != null ||
				old?.sas != null ||
				old?.nilaiRevisi != null ||
				Object.keys(before.tp).length
			) {
				after.nilai.nilaiRevisi = value;
			} else after.nilai.nilaiAkhirAsli = value;
		}
		if (patch.tuntas) {
			if (Object.keys(patch.tuntas).some((id) => !subject.labels[Number(id)]))
				error(409, 'Tujuan pembelajaran berubah. Buka pratinjau lagi.');
			after.tuntas = { ...before.tuntas, ...patch.tuntas };
			after.nilai = before.nilai;
		}
		const diff = bandingkanNilai(before, after, subject.labels);
		if (!diff.rincian.length && (!!before.nilai === !!after.nilai || !restore)) continue;
		changes.push({
			muridId,
			mapelId,
			kelasId: subject.kelasId,
			before,
			after,
			old,
			tpRows,
			statusRows,
			preview: { nama: student.nama, mapel: subject.nama, ...diff }
		});
	}
	const token = digest([
		opts.fileHash,
		opts.user.id,
		sekolahId,
		semesterId,
		changes.map((c) => [c.muridId, c.mapelId, c.before, c.after, c.preview.nama])
	]);
	return { changes, token, rows: changes.map((c) => c.preview) };
}

export async function saveGradeChanges(opts: Options) {
	if (opts.preview) {
		const { token, rows } = await plan(db, opts);
		return { token, rows };
	}
	return db.transaction(async (tx) => {
		const { changes, token, rows } = await plan(tx, opts);
		if (opts.sumber === 'excel' && token !== opts.token)
			error(409, 'Berkas atau nilai telah berubah. Buka pratinjau lagi sebelum menyimpan.');
		const now = new Date().toISOString(),
			kelompok = randomUUID();
		const newScores: (typeof scores.$inferInsert)[] = [];
		const newGrades: (typeof grades.$inferInsert)[] = [];
		const removedScores: number[] = [],
			removedGrades: number[] = [];
		const newMastery: (typeof mastery.$inferInsert)[] = [];
		const removedMastery: number[] = [];
		const entries: (typeof history.$inferInsert)[] = [];
		for (const c of changes) {
			const { before, after, mapelId, muridId } = c;
			const common = { muridId, mataPelajaranId: mapelId, updatedAt: now };
			if (after.tuntas) {
				for (const [id, row] of c.statusRows ?? [])
					if (!(id in after.tuntas)) {
						if (row.catatan || row.dinilaiPada)
							error(409, 'Ada catatan formatif baru. Pemulihan dibatalkan.');
						removedMastery.push(row.id);
					}
				for (const [id, tuntas] of Object.entries(after.tuntas))
					if (before.tuntas?.[Number(id)] !== tuntas)
						newMastery.push({ ...common, tujuanPembelajaranId: Number(id), tuntas });
			} else if (after.nilai) newGrades.push({ ...common, ...after.nilai });
			else if (c.old) removedGrades.push(c.old.id);
			for (const [key, p] of c.tpRows ?? [])
				if (p.nilai != null && !(key in after.tp)) removedScores.push(p.id);
			for (const [key, nilai] of Object.entries(after.tp)) {
				if (before.tp[Number(key)] !== nilai)
					newScores.push({ ...common, tujuanPembelajaranId: Number(key), nilai });
			}
			entries.push({
				sekolahId: opts.sekolahId,
				kelasId: c.kelasId,
				semesterId: opts.semesterId!,
				mapelId,
				muridId,
				userId: opts.user.id,
				aktor: opts.user.username,
				kelompok,
				sumber: opts.sumber,
				sebelum: JSON.stringify(before),
				sesudah: JSON.stringify(after),
				rincian: JSON.stringify(c.preview.rincian),
				createdAt: now
			});
		}
		for (const ids of chunk(removedMastery, 500))
			await tx.delete(mastery).where(inArray(mastery.id, ids));
		for (const values of chunk(newMastery, 90))
			await tx
				.insert(mastery)
				.values(values)
				.onConflictDoUpdate({
					target: [mastery.muridId, mastery.tujuanPembelajaranId],
					set: { tuntas: sql`excluded.tuntas`, updatedAt: now }
				});
		for (const ids of chunk(removedScores, 500))
			await tx.delete(scores).where(inArray(scores.id, ids));
		for (const ids of chunk(removedGrades, 500))
			await tx.delete(grades).where(inArray(grades.id, ids));
		for (const values of chunk(newScores, 120))
			await tx
				.insert(scores)
				.values(values)
				.onConflictDoUpdate({
					target: [scores.muridId, scores.tujuanPembelajaranId],
					set: { nilai: sql`excluded.nilai`, updatedAt: now }
				});
		for (const values of chunk(newGrades, 50))
			await tx
				.insert(grades)
				.values(values)
				.onConflictDoUpdate({
					target: [grades.muridId, grades.mataPelajaranId],
					set: {
						nilaiUts: sql`excluded.nilai_uts`,
						naLingkup: sql`excluded.na_lingkup`,
						stsTes: sql`excluded.sts_tes`,
						stsNonTes: sql`excluded.sts_non_tes`,
						sts: sql`excluded.sts`,
						sasTes: sql`excluded.sas_tes`,
						sasNonTes: sql`excluded.sas_non_tes`,
						sas: sql`excluded.sas`,
						nilaiAkhirAsli: sql`excluded.nilai_akhir_asli`,
						nilaiRevisi: sql`excluded.nilai_revisi`,
						nilaiAkhir: sql`excluded.nilai_akhir`,
						nilaiAkhirRts: sql`excluded.nilai_akhir_rts`,
						updatedAt: now
					}
				});
		for (const values of chunk(entries, 60)) await tx.insert(history).values(values);
		return { token, rows };
	});
}
