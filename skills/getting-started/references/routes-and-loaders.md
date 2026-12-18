# Routes and loaders

## Route files

Routes live in a routes directory (the Vite plugin's configured dir; the
playground uses `playground/routes/`). Conventions:

```tsx
// routes/users/index.tsx — /users
// routes/users/$userId.tsx — /users/:userId ($name = dynamic segment)
// routes/users/route.tsx — section wrapper: options + layout for the children,
//                          no extra path segment of its own
// routes/$.tsx — catch-all, matches any depth; keep it last
// routes/__root.tsx — required root of the tree

import { createFileRoute, lazy } from 'clear-safe-router';

export const Route = createFileRoute('/users/$userId')({
	loader: fetchUser,
	staleTime: 10_000,
	gcTime: 30_000,
	retry: { count: 3, delay: 400 }, // or a number = retry count
	optimistic: true,
	keepPreviousData: true,
	pendingFallback: <Skeleton />,
	errorFallback: lazy(() => import('../pages/UserErrorView')),
	pollingInterval: 3000, // re-run the loader while the route is active
	minLoaderDuration: 400, // minimum pending time — prevents skeleton flashing
	externalCache: true, // data owned by an external cache (see below)
	scrollRestoration: 'feed', // restore window or named container scroll
	beforeLoad: async ({ redirect, signal }) => { /* guards */ },
	afterLoad: async ({ params, context }) => { /* post-commit work */ },
	actions: ({ params, context, setContext }) => ({ /* mutations */ }),
	component: lazy(() => import('../pages/UserPage')),
});
```

Every route file must export `Route = createFileRoute('<literal id>')({...})`;
ids are unique, dynamic params use `$name`. `npm run router:generate` (or the
Vite plugin, automatic in dev/build) regenerates `routeTree.gen.ts`; the tree
augments `clear-safe-router/core` for compile-time typed navigation.

File → expected id (copy these literally — a mismatched id is only caught
when the generator runs, not by the editor):

| File | `createFileRoute` id | URL |
|---|---|---|
| `__root.tsx` (routes root) | `'__root__'` | — (root layout) |
| `index.tsx` (routes root) | `'/'` | `/` |
| `users/index.tsx` | `'/users/'` | `/users` |
| `users/route.tsx` | `'/users'` | `/users` (section wrapper) |
| `users/$userId.tsx` | `'/users/$userId'` | `/users/:userId` |
| `$.tsx` (routes root) | `'/$'` | `/*` (catch-all) |

Note the index row: `/users` (section route) and `/users/` (its index child)
share a URL but are distinct ids with distinct components and cache entries.

**A folder with child routes needs its `route.tsx`** (or a sibling file
matching the folder's segment name, e.g. `invoices.tsx` for children under
`invoices/`): the generator refuses to build the folder without a parent
route. That parent must render `<Outlet />` for children to mount — see
Layouts below.

## Layouts and nesting

- `layout: Component` on a route (or a `route.tsx` section) wraps the section
  and receives the rendered children as `children`; layouts stack
  outermost-first and are inherited by descendants.
- Below a layout, nested content renders through `<Outlet />`:

- **List + detail shape**: keep the section file thin —
  `invoices/route.tsx` renders nav + `<Outlet />`, `invoices/index.tsx` is the
  list page, `invoices/$id.tsx` the detail. A list page stored in the parent
  file itself (`invoices.tsx`, or `route.tsx` with its own component) becomes
  the parent route and must render `<Outlet />` — otherwise children never
  mount and a deep link (`/invoices/10001`) keeps showing the list (dev
  warning: `does not render <Outlet />`).

```tsx
import { Outlet } from 'clear-safe-router';
const SectionLayout = () => (
	<div className="section">
		<SectionNav />
		<Outlet />
	</div>
);
```

**Data timing.** While a route's loader runs, the pending gate holds back the
whole route level — its `pendingFallback` stands in for the component **and**
the layout. A layout that reads its own route's data (`Route.useLoaderData()`)
therefore only ever mounts with the data in hand; no manual guard is needed.
Cross-route reads are different: a layout reading ANOTHER route's data (a
parent layout reading its child's, say) can see `undefined` while that route
is still loading — guard those reads or key them off `useRouteStatus()`.

## Loader args

```ts
loader: ({ params, search, context, signal, attempt, location }) => Promise<unknown>
```

- `params` — path params (`/users/$userId` → `{ userId }`).
- `search` — plain object built from the URL query (multi-value keys collapse
  to the last value).
- `urlSearchParams` — the raw `URLSearchParams` for the same query: use
  `getAll('status')` when a key can repeat, instead of re-parsing
  `location.search` yourself.
- `signal` — abort signal of the owning navigation; pass it to `fetch`.
- `attempt` — 1-based retry attempt number.
- `location` — the target `{ pathname, search, prevLocation? }`.

`setContext` is available in `beforeLoad` and `actions` — not in the loader
(reads `context` as it started) and not in `afterLoad` (read-only snapshot).

## Caching

- Key: route id + the URL portion that route's own path consumes + canonicalized
  search (stable name-then-value sort) — reordered same-name params are one
  entry, and a parent layout loader keeps its entry across child navigations.
