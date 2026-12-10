import type { RequestHandler } from './$types';
import { error } from '@sveltejs/kit';
import { and, asc, eq, inArray } from 'drizzle-orm';
import db from '$lib/server/db';
import { resolveSekolahAcademicContext } from '$lib/server/db/academic';
import { queryInChunks } from '$lib/server/db/chunk';
import { ensureJurusanSchema } from '$lib/server/db/ensure-jurusan';
import { tableKelas, tableMurid, tableSekolah } from '$lib/server/db/schema';
import { managedWaliKelasIdSet } from '$lib/server/kelas-akses';
import { generatePDF } from '$lib/server/pdf/generate';
import {
	composeAlamat,
	fallbackTempat,
	formatTanggal,
	getLogoDinasSrc,
	getLogoSrc
} from '$lib/server/pdf/preview-utils';
import { buildUrl } from '$lib/server/pdf/request-params';
import type {
	DaftarHadirKelasSheet,
	DaftarHadirRaporPrintData
} from '$lib/server/pdf/templates/daftar-hadir-rapor';
import { muridAktifDiKelas } from '$lib/server/route-utils';
import { personSignatureDataUrl } from '$lib/server/ttd';
import { getKopSuratLines } from '$lib/statics';
import { cookieNames } from '$lib/utils';
import { isAdminUser, isAuthorizedUser } from '../../pengguna/permissions';

function formatHariTanggal(value: string): string {
	if (!value) return '';
	const date = new Date(value);
	if (Number.isNaN(date.getTime())) return '';
	return new Intl.DateTimeFormat('id-ID', {
		weekday: 'long',
		day: 'numeric',
		month: 'long',
		year: 'numeric'
	}).format(date);
}

