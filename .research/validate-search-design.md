# Design spike: `validateSearch` (target 1.1.0)

Input for the design: the compare-routers experiment (journals + report), where
TanStack's search schema scored TypeScript 10 vs our 8, and the single gap was
search typing. This document fixes the API shape and the semantic decisions
before any code. Nothing here is implemented yet.

## 0. Where we are today

- `loader` receives `search: Record<string, string>` (raw `URLSearchParams`).
- `Route.useSearch()` / `getRoute().useSearch()` return `SearchParams` — the
  type is hardcoded in `FileRouteDefinition` (`src/types.ts:70,78`) and
  `src/route/create.ts` (`useSearch: () => useRouteData(id).search`).
- `Link`'s `search` prop is `string | Record<string, string | number | boolean
  | null | undefined>` — not tied to the target route (`src/link.tsx:15`).
- `setSearchParams` works on `URLSearchParams` (string world).
- Consumers hand-parse (`parseTaskFilters(search)`) — TypeScript checks their
  function, never the route contract.
- Cache key: `routeId|/ownPath+canonicalSearch` — raw strings, and it stays
  that way (see D6).

## 1. API shape (proposal; signatures as implemented — see §0 for revisions)

```tsx
export const Route = createFileRoute('/tasks/')({
  validateSearch: {
    // URL -> typed object. MUST apply defaults: its return type is the
    // guaranteed-shape read type. Repeated keys arrive as arrays
    // (?brand=a&brand=b -> ['a', 'b']). Throw on garbage — the route errors.
    parse: (raw: Record<string, string | string[]>): TaskFilters => parseTaskFilters(raw),
    // typed object -> URL. MUST omit defaults (so "?page=2" alone is a clean
    // URL). Arrays serialize back as repeated keys.
    serialize: (value: TaskFilters): Record<string, string | number | boolean | null | undefined | (string | number)[]> => toSearchParams(value),
  },
  loader: ({ search }) => loadTasks(search), // search stays Record<string, string> (D1)
});
```

Why an object with two functions, not a single bidirectional function:
parse and serialize are genuinely different algorithms (defaults applied on
parse, omitted on serialize) and the experiment app already has exactly these
two functions. A single function (TanStack style) returns a Partial and makes
the router infer defaults — that is where the "search required in every Link"
trap came from.

Alternative kept on the table: bare function shorthand
`validateSearch: (raw) => TaskFilters` where serialize is derived by running
parse with defaults removed — rejected for v1: deriving serialization by
re-parse is lossy for non-round-trippable schemas (arrays, sort order).

## 2. The two-types rule (the lesson from the Partial<TaskFilters> trap)

| Read side | Write side |
| --- | --- |
| `Route.useSearch(): TaskFilters` (complete; defaults applied) | `Link search?: Partial<TaskFilters>` (partial; what you want to change) |
| `loader.search: TaskFilters` | `setSearch(partial)` merges over the current parsed value |
| `getRoute('/tasks/$taskId').useSearch(): TaskFilters` | `navigate({ to, search: Partial })` |

Types:

```ts
// src/types.ts (React layer)
type SearchOf<Options> = Options extends { validateSearch: { parse: (...args: never[]) => infer Out } }
  ? Awaited<Out> extends never ? SearchParams : Out
  : SearchParams;
type SearchInputOf<Options> = SearchOf<Options> extends infer Out
  ? Partial<Out> : never;
