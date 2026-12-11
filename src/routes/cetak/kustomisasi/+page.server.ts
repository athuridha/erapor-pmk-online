import { CACHE_TAGS, invalidateCache } from '$lib/server/cache';
import { deleteBlobFile, shouldStoreInBlob, uploadBlobFile } from '$lib/server/blob-storage';
import { fail, error } from '@sveltejs/kit';
import { and, asc, eq } from 'drizzle-orm';
import db from '$lib/server/db';
import { resolveSekolahAcademicContext } from '$lib/server/db/academic';
import { tableAlamat, tableKelas, tableMurid, tableProgramUnggulan, tableSekolah } from '$lib/server/db/schema';
import {
	clearSchoolSyncCustomFields,
	DEFAULT_CUSTOM_CETAK,
	DOKUMEN_CETAK,
	LABEL_DOKUMEN,
	loadCustomCetak,
	normalisasiCustomCetak,
	simpanCustomCetak,
	simpanGambarCetak,
	type CustomCetak,
	type DokumenCetak
} from '$lib/server/cetak/customization';
import {
	composeAlamat,
	fallbackTempat,
	formatTanggal,
	invalidateLogoCache
} from '$lib/server/pdf/preview-utils';
import { resolveJenjangInfo, resolveJenjangLabel, resolveNaunganHeaderLines } from '$lib/statics';
import { hasCustomPiagamBg } from '$lib/components/piagam-bg.server';
import { isAdminUser } from '../../pengguna/permissions';

const MAKS_UPLOAD_GAMBAR = 1_500_000;

function pastikanAdmin(loci: App.Locals) {
	const user = loci.user as { type?: string } | null;
	if (!user || !isAdminUser(user)) {
		throw error(403, 'Kustomisasi cetak hanya bisa diubah admin dan kepala sekolah.');
	}
}

/** Baris kop bawaan tiap dokumen (dipakai sebagai teks awal form). */
function kopSekarang(loci: App.Locals) {
	const sekolah = loci.sekolah;
	const [cover1, cover2] = resolveNaunganHeaderLines(sekolah?.naungan);
	return {
		cover: [cover1 ?? '', cover2 ?? ''],
		biodata: ['', ''],
		rapor: ['', ''],
		piagam: ['', ''],
		'buku-induk': ['', ''],
		'transkrip-nilai': ['', ''],
		'rapor-program-unggulan': [],
		'daftar-hadir-rapor': []
	};
}

/** Nilai sekolah yang dipakai dokumen cetak saat ini (sebagai teks bawaan form). */
async function ambilSekolahSekarang(loci: App.Locals) {
	const sekolahId = loci.sekolah?.id ?? 0;
	const [sekolahFresh, academicContext] = await Promise.all([
		sekolahId
			? db.query.tableSekolah.findFirst({
					where: eq(tableSekolah.id, sekolahId),
					with: { alamat: true }
				})
			: Promise.resolve(undefined),
		sekolahId ? resolveSekolahAcademicContext(sekolahId) : Promise.resolve(null)
	]);
	const sekolah = (sekolahFresh ?? loci.sekolah) as NonNullable<App.Locals['sekolah']> | undefined;
	const activeTa = academicContext?.tahunAjaranList.find(
		(ta) => ta.id === academicContext.activeTahunAjaranId
	);
	const activeSem = activeTa?.semester.find((sem) => sem.id === academicContext?.activeSemesterId);
	const tanggal = activeSem?.tanggalBagiRaport ?? '';

	return {
		namaSekolah: sekolah?.nama ?? '',
		npsn: sekolah?.npsn ?? '',
		jenjang: resolveJenjangLabel(sekolah?.jenjangPendidikan, sekolah?.jenjangVariant),
		alamat: sekolah ? composeAlamat(sekolah) : '',
		alamatJalan: sekolah?.alamat?.jalan ?? '',
		kodePos: sekolah?.alamat?.kodePos ?? '',
		desa: sekolah?.alamat?.desa ?? '',
		kecamatan: sekolah?.alamat?.kecamatan ?? '',
		kabupaten: sekolah?.alamat?.kabupaten ?? '',
		provinsi: sekolah?.alamat?.provinsi ?? '',
		website: sekolah?.website ?? '',
		email: sekolah?.email ?? '',
		kota: sekolah ? fallbackTempat(sekolah) : '',
		tanggal: formatTanggal(tanggal)
	};
}

