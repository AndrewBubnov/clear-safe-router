# Navigation, blocking, invalidation, actions

## useNavigate

```tsx
const navigate = useNavigate();
navigate('/users/42');                    // string ('-1' = history back)
navigate({ to: '/users', search: '?sort=asc' });   // search carries its leading '?'
navigate({ to: '/users/$userId', params: { userId: '42' } }); // typed, checked against the route tree
navigate({ to: '/users', replace: true });
navigate(-1);                             // browser back
```

`NavigateTarget` is typed against the generated route registry — an unknown
`to`/params shape fails at compile time. `search` carries its leading `?`
everywhere downstream (Location, cache keys). The navigate call resolves the
target through the same pipeline as a `<Link>` click: guards, loader, blockers.
Hash fragments are stripped from string targets (`navigate('/users/42#team')`
lands on `/users/42`); there is no hash mode.

## Blocking (useBlocker)

```tsx
const { state, proceed, reset } = useBlocker(({ location, nextLocation, context }) => dirty);
// state: 'unblocked' → 'charged' (armed) → 'blocked' (a navigation was intercepted)
```

The callback returns whether navigation should be blocked — re-evaluated after
every commit, so plain booleans work. When armed, the next navigation (links,
programmatic, browser Back) suspends; show a dialog on `state === 'blocked'`,
then `proceed()` to continue to the target or `reset()` to stay armed. Use for
dirty forms. The armed state is owned by the most recently mounted blocker
hook; when that hook unmounts, ownership transfers to the next most recently
mounted remaining hook (which re-evaluates and re-charges if still dirty), and
with no hook left the claim releases instead of staying stuck. Search-param
changes count as navigations and are blockable too.

## Invalidation (useInvalidate)

```tsx
const invalidate = useInvalidate();
await invalidate();                 // current route
await invalidate('/users');         // concrete path
await invalidate('/users/:id');     // pattern → every matching cache entry
await invalidate(['/a', '/b']);     // several targets
await invalidate(undefined, { withChildren: true }); // extend to nested routes
await invalidate(undefined, { staleOnly: true }); // revalidate only already-stale entries — fresh ones stay (the focus/online primitive)
await invalidate({ all: true }); // revalidate every cache entry — cache-only, for logout/locale/permission-style "the world changed" moments
```

Invalidation first re-checks the matched chain's `beforeLoad` guards and
`validateSearch` schemas (parent to leaf), then re-runs the loaders of the
whole chain the target URL matches (parent layouts first, then the leaf — a
layout loader has its own cache key). A guard/schema failure stays an error and
a redirect replaces the location, so retry via `invalidate()` never bypasses
authorization or query validation. The chain is matched at the target's own
URL: descendants of the target (the detail routes below an invalidated section)
are separate cache locations and are not included unless
`{ withChildren: true }` widens the target to every cached descendant URL.
Only results matching the currently active `pathname + search` update the
on-screen data.

Targets select cached entries by pathname. Concrete path targets with or
without a query string refresh every cached `pathname + search` variant of that
path: `invalidate('/users?tab=2')` refreshes all cached `/users` search variants
(and adds that exact target when forcing); the query is not a filter. Patterns
match all cached search variants of matching paths too. The target is
canonicalized (trailing slashes, duplicate segments). Invalidations issued in
the same turn (chained awaits, several calls in one handler, a parent and its
child listed together) share one loader run per cache key — beyond the loads
the route's own navigation performs. If a navigation to the target is already
in flight, invalidation joins that navigation flight instead of starting a
second loader run; in-flight prefetch/background flights are still awaited
before the forced refetch. Use for post-mutation refreshes. The split
to remember: the current location's chain is invalidated automatically after an
action — related routes are manual. `submitRouteAction` invalidates the current
pathname + search with `force: true` (so all cached search variants of that
pathname refresh). `useSubmitAction` adds dependent invalidations
automatically.

### Recipe: a mutation in a child route — refresh the parent and its siblings

