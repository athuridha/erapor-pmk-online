export type WorkbookImportLimits = {
	maxRows?: number;
	maxColumns?: number;
	maxCells?: number;
	maxUncompressedBytes?: number;
};

export async function readBufferToAoA(
	buffer: ArrayBuffer | Buffer,
	limits?: WorkbookImportLimits
): Promise<Array<Array<string | number>>> {
	const mod = (await import('./excel.js')) as {
		readBufferToAoA: (
			b: ArrayBuffer | Buffer,
			limits?: WorkbookImportLimits
		) => Promise<Array<Array<string | number>>>;
	};
	return mod.readBufferToAoA(buffer, limits);
}

export async function writeAoaToBuffer(rows: Array<Array<unknown>>): Promise<Buffer> {
	const mod = (await import('./excel.js')) as {
		writeAoaToBuffer: (rows: Array<Array<unknown>>) => Promise<Buffer>;
	};
	return mod.writeAoaToBuffer(rows);
}
