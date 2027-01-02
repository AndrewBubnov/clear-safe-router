# Changelog

All notable changes to `clear-safe-router` are documented here.

## 4.0.0

### Added

- **Injectable `env` prop for `<Router>`.** `<Router>` now accepts an optional
  `env?: RouterEnv` prop (re-exported from the root entry alongside
  `createMemoryEnv` in `clear-safe-router/testing`). The injected environment
  is installed in a layout effect before popstate subscription and initial
  navigation, restored to the previous env on unmount if still active, and
  re-subscribed when the prop changes — so tests and embedded hosts can run a
  mounted `<Router>` without touching `window.location`.
- **Per-failure retry predicate (`shouldRetry`).** The object form of `Retry`
  now accepts `shouldRetry?: (error: Error, attempt: number) => boolean`
  (and `delay` is optional). Returning `false` — or throwing from the
  predicate — stops retrying that failure immediately (for example, skipping
  retries on 401/403/404). A route-level retry replaces `count`/`delay`,
  while an omitted `shouldRetry` inherits the predicate from `defaultRetry`.

### Breaking changes

- **View-transition timing moved to application CSS.** In 4.0.0, remove
  `animationDuration` from `<Router>` and `configureRouter()` calls. Custom
  environments receive only the update callback in
  `RouterEnv.startViewTransition(write)`. The browser environment no longer
  sets `--pg-transition-duration`. Keep `isAnimated` to enable native
  transitions, assign a name such as `page` to the content wrapper, and set
  the duration in `::view-transition-group(page)`. Set any dynamic duration
  variable on `:root`, where the transition pseudo-elements inherit it.

### Fixed

- **A blocked redirect restores the committed page over a pending load.**
  When a guard redirects to a blocked target while another navigation is
  pending, the pending screen rolls back to the last committed snapshot
  instead of stranding on `pending`; the guarded loader never runs. Commits
  now record the last committed snapshot explicitly for this rollback.
- **Interrupted refreshes re-arm GC.** An `invalidate()` whose refresh is
  aborted before rewriting its entry re-arms the parked GC timer, so the
  surviving entry still expires on schedule instead of leaking until LRU
  eviction.
- **A failed background refresh keeps the displayed page.** Displayed-ness
  is judged by screen status, not the data value: a loader that resolved
  `null` is a successful display, so `invalidate()` keeps the page
  `active` (error recorded) instead of swapping it to the error view.
  `invalidate()` results now always carry `data`/`error` (`null` when
  nothing ran, e.g. a loaderless route).
- **Queued search updates survive same-path redirects and die on
  supersede.** `setSearchParams` calls chain through the committed search
  so same-tick bursts compose; a separate navigation or reset releases the
  queue even if its loader ignores abort, while a guard redirect to the
  same pathname keeps the queue (filters are never carried to another page).
- **Non-ASCII search shares the browser spelling.** `search` is percent-
  encoded like `pathname` at every entry point, and memory-env seeding /
  `waitForLocation` normalize the same way — repeated navigations no
  longer push duplicate history entries or re-run loaders.
- **A throwing `useSubmitAction` `onSuccess` rejects the call.** The
  mutation already succeeded and invalidated, so the callback error now
  propagates to the caller instead of being logged and swallowed — without
  being misreported as a failed action.
- **Polling resumes when a navigation restores the previous screen.** A failed
  history write or a blocked guard redirect keeps the previous screen and
  re-arms its poll timer.
- **Optimistic navigation preserves live scroll.** Scroll restores once when
  cached data appears, and a successful refresh keeps scrolling done during
  the request. `keepPreviousData` query changes also keep live scroll.
- **Invalidated entries stay stale when a navigation takes over.** When
  `invalidate()` joins a pending navigation flight, the entry it leaves behind
  is demoted to stale so a cancelled navigation cannot serve it as fresh.
- **History write failures keep the committed screen.** A rejected
  `push`/`replace` restores the previous snapshot and rejects the navigation
  instead of committing an error screen. `Link` no longer intercepts or
  prefetches external `http(s)://` and `//` URLs.
- **Scroll position survives a `keepPreviousData` query change.**
  `ScrollRestore` leaves the scroll position alone while the kept page stays
  interactive through a pending query refresh.
- **Unicode routes and browser-encoded paths share one identity.** Path
  segments, location comparison, history and `Link` targets use the
  browser-encoded spelling, so Unicode static routes match and raw and
  escaped parameter values share loader data and history entries.
- **Native fragments are preserved and anchor-only moves skip routing.**
  `browserEnv.replace` keeps a native `#hash` on a same-URL commit, and a
  fragment-only `popstate` between state-less entries updates the history
  index without running guards or loaders. `RouterEnv` exposes an optional
  `hash()` for this.
- **Non-`Error` throws are hardened at user-code boundaries.** `toError`
  passes `Error` instances through by identity, wraps strings directly, and
  falls back to `Unknown error` when `String(value)` itself throws — so guard,
  loader, and action failures always reach truthiness checks as real `Error`
  objects.
- **Blockers decide once per history traversal with the fully-shaped target.**
  `loadLocation` is the single decision point: the predicate receives
  `nextLocation` with `prevLocation` attached, and `handlePopState` only
  compensates a refused traversal instead of evaluating a second, differently
  shaped location (which could desync history from the screen). Confirmed
  Back/Forward replay bypasses are scoped to the expected URL and entry index,
  so an unrelated traversal during the confirmation window still gets its own
  verdict.
- **Function return values from actions reach state untouched.**
  `useRouteActionState` and `useSubmitAction` wrap results in `() => result`
  before `setData`, so React does not invoke a returned function as a state
  updater.
- **Dev warnings fold away in production builds.** The React adapter reads
  bare `process.env.NODE_ENV` once at load, so consumer bundlers can fold the
  dev-warning sites out of production bundles. Unbundled native-ESM loads in
  a browser without a `process` global now throw at import time instead of
  running with warnings off.
- **The published bundle is minified with oxc.** The library build now
  minifies with oxc (`oxc-minify`, wired as a Rollup `generateBundle` hook
  because this repo still builds on Vite 5, which has no built-in oxc
  minifier). This shrinks the npm tarball with no effect on consumer
  bundles — consumers minify the library themselves either way. Measured
  on this build: the JS entries drop ~35% raw (85.9 → 55.9 KB) and ~25%
  gzip (26.9 → 20.2 KB); the packed tarball's unpacked size drops from
  ~416 KB to ~386 KB.
- **Bounded scroll storage and allocation-free LRU eviction.** `scrollMap` now
  refreshes recency on update and evicts oldest entries past
  `routerConfig.maxCacheSize`. Cache eviction computes `activeKeys` once and
  iterates `cache.keys()` directly instead of materializing `[...cache.keys()]`.
- **Wildcard catch-all invalidation.** `matchesPathSegments` and `invalidate()`
  now treat a trailing `*` segment as a subtree wildcard pattern, so
  `invalidate('/files/*')` revalidates matching cached catch-all entries
  without force-fetching the literal wildcard path.
- **`invalidate()` preserves active `location.state`.** Revalidating the
  active URL reuses the saved `snapshot().location` instead of rebuilding a
  stateless `{ pathname, search }`, so refresh guards and loaders keep
  `location.state` and `prevLocation`.
- **`invalidate()` keeps cache entries and pauses GC instead of deleting
  them.** Starting a refresh pauses the GC timer and demotes freshness
  immediately (`staleTime = 0`, `prefetchedUntil = undefined`), so concurrent
  navigations cannot serve invalidated data as fresh, GC ownership stays
  intact, failed active refreshes remain in place for `staleOnly`
  focus/reconnect retries, and inactive entries re-arm GC on error, abort, or
  supersede.
- **Late invalidations cannot undo a newer guard denial.** Background
  snapshot, error, and redirect publishes from `revalidateLocations` are bound
  to the `navigationSeqRef` captured at start. When `beforeLoad` or schema
  validation denies during invalidation, cached entries from the denied match
  downward are deleted while parent layout caches stay intact.
- **Blockers evaluate against the candidate destination.** The topmost
  mounted `useBlocker` registers its predicate in core (transferring ownership
  on unmount) and runs on every navigation attempt and `popstate` with the
  candidate `nextLocation`, so destination-based allow/block rules work.
- **Confirmed blocked navigations preserve `replace` and replay Back/Forward.**
  `processBlockedTarget()` keeps the `replace` mode and threads `bypassBlocker`
  through guard redirects so confirmed navigations never turn into pushes or
  re-block on redirect. Blocked Back/Forward traversals store their original
  `delta` and replay `env.go(delta)` (falling back to `back()`/`forward()`),
  awaiting the resulting `popstate` without pushing a duplicate history entry.
- **`createMemoryEnv.go(delta)` clamps to stack bounds.** Out-of-bounds deltas
  now clamp to `[0, entries.length - 1]` and notify popstate listeners only
  when the index actually changes, matching `clear-react-router`'s memory
  history semantics.
- **`Link` prefetch preserves navigation `state`.** `RouterRuntime.prefetch`
  and `runPrefetch` accept `{ toRaw, state }`, `{ pathname, search, state }`,
  and optional `state` on `{ to, params }`. `Link` forwards `state` across
  `render`, `viewport`, and `hover` strategies via a ref so inline state
  objects do not re-trigger prefetch effects.
