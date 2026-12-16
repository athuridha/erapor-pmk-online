import { PDFDocument } from 'pdf-lib';
import { mkdtemp, writeFile, readFile, unlink, rm } from 'node:fs/promises';
import { tmpdir, availableParallelism } from 'node:os';
import { join } from 'node:path';
import { renderPDF, renderSimplePDF } from './pagedpdf';
import { renderCoverHTML } from './templates/cover';
import { renderRaporHTML } from './templates/rapor';
import { renderBiodataHTML } from './templates/biodata';
import { renderPiagamHTML } from './templates/piagam';
import { renderJurnalMengajarHTML } from './templates/jurnal-mengajar';
import { renderBukuTamuHTML } from './templates/buku-tamu';
import { renderBukuIndukHTML } from './templates/buku-induk';
import { renderDaftarHadirRaporHTML } from './templates/daftar-hadir-rapor';
import { renderTranskripNilaiHTML } from './templates/transkrip-nilai';
import {
	renderRaporProgramUnggulanHTML,
	type RaporProgramUnggulanPrintData
} from './templates/rapor-program-unggulan';
import {
	customCss,
	DOKUMEN_CETAK,
	resolveWatermark,
	terapkanCustom,
	type CustomCetak,
	type DokumenCetak
} from '$lib/server/cetak/customization';
import { loadCustomCetakForPrint } from '$lib/server/cetak/personal-customization';

export type DocumentType =
	| 'cover'
	| 'rapor'
	| 'daftar-hadir-rapor'
	| 'biodata'
	| 'piagam'
	| 'jurnal-mengajar'
	| 'buku-tamu'
	| 'buku-induk'
	| 'transkrip-nilai'
	| 'rapor-program-unggulan';

export function renderHTML(
	docType: DocumentType,
	data: Record<string, unknown>,
	template?: '1' | '2'
): string {
	switch (docType) {
		case 'cover':
			return renderCoverHTML(data as never);
		case 'rapor':
			return renderRaporHTML(data as never);
		case 'biodata':
			return renderBiodataHTML(data as never);
		case 'piagam':
			return renderPiagamHTML(data as never, template ?? '1');
		case 'jurnal-mengajar':
			return renderJurnalMengajarHTML(data as never);
		case 'buku-tamu':
			return renderBukuTamuHTML(data as never);
		case 'buku-induk':
			return renderBukuIndukHTML(data as never);
		case 'daftar-hadir-rapor':
			return renderDaftarHadirRaporHTML(data as never);
		case 'transkrip-nilai':
			return renderTranskripNilaiHTML(data as never);
		case 'rapor-program-unggulan':
			return renderRaporProgramUnggulanHTML(data.items as RaporProgramUnggulanPrintData[]);
		default:
			throw new Error(`Unknown document type: ${docType}`);
	}
}

/** Sisipkan CSS kustomisasi (jarak/layout) ke dalam HTML dokumen. */
export function suntikCustomCss(html: string, custom: CustomCetak, docType?: string): string {
	const style =
		docType && Object.hasOwn(custom.perDokumen, docType)
			? custom.perDokumen[docType as DokumenCetak]
			: undefined;
	const watermark =
		style?.watermarkMode === 'page' && docType !== 'piagam'
			? '<meta name="print-watermark" content="page">'
			: '';
	const settings = `${watermark}<style id="cetak-custom">${customCss(custom, docType)}</style>`;
	if (html.includes('</head>')) return html.replace('</head>', `${settings}</head>`);
	return `${settings}${html}`;
}

/**
 * Render HTML dokumen sambil menerapkan kustomisasi cetak (teks, gambar,
 * dan jarak/layout).
 */
export function renderHTMLWithCustom(
	docType: DocumentType,
	data: Record<string, unknown>,
	template: '1' | '2' | undefined,
	custom: CustomCetak,
	options: { explicitDraft?: boolean } = {}
): string {
	if (docType === 'rapor-program-unggulan') {
		const items = (data.items as Array<Record<string, unknown>>).map((item) =>
			terapkanCustom(item, custom, docType, options)
		);
		return suntikCustomCss(renderHTML(docType, { items }, template), custom, docType);
	}
	const dokumen = (DOKUMEN_CETAK as readonly string[]).includes(docType)
		? (docType as DokumenCetak)
		: null;
	const merged = dokumen
		? terapkanCustom(data, custom, dokumen, options)
		: (() => {
				const hasil: Record<string, unknown> = {
					...data,
					custom: {
						...custom,
						docType,
						judul: '',
						subjudul: '',
						catatan: '',
						tampilkanWatermark: custom.teks.tampilkanWatermark
					}
				};
				if (data.sekolah && typeof data.sekolah === 'object') {
					const overrideSekolah = { ...(data.sekolah as Record<string, unknown>) };
					if (custom.gambar.logo) {
						overrideSekolah.logoSrc = custom.gambar.logo;
						overrideSekolah.logoUrl = custom.gambar.logo;
					}
					overrideSekolah.bgLogoSrc = resolveWatermark(custom, overrideSekolah);
					hasil.sekolah = overrideSekolah;
				}
				if (custom.teks.tampilkanWatermark === false) {
					hasil.showBgLogo = false;
				}
				return hasil;
			})();
	return suntikCustomCss(renderHTML(docType, merged, template), custom, docType);
}

