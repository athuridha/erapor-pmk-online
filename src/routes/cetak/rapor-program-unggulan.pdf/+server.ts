import { error } from '@sveltejs/kit';
import { and, asc, eq, inArray } from 'drizzle-orm';
import type { RequestHandler } from './$types';
import db from '$lib/server/db';
import { resolveSekolahAcademicContext } from '$lib/server/db/academic';
import { ensureProgramUnggulanSchema } from '$lib/server/db/ensure-program-unggulan';
import {
	tableProgramUnggulan,
	tableProgramUnggulanMateri,
	tableProgramUnggulanNilai
} from '$lib/server/db/schema';
import { loadCustomCetak } from '$lib/server/cetak/customization';
import { suntikCustomCss } from '$lib/server/pdf/generate';
import { renderPDF } from '$lib/server/pdf/pagedpdf';
import {
	composeAlamat,
	fallbackTempat,
	formatTanggal,
	getLogoSrc,
	optionalInteger
} from '$lib/server/pdf/preview-utils';
import {
	renderRaporProgramUnggulanHTML,
	type RaporProgramUnggulanPrintData
} from '$lib/server/pdf/templates/rapor-program-unggulan';
import { personSignatureDataUrl } from '$lib/server/ttd';
import { buildUrl } from '$lib/server/pdf/request-params';
import { managedWaliKelasIdSet } from '$lib/server/kelas-akses';
import {
	DEFAULT_TELEPON_PROGRAM_UNGGULAN,
	DEFAULT_YAYASAN_PROGRAM_UNGGULAN,
	hitungRingkasanProgramUnggulan
} from '$lib/program-unggulan';
import { isAssignedGuruProgram } from '$lib/server/program-unggulan';
import { isAdminUser } from '../../pengguna/permissions';

function parseIdList(raw: string | null): number[] {
	const ids: number[] = [];
	for (const part of (raw ?? '').split(',')) {
		const id = Number(part.trim());
		if (Number.isInteger(id) && id > 0 && !ids.includes(id)) ids.push(id);
	}
	return ids;
}

