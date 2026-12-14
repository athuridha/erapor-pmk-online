import { formatNamaPeserta } from '$lib/nama-peserta';
import { bandingkanNama, menurutNama } from '$lib/urutan-nama';

export function urutkanPeserta<T extends { id: number; nama: string }>(peserta: T[]) {
	return peserta
		.map((murid) => ({ ...murid, nama: formatNamaPeserta(murid.nama) }))
		.sort(menurutNama);
}

export type UrutanPeserta = {
	kolom: string;
	arah: 'ascending' | 'descending';
};

export function urutkanBaris<T extends { no: number; nama: string }>(
	baris: T[],
	{ kolom, arah }: UrutanPeserta,
	nilai: (murid: T) => number | null | undefined
) {
	const faktor = arah === 'ascending' ? 1 : -1;
	return [...baris].sort((a, b) => {
		if (kolom === 'no') return faktor * (a.no - b.no);
		if (kolom === 'nama') return faktor * bandingkanNama(a.nama, b.nama) || a.no - b.no;
		const kiri = nilai(a);
		const kanan = nilai(b);
		if (kiri == null || kanan == null) {
			return Number(kiri == null) - Number(kanan == null) || a.no - b.no;
		}
		return faktor * (kiri - kanan) || a.no - b.no;
	});
}
