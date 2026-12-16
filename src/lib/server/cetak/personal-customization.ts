import { error } from '@sveltejs/kit';
import { eq, sql } from 'drizzle-orm';
import db from '$lib/server/db';
import { tableAppMeta } from '$lib/server/db/schema';
import { deleteBlobFile } from '$lib/server/blob-storage';
import { isAdminUser, isAuthorizedUser } from '../../../routes/pengguna/permissions';
import {
	DOKUMEN_CETAK,
	isCustomCetakBlobUrl,
	loadCustomCetak,
	normalisasiCustomCetak,
	safeRasterSource,
	type CustomCetak,
	type DokumenCetak
} from './customization';

type PrintOwner = { sekolahId: number; userId: number };
export type PersonalImageKind = 'kop' | 'logo' | 'watermark' | 'piagam-1' | 'piagam-2';

function documentText(custom: CustomCetak, doc: DokumenCetak) {
	const { judul, subjudul, kopBaris, catatan, ...shared } = custom.teks;
	return {
		...shared,
		judul: judul[doc],
		subjudul: subjudul[doc],
		kopBaris: kopBaris[doc],
		catatan: catatan[doc]
	};
}

type PersonalOptions = {
	layout?: Partial<CustomCetak['layout']>;
	teks?: Partial<ReturnType<typeof documentText>>;
	style?: Partial<CustomCetak['perDokumen'][DokumenCetak]>;
};

type PersonalPrintRecord = {
	options?: PersonalOptions;
	gambar?: Partial<Record<PersonalImageKind, string>>;
};

export function printDocument(value: unknown): DokumenCetak | undefined {
	return DOKUMEN_CETAK.find((doc) => doc === value);
}

export function personalPrintOwner(locals: App.Locals | undefined): PrintOwner | null {
	const user = locals?.user;
	const sekolahId = locals?.sekolah?.id;
	if (!user || !sekolahId || isAdminUser(user) || !isAuthorizedUser(['cetak_dokumen'], user))
		return null;
	return { sekolahId, userId: user.id };
}

export function requirePrintEditor(locals: App.Locals): PrintOwner | null {
	if (!locals.user) error(401, 'Silakan masuk kembali.');
	if (!locals.sekolah?.id) error(404, 'Sekolah aktif tidak ditemukan.');
	if (isAdminUser(locals.user)) return null;
	const owner = personalPrintOwner(locals);
	if (!owner) error(403, 'Akun ini memerlukan izin Cetak Dokumen.');
	return owner;
}

const preferenceKey = ({ sekolahId, userId }: PrintOwner, doc: DokumenCetak) =>
	`cetak.pribadi.${sekolahId}.${userId}.${doc}`;

function parseRecord(value?: string | null): PersonalPrintRecord {
	if (!value) return {};
	try {
		return (JSON.parse(value) ?? {}) as PersonalPrintRecord;
	} catch {
		return {};
	}
}

export async function loadPersonalPrint(owner: PrintOwner, doc: DokumenCetak) {
	const result = await db.query.tableAppMeta.findFirst({
		columns: { value: true },
		where: eq(tableAppMeta.key, preferenceKey(owner, doc))
	});
	return parseRecord(result?.value);
}

export function applyPersonalPrint(
	shared: CustomCetak,
	doc: DokumenCetak,
	personal: PersonalPrintRecord
): CustomCetak {
	if (!personal.options && !personal.gambar) return shared;
	const { judul, subjudul, kopBaris, catatan, ...teks } = {
		...documentText(shared, doc),
		...personal.options?.teks
	};
	const kop = safeRasterSource(personal.gambar?.kop);
	const logo = safeRasterSource(personal.gambar?.logo);
	const watermark = safeRasterSource(personal.gambar?.watermark);
	return normalisasiCustomCetak({
		layout: { ...shared.layout, ...personal.options?.layout },
		teks: {
			...teks,
			judul: { ...shared.teks.judul, [doc]: judul },
			subjudul: { ...shared.teks.subjudul, [doc]: subjudul },
			kopBaris: { ...shared.teks.kopBaris, [doc]: kopBaris },
			catatan: { ...shared.teks.catatan, [doc]: catatan }
		},
		perDokumen: {
			...shared.perDokumen,
			[doc]: { ...shared.perDokumen[doc], ...personal.options?.style }
		},
		gambar: {
			...shared.gambar,
			kopDokumen: { ...shared.gambar.kopDokumen, ...(kop ? { [doc]: kop } : {}) },
			logoDokumen: { ...shared.gambar.logoDokumen, ...(logo ? { [doc]: logo } : {}) },
			watermarkDokumen: {
				...shared.gambar.watermarkDokumen,
				...(watermark ? { [doc]: watermark } : {})
			},
			...(doc === 'piagam'
				? {
						piagamBg: { '1': personal.gambar?.['piagam-1'], '2': personal.gambar?.['piagam-2'] }
					}
				: {})
		}
	});
}

