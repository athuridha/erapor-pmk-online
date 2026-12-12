import fs from 'node:fs/promises';
import path from 'node:path';
import db from '$lib/server/db/index.js';
import { invalidateAcademicCache, resolveSekolahAcademicContext } from '$lib/server/db/academic';
import {
	propagateNewStudentsToOtherSemesters,
	syncStudentProfileAcrossSemesters
} from '$lib/server/semester-roster';
import { tableAlamat, tableKelas, tableMurid, tableWaliMurid } from '$lib/server/db/schema.js';
import { uploadsDir } from '$lib/server/data-dirs';
import {
	deleteBlobFile,
	shouldStoreInBlob,
	isBlobUrl,
	uploadBlobFile
} from '$lib/server/blob-storage';
import { markRekapKelasStale } from '$lib/server/rekap-nilai';
import { managedWaliKelasIdSet } from '$lib/server/kelas-akses';
import { unflattenFormData } from '$lib/utils.js';
import { error, fail, redirect } from '@sveltejs/kit';
import { and, asc, eq, ne } from 'drizzle-orm';
import { isAdminUser } from '../../../../../pengguna/permissions';

export async function load({ params, locals, url }) {
	const adminMode = isAdminUser(locals.user);
	const sekolahId = locals.sekolah?.id;
	if (!sekolahId) error(401, 'Sekolah aktif tidak ditemukan');

	const meta: PageMeta = { title: 'Form Murid' };
	const academic = await resolveSekolahAcademicContext(sekolahId);
	const activeSemesterId = academic.activeSemesterId;

	if (!adminMode && !params.id) {
		// Menambah murid baru dari nol tetap khusus operator/admin.
		redirect(303, '/forbidden?required=informasi_umum_murid');
	}

	const waliSet = !adminMode
		? await managedWaliKelasIdSet(locals.user, sekolahId, activeSemesterId)
		: new Set<number>();
	if (!adminMode && waliSet.size === 0) {
		redirect(303, '/forbidden?required=informasi_umum_murid');
	}

	const allKelas = await db.query.tableKelas.findMany({
		columns: { id: true, nama: true, fase: true },
		where: activeSemesterId
			? and(eq(tableKelas.sekolahId, sekolahId), eq(tableKelas.semesterId, activeSemesterId))
			: eq(tableKelas.sekolahId, sekolahId),
		orderBy: asc(tableKelas.nama)
	});
	const daftarKelas = adminMode ? allKelas : allKelas.filter((k) => waliSet.has(k.id));

	if (!params.id) {
		const rawKelasAwal = Number(url.searchParams.get('kelas_id')) || null;
		const kelasAwal =
			rawKelasAwal && daftarKelas.some((k) => k.id === rawKelasAwal) ? rawKelasAwal : null;
		return { meta, kelasAwal, daftarKelas, canChangeKelas: true };
	}

	const muridId = Number(params.id);
	if (!Number.isInteger(muridId) || muridId <= 0) error(400, 'ID murid tidak valid');

	const murid = await db.query.tableMurid.findFirst({
		where: and(eq(tableMurid.id, muridId), eq(tableMurid.sekolahId, sekolahId)),
		with: { alamat: true, ibu: true, ayah: true, wali: true }
	});
	if (!murid) error(404, `Data murid tidak ditemukan`);
	const isCrossSemesterAlumni = Boolean(
		adminMode &&
		murid.status === 'lulus' &&
		activeSemesterId &&
		murid.semesterId !== activeSemesterId
	);
	if (activeSemesterId && murid.semesterId !== activeSemesterId && !isCrossSemesterAlumni) {
		error(404, `Data murid tidak ditemukan pada semester aktif`);
	}
	if (!adminMode && (murid.belumAdaKelas || !murid.kelasId || !waliSet.has(murid.kelasId))) {
		error(403, 'Anda hanya dapat mengubah data murid pada kelas perwalian Anda');
	}
	const daftarKelasMurid = isCrossSemesterAlumni
		? await db.query.tableKelas.findMany({
				columns: { id: true, nama: true, fase: true },
				where: and(
					eq(tableKelas.sekolahId, sekolahId),
					eq(tableKelas.semesterId, murid.semesterId)
				),
				orderBy: asc(tableKelas.nama)
			})
		: daftarKelas;
	return {
		murid,
		meta,
		daftarKelas: daftarKelasMurid,
		canChangeKelas: adminMode && !isCrossSemesterAlumni
	};
}

