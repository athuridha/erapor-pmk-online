import { groupFormatifByLingkup, tpShares } from '$lib/nilai-sumatif-lingkup';
import type { StsPlan } from '$lib/penilaian-sts';
import type { Row } from 'exceljs';

import type { ModeNa } from '$lib/tampilan-na';
import type { Cell, Workbook } from 'exceljs';
import { formatNamaPeserta } from '$lib/nama-peserta';
import {
	MATRIX_FIRST_ROW,
	MATRIX_KEYS_ROW,
	MATRIX_VERSION,
	type BobotNilai,
	type JenisKolom,
	type KelompokNilai,
	type KolomNilai
} from './kolom-nilai';

type MuridRow = {
	nilaiUts?: number | null;
	nama: string;
	mapelId: number | null;
	naLingkup?: number | null;
	sts?: number | null;
	sas?: number | null;
	nilaiRevisi?: number | null;
	tpScores?: Record<number, number | null>;
};

type TemplateOptions = {
	modeNa: ModeNa;
	mapelName?: string;
	kelasName?: string;
	daftarMurid: MuridRow[];
	kelompok: KelompokNilai[];
	bobot: BobotNilai;
	bobotPerMapel?: Record<number, BobotNilai>;
};

const sections = [
	{ jenis: 'F', label: 'FORMATIF (F)', key: 'lingkup', bg: 'EFF6FF', ink: '1C398E' },
	{ jenis: 'S', label: 'SUMATIF (S)', key: 'sts', bg: 'FFFBEB', ink: '7B3306' },
	{ jenis: 'AS', label: 'SUMATIF AKHIR (AS)', key: 'sas', bg: 'F0F9FF', ink: '0C4A6E' }
] as const;
const teal = '00786F';
const short = (text: string, limit: number) =>
	text.length > limit ? text.slice(0, limit - 1).trimEnd() + '…' : text;
const percent = (value: number) => String(Math.round(value * 100) / 100).replace('.', ',') + '%';
const color = (hex: string) => ({ argb: 'FF' + hex });
const line = { style: 'thin', color: color('DCE5F0') } as const;
const numberFormat = '0.00';
function style(cell: Cell, background: string, ink: string, bold = false, left = false) {
	cell.fill = { type: 'pattern', pattern: 'solid', fgColor: color(background) };
	cell.font = { name: 'Calibri', size: 10, bold, color: color(ink) };
	cell.alignment = {
		horizontal: left ? 'left' : 'center',
		vertical: 'middle',
		wrapText: true,
		indent: left ? 1 : 0
	};
	cell.border = { top: line, right: line, bottom: line, left: line };
}

// COUNT includes numeric zero and omits blanks, including empty formula results.
type WeightedRef = { ref: string; weight: number };
function mean(refs: WeightedRef[], round = false) {
	const numerator = refs.map(({ ref, weight }) => 'SUM(' + ref + ')*' + weight).join('+');
	const denominator = refs.map(({ ref, weight }) => 'COUNT(' + ref + ')*' + weight).join('+');
	const average = '(' + numerator + ')/(' + denominator + ')';
	const result = round ? 'ROUND(' + average + ',2)' : average;
	const fallback = refs.some((r) => r.weight === 0)
		? 'IFERROR(ROUND(AVERAGE(' + refs.map((r) => r.ref).join(',') + '),2),"")'
		: '""';
	// Keep ROUND inside the numeric branch. Some readers coerce an empty string to zero.
	return 'IF(' + denominator + '>0,' + result + ',' + fallback + ')';
}

function scoreCell(cell: Cell) {
	cell.dataValidation = {
		type: 'decimal',
		operator: 'between',
		allowBlank: true,
		formulae: [0, 100],
		showErrorMessage: true,
		errorStyle: 'stop',
		errorTitle: 'Nilai tidak valid',
		error: 'Masukkan angka 0 sampai 100 atau kosongkan sel.'
	};
}

