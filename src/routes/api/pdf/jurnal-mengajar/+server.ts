import { error } from '@sveltejs/kit';
import { and, asc, eq, inArray, or, sql, type SQL } from 'drizzle-orm';
import db from '$lib/server/db';
import { resolveSekolahAcademicContext } from '$lib/server/db/academic';
import { chunk, queryInChunks } from '$lib/server/db/chunk';
import { getAksesMapelUser } from '$lib/server/mapel-access';
import { ensureJurnalMengajarSchema } from '$lib/server/db/ensure-jurnal-mengajar';
import {
	tableJurnalMengajar,
	tableKelas,
	tableMataPelajaran,
	tableTujuanPembelajaran,
	tableMurid,
	tableKetidakhadiranHarian,
	tableSekolah,
	tablePegawai
} from '$lib/server/db/schema';
import { renderPDF } from '$lib/server/pdf/pagedpdf';
import { renderJurnalMengajarHTML } from '$lib/server/pdf/templates/jurnal-mengajar';
import { formatTanggal } from '$lib/server/pdf/preview-utils';
import { personSignatureDataUrl } from '$lib/server/ttd';
import type { RequestHandler } from './$types';
import { isAuthorizedUser } from '../../../pengguna/permissions';

export const GET = (async ({ locals, url }) => {
	const sekolahId = locals.sekolah?.id;
	const user = locals.user as {
		id?: number;
		type?: string;
		permissions?: string[];
		pegawaiId?: number;
		kelasId?: number | null;
		mataPelajaranId?: number | null;
	} | null;

	if (!sekolahId || !user?.id) {
		throw error(401, 'Unauthorized');
	}
	if (!isAuthorizedUser(['administrasi_jurnal_mengajar'], locals.user)) {
		throw error(403, 'Anda tidak memiliki izin mencetak jurnal mengajar.');
	}

	await ensureJurnalMengajarSchema();

	const tanggalMulai = url.searchParams.get('tanggal_mulai');
	const tanggalSelesai = url.searchParams.get('tanggal_selesai');

	// For guru mapel ('user' type), scope to their assigned subjects only
	// (ID assign, nama lintas kelas, keluarga agama/PKS, dan sub pembelajarannya).
	let mataPelajaranFilter: SQL | undefined;
	if (user?.type === 'user' && typeof user.id === 'number') {
		// ponytail: targetKelasId tidak di-pass karena endpoint ini tidak punya
		// konteks kelas aktif. rawNames bisa bocor lintas kelas untuk akun guru
		// mapel yang di-assign di beberapa kelas — add when caller mulai pass kelas_id.
		const akses = await getAksesMapelUser({ id: user.id, mataPelajaranId: user.mataPelajaranId });
		const idList = Array.from(akses.ids);
		const rawNama = Array.from(akses.rawNames);
		mataPelajaranFilter =
			idList.length || rawNama.length
				? or(
						idList.length ? inArray(tableJurnalMengajar.mataPelajaranId, idList) : undefined,
						rawNama.length ? inArray(tableMataPelajaran.nama, rawNama) : undefined
					)
				: undefined;
		if (!mataPelajaranFilter) {
			throw error(403, 'Tidak ada mata pelajaran yang diizinkan');
		}
	}

	if (!tanggalMulai || !tanggalSelesai) {
		throw error(400, 'Parameter tanggal_mulai dan tanggal_selesai wajib diisi');
	}

	// Get active semester info from request academic context
	const academicContext = await resolveSekolahAcademicContext(sekolahId);
	const activeSemesterId = academicContext.activeSemesterId;
	const activeTa = academicContext.tahunAjaranList.find(
		(ta) => ta.id === academicContext.activeTahunAjaranId
	);
	const activeSem = activeTa?.semester.find((s) => s.id === activeSemesterId);
	const semester = activeTa
		? {
				tahunAjaranNama: activeTa.nama,
				semesterNama: activeSem?.nama ?? '',
				tipe: activeSem?.tipe ?? ''
			}
		: undefined;

	// Get user pegawai data
	let userName = '';
	let guruNip: string | null = null;
	if (user.pegawaiId) {
		const peg = await db.query.tablePegawai.findFirst({
			columns: { nama: true, nip: true },
			where: eq(tablePegawai.id, user.pegawaiId)
		});
		userName = peg?.nama ?? '';
		guruNip = peg?.nip ?? null;
	}

	// Fetch journal entries within date range for the current user in active semester
	const rows = activeSemesterId
		? await db
				.select({
					id: tableJurnalMengajar.id,
					tanggal: tableJurnalMengajar.tanggal,
					jamPelajaran: tableJurnalMengajar.jamPelajaran,
					lingkupMateri: tableJurnalMengajar.lingkupMateri,
					catatan: tableJurnalMengajar.catatan,
					kelasId: tableJurnalMengajar.kelasId,
					mataPelajaranId: tableJurnalMengajar.mataPelajaranId,
					tujuanPembelajaranId: tableJurnalMengajar.tujuanPembelajaranId,
					kelasNama: tableKelas.nama,
					mapelNama: tableMataPelajaran.nama,
					tpDeskripsi: tableTujuanPembelajaran.deskripsi
				})
				.from(tableJurnalMengajar)
				.innerJoin(tableKelas, eq(tableJurnalMengajar.kelasId, tableKelas.id))
				.leftJoin(
					tableMataPelajaran,
					eq(tableJurnalMengajar.mataPelajaranId, tableMataPelajaran.id)
				)
				.leftJoin(
					tableTujuanPembelajaran,
					eq(tableJurnalMengajar.tujuanPembelajaranId, tableTujuanPembelajaran.id)
				)
				.where(
					and(
						eq(tableJurnalMengajar.authUserId, user.id),
						eq(tableKelas.sekolahId, sekolahId),
						eq(tableKelas.semesterId, activeSemesterId),
						sql`${tableJurnalMengajar.tanggal} >= ${tanggalMulai}`,
						sql`${tableJurnalMengajar.tanggal} <= ${tanggalSelesai}`,
						...(mataPelajaranFilter ? [mataPelajaranFilter] : [])
					)
				)
				.orderBy(asc(tableJurnalMengajar.tanggal))
		: [];

	// Calculate attendance (H/S/I/A) for each journal entry — batched
	const uniqueKelasIds = [...new Set(rows.map((r) => r.kelasId))];
	const uniqueDates = [...new Set(rows.map((r) => r.tanggal))];

	const studentCounts =
		uniqueKelasIds.length > 0
			? await queryInChunks(uniqueKelasIds, (ids) =>
					db
						.select({
							kelasId: tableMurid.kelasId,
							total: sql<number>`count(*)`
						})
						.from(tableMurid)
						.where(and(inArray(tableMurid.kelasId, ids), eq(tableMurid.sekolahId, sekolahId)))
						.groupBy(tableMurid.kelasId)
				)
			: [];
	const studentCountMap = new Map(studentCounts.map((s) => [s.kelasId, s.total]));

	const allAbsences: Array<{
		tanggal: string;
		kelasId: number;
		sakit: number;
		izin: number;
		alfa: number;
	}> = [];
	if (uniqueKelasIds.length > 0 && uniqueDates.length > 0) {
		const dateSet = new Set(uniqueDates);
		for (const kChunk of chunk(uniqueKelasIds, 40)) {
			for (const dChunk of chunk(uniqueDates, 40)) {
				const rows = await db
					.select({
						tanggal: tableKetidakhadiranHarian.tanggal,
						kelasId: tableMurid.kelasId,
						sakit: sql<number>`COALESCE(SUM(CASE WHEN ${tableKetidakhadiranHarian.keterangan} = 'sakit' THEN 1 ELSE 0 END), 0)`,
						izin: sql<number>`COALESCE(SUM(CASE WHEN ${tableKetidakhadiranHarian.keterangan} = 'izin' THEN 1 ELSE 0 END), 0)`,
						alfa: sql<number>`COALESCE(SUM(CASE WHEN ${tableKetidakhadiranHarian.keterangan} = 'alfa' THEN 1 ELSE 0 END), 0)`
					})
					.from(tableKetidakhadiranHarian)
					.innerJoin(tableMurid, eq(tableKetidakhadiranHarian.muridId, tableMurid.id))
					.where(
						and(
							inArray(tableKetidakhadiranHarian.tanggal, dChunk),
							inArray(tableMurid.kelasId, kChunk),
							eq(tableMurid.sekolahId, sekolahId)
						)
					)
					.groupBy(tableKetidakhadiranHarian.tanggal, tableMurid.kelasId);
				for (const row of rows) {
					if (dateSet.has(row.tanggal)) allAbsences.push(row);
				}
			}
		}
	}

	const absenceMap = new Map<string, { sakit: number; izin: number; alfa: number }>();
	for (const a of allAbsences) {
		absenceMap.set(`${a.tanggal}|${a.kelasId}`, {
			sakit: Number(a.sakit),
			izin: Number(a.izin),
			alfa: Number(a.alfa)
		});
	}

	const rowsWithAttendance = rows.map((row) => {
		const total = studentCountMap.get(row.kelasId) ?? 0;
		const absences = absenceMap.get(`${row.tanggal}|${row.kelasId}`) ?? {
			sakit: 0,
			izin: 0,
			alfa: 0
		};
		const hadir = Math.max(0, total - absences.sakit - absences.izin - absences.alfa);

		return {
			tanggal: row.tanggal,
			kelas: row.kelasNama ?? '',
			mataPelajaran: row.mapelNama ?? '',
			jamPelajaran: row.jamPelajaran,
			lingkupMateri: row.lingkupMateri,
			tujuanPembelajaran: row.tpDeskripsi ?? '',
			hadir,
			sakit: absences.sakit,
			izin: absences.izin,
			alfa: absences.alfa,
			catatan: row.catatan ?? ''
		};
	});

	// Get sekolah name + kepala sekolah + tempat tanda tangan
	const sekolah = await db.query.tableSekolah.findFirst({
		columns: {
			nama: true,
			kepalaSekolahId: true,
			lokasiTandaTangan: true,
			statusKepalaSekolah: true
		},
		where: eq(tableSekolah.id, sekolahId)
	});

	// Get kepala sekolah info
	let kepalaSekolahNama = '';
	let kepalaSekolahNip: string | null = null;
	const kepalaSekolahStatus = sekolah?.statusKepalaSekolah;
	if (sekolah?.kepalaSekolahId) {
		const kepala = await db.query.tablePegawai.findFirst({
			columns: { nama: true, nip: true },
			where: eq(tablePegawai.id, sekolah.kepalaSekolahId)
		});
		kepalaSekolahNama = kepala?.nama ?? '';
		kepalaSekolahNip = kepala?.nip ?? null;
	}

	// Determine label
	const userType = user?.type ?? '';
	const isWaliKelas = userType === 'wali_kelas';
	const guruLabel = isWaliKelas ? 'Wali Kelas' : 'Guru Mata Pelajaran';

	const tempatTtd = sekolah?.lokasiTandaTangan ?? '';
	const tanggalTtd = new Date().toLocaleDateString('id-ID', {
		day: 'numeric',
		month: 'long',
		year: 'numeric'
	});

	// Tanda tangan yang diunggah di /tanda-tangan (kepala sekolah & guru).
	const tandaTanganKepala = await personSignatureDataUrl(sekolah?.kepalaSekolahId ?? null);
	const tandaTanganGuru = await personSignatureDataUrl(user.pegawaiId ?? null);

	const printData = {
		sekolah: {
			nama: sekolah?.nama ?? ''
		},
		murid: {
			nama: userName,
			nis: ''
		},
		periode: {
			tahunPelajaran: semester?.tahunAjaranNama ?? '',
			semester: semester?.tipe ?? '',
			tanggalMulai: formatTanggal(tanggalMulai),
			tanggalSelesai: formatTanggal(tanggalSelesai)
		},
		rows: rowsWithAttendance,
		kepalaSekolah: {
			nama: kepalaSekolahNama,
			nip: kepalaSekolahNip,
			statusKepalaSekolah: kepalaSekolahStatus,
			tandaTangan: tandaTanganKepala
		},
		guru: {
			nama: userName,
			nip: guruNip,
			tandaTangan: tandaTanganGuru
		},
		isWaliKelas,
		guruLabel,
		ttd: {
			tempat: tempatTtd,
			tanggal: tanggalTtd
		}
	};

	const html = renderJurnalMengajarHTML(printData);
	const pdf = await renderPDF(html);
	const pdfBuffer = Buffer.from(pdf);

	return new Response(new Blob([pdfBuffer], { type: 'application/pdf' }), {
		headers: {
			'Content-Disposition': `inline; filename="jurnal-mengajar.pdf"`
		}
	});
}) satisfies RequestHandler;
