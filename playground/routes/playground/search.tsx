import { createFileRoute, lazy } from 'clear-safe-router';

import { PageSkeleton } from '@/pages/Skeletons';
import { fetchTableData, TABLE_COLUMNS, TABLE_BRANDS } from '@/pages/api';

/** The typed search contract for the table: every query key has a type and a
 * default (`parse` applies them — its return type is what the page reads),
 * `serialize` omits defaults so a default state is a clean URL, and `brand`
 * is a real multi-value param — an array round-trips as repeated keys. */
export type TableFilters = {
	q: string;
	brand: (typeof TABLE_BRANDS)[number][];
	sort: (typeof TABLE_COLUMNS)[number];
	dir: 'asc' | 'desc';
	page: number;
};

export const tableFiltersSchema = {
	parse: (raw: Record<string, string | string[]>): TableFilters => {
		const brandRaw = raw.brand === undefined ? [] : Array.isArray(raw.brand) ? raw.brand : [raw.brand];
		const sortRaw = String(raw.sort ?? 'id');
		return {
			q: typeof raw.q === 'string' ? raw.q : '',
			brand: brandRaw.filter((value): value is TableFilters['brand'][number] => (TABLE_BRANDS as readonly string[]).includes(value)),
			sort: ((TABLE_COLUMNS as readonly string[]).includes(sortRaw) ? sortRaw : 'id') as TableFilters['sort'],
			dir: raw.dir === 'desc' ? 'desc' : 'asc',
			page: Math.max(1, Number(raw.page) || 1),
		};
	},
	serialize: (value: TableFilters) => {
		const out: Record<string, string | number | string[]> = {};
		if (value.q) out.q = value.q;
		if (value.brand.length) out.brand = value.brand;
		if (value.sort !== 'id') out.sort = value.sort;
		if (value.dir !== 'asc') out.dir = value.dir;
		if (value.page !== 1) out.page = value.page;
		return out;
	},
};

export const Route = createFileRoute('/playground/search')({
	validateSearch: tableFiltersSchema,
	// Every param combination is its own cached navigation; keepPreviousData
	// holds the current rows on screen while a new combination loads.
	loader: fetchTableData,
	staleTime: 60000,
	keepPreviousData: true,
	pendingFallback: <PageSkeleton />,
	component: lazy(() => import('@/pages/SearchPage')),
});
