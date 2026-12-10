import db from '$lib/server/db/index.js';
import { resolveSekolahAcademicContext } from '$lib/server/db/academic';
import { ensureMataPelajaranKategoriSchema } from '$lib/server/db/ensure-mata-pelajaran-kategori';
import { normMapelName } from '$lib/server/dapodik';
import { normalizeKelompokRaporInput } from '$lib/rapor-kelompok';
import {
	canManageKelasMapel,
	resolveKelompokByKey,
	resolveKelompokForKelasId
} from '$lib/server/intrakurikuler-kelompok';
import { managedWaliKelasIdSet } from '$lib/server/kelas-akses';
import { opsiMapelDapodik } from '$lib/server/dapodik-mapel-options';
import { isAdminUser } from '../../../../pengguna/permissions';
import { parseOptionalUrutan, repositionMapelUrutanInKelas } from '$lib/server/mapel-urutan';
import { markRekapKelasStale } from '$lib/server/rekap-nilai';
import { tableDapodikPembelajaran, tableKelas, tableMataPelajaran } from '$lib/server/db/schema.js';
import { pksMapelNames } from '$lib/statics';
import { unflattenFormData } from '$lib/utils';
import { fail } from '@sveltejs/kit';
import { and, eq, inArray } from 'drizzle-orm';

const PKS_MAPEL_NAME_SET = new Set<string>(pksMapelNames);
const JENIS_VALUES = [
	'belum_dipetakan',
	'wajib',
	'pilihan',
	'mulok',
	'kejuruan',
	'pemberdayaan'
] as const;
function isValidJenis(value: string): value is (typeof JENIS_VALUES)[number] {
	return (JENIS_VALUES as readonly string[]).includes(value);
}

export async function load({ parent, locals, url }) {
	await ensureMataPelajaranKategoriSchema();
	const { mapel, user } = await parent();
	const { dapodikMapelList, indukList } = await opsiMapelDapodik(mapel.kelasId, locals.sekolah);

	let selectedGroup = null;
	const sekolahId = locals.sekolah?.id;
	if (sekolahId) {
		const requestedKey = url.searchParams.get('kelompok')?.trim() || null;
		const candidate = requestedKey
			? await resolveKelompokByKey(sekolahId, requestedKey)
			: await resolveKelompokForKelasId(sekolahId, mapel.kelasId);
		if (candidate && candidate.kelasIds.includes(mapel.kelasId)) {
			const manageableIds: number[] = [];
			const manageableNames: string[] = [];
			const managedSet = isAdminUser(user)
				? null
				: await managedWaliKelasIdSet(user, sekolahId, mapel.kelas?.semesterId ?? null);
			for (let i = 0; i < candidate.kelasIds.length; i++) {
				const kId = candidate.kelasIds[i];
				if (
					managedSet === null ||
					managedSet.has(kId) ||
					(user?.type === 'wali_kelas' && Number(user.kelasId) === kId)
				) {
					manageableIds.push(kId);
					manageableNames.push(candidate.kelasNames[i]);
				}
			}
			if (manageableIds.length > 0) {
				selectedGroup = {
					...candidate,
					kelasIds: manageableIds,
					kelasNames: manageableNames
				};
			}
		}
	}

	return {
		meta: { title: `Edit Mata Pelajaran - ${mapel.nama}` },
		kelasAktif: mapel.kelas,
		selectedGroup,
		dapodikMapelList,
		indukList
	};
}