- Fresh within `staleTime` (route-level) or `defaultStaleTime` (Router prop) →
  the loader does not re-run; revisits are instant.
- Router-level defaults: `defaultStaleTime`, `defaultRetry`,
  `defaultMinLoaderDuration`, `maxCacheSize` (LRU-style eviction), `gcTime` on
  routes for idle eviction.
- `revalidateOnFocus` / `revalidateOnReconnect` (Router props, off by default)
  revalidate the active route in the background.
- **External data caches**: `externalCache: true` on a route (inherited by
  children; `false` opts out; `defaultExternalCache` on `<Router>`) declares
  that the data belongs to an external cache (e.g. TanStack Query via router
  context). The router cache then never claims freshness — the loader re-runs
  on every navigation and the external cache decides whether the network is
  hit. See the "External data cache" recipe in the README.

## Loading UX pipeline

Deciding what to render while a navigation loads, in priority order:

| Condition | Rendered | Status |
| --- | --- | --- |
| Cache has the exact `path + search` key (`optimistic: true`) | cached data of the **new** key, revalidated in background | `optimistic` |
| `keepPreviousData: true`, previous data exists for this route | previous data stays on screen | `pending` |
| otherwise | route `pendingFallback` | `pending` |
| loader or beforeLoad failed | route `errorFallback`, then the router's `errorFallback`, then a built-in `<p role="alert">` | `error` |

`keepPreviousData` applies when the pending navigation targets the same route
and the previous location committed data for it — e.g. changing table filters.
The previous value is carried into the pending snapshot (seeded by the
navigation itself); a failed loader always replaces kept data with the error
view.

**Error recovery ownership.** When a level's loader/guard fails, levels above
it keep rendering; the failed level shows its `errorFallback` *without* its
layout (layouts routinely read their own loader data unguarded, so mounting
one with no data crashes before the fallback can show); descendants of the
failed level do not mount. On retry (`invalidate()` from the fallback), the
chain's `beforeLoad` guards and `validateSearch` schemas are re-checked first,
then the snapshot stays in `error` until the whole chain has revalidated — a
parent that recovers first does not flip the screen to `active` while
descendants that never loaded are still in flight; those descendants render
their `pendingFallback` until their data commits. Reading failures: the
`errorFallback` props (`error` + ready-made `invalidate`), a parent layout,
or imperative `read()`.

The built-in `<p role="alert">` is deliberately minimal — text only, no
retry button and no translatable copy. Retry UX belongs to an app-level
`errorFallback`: it receives `invalidate` as a ready-made retry prop —
calling it re-checks guards/schema, re-runs the route loaders, clears the
route's error maps and flips the route back to content once data commits
(`useInvalidate()` inside the fallback component works too). A guard/schema
failure stays an error (or redirects), so retrying cannot bypass authorization
or validation.

```tsx
import { Router, type ErrorFallbackProps } from 'clear-safe-router';

const RetryErrorView = ({ error, invalidate }: ErrorFallbackProps) => (
  <div role="alert">
    <p>{error.message}</p>
    <button onClick={() => void invalidate()}>Retry</button>
  </div>
);
<Router routes={routeTree} errorFallback={RetryErrorView} />
```

A pending status is still reported by `useRouteStatus()` — use it for badges
instead of blocking the table (an "updating…" chip that shifts layout is an
anti-pattern here).

## Reading data

```tsx
import { getRoute, useRouteStatus } from 'clear-safe-router';

const route = getRoute('/users/$userId');
const data = route.useLoaderData();     // type flows from the loader — no manual generic
const params = route.useParams();             // { userId: string }
const search = route.useSearch();
const status = useRouteStatus();              // 'idle' | 'pending' | 'active' | 'optimistic' | 'error'
const { loaderError, beforeLoadError } = route.useErrors();
```

Data is committed together with its status: during `pending` the snapshot may
still hold the previous variant's data (with `keepPreviousData` the mismatch is
intentional). Do not assume `data` belongs to the current URL unless `status`
is `active`/`optimistic`.

## Guardrails

- **Regenerate after renaming or moving route files.** The generator only
  re-runs on dev/build start and file add/remove — a rename may leave the old
  id in `routeTree.gen.ts`. After a rename: regenerate, confirm the new id is
  present, then typecheck.
- **Layout rendered but child missing → missing `<Outlet />`.** A section
  `route.tsx` must render `<Outlet />` where children appear, or omit
  `component` for the implicit one. Dev builds warn
  `Route "x" does not render <Outlet />`.
- **Catch-all at the root.** `$.tsx` belongs at the routes root so 404 renders
  under the root layout (with the app shell), not inside an arbitrary section.
- **Redirect only in `beforeLoad`, only with `redirect()`.** `navigate()` or
  `location.href` as a redirect replacement breaks the SPA transition and
  back/forward tests; a rejected guard error lands in `beforeLoadError`.
- **Never test invalidation or caching via full page reloads.** A reload
  discards the in-memory cache and proves nothing — navigate client-side and
  stay within `staleTime`, or the test passes because the cache expired.
