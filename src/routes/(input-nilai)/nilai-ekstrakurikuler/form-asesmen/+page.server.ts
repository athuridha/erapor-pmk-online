import { redirect } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = ({ url }) => {
	const id = Number(url.searchParams.get('ekstrakurikuler_id'));
	redirect(303, Number.isInteger(id) && id > 0
		? '/nilai-ekstrakurikuler?ekstrakurikuler_id=' + id
		: '/nilai-ekstrakurikuler');
};
