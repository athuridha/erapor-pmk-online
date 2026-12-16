import db from '$lib/server/db';
import { resolveSekolahAcademicContext } from '$lib/server/db/academic';
import { ensureAsesmenSumatifSchema } from '$lib/server/db/ensure-asesmen-sumatif';
import { ensureMataPelajaranKategoriSchema } from '$lib/server/db/ensure-mata-pelajaran-kategori';
import { tableAsesmenSumatif, tableMataPelajaran, tableMurid } from '$lib/server/db/schema';
import { getAksesMapelUser } from '$lib/server/mapel-access';
import { relevanMapelUntukMurid } from '$lib/server/mapel-picker';
import { loadKonfigurasiNilai, nilaiSumatifEfektif } from '$lib/server/nilai-sumatif';
import { isAdminUser } from '../../../pengguna/permissions';
import { error } from '@sveltejs/kit';
import { and, eq, inArray } from 'drizzle-orm';

function formatScore(value: number | null | undefined) {
	if (value == null || Number.isNaN(value)) return null;
	return Number.parseFloat(value.toFixed(2));
}

type RingkasanNilai = {
	rataRata: number | null;
	mapelDinilai: number;
	totalMapel: number;
};

type NilaiDetail = {
	no: number;
	mataPelajaranId: number;
	mataPelajaran: string;
	nilaiAkhir: number;
	sudahDinilai: boolean;
};

type DetailStatus = 'empty' | 'not-found' | 'ready';

const defaultRingkasan: RingkasanNilai = {
	rataRata: null,
	mapelDinilai: 0,
	totalMapel: 0
};

export async function load({ parent, url, locals, depends }) {
	depends('app:nilai-akhir-detail');
	const meta: PageMeta = { title: 'Rekapitulasi Nilai Akhir Murid' };
	const { kelasAktif, activeModul, user } = await parent();
	const sekolahId = locals.sekolah?.id ?? null;

	if (!sekolahId) {
		throw error(401, 'Sekolah aktif tidak ditemukan');
	}

	const adminMode = isAdminUser(
		user as { type?: string; operatorLevel?: string | null } | null | undefined
	);
	if (!kelasAktif?.id && !adminMode) {
		throw error(400, 'Pilih kelas aktif terlebih dahulu');
	}

	const muridIdParam = url.searchParams.get('murid_id');
	if (!muridIdParam) {
		return {
			meta,
			status: 'empty' satisfies DetailStatus,
			murid: null,
			daftarNilai: [] as NilaiDetail[],
			ringkasan: defaultRingkasan
		};
	}

	const muridId = Number(muridIdParam);
	if (!Number.isInteger(muridId) || muridId <= 0) {
		return {
			meta,
			status: 'not-found' satisfies DetailStatus,
			murid: null,
			daftarNilai: [] as NilaiDetail[],
			ringkasan: defaultRingkasan
		};
	}

	const activeSemesterId =
		locals.activeSemesterId ?? (await resolveSekolahAcademicContext(sekolahId)).activeSemesterId;

	const murid = await db.query.tableMurid.findFirst({
		columns: { id: true, nama: true, agama: true, kelasId: true },
		where: and(
			eq(tableMurid.id, muridId),
			eq(tableMurid.sekolahId, sekolahId),
			kelasAktif?.id ? eq(tableMurid.kelasId, kelasAktif.id) : undefined,
			activeSemesterId ? eq(tableMurid.semesterId, activeSemesterId) : undefined
		)
	});

	if (!murid) {
		return {
			meta,
			status: 'not-found' satisfies DetailStatus,
			murid: null,
			daftarNilai: [] as NilaiDetail[],
			ringkasan: defaultRingkasan
		};
	}

	const targetKelasId = kelasAktif?.id ?? murid.kelasId;
	if (!targetKelasId) {
		throw error(400, 'Kelas murid tidak ditemukan');
	}

	await ensureMataPelajaranKategoriSchema();

	const rawMapelRecords = await db.query.tableMataPelajaran.findMany({
		columns: {
			id: true,
			nama: true,
			urutan: true,
			pengaturanSts: true,
			bobotSumatifMerdeka: true,
			bobotFormatif: true,
			bobotSumatif: true,
			bobotAs: true
		},
		where: and(
			eq(tableMataPelajaran.kelasId, targetKelasId),
			eq(tableMataPelajaran.kategori, 'intrakurikuler')
		)
	});

	let scopedMapels = rawMapelRecords;
	const maybeUser = user as
		| {
				id?: number;
				type?: string;
				operatorLevel?: string | null;
				pegawaiId?: number | null;
				mataPelajaranId?: number;
		  }
		| null
		| undefined;
	if (activeModul === 'guru' && !isAdminUser(maybeUser) && maybeUser?.id) {
		const userAkses = await getAksesMapelUser(
			{
				id: maybeUser.id,
				pegawaiId: maybeUser.pegawaiId,
				mataPelajaranId: maybeUser.mataPelajaranId
			},
			targetKelasId,
			{ sekolahId, semesterId: activeSemesterId }
		);
		scopedMapels = rawMapelRecords.filter(
			(r) => userAkses.ids.has(r.id) || userAkses.names.has(r.nama.trim().toLowerCase())
		);
	}

	const mapelRecords = relevanMapelUntukMurid(scopedMapels, murid.agama);
	const mapelById = new Map(rawMapelRecords.map((m) => [m.id, m]));
	const konfigurasiSekolah = await loadKonfigurasiNilai(sekolahId);

	const mapelIds = mapelRecords.map((mapel) => mapel.id);

	await ensureAsesmenSumatifSchema();

	const sumatifRecords = mapelIds.length
		? await db.query.tableAsesmenSumatif.findMany({
				columns: {
					mataPelajaranId: true,
					naLingkup: true,
					nilaiUts: true,
					sts: true,
					sas: true,
					nilaiAkhir: true,
					nilaiRevisi: true
				},
				where: and(
					eq(tableAsesmenSumatif.muridId, murid.id),
					inArray(tableAsesmenSumatif.mataPelajaranId, mapelIds)
				)
			})
		: [];

	const nilaiByMapel = new Map<number, { nilaiAkhir: number | null }>();
	for (const record of sumatifRecords) {
		const efektif = nilaiSumatifEfektif(
			record,
			mapelById.get(record.mataPelajaranId),
			konfigurasiSekolah
		).nilaiAkhir;
		nilaiByMapel.set(record.mataPelajaranId, { nilaiAkhir: efektif });
	}

	const daftarNilai: NilaiDetail[] = mapelRecords.map((mapel, index) => {
		const nilai = nilaiByMapel.get(mapel.id)?.nilaiAkhir ?? null;
		const sudahDinilai = nilai != null;
		const skor = sudahDinilai ? nilai : 0;
		return {
			no: index + 1,
			mataPelajaranId: mapel.id,
			mataPelajaran: mapel.nama,
			nilaiAkhir: formatScore(skor) ?? 0,
			sudahDinilai
		};
	});

	const totalMapel = daftarNilai.length;
	const mapelDinilai = daftarNilai.filter((item) => item.sudahDinilai).length;
	const totalNilai = daftarNilai.reduce((sum, item) => sum + item.nilaiAkhir, 0);
	const rataRata = totalMapel ? formatScore(totalNilai / totalMapel) : null;

	const ringkasan: RingkasanNilai = {
		rataRata,
		mapelDinilai,
		totalMapel
	};

	return { meta, status: 'ready' satisfies DetailStatus, murid, daftarNilai, ringkasan };
}
