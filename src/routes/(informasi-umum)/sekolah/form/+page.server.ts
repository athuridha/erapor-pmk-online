import { invalidatePegawaiMasterCache } from '$lib/server/cache';
import { loadSekolahProfile } from '$lib/server/sekolah-profile';
import db from '$lib/server/db/index.js';
import { tableAlamat, tablePegawai, tableSekolah } from '$lib/server/db/schema.js';
import {
	clearSchoolSyncCustomFields,
	loadCustomCetak,
	simpanCustomCetak
} from '$lib/server/cetak/customization';
import { invalidateLogoCache, saveSekolahLogoToBlob } from '$lib/server/pdf/preview-utils';
import { shouldStoreInBlob } from '$lib/server/blob-storage';
import { normalizeStatusKepalaValue, resolveJenjangInfo } from '$lib/statics';
import { cookieNames, unflattenFormData } from '$lib/utils';
import { ensureKepalaSekolahUser } from '$lib/server/kepala-sekolah.js';
import {
	deletePegawaiIfOrphaned,
	findGuruPegawaiForKepalaSekolah
} from '$lib/server/pengguna-merge.js';
import { error } from '@sveltejs/kit';
import { eq } from 'drizzle-orm';
import { authority } from '../../../pengguna/utils.server';
import { isFullAdmin, isKepalaSekolahUser } from '../../../pengguna/permissions';

function normalizeWebsite(value: unknown): string | null | undefined {
	const raw = String(value ?? '').trim();
	if (!raw) return null;
	const hasScheme = /^[a-z][a-z\d+.-]*:/i.test(raw);
	try {
		const url = new URL(hasScheme ? raw : `https://${raw}`);
		if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
			return undefined;
		}
		return url.toString();
	} catch {
		return undefined;
	}
}

export async function load({ url, locals }) {
	authority('informasi_umum_sekolah');
	const isInit = url.searchParams.has('init');
	const isNew = url.searchParams.get('mode') === 'new';
	const sekolahIdParam = url.searchParams.get('sekolahId');
	if (isNew) {
		error(404, 'Fitur tambah sekolah tidak tersedia. Sistem hanya mendukung satu sekolah.');
	}

	// Kepala sekolah is scoped to their own sekolah — ignore ?sekolahId= and
	// always edit the active (own) sekolah via locals.sekolah (pinned in hooks).
	const activeUser = locals.user as { type?: string; operatorLevel?: string | null } | null;
	const isKepalaSekolah = !isFullAdmin(activeUser);

	let sekolahToEdit: SekolahProfile | undefined = undefined;
	if (sekolahIdParam && !isNew && !isKepalaSekolah) {
		const sekolahId = Number(sekolahIdParam);
		if (Number.isInteger(sekolahId) && sekolahId > 0) {
			const sekolah = await loadSekolahProfile(sekolahId);
			if (!sekolah) {
				error(404, 'Sekolah tidak ditemukan');
			}
			sekolahToEdit = sekolah;
		}
	} else if (!isNew) {
		sekolahToEdit = locals.sekolah ? await loadSekolahProfile(locals.sekolah.id) : undefined;
	}

	return {
		isInit,
		isNew,
		sekolah: sekolahToEdit,
		meta: { title: 'Form Sekolah' }
	};
}