type Positioned = {
	group: KelompokNilai;
	columns: { item: KolomNilai; index: number }[];
};

function periodFormula(entries: WeightedRef[]) {
	const counted = entries.filter((c) => c.weight > 0);
	const refs = counted.map((c) => c.ref).join(',');
	const sum = counted.map((c) => 'ROUND(' + c.ref + ',2)*' + c.weight).join('+');
	return {
		formula: 'IF(COUNT(' + refs + ')=' + counted.length + ',ROUND((' + sum + ')/100,2),"")'
	};
}

// Rebuild the selected groups before averaging. Automatic TP shares depend on the subset.
function selectedMidterm(columns: Positioned[], mapelId: number, ids: number[]) {
	const chosen = new Set(ids);
	const inputs = columns.flatMap(({ group, columns }) =>
		columns
			.filter(({ item }) => item.mapelId === mapelId)
			.map(({ item, index }) => ({
				...item,
				index,
				jenis: group.jenis,
				lingkupMateri: group.label
			}))
	);
	const f = inputs.filter((i) => i.jenis === 'F');
	const s = inputs.filter((i) => i.jenis === 'S' && i.id);
	const groups = groupFormatifByLingkup(f.filter((i) => chosen.has(i.id))).map((group) => {
		const shares = tpShares(group.cols);
		return {
			weight: group.bobot,
			cols: group.cols.map((i) => ({ index: i.index, weight: shares.get(i.id) ?? 0 }))
		};
	});
	return { groups, sumatif: s.filter((i) => chosen.has(i.id)), hasF: !!f.length, hasS: !!s.length };
}

function midtermFormula(
	row: Row,
	plan: StsPlan,
	selection: ReturnType<typeof selectedMidterm> | undefined,
	averages: string[],
	exam: string,
	helper: () => Cell
) {
	let [f, s] = averages;
	function averageRef(refs: WeightedRef[], round = true) {
		const cell = helper();
		if (refs.length) cell.value = { formula: mean(refs, round) };
		return 'Hitung!' + cell.address;
	}
	const input = ({ index, weight }: { index: number; weight: number }) => ({
		ref: 'Nilai!' + row.getCell(index).address,
		weight
	});
	if (selection?.hasF && plan.tengah.lingkup) {
		f = averageRef(
			selection.groups.map((g) => ({ ref: averageRef(g.cols.map(input), false), weight: g.weight }))
		);
	}
	if (selection?.hasS && plan.tengah.sts) s = averageRef(selection.sumatif.map(input));
	return periodFormula([
		{ ref: f, weight: plan.tengah.lingkup },
		{ ref: s, weight: plan.tengah.sts },
		{ ref: exam, weight: plan.tengah.uts }
	]);
}

