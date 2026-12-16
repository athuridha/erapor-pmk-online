export type ModeNa = 'langsung' | 'akhir';

export function modeNaTersimpan(userId: number | undefined): ModeNa {
	if (!userId) return 'langsung';
	try {
		if (localStorage.getItem('erapor:mode-na:' + userId) === 'akhir') return 'akhir';
	} catch {
		// Private browsing may block local storage.
	}
	return 'langsung';
}

export function simpanModeNa(userId: number | undefined, mode: ModeNa) {
	if (!userId) return;
	try {
		localStorage.setItem('erapor:mode-na:' + userId, mode);
	} catch {
		// Keep the current selection in memory.
	}
}

type Bobot = { uts?: number; lingkup: number; sts: number; sas: number };

// Only the displayed component changes. Always calculate report grades from raw scores.
export function tampilanNa(nilai: number | null, key: keyof Bobot, bobot: Bobot, mode: ModeNa) {
	if (nilai == null || mode === 'akhir') return nilai;
	const total = bobot.lingkup + bobot.sts + bobot.sas + (bobot.uts ?? 0);
	return total > 0 ? Math.round(((nilai * (bobot[key] ?? 0)) / total) * 100) / 100 : null;
}