export const actions = {
	async save({ locals, request, params }) {
		const adminMode = isAdminUser(locals.user);
		if (!locals.sekolah?.id) error(401, 'Sekolah aktif tidak ditemukan');
		const sekolahId = locals.sekolah.id;
		const academicContext = await resolveSekolahAcademicContext(sekolahId);
		const activeSemesterId = academicContext?.activeSemesterId ?? null;

		let waliSet = new Set<number>();
		let existingForWali: {
			id: number;
			kelasId: number;
			semesterId: number;
			belumAdaKelas: boolean;
		} | null = null;

		if (!adminMode) {
			if (!params.id) {
				return fail(403, { fail: 'Hanya operator sekolah yang dapat menambah murid baru.' });
			}
			const muridIdCheck = Number(params.id);
			if (!Number.isInteger(muridIdCheck) || muridIdCheck <= 0) {
				return fail(400, { fail: 'ID murid tidak valid.' });
			}
			waliSet = await managedWaliKelasIdSet(locals.user, sekolahId, activeSemesterId);
			if (waliSet.size === 0) {
				return fail(403, { fail: 'Anda tidak memiliki izin mengubah data murid.' });
			}
			const found = await db.query.tableMurid.findFirst({
				columns: { id: true, kelasId: true, semesterId: true, belumAdaKelas: true },
				where: and(eq(tableMurid.id, muridIdCheck), eq(tableMurid.sekolahId, sekolahId))
			});
			if (!found || (activeSemesterId && found.semesterId !== activeSemesterId)) {
				return fail(404, { fail: 'Data murid tidak ditemukan pada semester aktif.' });
			}
			if (found.belumAdaKelas || !waliSet.has(found.kelasId)) {
				return fail(403, {
					fail: 'Anda hanya dapat mengubah data murid pada kelas perwalian Anda.'
				});
			}
			existingForWali = {
				id: found.id,
				kelasId: found.kelasId,
				semesterId: found.semesterId,
				belumAdaKelas: Boolean(found.belumAdaKelas)
			};
		}

		const formData = await request.formData();
		const uploadedFile = formData.get('foto') as File | null;
		const formMurid = unflattenFormData<Murid>(formData);
		// The stored photo path is server-managed. Never accept a path or URL from
		// a text field; uploads update it only after the file has been validated.
		delete (formMurid as Partial<Murid>).foto;

		const cleanText = (val: unknown) => (val == null ? '' : String(val).trim());
		formMurid.nis = cleanText(formMurid.nis);
		formMurid.nama = cleanText(formMurid.nama);
		formMurid.nisn = cleanText(formMurid.nisn);
		formMurid.tempatLahir = cleanText(formMurid.tempatLahir);
		formMurid.tanggalLahir = cleanText(formMurid.tanggalLahir);
		formMurid.agama = cleanText(formMurid.agama);
		formMurid.pendidikanSebelumnya = cleanText(formMurid.pendidikanSebelumnya);
		formMurid.tanggalMasuk = cleanText(formMurid.tanggalMasuk);
		formMurid.tanggalLulus = cleanText(formMurid.tanggalLulus) || null;
		formMurid.tanggalKeluar = cleanText(formMurid.tanggalKeluar) || null;
		formMurid.alasanKeluar = cleanText(formMurid.alasanKeluar) || null;
		if (!['aktif', 'lulus', 'pindah', 'keluar'].includes(String(formMurid.status ?? ''))) {
			formMurid.status = 'aktif';
		}

		if (!formMurid.nis) {
			return fail(400, { fail: 'NIS wajib diisi.' });
		}
		if (!formMurid.nama) {
			return fail(400, { fail: 'Nama murid wajib diisi.' });
		}
		if (formMurid.jenisKelamin !== 'L' && formMurid.jenisKelamin !== 'P') {
			return fail(400, { fail: 'Jenis kelamin wajib dipilih (Laki-laki atau Perempuan).' });
		}

		const PLACEHOLDER_KOSONG = 'Belum diisi';
		const rawAlamat = formMurid.alamat ?? ({} as Murid['alamat']);
		const normalizedAlamat = {
			jalan: cleanText(rawAlamat.jalan) || PLACEHOLDER_KOSONG,
			desa: cleanText(rawAlamat.desa) || PLACEHOLDER_KOSONG,
			kecamatan: cleanText(rawAlamat.kecamatan) || PLACEHOLDER_KOSONG,
			kabupaten: cleanText(rawAlamat.kabupaten) || PLACEHOLDER_KOSONG,
			provinsi: cleanText(rawAlamat.provinsi) || null,
			kodePos: cleanText(rawAlamat.kodePos) || null
		};
		formMurid.alamat = normalizedAlamat as Murid['alamat'];

		function slugifyName(name: string) {
			if (!name) return 'murid';
			// remove unicode combining marks (diacritics), keep letters/numbers/spaces/dash
			// use unicode property escapes to allow international letters
			const cleaned = name
				.normalize('NFKD')
				.replace(/[\u0300-\u036f]/g, '')
				.replace(/[^\p{L}\p{N}\s-]/gu, '')
				.trim()
				.replace(/\s+/g, '-')
				.toLowerCase();
			return cleaned.substring(0, 80) || 'murid';
		}

		async function generateUniqueFilename(
			dbTrans: Pick<DBTransaction, 'query'>,
			base: string,
			ext: string,
			dir: string,
			currentId?: number | null
		) {
			let i = 0;
			let candidate = `${base}${ext}`;
			while (true) {
				// check DB for existing usage
				const existing = await dbTrans.query.tableMurid.findFirst({
					where: eq(tableMurid.foto, candidate),
					columns: { id: true }
				});
				const usedByOther = !!(existing && (!currentId || existing.id !== currentId));
				// check filesystem
				let existsOnDisk: boolean;
				try {
					await fs.stat(path.join(dir, candidate));
					existsOnDisk = true;
				} catch {
					existsOnDisk = false;
				}
				if (!usedByOther && !existsOnDisk) return candidate;
				i += 1;
				candidate = `${base}-${i}${ext}`;
				if (i > 1000) throw error(500, 'Gagal membuat nama file unik');
			}
		}
		formMurid.sekolahId = sekolahId;
		const rawKelasId = formData.get('kelasId')?.toString().trim() ?? '';
		const chosenKelasId = rawKelasId ? Number(rawKelasId) : 0;

		const existingAlumniForAdmin =
			adminMode && params.id && Number.isInteger(Number(params.id)) && Number(params.id) > 0
				? await db.query.tableMurid.findFirst({
						columns: {
							id: true,
							kelasId: true,
							semesterId: true,
							belumAdaKelas: true,
							status: true
						},
						where: and(eq(tableMurid.id, Number(params.id)), eq(tableMurid.sekolahId, sekolahId))
					})
				: null;
		const isCrossSemesterAlumniSave = Boolean(
			existingAlumniForAdmin &&
			existingAlumniForAdmin.status === 'lulus' &&
			activeSemesterId &&
			existingAlumniForAdmin.semesterId !== activeSemesterId
		);

		if (!adminMode && existingForWali) {
			// Wali kelas hanya boleh mempertahankan kelas perwalian (tidak bisa memindah ke kelas lain atau mengosongkan kelas).
			const allowedTargetKelasId =
				Number.isInteger(chosenKelasId) && waliSet.has(chosenKelasId)
					? chosenKelasId
					: existingForWali.kelasId;
			formMurid.kelasId = allowedTargetKelasId;
			formMurid.semesterId = existingForWali.semesterId;
			formMurid.belumAdaKelas = false;
		} else if (isCrossSemesterAlumniSave && existingAlumniForAdmin) {
			formMurid.kelasId = existingAlumniForAdmin.kelasId;
			formMurid.semesterId = existingAlumniForAdmin.semesterId;
			formMurid.belumAdaKelas = Boolean(existingAlumniForAdmin.belumAdaKelas);
		} else if (Number.isInteger(chosenKelasId) && chosenKelasId > 0) {
			const kelas = await db.query.tableKelas.findFirst({
				where: activeSemesterId
					? and(
							eq(tableKelas.id, chosenKelasId),
							eq(tableKelas.sekolahId, formMurid.sekolahId),
							eq(tableKelas.semesterId, activeSemesterId)
						)
					: and(eq(tableKelas.id, chosenKelasId), eq(tableKelas.sekolahId, formMurid.sekolahId)),
				columns: { id: true, sekolahId: true, semesterId: true }
			});

			if (!kelas) {
				error(400, 'Kelas tidak valid untuk sekolah dan semester aktif');
			}

			formMurid.kelasId = kelas.id;
			formMurid.semesterId = kelas.semesterId;
			formMurid.belumAdaKelas = false;
		} else {
			// Operator menambah/menyimpan siswa tanpa kelas ("Belum Ada Kelas"):
			// pakai kelas acuan di semester aktif agar constraint FK NOT NULL tetap aman.
			const kelasAcuan = await db.query.tableKelas.findFirst({
				where: activeSemesterId
					? and(
							eq(tableKelas.sekolahId, formMurid.sekolahId),
							eq(tableKelas.semesterId, activeSemesterId)
						)
					: eq(tableKelas.sekolahId, formMurid.sekolahId),
				columns: { id: true, semesterId: true },
				orderBy: asc(tableKelas.nama)
			});

			if (!kelasAcuan) {
				error(
					400,
					'Buat minimal satu kelas terlebih dahulu pada semester aktif sebelum menambahkan murid.'
				);
			}

			formMurid.kelasId = kelasAcuan.id;
			formMurid.semesterId = activeSemesterId ?? kelasAcuan.semesterId;
			formMurid.belumAdaKelas = true;
		}

		const existingNis = await db.query.tableMurid.findFirst({
			columns: { id: true, nama: true },
			where: and(
				eq(tableMurid.sekolahId, formMurid.sekolahId),
				eq(tableMurid.semesterId, formMurid.semesterId),
				eq(tableMurid.nis, formMurid.nis),
				params.id ? ne(tableMurid.id, Number(params.id)) : undefined
			)
		});
		if (existingNis) {
			return fail(400, {
				fail: `NIS "${formMurid.nis}" sudah terdaftar atas nama ${existingNis.nama} pada semester aktif.`
			});
		}

		// Validate uploaded foto UPFRONT (before any DB write / file I/O) so the
		// transaction never holds the DB lock while doing filesystem work.
		if (uploadedFile && uploadedFile.size) {
			const allowed = ['image/png', 'image/jpeg'];
			if (uploadedFile.size > 500 * 1024) {
				error(400, 'Ukuran file foto tidak boleh lebih dari 500KB');
			}
			if (!allowed.includes(uploadedFile.type)) {
				error(400, 'Format file tidak didukung; hanya JPG dan PNG yang diizinkan');
			}
		}

		// Track old foto filename to remove after commit (filesystem I/O stays
		// outside the DB transaction so the SQLite write lock isn't held).
		let oldFoto: string | null = null;
		let oldNisForProfileSync: string | null = null;
		let oldNisnForProfileSync: string | null = null;
		let previousPlacement: { kelasId: number; semesterId: number; belumAdaKelas: boolean } | null =
			null;

		await db.transaction(async (db) => {
			if (params.id) {
				const muridId = Number(params.id);
				if (!Number.isInteger(muridId) || muridId <= 0) error(400, 'ID murid tidak valid');
				// update
				const murid = await db.query.tableMurid.findFirst({
					where: and(eq(tableMurid.id, muridId), eq(tableMurid.sekolahId, locals.sekolah!.id))
				});
				if (!murid) error(404, `Data murid tidak ditemukan`);
				const isCrossSemesterAlumniTx = Boolean(
					adminMode &&
					murid.status === 'lulus' &&
					activeSemesterId &&
					murid.semesterId !== activeSemesterId
				);
				if (activeSemesterId && murid.semesterId !== activeSemesterId && !isCrossSemesterAlumniTx) {
					error(404, `Data murid tidak ditemukan pada semester aktif`);
				}
				oldNisForProfileSync = murid.nis;
				oldNisnForProfileSync = murid.nisn;
				previousPlacement = {
					kelasId: murid.kelasId,
					semesterId: murid.semesterId,
					belumAdaKelas: Boolean(murid.belumAdaKelas)
				};
				if (uploadedFile && uploadedFile.size && murid.foto) oldFoto = murid.foto;

				await db
					.update(tableAlamat)
					.set(formMurid.alamat)
					.where(eq(tableAlamat.id, murid.alamatId));

				formMurid.alamatId = murid.alamatId;
				formMurid.ibuId = await upsertWaliMurid(db, formMurid.ibu, murid.ibuId);
				formMurid.ayahId = await upsertWaliMurid(db, formMurid.ayah, murid.ayahId);
				formMurid.waliId = await upsertWaliMurid(db, formMurid.wali, murid.waliId);

				const alamatBaru = formMurid.alamat;
				if (alamatBaru) {
					const alamatLengkap = [
						alamatBaru.jalan,
						alamatBaru.desa,
						alamatBaru.kecamatan,
						alamatBaru.kabupaten
					]
						.filter((v) => v && v !== 'Belum diisi')
						.join(', ');
					if (formMurid.ayahId) {
						await db
							.update(tableWaliMurid)
							.set({ alamat: alamatLengkap })
							.where(eq(tableWaliMurid.id, formMurid.ayahId));
					}
					if (formMurid.ibuId) {
						await db
							.update(tableWaliMurid)
							.set({ alamat: alamatLengkap })
							.where(eq(tableWaliMurid.id, formMurid.ibuId));
					}
				}

				await db
					.update(tableMurid)
					.set(formMurid)
					.where(and(eq(tableMurid.id, muridId), eq(tableMurid.sekolahId, locals.sekolah!.id)));
			} else {
				// insert
				const [alamat] = await db
					.insert(tableAlamat)
					.values(normalizedAlamat)
					.returning({ id: tableAlamat.id });
				formMurid.alamatId = alamat?.id;

				formMurid.ibuId = await upsertWaliMurid(db, formMurid.ibu);
				formMurid.ayahId = await upsertWaliMurid(db, formMurid.ayah);
				formMurid.waliId = await upsertWaliMurid(db, formMurid.wali);

				const alamatBaru = formMurid.alamat;
				if (alamatBaru) {
					const alamatLengkap = [
						alamatBaru.jalan,
						alamatBaru.desa,
						alamatBaru.kecamatan,
						alamatBaru.kabupaten
					]
						.filter((v) => v && v !== 'Belum diisi')
						.join(', ');
					if (formMurid.ayahId) {
						await db
							.update(tableWaliMurid)
							.set({ alamat: alamatLengkap })
							.where(eq(tableWaliMurid.id, formMurid.ayahId));
					}
					if (formMurid.ibuId) {
						await db
							.update(tableWaliMurid)
							.set({ alamat: alamatLengkap })
							.where(eq(tableWaliMurid.id, formMurid.ibuId));
					}
				}

				formMurid.updatedAt = new Date().toISOString();
				const [murid] = await db
					.insert(tableMurid)
					.values(formMurid)
					.returning({ id: tableMurid.id });
				formMurid.id = murid?.id;
			}
		});

		// Write the uploaded photo AFTER the transaction commits, so the SQLite
		// write lock is never held during filesystem I/O. Failures here are
		// non-fatal: murid record is already saved, foto filename retried next save.
		const staleKeys = new Set<string>();
		const prev = previousPlacement as {
			kelasId: number;
			semesterId: number;
			belumAdaKelas: boolean;
		} | null;
		if (prev && !prev.belumAdaKelas && prev.kelasId && prev.semesterId) {
			staleKeys.add(`${prev.kelasId}:${prev.semesterId}`);
		}
		if (!formMurid.belumAdaKelas && formMurid.kelasId && formMurid.semesterId) {
			staleKeys.add(`${formMurid.kelasId}:${formMurid.semesterId}`);
		}
		for (const key of staleKeys) {
			const [kId, sId] = key.split(':').map(Number);
			await markRekapKelasStale(kId, sId);
		}

		if (params.id && (oldNisForProfileSync || oldNisnForProfileSync)) {
			await syncStudentProfileAcrossSemesters(
				locals.sekolah!.id,
				oldNisForProfileSync ?? '',
				{
					nama: formMurid.nama,
					nis: formMurid.nis,
					nisn: formMurid.nisn,
					tempatLahir: formMurid.tempatLahir,
					tanggalLahir: formMurid.tanggalLahir,
					jenisKelamin: formMurid.jenisKelamin,
					agama: formMurid.agama,
					pendidikanSebelumnya: formMurid.pendidikanSebelumnya,
					tanggalMasuk: formMurid.tanggalMasuk,
					nik: formMurid.nik,
					anakKe: formMurid.anakKe
				},
				oldNisnForProfileSync
			);
		} else if (!params.id && formMurid.id && formMurid.semesterId) {
			await propagateNewStudentsToOtherSemesters(locals.sekolah!.id, formMurid.semesterId, [
				formMurid.id
			]);
		}
		invalidateAcademicCache(locals.sekolah!.id);

		if (uploadedFile && uploadedFile.size && formMurid.id) {
			const buffer = Buffer.from(await uploadedFile.arrayBuffer());
			const ext = uploadedFile.type === 'image/png' ? '.png' : '.jpg';
			const base = slugifyName(formMurid.nama || `murid-${formMurid.id}`);

			if (shouldStoreInBlob('private')) {
				try {
					const uploaded = await uploadBlobFile(
						`murid-photo/${base}-${formMurid.id}${ext}`,
						buffer,
						uploadedFile.type,
						{ access: 'private', addRandomSuffix: true }
					);
					await db
						.update(tableMurid)
						.set({ foto: uploaded.url })
						.where(eq(tableMurid.id, formMurid.id))
						.catch(async (cause) => {
							await deleteBlobFile(uploaded.url);
							throw cause;
						});
					formMurid.foto = uploaded.url;
					if (formMurid.nis || formMurid.nisn) {
						await syncStudentProfileAcrossSemesters(
							locals.sekolah!.id,
							formMurid.nis ?? '',
							{
								foto: uploaded.url
							},
							formMurid.nisn
						);
					}
					if (oldFoto && oldFoto !== uploaded.url) {
						if (isBlobUrl(oldFoto)) {
							await deleteBlobFile(oldFoto);
						} else {
							try {
								await fs.unlink(path.join(uploadsDir(), oldFoto));
							} catch {
								// ignore
							}
						}
					}
				} catch (err) {
					console.error('Gagal mengunggah foto murid ke Vercel Blob', err);
					return fail(502, { fail: 'Data murid tersimpan. Foto gagal diunggah.' });
				}
			} else {
				const dir = uploadsDir();
				await fs.mkdir(dir, { recursive: true });
				const filename = await generateUniqueFilename(db, base, ext, dir, formMurid.id);
				const filePath = path.join(dir, filename);
				try {
					await fs.writeFile(filePath, buffer, { mode: 0o644 });
					await db
						.update(tableMurid)
						.set({ foto: filename })
						.where(eq(tableMurid.id, formMurid.id));
					formMurid.foto = filename;
					if (formMurid.nis || formMurid.nisn) {
						await syncStudentProfileAcrossSemesters(
							locals.sekolah!.id,
							formMurid.nis ?? '',
							{
								foto: filename
							},
							formMurid.nisn
						);
					}
					// remove old file only after the new file is in place
					if (oldFoto && oldFoto !== filename) {
						if (isBlobUrl(oldFoto)) {
							await deleteBlobFile(oldFoto);
						} else {
							try {
								await fs.unlink(path.join(uploadsDir(), oldFoto));
							} catch {
								// ignore
							}
						}
					}
				} catch (err) {
					console.error('Gagal menulis file foto murid', err);
					try {
						await fs.unlink(filePath);
					} catch {
						// ignore
					}
				}
			}
		}

		// return the created/updated murid id and foto filename (if any)
		return {
			message: `Data murid berhasil disimpan`,
			id: formMurid.id,
			foto: formMurid.foto ?? null
		};
	}
};

async function upsertWaliMurid(
	db: DBTransaction,
	wali: WaliMurid | undefined | null,
	waliId?: number | null
) {
	const nama = (wali?.nama ?? '').toString().trim();
	const pekerjaan = (wali?.pekerjaan ?? '').toString().trim();
	const kontak = (wali?.kontak ?? '').toString().trim();
	const alamat = (wali?.alamat ?? '').toString().trim();
	const adaIsi = Boolean(nama || pekerjaan || kontak || alamat);

	if (!adaIsi) {
		return waliId ?? null;
	}

	const payload = {
		nama: nama || 'Belum diisi',
		pekerjaan: pekerjaan || 'Belum diisi',
		kontak: kontak || null,
		alamat: alamat || null,
		updatedAt: new Date().toISOString()
	};

	if (waliId) {
		await db.update(tableWaliMurid).set(payload).where(eq(tableWaliMurid.id, waliId));
		return waliId;
	}
	const [newWali] = await db
		.insert(tableWaliMurid)
		.values(payload)
		.returning({ id: tableWaliMurid.id });
	return newWali?.id ?? null;
}