- **Action hooks wait for all in-flight runs and ignore stale completions.**
  `useRouteActionState` and `useSubmitAction` track active runs so
  `isPending`/`isSubmitting` stay `true` until every run settles. In
  `useSubmitAction`, stale completions no longer fire `onSuccess`/`onError` or
  trigger `form.reset()`.

## 3.6.2

### Changed

- **Eliminated all explicit `any` types across `src/`.** Replaced the
  remaining `any` annotations in `src/types.ts`, `src/core/types.ts`, and
  `src/route/lazy.tsx` with sound types while keeping the public API
  compatible:
  - `RouteNode.options` now erases route params to `never`
    (`FileRouteOptions<never>` / `RouteLogicOptions<never>`), and
    `RouteNode.setSearch` erases `prev` to `never`. `defaultBeforeLoad` /
    `defaultAfterLoad` stay typed with default `Record<string, string>` params.
  - `ElementProps` event handlers (`onClick`, `onMouseEnter`, `onMouseLeave`)
    now use `MouseEventHandler<T>`.
  - `Link`, `LinkProps`, `TypedLinkProps`, `LinkCore`, and `LinkDestination`
    add an optional `El extends HTMLElement = HTMLAnchorElement` parameter so
    custom `as` renderers infer their exact element type instead of falling
    back to `ElementProps<any>`.
  - `RouteLogicOptions.validateSearch` and `HasSearchSchema` replace
    `SearchSchema<any>` with an existential `ErasedSearchSchema` (covariant
    `parse` return `unknown`, contravariant `serialize` input `never`).
  - `resolveComponent` is now generic over component props
    (`<P extends object = Record<string, never>>`), `lazyCache`/`reactLazy`
    use `ComponentType`, and `Outlet` resolves error fallbacks with
    `ErrorFallbackProps`.

## 3.6.1

### Fixed

- **Package declarations are NodeNext-compatible.** The library build now
  rewrites emitted declaration imports to explicit ESM specifiers, and the
  pack smoke check typechecks the testing entry from the packed tarball
  under NodeNext resolution.
- **Async actions are isolated from router resets.** An action started before
  `resetRouterState()` still resolves for its caller, but its `setContext`
  writes and automatic invalidation are revoked with the old router
  lifetime; invalidation work waiting on guards/loaders from that lifetime
  is discarded instead of publishing into the new router.
- **Blocked history traversal reverts in the direction it came from.** The
  blocker revert remembers the committed history index (via the Navigation
  API when available, adapter-tracked URLs otherwise; envs gain optional
  `historyIndex`/`go`) and reverses the actual traversal offset — including
  blocked Forward and multi-entry traversals — instead of always going
  forward.
- **Repeated query values keep their order.** Canonical search sorts
  distinct keys only, so swapping the values of a repeated key is a
  different location with its own cache entry, and loaders observe the
  authored order.
- **Polling pauses outside active route state.** Poll ticks run and publish
  only while the route is `active` under the same navigation; polling
  resumes when invalidation recovers the route from an error.
- **Schema-less search reads are string-valued.** On routes without
  `validateSearch`, `useSearch()`/`read().search` return a plain string
  record (repeated keys resolve to their last value), matching the
  documented type. Declared schemas still receive arrays.
- **Zero window scroll offsets are remembered.** Scroll capture saves both
  window axes even at zero, so returning to the origin replaces a
  previously saved nonzero position instead of restoring stale scroll.
- **Inactive cache entries are collected after background loads.** A
  prefetched or revalidated value stored outside the active route chain
  arms its `gcTime` immediately; a fresh navigation cancels the timer,
  while prefetch/invalidate re-reads keep the existing expiry.
- **The generator validates actual route exports.** Route files are parsed
  as TSX instead of line-regexed, so comments and strings cannot stand in
  for the `Route` export and valid formatting (whitespace, comments) is
  accepted. `@babel/parser` is now a runtime dependency of the generator.
- **Auto prefetch strategy applies live to mounted links.** Changing
  `defaultPrefetch` (including to/from `auto`) re-resolves the strategy on
  already-mounted links without remounting; mobile viewport observation
  starts and stops reactively.

## 3.6.0

### Added

- **New `clear-safe-router/testing` subpath.** Core-only test utilities (no
  React or DOM imports, no effect on the main bundle): `createMemoryEnv` —
  an in-memory `RouterEnv` with a history stack (push truncates forward
  entries, back/forward emit popstate), a scroll position store, element
  stubs, and visibility/online controls; `setupTestRouter` — installs the
  env, resets state in contract order, applies `context`, registers routes,
  and `dispose()` restores the previous env and `routerConfig`;
  subscribe-based `waitForSnapshot` / `waitForLocation` / `waitForStatus`
  waits; `snapshot` / `subscribe` re-exports.

### Fixed

- **Test waits are cancelled on disposal.** Waits started through a
  `setupTestRouter` handle reject when the handle is disposed and release
  their timers and subscriptions, so an earlier test's pending wait cannot
  be satisfied by a later test's router.
- **Headless history traversal is wired.** `setupTestRouter` subscribes to
  the env's popstate so `back()` / `forward()` / `navigate(-1)` update the
  snapshot in non-rendered tests. The subscription is shared with a mounted
  `<Router>` on the same env, so each history event is handled exactly once.
- **Reset discards in-flight prefetch work.** `resetRouterState()` resolves
  queued prefetches and aborts running attempts (prefetch guards observe
  the abort between hooks), so work started before a reset cannot warm the
  next router's routes; the next router starts with a fresh prefetch
  concurrency budget.
- **Test dispose restores the host location.** `dispose()` restores the
  previous env before resetting, so the idle snapshot's location, search
  and history state come from the restored host environment rather than
  the test's memory env.

### Documentation

- README's Testing section documents the testing subpath, including the
  rendered variant built on `setupTestRouter` (mount after setup, unmount
  before dispose). The shipped skill gained a Testing section with the
  headless and rendered recipes; `llms.txt` lists the new subpath.

## 3.5.4

### Documentation

