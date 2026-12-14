import fs from 'node:fs/promises';
import path from 'node:path';
import db from '$lib/server/db';
import { arsipDir, uploadsDir } from '$lib/server/data-dirs';
import { deleteBlobFileStrict, isBlobUrl } from '$lib/server/blob-storage';
import { tableMurid, tableMuridLampiran, tablePortalRaporPdf } from '$lib/server/db/schema';
import { inArray } from 'drizzle-orm';
import { queryInChunks } from '$lib/server/db/chunk';

function resolveOwnedFile(rootPath: string, storedPath: string): string {
	if (!storedPath || storedPath.includes('\0')) throw new Error('Lokasi berkas tidak valid.');
	const root = path.resolve(rootPath);
	const target = path.resolve(root, storedPath);
	const relative = path.relative(root, target);
	if (
		!relative ||
		relative === '..' ||
		relative.startsWith(`..${path.sep}`) ||
		path.isAbsolute(relative)
	) {
		throw new Error('Lokasi berkas berada di luar folder data murid.');
	}
	return target;
}

async function unlinkIfPresent(target: string): Promise<void> {
	try {
		await fs.unlink(target);
	} catch (cause) {
		if ((cause as NodeJS.ErrnoException).code !== 'ENOENT') throw cause;
	}
}

async function removeStoredFile(
	root: string,
	storedPath: string | null | undefined
): Promise<void> {
	if (!storedPath) return;
	if (isBlobUrl(storedPath)) {
		await deleteBlobFileStrict(storedPath);
		return;
	}
	// Legacy external URLs and inline data URLs are not files owned by this app.
	if (/^(?:https?:|data:)/i.test(storedPath)) return;
	await unlinkIfPresent(resolveOwnedFile(root, storedPath));
}

export async function deleteMuridArchiveFile(storedPath: string): Promise<void> {
	await removeStoredFile(arsipDir(), storedPath);
}

/** Remove the physical files for students before their database rows are deleted. */
export async function deleteMuridFiles(
	students: Array<{ id: number; foto: string | null }>
): Promise<void> {
	if (!students.length) return;
	const ids = [...new Set(students.map((student) => student.id))];
	const deletingIds = new Set(ids);
	const attachments = await queryInChunks(ids, (part) =>
		db.query.tableMuridLampiran.findMany({
			columns: { muridId: true, filePath: true },
			where: inArray(tableMuridLampiran.muridId, part)
		})
	);

	const photoPaths = [
		...new Set(students.map((student) => student.foto).filter(Boolean))
	] as string[];
	const photoReferences = photoPaths.length
		? await queryInChunks(photoPaths, (part) =>
				db.query.tableMurid.findMany({
					columns: { id: true, foto: true },
					where: inArray(tableMurid.foto, part)
				})
			)
		: [];
	const stillUsedPhotos = new Set(
		photoReferences
			.filter((row) => !deletingIds.has(row.id))
			.map((row) => row.foto)
			.filter((value): value is string => Boolean(value))
	);

	const reports = await queryInChunks(ids, (part) =>
		db.query.tablePortalRaporPdf.findMany({
			columns: { blobUrl: true },
			where: inArray(tablePortalRaporPdf.muridId, part)
		})
	);
	for (const report of reports) {
		await deleteBlobFileStrict(report.blobUrl, 'private');
	}
	const archivePaths = new Set(attachments.map((attachment) => attachment.filePath));
	for (const filePath of archivePaths) {
		await removeStoredFile(arsipDir(), filePath);
	}
	const photosToDelete = new Set(
		students
			.map((student) => student.foto)
			.filter((foto): foto is string => typeof foto === 'string' && !stillUsedPhotos.has(foto))
	);
	for (const foto of photosToDelete) {
		await removeStoredFile(uploadsDir(), foto);
	}
	for (const id of ids) {
		await fs.rm(resolveOwnedFile(arsipDir(), `murid-${id}`), { recursive: true, force: true });
	}
}