async function handle({ locals, url }: { locals: App.Locals; url: URL }) {
	if (!locals.user) {
		throw error(401, 'Silakan login terlebih dahulu.');
	}
	const sekolah = locals.sekolah;
	if (!sekolah?.id) {
		throw error(404, 'Sekolah tidak ditemukan.');
	}

	await ensureProgramUnggulanSchema();

	const sekolahId = sekolah.id;
	const academic = await resolveSekolahAcademicContext(sekolahId);
	const activeSemesterId = locals.activeSemesterId ?? academic.activeSemesterId;
	if (!activeSemesterId) {
		throw error(400, 'Semester aktif belum ditentukan.');
	}

	const admin = isAdminUser(locals.user);
	const waliSet = admin
		? new Set<number>()
		: await managedWaliKelasIdSet(locals.user, sekolahId, activeSemesterId);

	const programIdsParam = parseIdList(url.searchParams.get('program'));
	const semuaMode = url.searchParams.get('semua') === '1' && programIdsParam.length === 0;
	const muridOnly = optionalInteger('murid', url.searchParams.get('murid'));
	const kelasFilterId = optionalInteger('kelas_id', url.searchParams.get('kelas_id'));
	const bgLogoParam = url.searchParams.get('bg_logo');
	const downloadFlag = url.searchParams.get('download') === '1';

	if (!semuaMode && programIdsParam.length === 0) {
		throw error(400, 'Parameter "?program=" wajib diisi dengan ID Program Unggulan.');
	}

	const programRows = await db.query.tableProgramUnggulan.findMany({
		where: and(
			eq(tableProgramUnggulan.sekolahId, sekolahId),
			eq(tableProgramUnggulan.semesterId, activeSemesterId),
			programIdsParam.length > 0 ? inArray(tableProgramUnggulan.id, programIdsParam) : undefined
		),
		with: {
			guru: { columns: { id: true, nama: true, nip: true } },
			materi: {
				columns: { id: true, urutan: true, judul: true, subMateri: true },
				orderBy: [asc(tableProgramUnggulanMateri.urutan), asc(tableProgramUnggulanMateri.id)]
			},
			peserta: {
				columns: { id: true, muridId: true, deskripsi: true },
				with: {
					murid: {
						columns: { id: true, nama: true, nis: true, nisn: true, kelasId: true },
						with: { kelas: { columns: { id: true, nama: true } } }
					}
				}
			}
		},
		orderBy: [asc(tableProgramUnggulan.nama), asc(tableProgramUnggulan.id)]
	});

	if (!programRows.length) {
		throw error(404, 'Program Unggulan tidak ditemukan pada semester aktif.');
	}

	const allowedProgramRows = programRows.filter((prog) => {
		if (admin || isAssignedGuruProgram(locals.user, prog)) return true;
		return prog.peserta.some((p) => p.murid?.kelasId != null && waliSet.has(p.murid.kelasId));
	});

	if (!allowedProgramRows.length) {
		throw error(403, 'Anda tidak memiliki izin mencetak Program Unggulan ini.');
	}

	const nilaiRows = await db.query.tableProgramUnggulanNilai.findMany({
		columns: { programId: true, muridId: true, materiId: true, nilai: true },
		where: and(
			eq(tableProgramUnggulanNilai.sekolahId, sekolahId),
			inArray(
				tableProgramUnggulanNilai.programId,
				allowedProgramRows.map((p) => p.id)
			)
		)
	});

	const nilaiLookup = new Map<string, Map<number, number>>();
	for (const n of nilaiRows) {
		const key = `${n.programId}:${n.muridId}`;
		let inner = nilaiLookup.get(key);
		if (!inner) {
			inner = new Map<number, number>();
			nilaiLookup.set(key, inner);
		}
		inner.set(n.materiId, n.nilai);
	}

	// Resolve semester & tahun ajaran labels + report date.
	let tahunPelajaran = '';
	let semesterLabel = '';
	let tanggalBagiRaportRaw: string | null = null;
	for (const ta of academic.tahunAjaranList) {
		const foundSem = ta.semester.find((s) => s.id === activeSemesterId);
		if (foundSem) {
			tahunPelajaran = ta.nama;
			semesterLabel =
				foundSem.tipe === 'ganjil'
					? '1 (Ganjil)'
					: foundSem.tipe === 'genap'
						? '2 (Genap)'
						: foundSem.nama;
			tanggalBagiRaportRaw = foundSem.tanggalBagiRaport ?? null;
			break;
		}
	}

	const [custom, kepalaTtd] = await Promise.all([
		loadCustomCetak(),
		personSignatureDataUrl(sekolah.kepalaSekolah?.id ?? sekolah.kepalaSekolahId ?? null)
	]);

	const guruIds = [
		...new Set(
			allowedProgramRows.map((p) => p.guruPegawaiId).filter((id): id is number => id != null)
		)
	];
	const guruTtdMap = new Map<number, string | null>();
	for (const gid of guruIds) {
		guruTtdMap.set(gid, await personSignatureDataUrl(gid));
	}

	const baseLogoSrc = custom.gambar.logo || (await getLogoSrc(sekolah.id));
	const bgLogoSrc = custom.gambar.watermark || baseLogoSrc;
	const showBgLogo =
		custom.teks.tampilkanWatermark === false
			? false
			: bgLogoParam === '0'
				? false
				: bgLogoParam === '1'
					? true
					: true;
	const tanggalCetak = tanggalBagiRaportRaw
		? formatTanggal(tanggalBagiRaportRaw)
		: formatTanggal(new Date());
	const alamatSekolah = custom.teks.alamat.trim() || composeAlamat(sekolah) || '';

	const printItems: RaporProgramUnggulanPrintData[] = [];

	for (const prog of allowedProgramRows) {
		const canPrintAllStudentsInProgram = admin || isAssignedGuruProgram(locals.user, prog);
		const pesertaRows = prog.peserta
			.filter((p) => {
				if (!p.murid) return false;
				if (!canPrintAllStudentsInProgram) {
					if (p.murid.kelasId == null || !waliSet.has(p.murid.kelasId)) return false;
				}
				if (muridOnly && p.muridId !== muridOnly) return false;
				if (
					kelasFilterId &&
					!isAssignedGuruProgram(locals.user, prog) &&
					p.murid.kelasId !== kelasFilterId
				) {
					return false;
				}
				return true;
			})
			.sort((a, b) => {
				const kCmp = (a.murid?.kelas?.nama ?? '').localeCompare(b.murid?.kelas?.nama ?? '', 'id');
				if (kCmp !== 0) return kCmp;
				return (a.murid?.nama ?? '').localeCompare(b.murid?.nama ?? '', 'id');
			});

		for (const peserta of pesertaRows) {
			const murid = peserta.murid!;
			const scoresMap = nilaiLookup.get(`${prog.id}:${murid.id}`) ?? new Map<number, number>();
			const ringkasan = hitungRingkasanProgramUnggulan(
				prog.materi,
				scoresMap,
				prog.batasA,
				prog.batasB
			);
			const deskripsiFinal = peserta.deskripsi?.trim() || ringkasan.deskripsiOtomatis || '-';

			printItems.push({
				sekolah: {
					nama: sekolah.nama,
					namaYayasan: prog.namaYayasan?.trim() || DEFAULT_YAYASAN_PROGRAM_UNGGULAN,
					alamat: alamatSekolah,
					telepon: prog.telepon?.trim() || DEFAULT_TELEPON_PROGRAM_UNGGULAN,
					website: sekolah.website ?? null,
					email: sekolah.email ?? null,
					logoSrc: custom.teks.tampilkanLogo === false ? null : baseLogoSrc,
					bgLogoSrc
				},
				showBgLogo,
				program: {
					nama: prog.nama,
					judul: prog.judul,
					standarKompetensi: prog.standarKompetensi,
					labelKolomMateri: prog.labelKolomMateri || 'Materi Pokok',
					labelJabatanGuru: prog.labelJabatanGuru ?? null
				},
				periode: {
					tahunPelajaran: tahunPelajaran || '-',
					semester: semesterLabel || '-'
				},
				murid: {
					nama: murid.nama,
					nis: murid.nis ?? '',
					nisn: murid.nisn ?? '',
					kelas: murid.kelas?.nama ?? '-'
				},
				materi: prog.materi.map((m, idx) => ({
					judul: m.judul,
					subMateri: m.subMateri,
					predikat: ringkasan.perMateri[idx]?.predikat ?? '-'
				})),
				nilaiKompetensi: {
					predikat: ringkasan.predikat ?? '-',
					deskripsi: deskripsiFinal
				},
				ttd: {
					tempat: fallbackTempat(sekolah),
					tanggal: tanggalCetak
				},
				kepalaSekolah: {
					nama: sekolah.kepalaSekolah?.nama ?? '',
					nip: sekolah.kepalaSekolah?.nip ?? null,
					statusKepalaSekolah: sekolah.statusKepalaSekolah,
					tandaTangan: kepalaTtd
				},
				guru: {
					nama: prog.guru?.nama ?? '',
					nip: prog.guru?.nip ?? null,
					tandaTangan: prog.guruPegawaiId ? (guruTtdMap.get(prog.guruPegawaiId) ?? null) : null
				}
			});
		}
	}

	if (!printItems.length) {
		throw error(404, 'Belum ada peserta yang dapat dicetak untuk Program Unggulan ini.');
	}

	const rawHtml = renderRaporProgramUnggulanHTML(printItems);
	const html = suntikCustomCss(rawHtml, custom, 'rapor-program-unggulan');
	const pdfBuffer = await renderPDF(html);

	const safeSlug = (text: string) => text.trim().replace(/[^a-zA-Z0-9._-]+/g, '_') || 'Program';
	const suffix =
		printItems.length === 1
			? `${safeSlug(printItems[0].program.nama)}_${safeSlug(printItems[0].murid.nama)}`
			: allowedProgramRows.length === 1
				? `${safeSlug(allowedProgramRows[0].nama)}_${printItems.length}murid`
				: `Semua_${printItems.length}murid`;
	const filename = `Rapor_Program_Unggulan_${suffix}.pdf`;

	return new Response(new Blob([pdfBuffer as BlobPart], { type: 'application/pdf' }), {
		headers: {
			'Content-Disposition': `${downloadFlag ? 'attachment' : 'inline'}; filename="${filename}"`,
			'Cache-Control': 'no-store, no-cache, must-revalidate'
		}
	});
}

export const GET = (async (event) => handle(event)) satisfies RequestHandler;
export const POST = (async (event) => {
	const url = await buildUrl(event.request, event.url);
	return handle({ locals: event.locals, url });
}) satisfies RequestHandler;
