import db from '$lib/server/db';
import { and, eq } from 'drizzle-orm';
import {
	tableKehadiranMurid,
	tableKetidakhadiranRapor,
	tableMurid,
	tablePresensiSettings
} from '$lib/server/db/schema';
import { calculateDailyRaporTotals } from '$lib/server/absen/rapor-ketidakhadiran';
import { isValidDate } from '$lib/server/absen/utils';

export type AttendanceCounts = {
	sakit: number;
	izin: number;
	alfa: number;
};

export async function computeRaporAttendance(
	sekolahId: number,
	tahunAjaranId: number,
	muridId: number,
	semester: {
		id: number;
		tanggalMasuk: string | null;
		tanggalBagiRaport: string | null;
		tanggalMulai?: string | null;
		tanggalSelesai?: string | null;
	}
): Promise<AttendanceCounts> {
	const semesterId = semester.id;
	if (!semesterId) {
		return { sakit: 0, izin: 0, alfa: 0 };
	}

	const override = await db.query.tableKetidakhadiranRapor.findFirst({
		columns: { sakit: true, izin: true, alfa: true },
		where: and(
			eq(tableKetidakhadiranRapor.muridId, muridId),
			eq(tableKetidakhadiranRapor.semesterId, semesterId)
		)
	});

	if (override && override.sakit !== null && override.izin !== null && override.alfa !== null) {
		return {
			sakit: override.sakit,
			izin: override.izin,
			alfa: override.alfa
		};
	}

	const tanggalMulaiRapor = semester.tanggalMasuk ?? semester.tanggalMulai ?? null;
	const tanggalAkhirRapor = semester.tanggalBagiRaport ?? semester.tanggalSelesai ?? null;

	let daily: { hadir: number; sakit: number; izin: number; alfa: number } | undefined;
	if (
		tanggalMulaiRapor &&
		tanggalAkhirRapor &&
		isValidDate(tanggalMulaiRapor) &&
		isValidDate(tanggalAkhirRapor)
	) {
		const [muridRow, presensiSettings] = await Promise.all([
			db.query.tableMurid.findFirst({
				columns: { kelasId: true },
				where: eq(tableMurid.id, muridId)
			}),
			db.query.tablePresensiSettings.findFirst({
				where: and(
					eq(tablePresensiSettings.sekolahId, sekolahId),
					eq(tablePresensiSettings.tahunAjaranId, tahunAjaranId)
				)
			})
		]);

		if (muridRow?.kelasId) {
			const res = await calculateDailyRaporTotals({
				sekolahId,
				kelasId: muridRow.kelasId,
				muridIds: [muridId],
				presensiSettings: presensiSettings ?? null,
				tanggalMulaiRapor,
				tanggalAkhirRapor
			});
			daily = res.totalsByMurid.get(muridId);
		}
	}

	const hasDaily =
		daily != null && (daily.hadir > 0 || daily.sakit > 0 || daily.izin > 0 || daily.alfa > 0);
	const legacy = !hasDaily
		? await db.query.tableKehadiranMurid.findFirst({
				columns: { sakit: true, izin: true, alfa: true },
				where: eq(tableKehadiranMurid.muridId, muridId)
			})
		: null;

	return {
		sakit: override?.sakit ?? (hasDaily ? daily!.sakit : (legacy?.sakit ?? 0)),
		izin: override?.izin ?? (hasDaily ? daily!.izin : (legacy?.izin ?? 0)),
		alfa: override?.alfa ?? (hasDaily ? daily!.alfa : (legacy?.alfa ?? 0))
	};
}
