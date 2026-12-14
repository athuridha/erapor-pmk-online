import { menurutNamaAnggota } from '$lib/urutan-nama';
import { error, redirect } from '@sveltejs/kit';
import { and, asc, eq, inArray } from 'drizzle-orm';
import { PDFDocument } from 'pdf-lib';
import db from '$lib/server/db';
import { resolveSekolahAcademicContext, type AcademicContext } from '$lib/server/db/academic';
import { queryInChunks } from '$lib/server/db/chunk';
import { ensureJurusanSchema } from '$lib/server/db/ensure-jurusan';
import { contentDispositionForFilename } from '$lib/server/http';
import { tablePklKelompok, tablePklNilai, tablePklTujuan } from '$lib/server/db/schema';
import { loadCustomCetak, type CustomCetak } from '$lib/server/cetak/customization';
import { computeRaporAttendance } from '$lib/server/pdf/attendance-utils';
import { suntikCustomCss } from '$lib/server/pdf/generate';
import { renderPDF } from '$lib/server/pdf/pagedpdf';
import { buildRaporPklHtml, type RaporPklPrintData } from '$lib/server/pdf/templates/rapor-pkl';
import { getTutwuriBwDataUri } from '$lib/server/pdf/templates/shared';
import {
	composeAlamat,
	getLogoSrc,
	formatTanggal,
	fallbackTempat,
	requireInteger,
	optionalInteger
} from '$lib/server/pdf/preview-utils';
import { personSignatureDataUrl } from '$lib/server/ttd';
import { canAccessKelas } from '$lib/server/kelas-akses';
import { isAdminUser, isAuthorizedUser } from '../../pengguna/permissions';
import type { RequestHandler } from './$types';

// The PKL tables ship via ensure-ekspansi-modul; pnpm db:push may be pending.
function isTableMissingError(err: unknown) {
	return err instanceof Error && err.message.includes('no such table');
}

function resolveAlamatSekolah(
	sekolah: NonNullable<App.Locals['sekolah']>,
	custom: CustomCetak
): string {
	if (custom.teks.alamat.trim()) return custom.teks.alamat.trim();
	const customParts = [
		custom.teks.alamatJalan,
		custom.teks.desa,
		custom.teks.kecamatan,
		custom.teks.kabupaten,
		custom.teks.provinsi
	]
		.map((part) => part.trim())
		.filter((part) => part.length > 0 && part !== '-');
	if (customParts.length > 0) return customParts.join(', ');
	return composeAlamat(sekolah) || '-';
}

