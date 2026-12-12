import db from '$lib/server/db';
import { getAcademicRequestContext, resolveSekolahAcademicContext } from '$lib/server/db/academic';
import {
	tableAuthUser,
	tableAuthUserMataPelajaran,
	tableKelas,
	tableMataPelajaran
} from '$lib/server/db/schema';
import { pksMapelNames, pksParentName } from '$lib/statics';
import { and, eq, inArray, or, type SQL } from 'drizzle-orm';

// Pusat cek akses mapel untuk akun tipe "user" (guru mapel).
// Aturan:
// 1. ID mapel yang di-assign (auth_user_mata_pelajaran + legacy kolom).
// 2. Nama mapel yang di-assign (lintas kelas/semester, nama normalized sama).
// 3. Keluarga nama agama/PKS: varian di-assign → membuka nama induknya.
// 4. Sub pembelajaran: child (dapodikIndukPembelajaranId) yang terikat ke
//    pembelajaran induk milik guru (kelas sama) otomatis ikut diakses —
//    ID dan namanya (nama ikut agar pindah kelas tetap jalan).

/** Cek apakah user perlu difilter hanya ke mapel yang di-assign.
 *  - admin & kepala_sekolah → bebas melihat semua mapel.
 *  - guru & wali_kelas → hanya melihat mapel yang diampunya. */
export function needsMapelFilter(
	user:
		| { type?: string; id?: number; kelasId?: number | null; ownKelasIds?: number[] | null }
		| null
		| undefined,
	_selectedKelasId?: number | null | undefined
): boolean {
	if (!user?.id) return false;
	if (user.type === 'admin' || user.type === 'kepala_sekolah') {
		return false;
	}
	return true;
}

type MapelInti = { id: number; kelasId: number; nama: string | null };

function norm(value: string | null | undefined) {
	return (value ?? '').trim().toLowerCase();
}

const FAMILIES: Array<{ members: string[]; parent: string }> = [
	{ members: pksMapelNames.map(norm), parent: norm(pksParentName) }
];

function familyParentName(nama: string | null | undefined): string | null {
	const n = norm(nama);
	for (const family of FAMILIES) {
		if (family.members.includes(n) && n !== family.parent) {
			return family.parent;
		}
	}
	return null;
}

export type AksesMapel = {
	ids: Set<number>;
	/** Nama normalized (trim+lowercase) untuk perbandingan di sisi aplikasi. */
	names: Set<string>;
	/** Nama asli (hanya trim) untuk dipakai di query SQL (inArray dsb). */
	rawNames: Set<string>;
};