- README and the shipped skill now link the new
  [clear-safe-router-example](https://github.com/AndrewBubnov/clear-safe-router-example)
  repository — a complete CRM application demonstrating the router's patterns
  (file routes, typed search, guards, actions, blockers, prefetch, scroll
  restoration, and the TanStack Query external-cache recipe) with a pattern
  test suite.

## 3.5.3

### Fixed

- **Navigation adopts an in-flight prefetch.** A navigation to a target with
  a running prefetch now shares that loader flight instead of aborting it and
  starting a competing run, so hover-then-click performs one request. The
  adopted flight is shielded from the prefetch attempt's abort signal and
  commits with navigation cache semantics (`staleTime` and fresh reason)
  rather than the prefetch grace window. A newer navigation still supersedes
  the adopted flight normally.
- **Invalidation joins a pending navigation flight.** `invalidate()` targeting
  a location whose navigation loader is still in flight awaits that same
  flight instead of starting a second run; prefetch and background flights
  keep the previous await-then-forced-refetch behavior.
- **Duplicate action submissions share one in-flight run.** While an action
  call and its automatic invalidation are still pending, another call for the
  same route id, starting location, action name and canonically equal input
  joins it instead of running the side effect twice. Different payloads, calls
  after settlement, and non-canonicalizable inputs (functions, symbols,
  cycles, non-plain objects) run independently.
- **Stalled view transitions fall back after 1 second.** If
  `startViewTransition`'s update callback never fires, navigation commits
  directly after a 1-second fallback timeout instead of staying pending;
  late or repeated callbacks are ignored.

### Documentation

- README, `llms.txt`, and the shipped skill were updated with
  prefetch/navigation flight sharing, invalidation joining pending
  navigation flights, action submit deduplication, view-transition fallback
  behavior, and the exact-id precedence for bare index route lookups
  (`getRoute('/tasks/')` addresses the index when a `/tasks` layout exists).

## 3.5.2

### Fixed

- **Async guards keep the previous snapshot visible until they pass.**
  An async `beforeLoad` guard could reject or redirect after the target
  snapshot had already been published, briefly mounting loaderless or
  optimistic route components and exposing protected UI. The pending
  snapshot is now withheld until the whole guard chain succeeds.
- **Invalidation re-runs guards and search schemas.** Revalidation now
  replays the matched chain's `beforeLoad` hooks and `validateSearch`
  schemas before loaders, preserving guard/schema errors instead of
  flipping the route back to `active`. A later invalidation can recover
  once the guard or query is valid again.
- **Route-scoped action hooks resolve their bound route.**
  `Route.useAction`, `Route.useActionState`, and their `getRoute(id)`
  counterparts now pass the route id through `submitRouteAction` and
  resolve that route's match in the active chain. A parent layout's
  action stays callable from a child, while global hooks keep resolving
  the current leaf.
- **Animated view transitions await and guard their commit callback.**
  Navigation now waits for `startViewTransition`'s update callback
  before publishing the final snapshot, URL, and `afterLoad`; stale
  callbacks from superseded transitions are ignored. Loaderless routes
  also no longer publish an intermediate `active` snapshot while a real
  transition animates, and remain synchronous when no transition defers
  the commit.
- **Failed popstate navigations record the popped location as
  `prevLocation`.** A `popstate` that fails during load now updates the
  committed location used by the next navigation and scroll capture, so
  `prevLocation` no longer points at the page before the popped URL.
- **Scroll restoration keys layouts by the full location.** A parent
  layout's scroll restoration now runs when navigating between sibling
  child URLs and is mounted only for the effective scroll owner, so
  saved layout scroll is restored across sibling navigations.
- **Scroll capture reads the committed location's matches.** Capture now
  resolves routes for the location that actually rendered instead of
  the pending or redirected target, so `scrollRestoration` is read from
  the page on screen.
- **Initial navigation preserves existing history state.** Router
  bootstrap now starts from `env.currentLocation()` rather than
  `env.currentUrl()`, keeping the `history.state` already attached to
  the entry.
- **Same-URL navigation writes history state without adding an entry.**
  A state-only navigation to the current URL without `replace` now uses
  `replaceState` to publish the new state while leaving the history
  stack unchanged.
- **`Link` active and pending state uses canonical locations.**
  `useLinkState` now compares canonical pathnames and searches, so
  reordered query parameters, equivalent encodings, and trailing-slash
  targets no longer render as inactive or miss pending state. Prefix
  behavior for non-exact links without search is preserved.
- **Route-data errors resolve bare index route ids.** `readRouteData`
  and `useRouteData` now look up errors with the resolved route id, so
  bare ids such as `/tasks` see errors recorded for `/tasks/`.
- **Changing `maxCacheSize` no longer restarts navigation.** The Router
  navigation effect is tied only to routes; updating the cache limit
  applies the new config without tearing down listeners or re-running
  loaders for the current URL.
- **`minLoaderDuration` waits are abortable.** `sleep` accepts an
  optional `AbortSignal`, and navigation passes its signal so a
  superseded navigation stops waiting out the minimum duration.
- **Retry delays are abortable.** Retry backoff now uses the abort-aware
  sleep with the flight signal, so an aborted retry resolves to
  `SUPERSEDED` immediately and clears its timer instead of waiting out
  the delay.
- **Cache snapshots stay synchronized with GC and
  `enableCacheSnapshot`.** GC bookkeeping now resyncs the snapshot after
  updating `gcExpiresAt` and clearing timers, and turning
  `enableCacheSnapshot` off clears the stored snapshot instead of
  leaving stale entries visible.

### Documentation

- README, `llms.txt`, and the shipped skill were updated with the core
  public surface, `clear-safe-router/core` route-map augmentation,
  hash-fragment stripping, guard/schema reruns on invalidation,
  pathname-wide search invalidation, route-bound action hooks, and
  effective scroll restoration.

## 3.5.1

### Added

- **Replace mode for `setSearchParams`.** The hook's setter now
  accepts a third `{ replace: true }` argument (also on the core
  `updateSearchParams` / `updateRouteSearch` helpers), rewriting the
  current history entry instead of pushing a new one — for ephemeral
  state such as in-progress filters that should not pollute history.
  Both the string/key form and the functional form accept it.

### Fixed

- **A skipped view transition no longer drops the URL write.** When
  the browser skips a transition (e.g. `document.startViewTransition`
  is unsupported or the transition is interrupted), the update
  callback never runs; `browserEnv` now treats that like a throwing
  `startViewTransition` and runs the write directly, so URL and
  snapshot stay consistent instead of the URL silently lagging
  behind the committed navigation.
- **`afterLoad` no longer runs when a navigation commits errors.**
  The hook now fires only for successful navigations, as documented;
  previously a leaf `afterLoad` still ran after loader errors were
  committed to the snapshot.
- **Unmounting `Router` aborts a pending navigation.** The unmount
  cleanup cancels the in-flight navigation (`cancelInFlight`), so
  loaders settling after unmount can no longer commit a snapshot
  and push a history entry into a dead tree.
- **Cache GC is armed on the error-catch commit path.** Navigations
  that commit through the redirect/error catch path now schedule
  cache garbage collection like normal commits; previously their
  entries could stay cached indefinitely.
- **Search-params no-op detection is canonical.**
  `updateSearchParams` now compares locations canonically (via
  `isSameLocation`): reordered parameters or equivalent encodings
  (`%20` vs `+`) no longer trigger a spurious reload.

## 3.5.0

### Added

- **Functional form for `setSearch`.** `Route.setSearch` (and
  `getRoute(id).setSearch`) now also accepts an updater
  `(prev) => partial`, where `prev` is the current parsed search value.
  Read-modify-write updates such as incrementing a page number or
  toggling a filter based on its current value compose against the
  latest URL state at call time instead of a render-time closure. The
  updater's argument and return members are typed exactly like the
  object form; object-form calls are unchanged.

### Documentation

- The shipped skill now states explicitly that a folder with child
  routes needs its `route.tsx` (or a same-segment sibling file) and
  that the parent must render `<Outlet />`.
- The skill's loading documentation now describes the error-recovery
  ownership model (previously only in code comments and the 3.4.1
  changelog): the failed level shows its fallback without its layout,
  descendants never mount with missing data, and the snapshot stays in
  `error` until the whole chain has revalidated on retry.
- Skill guardrails now cover prefetch consuming one-shot mock failures
  in tests (disable or drain prefetch for failure-order cases) and the
  settling rule for async assertions (wait for a stable URL with no
  requests in flight, not fixed sleeps).

## 3.4.2

### Documentation

- **The shipped skill's retry recipe now uses the `invalidate` prop.**
  The routes reference still showed the pre-3.4.0 recipe (assemble the
  retry via `useInvalidate()` inside the fallback component) while types
  and README already documented the ready-made prop; both the reference
  and the skill's loading-pipeline constraint now use
  `ErrorFallbackProps` (`{ error, invalidate }`), with the hook variant
  noted as still working.

## 3.4.1

### Fixed

- **Descendants of a failed level are held back during error-recovery
  revalidation.** After a parent loader recovered, the snapshot flipped
  to `active` while descendant loaders had not run yet in that pass,
  mounting a never-loaded leaf with `undefined` data and crashing to
  the app-level boundary — the same symptom class as the 3.4.0 layout
  fix, one level down (found by the comparison run). Recovery now keeps
  the snapshot in `error` until the last loader-bearing match of the
  chain has revalidated, and the pending gate covers descendants of a
  failed level that have no data yet. Ancestors above the failed level
  and the failed level's own error view are not gated.
- **`isSameLocation` canonicalizes trailing slashes.** Routes match by
  segments, so `/clients` and `/clients/` are the same location;
  previously the strict string comparison made `invalidate()`'s
  same-location check permanently false for index-route URLs (its
  target canonicalization strips the trailing slash), silently skipping
  snapshot updates on revalidation.

### Documentation

- README now states that `invalidate()` pattern segments accept both
  spellings — `/post/$id` and `/post/:id` match the same cached entries
  (previously only the `$` form was documented).

## 3.4.0

### Added

- **`errorFallback` receives a ready-made `invalidate` retry prop.**
  Fallbacks (route-level and Router-level) are now typed by the exported
  `ErrorFallbackProps` — `{ error, invalidate }` — where `invalidate()`
  revalidates the current route, the same call a retry button otherwise
  had to assemble via `useInvalidate()`. Components written against
  `{ error }` keep working unchanged.

### Fixed

- **A route layout is no longer mounted when its own loader or guard
  fails.** Previously the layout rendered around the error content with
  its loader data missing; layouts routinely read their own route's data
  unguarded, so the layout crashed on `undefined` before the route's
  `errorFallback` could mount, and the whole screen fell to the
  app-level boundary. The failing route's level now renders its error
  fallback without its layout — the same gate as pending. Parent layouts
  are unaffected: they still render around a child route's error view.
  Found in the comparison run (BUG-3 there).

### Changed

- **The Vite plugin no longer prints its AI-skill hint in CI**
  (`process.env.CI` set), matching the postinstall hint behavior. The
  hint still prints once per local dev/build process, and
  `CLEAR_ROUTER_NO_HINTS` continues to disable it everywhere.

## 3.3.0

### Added

- **`clear-safe-router/generate` subpath.** `generateRoutes` — the
  in-process route generator the Vite plugin and CLI already use — is now
  importable directly, with hand-written types. Non-Vite environments
  (test setup, CI lint/model steps, sandboxes that forbid spawning the
  CLI) no longer shell out or hand-write `routeTree.gen.ts`. Generation
  is idempotent: output is written only when its content changes, line
  endings preserved.
- **`getRoute` accepts the bare spelling of index route ids in types.**
  `getRoute('/invoices')` now typechecks and returns
  `RouteApi<'/invoices/'>` — the runtime already canonicalized both
  spellings, only the signature required the trailing-slash literal.
  Canonical ids remain required in route files, the generator, and
  `Link`/`navigate` destinations; unknown ids and trailing slashes on
  non-index routes still fail compilation. `BareIndexRouteId` and
  `CanonicalRouteId` types are exported.

### Documentation

- The shipped skill warns that test prefetch can consume one-shot mock
  failures (`failureMode=next`-style switches) before the scenario's own
  request, and how to disable or drain prefetch for such cases.
- The shipped skill opens with an import-traps table (`useRouteActionState`
  is this package's hook, not React's same-named one; `navigate`/
  `invalidate`/`resetRouterState` outside React come from `/core`;
  `redirect` has no root export).
- Skill frontmatter source links now point at the `master` branch (the
  repository's default branch).

## 3.2.0

### Added

- **Default export from `clear-safe-router/vite`.** The plugin factory is
  now also the entry's default export (the named `clearSafeRouter` export
  stays), so configs using the conventional default import no longer fail
  at startup.
- **`urlSearchParams` in loader, guard, `afterLoad`, action and `title`
  args.** The existing `search` record keeps its collapsed shape
  (repeated keys resolve to the last value); the new field is the raw
  `URLSearchParams` for the same query, so multi-value reads use
  `getAll(...)` directly instead of re-parsing `location.search`.

### Fixed

- **A chained retry right after a failed revalidation now reloads.**
  Same-turn invalidations share one loader run; a failed run was retained
  for one extra macrotask like successful ones, so
  `await invalidate(path); await invalidate(path)` rode the failure
  instead of retrying. Failed runs are now released immediately;
  successful-run coalescing is unchanged.

### Documentation

- The skill's routes reference now carries the file → expected route id
  table (`__root__`, `/$`, trailing-slash folder indexes), so ids are
  copied literally instead of discovered through generator error cycles.
- The skill's optimistic-mutations reference gains the router-cache-only
  recipe (component-local override keyed by entity + automatic action
  invalidation), for apps without an external cache such as TanStack
  Query.

## 3.1.2

### Documentation

- **README and the shipped skill now link `llms.txt`.** The map shipped
  in the tarball since 3.1.1 but nothing pointed to it — discovery only
  worked for agents that listed the package directory. The AI-agents
  header in README and the skill's API discovery section now reference
  it, closing the README → llms.txt → skill chain. The README header's
  skill link also pointed at `blob/main`; corrected to `blob/master`,
  the repository's default branch.

## 3.1.1

### Fixed

- **`llms.txt` now ships in the package tarball**, restructured to be
  dual-valid for package and repository readers: package-owned content
  (README, CHANGELOG, the shipped skill, `dist/types` declarations)
  links relatively and resolves inside `node_modules` at the installed
  version; repository-only content (source, AGENTS.md, playground)
  links by absolute `master`-branch URLs; the Development section is
  explicitly marked repository-only. One file, no publish-time
  generation — the map stays versioned with the installed code, which
  is the point of shipping it: agents work inside `node_modules`, where
  a repository copy is unreachable and describes head instead of the
  installed version.

## 3.1.0

### Added

- **Per-route document title.** Routes can declare a `title` option —
  a static string or a function of `{ params, search, context }` — and
  `<Router>` accepts a `defaultTitle` fallback. On every successful
  navigation commit the deepest matched route declaring a title wins
  over parents and `defaultTitle`, and `document.title` is updated;
  pending and failed navigations keep the previous page's title, and the
  shell title captured at mount is restored on unmount. Deliberately
  title-only: no meta/link/script management (client-side meta tags are
  invisible to social scrapers and only second-wave indexed by search
  engines, while the title is what tabs, history walk and screen readers
  use). Measured cost: +735 bytes raw / +170 bytes gzip in the React
  entry, kernel unchanged.

## 3.0.2

### Documentation

- **The agent skill now documents `useRouteActionState`.** The shipped
  skill described only the form hook (`useSubmitAction`); the programmatic
  stateful variant was not mentioned anywhere, which sent a comparison
  agent to import a same-named hook from `react` instead. The feature map
  and the actions reference now cover it — import source, latest-attempt
  state mirroring, and a one-line note that before 1.3.11 the global hook
  shared React 19's `useActionState` name (the collision the rename
  removed). The route-object method `Route.useActionState` keeps its name.