async function loadRaporPklBatch({
	locals,
	url
}: {
	locals: App.Locals;
	url: URL;
}): Promise<{ items: RaporPklPrintData[]; custom: CustomCetak; singleTitle: string }> {
	const sekolah = locals.sekolah;
	if (!sekolah?.id) {
		throw error(404, 'Sekolah tidak ditemukan.');
	}

	const sekolahId = sekolah.id;
	const semuaMode = url.searchParams.get('semua') === '1' && !url.searchParams.get('kelompok');
	const kelompokId = semuaMode
		? null
		: requireInteger('kelompok', url.searchParams.get('kelompok'));
	const kelasFilterId = optionalInteger('kelas_id', url.searchParams.get('kelas_id'));
	const muridOnly = optionalInteger('murid', url.searchParams.get('murid'));
	const bgLogoParam = url.searchParams.get('bg_logo');

	await ensureJurusanSchema();

	const [kelompokRows, academic, custom] = await Promise.all([
		db.query.tablePklKelompok.findMany({
			columns: {
				id: true,
				kelasId: true,
				nama: true,
				skPenugasan: true,
				tanggalMulai: true,
				tanggalSelesai: true,
				lokasi: true
			},
			with: {
				kelas: {
					columns: { nama: true, fase: true, semesterId: true, tahunAjaranId: true },
					with: {
						jurusan: { columns: { kode: true, nama: true } }
					}
				},
				perusahaan: {
					columns: { nama: true, alamat: true, pembimbing: true }
				},
				pembimbing: { columns: { id: true, nama: true, nip: true } },
				anggota: {
					columns: { muridId: true, catatan: true },
					with: { murid: { columns: { nama: true, nis: true, nisn: true } } }
				}
			},
			where: kelompokId
				? and(eq(tablePklKelompok.id, kelompokId), eq(tablePklKelompok.sekolahId, sekolahId))
				: and(
						eq(tablePklKelompok.sekolahId, sekolahId),
						kelasFilterId ? eq(tablePklKelompok.kelasId, kelasFilterId) : undefined
					),
			orderBy: [asc(tablePklKelompok.kelasId), asc(tablePklKelompok.nama)]
		}),
		resolveSekolahAcademicContext(sekolahId),
		loadCustomCetak()
	]);

	let selectedGroups = kelompokRows.filter((row) => {
		if (academic.activeSemesterId && row.kelas?.semesterId !== academic.activeSemesterId) {
			return false;
		}
		return true;
	});

	if (!semuaMode) {
		const single = selectedGroups[0];
		if (!single) {
			throw error(
				kelompokRows.length ? 403 : 404,
				kelompokRows.length
					? 'Kelompok PKL tidak berada pada semester aktif.'
					: 'Kelompok PKL tidak ditemukan.'
			);
		}
		if (
			!isAdminUser(locals.user) &&
			!(await canAccessKelas(locals.user, sekolahId, single.kelasId))
		) {
			throw error(403, 'Anda tidak berwenang mengakses kelompok PKL ini.');
		}
		selectedGroups = [single];
	} else {
		const checked: typeof selectedGroups = [];
		for (const row of selectedGroups) {
			if (isAdminUser(locals.user) || (await canAccessKelas(locals.user, sekolahId, row.kelasId))) {
				if (row.anggota.length > 0) checked.push(row);
			}
		}
		selectedGroups = checked;
		if (!selectedGroups.length) {
			throw error(404, 'Belum ada anggota kelompok PKL untuk dicetak.');
		}
	}

	const groupEntries = selectedGroups.map((kelompok) => {
		const anggota = muridOnly
			? kelompok.anggota.filter((a) => a.muridId === muridOnly)
			: kelompok.anggota.sort(menurutNamaAnggota);
		return { kelompok, anggota };
	});

	if (!semuaMode && !groupEntries[0].anggota.length) {
		throw error(404, 'Murid tidak terdaftar pada kelompok PKL ini.');
	}

	const memberIds = Array.from(
		new Set(groupEntries.flatMap((entry) => entry.anggota.map((a) => a.muridId)))
	);

	const [tujuan, nilaiRows, logoSrc, kepalaTtdImg] = await Promise.all([
		db.query.tablePklTujuan.findMany({
			columns: { id: true, urutan: true, deskripsi: true },
			where: eq(tablePklTujuan.sekolahId, sekolahId),
			orderBy: [asc(tablePklTujuan.urutan), asc(tablePklTujuan.id)]
		}),
		memberIds.length
			? queryInChunks(memberIds, (ids) =>
					db
						.select({
							muridId: tablePklNilai.muridId,
							tujuanId: tablePklNilai.tujuanId,
							nilais: tablePklNilai.nilais,
							predikat: tablePklNilai.predikat,
							catatan: tablePklNilai.catatan
						})
						.from(tablePklNilai)
						.where(and(eq(tablePklNilai.sekolahId, sekolahId), inArray(tablePklNilai.muridId, ids)))
				)
			: Promise.resolve([]),
		getLogoSrc(sekolahId),
		personSignatureDataUrl(sekolah.kepalaSekolah?.id ?? null)
	]);

	const nilaiMap: Record<
		number,
		Record<number, { nilais: string; predikat: string | null; catatan: string | null }>
	> = {};
	for (const row of nilaiRows) {
		(nilaiMap[row.muridId] ??= {})[row.tujuanId] = {
			nilais: row.nilais,
			predikat: row.predikat,
			catatan: row.catatan
		};
	}

	const guruTtdCache = new Map<number, string | null>();
	const uniqueGuruIds = Array.from(
		new Set(
			groupEntries
				.map((e) => e.kelompok.pembimbing?.id)
				.filter((id): id is number => typeof id === 'number' && id > 0)
		)
	);
	await Promise.all(
		uniqueGuruIds.map(async (guruId) => {
			guruTtdCache.set(guruId, await personSignatureDataUrl(guruId));
		})
	);

	const showBgLogo =
		bgLogoParam === '1' || bgLogoParam === 'true'
			? true
			: bgLogoParam === '0' || bgLogoParam === 'false'
				? false
				: custom.teks.tampilkanWatermark;
	const effectiveBgLogo =
		custom.gambar.watermark || custom.gambar.logo || logoSrc || getTutwuriBwDataUri();
	const effectiveTempat = custom.teks.kota.trim() || fallbackTempat(sekolah);

	const items: RaporPklPrintData[] = await Promise.all(
		groupEntries.map(async ({ kelompok, anggota }) =>
			mapKelompokToPrintData({
				sekolah,
				sekolahId,
				academic,
				custom,
				kelompok,
				anggota,
				tujuan,
				nilaiMap,
				guruTtdImg: kelompok.pembimbing?.id
					? (guruTtdCache.get(kelompok.pembimbing.id) ?? null)
					: null,
				kepalaTtdImg,
				showBgLogo,
				effectiveBgLogo,
				effectiveTempat
			})
		)
	);

	const singleTitle = semuaMode
		? 'Semua_Kelompok'
		: items[0].halaman.length === 1
			? items[0].halaman[0].murid.nama || 'murid'
			: items[0].kelompokNama || 'kelompok';

	return { items, custom, singleTitle };
}

