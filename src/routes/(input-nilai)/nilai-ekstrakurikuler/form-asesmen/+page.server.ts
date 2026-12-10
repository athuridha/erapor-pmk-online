import db from '$lib/server/db';
import { resolveSekolahAcademicContext } from '$lib/server/db/academic';
import { ensureAsesmenEkstrakurikulerSchema } from '$lib/server/db/ensure-asesmen-ekstrakurikuler';
import {
	tableAsesmenEkstrakurikuler,
	tableEkstrakurikuler,
	tableEkstrakurikulerTujuan,
	tableKelas,
	tableMurid,
	tableMuridEkstrakurikuler
} from '$lib/server/db/schema';
import {
	ekstrakurikulerNilaiLabelByValue,
	ekstrakurikulerNilaiOptions,
	isEkstrakurikulerNilaiKategori,
	type EkstrakurikulerNilaiKategori
} from '$lib/ekstrakurikuler';
import { unflattenFormData } from '$lib/utils';
import { fail, redirect, error } from '@sveltejs/kit';
import { asc, and, eq } from 'drizzle-orm';
import { canAccessKelas } from '$lib/server/kelas-akses';
import { authority } from '../../../pengguna/utils.server';
import { isAdminUser } from '../../../pengguna/permissions';

type NilaiMap = Record<number, EkstrakurikulerNilaiKategori>;

function sanitizeRedirect(value: string | null | undefined) {
	if (!value) return '/nilai-ekstrakurikuler';
	let decoded: string;
	try {
		decoded = decodeURIComponent(value);
	} catch (err) {
		console.warn('Gagal mengurai redirect parameter', err);
		return '/nilai-ekstrakurikuler';
	}
	if (!decoded.startsWith('/') || decoded.startsWith('//') || decoded.includes('\\')) {
		return '/nilai-ekstrakurikuler';
	}
	return decoded || '/nilai-ekstrakurikuler';
}

