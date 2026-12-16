# Search params as URL state

`useSearchParams()` treats the query string as application state owned by the
router. This is the pattern for table filters, sorting and pagination.

```tsx
const { searchParams, getSearchParams, setSearchParams } = useSearchParams();

searchParams.toString();                    // raw URLSearchParams
getSearchParams('brand');                   // 'nike' | ['nike', 'reebok'] | null
setSearchParams('page', '2');               // single value
setSearchParams('brand', ['nike', 'reebok']); // multi-value (appends)
setSearchParams(prev => { prev.set('page', '2'); return prev; }); // functional update
setSearchParams('page', '2', { replace: true }); // rewrite the current entry instead of pushing
```

`getSearchParams` returns `null` for a missing key (deliberate extension over
the original router's `''` placeholder), `string` for single values, `string[]`
for repeated keys.

## Semantics — read this before writing UI code

- **`setSearchParams` is a full navigation.** It pushes a history entry and
  re-runs the route `loader` with the new `pathname + search`. This is the
  router's whole model: every query combination is a first-class, independently
  cached navigation.
- **Cache is per route + consumed path + search.** Toggling sort A→B→A reuses the cache
  for A on the second visit (within `staleTime`) — instant, no loader call.
  Pair this with `keepPreviousData: true` so unseen combinations keep the
  current rows on screen.
- **Identical parameters are a no-op** (no duplicate history entry, no loader
  call) — including canonically identical ones (`a%20b` vs `a+b`, reordered
  keys). Pass `{ replace: true }` (absolute or functional form) when the new
  parameters should rewrite the current history entry instead of pushing one.
- **Back/Forward walks the filter history**, and every entry has its own cached
  data.
- Blockers and `beforeLoad` see search-param changes like any navigation
  (search-only updates run the same pipeline as `<Link>` clicks).

## Real case: a server-driven table

The playground's search page (`playground/pages/SearchPage.tsx`) is the
reference implementation. Shape to copy:

- Controls (`setSearchParams`) write the URL: `q`, `sort`, `dir`, `page`,
  multi-value `brand`.
- The loader reads `location.search` and returns the already
  filtered/sorted/paginated page of rows (manual-mode TanStack Table; the
  table instance is a pure renderer).
- Route: `loader` + `staleTime` + `keepPreviousData: true` + `pendingFallback`.

```tsx
// Multi-value filter: read the raw location.search (getAll) — the collapsed
// `search` arg cannot express repeated keys.
loader: ({ location }) => {
	const brands = new URLSearchParams(location.search).getAll('brand');
	return fetchRows({ brands, search: location.search });
};
```

For single-value schemas, do NOT wrap: the `search` arg is already a plain
record — `loader: ({ search }) => fetchRows(parseFilters(search))` is enough.
Reaching for `new URLSearchParams(location.search)` there is a common
reviewer-flagged redundancy.

## Typed search: `validateSearch`

When the query has a fixed shape, declare a schema on the route instead of
string-munging in every component. The data-table page
(`playground/pages/SearchPage.tsx`) is the reference implementation:

```tsx
export const Route = createFileRoute('/playground/search')({
	validateSearch: {
		// parse applies defaults — its return type is what components read.
		// Repeated keys arrive as arrays: ?brand=a&brand=b -> ['a', 'b'].
		parse: (raw: Record<string, string | string[]>): TableFilters => ({
			q: typeof raw.q === 'string' ? raw.q : '',
			brand: raw.brand === undefined ? [] : Array.isArray(raw.brand) ? raw.brand : [raw.brand],
			sort: ...,
			dir: raw.dir === 'desc' ? 'desc' : 'asc',
			page: Math.max(1, Number(raw.page) || 1),
		}),
		// serialize omits defaults so a default state is a clean URL.
		// Arrays serialize back to repeated keys.
		serialize: (value: TableFilters) => ({ ...only non-defaults... }),
	},
});

const search = Route.useSearch(); // TableFilters, defaults applied
Route.setSearch({ brand: ['nike', 'reebok'], page: 1 }); // typed partial
<Link to="/playground/search" search={{ q: 'row' }} />    // checked against the schema
```

Contract: `parse` runs on the commit path (even on a fresh cache hit) — a
throwing schema is a route error (`errorFallback`); the **loader keeps raw
strings** (repeated keys collapse there) and parses on its own. The schema
covers multi-value query state — arrays are first-class — so prefer it over
raw `setSearchParams` for anything with a fixed shape. Keep raw
`setSearchParams` for open-ended query state and components that don't know
the route.

## Guardrails

- **Defaults are omitted from the URL by design.** A schema default serializes
  to a clean URL. Verify state by parsing `URLSearchParams` and checking values
  — a string comparison against the whole URL fails on the omitted-defaults
  contract (a different router may keep `?priority=all`-style defaults in the
  URL; this one does not).
- **Parse, then normalize.** Unknown/garbage values must be resolved by the
  schema (`parse` throws → `errorFallback`) or by the loader's own parser —
  raw query strings never flow into the data layer unvalidated.