export async function loadCustomCetakForPrint(locals: App.Locals | undefined, doc: string) {
	const owner = personalPrintOwner(locals);
	const document = printDocument(doc);
	if (!owner || !document) return loadCustomCetak();
	const [school, personal] = await Promise.all([
		loadCustomCetak(),
		loadPersonalPrint(owner, document)
	]);
	return applyPersonalPrint(school, document, personal);
}

function editableOptions(custom: CustomCetak, doc: DokumenCetak) {
	return { layout: custom.layout, teks: documentText(custom, doc), style: custom.perDokumen[doc] };
}

const existingRecord = sql`CASE WHEN json_valid(${tableAppMeta.value}) THEN ${tableAppMeta.value} ELSE '{}' END`;

export async function savePersonalPrint(
	owner: PrintOwner,
	doc: DokumenCetak,
	custom: CustomCetak,
	displayed?: CustomCetak
) {
	const school = await loadCustomCetak();
	const before = editableOptions(
		displayed ?? applyPersonalPrint(school, doc, await loadPersonalPrint(owner, doc)),
		doc
	);
	const edited = editableOptions(custom, doc);
	const inherited = editableOptions(school, doc);
	const initial: Record<string, Record<string, unknown>> = {};
	let next = existingRecord;
	let changed = false;
	for (const group of ['layout', 'teks', 'style'] as const) {
		const start = before[group] as Record<string, unknown>;
		const defaults = inherited[group] as Record<string, unknown>;
		const set: ReturnType<typeof sql>[] = [];
		const clear: ReturnType<typeof sql>[] = [];
		for (const [field, value] of Object.entries(edited[group])) {
			const serialized = JSON.stringify(value);
			if (serialized === JSON.stringify(start[field])) continue;
			changed = true;
			const path = `$.options.${group}.${field}`;
			if (serialized === JSON.stringify(defaults[field])) {
				clear.push(sql`${path}`);
			} else {
				(initial[group] ??= {})[field] = value;
				set.push(sql`${path}, json(${serialized})`);
			}
		}
		if (clear.length) next = sql`json_remove(${next}, ${sql.join(clear, sql`, `)})`;
		if (set.length) next = sql`json_set(${next}, ${sql.join(set, sql`, `)})`;
	}
	if (!changed) return;
	const key = preferenceKey(owner, doc);
	const now = new Date().toISOString();
	await db
		.insert(tableAppMeta)
		.values({ key, value: JSON.stringify({ options: initial }), createdAt: now, updatedAt: now })
		.onConflictDoUpdate({
			target: tableAppMeta.key,
			set: { value: next, updatedAt: now }
		});
}

export async function savePersonalPrintImage(
	owner: PrintOwner,
	doc: DokumenCetak,
	kind: PersonalImageKind,
	source: string | null
) {
	const key = preferenceKey(owner, doc);
	const previous = (await loadPersonalPrint(owner, doc)).gambar?.[kind];
	const property = kind === 'piagam-1' || kind === 'piagam-2' ? null : `${kind}Source`;
	const imagePath = `$.gambar."${kind}"`;
	const stylePath = `$.options.style.${property}`;
	const now = new Date().toISOString();
	const withImage = source
		? sql`json_set(${existingRecord}, ${imagePath}, ${source})`
		: sql`json_remove(${existingRecord}, ${imagePath})`;
	const next = !property
		? withImage
		: source
			? sql`json_set(${withImage}, ${stylePath}, 'custom')`
			: kind === 'kop'
				? sql`json_remove(${withImage}, ${stylePath})`
			: sql`CASE WHEN json_extract(${existingRecord}, ${stylePath}) = 'custom'
			THEN json_remove(${withImage}, ${stylePath}) ELSE ${withImage} END`;
	const initial = {
		gambar: source ? { [kind]: source } : {},
		...(source && property ? { options: { style: { [property]: 'custom' } } } : {})
	};
	await db
		.insert(tableAppMeta)
		.values({ key, value: JSON.stringify(initial), createdAt: now, updatedAt: now })
		.onConflictDoUpdate({ target: tableAppMeta.key, set: { value: next, updatedAt: now } });
	if (previous && previous !== source && isCustomCetakBlobUrl(previous))
		await deleteBlobFile(previous);
}

export async function resetPersonalPrint(owner: PrintOwner, doc: DokumenCetak) {
	const [deleted] = await db
		.delete(tableAppMeta)
		.where(eq(tableAppMeta.key, preferenceKey(owner, doc)))
		.returning({ value: tableAppMeta.value });
	await Promise.all(
		Object.values(parseRecord(deleted?.value).gambar ?? {}).map((file) =>
			file && isCustomCetakBlobUrl(file) ? deleteBlobFile(file) : undefined
		)
	);
}