## 3.0.1

### Fixed

- **CHANGELOG.md now ships in the package tarball.** It was missing from
  the `files` whitelist in `package.json`, and npm only auto-includes
  `package.json`, `README.md` and `LICENSE` — release notes never reached
  installed packages. Added to `files` (verified with
  `npm pack --dry-run`).

### Documentation

Four DX traps surfaced by an agent building the same CRM app on CSR
(no runtime defects — clarifications only):

- **Generate before the first typecheck.** The codegen step now has a
  callout at the top of the plugin section in README: a plain `tsc` run
  never invokes Vite, so without a generated `routeTree.gen.ts` the import
  fails to resolve and the whole typed surface is empty.
- **Canonical list + detail structure documented.** A list page stored in
  the parent route file (`invoices.tsx`, or `route.tsx` with its own
  component) becomes the parent route and must render `<Outlet />` —
  otherwise children never mount and a deep link such as
  `/invoices/10001` keeps showing the list (dev builds warn
  `does not render <Outlet />`). README file conventions and the skill's
  layouts reference now show the thin-section shape (`route.tsx` wrapper +
  `index.tsx` list + `$id.tsx` detail).
- **A failed route's component never mounts** — reading `loaderError`
  there is dead code. When a route's own loader or `beforeLoad` fails, its
  `errorFallback` replaces the component; failures can be read in the
  `errorFallback` (which receives `error` as a prop), in a layout
  (layouts still render around the error view), or imperatively via
  `read()`. Documented in the `Route.useErrors()` README section and the
  skill's loading-pipeline constraint.
- **`redirect` is a `beforeLoad` argument, not a root export.** There is
  no standalone `redirect` from the package root (unlike TanStack Router's
  throwable helper) — `import { redirect } from 'clear-safe-router'` fails
  with TS2305. Stated explicitly in the Redirects README section and the
  skill feature map.

## 3.0.0

### Changed

- **`<Router>` config props are applied only when passed.** Every prop —
  including destructured defaults and `undefined` for absent props — used
  to be written through `configureRouter` on mount, clobbering host
  configuration applied before mount (a pre-mount
  `configureRouter({ defaultPrefetch: 'none' })` came back as `'hover'`).
  Absent props now leave the current configuration untouched.
  **Removing a prop later does not restore its default** — the previously
  applied value stays in effect; pass the desired value explicitly to
  change it back.
- **Route-tree registration is by object identity.** Matching and route-id
  lookup now compile per-tree tables (match candidates, id index) keyed by
  the tree object passed to `<Router routes>` / `setRouterConfig`. Passing
  a new tree object re-registers and recompiles; **mutating the registered
  tree in place is no longer picked up** until a new tree object is
  registered. Generated trees — the normal path — are unaffected.

### Fixed

- **`Link` now forwards `target` and `download`** to the rendered anchor
  (and to custom `as` renderers via `ElementProps`). They were consumed to
  skip SPA navigation but never rendered, so `target="_blank"` opened in
  the same tab and `download` navigated instead of downloading.
- **An unresolvable `Link` no longer prefetches the root index.** The
  render-prefetch effect ran for a disabled link with an unresolvable
  target, prefetching the empty path — the index route's guards/loaders.
- **`hoverPrefetchDelay={0}` now means immediate**, not disabled: any falsy
  delay used to skip hover prefetch entirely. A pending hover timer also
  survives parent re-renders now (its cleanup depended on the resolved
  target object rebuilt every render, and no new `mouseenter` would ever
  re-arm it).
- **A failed lazy chunk load is retried on the next mount** instead of
  being cached forever: React.lazy caches the rejection inside the lazy
  component, so one transient network error or stale deploy hash made the
  route unrecoverable until a full page reload. The cache entry is now
  evicted on rejection, and a chunk module without a valid default export
  fails through the same path with an explicit error.
- **Prefetch chunk warming covers every matched route**, not just the
  leaf: a lazy layout above a static leaf now warms, `memo(lazy(...))`
  routes are unwrapped the same way rendering unwraps them, and a failed
  warming import is swallowed (best-effort) instead of escaping as an
  unhandled rejection.
- **A throwing subscriber can no longer poison navigation or loader
  flights.** Snapshot and store listeners are invoked in isolation; a
  throwing listener is logged and the remaining notifications still run.
  Loader flights also assign their real promise before emitting, so no
  reader can observe the placeholder promise a throwing listener used to
  strand in the flight map.
- **A superseded navigation's guards and loaders no longer write global
  state.** A slow `beforeLoad` that ignores its `AbortSignal` could call
  `setContext` into the live context after a newer navigation committed,
  and its late failure landed in the global error maps. Context and
  error-map writes are now gated on the navigation still being current.
- **Polling no longer publishes superseded results as route data.** A slow
  polling loader superseded by a navigation to the same canonical location
  resolved to an internal sentinel that polling then wrote into the
  snapshot and data store in place of the fresh value.
- **A late `afterLoad` can no longer stop the new route's polling or
  schedule garbage collection against its entries.** The scheduling tail
  after `afterLoad` hooks now re-checks that its navigation is still the
  current one.
- **`useBlocker` ownership is claimed at mount and transferred on
  unmount**, instead of belonging to whichever hook rendered last. A
  re-rendered hook could steal ownership and leave navigation stuck in
  `charged`/`blocked` with the true owner unable to release it, or a clean
  hook could silently disarm a dirty owner. When the owner unmounts, the
  most recently mounted remaining hook takes over and re-evaluates.
- **`RouteOutlet` no longer calls hooks conditionally.** It returned early
  before its hooks when its match disappeared, changing the hook count
  between renders on the same instance (latent crash); all hooks now run
  unconditionally before the no-match return.
