const EOCD_SIGNATURE = 0x06054b50;
const CENTRAL_DIRECTORY_SIGNATURE = 0x02014b50;
const MAX_ZIP_COMMENT_BYTES = 0xffff;

/** Reject ZIP archives whose declared uncompressed XLSX contents exceed the cap. */
export function assertXlsxExpandedSize(input: ArrayBuffer | Uint8Array, maxBytes: number): void {
	const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	const minEocdOffset = Math.max(0, bytes.byteLength - 22 - MAX_ZIP_COMMENT_BYTES);
	let eocdOffset = -1;
	for (let offset = bytes.byteLength - 22; offset >= minEocdOffset; offset -= 1) {
		if (
			view.getUint32(offset, true) === EOCD_SIGNATURE &&
			offset + 22 + view.getUint16(offset + 20, true) === bytes.byteLength
		) {
			eocdOffset = offset;
			break;
		}
	}
	if (eocdOffset < 0) throw new Error('Berkas Excel tidak valid.');

	const entryCount = view.getUint16(eocdOffset + 10, true);
	const centralDirectoryBytes = view.getUint32(eocdOffset + 12, true);
	const centralDirectoryOffset = view.getUint32(eocdOffset + 16, true);
	if (
		entryCount === 0xffff ||
		centralDirectoryBytes === 0xffffffff ||
		centralDirectoryOffset === 0xffffffff ||
		centralDirectoryOffset + centralDirectoryBytes > eocdOffset
	) {
		throw new Error('Berkas Excel tidak valid atau memakai format ZIP yang tidak didukung.');
	}

	let offset = centralDirectoryOffset;
	let expandedBytes = 0;
	for (let index = 0; index < entryCount; index += 1) {
		if (offset + 46 > eocdOffset || view.getUint32(offset, true) !== CENTRAL_DIRECTORY_SIGNATURE) {
			throw new Error('Berkas Excel tidak valid.');
		}
		const uncompressedBytes = view.getUint32(offset + 24, true);
		const filenameBytes = view.getUint16(offset + 28, true);
		const extraBytes = view.getUint16(offset + 30, true);
		const commentBytes = view.getUint16(offset + 32, true);
		if (uncompressedBytes === 0xffffffff) {
			throw new Error('Berkas Excel terlalu besar atau memakai format ZIP yang tidak didukung.');
		}
		expandedBytes += uncompressedBytes;
		if (expandedBytes > maxBytes) {
			const limitError = new Error(
				'Workbook uncompressed size exceeds the configured import limit.'
			);
			limitError.name = 'WorkbookLimitError';
			throw limitError;
		}
		offset += 46 + filenameBytes + extraBytes + commentBytes;
	}
	if (offset > centralDirectoryOffset + centralDirectoryBytes) {
		throw new Error('Berkas Excel tidak valid.');
	}
}