/** Bentuk payload cetak Rapor PKL untuk satu kelompok. */
async function mapKelompokToPrintData({
	sekolah,
	sekolahId,
	academic,
	custom,
	kelompok,
	anggota,
	tujuan,
	nilaiMap,
	guruTtdImg,
	kepalaTtdImg,
	showBgLogo,
	effectiveBgLogo,
	effectiveTempat
}: {
	sekolah: NonNullable<App.Locals['sekolah']>;
	sekolahId: number;
	academic: AcademicContext;
	custom: CustomCetak;
	kelompok: {
		id: number;
		nama: string | null;
		skPenugasan: string | null;
		tanggalMulai: string | null;
		tanggalSelesai: string | null;
		lokasi: string | null;
		kelas: {
			nama: string;
			fase: string | null;
			semesterId: number;
			tahunAjaranId: number;
			jurusan: { kode: string; nama: string } | null;
		} | null;
		perusahaan: { nama: string; alamat: string | null; pembimbing: string | null } | null;
		pembimbing: { id: number; nama: string; nip: string | null } | null;
	};
	anggota: Array<{
		muridId: number;
		catatan: string | null;
		murid: { nama: string; nis: string; nisn: string } | null;
	}>;
	tujuan: Array<{ id: number; urutan: number | null; deskripsi: string }>;
	nilaiMap: Record<
		number,
		Record<number, { nilais: string; predikat: string | null; catatan: string | null }>
	>;
	guruTtdImg: string | null;
	kepalaTtdImg: string | null;
	showBgLogo: boolean;
	effectiveBgLogo: string;
	effectiveTempat: string;
}): Promise<RaporPklPrintData> {
	const targetTahunAjaranId = kelompok.kelas?.tahunAjaranId ?? academic.activeTahunAjaranId;
	const targetSemesterId = kelompok.kelas?.semesterId ?? academic.activeSemesterId;
	const activeTa =
		academic.tahunAjaranList.find((ta) => ta.id === targetTahunAjaranId) ??
		academic.tahunAjaranList.find((ta) => ta.id === academic.activeTahunAjaranId) ??
		academic.tahunAjaranList.at(0) ??
		null;
	const activeSemester =
		activeTa?.semester.find((sem) => sem.id === targetSemesterId) ??
		activeTa?.semester.find((sem) => sem.id === academic.activeSemesterId) ??
		activeTa?.semester.at(0) ??
		null;
	const tahunPelajaran = activeTa?.nama?.trim() || '-';
	const semesterLabel = activeSemester?.tipe
		? activeSemester.tipe.charAt(0).toUpperCase() + activeSemester.tipe.slice(1)
		: activeSemester?.nama?.trim() || '-';

	const guruPembimbingNama = kelompok.pembimbing?.nama ?? null;
	const guruPembimbingNip = kelompok.pembimbing?.nip ?? null;
	const kepalaNama = sekolah.kepalaSekolah?.nama ?? null;
	const kepalaNip = sekolah.kepalaSekolah?.nip ?? null;
	const statusKepalaSekolah = sekolah.statusKepalaSekolah ?? 'definitif';

	const kelasNama = kelompok.kelas?.nama ?? null;
	const jurusanNama = kelompok.kelas?.jurusan?.nama ?? null;

	const halaman = await Promise.all(
		anggota.map(async (anggotaMurid) => {
			const muridNilai = nilaiMap[anggotaMurid.muridId] ?? {};
			const nilai = tujuan.map((t) => {
				const found = muridNilai[t.id];
				return {
					urutan: t.urutan ?? 0,
					tujuan: t.deskripsi,
					nilai: found?.nilais ?? null,
					predikat: found?.predikat ?? null,
					deskripsi: found?.catatan ?? null
				};
			});

			const kehadiran =
				activeTa && activeSemester
					? await computeRaporAttendance(
							sekolahId,
							activeTa.id,
							anggotaMurid.muridId,
							activeSemester
						)
					: { sakit: 0, izin: 0, alfa: 0 };

			return {
				murid: {
					nama: anggotaMurid.murid?.nama ?? '',
					nis: anggotaMurid.murid?.nis ?? null,
					nisn: anggotaMurid.murid?.nisn ?? null,
					kelas: kelasNama,
					fase: kelompok.kelas?.fase ?? null,
					jurusan: jurusanNama
				},
				nilai,
				catatan: anggotaMurid.catatan ?? null,
				kehadiran,
				ttdNama: {
					pembimbingPerusahaan: kelompok.perusahaan?.pembimbing ?? null,
					guruPembimbing: guruPembimbingNama,
					guruPembimbingNip,
					kepalaSekolah: kepalaNama,
					kepalaSekolahNip: kepalaNip,
					statusKepalaSekolah
				},
				ttdImg: {
					guruPembimbing: guruTtdImg,
					kepalaSekolah: kepalaTtdImg
				}
			};
		})
	);

	const effectiveTanggal =
		custom.teks.tanggal.trim() ||
		formatTanggal(activeSemester?.tanggalBagiRaport) ||
		formatTanggal(new Date()) ||
		'';

	return {
		sekolah: {
			nama: custom.teks.namaSekolah.trim() || sekolah.nama,
			alamat: resolveAlamatSekolah(sekolah, custom),
			bgLogoSrc: effectiveBgLogo
		},
		periode: {
			tahunPelajaran,
			semester: semesterLabel,
			tanggalMulai: formatTanggal(kelompok.tanggalMulai) || '-',
			tanggalSelesai: formatTanggal(kelompok.tanggalSelesai) || '-'
		},
		kelompokNama: kelompok.nama ?? null,
		skPenugasan: kelompok.skPenugasan ?? null,
		guruPembimbing: guruPembimbingNama,
		tempatPkl: {
			nama: kelompok.perusahaan?.nama ?? '',
			alamat: kelompok.perusahaan?.alamat ?? null,
			lokasi: kelompok.lokasi ?? null,
			pembimbing: kelompok.perusahaan?.pembimbing ?? null
		},
		tempat: effectiveTempat,
		tanggal: effectiveTanggal,
		showBgLogo,
		catatanKaki: custom.teks.catatan.rapor || null,
		halaman
	};
}

