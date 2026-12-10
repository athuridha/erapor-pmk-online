/** Format tanggal YYYY-MM-DD ke format Indonesia singkat (mis. 12 Jan 2026). */
export function formatTanggalSingkat(value: string | null | undefined): string {
	if (!value) return '';
	const trimmed = value.trim();
	if (!trimmed) return '';
	const parsed = new Date(`${trimmed}T00:00:00`);
	if (Number.isNaN(parsed.getTime())) return trimmed;
	return parsed.toLocaleDateString('id-ID', {
		day: '2-digit',
		month: 'short',
		year: 'numeric'
	});
}

/** Gabungkan tanggal mulai dan selesai menjadi rentang yang ringkas. */
export function formatPeriodePkl(
	mulai: string | null | undefined,
	selesai: string | null | undefined
): string {
	const awal = formatTanggalSingkat(mulai);
	const akhir = formatTanggalSingkat(selesai);
	if (awal && akhir) return `${awal} - ${akhir}`;
	if (awal) return `Mulai ${awal}`;
	if (akhir) return `Selesai ${akhir}`;
	return 'Periode belum diatur';
}

export type PredikatInfo = {
	label: string;
	toneClass: string;
};

/** Hitung predikat PKL sesuai ambang penilaian (sama dengan server). */
export function resolvePredikatPkl(
	rawScore: string | number | null | undefined
): PredikatInfo | null {
	if (rawScore === null || rawScore === undefined) return null;
	const text = String(rawScore).trim().replace(',', '.');
	if (!text) return null;
	const n = Number(text);
	if (!Number.isFinite(n) || n < 0 || n > 100) return null;
	if (n >= 90) {
		return {
			label: 'Sangat Baik',
			toneClass:
				'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/50 dark:text-emerald-300'
		};
	}
	if (n >= 80) {
		return {
			label: 'Baik',
			toneClass:
				'border-blue-200 bg-blue-50 text-blue-800 dark:border-blue-900/60 dark:bg-blue-950/50 dark:text-blue-300'
		};
	}
	if (n >= 70) {
		return {
			label: 'Cukup',
			toneClass:
				'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/50 dark:text-amber-300'
		};
	}
	return {
		label: 'Perlu Bimbingan',
		toneClass:
			'border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/50 dark:text-rose-300'
	};
}

/** Ekstrak pesan galat dari payload failure SvelteKit / FormEnhance. */
export function extractActionError(
	data?: Record<string, unknown>,
	fallback = 'Gagal menyimpan data.'
): string {
	if (typeof data?.fail === 'string' && data.fail.trim()) return data.fail;
	if (typeof data?.message === 'string' && data.message.trim()) return data.message;
	return fallback;
}
