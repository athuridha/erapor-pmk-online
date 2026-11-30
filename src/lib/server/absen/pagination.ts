import { redirect } from '@sveltejs/kit';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import db from '$lib/server/db';
import { tableMurid } from '$lib/server/db/schema';

const PER_PAGE = 20;

type PaginationResult = {
	total: number;
	totalPages: number;
	currentPage: number;
	offset: number;
	perPage: number;
};

export async function computePagination(
	searchFilter: SQL | undefined,
	pageNumber: number,
	url: URL,
	perPage = PER_PAGE
): Promise<PaginationResult> {
	const [{ totalItems }] = await db
		.select({ totalItems: sql<number>`count(*)` })
		.from(tableMurid)
		.where(searchFilter);

	const effectivePerPage = Math.max(1, perPage);
	const total = totalItems ?? 0;
	const totalPages = Math.max(1, Math.ceil(total / effectivePerPage));
	const currentPage = Math.min(Math.max(pageNumber, 1), totalPages);
	const offset = (currentPage - 1) * effectivePerPage;

	if (pageNumber !== currentPage) {
		const params = new URLSearchParams(url.searchParams);
		if (currentPage <= 1) {
			params.delete('page');
		} else {
			params.set('page', String(currentPage));
		}
		throw redirect(303, `${url.pathname}${params.size ? `?${params}` : ''}`);
	}

	return { total, totalPages, currentPage, offset, perPage: effectivePerPage };
}

export { PER_PAGE };