async function handle({ locals, url }: { locals: App.Locals; url: URL }) {
	if (!locals.user) {
		throw redirect(303, '/login');
	}

	if (
		!isAuthorizedUser(['input_nilai_pkl'], locals.user) &&
		!isAuthorizedUser(['cetak_dokumen'], locals.user)
	) {
		throw redirect(303, '/forbidden?required=input_nilai_pkl');
	}

	let loaded: { items: RaporPklPrintData[]; custom: CustomCetak; singleTitle: string };
	try {
		loaded = await loadRaporPklBatch({ locals, url });
	} catch (err) {
		if (isTableMissingError(err)) {
			throw error(500, 'Tabel PKL belum tersedia. Jalankan pnpm db:push.');
		}
		throw err;
	}

	let finalPdf: Uint8Array;
	if (loaded.items.length === 1) {
		const html = suntikCustomCss(buildRaporPklHtml(loaded.items[0]), loaded.custom);
		finalPdf = await renderPDF(html);
	} else {
		const merged = await PDFDocument.create();
		for (const item of loaded.items) {
			const html = suntikCustomCss(buildRaporPklHtml(item), loaded.custom);
			const buf = await renderPDF(html);
			const srcDoc = await PDFDocument.load(buf);
			const copied = await merged.copyPages(srcDoc, srcDoc.getPageIndices());
			for (const page of copied) {
				merged.addPage(page);
			}
		}
		finalPdf = await merged.save();
	}

	const filename = `Rapor_PKL_${loaded.singleTitle}.pdf`;

	return new Response(new Blob([finalPdf as BlobPart], { type: 'application/pdf' }), {
		headers: {
			'Content-Disposition': contentDispositionForFilename(filename),
			'Cache-Control': 'no-store, no-cache, must-revalidate'
		}
	});
}

export const GET = (async (event) => handle(event)) satisfies RequestHandler;
export const POST = (async (event) => handle(event)) satisfies RequestHandler;