- **`useRouteActionState` / `useSubmitAction` mirror only the latest
  attempt, and user callbacks are detached from action errors.** A slow
  first submit finishing after a fast second one no longer overwrites its
  state or pending flag; a throwing `onSuccess` no longer turns a
  successful action into an error (or skips the form auto-reset), and a
  throwing `onError` no longer rejects the submit promise.
- **An `invalidate()` landing during a pending navigation is no longer
  overwritten by that navigation's commit.** The cache kept the fresh
  values while the commit resurrected the ones loaded before the
  invalidate; the commit now adopts fresher cache values for its keys.

### Performance

- **Route matching compiles the tree once per registration** instead of
  flattening and sorting every candidate on each navigation, prefetch and
  revalidation. Pattern segments and specificity are precomputed, the
  candidate order is presorted once at registration, and each navigation
  splits the pathname once and stops at the first match. (Registration is
  by tree identity — see the Changed note above.)
- **Route-id lookups are indexed** in a per-tree `Map` instead of DFS
  walks of the whole tree on every `Link` render and `useRouteData` call.
- **`canonicalSearch` is memoized** by raw search string (bounded cache,
  cleared at 1024 entries): it previously re-parsed and re-sorted the
  query on every cache-key computation — many times per navigation and
  twice per polling tick.
- **`invalidate()` splits its target path once** for the whole cache scan
  instead of re-splitting the same pattern for every cache key.

### Internal

- The npm `postinstall` hint actually runs now: the key sat at the top
  level of `package.json`, outside `scripts`, where npm never looks for
  lifecycle hooks.
- CI runs `smoke-pack` after the build, and the Playwright failure
  artifact now contains the html report (the reporter was list-only).
- ESLint now covers TypeScript sources (`typescript-eslint` +
  `react-hooks`); enabling it surfaced the `RouteOutlet` conditional-hooks
  bug above. `npm run test:coverage` works again (`@vitest/coverage-v8`
  was missing), and the previously dead JSX-safety type guard
  (`components.check.ts`) is part of the typecheck program.
- New direct tests for `browser-env`, the Vite plugin (against a fake dev
  server and a temp project), and `revalidateOnFocus` /
  `revalidateOnReconnect`. Coverage baseline: 95.33% statements.

## 2.0.0

### Changed (breaking)

- **The global `useActionState` hook is `useRouteActionState` now.** The
  rename shipped in 1.3.11 — a patch, which undersold a breaking change
  under semver; this release formalizes it as the major it should have
  been. There are no other breaking changes and no functional changes
  beyond 1.3.11. Update imports from `clear-safe-router`:
  `useActionState(...)` → `useRouteActionState(...)` (or the route
  object's `useActionState` method, which is unchanged — as an object
  member it never collided with the React 19 hook of the same name).
  `useAction` and `useSubmitAction` keep their names.

## 1.3.11

### Changed

- **The global `useActionState` hook is renamed to `useRouteActionState`.**
  React 19 ships a core hook with the exact same name but a completely
  different signature, and both end up imported from the same files — the
  wrong import compiles sometimes and fails in confusing ways. The
  comparison agent hit precisely this wrong-import trap, which is why the
  name mattered more than the one-word brevity. The rename mirrors the
  route object's `useActionState` method (unchanged — as an object member it
  cannot collide with the React import); `useAction` and `useSubmitAction`
  keep their names. Update imports from `clear-safe-router` accordingly.

### Fixed

- **Rapid filter switching with `keepPreviousData` flashed the fallback**
  (BUG-CSR-R8 from the comparison matrix). When a superseding navigation
  started while another was still pending, the new navigation lost its
  `keepPreviousData` seed and the whole list dropped to `pendingFallback`
  for the loader window — filters and table disappeared and any input inside
  the window was lost. The cause: a pending navigation replaces the live
  data map with its SEEDED map (values re-keyed to the new location), so the
  committed value was no longer findable under the committed key by a
  superseding navigation. Seeding now falls back to the loader commit's
  cache entry for the committed key, so chains of superseding navigations
  keep the previous data on screen exactly like a single switch does.

### Documentation

- README: a typed-search recipe for clearing a query key —
  `Route.setSearch({ q: null })`. The merge keeps the `null` and the
  canonical serialization omits `null`/`undefined`, so the key disappears
  from the URL with no schema support; the parsed field just has to admit
  `null` (for a non-nullable field, pass its default). Pinned by headless
  tests (schema route and schema-less route) and added to the merge-semantics
  contract bullet. Found in comparison testing — reviewers repeatedly funneled
  partials through their own pre-merge filtering and silently dropped the
  clear.
- README: the Vite plugin section now states the plugin is ESM-only —
  without `"type": "module"` in `package.json` Vite can load the config as
  CJS and fail to import the plugin (`ERR_REQUIRE_ESM`); the note names the
  `"type": "module"` fix and the `vite.config.mts` alternative. Found in
  comparison testing — the only setup friction that required a web search
  instead of the docs.

## 1.3.10

### Added

- `Route.useInvalidate()` — the hook-shaped invalidation on `createFileRoute`
  / `getRoute` objects, mirroring the global `useInvalidate`; it returns the
  same `invalidate` the imperative `Route.invalidate` already exposed, so
  call sites that prefer the `Route.use*()` style no longer need to know
  that `invalidate` returns a promise. Found in comparison testing.

### Fixed

- The dev-only "does not render `<Outlet />`" warning fired once per hidden
  level, so a missing `<Outlet />` at an outer level produced a second,
  misleading warning about a route that never mounted at all. The verdict
  now goes to the shallowest missing level only — deeper levels inherit the
  hiding and are not blamed. Found in comparison testing.

### Documentation

- README and `navigation-blocking-invalidation.md`: it is now explicit that
  an invalidation re-runs the whole chain matched at the target's own URL —
  descendants (the detail routes below an invalidated section) are separate
  cache locations and need `{ withChildren: true }`. A new recipe covers the
  common case: a mutation in a child route refreshing the parent section and
  its sibling details with one `invalidate('/section', { withChildren: true })`
  call. The documented semantics are pinned by a headless test.

## 1.3.9

### Fixed

- **A fire-and-forget `invalidate()` racing a navigation could crash the
  app.** A background refetch superseded by a navigation (its flight aborted
  when the user navigates away and back) resolved as `undefined`, and the
  invalidate path wrote that `undefined` into the live snapshot and flipped
  the still-pending navigation to `active` — the route layout then mounted
  without its data while the screen it was mounted under belonged to the new
  navigation (`Cannot read properties of undefined`) and React unmounted the
  whole tree. Superseded runs now resolve to an internal sentinel instead of
  a value, and `invalidate` skips publishing a superseded resolution or any
  data write while a navigation is pending. Found by comparison testing
  against a router that crashes the same way; covered by a headless race
  test and an RTL regression reproducing the reported app flow.

### Documentation

- README, SKILL and `routes-and-loaders.md`: the built-in error fallback is
  now documented as deliberately text-only — it carries no retry affordance
  and no translatable copy. A retry button is app-level UX: the docs show a
  few-lines `errorFallback` recipe whose button calls `invalidate()` to
  re-run the route loaders, clear the error maps and return the route to
  content.

## 1.3.8

### Fixed

- **React 18 apps crashed on first render** while `peerDependencies`
  advertised `react >=18`. The lib build did not externalize
  `react/jsx-runtime` / `react/jsx-dev-runtime`, so `dist` carried an inlined
  copy of the JSX runtime from the build machine's React 19: its dev-runtime
  internals (`recentlyCreatedOwnerStacks` via
  `React.__CLIENT_INTERNALS_…`) do not exist in React 18, and any render
  threw `Cannot read properties of undefined`. The runtime is now external
  (dist imports `react/jsx-runtime`), so `react >=18` is true again.

### Documentation

- README, SKILL and `routes-and-loaders.md`: the error-fallback chain is now
  documented to its end — route `errorFallback` → router `errorFallback` → a
  built-in `<p role="alert">{error.message}</p>`. Previously the chain was
  described as stopping at the router-level fallback (tables showed default
  `undefined`), which reads as if a loader failure with no fallbacks
  configured renders nothing; in fact a failed loader has always been
  visible. Found by comparison testing against a router that DOES render a
  silent empty page in that case.

## 1.3.7

### Added

- `usePrefetch()` — programmatic route warmup with the full `<Link prefetch>`
  machinery (loader data **and** the lazy chunk in one flight, concurrency
  4/2, route guards run first, a prefetch never supersedes a running flight)
  for triggers a link cannot express: a custom hover target (table row, card,
  dropdown item that navigates with `onClick`) or an idle warmup of the screen
  the user will most likely open next. The target is a raw path string or a
  typed `{ to, params }`; pass an `AbortSignal` to cancel. The hook is a thin
  stable delegate to `routerRuntime.prefetch` — the returned function never
  changes identity between renders.

### Documentation

- README: a dedicated `usePrefetch()` section with the canonical scenarios
  (custom hover targets, `requestIdleCallback` warmup) and the note that an
  invalid target resolves quietly — a prefetch is a best-effort optimization,
  not a navigation.