A mutation on a detail route usually changes what its section shows. Calling
`invalidate()` with no target re-runs the chain of the CURRENT location —
the section layout loader and the detail the user is on. The sibling detail
URLs the user can navigate back to are separate cache locations;
`{ withChildren: true }` covers them in one call:

```tsx
// routes/clients/$clientId.tsx — the rename action
actions: ({ params }) => ({
  rename: async (name: string) => {
    await api.renameClient(params.clientId, name);
    // the section, the list and every cached detail — one call
    await invalidate('/clients', { withChildren: true });
  },
}),
```

### Recipe: after a mutation, refresh every affected screen

One mutation usually makes several screens stale: the list, the detail, any
counters/badges derived from the same data. The cache is keyed by
**route + search**, not by entity, so "facts live on this URL" — and each
affected route is invalidated by its own URL. One place, whole procedure:

```tsx
import { invalidate } from 'clear-safe-router/core';

// routes/projects/$projectId.tsx — the rename action
actions: ({ params }) => ({
  rename: async (name: string) => {
    await api.renameProject(params.projectId, name);   // 1. the mutation itself
    await invalidate(['/projects']);                    // 2. list screen
    await invalidate(`/projects/${params.projectId}`);  // 3. detail screen — auto anyway: current location chain
    await invalidate('/dashboard');                     // 4. anywhere aggregates are shown
  },
}),
```

Rules that keep this from sprawling:

- **The current location is invalidated automatically** (step 3 is a no-op
  here, listed for completeness) — list only the OTHER routes.
- **List routes, not entities.** `/projects/:id` as a pattern invalidates
  every cached detail; `/projects` refreshes the list at every cached search
  variant (target selection is by pathname, not by the query in the target).
  Search combinations remain separate cache entries for rendering, but a
  concrete pathname invalidation refreshes all of them.
- **Chain them in one handler** — coalesced into one loader run per cache key,
  so N screens cost one fetch each, not one fetch per `invalidate` call.
- **Verify by navigation, not by trust**: after the action, SPA-navigate to
  each linked screen and confirm its loader re-ran — that is the whole
  regression suite for this recipe.

## Prefetch

Router prop `defaultPrefetch: 'hover' | 'render' | 'viewport' | 'none' | 'auto'`
(default `'hover'`; device-aware `'auto'` resolves to viewport on touch,
hover on desktop). `<Link>` options: `prefetch`
(per-link override), `hoverPrefetchDelay` (ms, default 150; `0` prefetches
immediately). `target` and `download` are forwarded to the rendered anchor;
SPA navigation is skipped for non-`_self` targets and downloads, as with a
plain anchor.
Concurrency: 4 desktop / 2 touch. A prefetch is never a superseder: it rides an
already running flight for the same key and never aborts it — safe to hover
aggressively. A navigation to a target with an in-flight prefetch adopts that
flight and waits for the same loader run; aborting the prefetch attempt after
adoption no longer cancels the navigation.
Programmatic warmup (non-`<Link>` triggers: table rows, cards, dropdown items,
idle warmup of the likely next screen): `const prefetch = usePrefetch()` —
`prefetch({ to, params })` on a custom hover or inside a `requestIdleCallback`;
same guards, loader data and the lazy chunk in one flight. Route guards can veto prefetching (`beforeLoad` receives the
prefetch attempt's own signal).

**In tests, prefetch can eat one-shot failures.** A hover/render prefetch
may consume a mock's one-shot failure (`failureMode=next`-style switches)
before the scenario's own request runs, flipping the outcome. When a case
asserts failure order or consumption, disable prefetch for that case —
`<Router defaultPrefetch="none">` or per-link `prefetch="none"` — or drain
it by clearing mock call counters after the initial render settles.

## Actions (mutations)

```tsx
// Route options
actions: ({ params, context, setContext }) => ({
	saveNote: async data => { ... },
}),
// Component — one hook per action
const { submit, isSubmitting, data, error } = useSubmitAction('saveNote', {
	onSuccess, onError, autoReset,
});
await submit(payload); // runs the action, then invalidates affected cache
```

Actions are route-owned mutations; after a successful action the current
location's route chain is invalidated with `force: true` (every cached search
variant of the current pathname refreshes) so the UI reflects the mutation
without manual refreshes. `useSubmitAction` state mirrors the **latest**
attempt only — a slow earlier submit finishing late does not overwrite a
faster later one's data/error or pending flag (each caller still receives its
own outcome). While a call (including its automatic invalidation) is still in
flight, submitting the same route id, starting location, action name and
canonical input shares that call; different input or a call after settlement
runs again. Inputs that cannot be safely canonicalized (functions, symbols,
cycles, non-plain objects) are never deduplicated. `onSuccess`/`onError` run
after the action has settled, outside its error handling: exceptions they
throw are logged, never misreported as action errors.

