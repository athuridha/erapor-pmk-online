<script lang="ts">
	import { weightedSts, type StsPlan } from '$lib/penilaian-sts';
	import { isObservasiFormatif } from '$lib/rapor-modes';
	import { registerActions, type AgentAction } from '$lib/ai-agent';
	import AgentNilai from './agent-nilai.svelte';
	import { tampilanNa, type ModeNa } from '$lib/tampilan-na';
	import Icon from '$lib/components/icon.svelte';
	import { toast } from '$lib/components/toast.svelte';
	import { deserialize } from '$app/forms';
	import { invalidate } from '$app/navigation';
	import { tick, untrack } from 'svelte';
	import BobotMapelModal from './bobot-mapel-modal.svelte';
	import { nilaiMerdeka, nilaiFormatifSeragam, mapelSumatifLama } from '$lib/penilaian-merdeka';
	import BobotLingkupModal from './bobot-lingkup-modal.svelte';
	import PengingatBobotLingkup from './pengingat-bobot-lingkup.svelte';
	import BobotTpModal from './bobot-tp-modal.svelte';
	import GenerateSumatif from './generate-sumatif.svelte';
	import UrutKolom from './urut-kolom.svelte';
	import { urutkanBaris, type UrutanPeserta } from '$lib/nilai-sumatif-peserta';
	import {
		readScoreDraft,
		writeScoreDraft,
		type DraftScore,
		type ScoreColumn
	} from './score-draft';
	import {
		computeLingkupWeightedAverage,
		deriveColumnShareMap,
		groupFormatifByLingkup,
		tpShares,
		type FormatifLingkupGroup
	} from '$lib/nilai-sumatif-lingkup';

	export type JenisAsesmen = 'formatif' | 'sumatif' | 'as';

	export type MatriksTp = {
		id: number;
		no: number;
		mataPelajaranId: number;
		mapelNama?: string;
		deskripsi: string;
		lingkupMateri: string;
		bobot: number;
		bobotTp: number;
		jenisAsesmen: JenisAsesmen;
		teknikPenilaianId: number | null;
		teknikNama: string | null;
		teknikSingkatan: string | null;
		deskripsiDiRapor: boolean;
	};

	export type MatriksTeknik = {
		id: number;
		nama: string;
		singkatan: string;
	};

	export type MatriksMurid = {
		nilaiUts?: number | null;
		id: number;
		no: number;
		nama: string;
		agamaLabel?: string | null;
		mapelId: number | null;
		nilaiAkhirRts: number | null;
		nilaiAkhirAsli?: number | null;
		nilaiRevisi?: number | null;
		nilaiAkhir: number | null;
		naLingkup: number | null;
		sts: number | null;
		sas: number | null;
		canNilai: boolean;
		diisiUserLain?: boolean;
		tpScores?: Record<number, number | null>;
	};

	export type SumatifWeightsInfo = {
		uts?: number;
		pengaturanSts?: StsPlan | null;
		legacy?: { lingkup: number; sts: number; sas: number };
		merdeka?: boolean;
		lingkup: number;
		sts: number;
		sas: number;
		isCustom?: boolean;
		sekolahDefault?: { lingkup: number; sts: number; sas: number };
		rts?: { lingkup: number; sts: number };
	};

	type Props = {
		muridList: MatriksMurid[];
		searchFilter?: string;
		tujuanList: MatriksTp[];
		teknikList?: MatriksTeknik[];
		kelasFase?: string | null;
		mapelId?: number | null;
		relevantMapelIds?: number[];
		kkm?: number;
		isTerkunci?: boolean;
		canEdit?: boolean;
		onDirtyChange?: (value: boolean) => void;
		draftKey?: string | null;
		sumatifWeights?: SumatifWeightsInfo;
		bobotPerMapel?: Record<number, SumatifWeightsInfo>;
		mapelNama?: string;
		modeNa: ModeNa;
		pilihModeNa: (mode: ModeNa) => void;
		focusSumatif?: boolean;
		bobotModalOpen?: boolean;
	};

	let {
		muridList = [],
		searchFilter = $bindable(''),
		tujuanList = [],
		teknikList = [],
		kelasFase = null,
		mapelId = null,
		relevantMapelIds = [],
		kkm = 75,
		isTerkunci = false,
		canEdit = true,
		onDirtyChange,
		draftKey = null,
		bobotPerMapel = {},
		sumatifWeights = { lingkup: 60, sts: 20, sas: 20 },
		mapelNama = 'Mata Pelajaran',
		modeNa,
		pilihModeNa,
		focusSumatif = false,
		bobotModalOpen = $bindable(false)
	}: Props = $props();

	type RowState = {
		id: number;
		no: number;
		nama: string;
		agamaLabel: string | null;
		mapelId: number | null;
		canNilai: boolean;
		tp: Record<number, string>;
		legacyNaF: number | null;
		nilaiUts: string;
		legacySts: string;
		legacySas: string;
		revisi: string;
	};

	const formatifCols = $derived(tujuanList.filter((t) => t.jenisAsesmen === 'formatif'));
	const formatifLingkupGroups = $derived(groupFormatifByLingkup(formatifCols));
	const orderedFormatifCols = $derived(formatifLingkupGroups.flatMap((g) => g.cols));
	const formatifGroupByTpId = $derived.by(() => {
		const map = new Map<
			number,
			{ group: FormatifLingkupGroup<MatriksTp>; tpIndex: number; share: number }
		>();
		for (const group of formatifLingkupGroups) {
			const shares = tpShares(group.cols);
			group.cols.forEach((col, tpIndex) => {
				map.set(col.id, { group, tpIndex, share: shares.get(col.id) ?? 100 });
			});
		}
		return map;
	});
	const formatifLingkupSuggestions = $derived(
		Array.from(new Set(formatifLingkupGroups.map((g) => g.lingkupMateri)))
	);
	const hasFormatifHeaderRow = $derived(orderedFormatifCols.length > 0);
	const headerRowCount = $derived(hasFormatifHeaderRow ? 3 : 2);
	const sumatifCols = $derived(tujuanList.filter((t) => t.jenisAsesmen === 'sumatif'));
	const asCols = $derived(tujuanList.filter((t) => t.jenisAsesmen === 'as'));
	const sumatifShareMap = $derived(deriveColumnShareMap(sumatifCols));
	const asShareMap = $derived(deriveColumnShareMap(asCols));

	let restoredLegacySts = $state<number[]>([]);
	const namedSumatifIds = $derived(new Set(sumatifCols.map((c) => c.mataPelajaranId)));
	const legacySumatifIds = $derived(
		mapelSumatifLama(muridList, namedSumatifIds, restoredLegacySts)
	);
	const usesLegacySts = $derived(legacySumatifIds.size > 0);
	const sumatifCount = $derived(sumatifCols.length + Number(usesLegacySts));
	const emptySumatif = $derived(sumatifCount === 0);
	function hasLegacySts(row: RowState) {
		return row.mapelId != null && legacySumatifIds.has(row.mapelId);
	}
	const repeatedCount = $derived.by(() => {
		const ids = new Map<number, number[]>();
		for (const t of formatifCols) {
			const list = ids.get(t.mataPelajaranId) ?? [];
			list.push(t.id);
			ids.set(t.mataPelajaranId, list);
		}
		return muridList.filter(
			(m) => m.mapelId != null && nilaiFormatifSeragam(ids.get(m.mapelId) ?? [], m.tpScores)
		).length;
	});
	const usesLegacySas = $derived(asCols.length === 0);

	const editableMapelId = $derived(
		mapelId ?? relevantMapelIds[0] ?? muridList.find((m) => m.mapelId != null)?.mapelId ?? null
	);
	const canManageStructure = $derived(canEdit && !isTerkunci && editableMapelId != null);

	let urutan = $state<UrutanPeserta>({ kolom: 'nama', arah: 'ascending' });
	let saving = $state(false);
	let initialSnapshot = $state<string>('');
	let rows = $state<RowState[]>([]);
	let blockedDraft = $state<DraftScore[]>([]);
	let restoredCount = $state(0);
	let draftLoaded = $state(false);
	let draftStored = $state(false);
	let memoryDraft: DraftScore[] = [];
	const tujuanById = $derived(new Map(tujuanList.map((t) => [t.id, t])));

	function readCell(row: RowState, column: ScoreColumn) {
		return typeof column === 'number' ? row.tp[column] : row[column];
	}

	function editableCell(row: RowState, column: ScoreColumn) {
		if (!row.canNilai || row.mapelId == null) return false;
		if (column === 'nilaiUts') return !!bobotBaris(row).pengaturanSts;
		if (typeof column === 'number') return tujuanById.get(column)?.mataPelajaranId === row.mapelId;
		return (
			column === 'revisi' ||
			(column === 'legacySts' ? !namedSumatifIds.has(row.mapelId) : usesLegacySas)
		);
	}

	function equalScore(a: string, b: string) {
		const number = parseNum(a);
		return a === b || (number != null && number === parseNum(b));
	}

	function cellKey(cell: DraftScore) {
		return `${cell.muridId}:${cell.mapelId}:${cell.column}`;
	}

	$effect(() => {
		const newRows: RowState[] = muridList.map((m) => {
			const tpMap: Record<number, string> = {};
			for (const t of tujuanList) {
				const val = m.tpScores?.[t.id];
				tpMap[t.id] = val != null ? String(val) : '';
			}
			return {
				id: m.id,
				no: m.no,
				nama: m.nama,
				agamaLabel: m.agamaLabel ?? null,
				mapelId: m.mapelId,
				canNilai: m.canNilai && canEdit && !isTerkunci,
				tp: tpMap,
				legacyNaF: m.naLingkup ?? null,
				nilaiUts: m.nilaiUts == null ? '' : String(m.nilaiUts),
				legacySts: m.sts != null ? String(m.sts) : '',
				legacySas: m.sas != null ? String(m.sas) : '',
				revisi: m.nilaiRevisi != null ? String(m.nilaiRevisi) : ''
			};
		});
		initialSnapshot = JSON.stringify(newRows);
		blockedDraft = [];
		restoredCount = 0;
		draftLoaded = false;
		const restoredStsIds: number[] = [];
		if (draftKey && canEdit && !isTerkunci) {
			let savedDraft = memoryDraft;
			try {
				if (!savedDraft.length) savedDraft = readScoreDraft(draftKey);
			} catch {
				draftStored = false;
			}
			const byId = new Map(newRows.map((row) => [row.id, row]));
			const blocked: DraftScore[] = [];
			let recovered = 0;
			for (const cell of savedDraft) {
				const row = byId.get(cell.muridId);
				if (!row || row.mapelId !== cell.mapelId || !editableCell(row, cell.column)) {
					blocked.push(cell);
					continue;
				}
				const current = readCell(row, cell.column);
				if (equalScore(current, cell.value)) continue;
				if (!equalScore(current, cell.before)) {
					blocked.push(cell);
					continue;
				}
				if (typeof cell.column === 'number') row.tp[cell.column] = cell.value;
				else row[cell.column] = cell.value;
				if (cell.column === 'legacySts') restoredStsIds.push(cell.mapelId);
				recovered++;
			}
			blockedDraft = blocked;
			restoredCount = recovered;
			draftLoaded = true;
		}
		restoredLegacySts = restoredStsIds;
		rows = newRows;
	});

	const initialRowMap = $derived.by(() => {
		const map = new Map<number, RowState>();
		if (!initialSnapshot) return map;
		try {
			const init: RowState[] = JSON.parse(initialSnapshot);
			for (const item of init) map.set(item.id, item);
		} catch {
			// ignore
		}
		return map;
	});

	const draftCells = $derived.by(() => {
		const changes: DraftScore[] = [];
		const columns: ScoreColumn[] = [
			...tujuanList.map(({ id }) => id),
			'legacySts',
			'nilaiUts',
			'legacySas',
			'revisi'
		];
		for (const row of rows) {
			const original = initialRowMap.get(row.id);
			if (!original || row.mapelId == null || !row.canNilai) continue;
			for (const column of columns) {
				if (!editableCell(row, column)) continue;
				const value = readCell(row, column);
				const before = readCell(original, column);
				if (!equalScore(value, before)) {
					changes.push({ muridId: row.id, mapelId: row.mapelId, column, before, value });
				}
			}
		}
		return changes;
	});
	const dirtyCount = $derived(draftCells.length);
	const isDirty = $derived(dirtyCount > 0);
	$effect(() => {
		onDirtyChange?.(unsavedCount > 0);
		return () => onDirtyChange?.(false);
	});
	const pendingConflicts = $derived.by(() => {
		const edited = new Set(draftCells.map(cellKey));
		return blockedDraft.filter((cell) => !edited.has(cellKey(cell)));
	});
	const visibleConflicts = $derived(
		pendingConflicts.filter((cell) => initialRowMap.has(cell.muridId))
	);
	const unsavedCount = $derived(dirtyCount + visibleConflicts.length);

	$effect(() => {
		if (!draftKey || !draftLoaded) return;
		memoryDraft = [...pendingConflicts, ...draftCells];
		try {
			writeScoreDraft(draftKey, memoryDraft);
			draftStored = isDirty;
		} catch {
			draftStored = false;
		}
	});

	const sortedRows = $derived.by(() => {
		const semua = rows;
		const { kolom, arah } = urutan;
		const mode = modeNa;
		// Keep the focused cell in place while typing, including during keyboard navigation.
		return untrack(() =>
			urutkanBaris(semua, { kolom, arah }, (r) => {
				switch (kolom) {
					case 'formatif':
						return tampilanNa(calcRawNaF(r), 'lingkup', bobotBaris(r), mode);
					case 'sumatif':
						return tampilanNa(calcRawNaS(r), 'sts', bobotBaris(r), mode);
					case 'as':
						return tampilanNa(calcRawNaAs(r), 'sas', bobotBaris(r), mode);
					case 'akhir':
						return calcNilaiAkhirAsli(r);
					case 'revisi':
						return parseNum(r.revisi);
				}
			})
		);
	});
	const filteredRows = $derived.by(() => {
		const q = searchFilter.trim().replace(/\s+/gu, ' ').toLowerCase();
		return q ? sortedRows.filter((r) => r.nama.toLowerCase().includes(q)) : sortedRows;
	});

	// ---- Helpers format & kalkulasi ----
	function parseNum(raw: string | null | undefined): number | null {
		if (raw == null) return null;
		const trimmed = String(raw).trim().replace(',', '.');
		if (trimmed === '') return null;
		const num = Number(trimmed);
		if (!Number.isFinite(num)) return null;
		return Math.round(num * 100) / 100;
	}

	function isSelInvalid(val: string | null | undefined): boolean {
		const trimmed = String(val ?? '')
			.trim()
			.replace(',', '.');
		if (trimmed === '') return false;
		const num = Number(trimmed);
		return Number.isNaN(num) || num < 0 || num > 100;
	}

	function colWeight(bobot: number | null | undefined): number {
		const n = Number(bobot ?? 0);
		return Number.isFinite(n) && n > 0 ? n : 1;
	}

	const faseLabel = $derived.by(() => {
		const trimmed = kelasFase?.trim();
		if (!trimmed) return null;
		return /^fase\b/i.test(trimmed) ? trimmed : `Fase ${trimmed}`;
	});

	function formatBobot(bobot: number | null | undefined): string {
		const rounded = Math.round(colWeight(bobot) * 100) / 100;
		return String(rounded);
	}

	function formatTpShare(id: number) {
		return formatPercent(formatifGroupByTpId.get(id)?.share).replace('.', ',');
	}

	function formatPercent(value: number | null | undefined): string {
		const num = Number(value ?? 0);
		if (!Number.isFinite(num) || num < 0) return '0';
		return String(Math.round(num * 100) / 100);
	}

	function formatScore(val: number | null): string {
		if (val == null || Number.isNaN(val)) return '-';
		const rounded = Math.round(val * 100) / 100;
		return String(rounded);
	}

	const totalGroupWeight = $derived(
		Math.max(0, sumatifWeights.lingkup) +
			Math.max(0, sumatifWeights.sts) +
			Math.max(0, sumatifWeights.sas) +
			(sumatifWeights.uts ?? 0)
	);

	function groupPct(bobot: number): string {
		if (totalGroupWeight <= 0) return '0';
		const pct = Math.round((Math.max(0, bobot) / totalGroupWeight) * 100 * 100) / 100;
		return String(pct);
	}

	function canEditTpForRow(r: RowState, t: MatriksTp): boolean {
		if (!r.canNilai || isTerkunci) return false;
		if (r.mapelId != null && t.mataPelajaranId !== r.mapelId) return false;
		return true;
	}

	function calcGroupAverage(r: RowState, cols: MatriksTp[]): number | null {
		let weightedSum = 0;
		let totalWeight = 0;
		for (const c of cols) {
			if (r.mapelId != null && c.mataPelajaranId !== r.mapelId) continue;
			const num = parseNum(r.tp[c.id]);
			if (num == null || num < 0 || num > 100) continue;
			const w = colWeight(c.bobot);
			weightedSum += num * w;
			totalWeight += w;
		}
		if (totalWeight <= 0) return null;
		return Math.round((weightedSum / totalWeight) * 100) / 100;
	}

	function calcRawNaF(r: RowState): number | null {
		if (orderedFormatifCols.length > 0) {
			const scopedCols =
				r.mapelId != null
					? orderedFormatifCols.filter((c) => c.mataPelajaranId === r.mapelId)
					: orderedFormatifCols;
			return computeLingkupWeightedAverage(scopedCols, (tpId) => parseNum(r.tp[tpId]));
		}
		return r.legacyNaF;
	}

	function calcRawNaS(r: RowState): number | null {
		if (!hasLegacySts(r)) return calcGroupAverage(r, sumatifCols);
		const num = parseNum(r.legacySts);
		return num != null && num >= 0 && num <= 100 ? num : null;
	}

	function calcRawNaAs(r: RowState): number | null {
		if (!usesLegacySas) return calcGroupAverage(r, asCols);
		const num = parseNum(r.legacySas);
		return num != null && num >= 0 && num <= 100 ? num : null;
	}

	function bobotBaris(r: RowState) {
		return (r.mapelId != null ? bobotPerMapel[r.mapelId] : null) ?? sumatifWeights;
	}
	const hasUts = $derived(
		!!sumatifWeights.pengaturanSts || Object.values(bobotPerMapel).some((w) => w.pengaturanSts)
	);
	const modeNaOptions = ['langsung', 'akhir'] as const;
	const judulNa = $derived(
		modeNa === 'langsung' ? 'Nilai setelah dikalikan bobot' : 'Rata-rata sebelum dikalikan bobot'
	);
	function calcNilaiAkhirAsli(r: RowState): number | null {
		const w = bobotBaris(r);
		const s = calcRawNaS(r),
			as = calcRawNaAs(r);
		if (w.pengaturanSts)
			return weightedSts(
				{ naLingkup: calcRawNaF(r), sts: s, sas: as, nilaiUts: parseNum(r.nilaiUts) },
				w.pengaturanSts.akhir
			);
		if (w.merdeka) return nilaiMerdeka(s, as, w.sts);
		const f = calcRawNaF(r);
		const total = w.lingkup + w.sts + w.sas;
		if (total <= 0 || (f == null && s == null && as == null)) return null;
		const part = (n: number | null, weight: number) =>
			Math.round((((n ?? 0) * weight) / total) * 100);
		return (part(f, w.lingkup) + part(s, w.sts) + part(as, w.sas)) / 100;
	}

	function calcNilaiEfektif(r: RowState): number | null {
		const rev = parseNum(r.revisi);
		if (rev != null && rev >= 0 && rev <= 100) return rev;
		return calcNilaiAkhirAsli(r);
	}

	function prefixForJenis(jenis: JenisAsesmen): string {
		if (jenis === 'sumatif') return '(S)';
		if (jenis === 'as') return '(AS)';
		return '(F)';
	}

	function groupTitle(jenis: JenisAsesmen): string {
		if (jenis === 'sumatif') return 'Sumatif (S)';
		if (jenis === 'as') return 'Sumatif AS (AS)';
		return 'Formatif (F)';
	}

	function colShortLabel(col: MatriksTp, idx: number): string {
		const pref = prefixForJenis(col.jenisAsesmen);
		const raw = col.lingkupMateri?.trim();
		if (raw && raw.toLowerCase() !== 'tanpa lingkup materi') {
			return raw.startsWith(pref) ? raw : `${pref} ${raw}`;
		}
		if (col.jenisAsesmen === 'as') return '(AS)';
		if (faseLabel) return `${pref} ${faseLabel}`;
		return `${pref} #${idx + 1}`;
	}

	// Sequential input column indexing for Excel-like keyboard navigation
	const inputColOrder = $derived.by(() => {
		const list: string[] = [];
		for (const c of orderedFormatifCols) list.push(`tp:${c.id}`);
		if (usesLegacySts) list.push('legacySts');
		for (const c of sumatifCols) list.push(`tp:${c.id}`);
		if (hasUts) list.push('nilaiUts');
		if (usesLegacySas) list.push('legacySas');
		else for (const c of asCols) list.push(`tp:${c.id}`);
		list.push('revisi');
		return list;
	});

	function colNavIndex(key: string): number {
		return inputColOrder.indexOf(key);
	}

	// ---- Mobile column selector ----
	type KolomMobile = {
		key: string;
		kind: 'tp' | 'legacySts' | 'legacySas' | 'nilaiUts' | 'revisi';
		group: JenisAsesmen | 'uts' | 'revisi';
		col?: MatriksTp;
		lingkupGroup?: FormatifLingkupGroup<MatriksTp>;
		label: string;
		bobotLabel?: string;
		deskripsi?: string;
		lingkupMateri?: string;
	};

	const kolomMobile = $derived.by<KolomMobile[]>(() => {
		const cols: KolomMobile[] = [];
		for (const group of formatifLingkupGroups) {
			const shortLingkup =
				group.lingkupMateri.length > 22
					? `${group.lingkupMateri.slice(0, 21)}...`
					: group.lingkupMateri;
			group.cols.forEach((c, tpIdx) => {
				cols.push({
					key: `tp:${c.id}`,
					kind: 'tp',
					group: 'formatif',
					col: c,
					lingkupGroup: group,
					label: `TP ${tpIdx + 1} · ${shortLingkup}`,
					bobotLabel: `${formatPercent(group.bobot)}%`,
					lingkupMateri: group.lingkupMateri,
					deskripsi: c.deskripsi
				});
			});
		}
		if (usesLegacySts) {
			cols.push({
				key: 'legacySts',
				kind: 'legacySts',
				group: 'sumatif',
				label: '(S) Sumatif sebelumnya',
				bobotLabel: '100%',
				deskripsi:
					'Nilai ketercapaian satu atau beberapa TP melalui ujian praktik, tes tertulis, atau proyek.'
			});
		}
		sumatifCols.forEach((c, idx) => {
			const pct = formatPercent(sumatifShareMap.get(c.id) ?? 100);
			cols.push({
				key: `tp:${c.id}`,
				kind: 'tp',
				group: 'sumatif',
				col: c,
				label: colShortLabel(c, idx),
				bobotLabel: `${pct}%`,
				lingkupMateri: c.lingkupMateri,
				deskripsi: c.deskripsi
			});
		});
		if (hasUts)
			cols.push({
				key: 'nilaiUts',
				kind: 'nilaiUts',
				group: 'uts',
				label: 'STS / UTS',
				deskripsi: 'Sumatif Tengah Semester'
			});
		if (usesLegacySas) {
			cols.push({
				key: 'legacySas',
				kind: 'legacySas',
				group: 'as',
				label: '(AS)',
				bobotLabel: '100%',
				deskripsi: 'Sumatif Akhir Semester'
			});
		} else {
			asCols.forEach((c, idx) => {
				const pct = formatPercent(asShareMap.get(c.id) ?? 100);
				cols.push({
					key: `tp:${c.id}`,
					kind: 'tp',
					group: 'as',
					col: c,
					label: colShortLabel(c, idx),
					bobotLabel: `${pct}%`,
					lingkupMateri: c.lingkupMateri,
					deskripsi: c.deskripsi
				});
			});
		}
		cols.push({
			key: 'revisi',
			kind: 'revisi',
			group: 'revisi',
			label: 'REVISI',
			deskripsi:
				'Nilai perbaikan manual. Jika diisi, nilai ini menggantikan AKHIR pada rapor, legger, dan rekap.'
		});
		return cols;
	});

	let kolomAktifKey = $state('');
	const kolomAktif = $derived(
		kolomMobile.find((c) => c.key === kolomAktifKey) ??
			(focusSumatif ? kolomMobile.find((c) => c.group === 'sumatif') : undefined) ??
			kolomMobile[0] ??
			null
	);
	const mobileColumnGroups = [
		{ key: 'formatif', name: 'Formatif' },
		{ key: 'sumatif', name: 'Sumatif' },
		{ key: 'uts', name: 'Tengah semester' },
		{ key: 'as', name: 'Asesmen akhir' },
		{ key: 'revisi', name: 'Nilai rapor' }
	] as const;
	let mobileRowsElement = $state<HTMLDivElement>();

	function nilaiSel(r: RowState, kolom: KolomMobile | null): string {
		if (!kolom) return '';
		if (kolom.kind === 'tp' && kolom.col) return r.tp[kolom.col.id] ?? '';
		if (kolom.kind === 'nilaiUts') return r.nilaiUts;
		if (kolom.kind === 'legacySts') return r.legacySts;
		if (kolom.kind === 'legacySas') return r.legacySas;
		return r.revisi;
	}

	function ubahNilaiSel(r: RowState, kolom: KolomMobile | null, value: string) {
		if (!kolom) return;
		if (kolom.kind === 'tp' && kolom.col) r.tp[kolom.col.id] = value;
		else if (kolom.kind === 'nilaiUts') r.nilaiUts = value;
		else if (kolom.kind === 'legacySts') r.legacySts = value;
		else if (kolom.kind === 'legacySas') r.legacySas = value;
		else r.revisi = value;
	}

	function isSelModified(r: RowState, kolom: KolomMobile | null): boolean {
		if (!kolom) return false;
		const orig = initialRowMap.get(r.id);
		if (!orig) return false;
		if (kolom.kind === 'tp' && kolom.col) return orig.tp?.[kolom.col.id] !== r.tp[kolom.col.id];
		if (kolom.kind === 'nilaiUts') return orig.nilaiUts !== r.nilaiUts;
		if (kolom.kind === 'legacySts') return orig.legacySts !== r.legacySts;
		if (kolom.kind === 'legacySas') return orig.legacySas !== r.legacySas;
		return orig.revisi !== r.revisi;
	}

	function isRowEditableForKolom(r: RowState, kolom: KolomMobile | null): boolean {
		if (!kolom || !r.canNilai || isTerkunci) return false;
		if (kolom.kind === 'nilaiUts') return !!bobotBaris(r).pengaturanSts;
		if (kolom.kind === 'legacySts') return hasLegacySts(r);
		if (kolom.kind === 'tp' && kolom.col) return canEditTpForRow(r, kolom.col);
		return true;
	}

	const editableMobileRows = $derived(
		filteredRows.filter((row) => isRowEditableForKolom(row, kolomAktif))
	);
	const firstEmptyMobileRow = $derived(
		editableMobileRows.find((row) => !nilaiSel(row, kolomAktif).trim())
	);
	const mobileFilledCount = $derived(
		editableMobileRows.filter((row) => nilaiSel(row, kolomAktif).trim()).length
	);

	function focusFirstEmptyMobileScore() {
		if (!firstEmptyMobileRow) return;
		const input = mobileRowsElement?.querySelector<HTMLInputElement>(
			`input[data-mobile-student="${firstEmptyMobileRow.id}"]`
		);
		input?.focus();
		input?.scrollIntoView({ block: 'nearest' });
	}

	function handleMobileInputKeyDown(event: KeyboardEvent, rowIdx: number) {
		if (event.key !== 'Enter') return;
		event.preventDefault();
		for (let next = rowIdx + 1; next < filteredRows.length; next++) {
			const nextInput = mobileRowsElement?.querySelector<HTMLInputElement>(
				`input[data-mobile-row="${next}"]:not(:disabled)`
			);
			if (nextInput) {
				nextInput.focus();
				nextInput.select();
				break;
			}
		}
	}

	// ---- Keyboard navigation (Excel-style) ----
	function handleKeyDown(event: KeyboardEvent) {
		if ((event.ctrlKey || event.metaKey) && event.key === 's') {
			if (event.target instanceof Element && event.target.closest('dialog')) return;
			event.preventDefault();
			if (isDirty && !saving && !isTerkunci && canEdit) {
				void saveAll();
			}
			return;
		}

		const target = event.target as HTMLInputElement | null;
		if (!target || !target.hasAttribute('data-row') || !target.hasAttribute('data-col')) {
			return;
		}

		const r = Number(target.getAttribute('data-row'));
		const c = Number(target.getAttribute('data-col'));
		const maxCol = Math.max(0, inputColOrder.length - 1);
		const maxRow = Math.max(0, filteredRows.length - 1);

		let nextRow = r;
		let nextCol = c;

		if (event.key === 'Enter' || event.key === 'ArrowDown') {
			event.preventDefault();
			nextRow = Math.min(maxRow, r + 1);
		} else if (event.key === 'ArrowUp') {
			event.preventDefault();
			nextRow = Math.max(0, r - 1);
		} else if (event.key === 'Tab' && !event.shiftKey) {
			if (c < maxCol) {
				event.preventDefault();
				nextCol = c + 1;
			} else if (r < maxRow) {
				event.preventDefault();
				nextRow = r + 1;
				nextCol = 0;
			}
		} else if (event.key === 'Tab' && event.shiftKey) {
			if (c > 0) {
				event.preventDefault();
				nextCol = c - 1;
			} else if (r > 0) {
				event.preventDefault();
				nextRow = r - 1;
				nextCol = maxCol;
			}
		}

		if (nextRow !== r || nextCol !== c) {
			const selector = `input[data-row="${nextRow}"][data-col="${nextCol}"]:not(:disabled)`;
			const nextInput = document.querySelector<HTMLInputElement>(selector);
			if (nextInput) {
				nextInput.focus();
				nextInput.select();
			}
		}
	}

	function handleFocus(event: FocusEvent) {
		const target = event.target as HTMLInputElement | null;
		target?.select();
	}

	// ---- Save matrix values ----
	async function saveAll() {
		if (isTerkunci) {
			toast('Penilaian terkunci dan tidak dapat diubah.', 'error');
			return;
		}
		if (saving || !canEdit || !isDirty) return;
		if (!navigator.onLine) {
			toast('Sambungkan internet untuk menyimpan nilai ke server.', 'error');
			return;
		}
		const changedRows = new Set(draftCells.map(({ muridId }) => muridId));

		for (const r of rows) {
			if (!r.canNilai) continue;
			for (const t of tujuanList) {
				if (isSelInvalid(r.tp[t.id])) {
					toast(
						`Nilai ${r.nama} pada ${t.lingkupMateri || 'kolom'} harus antara 0 - 100.`,
						'error'
					);
					return;
				}
			}
			if (hasLegacySts(r) && isSelInvalid(r.legacySts)) {
				toast(`Nilai Sumatif (S) untuk ${r.nama} harus antara 0 - 100.`, 'error');
				return;
			}
			if (bobotBaris(r).pengaturanSts && isSelInvalid(r.nilaiUts)) {
				toast('Nilai STS untuk ' + r.nama + ' harus antara 0 dan 100.', 'error');
				return;
			}
			if (usesLegacySas && isSelInvalid(r.legacySas)) {
				toast(`Nilai Sumatif AS untuk ${r.nama} harus antara 0 - 100.`, 'error');
				return;
			}
			if (isSelInvalid(r.revisi)) {
				toast(`Nilai Revisi untuk ${r.nama} harus antara 0 - 100.`, 'error');
				return;
			}
		}

		saving = true;
		const sentSnapshot = JSON.stringify(rows);
		try {
			const payload = rows
				.filter((r) => r.canNilai && r.mapelId != null && changedRows.has(r.id))
				.map((r) => {
					const tpScores: Record<number, number | null> = {};
					for (const t of tujuanList) {
						if (t.mataPelajaranId !== r.mapelId) continue;
						tpScores[t.id] = parseNum(r.tp[t.id]);
					}
					return {
						muridId: r.id,
						mapelId: r.mapelId,
						tpScores,
						legacySts: hasLegacySts(r) ? parseNum(r.legacySts) : undefined,
						nilaiUts: bobotBaris(r).pengaturanSts ? parseNum(r.nilaiUts) : undefined,
						legacySas: usesLegacySas ? parseNum(r.legacySas) : undefined,
						nilaiRevisi: parseNum(r.revisi)
					};
				});

			const formData = new FormData();
			formData.append('payload', JSON.stringify(payload));

			const res = await fetch('?/simpanMatriks', {
				method: 'POST',
				body: formData
			});
			const result = deserialize(await res.text());
			if (!res.ok || result.type !== 'success' || result.data?.success !== true) {
				const detail = result.type === 'failure' ? result.data?.fail : undefined;
				const msg = typeof detail === 'string' ? detail : 'Gagal menyimpan data nilai.';
				toast(msg, 'error');
				return;
			}

			if (result.data.tersimpan === payload.length) {
				initialSnapshot = sentSnapshot;
				restoredCount = 0;
				await tick();
				toast(`Berhasil menyimpan nilai untuk ${payload.length} murid.`, 'success');
			} else {
				toast('Sebagian nilai belum tersimpan. Periksa kembali draf.', 'error');
			}
			await invalidate('app:asesmen-sumatif').catch(() => {});
		} catch {
			toast('Nilai belum tersimpan ke server. Periksa koneksi dan coba lagi.', 'error');
		} finally {
			saving = false;
		}
	}

	function resetChanges() {
		if (!initialSnapshot) return;
		try {
			rows = JSON.parse(initialSnapshot);
			restoredCount = 0;
			toast('Perubahan nilai dibatalkan.', 'info');
		} catch {
			// ignore
		}
	}

	// ---- Modal 1: Bulk Fill ----
	let bulkModalCol = $state<{
		kind: 'tp' | 'legacySts' | 'legacySas' | 'nilaiUts' | 'revisi';
		tpId?: number;
		label: string;
	} | null>(null);
	let bulkValueInput = $state('');

	function openBulkModal(
		kind: 'tp' | 'legacySts' | 'legacySas' | 'nilaiUts' | 'revisi',
		label: string,
		tpId?: number
	) {
		bulkModalCol = { kind, tpId, label };
		bulkValueInput = '';
	}

	function applyBulkValue() {
		if (!bulkModalCol) return;
		const val = bulkValueInput.trim().replace(',', '.');
		const num = Number(val);
		if (val !== '' && (Number.isNaN(num) || num < 0 || num > 100)) {
			toast('Nilai harus berupa angka antara 0 - 100.', 'error');
			return;
		}
		const targetTp = bulkModalCol.tpId ? tujuanList.find((t) => t.id === bulkModalCol?.tpId) : null;

		for (const r of filteredRows) {
			if (!r.canNilai) continue;
			if (bulkModalCol.kind === 'tp' && bulkModalCol.tpId) {
				if (targetTp && r.mapelId != null && targetTp.mataPelajaranId !== r.mapelId) continue;
				r.tp[bulkModalCol.tpId] = val;
			} else if (bulkModalCol.kind === 'legacySts') {
				if (!hasLegacySts(r)) continue;
				r.legacySts = val;
			} else if (bulkModalCol.kind === 'nilaiUts') {
				if (!bobotBaris(r).pengaturanSts) continue;
				r.nilaiUts = val;
			} else if (bulkModalCol.kind === 'legacySas') {
				r.legacySas = val;
			} else if (bulkModalCol.kind === 'revisi') {
				r.revisi = val;
			}
		}

		toast(
			val === ''
				? `Kolom ${bulkModalCol.label} dikosongkan. Klik Simpan Nilai untuk menerapkan.`
				: `Kolom ${bulkModalCol.label} diisi ${val}. Klik Simpan Nilai untuk menyimpan.`,
			'success'
		);
		bulkModalCol = null;
	}

	// ---- Modal 2: Detail Kolom (Eye icon) ----
	let detailModal = $state<{
		kind: 'tp' | 'legacySts' | 'legacySas';
		col?: MatriksTp;
		jenis: JenisAsesmen;
		label: string;
		lingkupMateri?: string | null;
		lingkupGroup?: FormatifLingkupGroup<MatriksTp> | null;
		deskripsi: string;
		bobot: number;
		teknikNama: string | null;
	} | null>(null);

	function openDetailCol(col: MatriksTp, idx: number) {
		const meta = col.jenisAsesmen === 'formatif' ? formatifGroupByTpId.get(col.id) : null;
		const sharePct =
			col.jenisAsesmen === 'sumatif'
				? (sumatifShareMap.get(col.id) ?? 100)
				: col.jenisAsesmen === 'as'
					? (asShareMap.get(col.id) ?? 100)
					: (meta?.group.bobot ?? 100);
		detailModal = {
			kind: 'tp',
			col,
			jenis: col.jenisAsesmen,
			label: meta
				? `TP ${meta.tpIndex + 1} · ${meta.group.lingkupMateri}`
				: colShortLabel(col, idx),
			lingkupMateri: meta ? meta.group.lingkupMateri : col.lingkupMateri,
			lingkupGroup: meta ? meta.group : null,
			deskripsi: col.deskripsi,
			bobot: sharePct,
			teknikNama: col.teknikNama
		};
	}

	function openDetailLegacy(jenis: 'sumatif' | 'as') {
		detailModal = {
			kind: jenis === 'sumatif' ? 'legacySts' : 'legacySas',
			jenis,
			label: jenis === 'sumatif' ? '(S) Sumatif sebelumnya' : '(AS)',
			deskripsi:
				jenis === 'sumatif'
					? 'Nilai ketercapaian satu atau beberapa TP melalui ujian praktik, tes tertulis, atau proyek.'
					: 'Sumatif Akhir Semester (kolom bawaan)',
			bobot: 100,
			teknikNama: null
		};
	}

	function calcDetailStats(modal: NonNullable<typeof detailModal>) {
		const values: number[] = [];
		for (const r of rows) {
			if (!r.canNilai) continue;
			if (modal.kind === 'legacySts' && !hasLegacySts(r)) continue;
			const raw =
				modal.kind === 'tp' && modal.col
					? r.tp[modal.col.id]
					: modal.kind === 'legacySts'
						? r.legacySts
						: r.legacySas;
			const n = parseNum(raw);
			if (n != null && n >= 0 && n <= 100) values.push(n);
		}
		const avg =
			values.length > 0
				? Math.round((values.reduce((a, b) => a + b, 0) / values.length) * 100) / 100
				: null;
		return { filled: values.length, total: rows.filter((r) => r.canNilai).length, avg };
	}

	// ---- Modal 3: Tambah / Edit Kolom & Bobot Kolom ----
	let colFormModal = $state<{
		mode: 'create' | 'edit' | 'materialize';
		id?: number;
		jenisAsesmen: JenisAsesmen;
		lingkupMateri: string;
		deskripsi: string;
		bobot: string;
		lingkupGroup?: FormatifLingkupGroup<MatriksTp> | null;
		teknikPenilaianId: string;
		deskripsiDiRapor?: boolean;
		focusBobot?: boolean;
		generate?: boolean;
	} | null>(null);
	let colFormSaving = $state(false);
	const isObservationColumn = $derived(
		isObservasiFormatif(
			colFormModal?.jenisAsesmen,
			teknikList.find((t) => String(t.id) === colFormModal?.teknikPenilaianId)
		)
	);
	const showInReport = $derived(colFormModal?.deskripsiDiRapor ?? !isObservationColumn);
	const optionalObservation = $derived(isObservationColumn && !showInReport);

	const groupsByMapel = $derived.by(() => {
		const result = new Map<number, FormatifLingkupGroup<MatriksTp>[]>();
		for (const group of formatifLingkupGroups) {
			const id = group.mataPelajaranId ?? editableMapelId;
			if (id == null) continue;
			const groups = result.get(id) ?? [];
			groups.push(group);
			result.set(id, groups);
		}
		return result;
	});
	type LingkupMode = 'manual' | 'auto' | 'ai';
	let bobotLingkupModal = $state.raw<{
		mapelId: number;
		focusedKey: string;
		initialMode: LingkupMode;
		groups: FormatifLingkupGroup<MatriksTp>[];
	} | null>(null);

	$effect(() => {
		const modal = colFormModal;
		if (!modal) return;
		const targetId =
			modal.focusBobot && modal.jenisAsesmen !== 'formatif'
				? 'col-bobot-input'
				: 'col-lingkup-input';
		void tick().then(() => {
			const el = document.getElementById(targetId) as HTMLInputElement | null;
			el?.focus();
			el?.select();
		});
	});

	let tpWeightModal = $state<{
		group: FormatifLingkupGroup<MatriksTp>;
		tpId: number;
		mapelId: number;
	} | null>(null);

	function openTpWeights(col: MatriksTp) {
		if (!canManageStructure || !guardUnsavedBeforeStructure()) return;
		const group = formatifGroupByTpId.get(col.id)?.group;
		if (!group) return;
		tpWeightModal = { group, tpId: col.id, mapelId: col.mataPelajaranId };
	}

	function openBobotLingkupModal(
		group: FormatifLingkupGroup<MatriksTp>,
		initialMode: LingkupMode = 'manual'
	) {
		if (!canManageStructure || saving || !guardUnsavedBeforeStructure()) return;
		if (visibleConflicts.length) {
			toast('Periksa draf nilai yang belum selesai sebelum mengubah bobot lingkup.', 'warning');
			return;
		}
		const targetMapelId = group.mataPelajaranId ?? editableMapelId;
		if (!targetMapelId) return;
		const groups = groupsByMapel.get(targetMapelId);
		if (!groups?.length) return;
		bobotLingkupModal = {
			mapelId: targetMapelId,
			focusedKey: group.key,
			groups,
			initialMode
		};
	}

	function guardUnsavedBeforeStructure(): boolean {
		if (!isDirty) return true;
		toast('Simpan atau batalkan perubahan nilai terlebih dahulu sebelum mengubah kolom.', 'error');
		return false;
	}

	function openAddColModal(jenis: JenisAsesmen) {
		if (!canManageStructure) return;
		if (!guardUnsavedBeforeStructure()) return;
		const nextNo =
			jenis === 'formatif'
				? formatifCols.length + 1
				: jenis === 'sumatif'
					? sumatifCols.length + 1
					: asCols.length + 1;
		const lastFormatifGroup = jenis === 'formatif' ? (formatifLingkupGroups.at(-1) ?? null) : null;
		const defaultLabel =
			jenis === 'sumatif'
				? ''
				: jenis === 'as'
					? nextNo > 1
						? 'AS ' + nextNo
						: 'AS'
					: (lastFormatifGroup?.lingkupMateri ?? (faseLabel || 'Lingkup Materi ' + nextNo));
		const defaultDesc = jenis === 'as' ? 'Sumatif Akhir Semester' : '';
		colFormModal = {
			mode: 'create',
			jenisAsesmen: jenis,
			lingkupMateri: defaultLabel,
			deskripsi: defaultDesc,
			bobot: jenis === 'formatif' ? '' : '1',
			lingkupGroup: lastFormatifGroup,
			teknikPenilaianId: ''
		};
	}

	function openEditColModal(col: MatriksTp, focusBobot = false) {
		if (!canManageStructure) return;
		if (!guardUnsavedBeforeStructure()) return;
		const meta = col.jenisAsesmen === 'formatif' ? formatifGroupByTpId.get(col.id) : null;
		colFormModal = {
			mode: 'edit',
			id: col.id,
			jenisAsesmen: col.jenisAsesmen,
			lingkupMateri: col.lingkupMateri,
			deskripsi: col.deskripsi,
			deskripsiDiRapor: col.deskripsiDiRapor,
			bobot: col.jenisAsesmen === 'formatif' ? '' : formatBobot(col.bobot),
			lingkupGroup: meta ? meta.group : null,
			teknikPenilaianId: col.teknikPenilaianId != null ? String(col.teknikPenilaianId) : '',
			focusBobot
		};
	}

	function openMaterializeLegacyModal(jenis: 'sumatif' | 'as', focusBobot = false) {
		if (!canManageStructure) return;
		if (!guardUnsavedBeforeStructure()) return;
		colFormModal = {
			mode: 'materialize',
			jenisAsesmen: jenis,
			lingkupMateri: jenis === 'sumatif' ? 'Sumatif sebelumnya' : 'AS',
			deskripsi: jenis === 'sumatif' ? '' : 'Sumatif Akhir Semester',
			bobot: '1',
			teknikPenilaianId: '',
			focusBobot
		};
	}

	function openGenerateSumatif() {
		if (editableMapelId != null && legacySumatifIds.has(editableMapelId))
			openMaterializeLegacyModal('sumatif');
		else openAddColModal('sumatif');
		if (colFormModal) colFormModal.generate = true;
	}

	async function submitColForm(event: Event) {
		event.preventDefault();
		if (!colFormModal || colFormSaving) return;

		const isFormatif = colFormModal.jenisAsesmen === 'formatif';
		let bobotNum: number | null = null;
		if (!isFormatif) {
			const parsed = Number(colFormModal.bobot.trim().replace(',', '.'));
			if (!Number.isFinite(parsed) || parsed <= 0 || parsed > 100) {
				toast('Bobot kolom harus angka lebih dari 0 (maksimal 100).', 'error');
				return;
			}
			bobotNum = parsed;
		}
		if (!optionalObservation && !colFormModal.deskripsi.trim()) {
			toast('Deskripsi tujuan pembelajaran / keterangan wajib diisi.', 'error');
			return;
		}

		colFormSaving = true;
		try {
			const formData = new FormData();
			let actionUrl = '?/tambahKolom';

			if (colFormModal.mode === 'edit' && colFormModal.id) {
				actionUrl = '?/ubahKolom';
				formData.append('id', String(colFormModal.id));
			} else {
				formData.append('mapelId', String(editableMapelId));
				formData.append('jenisAsesmen', colFormModal.jenisAsesmen);
				if (colFormModal.mode === 'materialize') {
					formData.append('materializeLegacy', '1');
				}
			}

			formData.append('lingkupMateri', colFormModal.lingkupMateri.trim());
			formData.append('deskripsi', colFormModal.deskripsi.trim());
			if (isFormatif) formData.append('deskripsiDiRapor', showInReport ? '1' : '0');
			if (bobotNum != null) {
				formData.append('bobot', String(bobotNum));
			}
			formData.append('teknikPenilaianId', colFormModal.teknikPenilaianId);

			const res = await fetch(actionUrl, { method: 'POST', body: formData });
			const result = deserialize(await res.text());
			if (!res.ok || result.type !== 'success') {
				const msg =
					result.type === 'failure' && typeof result.data?.fail === 'string'
						? result.data.fail
						: 'Gagal menyimpan kolom penilaian.';
				toast(msg, 'error');
				return;
			}

			toast(
				colFormModal.mode === 'edit'
					? 'Kolom penilaian berhasil diperbarui.'
					: 'Kolom penilaian berhasil ditambahkan.',
				'success'
			);
			if (colFormModal.jenisAsesmen === 'sumatif' && result.data?.id)
				kolomAktifKey = 'tp:' + result.data.id;
			colFormModal = null;
			await invalidate('app:asesmen-sumatif');
		} catch (err) {
			toast('Gagal menyimpan kolom: ' + String((err as Error)?.message ?? err), 'error');
		} finally {
			colFormSaving = false;
		}
	}

	// ---- Modal 4: Hapus Kolom ----
	let deleteModalCol = $state<{ col: MatriksTp; label: string } | null>(null);
	let deletingCol = $state(false);

	function openDeleteColModal(col: MatriksTp, idx: number) {
		if (!canManageStructure) return;
		if (!guardUnsavedBeforeStructure()) return;
		const meta = col.jenisAsesmen === 'formatif' ? formatifGroupByTpId.get(col.id) : null;
		const label = meta
			? `TP ${meta.tpIndex + 1} (${meta.group.lingkupMateri})`
			: colShortLabel(col, idx);
		deleteModalCol = { col, label };
	}

	async function confirmDeleteCol() {
		if (!deleteModalCol || deletingCol) return;
		deletingCol = true;
		try {
			const formData = new FormData();
			formData.append('id', String(deleteModalCol.col.id));
			const res = await fetch('?/hapusKolom', { method: 'POST', body: formData });
			const result = await res.json().catch(() => null);
			if (!res.ok || (result?.type && result.type !== 'success')) {
				const msg = result?.data?.fail || result?.message || 'Gagal menghapus kolom.';
				toast(msg, 'error');
				return;
			}
			toast(`Kolom ${deleteModalCol.label} dihapus.`, 'success');
			deleteModalCol = null;
			await invalidate('app:asesmen-sumatif');
		} catch (err) {
			toast('Gagal menghapus kolom: ' + String((err as Error)?.message ?? err), 'error');
		} finally {
			deletingCol = false;
		}
	}

	function openBobotMapelModal() {
		if (canManageStructure) bobotModalOpen = true;
	}
	const totalDesktopCols = $derived(
		2 +
			Math.max(1, orderedFormatifCols.length) +
			1 +
			Math.max(1, sumatifCount) +
			1 +
			(hasUts ? 1 : 0) +
			Math.max(1, asCols.length) +
			1 +
			2
	);

	let checkingGrades = $state(false);
	const missingGrades = $derived.by(() => {
		if (!checkingGrades) return [];
		return kolomMobile.flatMap((col, index) => {
			if (col.kind === 'revisi') return [];
			const eligible = rows.filter((row) => isRowEditableForKolom(row, col));
			if (!eligible.length) return [];
			return [
				{
					key: col.key,
					label: index + 1 + '. ' + col.label,
					students: eligible.filter((row) => !nilaiSel(row, col).trim())
				}
			];
		});
	});

	function stageGrade(key: string, id: number, score: string) {
		const col = kolomMobile.find((item) => item.key === key && item.kind !== 'revisi');
		const row = rows.find((item) => item.id === id);
		checkingGrades = false;
		if (
			!canEdit ||
			saving ||
			visibleConflicts.length ||
			!col ||
			!row ||
			!isRowEditableForKolom(row, col) ||
			nilaiSel(row, col).trim()
		) {
			toast('Periksa kembali nilai dan status kolom di matriks.', 'warning');
			return;
		}
		kolomAktifKey = key;
		ubahNilaiSel(row, col, score);
		toast('Nilai masuk ke draf. Periksa matriks lalu pilih Simpan Nilai.', 'success');
	}

	registerActions({
		dirty: () => unsavedCount > 0 || saving,
		list: () => {
			const tools: AgentAction[] = [];
			if (!canEdit || saving || isTerkunci || visibleConflicts.length) return tools;
			tools.push({
				label: 'Cek dan isi nilai kosong',
				topics: ['/asesmen-sumatif', 'nilai-kosong', 'draf'],
				run: () => (checkingGrades = true)
			});
			if (!canManageStructure || isDirty) return tools;
			for (const groups of groupsByMapel.values()) {
				const group = groups[0];
				if (!group || groups.length < 2) continue;
				const suffix = groupsByMapel.size > 1 ? ' · ' + (group.cols[0].mapelNama || mapelNama) : '';
				tools.push(
					{
						label: 'Tinjau bobot lingkup' + suffix,
						topics: ['bobot-lingkup', '/asesmen-sumatif'],
						run: () => openBobotLingkupModal(group, 'auto')
					},
					{
						label: 'Saran AI untuk bobot' + suffix,
						topics: ['bobot-lingkup'],
						run: () => openBobotLingkupModal(group, 'ai')
					}
				);
			}
			tools.push(
				{ label: 'Atur bobot mapel', topics: ['bobot-mapel'], run: openBobotMapelModal },
				{ label: 'Siapkan sumatif dengan AI', topics: ['sumatif'], run: openGenerateSumatif }
			);
			return tools;
		}
	});