- SKILL and `navigation-blocking-invalidation.md`: the prefetch enum now
  lists `'render'` and `'auto'`, and the device-aware wording was corrected —
  the default is `'hover'`, `'auto'` is the device-aware value (viewport on
  touch, hover on desktop).

## 1.3.6

### Documentation

- SKILL and `navigation-blocking-invalidation.md`: the `defaultPrefetch` enum
  listed in docs was missing `'render'`; the prefetch sections also mentioned
  the programmatic warmup seam.

### Internal

- A type-level guard (`components.check.ts`) pins every public component's
  d.ts return to `ReactElement`/`ReactElement | null` — an inferred
  `ReactNode` return compiles against @types/react 19 but breaks consumers
  on @types/react 18 (TS2786).
- The hidden-children dev-warning test no longer races the warning's
  macrotask chain with a fixed sleep; it polls (`vi.waitFor`).

## 1.3.5

### Added

- `RouteApi.read()` / route-object `read()` — the imperative, **non-hook**
  read of a route's current state (`params`, schema-parsed `search`, `data`,
  `status`, `error`, `loaderError`, `beforeLoadError`), `undefined` when the
  route is not in the active chain. The `use*` API methods are real
  store-subscription hooks — the README previously invited calling them
  outside React render ("even outside the router"), which crashes; `read()`
  is the safe counterpart for event handlers, analytics callbacks and tests.
- `navigate({ pathname, search })` — a raw, already-resolved location as a
  first-class target: the exact shape of `location.prevLocation` and every
  committed snapshot location. A contextual back link is now
  `navigate(location.prevLocation ?? { pathname: '/' })` — previously that
  example did not compile and required gluing a `toRaw` string by hand.
  `search` normalizes with or without the leading `?`.

### Documentation

- README: a dedicated **Imperative runtime (`routerRuntime`)** section — the
  process-global `navigate`/`invalidate`/`prefetch` were exported but
  undocumented, invisible for non-React code.
- README: the loader's `search` collapses repeated query keys to their last
  value while `validateSearch.parse` receives arrays — the warning now sits
  at the `loader` row and in the loader-args block, not only inside the Typed
  search section.
- README: an explicit "no generation — no types, by design" note
  (`TypedRouterRouteMap` empty → `RouteId` is `never`), so a missing
  `routeTree.gen.ts` is not mistaken for a broken environment.

## 1.3.4

### Fixed

- A malformed `invalidate()` target object (`{ all: 3 }`, `{ foo: 'bar' }`,
  `{}`) silently interpolated the root path and revalidated `/`; now it
  throws a descriptive error instead. `{ all: true }` cannot be combined
  with `{ to }`/`{ toRaw }` — at runtime (a throw) and at the type level
  (mutually exclusive union members via `never` fields).

### Added

- `invalidate({ all: true })` — revalidate **every cache entry** in one call,
  the "the world changed" moment (logout-level data shifts, locale or
  permission changes with a live session). Cache-only like pattern targets:
  uncached paths are never fetched. `{ all: true }` is a TARGET (the first
  argument), not an option — `invalidate('/users', { all: true })` cannot
  compile, and the revalidation pass behind it is shared with the regular
  target flow (coalescing included). Compose via the options bag:
  `invalidate({ all: true }, { staleOnly: true })` revalidates only the
  already-stale entries. Array elements accept it too: `['/a', { all: true }]`.
- `InvalidateTarget` gained the `{ toRaw }` member — the raw-URL escape hatch
  the runtime always supported but the type did not (callers had to cast).
  The entry union is nameable as `InvalidateTargetEntry` from both the core
  and root barrels. `invalidate()` error messages render the target through a
  try-guarded stringify (a cyclic/BigInt object no longer breaks the error
  path itself).

### Documentation

- Skill/reference: the `staleOnly` comment said "mark stale, refetch
  lazily" — the code revalidates already-stale entries eagerly and leaves
  fresh ones alone; reworded. A guardrail row points logout-type flows at
  `{ all: true }` (or `resetRouterState()` + navigate for a dead session).

## 1.3.3

### Fixed

- A section `layout` no longer renders before its own loader data commits
  (the B3 report). The pending gate held back only the route's content, so a
  layout reading its own `useLoaderData()` unguarded (`data.name` on first
  paint) crashed while the section loader was in flight. The gate now covers
  the whole route level: while pending, the route's `pendingFallback` stands
  in for the layout too; the layout mounts together with the content, already
  holding the data. Cross-route reads (a parent layout reading its child's
  data) can still be `undefined` mid-load — guard those.
- The hidden-children dev warning now fires for **lazy** parents without
  `<Outlet />` (the B4 hole). The check skipped a lazy parent while its chunk
  was loading and never re-ran, so a loaded chunk with no Outlet stayed
  silent forever. The chunk resolution now triggers a re-check (still
  dev-only, still once per child id); a lazy parent that renders
  `<Outlet />` stays quiet.
- `getRoute('/tasks')`, `useLoaderData`, `useRouteStatus` and `setSearch`
  accept the bare spelling of a trailing-slash index id at runtime (the B5
  report): index routes are generated with ids like `/tasks/`, and the
  id lookups were exact-match only. A `resolveRouteId` canonicalization (the
  same rule `invalidate()` applies to path targets) now runs before the
  active-chain lookup. Public types keep the literal ids — typed calls
  should still write `getRoute('/tasks/')`.

### Added

- `invalidate([...])` accepts typed `{ to, params }` targets mixed with
  strings in one array (`InvalidateTarget` widened; the runtime already
  recursed per entry, so coalescing across the mixed array works unchanged).
- `resetRouterState` is exported from the package root (`clear-safe-router`),
  not only from `clear-safe-router/core` — the testing-reset import was the
  documented pattern yet easy to miss; both paths resolve to the same
  function.

### Documentation

- New skill reference `optimistic-mutations.md`: the two-worlds split
  (external cache owns facts, router owns the navigation state machine), the
  `externalCache` section flag, the five-step optimistic recipe with rollback
  by key, and the mutation guardrails — consolidated in one place (the
  review note that had to be "assembled piece by piece" before).
- Skill guardrails: two new rows — leaking router state between unit tests
  (`resetRouterState` from `clear-safe-router/core` in `beforeEach`), and a
  section layout crashing on `data.name` (which data is guaranteed when).
  The trailing-slash id row now states that typed calls need the literal
  `/tasks/` while runtime accepts both spellings.
