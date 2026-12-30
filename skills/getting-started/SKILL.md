---
name: getting-started
description: Set up and build with clear-safe-router — file-based, provider-free routing for React SPAs with compile-time type-safe navigation, per-path+search loader caching, URL search state, blocking, invalidation and prefetch. Route any AI task about this library here first.
metadata:
  type: framework
  library: 'clear-safe-router'
  framework: react
sources:
  - https://github.com/AndrewBubnov/clear-safe-router/blob/master/README.md
  - https://github.com/AndrewBubnov/clear-safe-router/blob/master/playground/routes
  - https://github.com/AndrewBubnov/clear-safe-router/blob/master/src/core/types.ts
---

# clear-safe-router

A provider-free React SPA router with file-based routing and compile-time
type-safe navigation. There is no provider and no React context: all state
lives in a global store, components subscribe through hooks. One `<Router>` at
the root, hooks anywhere. The kernel (`clear-safe-router/core`) is
framework-free; all DOM access goes through a `RouterEnv` seam.

Import traps worth one look upfront:

| Need | Import from |
|---|---|
| `useRouteActionState` (programmatic actions) | `clear-safe-router` — **not** `react` (React 19's same-named `useActionState` is a different hook) |
| `navigate` / `invalidate` outside React | `clear-safe-router/core` (inside components: `useNavigate` / `useInvalidate` / `Route.invalidate`) |
| `resetRouterState` (tests) | `clear-safe-router/core` (also re-exported from the root) |
| Test setup: memory env, isolation, waits | `clear-safe-router/testing` — `createMemoryEnv`, `setupTestRouter`, `waitForSnapshot`/`waitForLocation`/`waitForStatus` (core-only, no React/DOM) |
| `redirect` | no root export — it is a `beforeLoad` argument, destructure it there |

## Setup

Routes are files. The Vite plugin scans the routes directory and generates
`routeTree.gen.ts` (a typed `RouteNode` tree):

```tsx
// routes/users/index.tsx
import { createFileRoute, lazy } from 'clear-safe-router';

export const Route = createFileRoute('/users/')({
	loader: ({ params, search, signal }) => fetchUsers(params, search, signal),
	staleTime: 10_000, // cache entry lives this long
	pendingFallback: <PageSkeleton />, // rendered while status is 'pending'
	component: lazy(() => import('../pages/UsersPage')),
});
```

```tsx
// App.tsx — routes come from the generator, typed against every route file
import { routeTree } from './routeTree.gen';
import { Router } from 'clear-safe-router';

createRoot(root).render(<Router routes={routeTree} />);
```

Wire the plugin once in `vite.config.ts` (`clear-safe-router/vite`): it
regenerates the tree on dev-server start, build start, and route-file
add/remove.

```tsx
// Any component — data is read per route id; the type flows from the loader,
// no manual generic needed
import { getRoute, useNavigate } from 'clear-safe-router';

const route = getRoute('/users/');
const data = route.useLoaderData();
const navigate = useNavigate();
navigate('/users/42');
navigate({ to: '/users/', search: '?sort=asc' });
```

## Feature map

The whole surface, one line each — details live in the references (load by
 task below):

- **Routing** — file-based routes (`__root`, `index`, `route.tsx` sections,
  `$param`, `$.tsx` catch-all), `layout` + `<Outlet />` nesting, lazy
  components (a failed chunk load retries on the next mount), per-route
  document `title`, compile-time
  typed navigation (`NavigateTarget` checked against
  the generated route registry).
- **Loader caching** — per route id + the URL portion the route consumes +
  canonicalized search (a parent loader keeps one entry across its children);
  `staleTime` (route) / `defaultStaleTime`, `gcTime` + `maxCacheSize` (LRU
  eviction), `invalidate()` (chain-wide, patterns, `staleOnly`).
- **Retry** — `retry: { count, delay }` or a number, per route or
  `defaultRetry`; abortable mid-delay.
- **Polling** — `pollingInterval` re-runs the loader while the route is active;
  stops on leave, restarts on return.
- **Loading UX** — `optimistic` (instant cache hit for revisited keys),
  `keepPreviousData` (previous data held during pending), `pendingFallback`,
  `minLoaderDuration` (no skeleton flashing), `errorFallback`.
- **External data cache** — `externalCache` route flag (+`defaultExternalCache`):
  hand freshness to TanStack Query or similar; the router never claims fresh.
- **Search params** — `useSearchParams()`; every combination is a cached
  navigation (see the dedicated reference — the data-table pattern).
- **Guards & hooks** — `beforeLoad` (redirect, signal), `afterLoad`,
  `defaultBeforeLoad`. `redirect` is a `beforeLoad` *argument* — there is no
  standalone `redirect` export from the root (TS2305 if imported), unlike
  TanStack's throwable helper.
- **Blocking** — `useBlocker` for dirty forms: charged → blocked →
  `proceed()`/`reset()`. The most recently mounted hook owns the claim;
  ownership transfers to the next mounted hook when it unmounts.
- **Actions** — route-owned mutations via `actions` + `useSubmitAction` (forms)
  or `useRouteActionState` (programmatic, stateful); global hooks resolve the
  current leaf, while `Route.*`/`getRoute(id).*` are bound to that route id in
  the active chain. Identical submissions in flight share one call (same route
  id, starting location, action name and canonical input). Invalidation is
  automatic for the CURRENT location's chain
  only (all cached search variants of its pathname); related routes are manual
  (`invalidate(...)`).
- **Prefetch** — `defaultPrefetch: 'hover' | 'render' | 'viewport' | 'none'`, per-link
  override, device-aware `'auto'` (viewport on touch, hover on desktop),
  concurrency 4/2, never supersedes a running flight; a navigation adopts an
  in-flight prefetch for the same target. Programmatic warmup for
  non-`<Link>` triggers (table rows, idle warmup): `usePrefetch()` /
  `routerRuntime.prefetch` — same machinery as `<Link prefetch>`.
- **Scroll restoration** — `scrollRestoration` (window or named containers),
  behavior configurable; the deepest matched route declaring it wins, so a
  layout option covers its children including sibling-to-sibling navigations.
- **View transitions** — `isAnimated` wraps navigations in
  `startViewTransition` (control duration in CSS via `::view-transition-group`);
  a missing update callback falls back after 1s.

## Essential constraints

- **No context, no provider.** Hooks read a global singleton; render `<Router>` once.
- **Route files own the route.** Conventions: `__root.tsx` (required), `index.tsx`,
  `route.tsx` (a section wrapper that contributes options/layout to its children
  without adding a path segment), `$param.tsx` (dynamic segment), `$.tsx`
  (catch-all, keep it last). Paths inside a directory nest naturally; the
  generator validates ids, param names and file shape.
- **The loader is the data owner.** `loader` receives
  `{ params, search, context, signal, attempt, location }` and returns anything
  serializable. Its result is cached under a route-scoped key: the route id +
  the part of the URL that route's own path consumes + the canonicalized search
  — a parent layout loader is shared across child navigations, while a different
  query string is a different entry. `search` is a plain object (multi-value
  keys collapse; read `location.search` raw for repeated keys).
- **`beforeLoad` is for guards, not data.** Redirect via `redirect()` in its
  args; a thrown/rejected error lands in `beforeLoadError` and renders
  `errorFallback`.
- **Search params are navigations.** `setSearchParams` performs a full
  navigation: it pushes a history entry and re-runs the loader for the new
  `pathname + search`. Never bypass it by writing to the store or calling
  `history.*` directly.
- **Render during loading is a three-slot pipeline** (route-level opt-ins, see
  below): `optimistic` → `keepPreviousData` → `pendingFallback`. The gate covers
  the whole route level: while the route's loader runs, its layout is not
  mounted either, so a layout sees its own loader data only after it commits.
  Errors always replace content with `errorFallback`; with neither the route's
  nor the router's `errorFallback` set, a built-in `<p role="alert">` shows
  the message — a failed loader is never a silent empty page. Consequently a
  route component never mounts when its own loader/guard failed, so reading
  `loaderError` there is dead code (the trap for CRR migrants): handle failures
  in `errorFallback` (it receives `error` and a ready-made `invalidate` retry
  as props), or read them from a
  parent layout / via `read()` (the failing route's own layout is skipped,
  like while pending). The built-in
  fallback is deliberately text-only (no retry button, no translatable
  copy); a retry affordance is an app-level `errorFallback` whose button
  calls `invalidate()` (the `useInvalidate()` hook inside components) — it
  re-checks the chain's `beforeLoad` guards and `validateSearch` schemas,
  re-runs the route loaders, clears the error maps and flips the route back
  to content.
- **Routes without a `loader` never have loader data.** Do not read `data` on a
  loader-less route.
- **Aborts are automatic.** Each navigation has one signal, passed to the
  loader; superseding a navigation cancels the previous flight. Do not create
  your own `AbortController` for loaders.
- **Router config props apply only when passed.** An absent prop (or one
  removed later) leaves the current configuration untouched — including values
  set before mount via `configureRouter()`. To change a value back, pass it
  explicitly; removal never restores the documented default.
- **Route trees register by object identity.** Matching and id-lookup tables
  are compiled per passed tree object: pass a new tree object to re-register
  (a regenerated `routeTree.gen.ts` import does this); mutating the registered
  tree in place is not picked up.

## Testing the router

Headless logic tests (no rendering) go through `clear-safe-router/testing` —
do not hand-roll a memory env or the env/reset/register order per suite:

```ts
import { setupTestRouter } from 'clear-safe-router/testing';
import { navigate } from 'clear-safe-router/core';

let testRouter: ReturnType<typeof setupTestRouter>;
beforeEach(() => {
  testRouter = setupTestRouter({ routes: routeTree, initialUrl: '/invoices' });
});
afterEach(() => testRouter.dispose());

it('loads the invoice', async () => {
  const navigation = navigate('/invoices/inv-1');
  await testRouter.waitForStatus('active'); // subscribes; no polling sleeps
  await navigation;
});
```

- `setupTestRouter` guarantees the order that matters for the singleton:
  installs the env first (reset reads the initial location from it), resets
  state, applies `context`, registers routes. `dispose()` resets and
  restores the previous env and `routerConfig` (including keys added during
  the test). `createMemoryEnv` alone is the same memory history (stack +
  popstate, scroll store, visibility/online controls) for custom setups.
- Wait on subscriptions, not sleeps: `waitForSnapshot` /
  `waitForLocation` / `waitForStatus`. A pending snapshot already carries
  the target location, so pair `waitForLocation` with
  `waitForStatus('active')` for the settled signal. Under fake timers the
  wait timeout only fires when timers advance.
- Rendered tests: build the helper on `setupTestRouter` + your renderer
  (this is the shipped `renderTestRouter` shape — the testing entry itself
  stays React-free):

```tsx
import { render } from '@testing-library/react';
import { Router } from 'clear-safe-router';
import { setupTestRouter } from 'clear-safe-router/testing';

let testRouter: ReturnType<typeof setupTestRouter>;
let utils: ReturnType<typeof render>;
beforeEach(() => {
  testRouter = setupTestRouter({ routes: routeTree, initialUrl: '/' }); // before mounting
  utils = render(<Router routes={routeTree} />);
});
afterEach(() => {
  utils.unmount();      // first: unmount cancels in-flight work
  testRouter.dispose(); // then: reset + restore env/config
});
```

- Wrap imperative `navigate`/`invalidate` calls in tests in
  `await act(async () => { ... })`; always await the act (a floating
  `void act(...)` poisons the act scope for later assertions).
- `resetRouterState()` alone does not reset `RouterEnv`, `routerConfig`, or
  the URL — `setupTestRouter`/`dispose()` handle env+config; skipping reset
  between mounts keeps cache/context alive by design (remount semantics).

## Guardrails — symptoms that cost real time

Check these before debugging; each rule came from an actual failure in a
router-comparison build:

| Symptom | Rule |
|---|---|
| `tsc` falls over with "module not found" on a clean clone | `routeTree.gen.ts` is generated, not shipped — run the generator (or the dev server) before typecheck/build. The Vite plugin does this on dev/build start; CI scripts must call `clear-safe-router generate` first |
| A renamed/moved route file still resolves to the old id | Regenerate and verify the generated file contains the new id; the tree is not "fixed up" on rename |
| Edits to the route tree object had no effect | Trees register by identity — import/pass a NEW tree object (regeneration does this); in-place mutation of the registered object is not picked up |
| Layout rendered, child page missing | A section `route.tsx` **must render `<Outlet />`** for children (or omit `component` for the implicit one); in dev the router warns `does not render <Outlet />` |
| 404 rendered without the app shell | Keep `$.tsx` at the routes root so the catch-all matches under the root layout |
| Redirect broke Back/Forward or tests | Redirect only via `redirect()` inside `beforeLoad`; never `navigate()`/`location.href` |
| URL changed, data is stale | Search params are part of the cache key — the loader re-runs only if the navigation went through `setSearchParams`/`Link`/`navigate`, not a manual `history` write |
| After a mutation a RELATED screen shows stale data | The cache is keyed by route+search, not by entity — invalidate every affected route explicitly and verify each linked screen |
| A manual `invalidate([...])` triggers a duplicate fetch | The current location's chain is invalidated automatically after an action; list only OTHER affected routes |
| A cache/invalidation test "passes" | Full page reloads reset the in-memory cache — test invalidation with SPA navigation, inside `staleTime` |
| A one-shot mock failure (`failureMode=next`-style) was consumed before the scenario's own request | Prefetch (hover/render) can eat it first — disable or drain prefetch for failure-order cases (`defaultPrefetch="none"` on the test Router, per-link `prefetch="none"`, or clear mock counters after render settles) |
| Test reads intermediate state mid-navigation | Wait for settling — URL stable and no requests in flight (`waitFor` on data/pending flags), never fixed sleeps; a mid-transition read asserts a state the user never sees |
| Garbage query values (`?status=garbage`) reached the data | Parse and normalize in the schema/parse step; never trust the raw string beyond the parse |
| `getRoute('/tasks')` misses the index route's actions/data | Index route ids carry a trailing slash (`/tasks/`) — a distinct id from the section. Route ids are exact: use `getRoute('/tasks/')` to address the index even when a `/tasks` layout exists; the bare spelling resolves `/tasks/` only when no exact `/tasks` route exists |
| Test asserts on the URL string | Compare parsed `URLSearchParams` values, not the serialized URL — defaults are omitted from the URL by design |
| "Late" answers overwrite fresh ones on fast navigation | Pass the loader's `signal` into `fetch` and abort on it |
| Mutations break when two fire at once | Serialise per entity: one in-flight mutation per list item, rollback applies by that item's key only |
| Unit tests leak router state into each other (a later test fails only after an earlier one ran) | The router is a process-global singleton — use `setupTestRouter`/`dispose()` from `clear-safe-router/testing` (restores env + config) or hand-roll `resetRouterState` + URL setup + config restore in `beforeEach`/`afterEach`; see [Testing the router](#testing-the-router) above |
| A section layout crashes on `data.name` right after navigation | A route level (its layout included) renders only after THAT route's loader data commits; a layout reading a DIFFERENT route's data (e.g. a parent reading its child's) may still see `undefined` — read the route's own data there, or guard cross-route reads |
| Logout, user/locale/permission change — need everything refetched | `invalidate({ all: true })` revalidates every cache entry in one call (cache-only — uncached paths are never fetched); for a dead session prefer `resetRouterState()` + navigate: wipe the state, do not refetch it |
| README/docs disagree with observed behavior | Trust the installed source (`dist/*.d.ts`, network log) over documentation; this repo's README documents current behavior — older installed versions differ |

## Load by task

- Route files, nesting, layouts, Outlet, params, catch-all, lazy components →
  [routes and loaders](references/routes-and-loaders.md)
- Caching, `staleTime`/`gcTime`, loading UX (`optimistic`, `keepPreviousData`,
  `pendingFallback`, retry, polling, external cache) →
  [routes and loaders](references/routes-and-loaders.md)
- Optimistic writes against an external cache, rollback, mutation guardrails →
  [optimistic mutations](references/optimistic-mutations.md)
- URL query state, filters/sort/pagination tables, multi-value params →
  [search params as state](references/search-params-state.md)
- Navigation, blockers, invalidation, prefetch, actions, scroll →
  [navigation and blocking](references/navigation-blocking-invalidation.md)

## API discovery

The package root also ships `llms.txt` — a compact dual-valid map (package-
relative links that resolve inside `node_modules`, absolute repository links)
for first-pass orientation. Inside an installed package, inspect `dist/types/index.d.ts` (the public React API
surface), then `dist/types/core/types.d.ts` for route options, `LoaderArgs`
and hook signatures, and `dist/types/types.d.ts` for `FileRouteOptions`. In
the GitHub repository the same types live at `src/index.tsx`,
`src/core/types.ts` and `src/types.ts`. The repository's playground
(`playground/routes/` + `playground/pages/`) shows every feature wired
end-to-end against a fake in-browser server; the data-table demo is the
reference for URL-owned query state. For a complete application using the
patterns together (instead of feature-at-a-time demos),
[clear-safe-router-example](https://github.com/AndrewBubnov/clear-safe-router-example)
is a small CRM app — file routes, typed search, guards, actions, blocker,
prefetch, scroll, and the TanStack Query external-cache recipe — with a
README pattern map and a pattern test suite.
