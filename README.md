# Clear Safe Router

[![CI](https://github.com/AndrewBubnov/clear-safe-router/actions/workflows/ci.yml/badge.svg)](https://github.com/AndrewBubnov/clear-safe-router/actions/workflows/ci.yml)
[![npm version](https://img.shields.io/npm/v/clear-safe-router)](https://www.npmjs.com/package/clear-safe-router)

> **AI agents:** this package ships an Agent Skill with setup recipes, the loading
> pipeline and per-task references — route any task about this library there first.
> Read
> [`skills/getting-started/SKILL.md`](https://github.com/AndrewBubnov/clear-safe-router/blob/master/skills/getting-started/SKILL.md),
> or from the installed package run `npx clear-safe-router skill` to print it,
> or `npx clear-safe-router skill install` to copy it into your agent's skills
> directory (`.claude/skills/` by default, `--to` overrides the target).
> A compact map of the package also ships as [`llms.txt`](llms.txt) — entry
> points, architecture rules and links, versioned with the installed code.

A provider-free React SPA router with **file-based routing** and **compile-time type-safe navigation** — nested routes, typed `Link` and hooks, loaders with caching, actions, blockers, prefetching, and scroll restoration, all wired up by a small Vite plugin.

> The "safe" in the name means **type safety** — refactoring-proof routes and params — not security in the vulnerability sense.

Built on the core runtime from [clear-react-router](https://github.com/AndrewBubnov/clear-react-router) ([npm](https://www.npmjs.com/package/clear-react-router)). Clear Safe Router adds the file-based route generation and the compile-time type layer on top of it.

## Why Clear Safe Router?

Most React routers ask you to choose: central route config *or* file-based routes, runtime checks *or* type safety. Clear Safe Router does both halves at once:

- **File-based routing** — a route is a file under your app's routes directory. The Vite plugin generates the route tree and the type registry from your file structure.
- **Compile-time type safety** — `<Link to="...">`, `useNavigate`, `Route.useParams()`, and `Route.useLoaderData()` know every route of your app: unknown route IDs and missing or misnamed params are compile errors, not runtime surprises.
- **Provider-free** — one `<Router />` in the tree, one global store. Every hook and `Link` works anywhere, including components rendered outside the router.
- **Small, explicit API** — loaders, caching, invalidation, blockers, prefetch, actions. No RouteProvider nesting, no plugin context, no magic.

> TL;DR? **[Try the live playground](https://clear-safe-router.vercel.app/)** — no setup, click around.
> Prefer reading code? **[clear-safe-router-example](https://github.com/AndrewBubnov/clear-safe-router-example)** is a small CRM app using the patterns below end to end.

## Features

- **File-based routing** — routes defined by files, generated into a typed route tree
- **Compile-time type safety** — typed `Link`, `navigate`, `useParams`, `useLoaderData` with route-existence and param checking
- **Typed search params** — `validateSearch` turns the URL query into a typed object with defaults: `Route.useSearch()` is typed, `Link`'s `search` and `Route.setSearch()` are checked against the schema
- **Nested routes & layouts** — layouts stack outermost-first and stay mounted across child navigation
- **Data loading** — built-in loaders with TTL-based caching (`staleTime`), LRU eviction (`maxCacheSize`), garbage collection (`gcTime`)
- **Route actions** — mutations with automatic invalidation
- **Navigation blocking** — prevent accidental navigation (including browser Back/Forward) with `useBlocker`
- **Programmatic redirects** — redirect from a `beforeLoad` hook
- **Cache invalidation** — manual revalidation of the current route, concrete paths, or dynamic patterns
- **Prefetching** — hover / render / viewport strategies with a bounded, queued prefetch pipeline
- **Optimistic navigation** — instantly render stale cached data while fresh data loads in the background
- **Retry** — automatic loader retry, applied to every cache revalidation path
- **Polling** — revalidate a route's data on an interval while it is active
- **Lazy routes** — code-splitting with `lazy()`
- **Deferred data** — React 19 `use()` support: navigate on fast data, stream the slow parts
- **Scroll restoration** — window and named containers, with manual restore for late content
- **Cache inspection** — opt-in live snapshot of cached loader entries for devtools
- **View transitions** — optional page animations via the native View Transitions API
- **Browser history** — full back/forward support, blockers included

## Getting Started

```bash
npm install clear-safe-router
```

### Headless core (no React, no DOM)

The navigation kernel — matching, caching, loaders, guards, actions — is a
framework-free module shipped as the `clear-safe-router/core` subpath:

```ts
import { setRouterEnv, nullEnv, navigate, snapshot } from 'clear-safe-router/core';

// Provide your own platform (memory history, server, custom shell).
// Start from `nullEnv` and override only what your host can support:
setRouterEnv({
  ...nullEnv,
  currentLocation: () => ({ pathname: '/a', search: '', state: null }),
  currentUrl: () => '/a',
});
```

A ready-made browser implementation (no React involved) is available as
`clear-safe-router/browser-env` for building your own adapter:

```ts
import { browserEnv } from 'clear-safe-router/browser-env';
```

The env is process-global: **one adapter per process**. Hosts that install
their own `RouterEnv` before importing an adapter keep it — the React adapter
only wires `browserEnv` while the default `nullEnv` is still in place.

The core never detects dev mode by itself: the React adapter turns both
warnings on when `process.env.NODE_ENV !== 'production'` (the consumer's own
bundler decides the mode), and a host can force them off with
`configureRouter({ warnOnUnmatchedRoutes: false, warnOnHiddenChildren: false })`
or on explicitly in any environment.

The core compiles without `lib: DOM` and never touches `window`/`document` —
every platform operation goes through the `RouterEnv` seam. The React layer is
an adapter on top of it; the same seam is the integration point for other view
layers.

#### Core public surface

`clear-safe-router/core` exports both the high-level navigation API and the
lower-level primitives adapters and tests are built from:

- **Environment and config:** `RouterEnv`, `nullEnv`, `setRouterEnv`,
  `getRouterEnv`, scroll env types, `routerConfig`, `configureRouter`.
- **State and stores:** `snapshot`, `subscribe`, `initialLocation`, `routeKey`,
  `contextStore`, `dataStore`, `blockerStateStore`, `blockedTargetStore`,
  `cacheSnapshotStore`, `syncCacheSnapshot`, `resetRouterState`.
- **Navigation and data:** `navigate`, `invalidate`, `prefetch`,
  `submitRouteAction`, `updateSearchParams`, `updateRouteSearch`,
  `setRouterConfig`, `setupRevalidation`, `stopPolling` — plus the low-level
  `loadLocation`, `commit`, `handlePopState`, and `processBlockedTarget`.
- **Matching and URLs:** `matchRoutes`, `interpolate`, `formatSearch`,
  `resolveTarget`, `splitLocation`, `isSameLocation`.
- **Scroll:** `captureScroll`, `applyScrollRestoration`, `restoreScrollNow`.
- **Types:** route, loader, guard, snapshot, cache, blocker, and
  typed-destination types.

Most hosts call the high-level functions (`navigate`, `invalidate`, `prefetch`,
`submitRouteAction`, `snapshot`, `subscribe`). The low-level primitives
(`commit`, `loadLocation`, `handlePopState`, matching and scroll helpers) expect
the host to coordinate the env, route tree and state the same way `navigate`
does; prefer `navigate` unless writing an adapter or test harness. The exported
stores are plain store objects with `getState`/`setState`/`subscribe` for custom
UI adapters.

### 1. Add the Vite plugin

```ts
// vite.config.ts
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { clearSafeRouter } from 'clear-safe-router/vite';

export default defineConfig({
  plugins: [
    react(),
    clearSafeRouter(), // scans src/routes, generates src/routeTree.gen.ts
  ],
});
```

The plugin generates the route tree on dev-server start and on every build, watches the routes directory, and full-reloads the page when routes are added or removed. Editing a route file's code regenerates silently — if the tree is unchanged, no full reload happens and Vite's normal HMR applies.

> **Before your first typecheck or CI run, generate the tree once** (`npx clear-safe-router generate`, or start the dev server). The plugin generates on dev/build start, but a plain `tsc` run never invokes Vite — without `routeTree.gen.ts` the generated-file import fails to resolve and every typed API is empty (see [below](#1-add-the-vite-plugin)).

The plugin is ESM-only. If your project has no `"type": "module"` in `package.json`, Vite may load `vite.config.ts` as CJS and fail to import the plugin (`ERR_REQUIRE_ESM`); add `"type": "module"` (Vite itself loads fine either way) or migrate the config to `vite.config.mts`. Options:

| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `routesDirectory` | `string` | `'src/routes'` | Directory scanned for route files |
| `generatedFile` | `string` | `'src/routeTree.gen.ts'` | Where the generated route tree is written |

Without the plugin (CI, non-Vite setups, sandboxes that forbid child
processes), the same generation runs through the package CLI — in-process,
with paths resolved against the **current working directory**:

```bash
npx clear-safe-router generate                    # src/routes → src/routeTree.gen.ts
npx clear-safe-router generate --routes app/routes --out app/routeTree.gen.ts
```

Programmatically (test setup, CI lint/model steps, sandboxes that forbid
spawning the CLI), the same generator is importable in-process:
`import { generateRoutes } from 'clear-safe-router/generate'` — paths
resolve the same way, and the output is written only when its content
actually changes (unchanged trees leave the generated file untouched,
line endings preserved), so generation is safe to run on every setup.

Resolution order for the generator: `CLEAR_ROUTER_ROOT` (what the Vite plugin
sets) beats the process cwd. `CLEAR_ROUTER_ROUTES` / `CLEAR_ROUTER_OUTPUT`
work the same way as the flags.

Until the tree is generated, the whole typed surface is closed **by design**:
`TypedRouterRouteMap` is empty, so `RouteId` is `never` and even
`createFileRoute` fails to typecheck. That is not a broken environment — run
the generator (or start the dev server) and the types appear.

### 2. Create the root route

```tsx
// src/routes/__root.tsx
import { createFileRoute, Outlet } from 'clear-safe-router';

export const Route = createFileRoute('__root__')({
  component: () => <Outlet />,
});
```

### 3. Create your first routes

```tsx
// src/routes/index.tsx  →  "/"
import { createFileRoute } from 'clear-safe-router';

export const Route = createFileRoute('/')({
  component: () => <h1>Home</h1>,
});
```

```tsx
// src/routes/about.tsx  →  "/about"
import { createFileRoute } from 'clear-safe-router';

export const Route = createFileRoute('/about')({
  component: () => <h1>About</h1>,
});
```

### 4. Mount the router

```tsx
// src/main.tsx
import { createRoot } from 'react-dom/client';
import { Router } from 'clear-safe-router';
import { routeTree } from './routeTree.gen';

createRoot(document.getElementById('root')!).render(
  <Router routes={routeTree} />
);
```

That's it. `<Link to="/about">` is now a fully typed navigation — try changing it to a route that doesn't exist.

## File Conventions

```
src/routes/
  __root.tsx              # Required root route (id "__root__")
  index.tsx               # "/"
  about.tsx               # "/about"
  products/
    route.tsx             # "/products" — the folder's segment; parent for the folder's children
    index.tsx             # "/products/" (distinct id from "/products")
    $productId.tsx        # "/products/:productId"
    $productId/           # nests under the sibling $productId.tsx (it acts as the parent)
      reviews.tsx         # "/products/:productId/reviews"
  $.tsx                   # Catch-all "/*" (must be terminal), params { _splat }
```

| File | Route ID | Notes |
|------|----------|-------|
| `__root.tsx` | `__root__` | Required. Typically renders `<Outlet />` |
| `index.tsx` | `/products/` | Shares the parent's URL but gets a **distinct ID** (trailing slash) — its own component, loader and cache entry |
| `route.tsx` | `/products` | The folder's own route. Required when a folder has child routes and no sibling file with the same segment name |
| `$name.tsx` | `/products/$name` | Dynamic segment; `$name` becomes a URL param |
| `$name/` (folder) | — | Children nest under the sibling `$name.tsx` route file |
| `$.tsx` | `/$` | Catch-all, matches any depth, `_splat` param. Must be terminal — nothing can nest below it |

Rules the generator enforces (with file-accurate errors in dev):

- Every route file must export `const Route = createFileRoute('<its id>')(...)`.
- Route IDs are unique; two files cannot produce the same ID.
- Static and dynamic paths may coexist (`/products/new` and `/products/$productId`); two dynamic segments at the same level must differ in name.
- Dynamic parameter names must be unique within one route.

The canonical list + detail shape is a thin section parent, with the list as the folder's index and the detail as a sibling child:

```text
invoices/
  route.tsx   # section wrapper: layout/nav + <Outlet />   (id /invoices)
  index.tsx   # the list page                              (id /invoices/)
  $id.tsx     # the detail page                            (id /invoices/$id)
```

If the list page itself sits in `invoices.tsx` (or `route.tsx` with its own page component), that file becomes the **parent route** of the folder's children — it must render `<Outlet />` for the detail (or any child) to mount. Without it, a deep link like `/invoices/10001` keeps showing the list; dev builds warn `does not render <Outlet />` naming the hidden child route.

## The Generated File

`routeTree.gen.ts` (do not edit) contains two things:

```ts
import { Route as r0 } from './routes/index';
import { Route as r1 } from './routes/about';
import { Route as r2 } from './routes/products/$productId';

// 1. The runtime tree the <Router> consumes
export const routeTree = { /* nested RouteNode tree with resolved paths */ };

// 2. A module augmentation registering your route IDs with the core library
declare module 'clear-safe-router/core' {
  export interface TypedRouterRouteMap {
    '/': typeof r0;
    '/about': typeof r1;
    '/products/$productId': typeof r2;
    // ...
  }
}
```

Every typed API — `Link`'s `to`, `useNavigate`, `Route.useParams()`, `Route.useLoaderData()`, `getRoute()` — derives its literals from `keyof TypedRouterRouteMap`. The library itself never lists routes: your app registers them by generating this file. Add a route file, and the whole typed surface knows it on the next generation.

## Deployment (static hosting)

The router uses the History API (`pushState` + `popstate`) exclusively — there is no hash mode, and hash fragments in string navigation targets are stripped (see [Link](#link)). Deep links and page refreshes therefore need an SPA fallback on static hosts: every path must serve `index.html`, otherwise refreshing e.g. `/about` returns 404.

The playground in this repo deploys as-is: `vercel.json` builds only the playground (`npm run build:playground`), publishes its `dist-playground/` output, and rewrites every path to `index.html`:

```json
{
  "buildCommand": "npm run build:playground",
  "outputDirectory": "dist-playground",
  "rewrites": [{ "source": "/(.*)", "destination": "/index.html" }]
}
```

Deploying **your own app** built on the library — a plain Vite app with the default `dist/` output — only needs the rewrites:

```json
{ "rewrites": [{ "source": "/(.*)", "destination": "/index.html" }] }
```

Netlify (`public/_redirects`):

```text
/*    /index.html   200
```

The host rewrite only serves the app shell. To render your own UI for unknown client-side URLs, add a catch-all route (`$.tsx`) — see [File Conventions](#file-conventions).

## API

### `<Router />`

Rendered once. Owns browser URL/history and the global store.

```tsx
import { Router } from 'clear-safe-router';
import { routeTree } from './routeTree.gen';

<Router routes={routeTree} />
```

| Prop | Type | Default | Description |
|------|------|---------|-------------|
| `routes` | `RouteNode` | required | The generated `routeTree`. Registration is by object identity (matching and id-lookup tables are compiled per tree object): pass a new tree object to re-register — mutating the passed tree in place is not picked up |
| `notFound` | `ReactNode` | `<p>Not found</p>` | Rendered when no route matches the URL |
| `pendingFallback` | `ReactNode` | `undefined` | Global fallback shown while the first navigation is pending |
| `errorFallback` | `ComponentType<ErrorFallbackProps>` | `undefined` | Global error view for routes without their own `errorFallback`; without either, a built-in `<p role="alert">` shows the message. Receives `{ error, invalidate }` — `invalidate()` is the ready-made retry |
| `errorBoundary` | `ComponentType<{ children }>` | `undefined` | Custom error boundary around the route tree (catches render-time errors) |
| `maxCacheSize` | `number` | `100` | Maximum cached loader entries; the least recently used entry is evicted when the limit is reached (the active route's entry is never evicted) |
| `isAnimated` | `boolean` | `false` | Enable page transitions via the native View Transitions API |
| `context` | `Record<string, unknown>` | `{}` | Initial router context. Passing a new object after mount merges it into the existing context |
| `defaultTitle` | `string` | `undefined` | Document title used when no matched route declares a `title`. Route titles override it; with neither, the title is left untouched |
| `defaultStaleTime` | `number` | `0` | Default time before cached loader data is considered stale |
| `defaultRetry` | `number \| { count, delay }` | `undefined` | Default revalidation retry policy |
| `defaultPrefetch` | `'hover' \| 'render' \| 'viewport' \| 'none' \| 'auto'` | `'hover'` | Default prefetch strategy for `Link`s. `'auto'` resolves at hover-time: `hover` on desktop, `viewport` on mobile |
| `defaultExternalCache` | `boolean` | `undefined` | `externalCache` fallback for routes that don't declare it: the router cache never claims freshness — the loader re-runs on every navigation and the external data cache decides whether the network is hit. Route-level override: `externalCache` |
| `defaultHoverPrefetchDelay` | `number` | `150` | Hover delay in ms before prefetching |
| `defaultMinLoaderDuration` | `number` | `0` | Default minimum time the pending fallback stays visible (anti-flicker) |
| `defaultBeforeLoad` | hook | `undefined` | Runs first in the `beforeLoad` guard chain of every navigation (before all route hooks, receiving the leaf's params) |
| `defaultAfterLoad` | hook | `undefined` | Runs after every successful navigation (after the leaf route's own `afterLoad`) |
| `defaultScrollRestorationBehavior` | `'auto' \| 'smooth' \| 'instant'` | `'auto'` | Default scroll restoration behavior |
| `revalidateOnFocus` | `boolean` | `false` | Stale-only revalidation when the tab regains focus |
| `revalidateOnReconnect` | `boolean` | `false` | Stale-only revalidation when the browser regains connectivity |
| `enableCacheSnapshot` | `boolean` | `false` | Builds the snapshot consumed by [`useCacheSnapshot()`](#usecachesnapshot) |

Config props (`isAnimated`, the `default*` family, `revalidateOnFocus`/`revalidateOnReconnect`, `enableCacheSnapshot`) are applied **only when passed**: an absent prop leaves the current configuration untouched, including values set before mount via `configureRouter()`. Removing a prop after mount does not restore its default — the previously applied value stays in effect, so pass the desired value explicitly to change it back.

### `createFileRoute(id)(options)`

The single export a route file provides. `id` is the file's route ID; the type layer checks it against the generated registry.

| Option | Type | Description |
|--------|------|-------------|
| `component` | `ComponentType \| LazyComponent` | The route's element. Plain functions, `React.memo`/`forwardRef` wrappers, `React.lazy` and the router's `lazy()` all work. Omitted on parent routes: an implicit `<Outlet />` renders the child automatically. **With a `component`, rendering `<Outlet />` is on you** — children don't render without it (a dev warning fires) |
| `title` | `string \| (args) => string` | Document title for this route (`document.title`), applied when a navigation commits successfully. The deepest matched route declaring one wins over parents and `defaultTitle`; a function receives `{ params, search, context }`. Pending and failed navigations leave the previous title in place |
| `layout` | `ComponentType<{ children }>` | Wraps this route's content — see [Layouts](#layouts) |
| `validateSearch` | `{ parse(raw: Record<string, string \| string\[\]>): Output; serialize(value: Output): Record<string, string \| number \| boolean \| null \| undefined \| (string \| number)\[\]> }` | Typed search contract (repeated keys arrive as arrays, arrays serialize back) — see [Typed search (`validateSearch`)](#typed-search-validatesearch) |
| `loader` | `({ params, search, urlSearchParams, context, signal, attempt, location }) => unknown \| Promise<unknown>` | Loads the route's data. Runs top-down (parent first), before the route renders. Note: repeated query keys collapse to their last value in `search` — for multi-value reads use the `urlSearchParams` arg (`getAll`) |
| `beforeLoad` | `({ params, search, context, location, signal, redirect, setContext }) => void \| Promise<void>` | Runs for **every matched route on the chain** (parent → leaf, before any loader). Carries the navigation's abort signal — superseded when the next navigation starts, so in-flight guard work (an API call) can cancel itself. Prefetch guards receive the prefetch attempt's own signal. Actions intentionally have no signal — no navigation lifecycle — see [`redirect`](#redirect-redirect-in-beforeload) |
| `afterLoad` | `({ params, search, context, location }) => void \| Promise<void>` | Runs after a successful navigation to this route. `location` matches the committed snapshot, including `prevLocation`. Failures are logged with the route id, they do not fail the navigation |
| `actions` | `(args) => Record<string, (data) => unknown \| Promise<unknown>>` | Route mutations — see [Route Actions](#route-actions) |
| `pendingFallback` | `ReactNode` | Shown while this route's loader (or first data load) is pending. The gate covers the whole route level: the route's `layout` is not mounted either while its loader data is pending, so a layout reading its own `useLoaderData()` only ever renders with the data in hand — no guard needed. Reading a DIFFERENT route's data (a parent layout reading its child's) can still be `undefined` while that route loads |
| `errorFallback` | `ComponentType<ErrorFallbackProps>` \| `LazyComponent` | Error view for this route's loader/`beforeLoad` errors; receives `{ error, invalidate }` for a ready-made retry |
| `staleTime` | `number` | ms before cached data is stale. `Infinity` keeps it fresh until invalidated, evicted or garbage-collected |
| `gcTime` | `number` | ms an unused cache entry survives after navigating away before being garbage-collected |
| `externalCache` | `boolean` | Marks routes whose data is owned by an external cache: the router cache stores values but never claims freshness — prefetch and navigation entries alike are always stale, so the loader re-runs on every navigation. Declared on a section route and inherited by children; a child can opt out with `false` |
| `retry` | `number \| { count, delay }` | Revalidation retry policy — see [Retry](#retry) |
| `optimistic` | `boolean` | Navigate instantly using stale cached data while it revalidates |
| `keepPreviousData` | `boolean` | While pending, keep the previous loader data on screen instead of the pending fallback — see [Keep previous data](#keep-previous-data) |
| `pollingInterval` | `number` | Revalidate this route's data every N ms while active (ignores `staleTime`) |
| `minLoaderDuration` | `number` | Minimum time the pending fallback stays visible |
| `scrollRestoration` | `boolean \| string[]` | Restore window scroll (`true`) or named containers (array of element `id`s) |
| `scrollRestorationBehavior` | `'auto' \| 'smooth' \| 'instant'` | Scroll behavior for restoration |

**Loader/hook args:**

```ts
{
  params: Record<string, string>;     // URL params matched for THIS route
  search: Record<string, string>;     // URL search parameters — repeated keys COLLAPSE to the last value (`?a=1&a=2` → a:'2');
                                      // repeated keys matter → declare validateSearch: parse receives arrays for them
  context: Record<string, unknown>;   // router context
  location: RouterLocation;           // { pathname, search, state }
}
```

`search` is already a **plain record** - pass it straight to your parser, no `new URLSearchParams(location.search)` needed: `loader: ({ search }) => loadTasks(parseTaskFilters(search))`. Reach for `location.search` (a string) only for multi-value keys (`getAll`).

The `loader` additionally receives:

```ts
{
  signal: AbortSignal; // aborted when a newer navigation supersedes this one — pass to fetch()
  attempt: number;     // 1-based attempt counter: 1 on first try, 2+ on retries
}
```

> **Note:** `beforeLoad` runs for **every matched route** on the chain, parent first, leaf last — and **before any loader runs**. A guard declared on a section route protects every URL under it, and a redirect or a thrown error at any level cancels the rest of the chain *and* all loaders below it. This makes `beforeLoad` the place for auth guards that also prevent unnecessary data fetching. `defaultBeforeLoad` (global) runs first, receiving the leaf's params.

**What the generated `Route` object gives you** (typed per route ID):

```tsx
import { Route } from './routes/products/$productId';

Route.useParams();       // { productId: string } — typed
Route.useSearch();       // the schema's parsed object when the route declares validateSearch, Record<string, string> otherwise
Route.useLoaderData();   // loader return type — inferred, no generics needed
Route.useRouteStatus();  // 'idle' | 'pending' | 'active' | 'optimistic' | 'error'
Route.useErrors();       // { loaderError, beforeLoadError } — this route's failures
```

The same typed API works in **any React render** — anywhere in the tree, even
outside `<Router>` (the global singleton makes it work):

```tsx
import { getRoute } from 'clear-safe-router';

const productRoute = getRoute('/products/$productId');
productRoute.useParams().productId; // typed: string — inside a component's render
productRoute.useLoaderData();       // typed from the route's loader — the generated map carries each route's Route object type
```

The `use*` methods are real hooks (store subscriptions) — call them during
render, never in event handlers or timeouts. For code outside React render,
`RouteApi.read()` is the imperative counterpart: no subscription, just the
current snapshot:

```tsx
// an event handler, an analytics callback, a test — anywhere
const current = productRoute.read(); // { params, search, data, status, error, loaderError, beforeLoadError }
current?.params.productId;           // typed — or `undefined` when the route is not in the active chain
```

Route ids are exact. A folder index route carries a trailing slash
(`/products/`) and is distinct from its section layout (`/products`).
`getRoute` accepts the bare index spelling only when no route has that exact
id, so an index under a layout must be addressed by its canonical id
(`getRoute('/products/')`); otherwise `/products` resolves the layout.
`read()` and `useRouteData` use the same resolution.

### Imperative runtime (`routerRuntime`)

For non-React code — workers, analytics, legacy callbacks, CLI glue — the
process-global runtime is exported from the package root:

```tsx
import { routerRuntime } from 'clear-safe-router';

await routerRuntime.navigate('/products/42');            // same as useNavigate()
await routerRuntime.invalidate();                        // same as useInvalidate()
await routerRuntime.prefetch('/products/42');            // same as usePrefetch() and <Link prefetch>
```

Same signatures as the hooks, no React dependency — the hooks are thin
delegates to these.

### Nested routes & layouts

A folder nests under its `route.tsx` (or sibling file). A parent route needs **no component**: the router renders an implicit `<Outlet />` for any route whose children match. Add a `component` only when the parent itself renders content — then it **must render `<Outlet />`** where children appear. A component that doesn't (e.g. it returns `null` or just layout chrome) silently renders nothing below it — in dev the router warns `does not render <Outlet />`; no component at all is the way to get the implicit Outlet back.

```tsx
// src/routes/nest/route.tsx — layout-only parent
import { createFileRoute, Outlet } from 'clear-safe-router';

export const Route = createFileRoute('/nest')({
  component: Outlet, // or omit — implicit
});
```

```tsx
// src/routes/nest/$nestId/route.tsx — chrome + outlet
export const Route = createFileRoute('/nest/$nestId')({
  layout: NestChildLayout,
  component: Outlet,
});
```

```tsx
// src/routes/nest/$nestId/index.tsx — the page itself
export const Route = createFileRoute('/nest/$nestId/')({
  loader: ({ params }) => fetchNest(params.nestId),
  staleTime: Infinity,
  pendingFallback: <ProductSkeleton />,
  component: NestChildPage,
});
```

**Layouts** are declared per route with `layout` and are passed `children`:

- A route's `layout` wraps its content *and* every descendant rendered through its outlet — so layouts stack outermost-first as you go deeper.
- Layouts survive child navigation, including navigations that run child loaders: only the content below swaps; the shared chrome, its state and DOM identity stay alive.
- Pass a stable reference (module-scope component). Layouts are components, not elements: `layout: Shell`, not `layout: <Shell />`.

> **Splitting a parameterized section.** When a dynamic route (`$nestId.tsx`) owns both its own page and child routes, prefer the folder form: `nest/$nestId/route.tsx` (layout + outlet) plus `nest/$nestId/index.tsx` (the page, its loader and its cache entry). The index route only matches when no child does, so its loader doesn't re-run on child URLs and its typed `useParams()` stays exactly `{ nestId }`.

### `Link`

Typed client-side navigation with active/pending state, prefetch support, and custom-element rendering.

The signature rule: **`to` for a known route, `params` for its `$segments`** — route existence and param shape are checked at compile time:

```tsx
<Link to="/products/$productId" params={{ productId: '7' }}>Show product</Link>
<Link to="/about">About</Link>

<Link to="/does-not-exist" />
// ❌ compile error: not a registered route ID

<Link to="/products/$productId" />
// ❌ compile error: params missing

<Link to="/products/$productId" params={{ id: '7' }} />
// ❌ compile error: wrong param name
```

Escape hatch for runtime-computed URLs:

```tsx
<Link toRaw={`/products/${id}/print`}>Print view</Link>
```

Catch-all routes take their special param:

```tsx
<Link to="/$" params={{ _splat: 'docs/getting-started' }}>Docs</Link>
```

| Prop | Type | Default | Description |
|------|------|---------|-------------|
| `to` | route ID (typed) | required (unless `toRaw`) | Target route ID; must exist in the generated registry |
| `toRaw` | `string` | required (unless `to`) | Raw URL escape hatch |
| `params` | `Record<string, string \| number>` | required for `$segments` | Segment values (URL-encoded). Missing params throw at runtime and fail type checking |
| `search` | `string` — or, for a target with `validateSearch`, a `Partial` of its read type **plus any free-form keys**; without a schema, a permissive record | `undefined` | Query string or object appended to the target — see [Typed search](#typed-search-validatesearch) |
| `state` | `unknown` | `undefined` | Arbitrary value attached to the history entry |
| `replace` | `boolean` | `false` | Replace the history entry instead of pushing |
| `exact` | `boolean` | `false` | When `false`, the link is also active on nested URLs (`/settings` active at `/settings/profile`) |
| `prefetch` | `'hover' \| 'render' \| 'viewport' \| 'none'` | `Router` config | Per-link prefetch strategy override. `render`/`viewport` attempts are abortable (teardown/leaving aborts guards and loaders); a fired `hover` prefetch is best-effort by design |
| `hoverPrefetchDelay` | `number` | `Router` config | Per-link hover delay override |
| `beforeNavigate` | `() => Promise<void>` | `undefined` | Awaited before navigation starts |
| `as` | `(props: ElementProps<T>, state: LinkState) => ReactElement` | renders `<a>` | Custom element rendering — see [Custom elements via `as`](#custom-elements-via-as) |
| `children` | `ReactNode` | required | Link content |
| `className` | `string \| ({ isActive, isPending }) => string` | `undefined` | Class name(s), optionally dynamic |
| `style` | `CSSProperties \| ({ isActive, isPending }) => CSSProperties` | `undefined` | Inline styles, optionally dynamic |
| `activeClassName` | `string` | `'active'` | Applied when the link matches the current URL |
| `pendingClassName` | `string` | `'pending'` | Applied while the link's target is loading |

Active matching: `'/'` matches only exactly `'/'`; any other target is active on exact match or — with the default `exact={false}` — on nested URLs too. Pass `exact` on contextual links (e.g. a back-link to `/settings`) when a child URL should not keep the link active.

**Hash fragments are stripped.** The router routes only `pathname` and `search`; `splitLocation` drops `#...` from string targets, so `<Link toRaw="/docs#install">` and `navigate('/docs#install')` both land on `/docs`. There is no hash mode.

**Accessibility:** active links expose `aria-current="page"`, loading targets expose `aria-busy="true"`; both are omitted when inactive. Extra `data-*`/`aria-*` props are forwarded to the rendered element.

**State values:** `isActive` — the link matches the current URL (respecting `exact`); `isPending` — the target route is currently loading.

#### Prefetch strategies

| Strategy | Behavior |
|----------|----------|
| `'hover'` | Prefetches on hover (configurable delay) |
| `'render'` | Prefetches immediately when the link is rendered — use sparingly |
| `'viewport'` | Prefetches when the link enters the viewport (IntersectionObserver, 250ms dwell) |
| `'none'` | No prefetching |

> A prefetched entry stays fresh for 30 seconds: the first navigation within that window reuses it without running the loader. After that, the route's normal `staleTime` applies. Prefetch never shortens a longer route `staleTime`. A navigation to a target with an in-flight prefetch adopts that flight instead of starting a second loader run, and later aborting the prefetch attempt does not cancel the navigation. Prefetches are queued with bounded concurrency (4 parallel, 2 on mobile) and also preload the target route's lazy chunk. Prefetching runs the target's `beforeLoad` guard chain first — if a guard would redirect or fail, nothing is prefetched, so protected data never lands in the cache. The check never touches the global context store: a guard's `setContext` (e.g. preparing a token for the loader) flows into the prefetch loaders through a local context instead.

#### Styling link states with CSS

Active and loading states are already in the DOM — attribute selectors cover most custom designs with zero JS:

```css
.gear-link[aria-current='page'] { color: steelblue; }
.gear-link[aria-busy='true'] { opacity: 0.6; }
```

#### Custom elements via `as`

`as` renders a custom element instead of `<a>`. The function receives the props to spread (`href`, `ref`, handlers, `className`, `style`, `children`) and — separately, so they are never forwarded to the DOM — `{ isActive, isPending }`:

```tsx
import { Link, type ElementProps } from 'clear-safe-router';

const Button = ({ children, ...rest }: ElementProps<HTMLButtonElement>, { isActive }: LinkState) => (
  <button {...rest} style={{ background: isActive ? 'tomato' : 'green' }}>
    {children}
  </button>
);

<Link to="/about" as={Button}>To about page</Link>
```

Every received prop **must** be spread onto the host element — dropping one silently disables the corresponding feature (`ref` → viewport prefetch never triggers, `onClick` → no navigation, `href` → no keyboard/screen-reader access). Because `as` is called as a plain function, avoid hooks inside it.

For UI-kit components, wrap them inline and forward the props:

```tsx
<Link to="/about" as={(props, { isActive }) => <MantineButton {...props} variant={isActive ? 'light' : 'subtle'} />}>
  To about page
</Link>
```

## Loaders & Caching

Loaders run **top-down** — every matched route's loader, parent first, before anything renders. Each route's data is cached under its own key (`route id + URL`), so a child page and its parent cache independently:

```tsx
// src/routes/products/$productId.tsx
export const Route = createFileRoute('/products/$productId')({
  loader: ({ params, signal }) => fetchProduct(params.productId, { signal }),
  staleTime: 60_000,          // fresh for a minute
  gcTime: 10 * 60_000,        // evicted from memory 10 min after you leave
  pendingFallback: <ProductSkeleton />,
});
```

Caching semantics:

- **Route-scoped keys** — each route's data is cached under `routeId|ownPath+search`, where `ownPath` is the part of the URL the route's own pattern consumes. A parent route shares one cache entry across all deeper URLs: navigating between sibling children (`/shop/a/1` → `/shop/a/2`) never refetches the parent's loader, while a different param value (`/shop/b`) is genuinely new data. Trailing slashes collapse into the same entry (`/users/1/` ≡ `/users/1`).

- **`staleTime`** — cached data is reused while fresh. Default `0`: every navigation revalidates. `Infinity` — fresh until explicitly invalidated, evicted or garbage-collected.
- **`gcTime`** — a timer starts when you navigate away or a loader stores data for an inactive route. When it fires, the entry is dropped from memory even if still fresh. Coming back before it fires cancels the timer.
- **`maxCacheSize`** — LRU bound. When the limit is reached, the least recently used entry is evicted (even a fresh one); the active route's entry is never evicted.
- **Abortability** — pass `signal` to `fetch()`; a superseded navigation cancels the in-flight loader.
- **`minLoaderDuration`** — keeps the pending fallback visible for at least N ms to avoid flicker on fast loaders.

**Optimistic navigation** renders the stale cached value immediately while a fresh load runs:

```tsx
{ optimistic: true }
```

### Keep previous data

While a navigation is pending, the pending fallback replaces the screen. On a re-lookup of the same route — most commonly a search-param change (`?page=2` → `?page=3`, a new filter combination) — that makes the table disappear and reappear. `keepPreviousData: true` holds the **previous committed data for this same route** on screen while the new combination loads, like TanStack Query's homonymous option:

```tsx
{ keepPreviousData: true }
```

Semantics worth knowing:

- It applies only when the pending navigation targets the **same route object** (a param or search change on the active route), and the previous navigation already committed data for it — a first visit has nothing to keep. Navigating to a different route always shows its own fallback.
- A loader **failure** still replaces the previous data with the error view — stale rows never mask a real failure.
- Ordering with the other UX options: `optimistic` (render stale data before the pending state at all) → `keepPreviousData` (hold previous data during pending) → `pendingFallback` (nothing to keep).

**Polling** revalidates on an interval while the route is active, ignoring `staleTime`; navigation away stops it. One polling timer runs at a time, and the deepest matched route declaring `pollingInterval` wins: if a layout polls every 30s and its child every 5s, only the child polls while both are active — a layout that must keep polling on its own needs its own polling on the child's data or a different structure:

```tsx
{ pollingInterval: 5000 }
```

### External data cache (TanStack Query)

Loaders don't have to use the router's own cache. Delegate storage and freshness to an external cache — TanStack Query is the common choice — by passing the client through the router context and calling it from the loader:

```tsx
// main.tsx — the router stays data-agnostic. Components that read the external
// cache via useQuery additionally need TanStack's own QueryClientProvider;
// loaders and actions receive the client through the router context alone.
<QueryClientProvider client={queryClient}>
  <Router routes={routeTree} context={{ queryClient }} />
</QueryClientProvider>
```

```tsx
// routes/products/$productId.tsx
export const Route = createFileRoute('/products/$productId')({
  loader: ({ context, params }) =>
    context.queryClient.query({
      queryKey: ['product', params.productId], // fact identity, not route identity
      queryFn: () => fetchProduct(params.productId),
      staleTime: 30_000, // the external cache's freshness window
    }),
  component: lazy(() => import('@/pages/ProductPage')),
});
```

The loader runs on every navigation (that is what loaders are for), but `queryClient.query()` resolves from the cache while the entry is fresh and awaits a refetch once `staleTime` has passed — so the external cache owns storage, eviction and staleness, while the router owns the navigation state machine: guards, pending/optimistic transitions, scroll, abort. Hover-prefetch warms the same external cache (the queryClient flows into prefetch loaders through the context), so a hover fetch and a later navigation share the network request — unless the navigation happens within the router's prefetch window (30s by default), where the loader does not run at all (see the list below).

Rules of the recipe:

- **Flag the section `externalCache: true`.** The router cache then stores values but never claims freshness on those routes: prefetch and navigation entries alike are always stale, so the loader re-runs on every navigation and the external cache stays the single freshness authority — no route `staleTime` (even `Infinity`) or global `defaultStaleTime` can override that, and hover prefetch keeps warming the external cache (hover→click dedup simply moves to the external cache). The flag is declared once on the section route and inherited by children (a child can opt out with `false`). For mixed apps (some routes on the external cache, some on the router's own) flag sections rather than setting `defaultExternalCache` on `<Router>` — a global default would make router-cache routes re-run their loaders on every navigation too.
- **Invalidate facts, not URLs.** From actions: `queryClient.invalidateQueries({ queryKey: ['product', id] })`. That is usually the whole job: active `useQuery` subscriptions refetch immediately, and the route snapshot catches up on the next navigation (the loader sees the stale fact and refetches). Pattern-based router `invalidate()` walks the router's own cache keys and cannot see external entries; it only re-runs loaders, so call it after invalidating the fact solely when you need the loader snapshot refreshed while staying on the page.
- **Mutations** belong to the external cache's primitives (`useMutation`, optimistic updates with rollback); router actions stay for view-level side effects. The glue recipe: the optimistic write goes through the external cache's own primitives, the router action stays the side-effect runner, rollback is yours.

```tsx
// pages/ProductPage.tsx — optimistic rename, the two worlds glued together:
const RenameButton = ({ productId }: { productId: string }) => {
  const rename = getRoute('/products/$productId').useAction('rename'); // bound to that route id
  const queryClient = useQueryClient();
  const onClick = async (nextTitle: string) => {
    const previous = queryClient.getQueryData(['product', productId]); // 1) snapshot for rollback
    queryClient.setQueryData(['product', productId], { ...previous, title: nextTitle }); // 2) optimistic write
    try {
      await rename({ title: nextTitle }); // 3) the router action — automatic route invalidation
      queryClient.invalidateQueries({ queryKey: ['product', productId] }); // 4) re-fetch the fact
    } catch {
      queryClient.setQueryData(['product', productId], previous); // 5) rollback on failure
    }
  };
  return <button onClick={() => onClick('New title')}>Rename</button>;
};
```

The sequence matters: the optimistic write happens in the external cache (steps 1–2), the router action runs the side effect and its automatic route invalidation re-runs the loader — which resolves through `queryClient.query()` and serves the optimistic value instantly (step 3), then the fact invalidation makes the external cache refetch (step 4), and a failure rolls the optimistic write back (step 5). For multi-field mutations TanStack's `useMutation({ mutationFn, onMutate, onError })` is the idiomatic shell for the same steps.
- `LoaderArgs.context` is intentionally loosely typed (`Record<string, unknown>`) — instead of casting in every loader, wrap the lookup in a one-line helper that throws if the client is missing:

```ts
import { QueryClient } from '@tanstack/react-query';

export const getQueryClient = (context: Record<string, unknown>): QueryClient => {
  if (!(context.queryClient instanceof QueryClient)) {
    throw new Error('QueryClient is missing from router context — pass it via <Router context={{ queryClient }}>');
  }
  return context.queryClient;
};
```

What stops working for routes whose data lives in an external cache — these are consequences of the external cache owning the data, not defects:

- `staleTime`, `gcTime`, `optimistic` still operate on the router's own copy of the loader value — they just no longer decide the freshness of external facts. On an `externalCache` route a route `staleTime` cannot make the router serve that copy (the flag wins — even `Infinity` is ignored); `gcTime` still evicts the copy from memory after you leave; `optimistic` still renders the cached copy instantly while the loader revalidates — as fresh as the last loader run, not as the external cache.
- `pollingInterval` still re-runs the loader on schedule, but the refetch decision belongs to the external cache (`query()` answers from cache while the entry is fresh); TanStack's own `refetchInterval` is the idiomatic polling there.
- On unflagged routes the "prefetched = fresh for 30 seconds" window still applies — and it is the one place the router cache can outrank the external cache: within the window the first navigation reuses the router's prefetched snapshot and the loader does not run, so the external cache is not consulted (if the fact was invalidated between hover and click, the prefetched snapshot wins). Flagging the route `externalCache: true` removes the window there, while hover prefetch keeps warming the external cache.
- `useCacheSnapshot()` doesn't see external entries; data observability moves to TanStack Devtools.
- `resetRouterState()` doesn't clear the external cache — its lifecycle belongs to the app.

A live demo of this recipe lives in the playground: `/playground/cache/external/CLR` (see `playground/routes/playground/cache/external/$extId.tsx` and `playground/pages/ExternalCachePage.tsx`).

## Typed search (`validateSearch`)

Search state deserves types too. Declare a schema on a route and the URL query becomes a typed object — read, written and linked with full checking:

```tsx
// routes/playground/search.tsx
export type TableFilters = {
  q: string;
  brand: ('nike' | 'reebok' | 'adidas')[];  // multi-value: repeated keys in the URL
  sort: 'id' | 'product' | 'brand' | 'price' | 'status';
  dir: 'asc' | 'desc';
  page: number;
};

export const tableFiltersSchema = {
  // parse applies defaults — its return type is the guaranteed shape the
  // components read. Repeated keys arrive as arrays. Throw on garbage: a
  // parse failure is a route error.
  parse: (raw: Record<string, string | string[]>): TableFilters => ({
    q: typeof raw.q === 'string' ? raw.q : '',
    brand: raw.brand === undefined ? [] : Array.isArray(raw.brand) ? raw.brand : [raw.brand],
    sort: (SORT_KEYS as string[]).includes(String(raw.sort)) ? raw.sort as TableFilters['sort'] : 'id',
    dir: raw.dir === 'desc' ? 'desc' : 'asc',
    page: Math.max(1, Number(raw.page) || 1),
  }),
  // serialize writes back — omit defaults so a default state is a clean URL.
  // Array values become repeated keys: { brand: ['nike', 'reebok'] } → ?brand=nike&brand=reebok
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
  // ...
});
```

**Read — typed with defaults:**

```tsx
const search = Route.useSearch(); // TableFilters — defaults applied, brand is a real array
search.page;                      // number, never undefined
```

**Write — typed partials, merged over the current parsed value:**

```tsx
Route.setSearch({ page: 2 });                   // q and brand survive, URL keeps them
Route.setSearch(prev => ({ page: prev.page + 1 })); // functional form: prev is the current parsed value
Route.setSearch({ brand: ['nike', 'reebok'] }); // ?brand=nike&brand=reebok
Route.setSearch({ page: 1 });                   // back to the default — omitted from the URL
// @ts-expect-error: unknown search members are compile errors
Route.setSearch({ bogus: 1 });
// Clearing a key: the merge keeps null/undefined and the canonical
// serialization omits them, so the key disappears from the URL (no special
// schema support needed — the parsed field just has to admit null):
Route.setSearch({ q: null });                   // ?q=… is gone; ?q=… comes back on the next non-null write
```

`setSearch` performs a full navigation (a history entry, the loader re-runs with the updated query, the result is cached per `pathname + search`) — the same semantics as [`setSearchParams`](#usesearchparams), but the values are typed and the schema serializes them.

**Link and `navigate` — checked against the target route's schema:**

```tsx
<Link to="/playground/search" search={{ q: 'row', brand: ['nike'] }} />
<Link to="/playground/search" search={{ page: 'two' }} />
// ❌ compile error: page is a number
```

Because the write path is canonicalized by the schema, a default value never lands in the URL — `<Link to="/playground/search" search={{ page: 1 }} />` renders `/playground/search`, not `/playground/search?page=1`, exactly like `Route.setSearch({ page: 1 })` would. Keep `serialize` able to consume whatever `parse` produces: the same schema owns both directions.

The schema lives on the route definition, so every API that targets the route — `Link`, `useNavigate`, `getRoute(...)` — derives the same `search` type from the generated registry. No codegen changes, no extra configuration.

**The contract:**

- `parse` runs on the commit path for every navigation to the route — even on a fresh cache hit — so a throwing schema is a route error (`errorFallback`), not a silent stale render.
- The **loader keeps receiving the raw string record** (`search: Record<string, string>`, repeated keys collapsed): parse your own object there when the loader needs it — the same shape TanStack Router hands its loaders.
- `Route.setSearch` merges the partial over the **current parsed value**. `Link`'s and `navigate`'s `search` merge over the target schema's **defaults** and go through the same `serialize` — so `Link`, `navigate` and `setSearch` produce the **same canonical URL** for the same typed value, even when `serialize` is not the identity (renamed keys, compact encodings). Without a schema, `search` keeps the raw `formatSearch` semantics (replace).
- **Keys the schema doesn't read ride along untouched.** `setSearch` preserves the rest of the current URL (a `utm_source` you didn't touch, params owned by sibling routes); `Link` and `navigate` preserve the free-form keys you pass alongside the typed ones (`search={{ page: 2, utm: 'mail' }}`). The schema owns the keys it parses — nothing else.
- **Clearing a key is a `null`/`undefined` value.** `Route.setSearch({ q: null })` removes `?q=…` from the URL: the merge keeps the `null`, and the canonical serialization omits `null`/`undefined` values — no schema support required. The parsed field has to admit `null` for the call to type-check (`q: string | null` in the schema's parse output); for a non-nullable field, pass its default instead.
- On routes **without** a schema, `useSearch()` and `read().search` return a string record. Repeated keys resolve to their last value. The `search` input still accepts values supported by `formatSearch`, including numbers.

**`validateSearch` vs `useSearchParams()`.** On a route with a schema, prefer `Route.useSearch()` / `Route.setSearch()` — the typed object with defaults is easier to read and write correctly, and multi-value params are expressible as arrays. The global `useSearchParams()` remains the raw escape hatch: it works without knowing the route (any component, the current location), accepts functional updates over `URLSearchParams`, and is still documented for open-ended query state. Params differ from search here: `useParams` is always typed by the registry, so the global raw hook was removed entirely — search is typed only when a schema is declared.

## Retry

Transient failures can be retried automatically:

```tsx
retry: 3                       // up to 3 additional attempts
retry: { count: 3, delay: 500 } // with 500ms between attempts
```

Route-level `retry` overrides `defaultRetry` on the `<Router>`. Retry is applied to the router's cache revalidation pipeline, so it works uniformly for initial loads, revalidations, `invalidate()` and `prefetch()` — the loader is the single source of truth for route data. Revalidation also re-runs the matched chain's `beforeLoad` guards and `validateSearch` schemas before loaders (see [`useInvalidate()`](#useinvalidate)), so retrying never bypasses authorization or query validation.

## Redirects (`beforeLoad`)

`beforeLoad` runs for every matched route on the chain, parent first — so a guard declared on a section route covers all URLs under it. `redirect` aborts the rest of the hook body and the rest of the chain (including all loaders) and loads the target location instead (replacing the history entry). Redirect chains are capped at 10 hops; a guard that keeps redirecting (a loop) fails the navigation with an error on that route instead of hanging:

There is **no standalone `redirect` export** from the package root (unlike TanStack Router's throwable helper) — `redirect` is passed to `beforeLoad` in its args, and calling it is what throws. `import { redirect } from 'clear-safe-router'` fails with TS2305; destructure it from the hook arguments instead.

```tsx
// src/routes/admin/route.tsx — protects every URL under /admin
export const Route = createFileRoute('/admin')({
  beforeLoad: ({ context, redirect }) => {
    if (!context.isAuthorized) return redirect('/login');
  },
});
```

```tsx
export const Route = createFileRoute('/dashboard')({
  beforeLoad: ({ context, redirect }) => {
    if (!context.isAuthorized) return redirect('/login');
    // with state for the return trip:
    // return redirect({ pathname: '/login', state: { from: '/dashboard' } });
  },
});
```

A redirect aborts the current navigation chain and loads the target location instead (replacing the history entry).

## Route Actions

Route-scoped mutations. After a successful action, the current location's matched route chain is automatically invalidated (its loaders re-run in the background; every cached search variant of the current pathname is refreshed). Handlers may type their payload narrowly — the declared option type admits any narrower payload:

```tsx
export const Route = createFileRoute('/notes')({
  loader: fetchNotes,
  actions: ({ context }) => ({
    add: async (data: { text: string }) => api.addNote(data.text, context),
  }),
  component: NotesPage,
});
```

### `useSubmitAction()`

Wraps a route action with submission state and gives you a native-form handler plus a raw `submit` for any form library:

```tsx
const { onSubmit, submit, isSubmitting, data, error } = useSubmitAction('add', {
  onSuccess: () => {},
  onError: (e) => {},
  autoReset: true, // reset the native form after success
});

<form onSubmit={onSubmit}>...</form>      // native form
await submit({ text: 'Buy milk' });       // any data source (react-hook-form, etc.)
```

### `useAction()`

Direct access for programmatic mutations (dialogs, context menus, shortcuts) — same automatic invalidation:

```tsx
const add = useAction('add');
await add({ text: 'Hello' });
```

The global hook (`useAction`, `useRouteActionState`, `useSubmitAction`) is
name-agnostic and resolves actions against the **leaf** route (the one that
matched the URL). **On the route object the same methods are fully typed** —
the action name, its payload and the result type all come from the route's own
`actions` declaration, no annotations needed:

```tsx
// inside the route's component:
const add = Route.useAction('add'); // bound to this route id
await add({ text: 'Hello' }); // payload typed: { text: string }

// by route id — resolves that route's match in the active chain:
const { run, isPending, data, error } = getRoute('/notes').useActionState('add');
await run({ text: 'Hello' }); // data: { id: string } — the action's return type
// @ts-expect-error unknown names and wrong payloads are compile errors
Route.useAction('deleto');
```

Route-object and `getRoute(id)` action hooks are bound to that route id: they
resolve its match in the active chain, so a parent layout's action stays
callable while a child route is active. A route outside the active chain has no
match and throws. Prefer them inside that route's subtree; use the global hooks
when you need the current leaf explicitly.

### `useRouteActionState()`

The stateful `useAction`: same lookup and automatic invalidation, but the
outcome lands in state instead of throwing — the same contract as
clear-react-router's `useActionState`. The name deliberately avoids the
hook collision with React 19's own `useActionState`: with both exported in
the same files, importing the wrong one is an easy mistake (React's version
has an entirely different signature). Call sites that prefer the shorter
name use the route object's `useActionState` method instead:

```tsx
const { run, isPending, data, error } = useRouteActionState('add');
await run({ text: 'Hello' }); // resolves to { data, error }, never throws
// isPending while the action is in flight; data/error mirror the last attempt
```

The global hook is name-agnostic (no route identity; resolves the current leaf)
and takes no generics — the typed variant lives on the route object and
`getRoute(id)`, where the name, payload and result type come from the route's
own `actions` declaration and the call is bound to that route id in the active
chain:

```tsx
const { run, isPending, data, error } = getRoute('/notes').useActionState('add');
await run({ text: 'Hello' }); // payload and data typed from the actions declaration
```

While an action call is in flight (including its automatic invalidation), a
second call for the same route id, starting location, action name and
structurally equal input shares that call instead of running twice. A
different input, a later call after settlement, or an input that cannot be
canonicalized safely (functions, symbols, cycles, non-plain objects) runs
independently.

## Error Handling

- **Loader / `beforeLoad` errors** → the route's `errorFallback` (or the router's `errorFallback`). With neither configured, the router renders a minimal built-in fallback — `<p role="alert">{error.message}</p>` — so a failed loader is always visible, never a silent empty page. The built-in fallback is deliberately text-only: it carries no retry button (and no translatable copy), so apps that want a retry affordance set an `errorFallback` of their own. The error object is also available via typed status APIs.
- **Render errors** → the router-level `errorBoundary` prop.
- **Retry affordance** — a failed loader is retried by re-invalidating the current location: `invalidate()` re-checks the matched chain's `beforeLoad` guards and `validateSearch` schemas, re-runs the route loaders, clears the route's error maps and flips the route back to content once data commits. A guard/schema failure stays an error (or redirects), so retrying cannot bypass authorization or validation. A router-level default with a retry button is a few lines:

```tsx
import { Router, useInvalidate } from 'clear-safe-router';

const RetryErrorView = ({ error }: { error: Error }) => {
  const invalidate = useInvalidate();
  return (
    <div role="alert">
      <p>{error.message}</p>
      <button onClick={() => invalidate()}>Retry</button>
    </div>
  );
};

<Router routes={routeTree} errorFallback={RetryErrorView} />
```

```tsx
<Router routes={routeTree} errorBoundary={AppErrorBoundary} />
```

## Lazy Routes

```tsx
import { createFileRoute, lazy } from 'clear-safe-router';

export const Route = createFileRoute('/heavy')({
  component: lazy(() => import('./pages/HeavyPage')),
  pendingFallback: <PageSkeleton />,
});
```

The lazy chunk is preloaded by prefetching links, and `pendingFallback` covers both the chunk load and the loader.

## Deferred Data (React 19 `use()`)

A loader may return unresolved promises — the router awaits only what the loader itself awaits:

```tsx
loader: async () => {
  const summary = await fetchSummary();
  const traffic = fetchTraffic(); // not awaited
  return { summary, traffic };
},
```

```tsx
const Chart = () => {
  const { traffic } = Route.useLoaderData();
  return use(traffic); // suspends only the chart
};
```

> Wrap deferred parts in their own error boundary — a rejected promise passed to `use()` is not caught by the route's `errorFallback`. Set `staleTime` generously enough to outlast the slowest deferred request.

## Animations

```tsx
<div style={{ viewTransitionName: 'page' }}>
  <Router routes={routeTree} isAnimated />
</div>
```

```css
::view-transition-group(page) {
  animation-duration: 220ms;
}
```

For dynamic timing, set the CSS variable on `:root` so the browser's transition pseudo-elements inherit it.

Uses the native View Transitions API; all loaders complete before the transition starts. Older browsers gracefully fall back to regular navigation (Chrome/Edge 111+, Safari 18+, Firefox 144+). If `startViewTransition`'s update callback never fires, navigation commits after a 1-second fallback timeout; a late callback is ignored.

## Scroll Restoration

```tsx
export const Route = createFileRoute('/feed')({
  scrollRestoration: true,               // window scroll
  scrollRestoration: ['feed-panel'],     // named scrollable containers by id
  scrollRestorationBehavior: 'instant',
});
```

Positions are captured on navigation away and restored when you come back. The option is read from the deepest matched route that declares it (an explicit `false` on a child mutes a parent's option), so setting `scrollRestoration` on a layout or parent covers all of its children — including navigations between sibling children. Restoration also re-fires when the same route renders with different params (`/item/1` → `/item/2`), not just on route mount. For content that arrives *after* the automatic restore (deferred data, late chunks, `useEffect` fetches), restore manually:

```tsx
const restoreScroll = useRestoreScroll();

<Suspense fallback={<Skeleton />}>
  <Table rows={data.rows} onReady={restoreScroll} />
</Suspense>
```

Calling it is always safe — it does nothing when nothing is saved for the current route.

## Hooks

All hooks work outside `<Router>` — state lives in a global store. Only back/forward handling needs a mounted `<Router>`.

### `useNavigate()`

```tsx
const navigate = useNavigate();

navigate({ to: '/products/$productId', params: { productId: '7' } }); // typed
navigate('/about?tab=info');                                          // raw string
navigate({ toRaw: '/runtime/path', search: '?x=1', state: { from: 'home' }, replace: true });
navigate(-1);                                                         // back
```

The typed form checks route existence and params exactly like `<Link to>`. String targets strip hash fragments just like `Link` (`navigate('/about#team')` lands on `/about`). Navigation state is read via `useLocation()`.

### `Route.useErrors()`

Every route's API exposes its own loader failures — typed per route, no depth guessing:

```tsx
const { loaderError, beforeLoadError } = Route.useErrors();
```

**Where this can actually be read:** when a route's own loader or `beforeLoad` fails, the route component is not rendered at all — its `errorFallback` (or the router-level / built-in fallback) replaces it. Reading `loaderError` inside that component is therefore dead code. Read failures where something still mounts: in the route's `errorFallback` (which also receives `error` and a ready-made `invalidate` retry as props), in a parent layout (parent layouts still render around the error view; the failing route's own layout is skipped, like while pending), or imperatively via `getRoute(id).read()`.

The same is available imperatively via `getRoute(id).useErrors()`. There is deliberately no global `useParams()`/`useLoaderState()`: inside the route tree every component reads its own level through `Route.*`, which is always typed and always the route you meant.

### `useLocation()`

```tsx
const { pathname, search, state } = useLocation();
```

#### Where you came from

Every location carries `prevLocation` — the pathname and search of the location you navigated away from. It is a flat pointer (`{ pathname, search }`), not a history chain, and is `undefined` until the first navigation completes. A committed-location shape is a first-class `navigate` target (`{ pathname, search }`, `search` normalizes with or without the leading `?`) — a back link is one call, no string glue.

```tsx
const location = useLocation();
// After visiting /shop, then /shop/cats:
//   location.prevLocation === { pathname: '/shop', search: '' }

// A contextual back link
<button onClick={() => routerRuntime.navigate(location.prevLocation ?? { pathname: '/' })}>
  Back
</button>
```

After a guard redirect, `prevLocation` stays the URL the user **tried** to reach — the `/protected` page they asked for, not the `/login` they landed on — so a "back to the page you wanted" link points at the right thing. Back/forward navigation (popstate) updates it too: the page you pop away from becomes the new `prevLocation`.

### `useRouteStatus()`

```tsx
const status = useRouteStatus();                                          // 'idle' | 'pending' | 'active' | 'optimistic' | 'error'
const isLoading = useRouteStatus(s => s === 'pending' || s === 'optimistic');
```

The **global** navigation status — independent of any route, usable outside the tree (global loading indicators in a shell/navbar). Inside a route component prefer `Route.useRouteStatus()` for that route's id-bound status. Untyped by design: status values are a fixed enum, not route-dependent data.

### `useRouterContext()`

```tsx
const { context, setContext } = useRouterContext();
setContext({ ...context, user: { name: 'John' } });
```

### `useSearchParams()`

```tsx
const { searchParams, getSearchParams, setSearchParams } = useSearchParams();

getSearchParams('brand');              // 'nike' | ['nike', 'reebok'] | null
setSearchParams('brand', 'nike');      // ?brand=nike
setSearchParams('brand', ['a', 'b']);  // ?brand=a&brand=b
setSearchParams(prev => { prev.set('page', '2'); return prev; }); // functional
setSearchParams('page', '2', { replace: true }); // rewrites the current entry instead of pushing a new one
```

`setSearchParams` performs a full navigation to the same pathname with the new query: it pushes a history entry (or rewrites it with `{ replace: true }` — in both the absolute and the functional form) and runs the route `loader` again with the updated search params. Exact duplicates, equivalent encodings such as `a%20b` and `a+b`, and rearrangements of distinct keys are a no-op. Swapping the values of a repeated key changes the location and its cache key. Loader data is cached per `pathname + search`, so returning to a previously visited combination of parameters can reuse fresh data. To revalidate the current parameters without adding a history entry, use `useInvalidate()`:

```tsx
const invalidate = useInvalidate();
await invalidate(); // reruns the loader, keeps the history entry
```

### `useInvalidate()`

Revalidates cached route data:

```tsx
const invalidate = useInvalidate();

await invalidate();                    // current route
await invalidate('/posts');            // concrete path
await invalidate(['/posts', '/profile']); // several
await invalidate(['/posts', { to: '/post/$id', params: { id: '17' } }]); // paths + typed targets in one array
await invalidate('/post/$id');         // pattern — every cached match: /post/1, /post/17, ...
await invalidate('/posts', { withChildren: true }); // + cached child URLs
await invalidate({ all: true });       // revalidate EVERY cache entry (cache-only: uncached paths are never fetched)
// a target object must carry `to`/`toRaw` or exactly `{ all: true }` — anything else throws
await invalidate('/notes', { staleOnly: true });    // only already-stale entries
await invalidate('/about', { force: false });       // cache-only (never fetch uncached paths)
```

Returns `{ path, data, error }[]` — one entry per revalidated route. A successful revalidation of the active route also resets its status to `active`, so recovering from an error page is just `await invalidate()`. Pattern targets are always cache-only — they never fetch the pattern itself. Pattern segments accept both spellings: `/post/$id` and `/post/:id` match the same cached entries.

**Guards and search schemas run again.** Before any loader starts, revalidation re-runs the matched chain's `beforeLoad` hooks parent-to-leaf and parses `validateSearch` for every matched route. A guard error or schema failure is returned as an error (and rendered by `errorFallback`); a redirect replaces the location. `invalidate()` therefore cannot bypass an authorization check or accept an invalid query string.

**Targets select cached entries by pathname.** Concrete path targets — with or without a query string — match every cached `pathname + search` variant of that path, rather than filtering to the query in the target. `invalidate('/posts?tab=2')` refreshes all cached `/posts` search variants (and adds the exact `/posts?tab=2` target when forcing). The query in the target is not a filter.

Each target revalidates the **whole matched chain** at its location — parent layout loaders first, then the leaf — since a layout loader has its own cache key and its data is part of the page. The chain is matched at the target's own URL: descendants of the target (the detail routes below an invalidated section) are separate cache locations and are not included unless `{ withChildren: true }` widens the target to every cached descendant URL. A route action revalidates the same way: `submitRouteAction` invalidates the current location with `force: true`, which refreshes every cached search variant of the current pathname as well.

Invalidations issued in the same turn share one loader run per cache key. Chained `await invalidate()` calls, several `invalidate()` calls in one handler, or listing a parent and its child together each produce a single refetch: later calls ride the first run's fresh result instead of deleting it and fetching again. An invalidation that targets a location with a pending navigation flight joins that flight instead of starting a competing fetch; in-flight prefetch and background flights are still awaited before the forced refetch. (Request counters that also count the route's own navigation loads will show one run per navigation plus one per invalidated key.) A call in a later turn (a new user action, focus/online revalidation) refetches normally.

### `usePrefetch()`

Programmatic prefetch — the same machinery `<Link prefetch>` uses (loader data **and** the lazy chunk, concurrency 4/2, guards run first, a prefetch never supersedes a running flight), for triggers a link cannot express:

```tsx
const prefetch = usePrefetch();

// a table row / card / dropdown item that navigates with onClick, not a <Link>
<div onMouseEnter={() => prefetch({ to: '/post/$id', params: { id: post.id } })} onClick={...} />

// warm the screen the user will most likely open next (idle callback)
useEffect(() => {
  const idle = requestIdleCallback(() => prefetch('/reports/q4'));
  return () => cancelIdleCallback(idle);
}, []);
```

The target is a raw path string or a typed `{ to, params }`; pass an `AbortSignal` to cancel (`prefetch('/reports/q4', signal)`). Invalid targets resolve quietly — a prefetch is a best-effort optimization, not a navigation. The hook is a thin stable delegate to `routerRuntime.prefetch`, so the returned function never changes identity between renders. A navigation to the same target adopts an in-flight prefetch, so hover-then-click performs one loader run.

### Dev warnings

In non-production builds (the adapter reads `process.env.NODE_ENV`, so the consumer's own bundler decides the mode) two console warnings turn on: unmatched routes, and a matched parent route whose component never renders `<Outlet />` — everything below it silently disappears, so the router points at the offending route id and URL. Both can be toggled off with `configureRouter({ warnOnUnmatchedRoutes: false })` / `configureRouter({ warnOnHiddenChildren: false })`.

### `useCacheSnapshot()`

Read-only live snapshot of the loader cache, for devtools panels. Requires `<Router enableCacheSnapshot>`:

```tsx
const entries = useCacheSnapshot();
// { path, data, timestamp, staleTime, reason, gcExpiresAt, gcDuration, isCached, isLoading }[]
```

Entries appear for in-flight first loads too (`isCached: false, isLoading: true`), and revalidating entries keep `data` so a panel can show the previous value while refreshing.

## Testing

The router is a process-global singleton, so unit tests isolate themselves by
resetting its state between tests:

```ts
import { resetRouterState, setRouterConfig } from 'clear-safe-router/core';
// resetRouterState is also exported from the package root;
// setRouterConfig (registration without rendering) stays core-only.

afterEach(() => resetRouterState());

beforeEach(() => {
  resetRouterState();
  window.history.replaceState({}, '', '/'); // the URL is untouched by the reset — set it up yourself
});
```

The reset clears the loader cache, in-flight loads, errors, the scroll map,
context and blocker state — the URL is untouched (set up `window.history`
yourself after the call) and the router renders nothing until the next
navigation selects a route, which makes it handy in Storybook to re-run a
story from a clean router. It does **not** reset `RouterEnv` or
`routerConfig`; restore those explicitly if a test changed them.
`setRouterConfig(tree)` registers a route tree without rendering.

For headless (non-rendered) router tests, the `clear-safe-router/testing`
subpath ships that boilerplate assembled — a memory `RouterEnv` with a real
history stack, the install/reset/register order, env+config restoration, and
subscribe-based waits instead of polling the snapshot:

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
  await testRouter.waitForStatus('active'); // or waitForLocation('/invoices/inv-1')
  await navigation;
  expect(testRouter.getSnapshot().location.pathname).toBe('/invoices/inv-1');
});
```

`createMemoryEnv(initialUrl)` on its own gives the same in-memory env
(history stack with popstate, scroll position store, element stubs, and
visibility/online controls) when you only need the platform seam.
`setupTestRouter` saves the previous env and `routerConfig`, installs the
memory env (or your own), resets state, applies `context`, registers the
routes, and `dispose()` resets and restores both. Rendering a React tree on
top remains your setup step after calling it; the testing entry itself never
imports React or touches the DOM, and it adds nothing to the main bundle.
The rendered variant is a ~15-line project-local helper — build it on
`setupTestRouter` rather than shipping it in the testing entry, so it stays
independent of your render stack (Testing Library, `createRoot`, browser
mode) and React version:

```tsx
import { render, screen } from '@testing-library/react';
import { Router } from 'clear-safe-router';
import { setupTestRouter } from 'clear-safe-router/testing';

let testRouter: ReturnType<typeof setupTestRouter>;
let utils: ReturnType<typeof render>;
beforeEach(() => {
  // Install the memory env and reset BEFORE mounting: the router bootstrap
  // navigates to the env's current location on mount.
  testRouter = setupTestRouter({ routes: routeTree, initialUrl: '/' });
  utils = render(<Router routes={routeTree} />);
});
afterEach(() => {
  utils.unmount();      // first: unmount cancels in-flight work while the env is still installed
  testRouter.dispose(); // then: reset + restore previous env/config
});

it('renders the invoice list', async () => {
  expect(await screen.findByText(/inv-1/)).toBeTruthy();
});
```

Async navigation inside React tests (`navigate`, `invalidate`) triggers
React's `act(...)` advisory — wrap the call in `await act(async () => { ... })`
the same way you would any async state update; the router cannot do this for
you from library code.

**A fresh mount with the cache kept alive** (e.g. testing remount behavior, a
portal, or a Suspense re-suspension) is the default: `cleanup()` + a new
`render(<Router ... />)` without calling `resetRouterState()` — the process
global cache, context and blocker state survive across mounts by design, which
is exactly what a remount sees in a real app. Call `resetRouterState()` only
when a test needs a genuinely cold router.

For tests that install a memory environment instead of a DOM, see the
`RouterEnv` section above — the core compiles and runs without a browser.

### `useBlocker(callback)`

Blocks navigation — including browser Back/Forward — while the callback returns `true`:

```tsx
const { state, process, reset } = useBlocker(({ nextLocation }) => hasUnsavedChanges);

useEffect(() => {
  if (state === 'blocked') {
    if (confirm('Leave without saving?')) process();
    else reset();
  }
}, [state, process, reset]);
```

| Return | Description |
|--------|-------------|
| `state` | `'unblocked'` — not armed; `'charged'` — armed, nothing attempted; `'blocked'` — an attempt was just intercepted |
| `blocked` | `state === 'blocked'` |
| `process()` | Confirm and complete the blocked navigation |
| `reset()` | Cancel and stay |

The callback receives `{ location, nextLocation, context }`. It is evaluated after every commit (never during render), so closure state like form dirtiness stays reactive. When a Back/Forward press is blocked, the URL change is reverted until `process()`/`reset()` is called. If the component using `useBlocker` unmounts — while charged or mid-block — the blocker releases automatically and any pending target is dropped: navigation is never stuck.

### `useRestoreScroll()`

Manual scroll restoration callback — see [Scroll Restoration](#scroll-restoration).

## Requirements

- React 18+ (React 19 for deferred `use()` data)
- Vite 5+
- Default exports for lazily loaded route components

## Repository Structure

```
src/            # the library (runtime, typed API, Vite plugin, tests)
playground/     # the demo app: pages/, routes/, its generated route tree
scripts/        # the route generator (also available as a library script)
```

## License

MIT
