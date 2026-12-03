# Typed actions — design

Status: spike validated 2026-12 (type probe green). Target release: 1.3.0.
Source: external-review findings ×3 ("actions are the weakest area: payload
`Record<string, unknown>`, action name unchecked; narrow payload typing broke
route inference — TS2322 cascade").

## 0. Spike conclusion — no generator changes

The original assumption (extract action names via AST from route files) is
unnecessary. Two existing facts carry the full type fidelity already:

1. The registry stores `typeof Route` per id — the route module's own `Route`
   object, whose `options` member keeps the inferred literal
   (`createFileRoute` uses `<const Options>`).
2. Therefore `TypedRouterRouteMap[Id]['options']['actions']` is the route's
   exact actions record — names, narrow payloads, result types — at zero
   codegen cost. Proof: `tests/types/typed-actions.test.tsx` (all assertions
   hold; see §2).

Cost of the feature drops from "generator + registry schema + runtime" to
"library types + two hook signatures".

## 1. Core types (add to `src/core/types.ts`)

```ts
/** The actions record a route declares (absent actions → never). */
type ActionsOf<Id> = Id extends keyof TypedRouterRouteMap
  ? TypedRouterRouteMap[Id]['options'] extends { actions: (...args: never[]) => infer A }
    ? A
    : never
  : never;

type ActionNames<Id> = ActionsOf<Id> extends never ? never : keyof ActionsOf<Id> & string;

// Indexing a conditional type directly breaks TS's function-shape proof; go
// through a handler alias that narrows the record first.
type ActionHandler<Id, Name> = ActionsOf<Id> extends Record<string, unknown>
  ? Name extends keyof ActionsOf<Id> ? ActionsOf<Id>[Name] : never
  : never;

/** The handler's payload (its first parameter; a no-parameter action → `undefined`). */
type ActionPayload<Id, Name extends ActionNames<Id>> =
  ActionHandler<Id, Name> extends (...args: infer P) => unknown
    ? P['length'] extends 0 ? undefined : P[0]
    : never;

/** What a successful run resolves to. */
type ActionData<Id, Name extends ActionNames<Id>> =
  ActionHandler<Id, Name> extends (...args: never[]) => infer R ? Awaited<R> : never;
```

## 2. Typed signatures (route object and getRoute)

`FileRouteDefinition` and `RouteApi` gain (runtime implementation = the
existing global hook bodies, unchanged; only the signatures carry the types):

```ts
useAction<Name extends ActionNames<Id>>(name: Name):
  (input: ActionPayload<Id, Name>) => Promise<ActionData<Id, Name>>;

useActionState<Name extends ActionNames<Id>>(name: Name):
  { run(input: ActionPayload<Id, Name>): Promise<{ data: ActionData<Id, Name>; error: Error | null }>;
    isPending: boolean; data: ActionData<Id, Name> | undefined; error: Error | null };
```

- `useSubmitAction` keeps its callback/form shape; typing it over payload +
  `data` is a natural follow-up (same helpers) but not required for parity.
- `error` stays `Error | null` (normalized runtime error), not typed by the
  action's own error type — error channels are not part of the action
  contract.
- A route without `actions` gets `ActionNames<Id> = never` → **every** name is
  a compile error (probe-locked).
- A wrong payload shape on a valid name is a compile error (probe-locked).
- `ActionData` is the real awaited result (probe-locked), closing the
  "returns raw data" half of the reviewer's complaint at the type level.

## 3. Global hooks stay raw

`useAction` / `useActionState` (module-level) have no route identity, so they
cannot resolve a registry id — they keep the current
`Record<string, unknown>` signatures. JSDoc points at
`Route.useAction` / `getRoute(id).useActionState` as the typed entry points.
This mirrors the `useSearch` split: typed on the route object, raw globally.

## 4. Runtime invariant — actions live on the leaf

`submitRouteAction` resolves actions from the **leaf** route of the active
snapshot. Consequences, all deliberate:

- Typed `Route.useAction('x')` typechecks only against the route whose
  options declare `actions`. Declaring actions on a section and calling from
  a child compiles as "no actions" — matching the runtime (the child is the
  leaf; section actions are not visible to it). Same rule the loader contract
  already has (a route's loader is its own).
- Callers that need section-level actions use the raw global hooks today;
  if leaf-lookup ever changes, the types follow automatically (they read the
  same registry).

## 5. Rollout

1. Move the helper types from `tests/types/typed-actions.test.tsx` into
   `core/types.ts` (export `ActionsOf`, `ActionPayload`, `ActionData` — the
   probe then imports them instead of redefining).
2. Add the two signatures to `FileRouteDefinition` + `RouteApi` (`create.ts`
   passes through to the existing hook bodies).
3. Type-level probe stays as the public contract test (extend with
   `getRoute`-side cases).
4. Unit tests: runtime parity for the typed wrappers (same behavior as the
   global hooks: success data + invalidation, captured error, isPending).
5. README actions section: typed examples, "declare actions on the leaf
   route" note; skill reference update; CHANGELOG under 1.3.0 (Added).

## 6. Non-goals

- No payload validation at runtime (types are erased; the action handler
  itself owns validation).
- No typed error channels.
- No change to the bare global hooks' signatures (they are the escape hatch,
  same as `useSearchParams` for search).
