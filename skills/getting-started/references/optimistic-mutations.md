# Optimistic mutations — gluing an external cache to router actions

The division of labor that keeps this from becoming a swamp: the **external
cache owns the facts** (storage, eviction, staleness), the **router owns the
navigation state machine** (guards, pending/optimistic transitions, scroll,
abort), and a mutation is one fact change plus "the screens that show it are
stale now". Recipes below assume TanStack Query; any cache with
read/write/invalidate primitives maps 1:1.

## Flag the section `externalCache: true`

```tsx
// routes/products/route.tsx — declared once, inherited by children
export const Route = createFileRoute('/products')({
	externalCache: true,
});
```

On flagged routes the router cache stores loader values but never claims
freshness: prefetch and navigation entries alike are always stale, so the
loader re-runs on every navigation and the external cache stays the single
freshness authority. No route `staleTime` (even `Infinity`) or global
`defaultStaleTime` can override that. For mixed apps flag **sections**, not
`defaultExternalCache` on `<Router>` — a global default would make router-cache
routes re-run their loaders on every navigation too.

## The five-step glue recipe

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

Why the order matters: the optimistic write goes into the external cache
(steps 1–2); the router action runs the side effect and its automatic route
invalidation re-runs the loader — which resolves through `queryClient.query()`
and serves the optimistic value instantly (step 3); the fact invalidation makes
the external cache refetch (step 4); a failure rolls the optimistic write back
(step 5). For multi-field mutations TanStack's
`useMutation({ mutationFn, onMutate, onError })` is the idiomatic shell for the
same steps — `onMutate` holds steps 1–2, `onError` step 5.

## Without an external cache (router cache only)

No TanStack needed: keep the optimistic value as **component-local override
state keyed by entity**, render `override[key] ?? loaderValue`, and let the
action's automatic invalidation confirm it:

```tsx
const { run, isPending } = useRouteActionState('setPriority');
const [override, setOverride] = useState<Record<string, string>>({});
const shown = override[invoice.id] ?? invoice.priority;
const change = async (next: string) => {
  setOverride(prev => ({ ...prev, [invoice.id]: next }));
  try {
    await run({ id: invoice.id, priority: next });
  } finally {
    // Success: run() resolves only after the action's automatic
    // invalidation has landed the refetched (confirmed) value, so dropping
    // the override reveals it. Failure: the loader value was never touched,
    // dropping the override is the rollback. Delete only this entity's key.
    setOverride(prev => {
      const { [invoice.id]: _dropped, ...rest } = prev;
      return rest;
    });
  }
};
```

Rules of this variant:

- **Per-key functional updates only.** Never replace the whole override map
  with a snapshot taken at click time — a second row's in-flight override
  would be lost when the first settles.
- **Disable the row's controls while its run is in flight** (`isPending` is
  per hook instance: one hook per row component, or track the pending id in
  the parent).
- **Overrides are screen-local.** Other screens do not flash the optimistic
  value; they converge when their own route is invalidated (automatic only
  for the current location's chain — list the others explicitly). Cross-screen
  optimistic needs a shared cache, which is the external-cache recipe above.
- The action still runs server-side if the component unmounts mid-flight;
  its automatic invalidation refreshes the cache regardless of the override.

## Rules that prevent the classic failures

- **Invalidate facts, not URLs.** `queryClient.invalidateQueries({ queryKey })`
  is usually the whole job: active subscriptions refetch immediately and the
  route snapshot catches up on the next navigation. Router `invalidate()` walks
  the router's own cache keys and cannot see external entries — call it only
  when you need the loader snapshot refreshed while staying on the page.
- **Mutations live in the external cache's primitives.** Router actions stay
  for view-level side effects; the optimistic write and the rollback are yours.
- **Rollback applies by key.** A failed rename of product 7 restores product
  7's entry — never a wholesale cache reset.
- **One in-flight mutation per entity.** Serialise per list item; two concurrent
  renames of the same item must not interleave snapshots.
- **A route action without an external cache** (plain router-cache routes):
  after a successful action the current location's chain is invalidated
  automatically (all cached search variants of its pathname); list other
  affected routes explicitly — see the invalidation recipe in
  [navigation and blocking](navigation-blocking-invalidation.md).

## What stops working on `externalCache` routes

Consequences of the external cache owning the data, not defects:

- `staleTime`, `gcTime`, `optimistic` still operate on the router's own copy of
  the loader value — they just no longer decide freshness. `optimistic` still
  renders the cached copy instantly while the loader revalidates — as fresh as
  the last loader run, not as the external cache.
- `pollingInterval` still re-runs the loader on schedule, but the refetch
  decision belongs to the external cache; TanStack's `refetchInterval` is the
  idiomatic polling there.
- `useCacheSnapshot()` doesn't see external entries; observability moves to
  TanStack Devtools.
- `resetRouterState()` doesn't clear the external cache — its lifecycle belongs
  to the app.

## Passing the client to loaders

`LoaderArgs.context` is intentionally loosely typed (`Record<string, unknown>`)
— wrap the lookup in a one-line helper that throws if the client is missing:

```ts
import { QueryClient } from '@tanstack/react-query';

export const getQueryClient = (context: Record<string, unknown>): QueryClient => {
  if (!(context.queryClient instanceof QueryClient)) {
    throw new Error('QueryClient is missing from router context — pass it via <Router context={{ queryClient }}>');
  }
  return context.queryClient;
};
```

A live demo lives in the playground: `/playground/cache/external/CLR`
(`playground/routes/playground/cache/external/$extId.tsx`,
`playground/pages/ExternalCachePage.tsx`).
