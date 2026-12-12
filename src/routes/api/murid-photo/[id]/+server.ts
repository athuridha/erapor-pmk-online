import { muridPhotoSrc } from '$lib/server/murid-photo';
import fs from 'node:fs/promises';
import path from 'node:path';
import { error } from '@sveltejs/kit';
import db from '$lib/server/db/index.js';
import { tableMurid } from '$lib/server/db/schema.js';
import { uploadsDir } from '$lib/server/data-dirs';
import {
	deleteBlobFile,
	shouldStoreInBlob,
	isBlobUrl,
	readBlobFile,
	uploadBlobFile
} from '$lib/server/blob-storage';
import { and, eq } from 'drizzle-orm';
import { canAccessKelas, managedWaliKelasIdSet } from '$lib/server/kelas-akses';
import { isAdminUser } from '../../../pengguna/permissions';

async function bolehUbahFoto(
	user: App.Locals['user'],
	murid: { sekolahId: number; kelasId: number; semesterId: number; belumAdaKelas: boolean }
) {
	if (!user) return false;
	if (isAdminUser(user)) return true;
	if (murid.belumAdaKelas || !murid.kelasId) return false;
	const waliSet = await managedWaliKelasIdSet(user, murid.sekolahId, murid.semesterId);
	return waliSet.has(murid.kelasId);
}

function contentTypeFor(filename: string) {
	if (filename.endsWith('.png')) return 'image/png';
	return 'image/jpeg';
}

function slugifyName(name: string) {
	if (!name) return 'murid';
	const cleaned = name
		.normalize('NFKD')
		.replace(/[\u0300-\u036f]/g, '')
		.replace(/[^\p{L}\p{N}\s-]/gu, '')
		.trim()
		.replace(/\s+/g, '-')
		.toLowerCase();
	return cleaned.substring(0, 80) || 'murid';
}

async function generateUniqueFilename(
	dbInstance: typeof db,
	base: string,
	ext: string,
	dir: string
) {
	let filename = `${base}${ext}`;
	let counter = 1;

	do {
		try {
			await fs.access(path.join(dir, filename));
			filename = `${base}-${counter}${ext}`;
			counter++;
		} catch {
			break;
		}
	} while (counter < 1000);

	return filename;
}

export async function GET({
	params,
	locals
}: {
	params: Record<string, string>;
	locals: App.Locals;
}) {
	if (!locals.user) throw error(401, 'Unauthorized');
	const id = +params.id;
	if (!id) throw error(400, 'Invalid id');

	const sekolahId = locals.sekolah?.id;
	if (!sekolahId) throw error(401, 'Unauthorized');

	const murid = await db.query.tableMurid.findFirst({
		where: and(eq(tableMurid.id, id), eq(tableMurid.sekolahId, sekolahId)),
		columns: { foto: true, kelasId: true }
	});
	if (!murid || !murid.foto) throw error(404, 'Not found');
	if (
		!isAdminUser(locals.user) &&
		(!murid.kelasId || !(await canAccessKelas(locals.user, sekolahId, murid.kelasId)))
	) {
		throw error(404, 'Not found');
	}

	if (isBlobUrl(murid.foto)) {
		const blob = await readBlobFile(murid.foto);
		if (!blob) throw error(404, 'Not found');
		return new Response(new Uint8Array(blob.data), {
			headers: {
				'Content-Type': blob.contentType || contentTypeFor(murid.foto),
				'Cache-Control': 'private, no-cache',
				'X-Content-Type-Options': 'nosniff'
			}
		});
	}

	try {
		const dir = await fs.realpath(uploadsDir());
		const filePath = await fs.realpath(path.resolve(dir, murid.foto));
		const relative = path.relative(dir, filePath);
		if (
			!relative ||
			relative === '..' ||
			relative.startsWith(`..${path.sep}`) ||
			path.isAbsolute(relative)
		) {
			throw error(404, 'Not found');
		}
		const data = await fs.readFile(filePath);
		return new Response(Buffer.from(data), {
			headers: {
				'Content-Type': contentTypeFor(murid.foto),
				'Cache-Control': 'private, no-store',
				'X-Content-Type-Options': 'nosniff'
			}
		});
	} catch {
		throw error(404, 'Not found');
	}
}

export async function DELETE({
	params,
	locals
}: {
	params: Record<string, string>;
	locals: App.Locals;
}) {
	const id = +params.id;
	if (!id) return new Response(JSON.stringify({ message: 'Invalid id' }), { status: 400 });

	const murid = await db.query.tableMurid.findFirst({
		where: eq(tableMurid.id, id),
		columns: { foto: true, sekolahId: true, kelasId: true, semesterId: true, belumAdaKelas: true }
	});
	if (!murid) return new Response(JSON.stringify({ message: 'Not found' }), { status: 404 });

	// ensure sekolah ownership
	const sekolahId = locals.sekolah?.id;
	if (!sekolahId || murid.sekolahId !== sekolahId)
		return new Response(JSON.stringify({ message: 'Unauthorized' }), { status: 401 });
	if (!(await bolehUbahFoto(locals.user, murid))) {
		return error(403, 'Tidak memiliki izin mengubah foto murid.');
	}

	const dir = uploadsDir();
	if (murid.foto) {
		if (isBlobUrl(murid.foto)) {
			await deleteBlobFile(murid.foto);
		} else {
			try {
				const resolvedPath = path.resolve(dir, murid.foto);
				if (!resolvedPath.startsWith(path.resolve(dir) + path.sep)) {
					return new Response(JSON.stringify({ message: 'Invalid path' }), { status: 403 });
				}
				await fs.unlink(resolvedPath);
			} catch {
				// ignore
			}
		}
		await db.update(tableMurid).set({ foto: null }).where(eq(tableMurid.id, id));
	}
	return new Response(JSON.stringify({ message: 'OK' }), {
		headers: { 'Content-Type': 'application/json' }
	});
}