export const load = async ({ locals }) => {
	pastikanAdmin(locals);
	const sekolahId = locals.sekolah?.id ?? 0;
	const academicContext = sekolahId ? await resolveSekolahAcademicContext(sekolahId) : null;
	const activeSemesterId = academicContext?.activeSemesterId ?? null;

	const [custom, sekolahSekarang, muridRows, hasBg1, hasBg2, daftarKelas, daftarProgram] = await Promise.all([
		loadCustomCetak(),
		ambilSekolahSekarang(locals),
		sekolahId
			? db
					.select({ id: tableMurid.id, nama: tableMurid.nama, kelasId: tableMurid.kelasId })
					.from(tableMurid)
					.where(
						activeSemesterId
							? and(
									eq(tableMurid.sekolahId, sekolahId),
									eq(tableMurid.semesterId, activeSemesterId)
								)
							: eq(tableMurid.sekolahId, sekolahId)
					)
					.orderBy(asc(tableMurid.nama))
					.limit(60)
			: Promise.resolve([]),
		sekolahId ? hasCustomPiagamBg(sekolahId, '1') : Promise.resolve(false),
		sekolahId ? hasCustomPiagamBg(sekolahId, '2') : Promise.resolve(false),
		sekolahId && activeSemesterId ? db.query.tableKelas.findMany({
			columns: { id: true, nama: true },
			where: and(eq(tableKelas.sekolahId, sekolahId), eq(tableKelas.semesterId, activeSemesterId)),
			orderBy: asc(tableKelas.nama)
		}) : Promise.resolve([]),
		sekolahId && activeSemesterId ? db.query.tableProgramUnggulan.findMany({
			columns: { id: true, nama: true },
			where: and(eq(tableProgramUnggulan.sekolahId, sekolahId), eq(tableProgramUnggulan.semesterId, activeSemesterId)),
			orderBy: asc(tableProgramUnggulan.nama)
		}) : Promise.resolve([])
	]);

	return {
		meta: { title: 'Kustomisasi Cetak', hideTaskRail: true },
		custom,
		defaults: DEFAULT_CUSTOM_CETAK,
		sekolahSekarang,
		kopSekarang: kopSekarang(locals),
		daftarMurid: muridRows,
		daftarKelas,
		daftarProgram,
		dokumenCetak: DOKUMEN_CETAK.map((value) => ({ value, label: LABEL_DOKUMEN[value] })),
		piagamBgStatus: { '1': hasBg1, '2': hasBg2 }
	};
};

