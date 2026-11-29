export type RaporGroupMeta = {
	key: string;
	label: string;
	order: number;
};

export type GroupedRaporItem<T> = {
	item: T;
	nomor: string;
	isSubItem: boolean;
};

export type GroupedRaporSection<T> = {
	key: string;
	letter: string;
	label: string;
	order: number;
	items: GroupedRaporItem<T>[];
};

export function isSmkJenjang(
	jenjangVariant?: string | null,
	jenjangPendidikan?: string | null
): boolean {
	return /\b(smk|mak|kejuruan)\b/i.test(`${jenjangVariant ?? ''} ${jenjangPendidikan ?? ''}`);
}

export function normalizeKelompokRaporInput(value?: string | null): string | null {
	const cleaned = value?.trim() ?? '';
	return cleaned.length > 0 ? cleaned.slice(0, 120) : null;
}

/**
 * Resolve the display group key, uppercase label, and canonical order for a
 * subject in both `/intrakurikuler` and the PDF rapor table.
 */
export function resolveRaporGroupMeta(
	input: { jenis?: string | null; kelompokRapor?: string | null },
	isSmk: boolean
): RaporGroupMeta {
	const custom = normalizeKelompokRaporInput(input.kelompokRapor);
	const normCustom =
		custom
			?.toLowerCase()
			.replace(/^kelompok\s+/i, '')
			.trim() ?? '';

	const jenisCandidate =
		normCustom === 'umum' ||
		normCustom === 'mata pelajaran umum' ||
		normCustom === 'wajib' ||
		normCustom === 'mata pelajaran wajib'
			? 'wajib'
			: normCustom === 'kejuruan' || normCustom === 'mata pelajaran kejuruan'
				? 'kejuruan'
				: normCustom === 'pilihan' ||
					  normCustom === 'mata pelajaran pilihan' ||
					  normCustom === 'mapel pilihan'
					? 'pilihan'
					: normCustom === 'mulok' || normCustom === 'muatan lokal'
						? 'mulok'
						: normCustom === 'pemberdayaan' ||
							  normCustom === 'pemberdayaan dan keterampilan' ||
							  normCustom === 'muatan pemberdayaan dan keterampilan'
							? 'pemberdayaan'
							: null;

	if (custom && !jenisCandidate) {
		return {
			key: `custom:${normCustom}`,
			label: custom.toUpperCase(),
			order: 50
		};
	}

	const jenis = jenisCandidate ?? input.jenis ?? 'wajib';
	switch (jenis) {
		case 'belum_dipetakan':
			return { key: 'belum_dipetakan', label: 'BELUM DIPETAKAN', order: 0 };
		case 'wajib':
			return {
				key: 'wajib',
				label: isSmk ? 'UMUM' : 'MATA PELAJARAN WAJIB',
				order: 1
			};
		case 'kejuruan':
			return { key: 'kejuruan', label: 'KEJURUAN', order: 2 };
		case 'pilihan':
			return { key: 'pilihan', label: 'MATA PELAJARAN PILIHAN', order: 3 };
		case 'mulok':
			return { key: 'mulok', label: 'MUATAN LOKAL', order: 4 };
		case 'pemberdayaan':
			return {
				key: 'pemberdayaan',
				label: 'MUATAN PEMBERDAYAAN DAN KETERAMPILAN',
				order: 5
			};
		default:
			return {
				key: 'wajib',
				label: isSmk ? 'UMUM' : 'MATA PELAJARAN WAJIB',
				order: 1
			};
	}
}

type GroupableSubject = {
	jenis?: string | null;
	kelompokRapor?: string | null;
	urutan?: number | null;
	dapodikPembelajaranId?: string | null;
	dapodikIndukPembelajaranId?: string | null;
};

/**
 * Group subjects into lettered rapor sections (`A. UMUM`, `B. KEJURUAN`, ...)
 * with per-group numbering resetting at `1`, and sub-numbering (`1,1`, `1,2`)
 * for subjects linked to an active parent subject in the same group.
 */
export function groupMapelForRapor<T extends GroupableSubject>(
	items: T[],
	opts: { isSmk: boolean; includeBelumDipetakan?: boolean }
): GroupedRaporSection<T>[] {
	const filtered = opts.includeBelumDipetakan
		? items
		: items.filter((item) => item.jenis !== 'belum_dipetakan');

	const buckets = new Map<
		string,
		{ key: string; label: string; order: number; minUrutan: number; items: T[] }
	>();

	for (const item of filtered) {
		const meta = resolveRaporGroupMeta(item, opts.isSmk);
		let bucket = buckets.get(meta.key);
		const urutan = item.urutan ?? Number.POSITIVE_INFINITY;
		if (!bucket) {
			bucket = {
				key: meta.key,
				label: meta.label,
				order: meta.order,
				minUrutan: urutan,
				items: []
			};
			buckets.set(meta.key, bucket);
		} else if (urutan < bucket.minUrutan) {
			bucket.minUrutan = urutan;
		}
		bucket.items.push(item);
	}

	const sortedBuckets = [...buckets.values()].sort((a, b) => {
		if (a.order !== b.order) return a.order - b.order;
		if (a.minUrutan !== b.minUrutan) return a.minUrutan - b.minUrutan;
		return a.label.localeCompare(b.label, 'id');
	});

	return sortedBuckets.map((bucket, groupIdx) => {
		const parentPembelajaranIds = new Set(
			bucket.items
				.map((item) => item.dapodikPembelajaranId?.trim())
				.filter((id): id is string => Boolean(id))
		);
		const childrenByParentId = new Map<string, T[]>();
		const topLevel: T[] = [];

		for (const item of bucket.items) {
			const indukId = item.dapodikIndukPembelajaranId?.trim();
			if (indukId && parentPembelajaranIds.has(indukId)) {
				const list = childrenByParentId.get(indukId) ?? [];
				list.push(item);
				childrenByParentId.set(indukId, list);
			} else {
				topLevel.push(item);
			}
		}

		const rendered: GroupedRaporItem<T>[] = [];
		let mainNumber = 0;
		for (const item of topLevel) {
			mainNumber += 1;
			rendered.push({ item, nomor: String(mainNumber), isSubItem: false });
			const pembId = item.dapodikPembelajaranId?.trim();
			if (pembId) {
				const children = childrenByParentId.get(pembId) ?? [];
				children.forEach((child, idx) => {
					rendered.push({
						item: child,
						nomor: `${mainNumber},${idx + 1}`,
						isSubItem: true
					});
				});
			}
		}

		return {
			key: bucket.key,
			letter: String.fromCharCode(65 + groupIdx),
			label: bucket.label,
			order: bucket.order,
			items: rendered
		};
	});
}
