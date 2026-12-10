import { and, eq, isNotNull } from 'drizzle-orm';

import db from '$lib/server/db';
import { resolveSekolahAcademicContext } from '$lib/server/db/academic';
import { ensureProgramUnggulanSchema } from '$lib/server/db/ensure-program-unggulan';
import { tableKelas, tableProgramUnggulan, tableSekolah } from '$lib/server/db/schema';
import { redirect } from '@sveltejs/kit';
import { hasPersonSignature, personSignatureRelPath } from '$lib/server/ttd';
import { isAdminUser } from '../pengguna/permissions';
import type { PageServerLoad } from './$types';

type PeranPenandatangan = 'Kepala Sekolah' | 'Wali Kelas' | 'Guru Program Unggulan' | 'Guru';

const PERAN_ORDER: Record<PeranPenandatangan, number> = {
	'Kepala Sekolah': 0,
	'Wali Kelas': 1,
	'Guru Program Unggulan': 2,
	Guru: 3
};

export const load: PageServerLoad = async ({ locals }) => {
	const user = locals.user;
	if (!user) {
		redirect(303, '/login');
	}

	const sekolahId = locals.sekolah?.id ?? null;
	const admin = isAdminUser(user);
	const waliKelas = user.type === 'wali_kelas';
	const pegawaiIdSendiri = (user as { pegawaiId?: number | null }).pegawaiId ?? null;

	if (!admin && !waliKelas && !pegawaiIdSendiri) {
		redirect(303, '/forbidden?required=administrasi_tanda_tangan');
	}

	if (!sekolahId) {
		return {
			meta: { title: 'Tanda Tangan' },
			penandatangan: [],
			bisaUbahSemua: admin
		};
	}

	await ensureProgramUnggulanSchema();
	const [academic, sekolah] = await Promise.all([
		resolveSekolahAcademicContext(sekolahId),
		db.query.tableSekolah.findFirst({
			columns: { kepalaSekolahId: true },
			where: eq(tableSekolah.id, sekolahId)
		})
	]);

	const [kelasRows, programUnggulanRows] = await Promise.all([
		db.query.tableKelas.findMany({
			columns: { id: true, nama: true, waliKelasId: true },
			where: academic?.activeSemesterId
				? and(
						eq(tableKelas.sekolahId, sekolahId),
						eq(tableKelas.semesterId, academic.activeSemesterId)
					)
				: eq(tableKelas.sekolahId, sekolahId)
		}),
		db.query.tableProgramUnggulan.findMany({
			columns: { id: true, nama: true, guruPegawaiId: true },
			where: academic?.activeSemesterId
				? and(
						eq(tableProgramUnggulan.sekolahId, sekolahId),
						eq(tableProgramUnggulan.semesterId, academic.activeSemesterId),
						isNotNull(tableProgramUnggulan.guruPegawaiId)
					)
				: and(
						eq(tableProgramUnggulan.sekolahId, sekolahId),
						isNotNull(tableProgramUnggulan.guruPegawaiId)
					)
		})
	]);

	const entries = new Map<
		number,
		{
			pegawaiId: number;
			peran: PeranPenandatangan;
			kelas: string[];
			programUnggulan: string[];
		}
	>();

	if (sekolah?.kepalaSekolahId) {
		entries.set(sekolah.kepalaSekolahId, {
			pegawaiId: sekolah.kepalaSekolahId,
			peran: 'Kepala Sekolah',
			kelas: [],
			programUnggulan: []
		});
	}

	for (const kelas of kelasRows) {
		if (!kelas.waliKelasId) continue;
		const entry = entries.get(kelas.waliKelasId) ?? {
			pegawaiId: kelas.waliKelasId,
			peran: 'Wali Kelas' as PeranPenandatangan,
			kelas: [],
			programUnggulan: []
		};
		if (!entry.kelas.includes(kelas.nama)) entry.kelas.push(kelas.nama);
		entries.set(kelas.waliKelasId, entry);
	}

	for (const prog of programUnggulanRows) {
		if (!prog.guruPegawaiId) continue;
		const entry = entries.get(prog.guruPegawaiId) ?? {
			pegawaiId: prog.guruPegawaiId,
			peran: 'Guru Program Unggulan' as PeranPenandatangan,
			kelas: [],
			programUnggulan: []
		};
		if (!entry.programUnggulan.includes(prog.nama)) entry.programUnggulan.push(prog.nama);
		entries.set(prog.guruPegawaiId, entry);
	}

	// Akun guru/wali yang punya pegawaiId tetap bisa mengisi tanda tangan digitalnya sendiri.
	if (pegawaiIdSendiri && !entries.has(pegawaiIdSendiri)) {
		entries.set(pegawaiIdSendiri, {
			pegawaiId: pegawaiIdSendiri,
			peran: waliKelas ? 'Wali Kelas' : 'Guru',
			kelas: [],
			programUnggulan: []
		});
	}

	if (!admin && !(pegawaiIdSendiri && entries.has(pegawaiIdSendiri))) {
		redirect(303, '/forbidden?required=administrasi_tanda_tangan');
	}

	const pegawaiIds = [...entries.keys()];
	const pegawaiRows = pegawaiIds.length
		? await db.query.tablePegawai.findMany({
				columns: { id: true, nama: true, nip: true },
				where: (pegawai, { inArray }) => inArray(pegawai.id, pegawaiIds)
			})
		: [];
	const pegawaiMap = new Map(pegawaiRows.map((pegawai) => [pegawai.id, pegawai]));

	const penandatangan = [];
	for (const entry of entries.values()) {
		// Non-admin hanya melihat dan mengubah tanda tangannya sendiri.
		if (!admin && entry.pegawaiId !== pegawaiIdSendiri) continue;
		const pegawai = pegawaiMap.get(entry.pegawaiId);
		if (!pegawai) continue;
		const hasSignature = await hasPersonSignature(entry.pegawaiId);
		penandatangan.push({
			pegawaiId: entry.pegawaiId,
			nama: pegawai.nama,
			nip: pegawai.nip,
			peran: entry.peran,
			kelas: entry.kelas,
			programUnggulan: entry.programUnggulan,
			hasSignature,
			signatureUrl: hasSignature ? `/api/ttd/${personSignatureRelPath(entry.pegawaiId)}` : null,
			bisaUbah: admin || entry.pegawaiId === pegawaiIdSendiri
		});
	}

	penandatangan.sort((a, b) => {
		const orderDiff = PERAN_ORDER[a.peran] - PERAN_ORDER[b.peran];
		if (orderDiff !== 0) return orderDiff;
		return a.nama.localeCompare(b.nama, 'id');
	});

	return {
		meta: { title: 'Tanda Tangan' },
		penandatangan,
		bisaUbahSemua: admin
	};
};