</script>

{#snippet stsAction()}{#if canManageStructure}
		<button
			type="button"
			class="inline-flex h-11 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-blue-300 bg-blue-50 px-3 text-xs font-semibold text-blue-800 transition-colors hover:bg-blue-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 md:h-9 md:rounded-lg dark:border-blue-500 dark:bg-blue-950 dark:text-blue-100 dark:hover:bg-blue-900 dark:focus-visible:outline-blue-300"
			aria-haspopup="dialog"
			title={hasUts
				? 'Atur bobot STS / UTS di Bobot Mapel'
				: 'Buka Bobot Mapel untuk mengaktifkan STS / UTS'}
			onclick={openBobotMapelModal}
		>
			<Icon name={hasUts ? 'gear' : 'plus'} class="size-4" />
			<span class="max-md:hidden">{hasUts ? 'Atur' : 'Tambah'}</span>STS / UTS
		</button>
	{/if}{/snippet}

{#if checkingGrades}
	<AgentNilai columns={missingGrades} stage={stageGrade} close={() => (checkingGrades = false)} />
{/if}

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<div
	class="space-y-3 pb-24 md:pb-0"
	onkeydown={handleKeyDown}
	role="region"
	aria-label="Matriks Penilaian Terpadu"
>
	{#if draftKey && isDirty}
		<p class="text-sm text-slate-700 dark:text-zinc-300" role="status">
			{#if draftStored}
				{restoredCount > 0 ? 'Draf sebelumnya dipulihkan. ' : 'Draf tersimpan di perangkat ini. '}
				Simpan nilai ke server saat koneksi tersedia.
			{:else}
				Browser gagal menyimpan draf. Biarkan halaman ini terbuka sampai nilai tersimpan ke server.
			{/if}
		</p>
	{/if}
	{#if visibleConflicts.length}
		<details class="rounded-xl border border-amber-200 px-3 text-sm dark:border-amber-800">
			<summary class="cursor-pointer py-3 font-semibold">
				{visibleConflicts.length} nilai draf perlu diperiksa
			</summary>
			<p>Nilai di server berubah atau kolomnya sudah tidak tersedia.</p>
			<ul class="my-2 list-disc space-y-1 pl-5">
				{#each visibleConflicts as cell (cellKey(cell))}
					{@const row = initialRowMap.get(cell.muridId)}
					{@const column = cell.column}
					{@const label =
						typeof column === 'number'
							? tujuanById.get(column)?.deskripsi
							: column === 'revisi'
								? 'Revisi'
								: column === 'nilaiUts'
									? 'STS'
									: column === 'legacySts'
										? 'Sumatif'
										: 'Asesmen akhir'}
					<li>
						{row?.nama ?? 'Murid sudah tidak tersedia'} · {label || 'Kolom sudah tidak tersedia'}
						(draf {cell.value || 'kosong'}{row && row.mapelId === cell.mapelId
							? `, server ${readCell(row, column) || 'kosong'}`
							: ''})
					</li>
				{/each}
			</ul>
			<button
				type="button"
				class="min-h-11 font-semibold underline"
				onclick={() => {
					const discarded = new Set(visibleConflicts.map(cellKey));
					blockedDraft = blockedDraft.filter((cell) => !discarded.has(cellKey(cell)));
				}}
			>
				Buang draf ini
			</button>
		</details>
	{/if}

	<!-- Toolbar desktop -->
	<div
		class="sticky top-14 z-30 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200/80 bg-white/95 p-3 shadow-xs backdrop-blur-sm max-md:hidden dark:border-zinc-800 dark:bg-zinc-900/95"
	>
		<div class="flex flex-wrap items-center gap-3">
			<div class="relative flex w-56 items-center">
				<span
					aria-hidden="true"
					class="pointer-events-none absolute left-2.5 flex items-center text-slate-400 dark:text-zinc-400"
				>
					<Icon name="search" class="h-3.5 w-3.5" />
				</span>
				<input
					type="text"
					placeholder="Cari peserta didik…"
					aria-label="Cari nama peserta didik"
					bind:value={searchFilter}
					class="h-9 w-full rounded-lg border border-slate-300 bg-white pr-7 pl-8 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100 dark:placeholder:text-zinc-400"
				/>
				{#if searchFilter}
					<button
						type="button"
						class="absolute right-2 flex items-center text-slate-400 hover:text-slate-700 dark:text-zinc-400 dark:hover:text-zinc-200"
						onclick={() => (searchFilter = '')}
						aria-label="Bersihkan pencarian"
					>
						<Icon name="close" class="h-3.5 w-3.5" />
					</button>
				{/if}
			</div>

			{#if unsavedCount}
				<div
					class="inline-flex items-center gap-1.5 rounded-full border border-amber-200/80 bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-800 dark:border-amber-900/50 dark:bg-amber-950/40 dark:text-amber-300"
				>
					<span class="inline-block h-2 w-2 rounded-full bg-amber-600"></span>
					{unsavedCount} nilai belum disimpan
				</div>
			{:else}
				<div
					class="inline-flex items-center gap-1 rounded-full border border-emerald-200/80 bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-700 dark:border-emerald-900/50 dark:bg-emerald-950/40 dark:text-emerald-300"
				>
					<Icon name="check" class="h-3.5 w-3.5" />
					Semua tersimpan
				</div>
			{/if}

			{#if isTerkunci}
				<div
					class="inline-flex items-center gap-1 rounded-full border border-red-200/80 bg-red-50 px-2.5 py-1 text-xs font-semibold text-red-700 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-300"
				>
					<Icon name="lock" class="h-3.5 w-3.5" />
					Nilai Terkunci
				</div>
			{/if}
		</div>

		<div class="ml-auto flex items-center gap-2">
			{#if isDirty}
				<button
					type="button"
					class="inline-flex h-9 items-center justify-center rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 shadow-2xs transition-colors hover:bg-slate-50 disabled:opacity-50 dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800"
					onclick={resetChanges}
					disabled={saving}
				>
					Batal
				</button>
			{/if}

			{@render stsAction()}
			<button
				type="button"
				class="inline-flex h-9 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg bg-blue-600 px-3.5 text-xs font-semibold text-white transition-colors hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-blue-500 dark:hover:bg-blue-600"
				onclick={saveAll}
				disabled={saving || !isDirty || isTerkunci || !canEdit}
				aria-disabled={saving || !isDirty || isTerkunci || !canEdit}
				title="Simpan perubahan (Tekan Ctrl + S)"
			>
				{#if saving}
					<span class="loading loading-spinner loading-xs" aria-hidden="true"></span>
					Menyimpan...
				{:else}
					<Icon name="save" class="h-3.5 w-3.5" />
					<span>Simpan Nilai</span>
					<span class="hidden text-[10px] text-white/75 sm:inline">(Ctrl+S)</span>
				{/if}
			</button>
		</div>
	</div>

	<div
		class="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-1 text-xs text-slate-500 max-md:hidden dark:text-zinc-400"
	>
		<div class="flex flex-wrap items-center gap-x-3 gap-y-1.5">
			{#each [['Enter', 'Pindah baris'], ['Tab', 'Pindah kolom'], ['Ctrl+S', 'Simpan']] as [key, action] (key)}
				<span class="inline-flex items-center gap-1.5 whitespace-nowrap">
					<kbd
						class="rounded-md border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-mono text-[10px] font-medium text-slate-700 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-300"
						>{key}</kbd
					>
					{action}
				</span>
			{/each}
			<span>Nilai <strong>Revisi</strong> menggantikan nilai <strong>Akhir</strong> di rapor.</span>
		</div>
		<span>
			<strong class="text-slate-700 dark:text-zinc-200">{mapelNama}</strong> · KKM
			<strong class="text-slate-700 dark:text-zinc-200">{kkm}</strong> · Bobot
			<strong class="text-slate-700 dark:text-zinc-200"
				>F {sumatifWeights.lingkup}% · S {sumatifWeights.sts}% · {sumatifWeights.pengaturanSts
					? 'STS ' + sumatifWeights.uts + '% · '
					: ''}AS {sumatifWeights.sas}%</strong
			>
			{#if sumatifWeights.isCustom}
				<span
					class="ml-1 rounded-md bg-blue-50 px-1.5 py-0.5 text-[10px] font-semibold text-blue-700 dark:bg-blue-950/60 dark:text-blue-300"
				>
					{sumatifWeights.merdeka ? 'Kurikulum Merdeka' : 'Kustom Mapel'}
				</span>
			{/if}
		</span>
	</div>

	{#if canManageStructure}
		{#each groupsByMapel as [id, groups] (id)}
			{#if groups.length > 1 && groups.some((group) => group.bobot === 0)}
				<PengingatBobotLingkup
					{groups}
					mapelNama={groups[0].cols[0].mapelNama || mapelNama}
					storageKey={draftKey ? 'lingkup:' + draftKey + ':' + id : null}
					review={(mode) => openBobotLingkupModal(groups[0], mode)}
				/>
			{/if}
		{/each}
	{/if}

	{#if !sumatifWeights.merdeka && (!sumatifWeights.pengaturanSts || sumatifWeights.lingkup > 0)}
		{#if repeatedCount}
			<p class="px-1 text-xs text-slate-600 dark:text-zinc-300">
				{repeatedCount} murid mendapat nilai Formatif yang sama di semua TP. Cocokkan dengan hasil kerja
				murid. Jika sudah sesuai, biarkan nilainya.
			</p>
		{/if}
	{:else if sumatifWeights.merdeka}
		<p class="px-1 text-xs text-slate-600 dark:text-zinc-300">
			Formatif untuk umpan balik · RTS dari S · RAS {sumatifWeights.sas
				? 'dari S dan AS'
				: 'dari S tanpa AS'}. Nilai yang belum lengkap ditandai garis.
		</p>
	{/if}

	{#if sumatifWeights.pengaturanSts}
		{@const mid = sumatifWeights.pengaturanSts.tengah}
		<p class="px-1 text-xs text-slate-600 dark:text-zinc-300">
			<strong>Tengah semester</strong> · F {mid.lingkup}% · S {mid.sts}% · STS {mid.uts}% · {sumatifWeights
				.pengaturanSts.tpIds === null
				? 'Semua TP dan S'
				: sumatifWeights.pengaturanSts.tpIds.length + ' kolom dipilih'}. Hasil menunggu komponen
			berbobot terisi.
		</p>
	{/if}
	<div class="flex flex-wrap items-center gap-x-3 gap-y-2 px-1 text-xs">
		<div
			class="grid w-full grid-cols-2 gap-0.5 rounded-xl border border-slate-200 bg-slate-100 p-0.5 sm:w-auto dark:border-zinc-700 dark:bg-zinc-800"
			role="group"
			aria-label="Tampilan NA"
		>
			{#each modeNaOptions as mode (mode)}
				<button
					type="button"
					aria-pressed={modeNa === mode}
					onclick={() => pilihModeNa(mode)}
					class="min-h-10 rounded-lg px-3 font-semibold text-slate-600 transition-colors hover:text-blue-700 aria-pressed:bg-white aria-pressed:text-blue-700 aria-pressed:shadow-sm sm:min-h-8 dark:text-zinc-300 dark:hover:text-blue-300 dark:aria-pressed:bg-zinc-700 dark:aria-pressed:text-blue-300"
				>
					{mode === 'langsung' ? 'Bobot langsung' : 'Bobot di akhir'}
				</button>
			{/each}
		</div>
		<span class="text-slate-600 dark:text-zinc-300" aria-live="polite">
			{modeNa === 'langsung'
				? 'NA sudah dikalikan bobot.'
				: 'NA menampilkan rata-rata. Bobot dihitung di kolom Akhir.'}
		</span>
	</div>
	<!-- ==================== MOBILE VIEW ==================== -->
	<div class="space-y-2.5 md:hidden">
		<div class="flex items-center gap-2">
			<div class="relative flex min-w-0 flex-1 items-center">
				<span
					aria-hidden="true"
					class="pointer-events-none absolute left-3 flex items-center text-slate-400 dark:text-zinc-400"
				>
					<Icon name="search" class="h-4 w-4" />
				</span>
				<input
					type="text"
					placeholder="Cari nama peserta didik..."
					bind:value={searchFilter}
					aria-label="Cari nama peserta didik"
					class="h-11 w-full rounded-xl border border-[#7e8b9b] bg-white pr-10 pl-9 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100"
				/>
				{#if searchFilter}
					<button
						type="button"
						class="absolute right-1 flex h-9 w-9 items-center justify-center rounded-lg text-slate-400 hover:text-slate-700 dark:text-zinc-400"
						onclick={() => (searchFilter = '')}
						aria-label="Bersihkan pencarian"
					>
						<Icon name="close" class="h-4 w-4" />
					</button>
				{/if}
			</div>
			<div
				class="flex h-11 items-center rounded-xl border border-slate-300 px-3 text-xs font-semibold dark:border-zinc-700"
			>
				<UrutKolom kolom="nama" label="Nama" bind:urutan />
			</div>
		</div>

		{#if isTerkunci}
			<div
				class="flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2.5 text-xs font-semibold text-red-700 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-300"
			>
				<Icon name="lock" class="h-4 w-4 shrink-0" />
				Nilai sudah terkunci dan tidak dapat diubah.
			</div>
		{/if}

		<div
			class="rounded-xl border border-slate-200 bg-white p-3 dark:border-zinc-700 dark:bg-zinc-900"
		>
			<div class="flex flex-wrap items-center justify-between gap-1">
				<label for="kolom-nilai-mobile" class="text-sm font-semibold">Kolom nilai</label>
				{#if kolomAktif.group === 'formatif' && kolomAktif.col}
					{@const tp = kolomAktif.col}
					<button
						type="button"
						class="inline-flex min-h-10 items-center rounded-lg border border-blue-200 bg-blue-50 px-2 text-xs font-semibold text-blue-700 disabled:opacity-60 dark:border-blue-900 dark:bg-blue-950/50 dark:text-blue-300"
						disabled={!canManageStructure}
						aria-disabled={!canManageStructure}
						onclick={() => openTpWeights(tp)}
					>
						Bobot TP {formatTpShare(tp.id)}%{tp.bobotTp ? '' : ' · Otomatis'}
					</button>
				{/if}
			</div>
			<select
				id="kolom-nilai-mobile"
				class="mt-1.5 min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-base text-slate-900 focus-visible:outline-2 focus-visible:outline-blue-600 dark:border-zinc-600 dark:bg-zinc-950 dark:text-zinc-100"
				value={kolomAktif?.key ?? ''}
				onchange={(event) => (kolomAktifKey = event.currentTarget.value)}
				disabled={!kolomAktif}
			>
				{#each mobileColumnGroups as group (group.key)}
					{@const columns = kolomMobile.filter((column) => column.group === group.key)}
					{#if columns.length}
						<optgroup label={group.name}>
							{#each columns as column (column.key)}
								<option value={column.key}>{column.label}</option>
							{/each}
						</optgroup>
					{/if}
				{/each}
			</select>
			{#if editableMobileRows.length}
				<div class="mt-2 flex flex-wrap items-center justify-between gap-2">
					<p class="text-sm text-slate-600 tabular-nums dark:text-zinc-300" role="status">
						{mobileFilledCount} dari {editableMobileRows.length} terisi
					</p>
					{#if firstEmptyMobileRow}
						<button
							type="button"
							class="min-h-11 rounded-lg px-2 text-sm font-semibold text-blue-700 underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-blue-600 dark:text-blue-300"
							onclick={focusFirstEmptyMobileScore}>Pindah ke nilai kosong</button
						>
					{/if}
				</div>
			{/if}
		</div>

		{#if kolomAktif || canManageStructure}
			<details
				open={canManageStructure && (emptySumatif || focusSumatif)}
				class="rounded-xl border border-slate-200 bg-white px-3 dark:border-zinc-700 dark:bg-zinc-900"
			>
				<summary class="min-h-11 cursor-pointer content-center text-sm font-semibold"
					>{emptySumatif && canManageStructure
						? 'Sumatif (S) masih kosong'
						: 'Detail dan alat kolom'}</summary
				>
				{#if canManageStructure}
					<div class="flex flex-wrap gap-2 pb-2">
						<button
							type="button"
							class="inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-blue-200 px-2.5 text-xs font-semibold text-blue-700 dark:border-blue-800 dark:text-blue-300"
							onclick={openGenerateSumatif}
						>
							<Icon name="sparkles" class="size-4" />Generate Sumatif (S)
						</button>
						{#each mobileColumnGroups as group (group.key)}
							{@const kind = group.key}
							{#if kind !== 'revisi' && kind !== 'uts'}
								<button
									type="button"
									class="inline-flex min-h-11 items-center gap-1 rounded-lg border border-slate-300 px-2.5 text-xs font-semibold dark:border-zinc-700"
									onclick={() => openAddColModal(kind)}
								>
									<Icon name="plus" class="h-4 w-4" />Tambah {group.name.toLowerCase()}
								</button>
							{/if}
						{/each}
					</div>
				{/if}
				{#if kolomAktif}
					<div
						class="mt-2 rounded-xl border border-slate-200/80 bg-slate-50/80 px-3 py-2.5 dark:border-zinc-800 dark:bg-zinc-800/50"
					>
						<div class="flex flex-wrap items-center justify-between gap-2">
							<div class="flex flex-wrap items-center gap-1.5">
								<span class="text-xs font-bold text-slate-900 dark:text-zinc-100">
									{kolomAktif.label}
								</span>
								{#if kolomAktif.bobotLabel}
									<button
										type="button"
										class="inline-flex items-center rounded-md border border-blue-200 bg-blue-50 px-1.5 py-0.5 text-[11px] font-semibold text-blue-700 disabled:opacity-60 dark:border-blue-900/60 dark:bg-blue-950/50 dark:text-blue-300"
										disabled={!canManageStructure}
										aria-disabled={!canManageStructure}
										onclick={() => {
											if (kolomAktif.group === 'formatif' && kolomAktif.lingkupGroup) {
												openBobotLingkupModal(kolomAktif.lingkupGroup);
											} else if (kolomAktif.kind === 'tp' && kolomAktif.col) {
												openEditColModal(kolomAktif.col, true);
											} else if (kolomAktif.kind === 'legacySts') {
												openMaterializeLegacyModal('sumatif', true);
											} else if (kolomAktif.kind === 'legacySas') {
												openMaterializeLegacyModal('as', true);
											}
										}}
									>
										{kolomAktif.group === 'formatif' ? 'Bobot Lingkup' : 'Bobot'}: {kolomAktif.bobotLabel}
									</button>
								{/if}
							</div>
							<div class="flex items-center gap-1">
								{#if canManageStructure && kolomAktif.kind === 'tp' && kolomAktif.col}
									{@const activeTp = kolomAktif.col}
									<button
										type="button"
										class="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-emerald-600 dark:border-zinc-700 dark:bg-zinc-900 dark:text-emerald-400"
										onclick={() => openEditColModal(activeTp)}
										aria-label="Edit kolom {kolomAktif.label}"
									>
										<Icon name="edit" class="h-3.5 w-3.5" />
									</button>
									<button
										type="button"
										class="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-red-600 dark:border-zinc-700 dark:bg-zinc-900 dark:text-red-400"
										onclick={() => openDeleteColModal(activeTp, 0)}
										aria-label="Hapus kolom {kolomAktif.label}"
									>
										<Icon name="del" class="h-3.5 w-3.5" />
									</button>
								{/if}
								<button
									type="button"
									class="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-700 disabled:opacity-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200"
									onclick={() =>
										openBulkModal(kolomAktif.kind, kolomAktif.label, kolomAktif.col?.id)}
									disabled={isTerkunci || !canEdit}
								>
									<Icon name="copy" class="h-3.5 w-3.5" />
									Isi semua
								</button>
							</div>
						</div>
						{#if kolomAktif.group === 'formatif' && kolomAktif.lingkupMateri}
							<p class="mt-1 text-[11px] font-medium text-slate-500 dark:text-zinc-400">
								Lingkup Materi: <span class="font-semibold text-slate-700 dark:text-zinc-200"
									>{kolomAktif.lingkupMateri}</span
								>
							</p>
						{/if}
						{#if kolomAktif.deskripsi}
							<p class="mt-1.5 text-xs leading-relaxed text-slate-700 dark:text-zinc-300">
								{kolomAktif.deskripsi}
							</p>
						{/if}
						{#if kolomAktif.group === 'formatif' && kolomAktif.col?.deskripsiDiRapor === false}
							<p class="mt-1 text-xs font-medium text-slate-600 dark:text-zinc-300">
								Hanya nilai · Deskripsi tidak masuk rapor
							</p>
						{/if}
					</div>
				{/if}
			</details>
		{/if}

		<div bind:this={mobileRowsElement} class="space-y-2">
			{#if filteredRows.length === 0}
				<p
					class="rounded-xl border border-dashed border-slate-200 px-3 py-6 text-center text-xs text-slate-500 dark:border-zinc-700 dark:text-zinc-400"
				>
					{searchFilter
						? `Tidak ditemukan peserta didik dengan nama "${searchFilter}".`
						: 'Belum ada data peserta didik untuk kelas ini.'}
				</p>
			{:else}
				{#each filteredRows as r, rowIdx (r.id)}
					{@const naF = tampilanNa(calcRawNaF(r), 'lingkup', bobotBaris(r), modeNa)}
					{@const naS = tampilanNa(calcRawNaS(r), 'sts', bobotBaris(r), modeNa)}
					{@const naAs = tampilanNa(calcRawNaAs(r), 'sas', bobotBaris(r), modeNa)}
					{@const naAsli = calcNilaiAkhirAsli(r)}
					{@const naEfektif = calcNilaiEfektif(r)}
					{@const hasRev = parseNum(r.revisi) != null}
					{@const lulus = naEfektif != null && naEfektif >= kkm}
					{@const selVal = nilaiSel(r, kolomAktif)}
					{@const selInvalid = isSelInvalid(selVal)}
					{@const selModified = isSelModified(r, kolomAktif)}
					{@const editable = isRowEditableForKolom(r, kolomAktif)}
					<div
						class="flex items-center gap-2 rounded-xl border border-slate-200 bg-white p-2.5 dark:border-zinc-800 dark:bg-zinc-900"
					>
						<span
							class="w-5 shrink-0 text-center text-xs font-semibold text-slate-400 tabular-nums dark:text-zinc-500"
							>{r.no}</span
						>
						<div class="min-w-0 flex-1">
							<p class="truncate text-sm font-semibold text-slate-900 dark:text-zinc-100">
								{r.nama}
							</p>
							<p
								class="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] tabular-nums"
							>
								<span
									class="font-bold {naEfektif == null
										? 'text-slate-400 dark:text-zinc-500'
										: lulus
											? 'text-teal-700 dark:text-teal-400'
											: 'text-amber-600 dark:text-amber-400'}"
								>
									{hasRev ? 'Revisi' : 'Akhir'}
									{formatScore(naEfektif)}
								</span>
								{#if hasRev && naAsli != null}
									<span class="text-slate-400 line-through dark:text-zinc-500">
										{formatScore(naAsli)}
									</span>
								{/if}
								<span class="text-slate-300 dark:text-zinc-600">·</span>
								<span class="text-slate-500 dark:text-zinc-400">
									F {formatScore(naF)} · S {formatScore(naS)} · {#if bobotBaris(r).pengaturanSts}STS {formatScore(
											tampilanNa(parseNum(r.nilaiUts), 'uts', bobotBaris(r), modeNa)
										)} ·
									{/if}AS {formatScore(naAs)}
								</span>
							</p>
						</div>
						<input
							type="text"
							inputmode="decimal"
							enterkeyhint="next"
							maxlength="6"
							data-mobile-row={rowIdx}
							data-mobile-student={r.id}
							value={selVal}
							oninput={(event) => ubahNilaiSel(r, kolomAktif, event.currentTarget.value)}
							onfocus={(event) => event.currentTarget.select()}
							onkeydown={(event) => handleMobileInputKeyDown(event, rowIdx)}
							disabled={!editable}
							placeholder="-"
							aria-invalid={selInvalid}
							aria-label="{kolomAktif?.label ?? 'Nilai'} {r.nama}"
							class="h-11 w-18 shrink-0 scroll-mb-24 rounded-xl border text-center font-mono text-base font-bold placeholder:text-slate-300 focus:outline-none disabled:bg-slate-100 disabled:opacity-50 dark:disabled:bg-zinc-800 {selInvalid
								? 'border-red-400 bg-red-50/60 text-red-900 focus:border-red-600 focus:ring-1 focus:ring-red-600 dark:border-red-700 dark:bg-red-950/30 dark:text-red-200'
								: selModified
									? 'border-amber-400 bg-amber-50/70 text-amber-900 ring-1 ring-amber-400/40 dark:border-amber-600 dark:bg-amber-950/30 dark:text-amber-200'
									: 'border-slate-300 bg-white text-slate-900 focus:border-blue-600 focus:ring-1 focus:ring-blue-600 dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100'}"
						/>
					</div>
				{/each}
			{/if}
		</div>
	</div>

	{#snippet groupHeading(kind: JenisAsesmen, label: string, weight: number, count: number)}
		<th
			scope="colgroup"
			colspan={Math.max(1, count) + 1}
			class="border-r border-b px-2 py-2 {kind === 'formatif'
				? 'border-blue-200 bg-blue-50 text-blue-900 dark:border-blue-900 dark:bg-blue-950 dark:text-blue-100'
				: kind === 'sumatif'
					? 'border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-100'
					: 'border-sky-200 bg-sky-50 text-sky-900 dark:border-sky-900 dark:bg-sky-950 dark:text-sky-100'}"
		>
			<div class="flex items-center justify-center gap-2 whitespace-nowrap">
				<span class="text-[11px] font-bold tracking-wide uppercase">{label}</span>
				<button
					type="button"
					class="inline-flex h-7 items-center gap-1 rounded-lg border border-current/20 bg-white/80 px-2 text-[11px] font-semibold tabular-nums transition-colors enabled:hover:bg-white enabled:hover:shadow-xs disabled:border-transparent disabled:bg-transparent dark:bg-black/10 dark:enabled:hover:bg-white/10"
					onclick={openBobotMapelModal}
					disabled={!canManageStructure}
					aria-disabled={!canManageStructure}
					title="Atur bobot mapel untuk {label}"
					aria-label="Bobot mapel {label} {weight}%"
				>
					{weight}%
					{#if canManageStructure}<Icon name="pen" class="size-3" />{/if}
				</button>
				{#if canManageStructure && (kind !== 'formatif' || count > 0)}
					<button
						type="button"
						class="inline-flex size-7 shrink-0 items-center justify-center rounded-lg border border-current/20 bg-white/80 transition-colors hover:bg-white hover:shadow-xs dark:bg-black/10 dark:hover:bg-white/10"
						onclick={() => openAddColModal(kind)}
						title="Tambah kolom {label}"
						aria-label="Tambah kolom {label}"><Icon name="plus" class="size-4" /></button
					>
					{#if kind === 'sumatif'}
						<button
							type="button"
							class="inline-flex h-7 items-center gap-1 rounded-lg border border-current/20 bg-white/80 px-1.5 text-[11px] font-semibold hover:bg-white dark:bg-black/10 dark:hover:bg-white/10"
							title="Buat deskripsi dan pilih teknik Sumatif (S) dengan AI"
							aria-label="Buat deskripsi dan pilih teknik Sumatif (S) dengan AI"
							onclick={openGenerateSumatif}
						>
							<Icon name="sparkles" class="size-3.5" />AI
						</button>
					{/if}
				{/if}
			</div>
		</th>
	{/snippet}

	{#snippet weightButton(label: string, title: string, action: () => void)}
		<button
			type="button"
			class="inline-flex min-h-6 items-center justify-center gap-1 rounded-md px-1.5 text-[11px] font-semibold whitespace-nowrap text-blue-700 tabular-nums transition-colors enabled:hover:bg-blue-100 disabled:text-slate-500 dark:text-blue-300 dark:enabled:hover:bg-blue-900/50 dark:disabled:text-zinc-400"
			disabled={!canManageStructure}
			aria-disabled={!canManageStructure}
			onclick={action}
			{title}
			aria-label="{title}, {label}"
		>
			{label}
			{#if canManageStructure}<Icon name="pen" class="size-3" />{/if}
		</button>
	{/snippet}

	{#snippet columnButtons(label: string, detail: () => void, edit: () => void, remove?: () => void)}
		<div class="flex items-center justify-center gap-1.5">
			<button
				type="button"
				class="column-action bg-white dark:bg-zinc-900 border-blue-200 text-blue-700 hover:bg-blue-50 dark:border-blue-900 dark:text-blue-300 dark:hover:bg-blue-950"
				onclick={detail}
				title="Lihat detail dan isi sekaligus"
				aria-label="Lihat detail {label}"><Icon name="eye" class="size-4" /></button
			>
			{#if canManageStructure}
				<button
					type="button"
					class="column-action bg-white dark:bg-zinc-900 border-slate-200 text-slate-700 hover:bg-slate-100 dark:border-zinc-600 dark:text-zinc-200 dark:hover:bg-zinc-700"
					onclick={edit}
					title="Edit kolom"
					aria-label="Edit {label}"><Icon name="edit" class="size-3.5" /></button
				>
				{#if remove}
					<button
						type="button"
						class="column-action bg-white dark:bg-zinc-900 border-rose-200 text-rose-600 hover:bg-rose-50 dark:border-rose-900 dark:text-rose-400 dark:hover:bg-rose-950"
						onclick={remove}
						title="Hapus kolom"
						aria-label="Hapus {label}"><Icon name="del" class="size-3.5" /></button
					>
				{/if}
			{/if}
		</div>
	{/snippet}

	{#snippet sumatifHeadings(
		kind: 'sumatif' | 'as',
		columns: MatriksTp[],
		shares: ReadonlyMap<number, number>
	)}
		{#if !columns.length || (kind === 'sumatif' && usesLegacySts)}
			<th rowspan={hasFormatifHeaderRow ? 2 : 1} class="score-heading">
				{#if kind === 'sumatif' && emptySumatif}
					<span class="text-[11px] font-normal text-slate-500 dark:text-zinc-400"
						>Belum ada asesmen</span
					>
				{:else}
					<div class="flex flex-col items-center gap-0.5">
						<span>{kind === 'as' ? 'Akhir Semester' : 'Sumatif sebelumnya'}</span>
						{@render weightButton('Bobot 100%', 'Atur bobot ' + groupTitle(kind), () =>
							openMaterializeLegacyModal(kind, true)
						)}
						{@render columnButtons(
							groupTitle(kind),
							() => openDetailLegacy(kind),
							() => openMaterializeLegacyModal(kind)
						)}
					</div>
				{/if}
			</th>
		{/if}
		{#each columns as col, idx (col.id)}
			{@const label = colShortLabel(col, idx)}
			<th rowspan={hasFormatifHeaderRow ? 2 : 1} class="score-heading">
				<div class="flex flex-col items-center gap-0.5">
					<span class="max-w-28 truncate" title="{label} · {col.deskripsi}">{label}</span>
					{@render weightButton(
						'Bobot ' + formatPercent(shares.get(col.id) ?? 100) + '%',
						'Atur bobot ' + label,
						() => openEditColModal(col, true)
					)}
					{@render columnButtons(
						label,
						() => openDetailCol(col, idx),
						() => openEditColModal(col),
						() => openDeleteColModal(col, idx)
					)}
				</div>
			</th>
		{/each}
	{/snippet}

	<!-- ==================== DESKTOP SPREADSHEET MATRIX ==================== -->
	<div
		class="max-h-[calc(100vh-240px)] overflow-auto rounded-xl border border-slate-200/90 bg-white shadow-2xs max-md:hidden dark:border-zinc-800 dark:bg-zinc-900"
	>
		<table class="min-w-full border-separate border-spacing-0 text-center text-xs">
			<thead class="sticky top-0 z-20 bg-white dark:bg-zinc-900">
				<!-- Row 1: Group Headers -->
				<tr>
					<th
						aria-sort={urutan.kolom === 'no' ? urutan.arah : undefined}
						rowspan={headerRowCount}
						class="sticky left-0 z-30 w-12 min-w-12 max-w-12 border-r border-b border-slate-200 bg-slate-100 px-1.5 py-2.5 text-center font-bold text-slate-700 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200"
					>
						<UrutKolom kolom="no" label="No" bind:urutan />
					</th>
					<th
						aria-sort={urutan.kolom === 'nama' ? urutan.arah : undefined}
						rowspan={headerRowCount}
						class="sticky left-12 z-30 min-w-48 max-w-56 border-r border-b border-slate-200 bg-slate-100 px-3 py-2.5 text-left font-bold text-slate-700 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200"
					>
						<UrutKolom kolom="nama" label="Nama Peserta Didik" bind:urutan />
					</th>

					{@render groupHeading(
						'formatif',
						'Formatif (F)',
						sumatifWeights.lingkup,
						orderedFormatifCols.length
					)}
					{@render groupHeading('sumatif', 'Sumatif (S)', sumatifWeights.sts, sumatifCount)}
					{#if hasUts}
						<th
							rowspan={headerRowCount}
							class="min-w-28 border-r border-b border-indigo-200 bg-indigo-50 px-2 text-center text-xs font-bold text-indigo-950 dark:border-indigo-900 dark:bg-indigo-950 dark:text-indigo-100"
						>
							STS / UTS
							<button
								type="button"
								disabled={!canManageStructure}
								aria-disabled={!canManageStructure}
								onclick={openBobotMapelModal}
								class="mx-auto mt-1 block font-semibold text-indigo-700 dark:text-indigo-300"
								>Akhir {sumatifWeights.uts ?? 0}%</button
							>
							{#if canManageStructure}<button
									type="button"
									class="mt-2 rounded-lg border border-indigo-200 bg-white p-1.5 text-xs font-medium dark:border-indigo-700 dark:bg-indigo-900"
									onclick={() => openBulkModal('nilaiUts', 'STS / UTS')}>Isi semua</button
								>{/if}
						</th>
					{/if}
					{@render groupHeading('as', 'Sumatif akhir (AS)', sumatifWeights.sas, asCols.length)}

					<!-- AKHIR -->
					<th
						aria-sort={urutan.kolom === 'akhir' ? urutan.arah : undefined}
						rowspan={headerRowCount}
						class="min-w-20 border-r border-b border-teal-700/30 bg-teal-700 px-2.5 py-2.5 text-center text-[11px] font-bold tracking-wide text-white uppercase dark:border-teal-800 dark:bg-teal-700"
					>
						<UrutKolom kolom="akhir" label="Akhir" bind:urutan />
					</th>

					<!-- REVISI -->
					<th
						aria-sort={urutan.kolom === 'revisi' ? urutan.arah : undefined}
						rowspan={headerRowCount}
						class="min-w-24 border-b border-slate-200 bg-slate-100 px-2 py-2 text-center text-slate-700 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200"
					>
						<div class="flex flex-col items-center gap-1">
							<UrutKolom kolom="revisi" label="Revisi" bind:urutan />
							{#if canEdit && !isTerkunci}
								<button
									type="button"
									onclick={() => openBulkModal('revisi', 'REVISI')}
									title="Isi kolom Revisi sekaligus"
									aria-label="Isi kolom Revisi sekaligus"
									class="inline-flex h-7 items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2 text-[11px] font-semibold whitespace-nowrap text-slate-700 transition-colors hover:bg-slate-50 dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-700"
								>
									<Icon name="copy" class="size-3.5" />Isi semua
								</button>
							{:else}<span class="text-[11px] font-normal text-slate-500 dark:text-zinc-400"
									>Opsional</span
								>{/if}
						</div>
					</th>
				</tr>

				<!-- Row 2: Formatif Lingkup Materi Headers + Non-Formatif Assessment & NA Columns -->
				<tr>
					<!-- Formatif (F) Lingkup Materi headers -->
					{#if !hasFormatifHeaderRow}
						<th
							class="min-w-28 border-r border-b border-slate-200 bg-slate-50 px-2 py-2 dark:border-zinc-700 dark:bg-zinc-800/80"
						>
							{#if canManageStructure}
								<button
									type="button"
									onclick={() => openAddColModal('formatif')}
									class="inline-flex h-8 items-center gap-1.5 rounded-lg border border-blue-200 bg-white px-2.5 text-[11px] font-semibold whitespace-nowrap text-blue-700 transition-colors hover:bg-blue-50 dark:border-blue-800 dark:bg-zinc-900 dark:text-blue-300 dark:hover:bg-blue-950"
								>
									<Icon name="plus" class="size-4" />
									Tambah TP
								</button>
							{:else}
								<span class="text-[11px] font-normal text-slate-400">Belum ada</span>
							{/if}
						</th>
					{:else}
						{#each formatifLingkupGroups as group (group.key)}
							<th
								colspan={group.cols.length}
								class="border-r border-b border-blue-200/80 bg-blue-50 px-2 py-1.5 text-center align-middle dark:border-blue-900/50 dark:bg-blue-950"
							>
								<div class="flex flex-col items-center gap-0.5">
									<span
										class="truncate text-[11px] font-bold text-slate-800 dark:text-zinc-100"
										style="max-width: {Math.max(7, group.cols.length * 6.5)}rem;"
										title="{group.lingkupMateri} ({group.cols.length} TP)"
									>
										{group.lingkupMateri}
									</span>
									{@render weightButton(
										'Bobot Lingkup ' + formatPercent(group.bobot).replace('.', ',') + '%',
										'Atur bobot lingkup ' + group.lingkupMateri,
										() => openBobotLingkupModal(group)
									)}
								</div>
							</th>
						{/each}
					{/if}

					<!-- NA (F) -->
					<th
						aria-sort={urutan.kolom === 'formatif' ? urutan.arah : undefined}
						rowspan={hasFormatifHeaderRow ? 2 : 1}
						class="min-w-18 border-r border-b border-teal-200/90 bg-teal-700 px-2 py-2 text-center text-[11px] font-bold text-white dark:border-teal-800 dark:bg-teal-700"
						title={judulNa}
					>
						<UrutKolom kolom="formatif" label="NA (F)" bind:urutan />
						<div class="text-[10px] font-semibold text-teal-100">
							{groupPct(sumatifWeights.lingkup)}%
						</div>
					</th>

					<!-- Sumatif (S) columns -->
					{@render sumatifHeadings('sumatif', sumatifCols, sumatifShareMap)}

					<!-- NA (S) -->
					<th
						aria-sort={urutan.kolom === 'sumatif' ? urutan.arah : undefined}
						rowspan={hasFormatifHeaderRow ? 2 : 1}
						class="min-w-18 border-r border-b border-teal-200/90 bg-teal-700 px-2 py-2 text-center text-[11px] font-bold text-white dark:border-teal-800 dark:bg-teal-700"
						title={judulNa}
					>
						<UrutKolom kolom="sumatif" label="NA (S)" bind:urutan />
						<div class="text-[10px] font-semibold text-teal-100">
							{groupPct(sumatifWeights.sts)}%
						</div>
					</th>

					<!-- Sumatif AS (AS) columns -->
					{@render sumatifHeadings('as', asCols, asShareMap)}

					<!-- NA (AS) -->
					<th
						aria-sort={urutan.kolom === 'as' ? urutan.arah : undefined}
						rowspan={hasFormatifHeaderRow ? 2 : 1}
						class="min-w-18 border-r border-b border-teal-200/90 bg-teal-700 px-2 py-2 text-center text-[11px] font-bold text-white dark:border-teal-800 dark:bg-teal-700"
						title={judulNa}
					>
						<UrutKolom kolom="as" label="NA (AS)" bind:urutan />
						<div class="text-[10px] font-semibold text-teal-100">
							{groupPct(sumatifWeights.sas)}%
						</div>
					</th>
				</tr>

				<!-- Row 3: Individual Formatif TP Sub-Columns -->
				{#if hasFormatifHeaderRow}
					<tr>
						{#each formatifLingkupGroups as group (group.key)}
							{#each group.cols as col, tpIdx (col.id)}
								{@const tpLabel = `TP ${tpIdx + 1}`}
								{@const label = tpLabel + ' · ' + group.lingkupMateri}
								<th scope="col" class="score-heading">
									<div class="flex flex-col items-center gap-0.5">
										<span
											class="max-w-28 truncate"
											title="{label} · {col.deskripsi}{col.deskripsiDiRapor === false
												? ' · Deskripsi tidak masuk rapor'
												: ''}"
										>
											{col.teknikSingkatan ? `${tpLabel} · ${col.teknikSingkatan}` : tpLabel}
											{#if col.deskripsiDiRapor === false}
												<span class="text-[10px] font-medium text-slate-500 dark:text-zinc-400">
													· Nilai saja</span
												>
											{/if}
										</span>
										{@render weightButton(
											'Bobot TP ' + formatTpShare(col.id) + '%',
											'Atur bobot ' + label + (col.bobotTp ? ' (manual)' : ' (otomatis)'),
											() => openTpWeights(col)
										)}
										{@render columnButtons(
											label,
											() => openDetailCol(col, tpIdx),
											() => openEditColModal(col),
											() => openDeleteColModal(col, tpIdx)
										)}
									</div>
								</th>
							{/each}
						{/each}
					</tr>
				{/if}
			</thead>

			<tbody>
				{#if filteredRows.length === 0}
					<tr>
						<td
							colspan={totalDesktopCols}
							class="py-8 text-center text-xs text-slate-500 dark:text-zinc-400"
						>
							{searchFilter
								? `Tidak ditemukan peserta didik dengan nama "${searchFilter}".`
								: 'Belum ada data peserta didik untuk kelas ini.'}
						</td>
					</tr>
				{:else}
					{#each filteredRows as r, rowIndex (r.id)}
						{@const naF = tampilanNa(calcRawNaF(r), 'lingkup', bobotBaris(r), modeNa)}
						{@const naS = tampilanNa(calcRawNaS(r), 'sts', bobotBaris(r), modeNa)}
						{@const naAs = tampilanNa(calcRawNaAs(r), 'sas', bobotBaris(r), modeNa)}
						{@const naAsli = calcNilaiAkhirAsli(r)}
						{@const revNum = parseNum(r.revisi)}
						{@const hasRev = revNum != null && revNum >= 0 && revNum <= 100}
						{@const origRow = initialRowMap.get(r.id)}
						{@const isStsMod = origRow ? origRow.legacySts !== r.legacySts : false}
						{@const isSasMod = origRow ? origRow.legacySas !== r.legacySas : false}
						{@const isRevMod = origRow ? origRow.revisi !== r.revisi : false}
						{@const isRevInv = isSelInvalid(r.revisi)}
						<tr
							class="group odd:bg-white even:bg-slate-50 hover:bg-blue-50 focus-within:bg-blue-50 dark:odd:bg-zinc-900 dark:even:bg-zinc-800 dark:hover:bg-zinc-700 dark:focus-within:bg-zinc-700"
						>
							<!-- No -->
							<td
								class="sticky left-0 z-10 w-12 min-w-12 max-w-12 border-r border-b border-slate-200/80 bg-inherit py-1.5 text-center font-medium text-slate-500 tabular-nums dark:border-zinc-800 dark:text-zinc-400"
							>
								{r.no}
							</td>

							<!-- Nama Peserta Didik -->
							<td
								class="sticky left-12 z-10 min-w-48 max-w-56 border-r border-b border-slate-200/80 bg-inherit px-3 py-1.5 text-left font-semibold text-slate-900 dark:border-zinc-800 dark:text-zinc-100"
							>
								<div class="flex items-center justify-between gap-1.5">
									<div class="min-w-0">
										<div class="max-w-44 truncate" title={r.nama}>{r.nama}</div>
										{#if r.agamaLabel}
											<div class="text-[10px] font-normal text-slate-500 dark:text-zinc-400">
												{r.agamaLabel}
											</div>
										{/if}
									</div>
								</div>
							</td>

							<!-- Formatif (F) inputs -->
							{#if orderedFormatifCols.length === 0}
								<td
									class="border-r border-b border-slate-200/70 px-2 py-1.5 text-slate-300 dark:border-zinc-800 dark:text-zinc-600"
								>
									-
								</td>
							{:else}
								{#each orderedFormatifCols as col (col.id)}
									{@const val = r.tp[col.id]}
									{@const isMod = origRow ? origRow.tp?.[col.id] !== val : false}
									{@const isInv = isSelInvalid(val)}
									{@const canCell = canEditTpForRow(r, col)}
									<td class="border-r border-b border-slate-200/70 p-1 dark:border-zinc-800">
										<input
											type="text"
											inputmode="decimal"
											data-row={rowIndex}
											data-col={colNavIndex(`tp:${col.id}`)}
											disabled={!canCell}
											bind:value={r.tp[col.id]}
											onfocus={handleFocus}
											placeholder="-"
											aria-invalid={isInv}
											class="h-7.5 w-16 rounded-lg border text-center font-mono text-xs font-semibold transition-all focus:outline-none disabled:bg-slate-100 disabled:opacity-45 dark:disabled:bg-zinc-800 {isInv
												? 'border-red-400 bg-red-50/70 text-red-900 ring-1 ring-red-400/50 dark:border-red-700 dark:bg-red-950/40 dark:text-red-200'
												: isMod
													? 'border-amber-400 bg-amber-50/80 text-amber-900 ring-1 ring-amber-400/40 dark:border-amber-600 dark:bg-amber-950/30 dark:text-amber-200'
													: 'border-slate-300 bg-white text-slate-900 focus:border-blue-600 focus:ring-1 focus:ring-blue-600 dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100'}"
										/>
									</td>
								{/each}
							{/if}

							<!-- NA (F) -->
							<td
								class="border-r border-b border-teal-200/70 bg-teal-50/80 px-2 font-mono text-xs font-bold text-teal-900 tabular-nums dark:border-teal-900/50 dark:bg-teal-950/35 dark:text-teal-200"
								title={judulNa}
							>
								{formatScore(naF)}
							</td>

							<!-- Sumatif (S) inputs -->
							{#if usesLegacySts}
								{@const isInv = isSelInvalid(r.legacySts)}
								<td class="border-r border-b border-slate-200/70 p-1 dark:border-zinc-800">
									<input
										type="text"
										inputmode="decimal"
										data-row={rowIndex}
										data-col={colNavIndex('legacySts')}
										disabled={!r.canNilai || isTerkunci || !hasLegacySts(r)}
										bind:value={r.legacySts}
										onfocus={handleFocus}
										placeholder="-"
										aria-invalid={isInv}
										class="h-7.5 w-16 rounded-lg border text-center font-mono text-xs font-semibold transition-all focus:outline-none disabled:bg-slate-100 disabled:opacity-45 dark:disabled:bg-zinc-800 {isInv
											? 'border-red-400 bg-red-50/70 text-red-900 ring-1 ring-red-400/50 dark:border-red-700 dark:bg-red-950/40 dark:text-red-200'
											: isStsMod
												? 'border-amber-400 bg-amber-50/80 text-amber-900 ring-1 ring-amber-400/40 dark:border-amber-600 dark:bg-amber-950/30 dark:text-amber-200'
												: 'border-slate-300 bg-white text-slate-900 focus:border-blue-600 focus:ring-1 focus:ring-blue-600 dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100'}"
									/>
								</td>
							{/if}
							{#each sumatifCols as col (col.id)}
								{@const val = r.tp[col.id]}
								{@const isMod = origRow ? origRow.tp?.[col.id] !== val : false}
								{@const isInv = isSelInvalid(val)}
								{@const canCell = canEditTpForRow(r, col)}
								<td class="border-r border-b border-slate-200/70 p-1 dark:border-zinc-800">
									<input
										type="text"
										inputmode="decimal"
										data-row={rowIndex}
										data-col={colNavIndex(`tp:${col.id}`)}
										disabled={!canCell}
										bind:value={r.tp[col.id]}
										onfocus={handleFocus}
										placeholder="-"
										aria-invalid={isInv}
										class="h-7.5 w-16 rounded-lg border text-center font-mono text-xs font-semibold transition-all focus:outline-none disabled:bg-slate-100 disabled:opacity-45 dark:disabled:bg-zinc-800 {isInv
											? 'border-red-400 bg-red-50/70 text-red-900 ring-1 ring-red-400/50 dark:border-red-700 dark:bg-red-950/40 dark:text-red-200'
											: isMod
												? 'border-amber-400 bg-amber-50/80 text-amber-900 ring-1 ring-amber-400/40 dark:border-amber-600 dark:bg-amber-950/30 dark:text-amber-200'
												: 'border-slate-300 bg-white text-slate-900 focus:border-blue-600 focus:ring-1 focus:ring-blue-600 dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100'}"
									/>
								</td>
							{/each}
							{#if emptySumatif}
								<td
									class="border-r border-b border-slate-200/70 bg-slate-50/50 dark:border-zinc-800 dark:bg-zinc-900/50"
								></td>
							{/if}

							<!-- NA (S) -->
							<td
								class="border-r border-b border-teal-200/70 bg-teal-50/80 px-2 font-mono text-xs font-bold text-teal-900 tabular-nums dark:border-teal-900/50 dark:bg-teal-950/35 dark:text-teal-200"
								title={judulNa}
							>
								{formatScore(naS)}
							</td>

							{#if hasUts}
								{@const isUtsMod = origRow && origRow.nilaiUts !== r.nilaiUts}
								{@const isInv = isSelInvalid(r.nilaiUts)}
								<td class="border-r border-b border-slate-200/70 p-1 dark:border-zinc-800">
									<input
										type="text"
										inputmode="decimal"
										data-row={rowIndex}
										data-col={colNavIndex('nilaiUts')}
										aria-label="STS {r.nama}"
										disabled={!r.canNilai || isTerkunci || !bobotBaris(r).pengaturanSts}
										bind:value={r.nilaiUts}
										onfocus={handleFocus}
										placeholder="-"
										aria-invalid={isInv}
										class="h-7.5 w-16 rounded-lg border text-center font-mono text-xs font-semibold transition-all focus:outline-none disabled:bg-slate-100 disabled:opacity-45 dark:disabled:bg-zinc-800 {isInv
											? 'border-red-400 bg-red-50/70 text-red-900 ring-1 ring-red-400/50 dark:border-red-700 dark:bg-red-950/40 dark:text-red-200'
											: isUtsMod
												? 'border-amber-400 bg-amber-50/80 text-amber-900 ring-1 ring-amber-400/40 dark:border-amber-600 dark:bg-amber-950/30 dark:text-amber-200'
												: 'border-slate-300 bg-white text-slate-900 focus:border-blue-600 focus:ring-1 focus:ring-blue-600 dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100'}"
									/>
								</td>
							{/if}
							<!-- Sumatif AS (AS) inputs -->
							{#if usesLegacySas}
								{@const isInv = isSelInvalid(r.legacySas)}
								<td class="border-r border-b border-slate-200/70 p-1 dark:border-zinc-800">
									<input
										type="text"
										inputmode="decimal"
										data-row={rowIndex}
										data-col={colNavIndex('legacySas')}
										disabled={!r.canNilai || isTerkunci}
										bind:value={r.legacySas}
										onfocus={handleFocus}
										placeholder="-"
										aria-invalid={isInv}
										class="h-7.5 w-16 rounded-lg border text-center font-mono text-xs font-semibold transition-all focus:outline-none disabled:bg-slate-100 disabled:opacity-45 dark:disabled:bg-zinc-800 {isInv
											? 'border-red-400 bg-red-50/70 text-red-900 ring-1 ring-red-400/50 dark:border-red-700 dark:bg-red-950/40 dark:text-red-200'
											: isSasMod
												? 'border-amber-400 bg-amber-50/80 text-amber-900 ring-1 ring-amber-400/40 dark:border-amber-600 dark:bg-amber-950/30 dark:text-amber-200'
												: 'border-slate-300 bg-white text-slate-900 focus:border-blue-600 focus:ring-1 focus:ring-blue-600 dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100'}"
									/>
								</td>
							{:else}
								{#each asCols as col (col.id)}
									{@const val = r.tp[col.id]}
									{@const isMod = origRow ? origRow.tp?.[col.id] !== val : false}
									{@const isInv = isSelInvalid(val)}
									{@const canCell = canEditTpForRow(r, col)}
									<td class="border-r border-b border-slate-200/70 p-1 dark:border-zinc-800">
										<input
											type="text"
											inputmode="decimal"
											data-row={rowIndex}
											data-col={colNavIndex(`tp:${col.id}`)}
											disabled={!canCell}
											bind:value={r.tp[col.id]}
											onfocus={handleFocus}
											placeholder="-"
											aria-invalid={isInv}
											class="h-7.5 w-16 rounded-lg border text-center font-mono text-xs font-semibold transition-all focus:outline-none disabled:bg-slate-100 disabled:opacity-45 dark:disabled:bg-zinc-800 {isInv
												? 'border-red-400 bg-red-50/70 text-red-900 ring-1 ring-red-400/50 dark:border-red-700 dark:bg-red-950/40 dark:text-red-200'
												: isMod
													? 'border-amber-400 bg-amber-50/80 text-amber-900 ring-1 ring-amber-400/40 dark:border-amber-600 dark:bg-amber-950/30 dark:text-amber-200'
													: 'border-slate-300 bg-white text-slate-900 focus:border-blue-600 focus:ring-1 focus:ring-blue-600 dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100'}"
										/>
									</td>
								{/each}
							{/if}

							<!-- NA (AS) -->
							<td
								class="border-r border-b border-teal-200/70 bg-teal-50/80 px-2 font-mono text-xs font-bold text-teal-900 tabular-nums dark:border-teal-900/50 dark:bg-teal-950/35 dark:text-teal-200"
								title={judulNa}
							>
								{formatScore(naAs)}
							</td>

							<!-- AKHIR (formula) -->
							<td
								class="border-r border-b border-teal-300/70 bg-teal-100/80 px-2.5 font-mono text-xs font-bold tabular-nums dark:border-teal-800/60 dark:bg-teal-900/40"
								title={hasRev
									? `Nilai rumus: ${formatScore(naAsli)}. Nilai rapor aktif memakai Revisi: ${formatScore(revNum)}`
									: `Nilai Akhir rumus: ${formatScore(naAsli)}`}
							>
								{#if naAsli != null}
									<span
										class={hasRev
											? 'text-teal-700/60 line-through dark:text-teal-300/60'
											: naAsli >= kkm
												? 'text-teal-950 dark:text-teal-100'
												: 'text-amber-800 dark:text-amber-300'}
									>
										{formatScore(naAsli)}
									</span>
								{:else}
									<span class="text-teal-700/40 dark:text-teal-400/40">-</span>
								{/if}
							</td>

							<!-- REVISI (optional override) -->
							<td class="border-b border-slate-200/70 p-1 dark:border-zinc-800">
								<input
									type="text"
									inputmode="decimal"
									data-row={rowIndex}
									data-col={colNavIndex('revisi')}
									disabled={!r.canNilai || isTerkunci}
									bind:value={r.revisi}
									onfocus={handleFocus}
									placeholder=""
									aria-label="Revisi nilai {r.nama}"
									aria-invalid={isRevInv}
									class="h-7.5 w-20 rounded-lg border text-center font-mono text-xs font-bold transition-all focus:outline-none disabled:bg-slate-100 disabled:opacity-45 dark:disabled:bg-zinc-800 {isRevInv
										? 'border-red-400 bg-red-50/70 text-red-900 ring-1 ring-red-400/50 dark:border-red-700 dark:bg-red-950/40 dark:text-red-200'
										: isRevMod
											? 'border-amber-400 bg-amber-50/80 text-amber-900 ring-1 ring-amber-400/40 dark:border-amber-600 dark:bg-amber-950/30 dark:text-amber-200'
											: hasRev
												? 'border-teal-500 bg-teal-50/60 text-teal-900 dark:border-teal-600 dark:bg-teal-950/40 dark:text-teal-200'
												: 'border-slate-300 bg-white text-slate-900 focus:border-blue-600 focus:ring-1 focus:ring-blue-600 dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100'}"
								/>
							</td>
						</tr>
					{/each}
				{/if}
			</tbody>
		</table>
	</div>
</div>

<!-- Mobile sticky bottom action bar -->
<div
	class="fixed inset-x-0 bottom-0 z-40 border-t border-slate-200 bg-white/95 backdrop-blur-sm md:hidden dark:border-zinc-800 dark:bg-zinc-900/95"
>
	<div
		class="mx-auto flex max-w-3xl flex-wrap items-center gap-2 px-3 pt-2.5 pb-[max(0.625rem,env(safe-area-inset-bottom))]"
	>
		<div class="min-w-0 flex-1 {isDirty ? 'max-[440px]:basis-full' : ''}">
			{#if unsavedCount}
				<p
					class="flex items-center gap-1.5 text-xs font-semibold text-amber-700 dark:text-amber-300"
				>
					<span class="h-2 w-2 rounded-full bg-amber-500"></span>
					{unsavedCount} nilai belum disimpan
				</p>
			{:else}
				<p
					class="flex items-center gap-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-400"
				>
					<Icon name="check" class="h-3.5 w-3.5" />
					Semua tersimpan
				</p>
			{/if}
		</div>
		{#if isDirty}
			<button
				type="button"
				class="ml-auto inline-flex h-11 shrink-0 items-center justify-center rounded-xl border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 disabled:opacity-50 dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-200"
				onclick={resetChanges}
				disabled={saving}
			>
				Batal
			</button>
		{/if}
		{@render stsAction()}
		<button
			type="button"
			class="inline-flex h-11 shrink-0 items-center justify-center gap-1.5 rounded-xl bg-blue-600 px-3 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-blue-500"
			onclick={saveAll}
			disabled={saving || !isDirty || isTerkunci || !canEdit}
			aria-disabled={saving || !isDirty || isTerkunci || !canEdit}
		>
			{#if saving}
				<span class="loading loading-spinner loading-xs" aria-hidden="true"></span>
				Menyimpan...
			{:else}
				<Icon name="save" class="h-4 w-4" />
				Simpan
			{/if}
		</button>
	</div>
</div>

<!-- ==================== MODAL 1: LIHAT DETAIL KOLOM ==================== -->
{#if detailModal}
	{@const stats = calcDetailStats(detailModal)}
	<div
		class="modal modal-open modal-bottom bg-slate-950/45 backdrop-blur-[2px] sm:modal-middle"
		role="dialog"
		aria-label="Detail kolom penilaian"
	>
		<div
			class="modal-box w-full max-w-md rounded-t-2xl border border-slate-200/80 bg-white p-4 pb-[max(1.25rem,env(safe-area-inset-bottom))] text-slate-900 shadow-2xl sm:rounded-2xl sm:p-5 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-100"
		>
			<div
				class="flex items-start justify-between gap-2 border-b border-slate-100 pb-3 dark:border-zinc-800"
			>
				<div>
					<p class="text-[11px] font-semibold text-blue-600 uppercase dark:text-blue-400">
						{groupTitle(detailModal.jenis)}
					</p>
					<h3 class="mt-0.5 text-base font-bold">{detailModal.label}</h3>
				</div>
				<button
					type="button"
					onclick={() => (detailModal = null)}
					aria-label="Tutup"
					class="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-zinc-800"
				>
					<Icon name="close" class="h-4 w-4" />
				</button>
			</div>

			<div class="mt-3 space-y-3 text-xs">
				<div class="grid grid-cols-3 gap-2">
					<div class="rounded-xl bg-slate-50 p-2.5 text-center dark:bg-zinc-800/60">
						<p class="text-[10px] font-medium text-slate-500 dark:text-zinc-400">
							{detailModal.jenis === 'formatif' ? 'Bobot Lingkup' : 'Bobot'}
						</p>
						<p class="mt-0.5 font-mono text-sm font-bold text-slate-900 dark:text-zinc-100">
							{formatPercent(detailModal.bobot)}%
						</p>
						{#if detailModal.jenis === 'formatif' && detailModal.col}
							<p class="text-[11px] font-semibold text-blue-700 dark:text-blue-300">
								TP {formatTpShare(detailModal.col.id)}%
							</p>
						{/if}
					</div>
					<div class="rounded-xl bg-slate-50 p-2.5 text-center dark:bg-zinc-800/60">
						<p class="text-[10px] font-medium text-slate-500 dark:text-zinc-400">Terisi</p>
						<p class="mt-0.5 font-mono text-sm font-bold text-slate-900 dark:text-zinc-100">
							{stats.filled}/{stats.total}
						</p>
					</div>
					<div class="rounded-xl bg-slate-50 p-2.5 text-center dark:bg-zinc-800/60">
						<p class="text-[10px] font-medium text-slate-500 dark:text-zinc-400">Rata Kelas</p>
						<p class="mt-0.5 font-mono text-sm font-bold text-teal-700 dark:text-teal-300">
							{formatScore(stats.avg)}
						</p>
					</div>
				</div>

				{#if detailModal.teknikNama}
					<p class="text-slate-600 dark:text-zinc-400">
						Teknik Penilaian: <strong class="text-slate-900 dark:text-zinc-100"
							>{detailModal.teknikNama}</strong
						>
					</p>
				{/if}

				<div
					class="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3 dark:border-zinc-800 dark:bg-zinc-800/40"
				>
					<p
						class="text-[10px] font-semibold tracking-wide text-slate-500 uppercase dark:text-zinc-400"
					>
						Tujuan Pembelajaran / Keterangan
					</p>
					<p class="mt-1 leading-relaxed text-slate-800 dark:text-zinc-200">
						{detailModal.deskripsi}
					</p>
					{#if detailModal.jenis === 'formatif' && detailModal.col?.deskripsiDiRapor === false}
						<p class="mt-2 text-xs text-slate-600 dark:text-zinc-300">
							Nilai dihitung sesuai bobot formatif. Deskripsi TP ini tidak muncul di rapor.
						</p>
					{:else if detailModal.jenis === 'sumatif'}
						<div
							class="mt-2 space-y-1 border-t border-slate-200 pt-2 leading-relaxed dark:border-zinc-700"
						>
							<p>
								<strong>Contoh Informatika</strong> · Praktik laporan Word 85, tabel biaya servis
								Excel 90, dan presentasi PowerPoint 80. Jika bobotnya sama, rata-rata S adalah
								<strong>85</strong>.
							</p>
							<p>
								Jika hanya ada satu kolom S, isi 85. Jika tiap praktik punya kolom S sendiri, isi
								nilai masing-masing. Aplikasi menghitung rata-ratanya.
							</p>
						</div>
					{/if}
				</div>
			</div>

			<div
				class="mt-5 flex flex-wrap justify-end gap-2 border-t border-slate-100 pt-4 dark:border-zinc-800"
			>
				{#if canEdit && !isTerkunci}
					<button
						type="button"
						class="inline-flex h-10 items-center justify-center gap-1.5 rounded-xl border border-[#7e8b9b] bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 sm:h-9 dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100"
						onclick={() => {
							const d = detailModal;
							detailModal = null;
							if (d) openBulkModal(d.kind, d.label, d.col?.id);
						}}
					>
						<Icon name="copy" class="h-3.5 w-3.5" />
						Isi Sekaligus
					</button>
				{/if}
				{#if canManageStructure && detailModal.jenis === 'formatif' && detailModal.lingkupGroup}
					<button
						type="button"
						class="inline-flex h-10 items-center justify-center gap-1.5 rounded-xl border border-blue-200 bg-blue-50 px-3 text-xs font-semibold text-blue-700 hover:bg-blue-100 sm:h-9 dark:border-blue-900/60 dark:bg-blue-950/50 dark:text-blue-300"
						onclick={() => {
							const group = detailModal?.lingkupGroup;
							detailModal = null;
							if (group) openBobotLingkupModal(group);
						}}
					>
						Ubah Bobot Lingkup
					</button>
				{/if}
				{#if canManageStructure}
					<button
						type="button"
						class="inline-flex h-10 items-center justify-center gap-1.5 rounded-xl bg-blue-600 px-3.5 text-xs font-semibold text-white hover:bg-blue-700 sm:h-9"
						onclick={() => {
							const d = detailModal;
							detailModal = null;
							if (!d) return;
							if (d.kind === 'tp' && d.col) openEditColModal(d.col);
							else if (d.kind === 'legacySts') openMaterializeLegacyModal('sumatif');
							else openMaterializeLegacyModal('as');
						}}
					>
						<Icon name="edit" class="h-3.5 w-3.5" />
						Edit Kolom
					</button>
				{/if}
			</div>
		</div>
		<button
			type="button"
			aria-label="Tutup"
			class="modal-backdrop bg-transparent"
			onclick={() => (detailModal = null)}
		></button>
	</div>
{/if}

<!-- ==================== MODAL 2: TAMBAH / EDIT KOLOM ==================== -->
{#if colFormModal}
	<div
		class="modal modal-open modal-bottom bg-slate-950/45 backdrop-blur-[2px] sm:modal-middle"
		role="dialog"
		aria-label="Kelola kolom penilaian"
	>
		<div
			class="modal-box max-h-[90dvh] w-full max-w-md overflow-y-auto rounded-t-2xl border border-slate-200/80 bg-white p-4 pb-[max(1.25rem,env(safe-area-inset-bottom))] text-slate-900 shadow-2xl sm:rounded-2xl sm:p-5 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-100"
		>
			<h3 class="border-b border-slate-100 pb-3 text-base font-bold dark:border-zinc-800">
				{#if colFormModal.mode === 'create'}
					Tambah Kolom {groupTitle(colFormModal.jenisAsesmen)}
				{:else}
					Edit Kolom {groupTitle(colFormModal.jenisAsesmen)}
				{/if}
			</h3>

			<form class="mt-4 space-y-3.5" onsubmit={submitColForm}>
				{#if colFormModal.jenisAsesmen === 'formatif'}
					<div>
						<label
							for="col-lingkup-input"
							class="mb-1 block text-xs font-semibold text-slate-700 dark:text-zinc-300"
						>
							Lingkup Materi
						</label>
						<input
							id="col-lingkup-input"
							type="text"
							bind:value={colFormModal.lingkupMateri}
							list="formatif-lingkup-options"
							placeholder="Contoh: Fase E / Bab 1"
							class="h-11 w-full rounded-xl border border-[#7e8b9b] bg-white px-3 text-sm text-slate-900 focus:border-blue-600 focus:outline-none sm:h-9 sm:text-xs dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100"
						/>
						{#if formatifLingkupSuggestions.length > 0}
							<datalist id="formatif-lingkup-options">
								{#each formatifLingkupSuggestions as suggestion (suggestion)}
									<option value={suggestion}></option>
								{/each}
							</datalist>
						{/if}
						<div class="mt-1.5 flex flex-wrap items-center justify-between gap-2">
							<p class="text-[11px] text-slate-500 dark:text-zinc-400">
								Atur bobot tiap TP lewat persentase di bawah nama TP pada tabel nilai.
							</p>
							{#if colFormModal.mode === 'edit' && colFormModal.lingkupGroup}
								<button
									type="button"
									class="text-[11px] font-semibold text-blue-700 underline underline-offset-2 hover:text-blue-900 dark:text-blue-300"
									onclick={() => {
										const group = colFormModal?.lingkupGroup;
										colFormModal = null;
										if (group) openBobotLingkupModal(group);
									}}
								>
									Atur bobot lingkup ({formatPercent(colFormModal.lingkupGroup.bobot)}%)
								</button>
							{/if}
						</div>
					</div>
				{:else}
					<div class="grid grid-cols-1 gap-3 sm:grid-cols-3">
						<div class="sm:col-span-2">
							<label
								for="col-lingkup-input"
								class="mb-1 block text-xs font-semibold text-slate-700 dark:text-zinc-300"
							>
								Label Kolom / Lingkup
							</label>
							<input
								id="col-lingkup-input"
								type="text"
								bind:value={colFormModal.lingkupMateri}
								placeholder={colFormModal.jenisAsesmen === 'sumatif'
									? 'Misalnya, praktik membuat laporan'
									: 'Sumatif akhir semester'}
								class="h-11 w-full rounded-xl border border-[#7e8b9b] bg-white px-3 text-sm text-slate-900 focus:border-blue-600 focus:outline-none sm:h-9 sm:text-xs dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100"
							/>
						</div>
						<div>
							<label
								for="col-bobot-input"
								class="mb-1 block text-xs font-semibold text-slate-700 dark:text-zinc-300"
							>
								Bobot Kolom
							</label>
							<input
								id="col-bobot-input"
								type="text"
								inputmode="decimal"
								placeholder="1"
								bind:value={colFormModal.bobot}
								onfocus={(e) => e.currentTarget.select()}
								required
								class="h-11 w-full rounded-xl border border-[#7e8b9b] bg-white px-3 text-center font-mono text-sm font-bold text-slate-900 focus:border-blue-600 focus:outline-none sm:h-9 sm:text-xs dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100"
							/>
						</div>
					</div>
					<p class="-mt-1.5 text-[11px] text-slate-500 dark:text-zinc-400">
						Bobot kolom adalah angka pengali untuk rata-rata kelompok ini (mis. 1, 2, atau 25; angka
						sama berarti rata-rata biasa).
					</p>
				{/if}

				{#if teknikList.length > 0}
					<div>
						<label
							for="col-teknik-select"
							class="mb-1 block text-xs font-semibold text-slate-700 dark:text-zinc-300"
						>
							Teknik Penilaian (opsional)
						</label>
						<select
							id="col-teknik-select"
							bind:value={colFormModal.teknikPenilaianId}
							class="app-select h-11 w-full rounded-xl border border-[#7e8b9b] bg-white px-3 text-sm text-slate-900 focus:border-blue-600 focus:outline-none sm:h-9 sm:text-xs dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100"
						>
							<option value="">Tanpa teknik khusus</option>
							{#each teknikList as tk (tk.id)}
								<option value={String(tk.id)}>{tk.nama} ({tk.singkatan})</option>
							{/each}
						</select>
					</div>
				{/if}

				{#if colFormModal.jenisAsesmen === 'formatif'}
					<div>
						<label
							for="col-rapor-select"
							class="mb-1 block text-xs font-semibold text-slate-700 dark:text-zinc-300"
						>
							Masukkan TP ke deskripsi rapor?
						</label>
						<select
							id="col-rapor-select"
							value={showInReport ? '1' : '0'}
							onchange={(event) => {
								if (colFormModal) colFormModal.deskripsiDiRapor = event.currentTarget.value === '1';
							}}
							class="app-select h-11 w-full rounded-xl border border-[#7e8b9b] bg-white px-3 text-sm text-slate-900 focus:border-blue-600 focus:outline-none sm:h-9 sm:text-xs dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100"
						>
							<option value="1">Ya, gunakan deskripsi TP</option>
							<option value="0">Tidak, hanya hitung nilainya</option>
						</select>
					</div>
				{/if}

				{#if colFormModal.jenisAsesmen === 'sumatif' && editableMapelId}
					<GenerateSumatif
						mapelId={editableMapelId}
						lingkup={colFormModal.lingkupMateri}
						teknikId={colFormModal.teknikPenilaianId}
						{teknikList}
						tujuan={orderedFormatifCols.filter((t) => t.mataPelajaranId === editableMapelId)}
						startOpen={!!colFormModal.generate}
						disabled={colFormSaving}
						onPick={(deskripsi, lingkup, teknik) => {
							if (!colFormModal) return;
							colFormModal.deskripsi = deskripsi;
							if (teknik != null && teknikList.some((t) => t.id === teknik))
								colFormModal.teknikPenilaianId = String(teknik);
							if (lingkup && colFormModal.mode !== 'edit') colFormModal.lingkupMateri = lingkup;
						}}
					/>
				{/if}
				<div>
					<label
						for="col-deskripsi-input"
						class="mb-1 block text-xs font-semibold text-slate-700 dark:text-zinc-300"
					>
						{optionalObservation
							? 'Keterangan observasi (opsional)'
							: colFormModal.jenisAsesmen === 'sumatif'
								? 'Deskripsi asesmen Sumatif (S)'
								: 'Deskripsi Tujuan Pembelajaran (TP)'}
					</label>
					<textarea
						id="col-deskripsi-input"
						rows="3"
						bind:value={colFormModal.deskripsi}
						required={!optionalObservation}
						placeholder={optionalObservation
							? 'Misalnya, keaktifan saat diskusi kelompok'
							: colFormModal.jenisAsesmen === 'sumatif'
								? 'Misalnya, menghitung biaya servis dengan rumus Excel'
								: 'Misalnya, memahami konsep jaringan komputer dan penerapannya'}
						class="w-full rounded-xl border border-[#7e8b9b] bg-white p-3 text-sm text-slate-900 focus:border-blue-600 focus:outline-none sm:text-xs dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100"
					></textarea>
					{#if !showInReport}
						<p class="mt-1 text-xs text-slate-600 dark:text-zinc-300">
							Nilai tetap dihitung sesuai bobot formatif. Deskripsi TP ini tidak muncul di rapor.
						</p>
					{:else if colFormModal.jenisAsesmen !== 'as'}
						<p class="mt-1 text-[11px] text-slate-500 dark:text-zinc-400">
							Deskripsi ini dipakai otomatis untuk menyusun kalimat Capaian Kompetensi di rapor.
						</p>
					{/if}
				</div>

				<div
					class="mt-5 flex justify-end gap-2 border-t border-slate-100 pt-4 dark:border-zinc-800"
				>
					<button
						type="button"
						class="inline-flex h-11 flex-1 items-center justify-center rounded-xl border border-[#7e8b9b] bg-white px-3.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 sm:h-9 sm:flex-none dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100"
						onclick={() => (colFormModal = null)}
						disabled={colFormSaving}
					>
						Batal
					</button>
					<button
						type="submit"
						class="inline-flex h-11 flex-1 items-center justify-center gap-1.5 rounded-xl bg-blue-600 px-4 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50 sm:h-9 sm:flex-none"
						disabled={colFormSaving}
					>
						{#if colFormSaving}
							<span class="loading loading-spinner loading-xs" aria-hidden="true"></span>
							Menyimpan...
						{:else}
							<Icon name="save" class="h-3.5 w-3.5" />
							Simpan Kolom
						{/if}
					</button>
				</div>
			</form>
		</div>
		<button
			type="button"
			aria-label="Tutup"
			class="modal-backdrop bg-transparent"
			onclick={() => (colFormModal = null)}
		></button>
	</div>
{/if}

<!-- ==================== MODAL 3: HAPUS KOLOM ==================== -->
{#if deleteModalCol}
	<div
		class="modal modal-open modal-bottom bg-slate-950/45 backdrop-blur-[2px] sm:modal-middle"
		role="dialog"
		aria-label="Konfirmasi hapus kolom"
	>
		<div
			class="modal-box w-full max-w-md rounded-t-2xl border border-slate-200/80 bg-white p-4 pb-[max(1.25rem,env(safe-area-inset-bottom))] text-slate-900 shadow-2xl sm:rounded-2xl sm:p-5 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-100"
		>
			<h3
				class="border-b border-slate-100 pb-3 text-base font-bold text-red-700 dark:border-zinc-800 dark:text-red-400"
			>
				Hapus Kolom {deleteModalCol.label}?
			</h3>
			<p class="mt-3 text-xs leading-relaxed text-slate-600 dark:text-zinc-300">
				Seluruh nilai peserta didik pada kolom <strong>{deleteModalCol.label}</strong> akan ikut terhapus
				dan nilai akhir dihitung ulang secara otomatis.
			</p>
			<div class="mt-5 flex justify-end gap-2 border-t border-slate-100 pt-4 dark:border-zinc-800">
				<button
					type="button"
					class="inline-flex h-11 flex-1 items-center justify-center rounded-xl border border-[#7e8b9b] bg-white px-3.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 sm:h-9 sm:flex-none dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100"
					onclick={() => (deleteModalCol = null)}
					disabled={deletingCol}
				>
					Batal
				</button>
				<button
					type="button"
					class="inline-flex h-11 flex-1 items-center justify-center gap-1.5 rounded-xl bg-red-600 px-4 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50 sm:h-9 sm:flex-none"
					onclick={confirmDeleteCol}
					disabled={deletingCol}
				>
					{#if deletingCol}
						Menghapus...
					{:else}
						Hapus Kolom
					{/if}
				</button>
			</div>
		</div>
		<button
			type="button"
			aria-label="Tutup"
			class="modal-backdrop bg-transparent"
			onclick={() => (deleteModalCol = null)}
		></button>
	</div>
{/if}

<!-- ==================== MODAL 4: BOBOT KELOMPOK MAPEL ==================== -->
{#if bobotModalOpen}
	<BobotMapelModal
		{tujuanList}
		students={muridList}
		weights={bobotPerMapel}
		subject={mapelNama}
		locked={isTerkunci || !canEdit}
		dirty={isDirty || saving}
		close={() => (bobotModalOpen = false)}
	/>
{/if}

<!-- ==================== MODAL 5: ISI KOLOM SEKALIGUS ==================== -->
{#if bulkModalCol}
	<div
		class="modal modal-open modal-bottom bg-slate-950/45 backdrop-blur-[2px] sm:modal-middle"
		role="dialog"
		aria-label="Isi kolom sekaligus"
	>
		<div
			class="modal-box w-full max-w-md rounded-t-2xl border border-slate-200/80 bg-white p-4 pb-[max(1.25rem,env(safe-area-inset-bottom))] text-slate-900 shadow-2xl sm:rounded-2xl sm:p-5 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-100"
		>
			<h3
				class="flex items-center gap-2 border-b border-slate-100 pb-3 text-base font-bold dark:border-zinc-800"
			>
				<span aria-hidden="true" class="text-blue-600 dark:text-blue-400">
					<Icon name="copy" class="h-4 w-4" />
				</span>
				<span>Isi Kolom {bulkModalCol.label} Sekaligus</span>
			</h3>
			<p class="mt-3 text-xs leading-relaxed text-slate-500 dark:text-zinc-400">
				Nilai berlaku untuk peserta didik yang tampil dan bisa dinilai pada kolom
				<strong class="text-slate-800 dark:text-zinc-200">{bulkModalCol.label}</strong>. Kosongkan
				untuk menghapus nilai mereka di kolom ini.
			</p>

			<div class="mt-3">
				<label
					class="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-zinc-300"
					for="bulk-input-field">Nilai (0 - 100)</label
				>
				<input
					id="bulk-input-field"
					type="text"
					inputmode="decimal"
					placeholder="Contoh: 85"
					bind:value={bulkValueInput}
					class="h-11 w-full rounded-xl border border-[#7e8b9b] bg-white px-3 text-center font-mono text-base font-bold text-slate-900 focus:border-blue-600 focus:outline-none dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100"
				/>
			</div>

			<div class="mt-5 flex justify-end gap-2 border-t border-slate-100 pt-4 dark:border-zinc-800">
				<button
					type="button"
					class="inline-flex h-11 flex-1 items-center justify-center rounded-xl border border-[#7e8b9b] bg-white px-3.5 text-xs font-semibold text-slate-700 shadow-2xs transition-colors hover:bg-slate-50 sm:h-9 sm:flex-none dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800"
					onclick={() => (bulkModalCol = null)}
				>
					Batal
				</button>
				<button
					type="button"
					class="inline-flex h-11 flex-1 items-center justify-center rounded-xl bg-blue-600 px-4 text-xs font-semibold text-white transition-colors hover:bg-blue-700 sm:h-9 sm:flex-none dark:bg-blue-500 dark:hover:bg-blue-600"
					onclick={applyBulkValue}
				>
					Terapkan Nilai
				</button>
			</div>
		</div>
		<button
			type="button"
			aria-label="Tutup"
			class="modal-backdrop bg-transparent"
			onclick={() => (bulkModalCol = null)}
		></button>
	</div>
{/if}

{#if tpWeightModal}
	<BobotTpModal
		mapelId={tpWeightModal.mapelId}
		tpId={tpWeightModal.tpId}
		lingkup={tpWeightModal.group.lingkupMateri}
		columns={tpWeightModal.group.cols}
		close={() => (tpWeightModal = null)}
	/>
{/if}

<!-- ==================== MODAL 6: UBAH BOBOT LINGKUP MATERI ==================== -->
{#if bobotLingkupModal}
	<BobotLingkupModal
		{...bobotLingkupModal}
		mapelNama={bobotLingkupModal.groups[0].cols[0].mapelNama || mapelNama}
		close={() => (bobotLingkupModal = null)}
	/>
{/if}

<style>
	.score-heading {
		min-width: 7rem;
		border-right: 1px solid var(--color-slate-200);
		border-bottom: 1px solid var(--color-slate-200);
		background: var(--color-slate-50);
		color: var(--color-slate-800);
		padding: 0.5rem;
		font-size: 0.71875rem;
		font-weight: 600;
		vertical-align: middle;
	}
	.column-action {
		display: inline-flex;
		width: 1.75rem;
		height: 1.75rem;
		align-items: center;
		justify-content: center;
		border-width: 1px;
		border-radius: 0.5rem;
		transition:
			background-color 140ms,
			box-shadow 140ms;
	}
	.column-action:hover {
		box-shadow: 0 1px 3px rgb(15 23 42 / 8%);
	}
	:global([data-theme='dark']) .score-heading {
		border-color: var(--color-zinc-700);
		background: var(--color-zinc-800);
		color: var(--color-zinc-100);
	}
</style>