export async function load({ parent, url, depends, locals }) {
	// Permission check: Allow admin, wali_kelas, pembina_eskul, and users with input_nilai_nilai_ekstrakurikuler
	const userType = (locals.user as { type?: string } | null)?.type;
	if (!isAdminUser(locals.user) && userType !== 'wali_kelas' && userType !== 'pembina_eskul') {
		authority('input_nilai_nilai_ekstrakurikuler');
	}
	const sekolahId = locals.sekolah?.id;
	if (!sekolahId) {
		throw error(401, 'Sekolah aktif tidak ditemukan');
	}

	depends('app:nilai-ekstrakurikuler:form');
	const { kelasAktif } = await parent();
	const meta: PageMeta = { title: 'Form Asesmen Ekstrakurikuler' };

	const muridIdParam = url.searchParams.get('murid_id');
	const ekstrakurikulerIdParam = url.searchParams.get('ekstrakurikuler_id');

	if (!muridIdParam || !ekstrakurikulerIdParam) {
		throw redirect(302, '/nilai-ekstrakurikuler');
	}

	const muridId = Number(muridIdParam);
	const ekstrakurikulerId = Number(ekstrakurikulerIdParam);
	if (!Number.isInteger(muridId) || muridId <= 0) {
		throw error(400, 'Parameter murid tidak valid');
	}
	if (!Number.isInteger(ekstrakurikulerId) || ekstrakurikulerId <= 0) {
		throw error(400, 'Parameter ekstrakurikuler tidak valid');
	}

	const activeSemesterId =
		locals.activeSemesterId ?? (await resolveSekolahAcademicContext(sekolahId)).activeSemesterId;

	const murid = await db.query.tableMurid.findFirst({
		columns: { id: true, nama: true, kelasId: true },
		where: and(
			eq(tableMurid.id, muridId),
			eq(tableMurid.sekolahId, sekolahId),
			activeSemesterId ? eq(tableMurid.semesterId, activeSemesterId) : undefined
		)
	});
	if (!murid) {
		throw error(404, 'Data murid tidak ditemukan');
	}

	const ekstrak = await db.query.tableEkstrakurikuler.findFirst({
		columns: {
			id: true,
			nama: true,
			kelasId: true,
			semuaKelas: true,
			pembinaUserId: true
		},
		where: eq(tableEkstrakurikuler.id, ekstrakurikulerId)
	});
	if (!ekstrak) {
		throw error(404, 'Data ekstrakurikuler tidak ditemukan');
	}
	const ekstrakKelas = await db.query.tableKelas.findFirst({
		columns: { id: true },
		where: and(
			eq(tableKelas.id, ekstrak.kelasId),
			eq(tableKelas.sekolahId, sekolahId),
			activeSemesterId ? eq(tableKelas.semesterId, activeSemesterId) : undefined
		)
	});
	if (!ekstrakKelas) {
		throw error(404, 'Data ekstrakurikuler tidak ditemukan');
	}

	const isPembinaOwner = userType === 'pembina_eskul' && ekstrak.pembinaUserId === locals.user?.id;
	if (userType === 'pembina_eskul' && !isPembinaOwner) {
		throw error(403, 'Ekstrakurikuler ini bukan binaan Anda');
	}
	if (
		!isAdminUser(locals.user) &&
		!isPembinaOwner &&
		!(await canAccessKelas(locals.user, sekolahId, murid.kelasId))
	) {
		throw error(403, 'Anda tidak berwenang mengakses nilai murid di kelas ini');
	}

	// Ambil flag nilai_kosong per murid (sekaligus bukti keanggotaan lintas kelas)
	const muridEkstrak = await db.query.tableMuridEkstrakurikuler.findFirst({
		columns: { id: true, nilaiKosong: true },
		where: and(
			eq(tableMuridEkstrakurikuler.muridId, murid.id),
			eq(tableMuridEkstrakurikuler.ekstrakurikulerId, ekstrak.id)
		)
	});

	if (murid.kelasId !== ekstrak.kelasId && !ekstrak.semuaKelas && !muridEkstrak) {
		throw error(403, 'Murid dan ekstrakurikuler tidak berada pada kelas yang sama');
	}

	if (!isPembinaOwner && kelasAktif?.id && kelasAktif.id !== murid.kelasId) {
		throw error(403, 'Murid tidak termasuk dalam kelas aktif');
	}

	const tujuan = await db.query.tableEkstrakurikulerTujuan.findMany({
		columns: { id: true, deskripsi: true },
		where: eq(tableEkstrakurikulerTujuan.ekstrakurikulerId, ekstrak.id),
		orderBy: asc(tableEkstrakurikulerTujuan.createdAt)
	});

	await ensureAsesmenEkstrakurikulerSchema();

	const existing = await db.query.tableAsesmenEkstrakurikuler.findMany({
		columns: { tujuanId: true, kategori: true },
		where: and(
			eq(tableAsesmenEkstrakurikuler.muridId, murid.id),
			eq(tableAsesmenEkstrakurikuler.ekstrakurikulerId, ekstrak.id)
		)
	});

	const nilaiByTujuan = existing.reduce<NilaiMap>((acc, row) => {
		if (isEkstrakurikulerNilaiKategori(row.kategori)) {
			acc[row.tujuanId] = row.kategori;
		}
		return acc;
	}, {});

	const backUrl = sanitizeRedirect(url.searchParams.get('redirect'));

	return {
		meta,
		murid: { id: murid.id, nama: murid.nama },
		ekstrakurikuler: {
			id: ekstrak.id,
			nama: ekstrak.nama,
			nilaiKosong: Boolean(muridEkstrak?.nilaiKosong)
		},
		tujuan,
		nilaiByTujuan,
		kategoriOptions: ekstrakurikulerNilaiOptions,
		kategoriLabelByValue: ekstrakurikulerNilaiLabelByValue,
		backUrl
	};
}

