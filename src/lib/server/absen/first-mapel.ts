import db from '$lib/server/db';
import { resolveSekolahAcademicContext } from '$lib/server/db/academic';
import { tableJadwalPelajaran, tableKelas, tableMataPelajaran } from '$lib/server/db/schema';
import { agamaMapelNames } from '$lib/statics';
import { and, eq, asc, inArray } from 'drizzle-orm';

const skipKode = new Set(['IST', 'PLG']);

export async function getFirstMapelForDay(
	sekolahId: number,
	kelasId: number,
	tanggal: string,
	simHari: string | null
): Promise<{ mataPelajaranId: number; kodeKegiatan: string } | null> {
	const dayNames = ['minggu', 'senin', 'selasa', 'rabu', 'kamis', 'jumat', 'sabtu'];
	const hari = simHari ?? dayNames[new Date(tanggal + 'T00:00:00').getDay()];

	const jadwalHariIni = await db.query.tableJadwalPelajaran.findMany({
		columns: { kodeKegiatan: true, jamKe: true },
		where: and(
			eq(tableJadwalPelajaran.sekolahId, sekolahId),
			eq(tableJadwalPelajaran.kelasId, kelasId),
			eq(tableJadwalPelajaran.hari, hari)
		),
		orderBy: [asc(tableJadwalPelajaran.jamKe)]
	});

	const seen = new Set<string>();
	const uniqueKode: string[] = [];
	for (const j of jadwalHariIni) {
		const kode = j.kodeKegiatan.toUpperCase();
		if (!seen.has(kode) && !skipKode.has(kode)) {
			seen.add(kode);
			uniqueKode.push(j.kodeKegiatan);
		}
	}

	if (!uniqueKode.includes('UPB')) {
		const kelasRow = await db.query.tableKelas.findFirst({
			columns: { semesterId: true },
			where: and(eq(tableKelas.id, kelasId), eq(tableKelas.sekolahId, sekolahId))
		});
		const semesterId =
			kelasRow?.semesterId ?? (await resolveSekolahAcademicContext(sekolahId)).activeSemesterId;
		const upbAda = semesterId
			? (
					await db
						.select({ id: tableJadwalPelajaran.id })
						.from(tableJadwalPelajaran)
						.innerJoin(tableKelas, eq(tableJadwalPelajaran.kelasId, tableKelas.id))
						.where(
							and(
								eq(tableJadwalPelajaran.sekolahId, sekolahId),
								eq(tableKelas.semesterId, semesterId),
								eq(tableJadwalPelajaran.hari, hari),
								eq(tableJadwalPelajaran.kodeKegiatan, 'UPB')
							)
						)
						.limit(1)
				)[0]
			: await db.query.tableJadwalPelajaran.findFirst({
					columns: { id: true },
					where: and(
						eq(tableJadwalPelajaran.sekolahId, sekolahId),
						eq(tableJadwalPelajaran.kelasId, kelasId),
						eq(tableJadwalPelajaran.hari, hari),
						eq(tableJadwalPelajaran.kodeKegiatan, 'UPB')
					)
				});
		if (upbAda) {
			uniqueKode.unshift('UPB');
		}
	}

	if (uniqueKode.length === 0) return null;

	// Satu query untuk semua kode sekaligus, bukan satu query per kode.
	// Sebelumnya loop ini bisa menembak 5+ query berurutan untuk satu hari.
	const matchingRows = await db.query.tableMataPelajaran.findMany({
		columns: { id: true, kode: true },
		where: and(
			eq(tableMataPelajaran.kelasId, kelasId),
			inArray(tableMataPelajaran.kode, uniqueKode)
		)
	});
	const mpByKode = new Map(
		matchingRows.filter((row) => row.kode != null).map((row) => [row.kode as string, row.id])
	);

	for (const kode of uniqueKode) {
		const mpId = mpByKode.get(kode);
		if (mpId != null) {
			return { mataPelajaranId: mpId, kodeKegiatan: kode };
		}

		if (kode.toUpperCase() === 'PAPB') {
			const agamaMp = await db.query.tableMataPelajaran.findFirst({
				columns: { id: true },
				where: and(
					eq(tableMataPelajaran.kelasId, kelasId),
					inArray(tableMataPelajaran.nama, agamaMapelNames)
				)
			});
			if (agamaMp) {
				return { mataPelajaranId: agamaMp.id, kodeKegiatan: 'PAPB' };
			}
		}
	}

	return null;
}

export async function getJadwalForDay(
	sekolahId: number,
	kelasId: number,
	tanggal: string,
	simHari: string | null
): Promise<Array<{ kodeKegiatan: string; jamKe: number }>> {
	const dayNames = ['minggu', 'senin', 'selasa', 'rabu', 'kamis', 'jumat', 'sabtu'];
	const hari = simHari ?? dayNames[new Date(tanggal + 'T00:00:00').getDay()];

	return await db.query.tableJadwalPelajaran.findMany({
		columns: { kodeKegiatan: true, jamKe: true },
		where: and(
			eq(tableJadwalPelajaran.sekolahId, sekolahId),
			eq(tableJadwalPelajaran.kelasId, kelasId),
			eq(tableJadwalPelajaran.hari, hari)
		),
		orderBy: [asc(tableJadwalPelajaran.jamKe)]
	});
}

export function getUniqueSubjectKodes(jadwal: Array<{ kodeKegiatan: string }>): string[] {
	const seen = new Set<string>();
	const skip = new Set(['IST', 'PLG']);
	const result: string[] = [];
	for (const j of jadwal) {
		const kode = j.kodeKegiatan.toUpperCase();
		if (!seen.has(kode) && !skip.has(kode)) {
			seen.add(kode);
			result.push(j.kodeKegiatan);
		}
	}
	if (!result.includes('UPB')) {
		const hasUpb = jadwal.some((j) => j.kodeKegiatan.toUpperCase() === 'UPB');
		if (hasUpb) {
			result.unshift('UPB');
		}
	}
	return result;
}