export const actions = {
	async update({ params, request, locals }) {
		const id = Number(params.id);
		if (!Number.isInteger(id)) {
			return fail(400, { fail: 'Data mata pelajaran tidak valid.' });
		}

		const rawFormData = await request.formData();
		const formMapel = unflattenFormData<{
			nama?: string;
			nama_lokal?: string;
			jenis?: string;
			kelompok_rapor?: string;
			kkm?: string;
			kode?: string;
			urutan?: string;
			induk_pembelajaran_id?: string;
		}>(rawFormData);
		const groupKey = String(rawFormData.get('groupKey') ?? '').trim() || null;
		const applyToGroup = rawFormData.get('applyToGroup') === '1';

		const sekolahId = locals.sekolah?.id;
		if (!sekolahId) {
			return fail(400, { fail: 'Pilih sekolah aktif terlebih dahulu.' });
		}

		const [academic, existing] = await Promise.all([
			resolveSekolahAcademicContext(sekolahId),
			db.query.tableMataPelajaran.findFirst({
				where: eq(tableMataPelajaran.id, id),
				with: { kelas: true }
			})
		]);

		if (!locals.user) {
			return fail(401, { fail: 'Silakan login terlebih dahulu.' });
		}
		if (
			!existing ||
			existing.kelas.sekolahId !== sekolahId ||
			(academic.activeSemesterId && existing.kelas.semesterId !== academic.activeSemesterId)
		) {
			return fail(404, { fail: 'Data mata pelajaran tidak ditemukan pada semester aktif.' });
		}

		// Hanya admin/kepala sekolah atau wali kelas pemilik kelas yang boleh mengedit mapel.
		if (!(await canManageKelasMapel(locals.user, existing.kelasId, academic.activeSemesterId))) {
			return fail(403, { fail: 'Anda tidak memiliki izin untuk mengedit di kelas ini.' });
		}

		const kkmValue = formMapel.kkm ? Number(formMapel.kkm) : Number.NaN;
		const kode = formMapel.kode?.toString().trim() ?? '';
		if (Number.isNaN(kkmValue)) {
			return fail(400, { fail: 'KKM tidak valid.' });
		}

		const isPksGroup = PKS_MAPEL_NAME_SET.has(existing.nama);
		const now = new Date().toISOString();
		const kkm = Math.max(0, Math.round(kkmValue));
		const kelompokRapor = normalizeKelompokRaporInput(formMapel.kelompok_rapor);
		const requestedUrutan = parseOptionalUrutan(formMapel.urutan);

		// Logika konsisten dengan modal Tambah: nama tidak terdaftar sebagai
		// pembelajaran Dapodik → Mata Pelajaran Induk wajib dipilih.
		const indukRows = await db
			.select({
				nama: tableDapodikPembelajaran.nama,
				pembelajaranId: tableDapodikPembelajaran.pembelajaranId,
				mataPelajaranId: tableDapodikPembelajaran.mataPelajaranId
			})
			.from(tableDapodikPembelajaran)
			.where(eq(tableDapodikPembelajaran.kelasId, existing.kelasId));
		const terdaftarDiDapodik =
			indukRows.length > 0 &&
			indukRows.some(
				(r) => r.nama === existing.nama || normMapelName(r.nama) === normMapelName(existing.nama)
			);
		let indukBaru: string | null | undefined;
		const indukRaw = formMapel.induk_pembelajaran_id;
		if (indukRaw !== undefined) {
			const v = indukRaw.trim();
			if (v) {
				if (!indukRows.some((r) => r.pembelajaranId === v)) {
					return fail(400, { fail: 'Pembelajaran induk tidak valid untuk kelas ini.' });
				}
				indukBaru = v;
			} else {
				indukBaru = null;
			}
		}
		if (
			indukRows.length > 0 &&
			!terdaftarDiDapodik &&
			(indukBaru === undefined || indukBaru === null)
		) {
			return fail(400, {
				fail: `"${existing.nama}" belum terdaftar sebagai pembelajaran Dapodik — pilih "Mata Pelajaran Induk" agar dapat dikirim sebagai Sub Pembelajaran.`
			});
		}

		// Resolve target kelas list when propagating across parallel classes in group.
		let targetKelasIds = [existing.kelasId];
		if (applyToGroup && groupKey) {
			const group = await resolveKelompokByKey(sekolahId, groupKey);
			if (group && group.kelasIds.includes(existing.kelasId)) {
				const managedSet = isAdminUser(locals.user)
					? null
					: await managedWaliKelasIdSet(locals.user, sekolahId, academic.activeSemesterId);
				const allowed =
					managedSet === null
						? group.kelasIds
						: group.kelasIds.filter(
								(kId) =>
									managedSet.has(kId) ||
									(locals.user?.type === 'wali_kelas' && Number(locals.user.kelasId) === kId)
							);
				if (allowed.includes(existing.kelasId)) {
					targetKelasIds = allowed;
				}
			}
		}

		// Nama pembelajaran induk terpilih di kelas representatif agar bisa dipetakan ke kelas paralel.
		const selectedIndukNama = indukBaru
			? (indukRows.find((r) => r.pembelajaranId === indukBaru)?.nama ?? null)
			: null;

		const allGroupMirrors =
			targetKelasIds.length > 1 && (selectedIndukNama || isPksGroup)
				? await db
						.select({
							kelasId: tableDapodikPembelajaran.kelasId,
							nama: tableDapodikPembelajaran.nama,
							pembelajaranId: tableDapodikPembelajaran.pembelajaranId,
							mataPelajaranId: tableDapodikPembelajaran.mataPelajaranId
						})
						.from(tableDapodikPembelajaran)
						.where(inArray(tableDapodikPembelajaran.kelasId, targetKelasIds))
				: [];

		function resolveIndukForKelas(kId: number): string | null | undefined {
			if (indukBaru === undefined) return undefined;
			if (indukBaru === null) return null;
			if (kId === existing!.kelasId) return indukBaru;
			if (!selectedIndukNama) return undefined;
			const targetNorm = normMapelName(selectedIndukNama);
			const match = allGroupMirrors.find(
				(r) =>
					r.kelasId === kId &&
					(r.nama === selectedIndukNama || normMapelName(r.nama) === targetNorm)
			);
			return match?.pembelajaranId;
		}

		if (isPksGroup) {
			// enforce PKS code for PKS group and update KKM, jenis, and kode across all variants
			const jenisRaw = formMapel.jenis?.toString().toLowerCase() ?? existing.jenis;
			if (!isValidJenis(jenisRaw)) {
				return fail(400, { fail: 'Jenis mata pelajaran tidak valid.' });
			}

			for (const targetKelasId of targetKelasIds) {
				const setPks: Record<string, unknown> = {
					kkm,
					jenis: jenisRaw,
					kode: 'PKS',
					kelompokRapor,
					updatedAt: now
				};
				const mappedInduk = resolveIndukForKelas(targetKelasId);
				if (mappedInduk !== undefined) setPks.dapodikIndukPembelajaranId = mappedInduk;
				await db
					.update(tableMataPelajaran)
					.set(setPks)
					.where(
						and(
							eq(tableMataPelajaran.kelasId, targetKelasId),
							inArray(tableMataPelajaran.nama, pksMapelNames)
						)
					);
			}
			const pksKelasRows = await db
				.select({ id: tableKelas.id, semesterId: tableKelas.semesterId })
				.from(tableKelas)
				.where(and(eq(tableKelas.sekolahId, sekolahId), inArray(tableKelas.id, targetKelasIds)));
			for (const k of pksKelasRows) {
				if (k.semesterId) await markRekapKelasStale(k.id, k.semesterId);
			}

			return {
				message:
					targetKelasIds.length > 1
						? `KKM dan jenis Pendalaman Kitab Suci diperbarui untuk ${targetKelasIds.length} kelas`
						: `KKM dan jenis Pendalaman Kitab Suci diperbarui`
			};
		}

		const nama = formMapel.nama?.toString().trim();
		if (!nama) {
			return fail(400, { fail: 'Nama mata pelajaran wajib diisi.' });
		}

		const jenisRaw = formMapel.jenis?.toString().toLowerCase() ?? '';
		if (!isValidJenis(jenisRaw)) {
			return fail(400, { fail: 'Jenis mata pelajaran tidak valid.' });
		}

		const existingNorm = normMapelName(existing.nama);
		const candidateRows =
			targetKelasIds.length > 1
				? await db.query.tableMataPelajaran.findMany({
						where: and(
							inArray(tableMataPelajaran.kelasId, targetKelasIds),
							eq(tableMataPelajaran.kategori, 'intrakurikuler')
						)
					})
				: [existing];
		const rowsToUpdate = candidateRows.filter(
			(row) => row.id === id || normMapelName(row.nama) === existingNorm
		);

		const allMirrorsForRename =
			nama !== existing.nama && rowsToUpdate.length > 1
				? await db
						.select({
							kelasId: tableDapodikPembelajaran.kelasId,
							nama: tableDapodikPembelajaran.nama,
							pembelajaranId: tableDapodikPembelajaran.pembelajaranId,
							mataPelajaranId: tableDapodikPembelajaran.mataPelajaranId
						})
						.from(tableDapodikPembelajaran)
						.where(inArray(tableDapodikPembelajaran.kelasId, targetKelasIds))
				: indukRows.map((r) => ({ ...r, kelasId: existing.kelasId }));

		let updatedCount = 0;
		for (const row of rowsToUpdate) {
			const updates: Record<string, unknown> = {
				nama,
				namaLokal: formMapel.nama_lokal?.toString().trim() || null,
				jenis: jenisRaw,
				kelompokRapor,
				kkm,
				updatedAt: now
			};
			if (kode) updates.kode = kode;
			const mappedInduk = resolveIndukForKelas(row.kelasId);
			if (mappedInduk !== undefined) updates.dapodikIndukPembelajaranId = mappedInduk;

			if (nama !== row.nama) {
				const mirrorsForRow = allMirrorsForRename.filter((m) => m.kelasId === row.kelasId);
				const mirrorBaru = mirrorsForRow.find(
					(m) =>
						m.mataPelajaranId && (m.nama === nama || normMapelName(m.nama) === normMapelName(nama))
				);
				if (mirrorBaru) {
					updates.dapodikPembelajaranId = mirrorBaru.pembelajaranId;
					updates.dapodikMataPelajaranId = mirrorBaru.mataPelajaranId;
					updates.dapodikIndukPembelajaranId = null;
				} else {
					updates.dapodikPembelajaranId = null;
					updates.dapodikMataPelajaranId = null;
				}
			}

			await db.update(tableMataPelajaran).set(updates).where(eq(tableMataPelajaran.id, row.id));
			if (requestedUrutan != null) {
				await repositionMapelUrutanInKelas(db, row.kelasId, row.id, requestedUrutan);
			}
			updatedCount++;
		}

		if (rowsToUpdate.length > 0) {
			const updatedKelasIds = [...new Set(rowsToUpdate.map((r) => r.kelasId))];
			const kelasRows = await db
				.select({ id: tableKelas.id, semesterId: tableKelas.semesterId })
				.from(tableKelas)
				.where(and(eq(tableKelas.sekolahId, sekolahId), inArray(tableKelas.id, updatedKelasIds)));
			for (const k of kelasRows) {
				if (k.semesterId) await markRekapKelasStale(k.id, k.semesterId);
			}
		}

		return {
			message:
				updatedCount > 1
					? `Data mata pelajaran berhasil diperbarui untuk ${updatedCount} kelas`
					: `Data mata pelajaran berhasil diperbarui`
		};
	}
};
