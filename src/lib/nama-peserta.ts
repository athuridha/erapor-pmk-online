/** Display only. Keep the original spelling for editing and storage. */
export function formatNamaPeserta(nama: string | null | undefined): string {
	return (nama ?? '').trim().replace(/\s+/gu, ' ').toUpperCase();
}
