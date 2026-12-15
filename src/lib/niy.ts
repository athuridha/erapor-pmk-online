/** Display only. Keep the stored identifier unchanged for login and import matching. */
export function nomorNiy(raw: string | null | undefined): string {
	const number = (raw ?? '').trim().replace(/^(?:(?:NIY|NIPPPK|NIPY|NIP)(?=\b|\d)[\s.:]*)+/i, '');
	return !number || /^[-–—]+$/.test(number) || /^0+$/.test(number) ? '' : number;
}

export function formatNiy(raw: string | null | undefined): string {
	const number = nomorNiy(raw);
	return number ? `NIY. ${number}` : '';
}
