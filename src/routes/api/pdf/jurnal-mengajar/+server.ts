import { error } from '@sveltejs/kit';
import { and, asc, eq, inArray, or, sql, type SQL } from 'drizzle-orm';
import db from '$lib/server/db';
import { resolveSekolahAcademicContext } from '$lib/server/db/academic';
import { chunk, queryInChunks } from '$lib/server/db/chunk';
import { getAksesMapelUser } from '$lib/server/mapel-access';
import { resolveFallbackTeachersByMapel } from '$lib/server/mapel-teacher';
import { canAccessKelas, kelasKontenSet } from '$lib/server/kelas-akses';
import { ensureJurnalMengajarSchema } from '$lib/server/db/ensure-jurnal-mengajar';
import {
	tableAuthUser,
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
import { isAdminUser, isAuthorizedUser } from '../../../pengguna/permissions';

function optionalPositiveInt(raw: string | null): number | null {
	if (!raw || !raw.trim()) return null;
	const n = Number(raw.trim());
	return Number.isInteger(n) && n > 0 ? n : null;
}

function norm(value: string | null | undefined): string {
	return (value ?? '').trim().toLowerCase();
}

function cleanText(value: string | null | undefined): string {
	return (value ?? '').trim();
}

type ResolvedPerson = {
	nama: string;
	nip: string | null;
	pegawaiId: number | null;
};

export const GET = (async ({ locals, url }) => {
	const sekolahId = locals.sekolah?.id;
	const user = locals.user as {
		id?: number;
		username?: string;
		namaLengkap?: string | null;
		type?: string;
		permissions?: string[];
		pegawaiId?: number | null;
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
	if (!tanggalMulai || !tanggalSelesai) {
		throw error(400, 'Parameter tanggal_mulai dan tanggal_selesai wajib diisi');
	}

	const kelasIdParam = optionalPositiveInt(url.searchParams.get('kelas_id'));
	const mapelIdParam = optionalPositiveInt(url.searchParams.get('mapel_id'));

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

	const isAdmin = isAdminUser(locals.user);
	const userType = user.type ?? '';
	const isWaliKelas = userType === 'wali_kelas';

	// Validate optional kelas_id belongs to sekolah + active semester + accessible by user.
	let selectedKelasNama: string | null = null;
	if (kelasIdParam) {
		const allowed = await canAccessKelas(locals.user, sekolahId, kelasIdParam, {
			semesterId: activeSemesterId
		});
		if (!allowed) {
			throw error(403, 'Anda tidak berwenang mengakses kelas ini.');
		}
		const kelasRow = await db.query.tableKelas.findFirst({
			columns: { nama: true, fase: true },
			where: and(
				eq(tableKelas.id, kelasIdParam),
				eq(tableKelas.sekolahId, sekolahId),
				activeSemesterId ? eq(tableKelas.semesterId, activeSemesterId) : undefined
			)
		});
		if (!kelasRow) {
			throw error(404, 'Kelas tidak ditemukan pada semester aktif.');
		}
		selectedKelasNama = kelasRow.fase ? `${kelasRow.nama} (${kelasRow.fase})` : kelasRow.nama;
	}

	// For guru mapel ('user' type), resolve assigned subjects.
	let aksesMapel: Awaited<ReturnType<typeof getAksesMapelUser>> | null = null;
	let mataPelajaranFilter: SQL | undefined;
	if (userType === 'user' && !isAdmin && typeof user.id === 'number') {
		aksesMapel = await getAksesMapelUser(
			{ id: user.id, pegawaiId: user.pegawaiId, mataPelajaranId: user.mataPelajaranId },
			kelasIdParam,
			{ sekolahId, semesterId: activeSemesterId }
		);
		const idList = Array.from(aksesMapel.ids);
		const rawNama = Array.from(aksesMapel.rawNames);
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

	// Validate optional mapel_id belongs to sekolah + active semester + matches kelas/access.
	let selectedMapel: {
		id: number;
		nama: string;
		namaLokal: string | null;
		kelasId: number;
		kelasNama: string;
		kelasFase: string | null;
		pengampuId: number | null;
	} | null = null;
	if (mapelIdParam) {
		const [mapelRow] = await db
			.select({
				id: tableMataPelajaran.id,
				nama: tableMataPelajaran.nama,
				namaLokal: tableMataPelajaran.namaLokal,
				kelasId: tableMataPelajaran.kelasId,
				kelasNama: tableKelas.nama,
				kelasFase: tableKelas.fase,
				pengampuId: tableMataPelajaran.pengampuId
			})
			.from(tableMataPelajaran)
			.innerJoin(tableKelas, eq(tableMataPelajaran.kelasId, tableKelas.id))
			.where(
				and(
					eq(tableMataPelajaran.id, mapelIdParam),
					eq(tableKelas.sekolahId, sekolahId),
					activeSemesterId ? eq(tableKelas.semesterId, activeSemesterId) : undefined
				)
			)
			.limit(1);

		if (!mapelRow) {
			throw error(404, 'Mata pelajaran tidak ditemukan pada semester aktif.');
		}
		if (kelasIdParam && mapelRow.kelasId !== kelasIdParam) {
			throw error(400, 'Mata pelajaran tidak sesuai dengan kelas yang dipilih.');
		}
		if (!isAdmin) {
			const canClass = await canAccessKelas(locals.user, sekolahId, mapelRow.kelasId, {
				semesterId: activeSemesterId
			});
			if (!canClass) {
				throw error(403, 'Anda tidak berwenang mengakses mata pelajaran di kelas ini.');
			}
			if (
				aksesMapel &&
				!aksesMapel.ids.has(mapelRow.id) &&
				!aksesMapel.names.has(norm(mapelRow.nama))
			) {
				throw error(403, 'Anda tidak berwenang mengakses mata pelajaran ini.');
			}
		}
		selectedMapel = mapelRow;
		if (!selectedKelasNama) {
			selectedKelasNama = mapelRow.kelasFase
				? `${mapelRow.kelasNama} (${mapelRow.kelasFase})`
				: mapelRow.kelasNama;
		}
	}

	// Scope journal entries by role:
	// - Admin / kepala sekolah: all journals in sekolah/semester matching filters.
	// - Wali kelas: all journals in accessible classes (or written by themselves).
	// - Guru mapel ('user'): own journals within assigned subjects.
	let roleFilter: SQL | undefined;
	if (isAdmin) {
		roleFilter = undefined;
	} else if (isWaliKelas) {
		if (!kelasIdParam && !mapelIdParam) {
			const accessible = Array.from(await kelasKontenSet(user, sekolahId, activeSemesterId));
			roleFilter = accessible.length
				? or(
						inArray(tableJurnalMengajar.kelasId, accessible),
						eq(tableJurnalMengajar.authUserId, user.id)
					)
				: eq(tableJurnalMengajar.authUserId, user.id);
		}
	} else {
		roleFilter = eq(tableJurnalMengajar.authUserId, user.id);
	}

	// Fetch journal entries within date range in active semester.
	const rows = activeSemesterId
		? await db
				.select({
					id: tableJurnalMengajar.id,
					authUserId: tableJurnalMengajar.authUserId,
					tanggal: tableJurnalMengajar.tanggal,
					jamPelajaran: tableJurnalMengajar.jamPelajaran,
					lingkupMateri: tableJurnalMengajar.lingkupMateri,
					catatan: tableJurnalMengajar.catatan,
					kelasId: tableJurnalMengajar.kelasId,
					mataPelajaranId: tableJurnalMengajar.mataPelajaranId,
					tujuanPembelajaranId: tableJurnalMengajar.tujuanPembelajaranId,
					kelasNama: tableKelas.nama,
					mapelNama: tableMataPelajaran.nama,
					mapelNamaLokal: tableMataPelajaran.namaLokal,
					mapelPengampuId: tableMataPelajaran.pengampuId,
					tpDeskripsi: tableTujuanPembelajaran.deskripsi,
					authorUsername: tableAuthUser.username,
					authorNamaLengkap: tableAuthUser.namaLengkap,
					authorPegawaiId: tableAuthUser.pegawaiId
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
				.leftJoin(tableAuthUser, eq(tableJurnalMengajar.authUserId, tableAuthUser.id))
				.where(
					and(
						eq(tableKelas.sekolahId, sekolahId),
						eq(tableKelas.semesterId, activeSemesterId),
						sql`${tableJurnalMengajar.tanggal} >= ${tanggalMulai}`,
						sql`${tableJurnalMengajar.tanggal} <= ${tanggalSelesai}`,
						...(kelasIdParam ? [eq(tableJurnalMengajar.kelasId, kelasIdParam)] : []),
						...(mapelIdParam ? [eq(tableJurnalMengajar.mataPelajaranId, mapelIdParam)] : []),
						...(roleFilter ? [roleFilter] : []),
						...(mataPelajaranFilter ? [mataPelajaranFilter] : [])
					)
				)
				.orderBy(asc(tableJurnalMengajar.tanggal), asc(tableJurnalMengajar.id))
		: [];

	// Resolve fallback assigned teachers via auth_user_mata_pelajaran (ID or same-school name).
	const mapelsNeedingTeacher = new Map<number, string>();
	if (selectedMapel && !selectedMapel.pengampuId) {
		mapelsNeedingTeacher.set(selectedMapel.id, selectedMapel.nama);
	}
	for (const row of rows) {
		if (row.mataPelajaranId && !row.mapelPengampuId && !row.authorPegawaiId && row.mapelNama) {
			mapelsNeedingTeacher.set(row.mataPelajaranId, row.mapelNama);
		}
	}

	const assignedTeacherByMapel = await resolveFallbackTeachersByMapel(
		sekolahId,
		Array.from(mapelsNeedingTeacher.entries()).map(([id, nama]) => ({ id, nama }))
	);

	// Get sekolah + logged-in user row (for namaLengkap/username fallback).
	const [sekolah, currentUserRow] = await Promise.all([
		db.query.tableSekolah.findFirst({
			columns: {
				nama: true,
				kepalaSekolahId: true,
				lokasiTandaTangan: true,
				statusKepalaSekolah: true
			},
			where: eq(tableSekolah.id, sekolahId)
		}),
		db.query.tableAuthUser.findFirst({
			columns: { username: true, namaLengkap: true, pegawaiId: true },
			where: eq(tableAuthUser.id, user.id)
		})
	]);

	// Batch-load all referenced pegawai rows once (zero N+1).
	const pegawaiIdSet = new Set<number>();
	if (currentUserRow?.pegawaiId) pegawaiIdSet.add(currentUserRow.pegawaiId);
	if (user.pegawaiId) pegawaiIdSet.add(user.pegawaiId);
	if (sekolah?.kepalaSekolahId) pegawaiIdSet.add(sekolah.kepalaSekolahId);
	if (selectedMapel?.pengampuId) pegawaiIdSet.add(selectedMapel.pengampuId);
	for (const row of rows) {
		if (row.authorPegawaiId) pegawaiIdSet.add(row.authorPegawaiId);
		if (row.mapelPengampuId) pegawaiIdSet.add(row.mapelPengampuId);
	}
	for (const assigned of assignedTeacherByMapel.values()) {
		if (assigned.pegawaiId) pegawaiIdSet.add(assigned.pegawaiId);
	}

	const pegawaiRows = pegawaiIdSet.size
		? await queryInChunks(Array.from(pegawaiIdSet), (ids) =>
				db
					.select({ id: tablePegawai.id, nama: tablePegawai.nama, nip: tablePegawai.nip })
					.from(tablePegawai)
					.where(inArray(tablePegawai.id, ids))
			)
		: [];
	const pegawaiById = new Map(pegawaiRows.map((p) => [p.id, p]));

	function resolvePersonFromAccount(acc: {
		pegawaiId?: number | null;
		namaLengkap?: string | null;
		username?: string | null;
	}): ResolvedPerson {
		if (acc.pegawaiId) {
			const peg = pegawaiById.get(acc.pegawaiId);
			if (peg && cleanText(peg.nama)) {
				return { nama: peg.nama.trim(), nip: peg.nip ?? null, pegawaiId: peg.id };
			}
		}
		const namaLengkap = cleanText(acc.namaLengkap);
		if (namaLengkap) {
			return { nama: namaLengkap, nip: null, pegawaiId: acc.pegawaiId ?? null };
		}
		return { nama: cleanText(acc.username), nip: null, pegawaiId: acc.pegawaiId ?? null };
	}

	function resolvePersonFromMapel(
		mapelId: number | null,
		pengampuId: number | null
	): ResolvedPerson | null {
		if (pengampuId) {
			const peg = pegawaiById.get(pengampuId);
			if (peg && cleanText(peg.nama)) {
				return { nama: peg.nama.trim(), nip: peg.nip ?? null, pegawaiId: peg.id };
			}
		}
		if (mapelId) {
			const assigned = assignedTeacherByMapel.get(mapelId);
			if (assigned && cleanText(assigned.nama)) {
				return {
					nama: assigned.nama,
					nip: assigned.nip,
					pegawaiId: assigned.pegawaiId
				};
			}
		}
		return null;
	}

	function resolveRowTeacher(row: (typeof rows)[number]): ResolvedPerson {
		if (row.authorPegawaiId) {
			const peg = pegawaiById.get(row.authorPegawaiId);
			if (peg && cleanText(peg.nama)) {
				return { nama: peg.nama.trim(), nip: peg.nip ?? null, pegawaiId: peg.id };
			}
		}
		if (cleanText(row.authorNamaLengkap)) {
			return { nama: cleanText(row.authorNamaLengkap), nip: null, pegawaiId: null };
		}
		const mapelTeacher = resolvePersonFromMapel(row.mataPelajaranId, row.mapelPengampuId);
		if (mapelTeacher) return mapelTeacher;
		return { nama: cleanText(row.authorUsername), nip: null, pegawaiId: null };
	}

	const currentUserPerson = resolvePersonFromAccount({
		pegawaiId: currentUserRow?.pegawaiId ?? user.pegawaiId ?? null,
		namaLengkap: currentUserRow?.namaLengkap ?? user.namaLengkap ?? null,
		username: currentUserRow?.username ?? user.username ?? ''
	});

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
				const absRows = await db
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
				for (const row of absRows) {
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

	const uniqueRowTeachers = new Map<string, ResolvedPerson>();
	const rowsWithAttendance = rows.map((row) => {
		const total = studentCountMap.get(row.kelasId) ?? 0;
		const absences = absenceMap.get(`${row.tanggal}|${row.kelasId}`) ?? {
			sakit: 0,
			izin: 0,
			alfa: 0
		};
		const hadir = Math.max(0, total - absences.sakit - absences.izin - absences.alfa);
		const teacher = resolveRowTeacher(row);
		if (teacher.nama) {
			const teacherKey = teacher.pegawaiId ? `p:${teacher.pegawaiId}` : `n:${norm(teacher.nama)}`;
			if (!uniqueRowTeachers.has(teacherKey)) {
				uniqueRowTeachers.set(teacherKey, teacher);
			}
		}

		return {
			tanggal: row.tanggal,
			kelas: row.kelasNama ?? '',
			mataPelajaran: cleanText(row.mapelNamaLokal) || row.mapelNama || '',
			guru: teacher.nama,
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

	// Resolve document-level Pendidik header + bottom-right signature identity.
	const uniqueTeacherList = Array.from(uniqueRowTeachers.values());
	let pendidikHeader: string;
	let signaturePerson: ResolvedPerson;
	let guruLabel = isWaliKelas ? 'Wali Kelas' : 'Guru Mata Pelajaran';

	if (selectedMapel) {
		const mapelTeacher = resolvePersonFromMapel(selectedMapel.id, selectedMapel.pengampuId);
		const resolved =
			mapelTeacher ?? (uniqueTeacherList.length === 1 ? uniqueTeacherList[0] : currentUserPerson);
		pendidikHeader = resolved.nama;
		signaturePerson = resolved;
		guruLabel = 'Guru Mata Pelajaran';
	} else if (uniqueTeacherList.length === 1) {
		pendidikHeader = uniqueTeacherList[0].nama;
		signaturePerson = uniqueTeacherList[0];
	} else if (uniqueTeacherList.length > 1) {
		pendidikHeader =
			uniqueTeacherList.length <= 3
				? uniqueTeacherList.map((t) => t.nama).join(', ')
				: `Semua Pendidik (${uniqueTeacherList.length} guru)`;
		signaturePerson = currentUserPerson;
		if (isAdmin && !isWaliKelas) {
			guruLabel = 'Operator / Administrator';
		}
	} else {
		pendidikHeader = currentUserPerson.nama;
		signaturePerson = currentUserPerson;
		if (isAdmin && !isWaliKelas) {
			guruLabel = 'Operator / Administrator';
		}
	}

	const kepalaPegawai = sekolah?.kepalaSekolahId ? pegawaiById.get(sekolah.kepalaSekolahId) : null;
	const kepalaSekolahNama = kepalaPegawai?.nama ?? '';
	const kepalaSekolahNip = kepalaPegawai?.nip ?? null;
	const kepalaSekolahStatus = sekolah?.statusKepalaSekolah;

	const tempatTtd = sekolah?.lokasiTandaTangan ?? '';
	const tanggalTtd = new Date().toLocaleDateString('id-ID', {
		day: 'numeric',
		month: 'long',
		year: 'numeric'
	});

	const [tandaTanganKepala, tandaTanganGuru] = await Promise.all([
		personSignatureDataUrl(sekolah?.kepalaSekolahId ?? null),
		personSignatureDataUrl(signaturePerson.pegawaiId ?? null)
	]);

	const printData = {
		sekolah: {
			nama: sekolah?.nama ?? ''
		},
		murid: {
			nama: pendidikHeader,
			nis: ''
		},
		kelasNama: selectedKelasNama,
		mataPelajaranNama: selectedMapel
			? cleanText(selectedMapel.namaLokal) || selectedMapel.nama
			: null,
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
			nama: signaturePerson.nama,
			nip: signaturePerson.nip,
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

	const mapelSlug = selectedMapel
		? `-${(cleanText(selectedMapel.namaLokal) || selectedMapel.nama)
				.toLowerCase()
				.replace(/[^a-z0-9]+/g, '-')
				.replace(/^-|-$/g, '')}`
		: '';

	return new Response(new Blob([pdfBuffer], { type: 'application/pdf' }), {
		headers: {
			'Content-Disposition': `inline; filename="jurnal-mengajar${mapelSlug}.pdf"`,
			'Cache-Control': 'no-store, no-cache, must-revalidate'
		}
	});
}) satisfies RequestHandler;