The global hooks (`useAction`, `useRouteActionState`, `useSubmitAction`) are
name-agnostic and resolve the current **leaf** route. Route-object methods
(`Route.useAction`, `Route.useActionState`) and `getRoute(id).useAction` /
`useActionState` are bound to that route id and resolve its match in the
active chain — a parent layout's action stays callable while a child is active,
while a route outside the active chain has no match and throws.

Programmatic (non-form) mutations use `useRouteActionState(name)` from
`clear-safe-router` — `{ run, isPending, data, error }`, same latest-attempt
mirroring, and `run()` resolves to `{ data, error }` instead of throwing.
Import it from the package root under that name (before 1.3.11 the global
hook shared React 19's `useActionState` name — do not import it from
`react`). The route object's `Route.useActionState(name)` method keeps its
name — as an object member it never collided.

## Scroll restoration

Route option `scrollRestoration: true` (window) or an array of container ids
(`'feed'`, `'gallery'`). The deepest matched route that declares it wins (an
explicit `false` on a child mutes a parent), so a layout option covers all of
its children including sibling-to-sibling navigations. Router prop
`defaultScrollRestorationBehavior: 'auto' | 'smooth' | 'instant'`. Paired with
browser history so Back restores the scroll position of the previous entry; the
`useRestoreScroll()` hook is available for manual triggers.

## View transitions (adapter extra)

`isAnimated` on `<Router>` wraps navigations in a `document.startViewTransition`
when the env provides one. Name your own wrapper (e.g.
`viewTransitionName: 'page'`) and set the duration in CSS via
`::view-transition-group(page)`. If the update callback never fires, navigation
commits after a 1-second fallback timeout; a late or repeated callback is
ignored.

## Guardrails

- **Don't list the current route in a manual `invalidate([...])`.** The current
  location's chain is invalidated automatically after an action; listing it
  again produces a duplicate loader run — and under `failureMode`-style retry
  semantics a second request can consume a scheduled failure and make a rollback
  look broken. List only OTHER affected routes.
- **The cache is keyed by route + search, not by entity.** After a mutation,
  a task list, a project card and a dashboard that read the same fact will NOT
  update on their own — invalidate each affected route and verify the
  transition to every linked screen.
- **Rollback applies by the mutation's own key.** Remove/restore the specific
  item (functional update), never reset the whole optimistic structure — one
  failing row must not discard the optimistic state of the others.
- **One in-flight mutation per entity.** Items are blocked while their request
  is in flight; allowing parallel mutations needs per-entity pending state and
  a deterministic rollback order — don't hide that in a shared hook early.
- **Test failure→retry→data, not just one failure.** Retry re-checks guards and
  schema validation, clears the error AND refetches: verify the full cycle
  (error UI → retry → data loaded, section layout stays mounted) and repeat the
  sequence (success → failure → success) for one-shot failure modes.
- **Verify with direct URLs and Back.** The checklist: `/definitely-not-a-route`
  → 404 inside the shell; a redirect target → lands correctly; browser Back
  within `staleTime` → cached data; console clean of errors.
