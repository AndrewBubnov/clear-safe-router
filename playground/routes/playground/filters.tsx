import { createFileRoute, lazy } from 'clear-safe-router';

import { PageSkeleton } from '@/pages/Skeletons';
import { fetchTableData } from '@/pages/api';

/** The route's typed search contract. `parse` applies defaults — its return
 * type is the guaranteed shape the page reads; `serialize` omits them, so a
 * default state is a clean URL. Status values are the real row statuses from
 * the data (`playground/pages/api.ts`), so the filter narrows rows. */
export type TaskFilters = { q: string; status: 'all' | 'in stock' | 'low stock' | 'archived'; page: number };

export const filtersSchema = {
	parse: (raw: Record<string, string>): TaskFilters => ({
		q: raw.q ?? '',
		status: raw.status === 'in stock' || raw.status === 'low stock' || raw.status === 'archived' ? raw.status : 'all',
		page: Math.max(1, Number(raw.page) || 1),
	}),
	serialize: (value: TaskFilters) => {
		const out: Record<string, string | number | boolean | null | undefined> = {};
		if (value.q) out.q = value.q;
		if (value.status !== 'all') out.status = value.status;
		if (value.page !== 1) out.page = value.page;
		return out;
	},
};

export const Route = createFileRoute('/playground/filters')({
	validateSearch: filtersSchema,
	// The loader keeps raw strings and parses on its own (TanStack parity):
	// fetchTableData reads the same params from location.search.
	loader: fetchTableData,
	staleTime: 60000,
	keepPreviousData: true,
	pendingFallback: <PageSkeleton />,
	component: lazy(() => import('@/pages/FiltersPage')),
});