export const actions = {
	async save({ locals, cookies, request }) {
		authority('informasi_umum_sekolah');

		const formData = await request.formData();
		const formSekolah = unflattenFormData<
			Sekolah & {
				jenjangInput?: string;
			}
		>(formData);

		const activeUser = locals.user as {
			type?: string;
			operatorLevel?: string | null;
			sekolahId?: number;
		} | null;
		if (
			(isKepalaSekolahUser(activeUser) || !isFullAdmin(activeUser)) &&
			(formSekolah.id ? Number(formSekolah.id) !== activeUser?.sekolahId : true)
		) {
			error(403, 'Kepala Sekolah hanya dapat mengubah data sekolah aktifnya.');
		}

		if (!formSekolah.id) {
			error(403, 'Pembuatan sekolah baru tidak diizinkan.');
		}

		const sekolahId = Number(formSekolah.id);
		const nowIso = new Date().toISOString();
		const website = normalizeWebsite(formSekolah.website);
		if (website === undefined) {
			error(400, 'Alamat website harus menggunakan URL HTTP atau HTTPS yang valid.');
		}

		async function validateRasterLogo(entry: FormDataEntryValue | null, label: string) {
			if (!(entry instanceof File) || entry.size <= 0) return null;
			if (entry.size > 1_500_000) {
				error(400, `${label} maksimal 1,5 MB.`);
			}
			const bytes = new Uint8Array(await entry.arrayBuffer());
			const isPng =
				bytes.length >= 8 &&
				bytes[0] === 0x89 &&
				bytes[1] === 0x50 &&
				bytes[2] === 0x4e &&
				bytes[3] === 0x47;
			const isJpg =
				bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
			const isWebp =
				bytes.length >= 12 &&
				bytes[0] === 0x52 &&
				bytes[1] === 0x49 &&
				bytes[2] === 0x46 &&
				bytes[3] === 0x46 &&
				bytes[8] === 0x57 &&
				bytes[9] === 0x45 &&
				bytes[10] === 0x42 &&
				bytes[11] === 0x50;
			if (!isPng && !isJpg && !isWebp) {
				error(400, `${label} harus berupa gambar raster PNG, JPG, atau WEBP (SVG tidak didukung).`);
			}
			const mime = isPng ? 'image/png' : isJpg ? 'image/jpeg' : 'image/webp';
			return { bytes, mime };
		}

		const logoParsed = await validateRasterLogo(formData.get('logo'), 'Logo Sekolah');
		const logoDinasParsed = await validateRasterLogo(formData.get('logoDinas'), 'Logo Dinas');

		const cukupNum = Number(formSekolah.raporKriteriaCukup);
		const baikNum = Number(formSekolah.raporKriteriaBaik);
		const raporKriteriaCukup = Number.isFinite(cukupNum) ? Math.max(0, Math.round(cukupNum)) : 85;
		const raporKriteriaBaik = Number.isFinite(baikNum) ? Math.max(0, Math.round(baikNum)) : 95;

		const currentSekolah = await db.query.tableSekolah.findFirst({
			columns: { id: true, kepalaSekolahId: true, jenjangPendidikan: true },
			where: eq(tableSekolah.id, sekolahId)
		});
		if (!currentSekolah) {
			error(404, 'Data sekolah tidak ditemukan');
		}

		let logoUpdate: { logo?: Uint8Array | null; logoType?: string } = {};
		if (logoParsed) {
			if (shouldStoreInBlob()) {
				await saveSekolahLogoToBlob(sekolahId, 'logo', logoParsed.bytes, logoParsed.mime);
				logoUpdate = { logo: null, logoType: logoParsed.mime };
			} else {
				logoUpdate = { logo: logoParsed.bytes, logoType: logoParsed.mime };
			}
		}

		let logoDinasUpdate: { logoDinas?: Uint8Array | null; logoDinasType?: string } = {};
		if (logoDinasParsed) {
			if (shouldStoreInBlob()) {
				await saveSekolahLogoToBlob(
					sekolahId,
					'logoDinas',
					logoDinasParsed.bytes,
					logoDinasParsed.mime
				);
				logoDinasUpdate = { logoDinas: null, logoDinasType: logoDinasParsed.mime };
			} else {
				logoDinasUpdate = { logoDinas: logoDinasParsed.bytes, logoDinasType: logoDinasParsed.mime };
			}
		}

		const kpNama = (formSekolah.kepalaSekolah?.nama ?? '').trim();
		const kpNip = (formSekolah.kepalaSekolah?.nip ?? '').trim();
		const kpValues = { nama: kpNama || '-', nip: kpNip };

		const matchedKepalaPegawai = kpNama
			? await findGuruPegawaiForKepalaSekolah(
					currentSekolah.id,
					currentSekolah.kepalaSekolahId,
					kpNama,
					kpNip
				)
			: null;
		if (
			!isFullAdmin(activeUser) &&
			matchedKepalaPegawai &&
			matchedKepalaPegawai.id !== currentSekolah.kepalaSekolahId
		) {
			error(403, 'Hanya Admin global yang dapat mengganti kepala sekolah.');
		}
		let orphanedKepalaSekolahPegawaiId: number | null = null;

		const jenjangRaw = String(
			formData.get('jenjangInput') ??
				formSekolah.jenjangVariant ??
				formSekolah.jenjangPendidikan ??
				''
		).trim();
		const resolvedJenjang = resolveJenjangInfo(jenjangRaw, currentSekolah.jenjangPendidikan);

		const alamatInput = formSekolah.alamat ?? ({} as Partial<Alamat>);
		const alamatPayload = {
			jalan: String(alamatInput.jalan ?? '').trim(),
			desa: String(alamatInput.desa ?? '').trim(),
			kecamatan: String(alamatInput.kecamatan ?? '').trim(),
			kabupaten: String(alamatInput.kabupaten ?? '').trim(),
			provinsi: String(alamatInput.provinsi ?? '').trim() || null,
			kodePos: String(alamatInput.kodePos ?? '').trim() || null,
			updatedAt: nowIso
		};

		let resolvedKepalaSekolahId = currentSekolah.kepalaSekolahId;

		await db.transaction(async (tx) => {
			const sekolah = await tx.query.tableSekolah.findFirst({
				where: eq(tableSekolah.id, sekolahId)
			});
			if (!sekolah) error(404, 'Data sekolah tidak ditemukan');

			if (matchedKepalaPegawai) {
				await tx
					.update(tablePegawai)
					.set(kpValues)
					.where(eq(tablePegawai.id, matchedKepalaPegawai.id));
				resolvedKepalaSekolahId = matchedKepalaPegawai.id;
				if (matchedKepalaPegawai.id !== sekolah.kepalaSekolahId) {
					orphanedKepalaSekolahPegawaiId = sekolah.kepalaSekolahId;
				}
			} else {
				await tx
					.update(tablePegawai)
					.set(kpValues)
					.where(eq(tablePegawai.id, sekolah.kepalaSekolahId));
			}

			await tx.update(tableAlamat).set(alamatPayload).where(eq(tableAlamat.id, sekolah.alamatId));

			await tx
				.update(tableSekolah)
				.set({
					nama: String(formSekolah.nama ?? '').trim() || sekolah.nama,
					npsn: String(formSekolah.npsn ?? '').trim() || sekolah.npsn,
					jenjangPendidikan: resolvedJenjang.jenjangPendidikan,
					jenjangVariant: resolvedJenjang.jenjangVariant,
					naungan: String(formSekolah.naungan ?? '').trim() || 'kemendikbud',
					statusKepalaSekolah: normalizeStatusKepalaValue(formSekolah.statusKepalaSekolah),
					lokasiTandaTangan: String(formSekolah.lokasiTandaTangan ?? '').trim() || null,
					website,
					email: String(formSekolah.email ?? '').trim(),
					raporKriteriaCukup,
					raporKriteriaBaik,
					kepalaSekolahId: resolvedKepalaSekolahId,
					...logoUpdate,
					...logoDinasUpdate,
					updatedAt: nowIso
				})
				.where(eq(tableSekolah.id, sekolah.id));
		});

		invalidatePegawaiMasterCache();
		await ensureKepalaSekolahUser(sekolahId, resolvedKepalaSekolahId);
		if (orphanedKepalaSekolahPegawaiId != null) {
			await deletePegawaiIfOrphaned(orphanedKepalaSekolahPegawaiId);
		}

		// Sinkronkan ke Kustomisasi Cetak: bersihkan override identitas lama di
		// app_meta supaya Cover/Rapor/Piagam langsung membaca data sekolah terbaru.
		const existingCustom = await loadCustomCetak();
		await simpanCustomCetak(clearSchoolSyncCustomFields(existingCustom));

		invalidateLogoCache(sekolahId);
		locals.sekolahDirty = true;
		const secure = locals.requestIsSecure ?? false;
		cookies.set(cookieNames.ACTIVE_SEKOLAH_ID, String(sekolahId), {
			path: '/',
			secure
		});
		return { message: 'Data sekolah berhasil disimpan & disinkronkan ke Cetak.' };
	}
};
