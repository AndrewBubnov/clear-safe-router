import { useState } from 'react';
import { Link } from 'clear-safe-router';
import { createColumnHelper, tableFeatures, useTable } from '@tanstack/react-table';
import type { TablePayload, TableRow } from '@/pages/api';
import { isMobileViewport } from './utils';

import { Route, type TableFilters } from '@/routes/playground/search';

// Core-only features: the URL owns filter/sort/pagination state, the loader owns
// the processed page — the table instance is a pure renderer.
const features = tableFeatures({});
const helper = createColumnHelper<typeof features, TableRow>();
const columns = helper.columns([
	helper.accessor('id', { header: 'ID' }),
	helper.accessor('product', { header: 'Product' }),
	helper.accessor('brand', { header: 'Brand' }),
	helper.accessor('price', { header: 'Price' }),
	// Mobile: drop the status column — the table gets too tight below 768px.
	...(isMobileViewport ? [] : [helper.accessor('status', { header: 'Status' })]),
]);
// Module-scope fallback: a fresh `data?.items ?? []` would invalidate the row
// model on every render.
const EMPTY_ITEMS: TableRow[] = [];

const BRANDS = ['nike', 'reebok', 'adidas'] as const;

const SearchPage = () => {
	// Typed: the route's schema applied defaults — no string munging anywhere.
	const search = Route.useSearch();
	const setSearch = (input: Partial<TableFilters>) => Route.setSearch(input);
	const data = Route.useLoaderData<TablePayload>();
	const [queryDraft, setQueryDraft] = useState(search.q);

	const { sort, dir, page, brand: selectedBrands } = search;
	const table = useTable({
		features,
		columns,
		data: data?.items ?? EMPTY_ITEMS,
	});

	const toggleBrand = (brand: TableFilters['brand'][number]) => {
		const next = selectedBrands.includes(brand)
			? selectedBrands.filter(item => item !== brand)
			: [...selectedBrands, brand];
		// Typed partial: the schema merges, serializes and navigates — repeated
		// keys included (brand is an array).
		setSearch({ brand: next, page: 1 });
	};

	const applyQuery = () => {
		setSearch({ q: queryDraft.trim(), page: 1 });
	};

	// TanStack types column ids as string; the set is exactly TableFilters['sort'].
	const toggleSort = (key: TableFilters['sort']) => {
		if (sort === key && dir === 'desc') {
			// Back to the defaults — the schema serializes them away (clean URL).
			setSearch({ sort: 'id', dir: 'asc' });
		} else if (sort === key) {
			setSearch({ dir: 'desc' });
		} else {
			setSearch({ sort: key, dir: 'asc' });
		}
	};

	const turnPage = (delta: -1 | 1) => {
		const next = page + delta;
		setSearch({ page: next <= 1 ? 1 : next });
	};

	return (
		<div className="pg-wrap">
			<h1>Data table</h1>
			<p className="pg-hint">
				TanStack Table over loader data. This route declares <code>validateSearch</code> — the URL query
				is a typed object (<code>useSearch()</code>) with defaults applied, controls write typed partials
				(<code>setSearch()</code>), and the schema serializes back omitting defaults; multi-value
				<code>brand</code> round-trips as repeated keys. The loader filters, sorts and paginates from the
				URL, every combination is a cached navigation, and <code>keepPreviousData</code> keeps the current
				rows on screen while a new combination loads.
			</p>
			<div className="pg-card">
				<div className="pg-row">
					<input
						className="pg-input"
						data-testid="table-q"
						placeholder="Filter rows — Enter applies"
						value={queryDraft}
						onBlur={applyQuery}
						onChange={event => setQueryDraft(event.target.value)}
						onKeyDown={event => event.key === 'Enter' && applyQuery()}
					/>
					{BRANDS.map(brand => (
						<label key={brand} className="pg-check">
							<input
								type="checkbox"
								data-testid={`brand-${brand}`}
								checked={selectedBrands.includes(brand)}
								onChange={() => toggleBrand(brand)}
							/>
							{brand}
						</label>
					))}
				</div>
				<div className="pg-row">
					<span className="pg-badge" data-testid="table-loads">
						loader call #{data?.loads ?? 0}
					</span>
					<span className="pg-badge" data-testid="table-variants">
						{JSON.stringify(selectedBrands)}
					</span>
				</div>
				<table className="pg-table">
					<thead>
						{table.getHeaderGroups().map(group => (
							<tr key={group.id}>
								{group.headers.map(header => {
									const key = header.column.id;
									const active = sort === key;
									return (
										<th key={header.id} align="left">
											<button
												className={active ? 'pg-sort active' : 'pg-sort'}
												data-testid={`sort-${key}`}
												onClick={() => toggleSort(key as TableFilters['sort'])}
											>
												{header.isPlaceholder ? null : <table.FlexRender header={header} />}
												{active ? (dir === 'desc' ? ' ↓' : ' ↑') : ''}
											</button>
										</th>
									);
								})}
							</tr>
						))}
					</thead>
					<tbody data-testid="table-rows">
						{table.getRowModel().rows.map(row => (
							<tr key={row.id}>
								{row.getAllCells().map(cell => (
									<td key={cell.id}>
										<table.FlexRender cell={cell} />
									</td>
								))}
							</tr>
						))}
					</tbody>
				</table>
				<div className="pg-row">
					<button
						className="pg-btn"
						data-testid="table-prev"
						disabled={page <= 1}
						onClick={() => turnPage(-1)}
					>
						← Prev
					</button>
					<span className="pg-badge" data-testid="table-page">
						page {data?.page ?? page} / {data?.pageCount ?? 1}
					</span>
					<button
						className="pg-btn"
						data-testid="table-next"
						disabled={(data?.pageCount ?? 1) <= page}
						onClick={() => turnPage(1)}
					>
						Next →
					</button>
					<span className="pg-badge">{data?.total ?? 0} rows on the server</span>
				</div>
			</div>
			<p>
				<Link to="/playground">← Back to playground home</Link>
			</p>
		</div>
	);
};

export default SearchPage;