- README: two table cells had unescaped pipes inside type signatures
  (`beforeLoad`'s `void | Promise<void>`, the Link `prefetch` union) — the
  rows silently split into extra columns and rendered misaligned. A doc
  structure test (`docs.tables.test.ts`) now keeps every markdown table in
  the shipped docs a real table: pure separator row in place, column counts
  matching the header, blank line before each block.
- README: the `pendingFallback` route option documents the layout gating;
  the Testing section documents a fresh mount with the cache kept alive
  (`cleanup()` + re-render, no reset) versus a genuinely cold router;
  the `invalidate()` examples show a mixed array.

## 1.3.2

### Documentation

- Docs sharpness from the external documentation review: the Skill now states
  the invalidation split explicitly ("automatic for the CURRENT route only,
  related routes are manual" — the old "automatic invalidation of affected
  cache" read as if all affected screens update themselves, which produced a
  duplicated-invalidation bug), a guardrail row for trailing-slash index ids
  (`getRoute('/tasks')` vs `/tasks/`), the README `useActionState` section
  points at the typed route-object variant (the global hook takes no
  generics — `TS2558` when tried), and `clear-safe-router skill` prints the
  package version so an agent knows which release the skill describes.

## 1.3.1

### Fixed

- The typed-actions contract test is actually typechecked now:
  `tests/types/tsconfig.json` referenced a stale filename, so the file was
  silently excluded from `tsc` (and its imports had gone missing with it) —
  caught by an external review via `--listFilesOnly`. The contract
  (names/payloads/results, action-less routes reject every name) is verified
  as part of `npm run typecheck` again.
- The leaf-rule runtime test now asserts the rejection
  ("No actions are defined for the active route") instead of a no-op —
  removing an unhandled rejection from the suite.
- `.gitignore`: the bare `types` pattern anchored to `/types` — it silently
  ignored any renamed file under `tests/types/`.

### Documentation

- README: an optimistic-mutation recipe for routes on an external cache —
  the optimistic write via `queryClient.setQueryData` (snapshot → rollback),
  the router action as the side-effect runner with its automatic route
  invalidation, the fact invalidation on success (the bridge between the two
  worlds was implied but never shown).
- Agent Skill: a **Guardrails** section — fourteen symptom→rule pairs drawn
  from real failures in a three-router comparison build (generate before
  typecheck, regenerate after route-file renames, missing `<Outlet />`,
  catch-all at the root, redirect syntax, route+search cache keys vs entities,
  SPA-navigation-only cache tests, rollback by mutation key, one in-flight
  mutation per entity, direct-URL/Back checklist). References gained the
  topic-specific guardrails (routes/loaders, search defaults vs URL strings,
  invalidation/mutation pitfalls).

## 1.3.0

### Added

- **Typed actions: `Route.useAction(name)` and `Route.useActionState(name)`**
  (external-review finding ×3: "actions are the weakest area — the payload is
  `Record<string, unknown>` and the name is unchecked"). The action name, its
  payload and the result type are all typed from the route's own `actions`
  declaration — no annotations, no generator changes (the registry already
  carries the route's literal). Unknown names, wrong payload shapes and
  actions on routes without them are compile errors; `useActionState.run`
  never throws and its `data` is the action's real return type. The global
  `useAction`/`useActionState` stay name-agnostic (no route identity) — the
  typed entry points are the route object and `getRoute(id)`, mirroring the
  `useSearch` split. New core exports: `ActionNames`, `ActionPayload`,
  `ActionData` (plus internal `ActionsOf`, `ActionHandler`).
- Design notes: `.research/typed-actions-design.md` (spike conclusion: no
  AST extraction needed — `typeof Route` in the registry carries everything).

### Changed

- **`exact` links now treat a trailing slash as the same URL.** `isActive`
  compared pathnames literally, so `<Link to="/playground" exact>` never lit
  up on `/playground/` — the playground's Home nav entry was dead on any
  deep-linked index URL (external-review-adjacent finding). The exact
  comparison canonicalizes both sides; the loose prefix match was already
  slash-lenient.
- **`Link`'s default `activeClassName` is `'active'`** (was `'active-link'`),
  and the default `pendingClassName` is `'pending'` (was `'pending-link'`).
  External-review finding: a link without explicit classes silently got no
  highlight under the common `.active` stylesheet convention. Projects that
  relied on the old defaults should pass `activeClassName="active-link"`
  explicitly — the suffix existed for stylesheet isolation, but the
  surprise cost outweighed it (external-review finding).
- Packaging: the library build no longer copies the playground's `public/`
  into `dist/` (`copyPublicDir: false`) — `favicon.svg` and a stray
  `llms.txt` copy no longer ship in the tarball.

- README: the implicit-`<Outlet />` rule (no `component` → children render
  automatically; with a `component` YOU render `<Outlet />`, else the dev
  warning fires) is now stated in the options table and the route-file
  conventions section, not only in the warning text itself.
- README Testing section: the `beforeEach` reset pattern now spells out what
  the reset covers and what it leaves alone ("the URL is untouched", "renders
  nothing until the next navigation"), adds the Storybook use case and
  `act(...)` guidance for async navigation in React tests (external-review
  finding; `resetRouterState` stays a `clear-safe-router/core` export — this
  package's own convention).

### Added

- **`Route.invalidate(...)` / `getRoute(...).invalidate(...)`** — the revalidation
  entry point on the route object itself, next to `useSearch`/`setSearch`
  (external-review finding: `RouteApi` made you import the global hook). Same
  semantics as `useInvalidate()`; it is a plain function, not a hook.
- **Narrow action payloads no longer poison route typing.** The declared
  `actions` record accepted only `(data: Record<string, unknown>) => …`, so an
  action with a narrower payload (`(data: { text: string }) => …`) was a
  `TS2322` — and the error on the options object degraded inference for
  `useSearch`/`useLoaderData` across the whole route (external-review
  finding). The declared payload is now contravariant (`never`), which stays
  call-compatible with any input while admitting every narrower handler.
- **`useActionState(name)` → `{ run, isPending, data, error }`** (external-review
  finding: the bare `useAction` throws and returns raw data, so projects mixing
  the two Clear routers juggle `try/catch` and `result.error`). The stateful
  variant captures the outcome — `run(input)` resolves to `{ data, error }`
  without throwing, `isPending` mirrors the in-flight attempt. Same contract
  as clear-react-router's `useActionState`; the bare `useAction` is unchanged.

- Regression tests for trailing-slash invalidate targets
  (`invalidate('/tasks/')` reaches the index loader; the section re-run is the
  documented `withChildren` default) — the reviewer spent a debug cycle on
  this shape.
- README/skill note that `loader.search` is already a plain record — parse it
  directly, `new URLSearchParams(location.search)` is only for multi-value
  `getAll` reads (the reviewer wrapped it redundantly twice).

## 1.1.3

### Documentation

- The README's AI-agents pointer moved to the first lines of the document
  (external-review finding: the block sat deep in the intro and the reviewer
  never found it during his whole experiment) and now opens with "route any
  task about this library there first".

## 1.1.2

### Documentation

- `keepPreviousData` documented in the options table and a dedicated
  "Keep previous data" section — it previously lived only in the Agent Skill
  references.

## 1.1.1

### Fixed

- **False `Route "__root__" does not render <Outlet />` warning on a working
  error/404 page.** When a route component throws and the router's
  `errorBoundary` renders the fallback, the route tree unmounts — including
  its Outlets — so the dev check saw an unregistered child and accused the
  root of hiding children. The check now requires the ROOT route's Outlet to
  be registered (the sentinel that the chain actually rendered) before it
  reports anything.

## 1.1.0

### Added

- **`validateSearch` — typed search params, multi-value included.** A route
  can declare a search schema: `parse` turns the raw query into a typed
  object with defaults — repeated keys arrive as arrays
  (`?brand=a&brand=b` → `['a', 'b']`), and `serialize` writes arrays back as
  repeated keys, so multi-value query state is fully typed. `Route.useSearch()`
  memoizes the parse per (schema, search string) — one object per state, stable
  identity across renders. Throwing on
  garbage is a route error, rendered by `errorFallback`, and enforced on
  every navigation including fresh cache hits. Serialization omits defaults
  so a default state is a clean URL. Reads and writes are typed end-to-end:
  `Route.useSearch()` / `getRoute().useSearch()` return the schema's parsed
  object; `Route.setSearch(partial)` (new) merges a typed partial over the
  current parsed value and navigates like `setSearchParams`; `Link` and
  `useNavigate` check `search` against the target route's schema. The types
  flow through the existing route registry — no codegen changes. Routes
  without a schema are unchanged: `useSearch()` still returns the raw string
  record and `search` still accepts anything `formatSearch` eats. Like
  TanStack Router, the loader keeps receiving raw strings and parses on its
  own.
- **One canonical search write path for schema routes.** `Link` and
  `navigate({ to, search })` run the typed `search` through the TARGET
  route's own schema — defaults applied from `parse({})`, the partial merged
  over them, `serialize` back — so every writer (`Link`, `navigate`,
  `Route.setSearch`) produces the same URL for the same typed value, even
  when `serialize` is not the identity (defaults omitted, renamed keys).
  `Route.setSearch` on an invalid URL (the parse throws — e.g. the user sits
  on the error page) merges over the schema's defaults instead of throwing
  synchronously: `setSearch` is the recovery path. An identical search result
  is a no-op (no duplicate history entry) — the same guard `setSearchParams`
  has. Keys the schema does not read ride along untouched: `setSearch`
  preserves the rest of the current URL (`utm_source`, sibling-route params),
  `Link`/`navigate` preserve free-form keys passed alongside the typed ones
  (admitted by the `search` prop's type via an
  index-signature member that keeps wrong typed members as compile errors and
  admits non-scalar values `serialize` can encode).
- **Readable `Link` errors for a wrong target.** `Link`'s props are now a
  union of full prop types instead of an intersection: a params error names
  the exact route and the exact missing/excess key (`Property 'params' is
  missing … required in '{ params: … productId: string }'`, `params:
  {tab: string} is not assignable to 'undefined'` for excess params on a
  static route) instead of the old `Property 'to' does not exist`; an unknown
  route ID now lists every allowed ID in the message.

### Changed

- `Link` is generic over the target route ID (`<Link to="…">` narrows
  `params`/`search` to that one route's shapes).
- `getRoute(...)` gains `setSearch`, matching the route object.
- Core additions (all in `clear-safe-router/core`): `SearchSchema`,
  `SearchOfOptions`, `updateRouteSearch`, `StrictParams` export.

## 1.0.6

### Changed

- **The Vite plugin generates the route tree in-process.** It no longer spawns
  a child `node` for the generator (`execFileSync` with `stdio: 'pipe'`) —
  sandboxes and CI environments that forbid spawned children with pipe stdio
  no longer fail with `spawnSync … EPERM`, `CLEAR_ROUTER_SKIP_GENERATE`
  workarounds become unnecessary, and regeneration no longer pays the Node
  startup cost. The generator is split into an importable core
  (`scripts/generate-routes-core.mjs`, pure function, no argv/env coupling)
  and the CLI wrapper (`scripts/generate-routes.mjs`, unchanged invocation,
  same resolution order: `CLEAR_ROUTER_ROOT`, then cwd).

## 1.0.5

### Fixed

- **The route generator resolves CLI arguments against the consumer's project.**
  Without `CLEAR_ROUTER_ROOT`, `--routes`/`--out` resolved against the package
  root, so a manual `node …/generate-routes.mjs --routes src/routes` wrote into
  `node_modules` and forced consumers into wrapper scripts that set the env
  var. The default base is now the process cwd; the Vite plugin's
  `CLEAR_ROUTER_ROOT` contract is unchanged.
- **`npx clear-safe-router generate`** — the same generation as a CLI
  subcommand, running the generator in-process (no child process, so
  sandboxes and CI that forbid spawned children with pipe stdio work too),
  with the cwd-relative resolution above and `--routes`/`--out` flags.

## 1.0.4

### Fixed

- **`useAction()` is now actually exported.** The README documented it, but the
  root barrel did not export it (`TS2305` for every consumer who tried).
  It is the programmatic route-action call with the same automatic
  invalidation as `useSubmitAction`, without the form state.
- **`useCacheSnapshot()` warns instead of silently returning an empty
  snapshot** when `<Router enableCacheSnapshot>` is not set (dev builds,
  once per session).

### Added

- README `Testing` section: `resetRouterState()` from
  `clear-safe-router/core` is the documented way to isolate tests (it does
  not reset `RouterEnv` or `routerConfig`).

## 1.0.3

### Added

- **Skill discovery channels.** The AI skill inside `node_modules` is invisible
  to skill runners, so the package now surfaces it: `bin/clear-safe-router.mjs`
  (`npx clear-safe-router skill` prints `SKILL.md`, `skill install` copies it
  into `.claude/skills/clear-safe-router/`, `--to` overrides the target), an
  AI-agents block at the top of the README, a one-line `postinstall` hint and
  a one-line hint on the Vite plugin's dev-server start. All hints are silent
  under `CI` or `CLEAR_ROUTER_NO_HINTS=1`.

### Changed

- The skill lives at the Agent Skills convention location `skills/<name>/`
  (was `src/skills/`), so external installers (`npx skills add owner/repo`)
  and the README path agree with the packaged layout.

## 1.0.2

### Fixed

- **Dev warnings were compiled off in the published bundle.** The adapter read
  `import.meta.env.DEV`, which this package's own lib build statically
  replaces with `false` — so `warnOnUnmatchedRoutes` and
  `warnOnHiddenChildren` were permanently off for every consumer, while the
  README claimed they are on in dev. Dev detection now uses the library
  convention `process.env.NODE_ENV !== 'production'`, which the consumer's
  own bundler replaces with the consumer's mode; a raw-ESM import without a
  bundler keeps the warnings off instead of crashing.
- `smoke-pack` now also fails the release when `dist` references
  `import.meta.env` — the check that would have caught the 1.0.1 defect.

### Fixed

- **Dev warnings were compiled off in the published bundle.** The adapter read
  `import.meta.env.DEV`, which this package's own lib build statically
  replaces with `false` — so `warnOnUnmatchedRoutes` and
  `warnOnHiddenChildren` were permanently off for every consumer, while the
  README claimed they are on in dev. Dev detection now uses the library
  convention `process.env.NODE_ENV !== 'production'`, which the consumer's
  own bundler replaces with the consumer's mode; a raw-ESM import without a
  bundler keeps the warnings off instead of crashing.
- `smoke-pack` now also fails the release when `dist` references
  `import.meta.env` — the check that would have caught the 1.0.1 defect.
- The invalidation miss dev warning now covers both kinds of a silently
  no-op `invalidate()`: an explicit target that matches no route at all
  (e.g. a typo — previously it returned without any report), and a cache-only
  target (a pattern, `force: false` or `staleOnly`) that matched no cached
  entries. Both report via `console.warn` under `warnOnUnmatchedRoutes`.

### Verified

- Chain dedup regression test added: one `invalidate(['/parent', '/parent/id'],
  { withChildren: true })` call re-runs the shared parent layout loader once,
  not per target (`tests/unit/invalidate.chain.test.tsx`).
- Playground: the animated icon wrapper (a `div`) no longer nests inside a
  `<p>` on the external-cache page (React dev warning).

## 1.0.0

### Changed

- **`setSearchParams` is a full navigation.** It now pushes a history entry and
  re-runs the route loader with the updated search params (previously it was a
  `replaceState`-based shallow update that kept the loader data in place).
  Loader data is cached per `pathname + search`, so revisiting a parameter
  combination renders from cache. Identical parameters are a no-op (no
  duplicate history entry). For a loader re-run without a history entry, use
  `useInvalidate()`. The blocker contract, guards, scroll handling and
  polling/GC re-arming are inherited from the standard navigation pipeline.
- **`invalidate()` revalidates the whole matched chain.** Each target now re-runs
  the loaders of every matched route (parent layouts first, then the leaf), not
  only the leaf — a layout loader has its own cache key and its data is part of
  the page. Consequence for consumers of the result array: one call returns one
  entry per revalidated route, so a parent and the leaf can share the same
  `path`. Look results up by route identity, not by `path` alone.
  `submitRouteAction` revalidates the same way (it invalidates its own path with
  `force: true`).
- **Same-turn invalidations share one loader run per cache key.** Chained
  `await invalidate()` calls, several calls in one handler, or a target list
  naming a parent and its child each produce a single refetch: later calls ride
  the first run's fresh result instead of deleting it and fetching again.
  Revalidation from a later turn (new user action, focus/online) refetches
  normally.
- **`defaultPrefetchStaleTime` / route-level `prefetchStaleTime` removed** in
  favor of the `externalCache` route flag (and the `defaultExternalCache` router
  prop): a flagged route's cache entry is written with `staleTime: 0` — the
  router cache never claims freshness, the loader re-runs on every navigation
  and the external data cache decides whether the network is hit. The flag is
  declared on a section route and inherited by children (a child can opt out
  with `false`). See the "External data cache" recipe in the README.
- **`RouteMatch.key` removed** (dead field: cache keys come from `routeKey`, not
  from matches) and the `location` argument of `matchRoutes()` is now ignored —
  both are source-level breaks for external core consumers, shipped before the
  1.0.0 API freeze.

### Added

- `externalCache?: boolean` route option and `defaultExternalCache?: boolean`
  router prop (see above).
- `keepPreviousData?: boolean` route option: while the loader for a new
  `pathname + search` key is pending, the value committed for the same route
  under the previous location stays on screen instead of the pending fallback
  (same element by construction, error views still replace it on failure). The
  playground's data-table demo is built on it.
- `beforeLoad` guard hooks receive the navigation's `AbortSignal`
  (`BeforeLoadArgs`); a superseded navigation aborts in-flight guard work.
- `RouterRuntime.prefetch(target, signal?)` — abortable prefetch; render/viewport
  prefetches abort on teardown/leave-of-viewport, hover remains best-effort.
- Loader cache keys canonicalize search params (name-then-value stable sort) and
  `isSameLocation` compares search canonically — reordered same-name params are
  the same location and share one cache entry.
- `invalidate()` canonicalizes its target (trailing slashes, duplicate segments).
- Hidden-children dev warning: `routerConfig.warnOnHiddenChildren` (the React
  adapter enables it from the bundler dev flag, like
  `warnOnUnmatchedRoutes`). A matched parent route whose component never
  renders `<Outlet />` silently hides every route below it — the warning names
  the parent id, the URL and the hidden child.
- Invalidation miss dev warning: a cache-only target (a pattern, `force: false`
  or `staleOnly`) that matched no cached routes reports it via
  `console.warn` under `warnOnUnmatchedRoutes` instead of silently doing
  nothing.
- `npm run smoke-pack` (also chained into `prepublishOnly`): packs the
  package, extracts the tarball and verifies that every `exports` target and
  every package-relative path referenced from dist code actually ships — the
  release check that would have caught the broken 0.1.8 tarball.
- Loader cache writes abort early when the caller's signal is already aborted.
- Polling catches `snapshot().data` up in place (same Map identity): the
  snapshot's data slice no longer diverges from the data store, and snapshot
  subscribers still do not re-render on polling ticks.

### Fixed

- **Packaging: the route generator is shipped in the tarball.** The Vite plugin
  spawns `scripts/generate-routes.mjs` from the package root, but the `files`
  allowlist did not include it — a freshly installed package failed on
  `npm run dev`/`build` with a missing-module error until the consumer vendored
  the generator manually.
- **Packaging: the phantom dependency is gone.**
  `@tanstack/react-table` sat in `dependencies` while only the playground uses
  it — every consumer installed ~120 kB the library never imports. It moved to
  `devDependencies`; the package has no runtime dependencies.
- `navigate(-1)` is now usable in synchronous (memory) environments: the
  `back()`/`forward()` env contract is documented — a traversal must end with an
  `onPopState` callback.
- A guard redirect chain exceeding the redirect limit surfaces as an explicit
  `RedirectLoopError` instead of a silent route error.
- `afterLoad` hooks receive the committed `location` (including `prevLocation`)
  and their failures log the route id.
- `beforeLoad` guards receive the same `location` shape as `afterLoad` (with
  `prevLocation`).
- `Link` no longer crashes the render tree on a missing route parameter — it
  degrades to a disabled anchor with a warning.
- Polling compares locations canonically (a search reorder is not a departure).
- An abort during a retry delay resolves quietly instead of polluting the error
  maps with the original loader error.
- A superseded or aborted loader flight no longer emits a spurious notification;
  GC deletes update the cache snapshot.
- Popstate suppression during a blocker revert is a queue: a second history move
  cannot swallow the wrong event.
- `useBlocker` ownership is fixed at mount order — a re-render of a non-owner
  blocker can no longer steal ownership from the real one.
- Dead props `defaultLoaderFallback`/`defaultErrorElement` removed (use
  `pendingFallback`/`errorFallback` on `<Router>`).
- `splitLocation` strips `#hash` from targets instead of matching it as a path
  segment.
- Vite plugin route-file detection normalizes Windows/posix path separators.
- `browserEnv` resets `--pg-transition-duration` after a view transition and
  falls back gracefully for legacy engines that reject `behavior: 'instant'`.
