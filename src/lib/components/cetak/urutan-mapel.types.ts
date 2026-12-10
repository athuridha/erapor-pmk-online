import type { GroupedRaporItem } from '$lib/rapor-kelompok';

export type MapelEditorRow = {
	id: number;
	nama: string;
	rawNama: string;
	kode: string | null;
	jenis: MataPelajaran['jenis'];
	kelompokRapor: string | null;
	urutan: number | null;
	dapodikPembelajaranId: string | null;
	dapodikIndukPembelajaranId: string | null;
};

export type KelompokRow = {
	key: string;
	/** Display label editable by admin. */
	label: string;
	/** Default label used as fallback, placeholder, and hidden-match key. */
	labelAsli: string;
	order: number;
	letter: string;
	hidden: boolean;
};

export type KelompokConfigEntry = {
	key?: string;
	label: string;
	order: number;
	letter: string;
};

export type KelompokConfig = {
	entries: KelompokConfigEntry[];
	hidden: string[];
};

export type EditorSection = {
	key: string;
	letter: string;
	label: string;
	labelAsli: string;
	order: number;
	isHidden: boolean;
	items: GroupedRaporItem<MapelEditorRow>[];
};
