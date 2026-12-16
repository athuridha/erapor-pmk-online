type PrintRequest = { url: string; body?: string };

async function requestPdf({ url, body }: PrintRequest) {
	const response = await fetch(
		url,
		body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body } : {}
	);
	if (response.redirected && new URL(response.url).pathname === '/login') {
		throw new Error('Sesi berakhir. Masuk kembali untuk mengunduh PDF.');
	}
	if (!response.ok || !response.headers.get('content-type')?.includes('application/pdf')) {
		const detail = await response.json().catch(() => null);
		if (response.status === 504) {
			throw new Error(
				'Pembuatan PDF terlalu lama. Pilih satu kelas atau satu program lalu coba lagi.'
			);
		}
		throw new Error(detail?.message || 'PDF gagal dibuat. Silakan coba lagi.');
	}
	const blob = await response.blob();
	if ((await blob.slice(0, 5).text()) !== '%PDF-') throw new Error('Berkas PDF tidak valid.');
	return blob;
}

// Keep independent server requests small and merge in the exact order shown to the user.
export async function downloadPdfParts(
	parts: PrintRequest[],
	progress: (part: number, count: number) => void
) {
	if (!parts.length) throw new Error('Tidak ada dokumen yang dapat diunduh.');
	if (parts.length === 1) return requestPdf(parts[0]);

	const { PDFDocument } = await import('pdf-lib');
	const merged = await PDFDocument.create();
	for (const [index, part] of parts.entries()) {
		progress(index + 1, parts.length);
		const blob = await requestPdf(part);
		const source = await PDFDocument.load(await blob.arrayBuffer());
		const pages = await merged.copyPages(source, source.getPageIndices());
		for (const page of pages) merged.addPage(page);
	}
	return new Blob([(await merged.save()) as BlobPart], { type: 'application/pdf' });
}