async function handle({
	locals,
	url,
	cookies
}: {
	locals: App.Locals;
	url: URL;
	cookies: Parameters<RequestHandler>[0]['cookies'];
}) {
	const user = locals.user;
	if (!user) {
		throw error(401, 'Silakan login terlebih dahulu.');
	}
	if (!isAuthorizedUser(['cetak_dokumen'], user)) {
		throw error(403, 'Anda tidak memiliki izin mencetak dokumen.');
	}
	const sekolahId = locals.sekolah?.id ?? null;
	if (!sekolahId) {
		throw error(401, 'Sekolah aktif tidak ditemukan.');
	}

	await ensureJurusanSchema();

	const academicContext = await resolveSekolahAcademicContext(sekolahId);
	const activeSemesterId = locals.activeSemesterId ?? academicContext.activeSemesterId;

	const kelasParam =
		url.searchParams.get('kelas_id') ?? cookies.get(cookieNames.ACTIVE_KELAS_ID) ?? null;
	const admin = isAdminUser(user);
	const isSemuaKelas = admin && (!kelasParam || kelasParam === 'semua');

	let targetKelasId: number | null = null;
	if (!isSemuaKelas) {
		if (admin) {
			const parsed = Number(kelasParam);
			if (!Number.isInteger(parsed) || parsed <= 0) {
				throw error(400, 'Pilih kelas terlebih dahulu.');
			}
			targetKelasId = parsed;
		} else {
			const waliSet = await managedWaliKelasIdSet(user, sekolahId, activeSemesterId);
			if (waliSet.size === 0) {
				throw error(
					403,
					'Hanya wali kelas atau admin yang dapat mencetak daftar hadir pengambilan rapor.'
				);
			}
			const parsed = Number(kelasParam);
			targetKelasId = Number.isInteger(parsed) && parsed > 0 ? parsed : [...waliSet][0];
			if (!waliSet.has(targetKelasId)) {
				throw error(403, 'Anda hanya dapat mencetak daftar hadir untuk kelas perwalian Anda.');
			}
		}
	}

	const periode = url.searchParams.get('periode') === 'rts' ? 'rts' : 'ras';
	const tanggalParam = url.searchParams.get('tanggal')?.trim() || '';
	const isiNamaOrangTua = url.searchParams.get('isi_ortu') === '1';
	const showBgLogo = url.searchParams.get('bg_logo') !== '0';
	const isDownload = url.searchParams.get('download') === '1';

	const [sekolah, kelasRows] = await Promise.all([
		db.query.tableSekolah.findFirst({
			columns: {
				id: true,
				nama: true,
				npsn: true,
				jenjangVariant: true,
				naungan: true,
				website: true,
				email: true,
				lokasiTandaTangan: true,
				statusKepalaSekolah: true
			},
			with: {
				alamat: true,
				kepalaSekolah: { columns: { id: true, nama: true, nip: true } }
			},
			where: eq(tableSekolah.id, sekolahId)
		}),
		db.query.tableKelas.findMany({
			where: and(
				eq(tableKelas.sekolahId, sekolahId),
				activeSemesterId ? eq(tableKelas.semesterId, activeSemesterId) : undefined,
				targetKelasId != null ? eq(tableKelas.id, targetKelasId) : undefined
			),
			with: {
				jurusan: { columns: { nama: true } },
				waliKelas: { columns: { id: true, nama: true, nip: true } },
				semester: { columns: { nama: true, tanggalBagiRaport: true } },
				tahunAjaran: { columns: { nama: true } }
			},
			orderBy: [asc(tableKelas.nama)]
		})
	]);

	if (!sekolah) {
		throw error(404, 'Data sekolah tidak ditemukan.');
	}
	if (!kelasRows.length) {
		throw error(404, 'Kelas tidak ditemukan pada semester aktif.');
	}

	const kelasIds = kelasRows.map((k) => k.id);
	const muridRows = await queryInChunks(kelasIds, (ids) =>
		db.query.tableMurid.findMany({
			columns: {
				id: true,
				kelasId: true,
				nama: true,
				nis: true,
				nisn: true
			},
			where: and(
				eq(tableMurid.sekolahId, sekolahId),
				inArray(tableMurid.kelasId, ids),
				activeSemesterId ? eq(tableMurid.semesterId, activeSemesterId) : undefined,
				muridAktifDiKelas()
			),
			with: {
				ayah: { columns: { nama: true } },
				ibu: { columns: { nama: true } },
				wali: { columns: { nama: true } }
			},
			orderBy: [asc(tableMurid.nama)]
		})
	);

	const muridByKelas = new Map<number, typeof muridRows>();
	for (const m of muridRows) {
		const list = muridByKelas.get(m.kelasId) ?? [];
		list.push(m);
		muridByKelas.set(m.kelasId, list);
	}

	const waliIds = [
		...new Set(kelasRows.map((k) => k.waliKelas?.id).filter((id): id is number => Boolean(id)))
	];
	const [logoSrc, logoDinasUrl, kepsekTtd, ...waliTtds] = await Promise.all([
		getLogoSrc(sekolahId),
		getLogoDinasSrc(sekolahId),
		personSignatureDataUrl(sekolah.kepalaSekolah?.id ?? null),
		...waliIds.map(async (id) => [id, await personSignatureDataUrl(id)] as const)
	]);
	const waliTtdById = new Map<number, string | null>(waliTtds);

	const rawTanggal = tanggalParam || kelasRows[0]?.semester?.tanggalBagiRaport || '';
	const hariTanggal = formatHariTanggal(rawTanggal);
	const tanggalTtd = rawTanggal ? formatTanggal(rawTanggal) : '';

	const sheets: DaftarHadirKelasSheet[] = kelasRows.map((kelas) => {
		const daftar = muridByKelas.get(kelas.id) ?? [];
		return {
			kelasId: kelas.id,
			kelasNama: kelas.nama,
			jurusanNama: kelas.jurusan?.nama ?? null,
			semesterNama: kelas.semester?.nama ?? '',
			tahunAjaranNama: kelas.tahunAjaran?.nama ?? '',
			waliKelas: {
				nama: kelas.waliKelas?.nama ?? null,
				nip: kelas.waliKelas?.nip ?? null,
				tandaTangan: kelas.waliKelas?.id ? (waliTtdById.get(kelas.waliKelas.id) ?? null) : null
			},
			murid: daftar.map((m, idx) => ({
				no: idx + 1,
				nisn: m.nisn || '',
				nis: m.nis || '',
				nama: m.nama,
				namaOrangTua: m.ayah?.nama?.trim() || m.ibu?.nama?.trim() || m.wali?.nama?.trim() || ''
			}))
		};
	});

	const sekolahMeta = {
		lokasiTandaTangan: sekolah.lokasiTandaTangan,
		alamat: sekolah.alamat
	} as NonNullable<App.Locals['sekolah']>;

	const printData: DaftarHadirRaporPrintData = {
		sekolah: {
			nama: sekolah.nama,
			npsn: sekolah.npsn,
			alamatRingkas: composeAlamat(sekolahMeta),
			website: sekolah.website,
			email: sekolah.email,
			tempat: fallbackTempat(sekolahMeta),
			logoSrc,
			logoDinasUrl,
			bgLogoSrc: showBgLogo ? logoSrc : null,
			kopLines: getKopSuratLines({
				jenjangVariant: sekolah.jenjangVariant ?? null,
				naungan: sekolah.naungan ?? null,
				kabupaten: sekolah.alamat?.kabupaten ?? '',
				provinsi: sekolah.alamat?.provinsi ?? null
			}),
			statusKepalaSekolah: sekolah.statusKepalaSekolah ?? 'definitif',
			kepalaSekolah: {
				nama: sekolah.kepalaSekolah?.nama ?? null,
				nip: sekolah.kepalaSekolah?.nip ?? null,
				tandaTangan: kepsekTtd
			}
		},
		periode,
		hariTanggal,
		tanggalTtd,
		isiNamaOrangTua,
		showBgLogo,
		sheets
	};

	const pdfBuffer = await generatePDF(
		'daftar-hadir-rapor',
		printData as unknown as Record<string, unknown>
	);

	const safeKelas =
		!isSemuaKelas && kelasRows[0]
			? kelasRows[0].nama.trim().replace(/[^a-zA-Z0-9._-]+/g, '_') || 'kelas'
			: 'Semua_Kelas';
	const filename = `Daftar_Hadir_Pengambilan_Rapor_${safeKelas}.pdf`;

	return new Response(new Blob([pdfBuffer as BlobPart], { type: 'application/pdf' }), {
		headers: {
			'Content-Type': 'application/pdf',
			'Content-Disposition': `${isDownload ? 'attachment' : 'inline'}; filename="${filename}"`,
			'Cache-Control': 'no-store, no-cache, must-revalidate'
		}
	});
}

export const GET = (async (event) => handle(event)) satisfies RequestHandler;

export const POST = (async (event) => {
	const url = await buildUrl(event.request, event.url);
	return handle({ locals: event.locals, url, cookies: event.cookies });
}) satisfies RequestHandler;