export function fillTemplate(wb: Workbook, options: TemplateOptions) {
	const { daftarMurid, kelompok, bobot } = options;
	const langsung = options.modeNa === 'langsung';
	const hasUts =
		!!bobot.pengaturanSts ||
		Object.values(options.bobotPerMapel ?? {}).some((w) => w.pengaturanSts);
	const totalCols = (hasUts ? 9 : 7) + kelompok.reduce((n, g) => n + g.cols.length, 0);
	const sheet = wb.addWorksheet('Nilai', {
		pageSetup: {
			orientation: 'landscape',
			fitToPage: true,
			fitToWidth: 1,
			fitToHeight: 0,
			printTitlesRow: '1:4',
			margins: { top: 0.25, bottom: 0.25, left: 0.25, right: 0.25, header: 0.1, footer: 0.1 }
		},
		views: [
			{
				state: 'frozen',
				xSplit: 2,
				ySplit: MATRIX_KEYS_ROW,
				showGridLines: false,
				zoomScale: totalCols > 12 ? 85 : 95
			}
		]
	});
	const guide = wb.addWorksheet('Petunjuk', { views: [{ showGridLines: false }] });
	const calc = wb.addWorksheet('Hitung', { state: 'veryHidden' });
	wb.calcProperties.fullCalcOnLoad = true;
	const perMapel = options.bobotPerMapel ?? {};
	const header = (
		r: number,
		c: number,
		endRow: number,
		endCol: number,
		text: string,
		bg = 'F1F5F9',
		ink = '334155'
	) => {
		if (r !== endRow || c !== endCol) sheet.mergeCells(r, c, endRow, endCol);
		const cell = sheet.getCell(r, c);
		cell.value = text;
		style(cell, bg, ink, true);
	};
	// Keep class and subject identifiers in the same cells as older uploads.
	header(1, 1, 1, 2, options.mapelName ?? '', 'FFFFFF', '0F172A');
	header(2, 1, 2, 2, options.kelasName ?? '');
	sheet.getRow(1).height = Math.max(25, 15 * Math.ceil((options.mapelName?.length ?? 1) / 28));
	sheet.getRow(2).height = 34;
	sheet.getRow(3).height = 44;
	sheet.getRow(4).height = 36;
	// Machine keys travel with their columns. The server validates them against the class and subject.
	const keys = sheet.getRow(MATRIX_KEYS_ROW);
	keys.hidden = true;
	keys.getCell(1).value = MATRIX_VERSION;
	keys.getCell(2).value = 'nama';
	header(3, 1, 4, 1, 'No');
	header(3, 2, 4, 2, 'Nama Peserta Didik');
	sheet.getColumn(1).width = 6;
	sheet.getColumn(2).width = 29;

	guide.columns = [{ width: 14 }, { width: 29 }, { width: 22 }, { width: 52 }];
	const addNote = (text: string, title = false) => {
		const row = guide.addRow([text]);
		guide.mergeCells(row.number, 1, row.number, 4);
		style(row.getCell(1), title ? '1E3A8A' : 'F8FAFC', title ? 'FFFFFF' : '334155', title, true);
		row.height = 30;
	};
	addNote(
		[options.mapelName, options.kelasName].filter(Boolean).join('  ·  ') ||
			'Petunjuk pengisian nilai',
		true
	);
	addNote(
		'Isi sel putih dengan angka 0 sampai 100. Sel kosong mempertahankan nilai yang sudah tersimpan saat impor.'
	);
	addNote(
		'Gunakan (F) untuk umpan balik, (S) untuk hasil sumatif satu atau beberapa TP, dan (AS) untuk sumatif akhir semester.'
	);
	addNote(
		langsung
			? 'Bobot langsung. NA sudah dikalikan bobot tiap kelompok. Masukkan nilai asli pada kolom asesmen.'
			: 'Bobot di akhir. NA menampilkan rata-rata tiap kelompok. Bobot dihitung di kolom Akhir.'
	);
	const varies = Object.values(perMapel).some(
		(entry) =>
			JSON.stringify(entry.pengaturanSts?.tengah) !== JSON.stringify(bobot.pengaturanSts?.tengah) ||
			(entry.uts ?? 0) !== (bobot.uts ?? 0) ||
			sections.some(({ key }) => entry[key] !== bobot[key] || !!entry.merdeka !== !!bobot.merdeka)
	);
	const summary = hasUts
		? 'Isi nilai asli di kolom putih. Nilai Tengah Semester dan Akhir dihitung otomatis.'
		: varies
			? 'Bobot mengikuti mapel masing-masing murid.'
			: bobot.merdeka
				? bobot.sas === 0
					? 'Formatif untuk umpan balik. Nilai rapor hanya memakai Sumatif (S).'
					: 'Formatif untuk umpan balik. Nilai akhir muncul setelah S dan AS terisi.'
				: 'Nilai akhir mengikuti bobot mapel. Isi Revisi bila nilai rapor perlu diganti.';
	header(1, 3, 1, totalCols, summary, 'FFFFFF', '475569');
	addNote(
		varies
			? 'Bobot nilai akhir mengikuti mata pelajaran masing-masing peserta didik.'
			: 'Bobot nilai akhir   ' +
					sections.map(({ jenis, key }) => jenis + ' ' + percent(bobot[key])).join('   ·   ') +
					(hasUts ? '   ·   STS ' + percent(bobot.uts ?? 0) : '')
	);
	addNote(
		'Isi Revisi hanya untuk mengganti nilai akhir di rapor. Untuk menghapus revisi, gunakan halaman Penilaian.'
	);
	addNote(
		'Pertahankan baris judul, nama murid, dan susunan kolom. Jika TP berubah, unduh template baru.'
	);
	if (hasUts) {
		addNote(
			'Isi STS / UTS satu kali. Jangan masukkan ujian yang sama ke kolom S. Hasil menunggu semua komponen berbobot terisi.'
		);
		addNote(
			'Nilai Tengah Semester mengikuti pilihan TP di Bobot Mapel. Saat impor, aplikasi menghitung ulang hasil dari kolom input.'
		);
		if (!varies && bobot.pengaturanSts) {
			const w = bobot.pengaturanSts.tengah;
			addNote(
				'Tengah semester   F ' +
					percent(w.lingkup) +
					'   ·   S ' +
					percent(w.sts) +
					'   ·   STS ' +
					percent(w.uts)
			);
		}
	}
	const guideHeader = guide.addRow(['Kolom', 'Materi', 'Bobot', 'Keterangan']);
	guideHeader.height = 26;
	guideHeader.eachCell((c) => style(c, teal, 'FFFFFF', true, true));
	const positioned: Positioned[] = [];
	const results = new Map<JenisKolom, number>();
	let col = 3;
	let uts = 0,
		mid = 0;
	for (const { jenis, label, key, bg, ink } of sections) {
		if (hasUts && jenis === 'AS') {
			uts = col++;
			header(
				2,
				uts,
				4,
				uts,
				'STS / UTS\n' +
					(varies
						? 'Per mapel'
						: 'Tengah ' +
							percent(bobot.pengaturanSts?.tengah.uts ?? 0) +
							'\nAkhir ' +
							percent(bobot.uts ?? 0)),
				'EEF2FF',
				'312E81'
			);
			keys.getCell(uts).value = 'uts';
			sheet.getColumn(uts).width = 16;
			mid = col++;
			header(2, mid, 4, mid, 'Nilai Tengah Semester', '4338CA', 'FFFFFF');
			keys.getCell(mid).value = 'rts';
			sheet.getColumn(mid).width = 15;
		}
		const start = col;
		for (const group of kelompok.filter((g) => g.jenis === jenis)) {
			const first = col;
			const columns = group.cols.map((item) => {
				const index = col++;
				const isF = jenis === 'F';
				const width = isF
					? group.cols.length === 1
						? 21
						: 18
					: Math.max(17, Math.min(23, item.label.length + 3));
				sheet.getColumn(index).width = width;
				const name = isF ? group.label + '\n' + item.label : item.label;
				const text = short(item.label, isF ? width - 2 : Math.floor(width * 2.2));
				const share = percent(item.share);
				header(
					isF ? 4 : 3,
					index,
					4,
					index,
					text + '\n' + (isF ? 'Bobot TP ' : 'Bobot ') + share,
					'F8FAFC',
					'1E293B'
				);
				const idCell = keys.getCell(index);
				idCell.value = [jenis, item.mapelId, item.id].join(':');
				const plan = (perMapel[item.mapelId] ?? bobot).pengaturanSts;
				const included =
					plan &&
					jenis !== 'AS' &&
					(plan.tpIds === null || item.id === 0 || plan.tpIds.includes(item.id));
				const detail =
					(plan && jenis !== 'AS'
						? included
							? 'Tengah dan akhir semester · '
							: 'Akhir semester saja · '
						: '') + (item.deskripsi || group.label);
				const weights = isF ? 'Lingkup ' + percent(group.bobot) + '\nTP ' + share : share;
				const row = guide.addRow([idCell.address.replace(/\d+$/, ''), name, weights, detail]);
				row.height = Math.min(
					400,
					Math.max(
						45,
						Math.ceil(detail.length / 42) * 16 + 16,
						Math.ceil(name.length / 22) * 16 + 20
					)
				);
				row.eachCell((c) => style(c, 'FFFFFF', '334155', false, true));
				return { item, index };
			});
			if (jenis === 'F' && columns.length) {
				const maxText = columns.length === 1 ? 18 : columns.length * 15;
				header(
					3,
					first,
					3,
					col - 1,
					short(group.label, maxText) + '\nBobot Lingkup ' + percent(group.bobot),
					'F8FAFC',
					'1E293B'
				);
			}
			positioned.push({ group, columns });
		}
		const weight = varies ? 'Per mapel' : percent(bobot[key]);
		header(2, start, 2, col, label + '\n' + weight, bg, ink);
		header(
			3,
			col,
			4,
			col,
			'NA (' + jenis + ')\n' + (langsung ? weight : 'Rata-rata'),
			teal,
			'FFFFFF'
		);
		keys.getCell(col).value = 'na-' + jenis;
		sheet.getColumn(col).width = col === start ? 21 : 12;
		results.set(jenis, col++);
	}
	const final = col++;
	const revision = col;
	header(2, final, 4, final, 'Akhir', teal, 'FFFFFF');
	header(2, revision, 4, revision, 'Revisi\nOpsional');
	keys.getCell(final).value = 'akhir';
	keys.getCell(revision).value = 'revisi';
	sheet.getColumn(final).width = 11;
	sheet.getColumn(revision).width = 13;

	const selections = new Map<number, ReturnType<typeof selectedMidterm>>();
	for (const [i, murid] of daftarMurid.entries()) {
		const row = sheet.getRow(MATRIX_FIRST_ROW + i);
		row.height = Math.max(28, Math.ceil(murid.nama.length / 24) * 15 + 5);
		const stripe = i % 2 ? 'F8FAFC' : 'FFFFFF';
		const resultColor = i % 2 ? 'E5F6F3' : 'F0FDFA';
		row.getCell(1).value = i + 1;
		row.getCell(2).value = formatNamaPeserta(murid.nama);
		style(row.getCell(1), stripe, '53657D');
		style(row.getCell(2), stripe, '172B46', false, true);
		const weights = perMapel[murid.mapelId ?? 0] ?? bobot;
		const total = weights.lingkup + weights.sts + weights.sas + (weights.uts ?? 0);
		const contributions: string[] = [];
		const averages: string[] = [];
		let helperIndex = 0;
		for (const { jenis, key } of sections) {
			const refs: WeightedRef[] = [];
			for (const { columns, group } of positioned) {
				if (group.jenis !== jenis) continue;
				const inputs: WeightedRef[] = [];
				for (const { item, index } of columns) {
					const cell = row.getCell(index);
					if (item.mapelId !== murid.mapelId) {
						style(cell, 'E2E8F0', '64748B');
						continue;
					}
					style(cell, 'FFFFFF', '243844');
					scoreCell(cell);
					cell.value =
						(item.id ? murid.tpScores?.[item.id] : jenis === 'S' ? murid.sts : murid.sas) ?? null;
					inputs.push({
						ref: langsung && jenis !== 'F' ? 'Nilai!' + cell.address : cell.address,
						weight: item.weight
					});
				}
				if (!inputs.length) continue;
				if (jenis === 'F') {
					// Keep each group's unrounded mean separate to avoid long, repeated formulas.
					const helper = calc.getCell(row.number, ++helperIndex);
					helper.value = {
						formula: mean(inputs.map(({ ref, weight }) => ({ ref: 'Nilai!' + ref, weight })))
					};
					refs.push({ ref: 'Hitung!' + helper.address, weight: group.bobot });
				} else refs.push(...inputs);
			}
			const cell = row.getCell(results.get(jenis)!);
			style(cell, resultColor, '143C46', true);
			cell.numFmt = numberFormat;
			// Keep the unweighted means available for the final formula in both views.
			const raw = langsung ? calc.getCell(row.number, ++helperIndex) : cell;
			const ref = langsung ? 'Hitung!' + raw.address : raw.address;
			averages.push(ref);
			if (langsung && total > 0) {
				cell.value = {
					formula:
						'IF(COUNT(' + ref + ')=1,ROUND(' + ref + '*' + weights[key] + '/' + total + ',2),"")'
				};
			}
			contributions.push(`ROUND(SUM(${ref})*${weights[key]}/${total},2)`);
			if (!refs.length) {
				if (jenis === 'F') raw.value = murid.naLingkup ?? null;
				continue;
			}
			raw.value = { formula: mean(refs, true) };
		}
		if (uts) {
			const exam = row.getCell(uts);
			if (weights.pengaturanSts) {
				style(exam, 'FFFFFF', '243844');
				scoreCell(exam);
				exam.value = murid.nilaiUts ?? null;
				const cell = row.getCell(mid);
				style(cell, 'EEF2FF', '312E81', true);
				cell.numFmt = numberFormat;
				const plan = weights.pengaturanSts,
					subject = murid.mapelId ?? 0;
				if (plan.tpIds && !selections.has(subject))
					selections.set(subject, selectedMidterm(positioned, subject, plan.tpIds));
				cell.value = midtermFormula(
					row,
					plan,
					selections.get(subject),
					averages,
					exam.address,
					() => calc.getCell(row.number, ++helperIndex)
				);
			} else {
				style(exam, 'E2E8F0', '64748B');
				style(row.getCell(mid), 'E2E8F0', '64748B');
			}
		}
		const last = row.getCell(final);
		style(last, 'CCFBF1', '134E4A', true);
		last.numFmt = numberFormat;
		if (uts && weights.pengaturanSts) {
			const entries = sections.map(({ key }, i) => ({ ref: averages[i], weight: weights[key] }));
			entries.push({ ref: row.getCell(uts).address, weight: weights.uts ?? 0 });
			last.value = periodFormula(entries);
		} else if (weights.merdeka) {
			const [, s, as] = averages;
			last.value = {
				formula:
					weights.sas === 0
						? `IF(COUNT(${s})=1,${s},"")`
						: `IF(COUNT(${s},${as})=2,ROUND((${s}*${weights.sts}+${as}*${weights.sas})/100,2),"")`
			};
		} else if (total > 0) {
			last.value = {
				formula: `IF(COUNT(${averages.join(',')})=0,"",ROUND(${contributions.join('+')},2))`
			};
		}
		const override = row.getCell(revision);
		style(override, 'FFFFFF', '243844');
		override.value = murid.nilaiRevisi ?? null;
		scoreCell(override);
	}
	return wb;
}

export async function downloadTemplateXLSX(options: TemplateOptions) {
	const mod = await import('exceljs');
	const Excel = mod.default ?? mod;
	const wb = fillTemplate(new Excel.Workbook(), options);
	const buffer = await wb.xlsx.writeBuffer();
	const blob = new Blob([buffer as ArrayBuffer], {
		type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
	});
	const sanitize = (s: string) => s.replace(/[\\/:*?"<>|]/g, '-').trim();
	const url = URL.createObjectURL(blob);
	const a = document.createElement('a');
	a.href = url;
	a.download =
		'Nilai ' +
		sanitize(options.mapelName || 'Mapel') +
		' - ' +
		sanitize(options.kelasName || 'Kelas') +
		'.xlsx';
	document.body.appendChild(a);
	a.click();
	a.remove();
	URL.revokeObjectURL(url);
}