export const actions = {
	async simpan({ request, locals }) {
		pastikanAdmin(locals);

		const formData = await request.formData();
		const mentah = String(formData.get('custom') ?? '{}');
		let custom: CustomCetak;
		try {
			custom = normalisasiCustomCetak(JSON.parse(mentah));
		} catch {
			return fail(400, { fail: 'Data kustomisasi tidak valid.' });
		}

		const kop = kopSekarang(locals);
		const sama = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

		// Sinkronkan perubahan identitas & biodata Cover langsung ke data master
		// sekolah + alamat agar /cetak/kustomisasi dan /sekolah/form?sekolahId=1
		// selalu seragam dua arah.
		const sekolahId = locals.sekolah?.id;
		let keepSingleLineAlamat = false;
		if (sekolahId) {
			const sekolahDb = await db.query.tableSekolah.findFirst({
				where: eq(tableSekolah.id, sekolahId),
				with: { alamat: true }
			});
			if (sekolahDb) {
				const nowIso = new Date().toISOString();
				const jalanBaru = custom.teks.alamatJalan.trim();
				const desaBaru = custom.teks.desa.trim();
				const kecamatanBaru = custom.teks.kecamatan.trim();
				const kabupatenBaru = custom.teks.kabupaten.trim();
				const provinsiBaru = custom.teks.provinsi.trim();
				const kodePosBaru = custom.teks.kodePos.trim();

				await db.transaction(async (tx) => {
					await tx
						.update(tableAlamat)
						.set({
							jalan: jalanBaru,
							desa: desaBaru,
							kecamatan: kecamatanBaru,
							kabupaten: kabupatenBaru,
							provinsi: provinsiBaru || null,
							kodePos: kodePosBaru || null,
							updatedAt: nowIso
						})
						.where(eq(tableAlamat.id, sekolahDb.alamatId));

					const jenjangResolved = custom.teks.jenjang.trim()
						? resolveJenjangInfo(custom.teks.jenjang, sekolahDb.jenjangPendidikan)
						: {
								jenjangPendidikan: sekolahDb.jenjangPendidikan,
								jenjangVariant: sekolahDb.jenjangVariant
							};

					await tx
						.update(tableSekolah)
						.set({
							nama: custom.teks.namaSekolah.trim() || sekolahDb.nama,
							npsn: custom.teks.npsn.trim() || sekolahDb.npsn,
							email: custom.teks.email.trim(),
							website: custom.teks.website.trim() || null,
							lokasiTandaTangan: custom.teks.kota.trim() || null,
							jenjangPendidikan: jenjangResolved.jenjangPendidikan,
							jenjangVariant: jenjangResolved.jenjangVariant,
							updatedAt: nowIso
						})
						.where(eq(tableSekolah.id, sekolahDb.id));
				});

				const composed = [jalanBaru, desaBaru, kecamatanBaru, kabupatenBaru, provinsiBaru]
					.filter((part) => part && part !== '-')
					.join(', ');
				const singleLine = custom.teks.alamat.trim();
				keepSingleLineAlamat = Boolean(singleLine) && !sama(singleLine, composed);

				invalidateCache(CACHE_TAGS.sekolah);
				locals.sekolahDirty = true;
				invalidateLogoCache(sekolahDb.id);
			}
		}

		custom = clearSchoolSyncCustomFields(custom, { keepSingleLineAlamat });
		for (const doc of ['cover', 'biodata', 'rapor', 'piagam'] as const) {
			const lines = custom.teks.kopBaris[doc] ?? [];
			const bawaan = kop[doc] ?? [];
			const samaSemua =
				lines.length === bawaan.length && lines.every((line, index) => sama(line, bawaan[index]));
			if (samaSemua) custom.teks.kopBaris[doc] = [];
		}

		await simpanCustomCetak(custom);
		return { message: 'Kustomisasi cetak & biodata sekolah disimpan.' };
	},

	async uploadGambar({ request, locals }) {
		pastikanAdmin(locals);

		const formData = await request.formData();
		const jenis = String(formData.get('jenis') ?? '');
		if (jenis !== 'logo' && jenis !== 'watermark') {
			return fail(400, { fail: 'Jenis gambar tidak valid.' });
		}
		const doc = String(formData.get('dokumen') ?? '') as DokumenCetak;
		if (doc && (jenis !== 'watermark' || !DOKUMEN_CETAK.includes(doc))) {
			return fail(400, { fail: 'Pilih dokumen yang menggunakan watermark.' });
		}

		const file = formData.get('file');
		if (!(file instanceof File) || file.size === 0) {
			return fail(400, { fail: 'Pilih berkas gambar yang akan diunggah.' });
		}
		if (file.size > MAKS_UPLOAD_GAMBAR) {
			return fail(400, { fail: 'Ukuran gambar maksimal 1,5 MB.' });
		}
		if (!/^image\/(png|jpeg|jpg|webp)$/i.test(file.type)) {
			return fail(400, { fail: 'Format gambar harus PNG, JPG, atau WEBP.' });
		}

		const buffer = Buffer.from(await file.arrayBuffer());
		const isPng =
			buffer.length >= 8 &&
			buffer[0] === 0x89 &&
			buffer[1] === 0x50 &&
			buffer[2] === 0x4e &&
			buffer[3] === 0x47;
		const isJpg =
			buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
		const isWebp =
			buffer.length >= 12 &&
			buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
			buffer.subarray(8, 12).toString('ascii') === 'WEBP';
		if (!isPng && !isJpg && !isWebp) {
			return fail(400, { fail: 'Isi gambar tidak valid (harus PNG, JPG, atau WEBP).' });
		}
		const safeMime = isPng ? 'image/png' : isJpg ? 'image/jpeg' : 'image/webp';
		let uploadedUrl: string | undefined;
		try {
			if (shouldStoreInBlob()) {
				const ext = isPng ? 'png' : isJpg ? 'jpg' : 'webp';
				uploadedUrl = (
					await uploadBlobFile(`cetak-custom/${jenis}-gambar.${ext}`, buffer, safeMime)
				).url;
			}
			await simpanGambarCetak(
				jenis,
				uploadedUrl ?? `data:${safeMime};base64,${buffer.toString('base64')}`,
				doc || undefined
			);
		} catch (cause) {
			await deleteBlobFile(uploadedUrl);
			console.error('[cetak-custom] image upload failed', cause);
			return fail(502, { fail: 'Gambar gagal disimpan. Coba unggah lagi.' });
		}

		return { message: 'Gambar berhasil diunggah.', watermarkDokumen: doc || null };
	},

	async hapusGambar({ request, locals }) {
		pastikanAdmin(locals);

		const formData = await request.formData();
		const jenis = String(formData.get('jenis') ?? '');
		if (jenis !== 'logo' && jenis !== 'watermark') {
			return fail(400, { fail: 'Jenis gambar tidak valid.' });
		}

		const doc = String(formData.get('dokumen') ?? '') as DokumenCetak;
		if (doc && (jenis !== 'watermark' || !DOKUMEN_CETAK.includes(doc))) {
			return fail(400, { fail: 'Pilih dokumen yang menggunakan watermark.' });
		}
		await simpanGambarCetak(jenis, null, doc || undefined);

		return { message: 'Gambar dihapus.' };
	}
};
