const collator = new Intl.Collator('id-ID', { sensitivity: 'base', numeric: true });

export function bandingkanNama(a: string, b: string) {
	return collator.compare(a.trim().replace(/\s+/gu, ' '), b.trim().replace(/\s+/gu, ' '));
}

type Bernama = { nama: string; id?: number };

export function menurutNama(a: Bernama, b: Bernama) {
	return bandingkanNama(a.nama, b.nama) || (a.id ?? 0) - (b.id ?? 0);
}

type Anggota = { murid?: { nama: string } | null; muridId: number };

export function menurutNamaAnggota(a: Anggota, b: Anggota) {
	return bandingkanNama(a.murid?.nama ?? '', b.murid?.nama ?? '') || a.muridId - b.muridId;
}