```

`FileRouteDefinition` changes `useSearch(): SearchParams` →
`useSearch(): SearchOf<Options>`; `createFileRoute` already receives `Options`
as `const` — zero codegen changes: the registry augmentation
(`routeTree.gen.ts` stores `typeof rN`) flows the schema type automatically,
exactly like loader data does today. `getRoute<Id>` needs the registry-mapped
variant (`LoaderDataFor`-style conditional over `TypedRouterRouteMap`).

Link's `search` prop for a known `to` (as implemented):
`string | (Partial<SearchFor<To>> & Record<string, unknown>)` — the index-
signature member keeps the free-form escape hatch (and `toRaw` stays fully
raw); wrong typed members stay compile errors, unknown keys ride through the
write path untouched (§0).
The Link props restructure that makes these types produce readable errors is
part of this release (§5).

## 3. Semantic decisions (each with a recommendation)

## 0. Implementation revisions (1.1.0)

- **Arrays are in.** §1's `parse` signature is `Record<string, string | string[]>`
  (repeated keys arrive as arrays) and `serialize` may emit arrays (written
  back as repeated keys). §6's first non-goal is superseded: multi-value
  round-trip was required when the search-page demo moved to a schema
  (`brand` checkboxes), and shaping the contract before publication avoids a
  1.2.x signature break. Loader/hook args stay collapsed
  `Record<string, string>`.
- **Keys the schema does not read pass through untouched** (setSearch keeps
  the rest of the current URL — utm, sibling-route params; Link/navigate keep
  free-form keys passed alongside typed ones). The schema owns the keys it
  parses; this softens D4's silent-loss concern without cross-route
  composition.
- `Link`/`navigate` canonicalize typed search through the target route's
  `serialize` (see the "canonical write path" contract) — §2's Link
  replace-semantics now hold for identity AND non-identity serializers.

### D1 (revised after the inference probe). The loader keeps raw search

Probe (`.research/probe/inference.ts`): TypeScript does not collect inference
candidates from a function property's RETURN type, so a sibling `validateSearch`
cannot type `loader.search` inside the same options literal — the generic
falls back to its default and the parse body fails to check. This matches
TanStack's actual DX: their loaders also parse manually (visible in the
experiment's own TanStack app: `loader: ({ deps: { search } }) =>
fetchTasks(toApiFilter(parseTaskFilters(search)))`).

Consequences:

- **The loader keeps `search: Record<string, string>` — zero breaking
  change, exact TanStack parity.** The typed parsed object is delivered where
  reads are typed anyway: `Route.useSearch()` and `getRoute().useSearch()`.
- The parse still runs on the commit path (loader phase, per matched route
  with a schema — even on a fresh cache hit) so a throwing schema surfaces as
  a route error (D5) for every navigation, not only at render.
- `useRouteData().search` renders the parsed value (try/catch fallback to raw
  for loaderless routes with a throwing schema — the commit path already
  committed the route error, so `errorFallback` shows first).

This is also the reason the feature does not need to break anything, which
softens the 1.1.0 framing: it is additive.

### D2. Cache keys stay raw and canonical
`routeKey` unchanged. The schema types the CONTENT, not the identity; two URLs
that parse to the same object stay two cache entries (same as TanStack's
loaderDeps distinction). Prevents `?status=done` vs `?status=done&page=1`
from arguing about identity, and keeps `keepPreviousData`, prefetch, GC,
invalidation untouched — they all key on the raw URL.

### D3. Merge semantics for partial writes
`setSearch({ page: 2 })` → `merged = { ...currentParsed, ...partial }` →
`serialize(merged)` → full navigation (matches our established
"setSearchParams is a full navigation" contract). Omitting defaults in
`serialize` keeps the URL minimal; a set-back-to-default REMOVES the key.
Recommendation: merge over the current parsed value (not over defaults) —
matches TanStack and user intuition for filter pages.

### D4. Multiple schema sources in one chain — per route, no composition (v1)
Each route may declare at most one schema; a parent section's schema does NOT
combine into children. Rationale: our route options already have one inherited
flag (`externalCache`) done via explicit inheritance; composing search schemas
across a matched chain (TanStack style) introduces ordering and
conflict-resolution semantics that deserve their own design round. The
non-schema case stays exactly as today. Document that section-level state
belongs in params or context, not in a composed search schema.

### D5. Schema failure = route error
`parse` throwing is a route error (routed to `errorFallback`, same channel as
loader errors, surfaces in `useErrors()`). Rationale: `?page=abc` is the
route's contract being violated, not a crash. No separate notFound-style
variant in v1.

### D6. What does NOT change
Cache model, prefetch, blockers, polling, scroll, `setSearchParams`'s full
navigation contract, `toRaw`, the `notFound` flow, the plugin/generator, and
the registry mechanism (it picks up the types for free).

## 4. Implementation sketch (order of work)

1. `src/core/types.ts`: `SearchSchema` type on `RouteNode.options`;
   `runLoader`/loader-args plumbing (`search` parsed + `searchRaw`).
2. `src/core/navigate.ts`: parse at data-commit; on throw → route error map
   (same as loader errors), skip the loader.
3. `src/types.ts` + `src/route/create.ts`: `SearchOf`/`SearchInputOf`
   inference; `FileRouteDefinition.useSearch`, `RouteApi` registry variant.
4. `src/link.tsx`: generic `Link<To>` (§5 L1/L2) + typed `search` member
   (`SearchInputFor<To>`), anchor-attribute intersection restructured so
   failures name their own property.
5. `setSearchParams`/new `setSearch`: merge + serialize path.
6. Playground: the Search page gets a schema; the data-table demo keeps its
   manual parser as the "no schema" example.
7. Tests: headless core (parse/serialize/error/merge, node env), React
   (useSearch typing compile probes in `tests/types/`), e2e filters scenario.

## 5. Link ergonomics — same surface, same release (added from the review agent's findings)

The reviewer's DX breakdown isolated three `Link` failure modes. All three
live in `LinkProps`, the same surface D2 touches, so they ship together:

### L1. Type errors show one union member instead of the whole route list

```
Type '"/missing-page"' is not assignable to type '"/tasks/$taskId"'.
```

A single member (and not the closest one) leaves the developer guessing what
routes exist. Fix: make `Link` generic over the target id and keep the target
type a plain union of ids, so TS prints the whole union — the same message
shape TanStack produces.

### L2. The error names the wrong reason

Extra `params` on a parameterless route reports `Property 'to' does not exist`
— the props object is an intersection of branches (`AnchorHTMLAttributes & …
& NavigateOptions`), TS reports the last failing branch, and the message is a
false trail plus two lines of type noise. Fix: restructure `LinkProps` as one
interface keyed by the generic id —

```ts
const Link = <To extends RouteId>(props: LinkProps<To>) => …
// LinkProps<To>: { to?: To; params?: ParamsFor<To>; search?: SearchInputFor<To> … }
```

— so a wrong member fails on its own property (`params` → excess/assignability
error pointing at `params`), and the anchor-attribute intersection stops
participating in the failure. Inference of `To` comes from the `to` prop.

### L3. The silent mismatch: Link allows numbers, loader receives strings

`search={{ page: 1 }}` compiles today; the loader then reads `"1"`. For
schema routes this disappears entirely — D2's `SearchInputFor<To>` is
`Partial<TaskFilters>` with typed members. For schema-less routes the
permissive `Record<string, string | number | boolean | null | undefined>`
stays (breaking every non-schema app's numbers would be a major-version
matter), documented as the reason to declare a schema.

## 6. Explicit non-goals (v1)

- Array/object search-param serialization beyond what `serialize` returns
  (strings in, strings out — richer encodings stay app-side).
- Cross-route search composition (see D4).
- `searchMiddleware` (TanStack concept) — merge semantics cover the common
  case.
- Non-schema `Link.search` strictness (L3 above: documented, not tightened).

## 6. Success criteria (from the experiment)

- The agent's scenario F (filters in URL) compiles with zero manual parsing in
  the route file; negative probes: `?page=abc` → typed route error, wrong key
  in `Link search` → compile error pointing at the member.
- Cache/request counts unchanged vs today for the same app (schema is pure
  typing + parse; no extra loader runs — verified against the same journal
  methodology).
- No schema → no behavior change (byte-identical loader args types).
