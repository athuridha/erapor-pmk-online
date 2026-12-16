export type TpSyncRow = {
	id: number;
	deskripsiDiRapor?: boolean;
	lingkupMateri: string;
	deskripsi: string;
	bobot: number;
	bobotTp: number;
	teknikPenilaianId: number | null;
	jenisAsesmen: string | null;
	createdAt?: string | null;
};

export type TpSyncValues = {
	lingkupMateri: string;
	deskripsiDiRapor: boolean;
	deskripsi: string;
	bobot: number;
	bobotTp: number;
	teknikPenilaianId: number | null;
	jenisAsesmen: 'formatif' | 'sumatif' | 'as';
	createdAt: string;
};

export function normTpText(value: string | null | undefined): string {
	return (value ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
}

export function normJenisAsesmen(value: string | null | undefined): 'formatif' | 'sumatif' | 'as' {
	return value === 'sumatif' || value === 'as' ? value : 'formatif';
}

export function tpEntryKey(lingkupMateri: string, deskripsi: string): string {
	return `${normTpText(lingkupMateri)}::${normTpText(deskripsi)}`;
}

function needsRowUpdate(existing: TpSyncRow, next: TpSyncValues, forceOrderSync: boolean): boolean {
	return (
		forceOrderSync ||
		existing.lingkupMateri !== next.lingkupMateri ||
		existing.deskripsi !== next.deskripsi ||
		(existing.deskripsiDiRapor ?? true) !== next.deskripsiDiRapor ||
		existing.bobot !== next.bobot ||
		(existing.bobotTp ?? 0) !== next.bobotTp ||
		(existing.teknikPenilaianId ?? null) !== (next.teknikPenilaianId ?? null) ||
		normJenisAsesmen(existing.jenisAsesmen) !== next.jenisAsesmen
	);
}

/**
 * Rencana clone/sinkronisasi `sourceTPs` ke satu kelas tujuan:
 * - Mode `replace` tanpa nilai siswa di kelas tujuan: hapus bersih TP lama lalu
 *   salin penuh seluruh TP sumber beserta urutan `createdAt`-nya (clone 1:1).
 * - Mode `replace` ketika kelas tujuan sudah punya nilai siswa (`usedTpIds`):
 *   pertahankan ID baris yang bernilai secara in-place dan samakan urutan `createdAt`.
 * - Mode `merge`: tambahkan TP yang belum ada dan samakan bobot/teknik pada TP yang cocok.
 */
export function planTpSync({
	sourceTPs,
	existingTargetTPs,
	usedTpIds,
	mode = 'replace',
	baseEpochMs = Date.now()
}: {
	sourceTPs: readonly TpSyncRow[];
	existingTargetTPs: readonly TpSyncRow[];
	usedTpIds: ReadonlySet<number>;
	mode?: 'replace' | 'merge';
	baseEpochMs?: number;
}): {
	toUpdate: Array<{ id: number; values: TpSyncValues }>;
	toInsert: TpSyncValues[];
	toDeleteIds: number[];
} {
	const normalizedSources: TpSyncValues[] = sourceTPs.map((src, index) => ({
		lingkupMateri: src.lingkupMateri.trim(),
		deskripsi: src.deskripsi.trim(),
		deskripsiDiRapor: src.deskripsiDiRapor ?? true,
		bobot: src.bobot,
		bobotTp: src.bobotTp ?? 0,
		teknikPenilaianId: src.teknikPenilaianId ?? null,
		jenisAsesmen: normJenisAsesmen(src.jenisAsesmen),
		createdAt: new Date(baseEpochMs + index * 10).toISOString()
	}));

	const targetHasUsedRows = existingTargetTPs.some((t) => usedTpIds.has(t.id));

	// Clone bersih 1:1 bila mode replace dan belum ada nilai siswa yang terikat ke TP tujuan.
	if (mode === 'replace' && !targetHasUsedRows) {
		return {
			toUpdate: [],
			toInsert: normalizedSources,
			toDeleteIds: existingTargetTPs.map((t) => t.id)
		};
	}

	const sortedTargets = [...existingTargetTPs].sort((a, b) => {
		const aUsed = usedTpIds.has(a.id) ? 0 : 1;
		const bUsed = usedTpIds.has(b.id) ? 0 : 1;
		return aUsed - bUsed || a.id - b.id;
	});

	const claimedTargetIds = new Set<number>();
	const matchedBySourceIdx = new Map<number, TpSyncRow>();
	const toUpdate: Array<{ id: number; values: TpSyncValues }> = [];
	const toInsert: TpSyncValues[] = [];

	const exactBuckets = new Map<string, TpSyncRow[]>();
	for (const t of sortedTargets) {
		const key = tpEntryKey(t.lingkupMateri, t.deskripsi);
		const list = exactBuckets.get(key) ?? [];
		list.push(t);
		exactBuckets.set(key, list);
	}

	for (let i = 0; i < normalizedSources.length; i++) {
		const src = normalizedSources[i];
		const bucket = exactBuckets.get(tpEntryKey(src.lingkupMateri, src.deskripsi));
		const candidate = bucket?.find((t) => !claimedTargetIds.has(t.id));
		if (!candidate) continue;
		claimedTargetIds.add(candidate.id);
		matchedBySourceIdx.set(i, candidate);
	}

	if (mode === 'replace') {
		for (let i = 0; i < normalizedSources.length; i++) {
			if (matchedBySourceIdx.has(i)) continue;
			const src = normalizedSources[i];
			const srcLingkup = normTpText(src.lingkupMateri);
			const sameLingkupTarget = sortedTargets.find(
				(t) => !claimedTargetIds.has(t.id) && normTpText(t.lingkupMateri) === srcLingkup
			);
			const fallbackUsedTarget = sameLingkupTarget
				? null
				: sortedTargets.find((t) => !claimedTargetIds.has(t.id) && usedTpIds.has(t.id));
			const chosen = sameLingkupTarget ?? fallbackUsedTarget;
			if (!chosen) continue;
			claimedTargetIds.add(chosen.id);
			matchedBySourceIdx.set(i, chosen);
		}
	}

	// Cek apakah urutan baris di target sudah sama persis dengan urutan sumber.
	const currentOrderedIds = existingTargetTPs
		.filter((t) => claimedTargetIds.has(t.id))
		.map((t) => t.id);
	const desiredOrderedIds: number[] = [];
	for (let i = 0; i < normalizedSources.length; i++) {
		const matched = matchedBySourceIdx.get(i);
		if (matched) desiredOrderedIds.push(matched.id);
	}
	const orderDiffers =
		mode === 'replace' &&
		(currentOrderedIds.length !== desiredOrderedIds.length ||
			currentOrderedIds.some((id, idx) => id !== desiredOrderedIds[idx]));

	for (let i = 0; i < normalizedSources.length; i++) {
		const src = normalizedSources[i];
		const matched = matchedBySourceIdx.get(i);
		if (matched) {
			if (needsRowUpdate(matched, src, orderDiffers)) {
				toUpdate.push({ id: matched.id, values: src });
			}
		} else {
			toInsert.push(src);
		}
	}

	const toDeleteIds =
		mode === 'replace'
			? existingTargetTPs.filter((t) => !claimedTargetIds.has(t.id)).map((t) => t.id)
			: [];

	return { toUpdate, toInsert, toDeleteIds };
}
