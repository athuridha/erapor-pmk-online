import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import db from '$lib/server/db';
import { resolveSekolahAcademicContext } from '$lib/server/db/academic';
import { loadEkstrakurikulerAnggota } from '$lib/server/ekstrakurikuler-anggota';
import { ownedKelasIdSet } from '$lib/server/kelas-akses';
import { tableEkstrakurikuler, tableKelas } from '$lib/server/db/schema';
import { and, eq, inArray } from 'drizzle-orm';
import { isAdminUser, isAuthorizedUser } from '../../../../pengguna/permissions';

export const GET: RequestHandler = async ({ params, locals, url }) => {
	const user = locals.user;
	const sekolahId = locals.sekolah?.id ?? null;
	if (!user || !sekolahId) {
		return json({ message: 'Silakan masuk terlebih dahulu.' }, { status: 401 });
	}

	const ekstrakurikulerId = Number(params.id);
	if (!Number.isInteger(ekstrakurikulerId) || ekstrakurikulerId <= 0) {
		return json({ message: 'ID ekstrakurikuler tidak valid.' }, { status: 400 });
	}

	const activeSemesterId =
		locals.activeSemesterId ?? (await resolveSekolahAcademicContext(sekolahId)).activeSemesterId;

	const [ekstra] = await db
		.select({
			id: tableEkstrakurikuler.id,
			kelasId: tableEkstrakurikuler.kelasId,
			semuaKelas: tableEkstrakurikuler.semuaKelas,
			pembinaUserId: tableEkstrakurikuler.pembinaUserId
		})
		.from(tableEkstrakurikuler)
		.innerJoin(tableKelas, eq(tableEkstrakurikuler.kelasId, tableKelas.id))
		.where(
			and(
				eq(tableEkstrakurikuler.id, ekstrakurikulerId),
				eq(tableKelas.sekolahId, sekolahId),
				activeSemesterId ? eq(tableKelas.semesterId, activeSemesterId) : undefined
			)
		)
		.limit(1);

	if (!ekstra) {
		return json({ message: 'Ekstrakurikuler tidak ditemukan.' }, { status: 404 });
	}

	const admin = isAdminUser(user);
	const isPembina = user.type === 'pembina_eskul';
	const kelasParamRaw = Number(url.searchParams.get('kelas_id') ?? '');
	let scopeKelasId = Number.isInteger(kelasParamRaw) && kelasParamRaw > 0 ? kelasParamRaw : null;
	if (scopeKelasId && activeSemesterId) {
		const validScope = await db.query.tableKelas.findFirst({
			columns: { id: true },
			where: and(
				eq(tableKelas.id, scopeKelasId),
				eq(tableKelas.sekolahId, sekolahId),
				eq(tableKelas.semesterId, activeSemesterId)
			)
		});
		if (!validScope) scopeKelasId = null;
	}

	let restrictKelasIds: number[] | null = null;
	if (admin) {
		restrictKelasIds = null;
	} else if (isPembina) {
		if (ekstra.pembinaUserId !== user.id) {
			return json({ message: 'Ekstrakurikuler ini bukan binaan Anda.' }, { status: 403 });
		}
	} else {
		if (
			!isAuthorizedUser(
				['mata_pelajaran_ekstrakurikuler', 'input_nilai_nilai_ekstrakurikuler'],
				user
			)
		) {
			return json({ message: 'Anda tidak memiliki izin mengelola peserta.' }, { status: 403 });
		}
		const rawOwned = await ownedKelasIdSet(user);
		const ownedRows =
			rawOwned.size && activeSemesterId
				? await db
						.select({ id: tableKelas.id })
						.from(tableKelas)
						.where(
							and(
								eq(tableKelas.sekolahId, sekolahId),
								eq(tableKelas.semesterId, activeSemesterId),
								inArray(tableKelas.id, [...rawOwned])
							)
						)
				: [];
		const owned = activeSemesterId ? new Set(ownedRows.map((k) => k.id)) : rawOwned;
		if (!owned.size) {
			return json(
				{ message: 'Hanya wali kelas atau admin yang dapat mengatur peserta.' },
				{ status: 403 }
			);
		}
		if (!ekstra.semuaKelas && !owned.has(ekstra.kelasId)) {
			return json({ message: 'Ekstrakurikuler ini berada di luar kelas Anda.' }, { status: 403 });
		}
		if (scopeKelasId && owned.has(scopeKelasId)) {
			restrictKelasIds = [scopeKelasId];
		} else {
			restrictKelasIds = [...owned];
		}
	}

	const payload = await loadEkstrakurikulerAnggota({
		sekolahId,
		ekstrakurikulerId,
		scopeKelasId,
		restrictKelasIds
	});

	if (!payload) {
		return json({ message: 'Data peserta tidak ditemukan.' }, { status: 404 });
	}

	return json(payload);
};
