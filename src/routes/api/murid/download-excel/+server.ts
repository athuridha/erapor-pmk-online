import { urutanNama } from '$lib/server/urutan-nama';
import db from '$lib/server/db';
import { DEFAULT_SMK_JURUSAN_MAP, ensureJurusanSchema } from '$lib/server/db/ensure-jurusan';
import { tableMurid } from '$lib/server/db/schema';
import { resolveSekolahAcademicContext } from '$lib/server/db/academic';
import { writeAoaToBuffer } from '$lib/utils/excel.js';
import { normalizeKodeJurusan, parseKelasKelompok } from '$lib/tingkat';
import { and, eq, inArray } from 'drizzle-orm';
import { error } from '@sveltejs/kit';
import { kelasKontenSet } from '$lib/server/kelas-akses';
import { isAdminUser, isAuthorizedUser } from '../../../pengguna/permissions';

export async function GET({ locals }) {
	if (!locals.user) {
		throw error(401, 'Silakan login terlebih dahulu.');
	}
	if (!isAuthorizedUser(['informasi_umum_murid'], locals.user)) {
		throw error(403, 'Anda tidak memiliki izin mengunduh data murid.');
	}
	const sekolahId = locals.sekolah?.id;
	if (!sekolahId) {
		throw error(401, 'Sekolah tidak ditemukan');
	}

	const academicContext = await resolveSekolahAcademicContext(sekolahId);
	const activeSemesterId = academicContext.activeSemesterId;
	if (!activeSemesterId) {
		throw error(400, 'Belum ada semester aktif. Atur semester aktif di menu Rapor.');
	}

	let allowedKelasIds: number[] | null = null;
	if (!isAdminUser(locals.user)) {
		allowedKelasIds = [...(await kelasKontenSet(locals.user, sekolahId, activeSemesterId))];
		if (allowedKelasIds.length === 0) {
			throw error(403, 'Anda tidak memiliki akses kelas untuk mengunduh data murid.');
		}
	}

	await ensureJurusanSchema();

	const daftarMurid = await db.query.tableMurid.findMany({
		where: and(
			eq(tableMurid.sekolahId, sekolahId),
			eq(tableMurid.semesterId, activeSemesterId),
			allowedKelasIds ? inArray(tableMurid.kelasId, allowedKelasIds) : undefined
		),
		orderBy: urutanNama(tableMurid),
		with: {
			kelas: {
				columns: { nama: true },
				with: { jurusan: { columns: { kode: true, nama: true } } }
			},
			alamat: {
				columns: { jalan: true, desa: true, kecamatan: true, kabupaten: true, kodePos: true }
			},
			ayah: { columns: { nama: true, pekerjaan: true, kontak: true } },
			ibu: { columns: { nama: true, pekerjaan: true, kontak: true } },
			wali: { columns: { nama: true, pekerjaan: true, kontak: true } }
		}
	});

	const headers = [
		'Nama',
		'NIPD',
		'Rombel',
		'Jurusan',
		'NISN',
		'Tempat Lahir',
		'Tanggal Lahir',
		'JK',
		'Agama',
		'Alamat',
		'Kelurahan',
		'Kecamatan',
		'Kabupaten',
		'Kode Pos',
		'Pendidikan Sebelumnya',
		'Telepon',
		'HP',
		'Email',
		'Kontak Orang Tua',
		'Nama Ayah',
		'Pekerjaan Ayah',
		'Kontak Ayah',
		'Nama Ibu',
		'Pekerjaan Ibu',
		'Kontak Ibu',
		'Nama Wali',
		'Pekerjaan Wali',
		'Kontak Wali'
	];

	const rows: unknown[][] = [headers];

	for (const murid of daftarMurid) {
		const alamat = murid.alamat;
		const ayah = murid.ayah;
		const ibu = murid.ibu;
		const wali = murid.wali;
		const fallbackKode = murid.kelas?.nama ? parseKelasKelompok(murid.kelas.nama).jurusan : null;
		const jurusanNama =
			murid.kelas?.jurusan?.nama ??
			(fallbackKode ? (DEFAULT_SMK_JURUSAN_MAP[normalizeKodeJurusan(fallbackKode)] ?? '') : '');

		rows.push([
			murid.nama,
			murid.nis,
			murid.kelas?.nama ?? '',
			jurusanNama,
			murid.nisn,
			murid.tempatLahir,
			murid.tanggalLahir,
			murid.jenisKelamin,
			murid.agama,
			alamat?.jalan ?? '',
			alamat?.desa ?? '',
			alamat?.kecamatan ?? '',
			alamat?.kabupaten ?? '',
			alamat?.kodePos ?? '',
			murid.pendidikanSebelumnya,
			'',
			'',
			'',
			'',
			ayah?.nama ?? '',
			ayah?.pekerjaan ?? '',
			ayah?.kontak ?? '',
			ibu?.nama ?? '',
			ibu?.pekerjaan ?? '',
			ibu?.kontak ?? '',
			wali?.nama ?? '',
			wali?.pekerjaan ?? '',
			wali?.kontak ?? ''
		]);
	}

	const buffer = await writeAoaToBuffer(rows);

	return new Response(new Uint8Array(buffer), {
		headers: {
			'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
			'Content-Disposition': 'attachment; filename="Data Murid.xlsx"'
		}
	});
}
