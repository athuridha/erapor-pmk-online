import db from '$lib/server/db';
import { ensureJurusanSchema } from '$lib/server/db/ensure-jurusan';
import { ensureMataPelajaranKategoriSchema } from '$lib/server/db/ensure-mata-pelajaran-kategori';
import { resolveSekolahAcademicContext } from '$lib/server/db/academic';
import { normMapelName } from '$lib/server/dapodik';
import { groupMapelForRapor, isSmkJenjang, normalizeKelompokRaporInput } from '$lib/rapor-kelompok';
import {
	loadKelompokRaporConfig,
	simpanKelompokRaporConfig
} from '$lib/server/rapor-kelompok-config';
import { buildKelompokKelasList, resolveSelectedKelompok, type KelompokKelas } from '$lib/tingkat';
import { tableKelas, tableMataPelajaran } from '$lib/server/db/schema';
import { pksVariantNames } from '$lib/statics';
import { fail, redirect } from '@sveltejs/kit';
import { and, asc, eq, inArray } from 'drizzle-orm';
import type { Actions, PageServerLoad } from './$types';
import { isAdminUser } from '../../pengguna/permissions';

const PKS_VARIANT_NAME_SET = new Set<string>(pksVariantNames);
const PKS_PARENT_NAME = 'Pendalaman Kitab Suci';

const JENIS_URUTAN = [
	'belum_dipetakan',
	'wajib',
	'pilihan',
	'kejuruan',
	'pemberdayaan',
	'mulok'
] as const;

export type KelompokKelasRapor = KelompokKelas;

