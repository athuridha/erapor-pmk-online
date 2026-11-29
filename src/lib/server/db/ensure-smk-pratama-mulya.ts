import db from '$lib/server/db';
import {
	tableAlamat,
	tableKelas,
	tablePegawai,
	tableSekolah,
	tableSemester,
	tableTahunAjaran
} from '$lib/server/db/schema';
import { eq } from 'drizzle-orm';
import { tutwuriLogoDataUri, dataUriBytes } from '$lib/server/bundled-assets';

let ensuredDone = false;

function readOfficialLogo(): Uint8Array | null {
	// Logo bawaan di-inline lewat bundle (bundled-assets) — bebas filesystem
	// saat runtime (dibutuhkan pada serverless Vercel).
	return dataUriBytes(tutwuriLogoDataUri);
}

/**
 * Memastikan profil dan master data awal SMK Pratama Mulya Karawang selalu tersedia
 * sehingga pengguna tidak perlu melakukan setup manual dari nol.
 */
export async function ensureSmkPratamaMulya() {
	if (ensuredDone) return;

	const nowIso = new Date().toISOString();

	// Jika data sekolah sudah ada di database, jangan pernah menimpa nilai
	// identitas, alamat, NPSN, logo, maupun kepala sekolah agar perubahan
	// melalui /sekolah/form atau /cetak/kustomisasi tetap tersimpan permanen.
	let sekolah = await db.query.tableSekolah.findFirst();

	if (!sekolah) {
		const logo = readOfficialLogo();

		let alamat = await db.query.tableAlamat.findFirst();
		if (!alamat) {
			const [createdAlamat] = await db
				.insert(tableAlamat)
				.values({
					jalan: '',
					desa: 'Kutapohaci',
					kecamatan: 'Ciampel',
					kabupaten: 'Kabupaten Karawang',
					provinsi: 'Jawa Barat',
					kodePos: '41363',
					createdAt: nowIso
				})
				.returning();
			alamat = createdAlamat;
		}

		let kepalaSekolah = await db.query.tablePegawai.findFirst({
			where: eq(tablePegawai.nama, 'Dwi Yuni Nugrahayu, S.Pd, M.M')
		});
		if (!kepalaSekolah) {
			const [createdKepala] = await db
				.insert(tablePegawai)
				.values({
					nama: 'Dwi Yuni Nugrahayu, S.Pd, M.M',
					nip: '',
					createdAt: nowIso
				})
				.returning();
			kepalaSekolah = createdKepala;
		}

		const [createdSekolah] = await db
			.insert(tableSekolah)
			.values({
				nama: 'SMK Pratama Mulya Karawang',
				npsn: '69774545',
				jenjangPendidikan: 'sma',
				jenjangVariant: 'smk',
				naungan: 'kemendikbud',
				alamatId: alamat.id,
				kepalaSekolahId: kepalaSekolah.id,
				email: 'info@smkpratamamulya.sch.id',
				website: 'https://smkpratamamulya.sch.id',
				lokasiTandaTangan: 'Karawang',
				logo: logo ?? undefined,
				logoType: 'image/png',
				createdAt: nowIso
			})
			.returning();
		sekolah = createdSekolah;
	}

	// 4. Tahun Ajaran 2026/2027
	let tahunAjaran = await db.query.tableTahunAjaran.findFirst({
		where: eq(tableTahunAjaran.sekolahId, sekolah.id)
	});

	if (!tahunAjaran) {
		const [createdTa] = await db
			.insert(tableTahunAjaran)
			.values({
				sekolahId: sekolah.id,
				nama: '2026/2027',
				tanggalMulai: '2026-07-15',
				tanggalSelesai: '2027-06-25',
				isAktif: true,
				createdAt: nowIso
			})
			.returning();
		tahunAjaran = createdTa;
	}

	// 5. Semester Ganjil & Genap
	let semesterGanjil = await db.query.tableSemester.findFirst({
		where: eq(tableSemester.tahunAjaranId, tahunAjaran.id)
	});

	if (!semesterGanjil) {
		const [createdSemGanjil] = await db
			.insert(tableSemester)
			.values({
				tahunAjaranId: tahunAjaran.id,
				tipe: 'ganjil',
				nama: 'Semester Ganjil',
				tanggalMulai: '2026-07-15',
				tanggalSelesai: '2026-12-20',
				tanggalBagiRaport: '2026-12-19',
				isAktif: true,
				createdAt: nowIso
			})
			.returning();
		semesterGanjil = createdSemGanjil;

		await db.insert(tableSemester).values({
			tahunAjaranId: tahunAjaran.id,
			tipe: 'genap',
			nama: 'Semester Genap',
			tanggalMulai: '2027-01-05',
			tanggalSelesai: '2027-06-25',
			tanggalBagiRaport: '2027-06-20',
			isAktif: false,
			createdAt: nowIso
		});
	}

	// 6. Kelas awal (hanya dibuat bila sekolah sama sekali belum punya kelas)
	const kelas = await db.query.tableKelas.findFirst({
		where: eq(tableKelas.sekolahId, sekolah.id)
	});

	if (!kelas) {
		await db.insert(tableKelas).values({
			sekolahId: sekolah.id,
			tahunAjaranId: tahunAjaran.id,
			semesterId: semesterGanjil.id,
			nama: 'X RPL 1',
			fase: 'Fase E',
			createdAt: nowIso
		});
	}

	ensuredDone = true;
}
