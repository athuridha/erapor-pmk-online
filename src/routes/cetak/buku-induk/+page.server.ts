import { redirect } from '@sveltejs/kit';

export function load({ url }) {
	const params = new URLSearchParams(url.searchParams);
	params.set('doc', 'buku-induk');
	throw redirect(307, `/cetak?${params.toString()}`);
}