export const load: PageServerLoad = async ({ depends, locals, parent, url }) => {
	depends('app:mapel', 'app:urutan-rapor');
	await ensureMataPelajaranKategoriSchema();
	await ensureJurusanSchema();

	const user = locals.user;
	if (!user || !isAdminUser(user)) {
		throw redirect(303, '/forbidden?required=admin');
	}

	const sekolahId = locals.sekolah?.id ?? null;
	const { kelasAktif } = await parent();
	if (!sekolahId) {
		return {
			meta: { title: 'Urutan Mapel Rapor' },
			kelompokList: [] as KelompokKelasRapor[],
			selectedGroupKey: null as string | null,
			selectedGroup: null as KelompokKelasRapor | null,
			mapelList: [],
			isSmk: false
		};
	}

	const academic = await resolveSekolahAcademicContext(sekolahId);
	const daftarKelas = await db.query.tableKelas.findMany({
		columns: { id: true, nama: true, fase: true },
		with: { jurusan: { columns: { id: true, kode: true, nama: true } } },
		where: academic.activeSemesterId
			? and(
					eq(tableKelas.sekolahId, sekolahId),
					eq(tableKelas.semesterId, academic.activeSemesterId)
				)
			: eq(tableKelas.sekolahId, sekolahId),
		orderBy: asc(tableKelas.nama)
	});

	const kelompokList = buildKelompokKelasList(daftarKelas);
	const requestedKey = url.searchParams.get('kelompok')?.trim() || null;
	const requestedKelasId = Number(url.searchParams.get('kelas_id') ?? 0) || null;
	const selectedGroup = resolveSelectedKelompok(kelompokList, {
		requestedKey,
		requestedKelasId,
		activeKelasId: kelasAktif?.id ?? null
	});

	const isSmk = isSmkJenjang(locals.sekolah?.jenjangVariant, locals.sekolah?.jenjangPendidikan);

	const rawMapel = selectedGroup?.kelasIds.length
		? await db.query.tableMataPelajaran.findMany({
				where: and(
					inArray(tableMataPelajaran.kelasId, selectedGroup.kelasIds),
					eq(tableMataPelajaran.kategori, 'intrakurikuler')
				)
			})
		: [];

	// Representative list for this grade+jurusan group (prefer first class in the group,
	// plus any distinct subject names present in parallel classes).
	const sortedRaw = [...rawMapel].sort((a, b) => {
		const aPrimary = a.kelasId === selectedGroup?.kelasIds[0] ? 0 : 1;
		const bPrimary = b.kelasId === selectedGroup?.kelasIds[0] ? 0 : 1;
		return aPrimary - bPrimary || a.id - b.id;
	});

	const seenNormNames = new Set<string>();
	const visibleMapel: typeof rawMapel = [];
	for (const m of sortedRaw) {
		if (PKS_VARIANT_NAME_SET.has(m.nama)) continue;
		const key = normMapelName(m.nama);
		if (seenNormNames.has(key)) continue;
		seenNormNames.add(key);
		visibleMapel.push(m);
	}

	const jenisIndex = (jenis: string | null | undefined) => {
		const idx = JENIS_URUTAN.indexOf((jenis ?? 'wajib') as (typeof JENIS_URUTAN)[number]);
		return idx === -1 ? JENIS_URUTAN.length : idx;
	};

	const sortedBase = [...visibleMapel].sort((a, b) => {
		const ua = a.urutan ?? Number.POSITIVE_INFINITY;
		const ub = b.urutan ?? Number.POSITIVE_INFINITY;
		if (ua !== ub) return ua - ub;
		return (
			jenisIndex(a.jenis) - jenisIndex(b.jenis) || (a.nama ?? '').localeCompare(b.nama ?? '', 'id')
		);
	});

	const grouped = groupMapelForRapor(sortedBase, { isSmk, includeBelumDipetakan: true });
	const kelompokRaporConfig = await loadKelompokRaporConfig(sekolahId);
	const mapelList = grouped.flatMap((section) =>
		section.items.map((entry) => ({
			id: entry.item.id,
			nama: entry.item.namaLokal || entry.item.nama,
			rawNama: entry.item.nama,
			kode: entry.item.kode ?? null,
			jenis: entry.item.jenis,
			kelompokRapor: entry.item.kelompokRapor ?? null,
			urutan: entry.item.urutan ?? null,
			dapodikPembelajaranId: entry.item.dapodikPembelajaranId ?? null,
			dapodikIndukPembelajaranId: entry.item.dapodikIndukPembelajaranId ?? null
		}))
	);

	// Label kelompok yang benar-benar muncul di rapor, dipakai UI pengaturan huruf.
	const labelKelompok = grouped.map((section) => ({
		key: section.key,
		label: section.label,
		letter: section.letter,
		jumlahMapel: section.items.length
	}));

	return {
		meta: { title: 'Urutan Mapel Rapor' },
		kelompokList,
		kelompokRaporConfig,
		labelKelompok,
		selectedGroupKey: selectedGroup?.key ?? null,
		selectedGroup,
		mapelList,
		isSmk
	};
};

