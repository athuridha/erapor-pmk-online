import { and, asc, eq, exists, inArray, isNotNull, isNull, notInArray, or } from 'drizzle-orm';
import db from '$lib/server/db';
import {
	tableKelas,
	tableMurid,
	tableMataPelajaran as mp,
	tableAsesmenSumatif,
	tableAsesmenSumatifTujuan,
	tableKunciNilai,
	tableAppMeta
} from '$lib/server/db/schema';
import {
	BOBOT_MAPEL_AWAL,
	bobotRaporValid,
	kolomBobotMapel,
	type BobotRapor
} from '$lib/penilaian-merdeka';
import { validStsPlan, type StsPlan } from '$lib/penilaian-sts';
import { resolveSekolahAcademicContext } from '$lib/server/db/academic';
import { filterMapelDiampu } from '$lib/server/kelas-akses';
import { muridAktifDiKelas } from '$lib/server/route-utils';
import { bobotMapelEfektif, konfigurasiNilaiDariSekolah } from '$lib/server/nilai-sumatif';
import { catatAudit } from '$lib/admin/audit.server';

// Login review is read-only. Only return subject labels and weights, never student records.
export async function mapelUntukDitinjau(
	user: NonNullable<App.Locals['user']>,
	sekolah: NonNullable<App.Locals['sekolah']>,
	semesterId: number
) {
	const assignment = filterMapelDiampu(user);
	if (!assignment) return [];
	const grades = tableAsesmenSumatif;
	const details = tableAsesmenSumatifTujuan;
	const roster = and(
		eq(tableMurid.kelasId, mp.kelasId),
		eq(tableMurid.sekolahId, sekolah.id),
		eq(tableMurid.semesterId, semesterId),
		muridAktifDiKelas()
	);
	const hasGrades = exists(
		db
			.select({ id: grades.id })
			.from(grades)
			.innerJoin(tableMurid, eq(tableMurid.id, grades.muridId))
			.where(
				and(
					eq(grades.mataPelajaranId, mp.id),
					roster,
					or(isNotNull(grades.naLingkup), isNotNull(grades.sts), isNotNull(grades.sas))
				)
			)
	);
	const hasDetails = exists(
		db
			.select({ id: details.id })
			.from(details)
			.innerJoin(tableMurid, eq(tableMurid.id, details.muridId))
			.where(and(eq(details.mataPelajaranId, mp.id), roster, isNotNull(details.nilai)))
	);
	const rows = await db
		.select({
			id: mp.id,
			nama: mp.nama,
			kelasId: mp.kelasId,
			kelas: tableKelas.nama,
			bobotFormatif: mp.bobotFormatif,
			bobotSumatif: mp.bobotSumatif,
			bobotAs: mp.bobotAs
		})
		.from(mp)
		.innerJoin(tableKelas, eq(tableKelas.id, mp.kelasId))
		.where(
			and(
				eq(tableKelas.sekolahId, sekolah.id),
				eq(tableKelas.semesterId, semesterId),
				assignment,
				eq(mp.kategori, 'intrakurikuler'),
				isNull(mp.bobotSumatifMerdeka),
				isNull(mp.pengaturanSts),
				notInArray(mp.id, db.select({ id: tableKunciNilai.mataPelajaranId }).from(tableKunciNilai)),
				or(hasGrades, hasDetails)
			)
		)
		.orderBy(asc(tableKelas.nama), asc(mp.nama));
	const defaults = konfigurasiNilaiDariSekolah(sekolah);
	return rows.map((row) => ({
		id: row.id,
		nama: row.nama,
		kelasId: row.kelasId,
		kelas: row.kelas,
		bobot: bobotMapelEfektif(row, defaults).bobotAkhir
	}));
}

function scope(sekolahId: number, semesterId: number) {
	const kelas = db
		.select({ id: tableKelas.id })
		.from(tableKelas)
		.where(and(eq(tableKelas.sekolahId, sekolahId), eq(tableKelas.semesterId, semesterId)));
	return and(inArray(mp.kelasId, kelas), eq(mp.kategori, 'intrakurikuler'));
}

// Repeat all exclusions in the UPDATE itself. Teachers may save grades after the admin opened the form.
function eligible(sekolahId: number, semesterId: number) {
	return and(
		scope(sekolahId, semesterId),
		isNull(mp.pengaturanSts),
		notInArray(mp.id, db.select({ id: tableKunciNilai.mataPelajaranId }).from(tableKunciNilai)),
		notInArray(
			mp.id,
			db.select({ id: tableAsesmenSumatif.mataPelajaranId }).from(tableAsesmenSumatif)
		),
		notInArray(
			mp.id,
			db.select({ id: tableAsesmenSumatifTujuan.mataPelajaranId }).from(tableAsesmenSumatifTujuan)
		)
	);
}
const keyFor = (school: number) => 'penilaian.bobotRapor.' + school;
export async function pengaturanMerdeka(sekolahId: number) {
	const { activeSemesterId } = await resolveSekolahAcademicContext(sekolahId);
	const [setting, empty] = await Promise.all([
		db.query.tableAppMeta.findFirst({
			where: eq(tableAppMeta.key, keyFor(sekolahId)),
			columns: { value: true }
		}),
		activeSemesterId
			? db.select({ id: mp.id }).from(mp).where(eligible(sekolahId, activeSemesterId))
			: []
	]);
	let stored: unknown;
	try {
		stored = JSON.parse(setting?.value ?? 'null');
	} catch {
		/* Ignore malformed settings. */
	}
	return {
		semesterId: activeSemesterId,
		bobot: bobotRaporValid(stored) ? stored : BOBOT_MAPEL_AWAL,
		kosong: empty.length
	};
}

export async function aturMapelKosong(
	locals: App.Locals,
	semesterId: number,
	bobot: BobotRapor | null,
	plan: StsPlan | null = null
) {
	const sekolahId = locals.sekolah?.id;
	if (!sekolahId || !semesterId) return null;
	// A bulk plan must never copy TP ids from one subject into another.
	if (plan !== null && (!validStsPlan(plan) || plan.tpIds !== null)) return null;
	const fields = plan
		? { pengaturanSts: plan }
		: bobotRaporValid(bobot)
			? kolomBobotMapel(bobot)
			: null;
	if (!fields) return null;
	const { activeSemesterId } = await resolveSekolahAcademicContext(sekolahId);
	if (activeSemesterId !== semesterId) return null;
	const updatedAt = new Date().toISOString();
	const changed = await db.transaction(async (tx) => {
		const result = await tx
			.update(mp)
			.set({ ...fields, updatedAt })
			.where(eligible(sekolahId, semesterId))
			.returning({ id: mp.id });
		// The ordinary school preset remains available when STS is disabled.
		if (!plan) {
			const value = JSON.stringify(bobot);
			await tx
				.insert(tableAppMeta)
				.values({ key: keyFor(sekolahId), value, updatedAt })
				.onConflictDoUpdate({ target: tableAppMeta.key, set: { value, updatedAt } });
		}
		return result.length;
	});
	await catatAudit({
		sekolahId,
		userId: locals.user?.id,
		aktor: locals.user?.username,
		aksi: 'update_nilai',
		entitas: 'asesmen_sumatif',
		ringkasan: plan ? 'Aktifkan STS / UTS untuk mapel tanpa nilai' : 'Atur bobot mapel tanpa nilai',
		detail: { semesterId, bobot, pengaturanSts: plan, jumlah: changed }
	});
	return {
		message: `${plan ? 'STS / UTS diaktifkan untuk' : 'Bobot diterapkan ke'} ${changed} mapel kosong.`
	};
}