export const actions = {
	save: async ({ request, locals }) => {
		// Permission check: Allow admin, wali_kelas, pembina_eskul, and users with input_nilai_nilai_ekstrakurikuler
		const userType = (locals.user as { type?: string } | null)?.type;
		if (!isAdminUser(locals.user) && userType !== 'wali_kelas' && userType !== 'pembina_eskul') {
			authority('input_nilai_nilai_ekstrakurikuler');
		}

		const formData = await request.formData();
		const muridIdRaw = formData.get('muridId');
		const ekstrakurikulerIdRaw = formData.get('ekstrakurikulerId');

		if (!muridIdRaw || !ekstrakurikulerIdRaw) {
			return fail(400, { fail: 'Data murid atau ekstrakurikuler tidak lengkap' });
		}

		const muridId = Number(muridIdRaw);
		const ekstrakurikulerId = Number(ekstrakurikulerIdRaw);
		if (!Number.isInteger(muridId) || muridId <= 0) {
			return fail(400, { fail: 'Murid tidak valid' });
		}
		if (!Number.isInteger(ekstrakurikulerId) || ekstrakurikulerId <= 0) {
			return fail(400, { fail: 'Ekstrakurikuler tidak valid' });
		}

		const sekolahId = locals.sekolah?.id;
		if (!sekolahId) {
			return fail(401, { fail: 'Sekolah aktif tidak ditemukan' });
		}
		const activeSemesterId =
			locals.activeSemesterId ?? (await resolveSekolahAcademicContext(sekolahId)).activeSemesterId;

		const muridRecord = await db.query.tableMurid.findFirst({
			columns: { id: true, kelasId: true },
			where: and(
				eq(tableMurid.id, muridId),
				eq(tableMurid.sekolahId, sekolahId),
				activeSemesterId ? eq(tableMurid.semesterId, activeSemesterId) : undefined
			)
		});
		if (!muridRecord) {
			return fail(404, { fail: 'Data murid tidak ditemukan' });
		}

		const ekstrakRecord = await db.query.tableEkstrakurikuler.findFirst({
			columns: { id: true, kelasId: true, semuaKelas: true, pembinaUserId: true },
			where: eq(tableEkstrakurikuler.id, ekstrakurikulerId)
		});
		if (!ekstrakRecord) {
			return fail(404, { fail: 'Data ekstrakurikuler tidak ditemukan' });
		}
		const ekstrakKelas = await db.query.tableKelas.findFirst({
			columns: { id: true },
			where: and(
				eq(tableKelas.id, ekstrakRecord.kelasId),
				eq(tableKelas.sekolahId, sekolahId),
				activeSemesterId ? eq(tableKelas.semesterId, activeSemesterId) : undefined
			)
		});
		if (!ekstrakKelas) {
			return fail(404, { fail: 'Data ekstrakurikuler tidak ditemukan' });
		}

		const isPembinaOwner =
			userType === 'pembina_eskul' && ekstrakRecord.pembinaUserId === locals.user?.id;
		if (userType === 'pembina_eskul' && !isPembinaOwner) {
			return fail(403, { fail: 'Ekstrakurikuler ini bukan binaan Anda' });
		}
		if (
			!isAdminUser(locals.user) &&
			!isPembinaOwner &&
			!(await canAccessKelas(locals.user, sekolahId, muridRecord.kelasId))
		) {
			return fail(403, { fail: 'Anda tidak berwenang menyimpan nilai murid di kelas ini' });
		}

		const enrolledMember = await db.query.tableMuridEkstrakurikuler.findFirst({
			columns: { id: true },
			where: and(
				eq(tableMuridEkstrakurikuler.muridId, muridRecord.id),
				eq(tableMuridEkstrakurikuler.ekstrakurikulerId, ekstrakRecord.id)
			)
		});

		if (
			muridRecord.kelasId !== ekstrakRecord.kelasId &&
			!ekstrakRecord.semuaKelas &&
			!enrolledMember
		) {
			return fail(400, { fail: 'Murid dan ekstrakurikuler tidak berada pada kelas yang sama' });
		}

		const tujuanRecords = await db.query.tableEkstrakurikulerTujuan.findMany({
			columns: { id: true },
			where: eq(tableEkstrakurikulerTujuan.ekstrakurikulerId, ekstrakRecord.id)
		});
		const tujuanIdSet = new Set(tujuanRecords.map((item) => item.id));

		const payload = unflattenFormData<{
			nilai?: Record<string, FormDataEntryValue>;
			nilaiKosong?: FormDataEntryValue;
		}>(formData, false);
		const nilaiEntries = payload.nilai ?? {};
		const nilaiKosongRaw = payload.nilaiKosong;
		const nilaiKosong = nilaiKosongRaw === '1' || nilaiKosongRaw === 'true';

		const sanitized: Array<{ tujuanId: number; kategori: EkstrakurikulerNilaiKategori }> = [];

		for (const [tujuanKey, rawValue] of Object.entries(nilaiEntries)) {
			const tujuanId = Number(tujuanKey);
			if (!Number.isInteger(tujuanId) || !tujuanIdSet.has(tujuanId)) continue;
			const value = typeof rawValue === 'string' ? rawValue.trim() : String(rawValue ?? '').trim();
			if (!value) continue;
			if (!isEkstrakurikulerNilaiKategori(value)) continue;
			sanitized.push({ tujuanId, kategori: value });
		}

		await ensureAsesmenEkstrakurikulerSchema();

		await db.transaction(async (tx) => {
			// Update atau insert flag nilaiKosong ke tabel murid_ekstrakurikuler
			const existing = await tx.query.tableMuridEkstrakurikuler.findFirst({
				columns: { id: true },
				where: and(
					eq(tableMuridEkstrakurikuler.muridId, muridRecord.id),
					eq(tableMuridEkstrakurikuler.ekstrakurikulerId, ekstrakRecord.id)
				)
			});

			const now = new Date().toISOString();
			if (existing) {
				await tx
					.update(tableMuridEkstrakurikuler)
					.set({ nilaiKosong: nilaiKosong ? 1 : 0, updatedAt: now })
					.where(eq(tableMuridEkstrakurikuler.id, existing.id));
			} else {
				await tx.insert(tableMuridEkstrakurikuler).values({
					muridId: muridRecord.id,
					ekstrakurikulerId: ekstrakRecord.id,
					nilaiKosong: nilaiKosong ? 1 : 0,
					createdAt: now,
					updatedAt: now
				});
			}

			await tx
				.delete(tableAsesmenEkstrakurikuler)
				.where(
					and(
						eq(tableAsesmenEkstrakurikuler.muridId, muridRecord.id),
						eq(tableAsesmenEkstrakurikuler.ekstrakurikulerId, ekstrakRecord.id)
					)
				);

			if (sanitized.length) {
				const now = new Date().toISOString();
				await tx.insert(tableAsesmenEkstrakurikuler).values(
					sanitized.map((entry) => ({
						muridId: muridRecord.id,
						ekstrakurikulerId: ekstrakRecord.id,
						tujuanId: entry.tujuanId,
						kategori: entry.kategori,
						dinilaiPada: now,
						updatedAt: now
					}))
				);
			}
		});

		const message = sanitized.length
			? 'Nilai ekstrakurikuler berhasil disimpan'
			: 'Nilai ekstrakurikuler dibersihkan';

		return {
			message,
			nilai: sanitized.map((entry) => ({
				tujuanId: entry.tujuanId,
				kategori: entry.kategori,
				kategoriLabel: ekstrakurikulerNilaiLabelByValue[entry.kategori]
			}))
		};
	}
};