export const actions: Actions = {
	/** Simpan urutan & huruf kelompok rapor (format Dapodik). */
	async simpanKelompok({ request, locals }) {
		const user = locals.user;
		const sekolahId = locals.sekolah?.id ?? null;
		if (!user || !isAdminUser(user)) {
			return fail(403, { fail: 'Hanya admin yang dapat mengatur kelompok rapor.' });
		}
		if (!sekolahId) {
			return fail(400, { fail: 'Pilih sekolah aktif terlebih dahulu.' });
		}

		const formData = await request.formData();
		let payload: unknown;
		try {
			payload = JSON.parse(String(formData.get('kelompok') ?? '{}'));
		} catch {
			return fail(400, { fail: 'Format pengaturan kelompok tidak valid.' });
		}

		const config = await simpanKelompokRaporConfig(sekolahId, payload);
		return {
			success: true,
			message: `Pengaturan ${config.entries.length} kelompok disimpan.`,
			kelompokRaporConfig: config
		};
	},

	async simpan({ request, locals }) {
		const user = locals.user;
		const sekolahId = locals.sekolah?.id ?? null;
		if (!user || !isAdminUser(user)) {
			return fail(403, { fail: 'Hanya admin yang dapat mengatur urutan mapel rapor.' });
		}
		if (!sekolahId) {
			return fail(400, { fail: 'Pilih sekolah aktif terlebih dahulu.' });
		}

		await ensureMataPelajaranKategoriSchema();
		const formData = await request.formData();
		const groupKey = String(formData.get('groupKey') ?? '').trim();
		if (!groupKey) {
			return fail(400, { fail: 'Pilih kelompok kelas & jurusan terlebih dahulu.' });
		}

		const applyAll = formData.get('applyAll') === '1';

		const payloadItems: Array<{ rawNama: string; kelompokRapor: string | null }> = [];
		try {
			const parsed = JSON.parse(String(formData.get('items') ?? '[]'));
			if (!Array.isArray(parsed)) {
				return fail(400, { fail: 'Format urutan mapel tidak valid.' });
			}
			const seen = new Set<string>();
			for (const entry of parsed) {
				const rawNama = String((entry as { rawNama?: unknown })?.rawNama ?? '').trim();
				if (!rawNama) continue;
				const norm = normMapelName(rawNama);
				if (seen.has(norm)) continue;
				seen.add(norm);
				const kr = normalizeKelompokRaporInput(
					typeof (entry as { kelompokRapor?: unknown })?.kelompokRapor === 'string'
						? (entry as { kelompokRapor: string }).kelompokRapor
						: null
				);
				payloadItems.push({ rawNama, kelompokRapor: kr });
			}
		} catch {
			return fail(400, { fail: 'Format data urutan tidak valid.' });
		}

		await ensureJurusanSchema();
		const academic = await resolveSekolahAcademicContext(sekolahId);
		const allKelas = await db.query.tableKelas.findMany({
			columns: { id: true, nama: true, fase: true },
			with: { jurusan: { columns: { id: true, kode: true, nama: true } } },
			where: academic.activeSemesterId
				? and(
						eq(tableKelas.sekolahId, sekolahId),
						eq(tableKelas.semesterId, academic.activeSemesterId)
					)
				: eq(tableKelas.sekolahId, sekolahId)
		});
		const kelompokList = buildKelompokKelasList(allKelas);
		const selectedGroup = kelompokList.find((g) => g.key === groupKey);
		if (!selectedGroup) {
			return fail(404, { fail: 'Kelompok kelas & jurusan tidak ditemukan.' });
		}

		const targetKelasIds = applyAll ? allKelas.map((k) => k.id) : selectedGroup.kelasIds;
		if (!targetKelasIds.length) {
			return fail(400, { fail: 'Tidak ada kelas tujuan yang cocok.' });
		}

		const orderByName = new Map<string, { urutan: number; kelompokRapor: string | null }>();
		payloadItems.forEach((item, idx) => {
			orderByName.set(normMapelName(item.rawNama), {
				urutan: idx + 1,
				kelompokRapor: item.kelompokRapor
			});
		});

		const pksParentKey = normMapelName(PKS_PARENT_NAME);
		const now = new Date().toISOString();

		await db.transaction(async (tx) => {
			const rows = await tx.query.tableMataPelajaran.findMany({
				columns: { id: true, nama: true },
				where: and(
					inArray(tableMataPelajaran.kelasId, targetKelasIds),
					eq(tableMataPelajaran.kategori, 'intrakurikuler')
				)
			});

			for (const row of rows) {
				let key = normMapelName(row.nama);
				if (PKS_VARIANT_NAME_SET.has(row.nama)) key = pksParentKey;

				const match = orderByName.get(key);
				if (!match) continue;
				await tx
					.update(tableMataPelajaran)
					.set({
						urutan: match.urutan,
						kelompokRapor: match.kelompokRapor,
						updatedAt: now
					})
					.where(eq(tableMataPelajaran.id, row.id));
			}
		});

		return {
			success: applyAll
				? 'Urutan & kelompok mapel rapor berhasil disimpan untuk seluruh kelas.'
				: `Urutan & kelompok mapel rapor untuk ${selectedGroup.label} (${selectedGroup.kelasNames.join(', ')}) berhasil disimpan.`
		};
	}
};
