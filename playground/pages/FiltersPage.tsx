import { useState } from 'react';
import { Link } from 'clear-safe-router';
import type { TablePayload } from '@/pages/api';

import { Route } from '@/routes/playground/filters';

const EMPTY_ITEMS: TablePayload['items'] = [];

const FiltersPage = () => {
	// Typed: parse applied defaults — no nullish-coalescing anywhere below.
	const search = Route.useSearch();
	const data = Route.useLoaderData<TablePayload>();
	const [queryDraft, setQueryDraft] = useState(search.q);

	const setSearch = (input: Partial<typeof search>) => Route.setSearch(input);

	const applyQuery = () => setSearch({ q: queryDraft.trim(), page: 1 });

	return (
		<div className="pg-wrap">
			<h1>Filters</h1>
			<p className="pg-hint">
				This route declares <code>validateSearch</code> — any route can. The URL query is parsed with
				defaults into a typed object (<code>useSearch()</code>), controls write typed partials
				(<code>setSearch()</code>), and the schema serializes back omitting defaults. The loader still
				receives raw strings.
			</p>
			<div className="pg-card">
				<div className="pg-row">
					<input
						className="pg-input"
						data-testid="filters-q"
						placeholder="Filter — Enter applies"
						value={queryDraft}
						onBlur={applyQuery}
						onChange={event => setQueryDraft(event.target.value)}
						onKeyDown={event => event.key === 'Enter' && applyQuery()}
					/>
					<select
						className="pg-input"
						data-testid="filters-status"
						value={search.status}
						onChange={event => setSearch({ status: event.target.value as typeof search.status, page: 1 })}
					>
						<option value="all">All</option>
						<option value="in stock">In stock</option>
						<option value="low stock">Low stock</option>
						<option value="archived">Archived</option>
					</select>
				</div>
				<div className="pg-row">
					<button
						className="pg-btn"
						data-testid="filters-prev"
						disabled={search.page <= 1}
						onClick={() => setSearch({ page: search.page - 1 })}
					>
						← Prev
					</button>
					<span className="pg-badge" data-testid="filters-typed">
						page {search.page} · status {search.status} · q {search.q || '—'}
					</span>
					<button
						className="pg-btn"
						data-testid="filters-next"
						disabled={(data?.pageCount ?? 1) <= search.page}
						onClick={() => setSearch({ page: search.page + 1 })}
					>
						Next →
					</button>
					<span className="pg-badge" data-testid="filters-loads">
						loader call #{data?.loads ?? 0}
					</span>
				</div>
				<table className="pg-table">
					<tbody data-testid="filters-rows">
						{(data?.items ?? EMPTY_ITEMS).map(row => (
							<tr key={row.id}>
								<td>{row.id}</td>
								<td>{row.product}</td>
								<td>{row.brand}</td>
								<td>{row.status}</td>
							</tr>
						))}
					</tbody>
				</table>
			</div>
			<p>
				<Link to="/playground">← Back to playground home</Link>
			</p>
		</div>
	);
};

export default FiltersPage;