export async function generatePDF(
	docType: DocumentType,
	data: Record<string, unknown>,
	template?: '1' | '2',
	options: { locals?: App.Locals; custom?: CustomCetak; explicitDraft?: boolean } = {}
): Promise<Uint8Array> {
	const custom = options.custom ?? (await loadCustomCetakForPrint(options.locals, docType));
	const html = renderHTMLWithCustom(docType, data, template, custom, options);
	// Program reports have explicit page breaks. Native Chromium can print all
	// participants in one pass without PagedJS cloning each student's tables.
	return docType === 'rapor-program-unggulan' ? renderSimplePDF(html) : renderPDF(html);
}

type BulkItem = {
	docType: DocumentType;
	data: Record<string, unknown>;
	template?: '1' | '2';
};

/** Jumlah worker concurrent untuk generate PDF individual. */
const CONCURRENCY = Math.min(availableParallelism() || 4, 8);

/** Tulis tiap PDF student ke temp file, return array path file. */
async function generateAllPDFs(
	items: BulkItem[],
	tmpDir: string,
	settings: ReadonlyMap<DocumentType, CustomCetak>
): Promise<string[]> {
	const filePaths: string[] = new Array(items.length);
	let index = 0;

	async function worker(): Promise<void> {
		while (index < items.length) {
			const i = index++;
			const item = items[i];
			const pdf = await generatePDF(item.docType, item.data, item.template, {
				custom: settings.get(item.docType)
			});
			const filePath = join(tmpDir, `${i}.pdf`);
			await writeFile(filePath, pdf);
			filePaths[i] = filePath;
		}
	}

	const poolSize = Math.min(CONCURRENCY, items.length);
	const workers = Array.from({ length: poolSize }, () => worker());
	await Promise.all(workers);
	return filePaths;
}

/** Merge 2 file PDF menjadi 1 file output, lalu hapus file sumber. */
async function mergeTwoPDFs(aPath: string, bPath: string, outPath: string): Promise<void> {
	const [aBuf, bBuf] = await Promise.all([readFile(aPath), readFile(bPath)]);
	const merged = await PDFDocument.create();
	for (const buf of [aBuf, bBuf]) {
		const pdf = await PDFDocument.load(buf);
		const pages = await merged.copyPages(pdf, pdf.getPageIndices());
		for (const page of pages) merged.addPage(page);
	}
	await writeFile(outPath, await merged.save());
	await Promise.all([unlink(aPath), unlink(bPath)]);
}

export async function generateBulkPDF(items: BulkItem[], locals?: App.Locals): Promise<Uint8Array> {
	if (!items.length) throw new Error('No items to generate PDF for.');
	if (items.length === 1)
		return generatePDF(items[0].docType, items[0].data, items[0].template, { locals });
	const types = [...new Set(items.map((item) => item.docType))];
	const settings = new Map(
		await Promise.all(
			types.map(async (type) => [type, await loadCustomCetakForPrint(locals, type)] as const)
		)
	);

	const tmpDir = await mkdtemp(join(tmpdir(), 'erapor-pmk-bulk-'));

	try {
		let batch = await generateAllPDFs(items, tmpDir, settings);

		// Binary merge tree — each round merges pairs into new files, deleting originals.
		// Peak memory: only 2 PDFs loaded at a time per merge operation.
		// Use a global counter so filenames are unique across all rounds, preventing
		// a round-2 output from colliding with a round-1 input that hasn't been consumed yet.
		let mergeId = 0;
		while (batch.length > 1) {
			const next: string[] = [];
			const pairs: [string, string][] = [];

			for (let i = 0; i < batch.length; i += 2) {
				if (i + 1 < batch.length) {
					pairs.push([batch[i], batch[i + 1]]);
				} else {
					next.push(batch[i]);
				}
			}

			const mergedPaths = await Promise.all(
				pairs.map(([a, b]) => {
					const out = join(tmpDir, `m_${mergeId++}.pdf`);
					return mergeTwoPDFs(a, b, out).then(() => out);
				})
			);

			// The unpaired file is the last student and must stay after all pairs.
			batch = [...mergedPaths, ...next];
		}

		return await readFile(batch[0]);
	} finally {
		await rm(tmpDir, { recursive: true, force: true });
	}
}