export async function POST({
	params,
	request,
	locals
}: {
	params: Record<string, string>;
	request: Request;
	locals: App.Locals;
}) {
	const id = +params.id;
	if (!id) return new Response(JSON.stringify({ message: 'Invalid id' }), { status: 400 });

	const murid = await db.query.tableMurid.findFirst({
		where: eq(tableMurid.id, id),
		columns: {
			id: true,
			nama: true,
			foto: true,
			sekolahId: true,
			kelasId: true,
			semesterId: true,
			belumAdaKelas: true
		}
	});
	if (!murid) return new Response(JSON.stringify({ message: 'Murid not found' }), { status: 404 });

	// ensure sekolah ownership
	const sekolahId = locals.sekolah?.id;
	if (!sekolahId || murid.sekolahId !== sekolahId)
		return new Response(JSON.stringify({ message: 'Unauthorized' }), { status: 401 });
	if (!(await bolehUbahFoto(locals.user, murid))) {
		return error(403, 'Tidak memiliki izin mengubah foto murid.');
	}

	const formData = await request.formData();
	const uploadedFile = formData.get('foto') as File | null;

	if (!uploadedFile || uploadedFile.size === 0) {
		return new Response(JSON.stringify({ message: 'No file provided' }), { status: 400 });
	}

	const allowed = ['image/png', 'image/jpeg'];
	if (!allowed.includes(uploadedFile.type)) {
		return new Response(
			JSON.stringify({ message: 'Format file tidak didukung; hanya JPG dan PNG yang diizinkan' }),
			{ status: 400 }
		);
	}

	if (uploadedFile.size > 500 * 1024) {
		return new Response(
			JSON.stringify({ message: 'Ukuran file foto tidak boleh lebih dari 500KB' }),
			{ status: 400 }
		);
	}

	try {
		const buffer = Buffer.from(await uploadedFile.arrayBuffer());
		const ext = uploadedFile.type === 'image/png' ? '.png' : '.jpg';
		const base = slugifyName(murid.nama || `murid-${murid.id}`);

		if (shouldStoreInBlob('private')) {
			const uploaded = await uploadBlobFile(
				`murid-photo/${base}-${murid.id}${ext}`,
				buffer,
				uploadedFile.type,
				{ access: 'private', addRandomSuffix: true }
			);
			await db
				.update(tableMurid)
				.set({ foto: uploaded.url })
				.where(eq(tableMurid.id, id))
				.catch(async (cause) => {
					await deleteBlobFile(uploaded.url);
					throw cause;
				});
			if (murid.foto && murid.foto !== uploaded.url) {
				if (isBlobUrl(murid.foto)) {
					await deleteBlobFile(murid.foto);
				} else {
					try {
						const dir = uploadsDir();
						const resolvedPath = path.resolve(dir, murid.foto);
						if (resolvedPath.startsWith(path.resolve(dir) + path.sep)) {
							await fs.unlink(resolvedPath);
						}
					} catch {
						// ignore
					}
				}
			}
			return new Response(
				JSON.stringify({
					foto: muridPhotoSrc(id, uploaded.url),
					message: 'Foto berhasil diperbarui'
				}),
				{
					headers: { 'Content-Type': 'application/json' }
				}
			);
		}

		const dir = uploadsDir();
		await fs.mkdir(dir, { recursive: true });
		const filename = await generateUniqueFilename(db, base, ext, dir);
		const filePath = path.join(dir, filename);

		// Remove old file if exists and different
		if (murid.foto && murid.foto !== filename) {
			if (isBlobUrl(murid.foto)) {
				await deleteBlobFile(murid.foto);
			} else {
				try {
					const resolvedPath = path.resolve(dir, murid.foto);
					if (!resolvedPath.startsWith(path.resolve(dir) + path.sep)) {
						return new Response(JSON.stringify({ message: 'Invalid path' }), { status: 403 });
					}
					await fs.unlink(resolvedPath);
				} catch {
					// ignore
				}
			}
		}

		await fs.writeFile(filePath, buffer, { mode: 0o644 });
		await db.update(tableMurid).set({ foto: filename }).where(eq(tableMurid.id, id));

		return new Response(JSON.stringify({ foto: filename, message: 'Foto berhasil diperbarui' }), {
			headers: { 'Content-Type': 'application/json' }
		});
	} catch (err) {
		console.error('Upload error:', err);
		return new Response(JSON.stringify({ message: 'Gagal upload foto' }), { status: 500 });
	}
}