export async function getAksesMapelUser(
	user: {
		id: number;
		pegawaiId?: number | null;
		mataPelajaranId?: number | null;
	},
	targetKelasId?: number | null,
	opts?: { sekolahId?: number | null; semesterId?: number | null }
): Promise<AksesMapel> {
	const reqCtx = getAcademicRequestContext();
	const effectiveSekolahId =
		opts?.sekolahId && opts.sekolahId > 0 ? opts.sekolahId : (reqCtx?.sekolahId ?? null);
	let effectiveSemesterId =
		opts?.semesterId != null && opts.semesterId > 0 ? opts.semesterId : null;
	if (!effectiveSemesterId && effectiveSekolahId) {
		if (reqCtx && reqCtx.sekolahId === effectiveSekolahId && reqCtx.semesterId != null) {
			effectiveSemesterId = reqCtx.semesterId;
		} else {
			effectiveSemesterId = (await resolveSekolahAcademicContext(effectiveSekolahId))
				.activeSemesterId;
		}
	} else if (!effectiveSemesterId) {
		effectiveSemesterId = reqCtx?.semesterId ?? null;
	}

	const ids = new Set<number>();
	if (user.mataPelajaranId) ids.add(user.mataPelajaranId);

	// 1. Ambil dari auth_user_mata_pelajaran
	const assigned = await db.query.tableAuthUserMataPelajaran.findMany({
		columns: { mataPelajaranId: true },
		where: eq(tableAuthUserMataPelajaran.authUserId, user.id)
	});
	for (const row of assigned) ids.add(row.mataPelajaranId);

	// 2. Ambil dari tableMataPelajaran berdasarkan pengampuId (pegawaiId), dibatasi sekolah/semester aktif
	let pegawaiId = user.pegawaiId;
	if (pegawaiId == null) {
		const uRow = await db.query.tableAuthUser.findFirst({
			columns: { pegawaiId: true },
			where: eq(tableAuthUser.id, user.id)
		});
		pegawaiId = uRow?.pegawaiId ?? null;
	}

	if (pegawaiId) {
		const pengampuConditions = [eq(tableMataPelajaran.pengampuId, pegawaiId)];
		if (effectiveSekolahId) pengampuConditions.push(eq(tableKelas.sekolahId, effectiveSekolahId));
		if (effectiveSemesterId)
			pengampuConditions.push(eq(tableKelas.semesterId, effectiveSemesterId));
		const byPengampu = await db
			.select({ id: tableMataPelajaran.id })
			.from(tableMataPelajaran)
			.innerJoin(tableKelas, eq(tableMataPelajaran.kelasId, tableKelas.id))
			.where(and(...pengampuConditions));
		for (const row of byPengampu) ids.add(row.id);
	}

	if (!ids.size) return { ids, names: new Set(), rawNames: new Set() };

	// When targetKelasId is null (e.g. PDF journal export across classes), scope
	// tableMataPelajaran strictly to the active school/semester so IDs and names
	// from other semesters do not leak.
	const intiConditions = [inArray(tableMataPelajaran.id, Array.from(ids))];
	if (targetKelasId != null) {
		intiConditions.push(eq(tableMataPelajaran.kelasId, targetKelasId));
	} else {
		if (effectiveSekolahId) intiConditions.push(eq(tableKelas.sekolahId, effectiveSekolahId));
		if (effectiveSemesterId) intiConditions.push(eq(tableKelas.semesterId, effectiveSemesterId));
	}
	const intiRows = await db
		.select({
			id: tableMataPelajaran.id,
			kelasId: tableMataPelajaran.kelasId,
			nama: tableMataPelajaran.nama,
			dapodikPembelajaranId: tableMataPelajaran.dapodikPembelajaranId
		})
		.from(tableMataPelajaran)
		.innerJoin(tableKelas, eq(tableMataPelajaran.kelasId, tableKelas.id))
		.where(and(...intiConditions));

	// Keep assignment IDs and names scoped to the requested class or academic context.
	if (targetKelasId != null || effectiveSemesterId) {
		ids.clear();
		for (const row of intiRows) ids.add(row.id);
	}

	const names = new Set<string>();
	const rawNames = new Set<string>();
	for (const row of intiRows) {
		names.add(norm(row.nama));
		rawNames.add((row.nama ?? '').trim());
		const parent = familyParentName(row.nama);
		if (parent) names.add(parent);
	}

	// Sub pembelajaran: child terikat ke pembelajaran induk milik guru.
	// When targetKelasId is given, only expand sub-mapel for that kelas so
	// names from other kelas don't leak into the filter.
	const subParents =
		targetKelasId != null
			? intiRows.filter((row) => row.dapodikPembelajaranId && row.kelasId === targetKelasId)
			: intiRows.filter((row) => row.dapodikPembelajaranId);
	const pasangan = subParents.map((row): SQL =>
		and(
			eq(tableMataPelajaran.kelasId, row.kelasId),
			eq(tableMataPelajaran.dapodikIndukPembelajaranId, row.dapodikPembelajaranId!)
		)!
	);
	if (pasangan.length) {
		const subs = await db.query.tableMataPelajaran.findMany({
			columns: { id: true, nama: true },
			where: or(...pasangan)
		});
		for (const sub of subs) {
			ids.add(sub.id);
			names.add(norm(sub.nama));
			rawNames.add((sub.nama ?? '').trim());
		}
	}

	return { ids, names, rawNames };
}

export async function bolehAksesMapel(
	user: { id: number; pegawaiId?: number | null; mataPelajaranId?: number | null },
	mapel: Pick<MapelInti, 'id' | 'nama'> & { kelasId?: number },
	opts?: { sekolahId?: number | null; semesterId?: number | null }
): Promise<boolean> {
	if (mapel.kelasId == null) return false;
	const akses = await getAksesMapelUser(user, mapel.kelasId ?? null, opts);
	return akses.ids.has(mapel.id) || akses.names.has(norm(mapel.nama));
}
