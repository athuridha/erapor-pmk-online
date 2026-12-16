import db from '$lib/server/db';
import { and, eq, inArray, isNotNull, or } from 'drizzle-orm';
import { insertInChunks } from '$lib/server/db/chunk';
import {
	tableMataPelajaran as mapel,
	tableKelas as kelas,
	tableKunciNilai as kunci,
	tableTujuanPembelajaran as tp,
	tableAsesmenSumatif as nilai,
	tableAsesmenSumatifTujuan as detail
} from '$lib/server/db/schema';
import { tpEntryKey } from '$lib/server/tp-sync-plan';

type Kolom = {
	lingkupMateri: string;
	deskripsi: string;
	deskripsiDiRapor?: boolean;
	jenisAsesmen: 'formatif' | 'sumatif';
	teknikPenilaianId: number | null;
};

export async function simpanAsesmenAi(
	sekolahId: number,
	semesterId: number,
	mapelIds: number[],
	kolom: Kolom[]
) {
	return db.transaction(async (tx) => {
		const targets = await tx
			.select({ id: mapel.id })
			.from(mapel)
			.innerJoin(kelas, eq(mapel.kelasId, kelas.id))
			.where(
				and(
					eq(kelas.sekolahId, sekolahId),
					eq(kelas.semesterId, semesterId),
					inArray(mapel.id, mapelIds)
				)
			);
		if (targets.length !== mapelIds.length)
			return { error: 'Pilih mata pelajaran pada semester aktif.' };
		const [locked] = await tx
			.select({ id: kunci.id })
			.from(kunci)
			.where(inArray(kunci.mataPelajaranId, mapelIds))
			.limit(1);
		if (locked)
			return {
				error:
					'Ada mapel yang sudah dikunci. Batalkan pilihan kelas tersebut atau hubungi operator.'
			};
		const existing = await tx
			.select({
				mapelId: tp.mataPelajaranId,
				jenis: tp.jenisAsesmen,
				lingkup: tp.lingkupMateri,
				deskripsi: tp.deskripsi
			})
			.from(tp)
			.where(inArray(tp.mataPelajaranId, mapelIds));
		const additions: (typeof tp.$inferInsert)[] = [];
		let f = 0,
			s = 0,
			skipped = 0;
		const preserved: { mataPelajaranId: number; jenisAsesmen: Kolom['jenisAsesmen'] }[] = [];
		for (const mataPelajaranId of mapelIds) {
			const present = existing.filter((e) => e.mapelId === mataPelajaranId);
			const keys = new Set(present.map((e) => e.jenis + ':' + tpEntryKey(e.lingkup, e.deskripsi)));
			for (const item of kolom) {
				const key = item.jenisAsesmen + ':' + tpEntryKey(item.lingkupMateri, item.deskripsi);
				if (keys.has(key)) {
					skipped++;
					continue;
				}
				keys.add(key);
				additions.push({
					...item,
					mataPelajaranId,
					bobot: item.jenisAsesmen === 'sumatif' ? 1 : 0
				});
				if (item.jenisAsesmen === 'sumatif') s++;
				else f++;
			}
			for (const jenisAsesmen of ['formatif', 'sumatif'] as const) {
				if (
					!present.some((e) => e.jenis === jenisAsesmen) &&
					additions.some(
						(e) => e.mataPelajaranId === mataPelajaranId && e.jenisAsesmen === jenisAsesmen
					)
				)
					preserved.push({ mataPelajaranId, jenisAsesmen });
			}
		}
		// When the first named column replaces an aggregate-only input, keep the original
		// scores in a separate column. Never assign an existing score to an AI-generated TP.
		if (preserved.length) {
			const rows = await tx
				.select({
					mid: nilai.mataPelajaranId,
					muridId: nilai.muridId,
					formatif: nilai.naLingkup,
					sumatif: nilai.sts
				})
				.from(nilai)
				.where(
					and(
						inArray(nilai.mataPelajaranId, [...new Set(preserved.map((p) => p.mataPelajaranId))]),
						or(isNotNull(nilai.sts), isNotNull(nilai.naLingkup))
					)
				);
			for (const { mataPelajaranId, jenisAsesmen } of preserved) {
				const scores = rows.filter((r) => r.mid === mataPelajaranId && r[jenisAsesmen] != null);
				if (!scores.length) continue;
				const isS = jenisAsesmen === 'sumatif';
				const [prior] = await tx
					.insert(tp)
					.values({
						mataPelajaranId,
						jenisAsesmen,
						lingkupMateri: isS ? 'Sumatif sebelumnya' : 'Formatif sebelumnya',
						deskripsi: '',
						bobot: isS ? 1 : 0
					})
					.returning({ id: tp.id });
				await insertInChunks(scores, 4, (part) =>
					tx.insert(detail).values(
						part.map((r) => ({
							mataPelajaranId,
							muridId: r.muridId,
							tujuanPembelajaranId: prior.id,
							nilai: r[jenisAsesmen]
						}))
					)
				);
			}
		}
		if (additions.length) await insertInChunks(additions, 7, (part) => tx.insert(tp).values(part));
		return { f, s, skipped };
	});
}
