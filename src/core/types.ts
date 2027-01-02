/**
 * Framework-free core types: locations, matching, caching, loaders, guards and
 * the imperative runtime API. Everything React-shaped (component, layout,
 * fallbacks, Link element props) lives in the adapter's `../types.ts`, which
 * extends `RouteLogicOptions` with view fields.
 */
import { LAZY_MARKER } from './constants';

/**
 * App-owned registry of route IDs. The router library never lists routes itself:
 * the app's generated route tree augments this interface, and every typed API
 * (Link `to`, `Route.useParams`, `Route.useLoaderData`, ...) derives its
 * literals from `keyof TypedRouterRouteMap`.
 */
// eslint-disable-next-line @typescript-eslint/no-empty-object-type -- intentionally empty: this interface exists only to be augmented by app-generated route trees
export interface TypedRouterRouteMap {}

export type SetStateFn<T> = {
  (action: T): void;
  (action: (prevState: T) => T): void;
};
export type Synchronizer = <T>(subscribe: (updater: () => void) => () => void, getSnapshot: () => T, getServerSnapshot?: () => T) => T;

export type RouteId = keyof TypedRouterRouteMap extends never ? string : keyof TypedRouterRouteMap & string;

/** What `SearchSchema.parse` receives: every query key with all of its values
 * — repeated keys arrive as arrays (`?brand=a&brand=b` → `['a','b']`),
 * single keys as strings. */
export type RawSearchParams = Record<string, string | string[]>;
/** What `SearchSchema.serialize` may write: anything `formatSearch` eats,
 * arrays included (each element becomes its own repeated key). */
export type WritableSearchValue = string | number | boolean | null | undefined | (string | number)[];
export type WritableSearch = Record<string, WritableSearchValue>;
/** Typed search contract for a route. `parse` turns the raw query into the
 * route's read type and MUST apply defaults (its return type is the
 * guaranteed-shape the components read); it throws on garbage — a route
 * error. `serialize` writes the read type back to the URL and MUST omit
 * defaults, so `?page=2` alone stays a clean URL. */
export type SearchSchema<Output = unknown> = {
  parse: (raw: RawSearchParams) => Output;
  serialize: (value: Output) => WritableSearch;
};
/** Existential shape for `validateSearch` on heterogeneous route options:
 * `parse` return is covariant (`unknown`) and `serialize` input is contravariant
 * (`never`), so any concrete `SearchSchema<Output>` is assignable without `any`. */
type ErasedSearchSchema = {
  parse: (raw: RawSearchParams) => unknown;
  serialize: (value: never) => WritableSearch;
};
/** Extracts a route's guaranteed-shape read type from its options: the schema's
 * `parse` return type when a schema is declared, the raw string record when it
 * is not. */
export type SearchOfOptions<Options> = Options extends {
  validateSearch: { parse: (...args: never[]) => infer Output };
}
  ? Awaited<Output>
  : SearchParams;

export type BlockerState = 'blocked' | 'unblocked' | 'charged';
export type SearchParams = Record<string, string>;
export type RouteStatus = 'idle' | 'pending' | 'active' | 'optimistic' | 'error';
export type Retry =
  | number
  | {
      count: number;
      delay?: number;
      /** Optional predicate to skip retrying specific failures (e.g. 401/403/404).
       * Returning false — or throwing — stops retrying immediately. Receives the
       * normalized Error and the 1-based failed attempt number. A route-level
       * retry that omits it inherits `defaultRetry`'s predicate. */
      shouldRetry?: (error: Error, attempt: number) => boolean;
    };
export type RouterLocation = { pathname: string; search: string; state?: unknown; key?: string; prevLocation?: { pathname: string; search: string } };
export type LoaderArgs<P extends Record<string, string> = Record<string, string>> = {
  params: P;
  search: SearchParams;
  /** Raw query accessor preserving repeated keys (e.g. `?tag=a&tag=b`):
   * `search` collapses duplicates to the last value, this keeps them all
   * via `getAll`. A fresh instance per call. */
  urlSearchParams: URLSearchParams;
  context: Record<string, unknown>;
  signal: AbortSignal;
  attempt: number;
  location: RouterLocation;
};
export type RedirectTarget = string | { pathname: string; search?: string | Record<string, string | number | boolean | null | undefined>; state?: unknown };
export type RouteHookArgs<P extends Record<string, string> = Record<string, string>> = Omit<LoaderArgs<P>, 'signal' | 'attempt'> & {
  redirect(to: RedirectTarget): Promise<void>;
  setContext(update: Record<string, unknown> | ((previous: Record<string, unknown>) => Record<string, unknown>)): void;
};
/** Guard args: like RouteHookArgs but carries the navigation's abort signal —
 * superseded when the next navigation starts, so in-flight guard work (an API
 * call) can cancel itself. Actions intentionally stay signal-less: no
 * navigation lifecycle. Prefetch guards receive the prefetch attempt's own
 * signal (viewport leave / render teardown aborts it). */
export type BeforeLoadArgs<P extends Record<string, string> = Record<string, string>> = Omit<LoaderArgs<P>, 'attempt'> & {
  redirect(to: RedirectTarget): Promise<void>;
  setContext(update: Record<string, unknown> | ((previous: Record<string, unknown>) => Record<string, unknown>)): void;
};
export type ScrollRestorationBehavior = 'auto' | 'smooth' | 'instant';
export type ScrollRestorationOption = boolean | string[];

/**
 * The data-and-behavior half of a route definition: loaders, guards, caching,
 * polling, scroll. View fields (component/layout/fallbacks) are added by the
 * adapter's `FileRouteOptions`; the core reads only this subset.
 */
export type RouteLogicOptions<P extends Record<string, string> = Record<string, string>> = {
  /** Typed search contract. The parse return type is what `Route.useSearch()`
   * and `Link`'s `search` prop derive their types from; the loader keeps
   * receiving the raw string record (parse your own object in the loader, like
   * TanStack does). A `parse` throw is a route error. */
  validateSearch?: ErasedSearchSchema;
  loader?: (args: LoaderArgs<P>) => unknown | Promise<unknown>;
  beforeLoad?: (args: BeforeLoadArgs<P>) => void | Promise<void>;
  afterLoad?: (args: Omit<RouteHookArgs<P>, 'redirect' | 'setContext'>) => void | Promise<void>;
  // The payload is declared `never` on purpose: function parameters are
  // checked contravariantly, so an action with a NARROWER payload
  // (`(data: { text: string }) => …`) stays assignable while the declared
  // shape stays call-compatible with any input. A `Record<string, unknown>`
  // payload here made every narrowly-typed action a type error — and the
  // error on the options object degraded inference for useSearch/useLoaderData
  // across the whole route (external-review finding).
  actions?: (args: Omit<RouteHookArgs<P>, 'redirect'>) => Record<string, (data: never) => unknown | Promise<unknown>>;
  staleTime?: number;
  /** Marks routes whose data is owned by an external cache (e.g. TanStack Query
   * passed via router context). The router cache then never claims freshness:
   * prefetch and navigation entries alike are always stale, so the loader
   * re-runs on every navigation and the external cache decides whether the
   * network is hit. Inherited by children; a child can opt out with `false`. */
  externalCache?: boolean;
  gcTime?: number;
  retry?: Retry;
  optimistic?: boolean;
  /** While pending, keep the previous loader data on screen instead of the
   * pending fallback. Applies only when the previous navigation committed data
   * for this same route (same element) — e.g. a search-param change on the
   * active route. A loader failure still replaces it with the error view. */
  keepPreviousData?: boolean;
  pollingInterval?: number;
  minLoaderDuration?: number;
  scrollRestoration?: ScrollRestorationOption;
  scrollRestorationBehavior?: ScrollRestorationBehavior;
};

/** Code-split marker shared with the generator and the adapter's `lazy()`. */
export type LazyModule = { readonly [LAZY_MARKER]: true; importFn: () => Promise<unknown> };

/** The core's view of a route node: identity, own path, children and logic options.
 * The index signature admits adapter view fields (component, layout, fallbacks)
 * without the core typing them. */
export type RouteNode = { id: string; options: RouteLogicOptions<never> & { [viewField: string]: unknown }; path: string; children: RouteNode[] };
/** Generic over the route node so the adapter can instantiate with its own
 * richer RouteNode (view fields + hooks) without casts at every call site. */
export type RouteMatch<R extends RouteNode = RouteNode> = { route: R; params: Record<string, string> };
export type LoaderState = { data: unknown; loaderError: Error | null; beforeLoadError: Error | null };
export type RouterSnapshot<R extends RouteNode = RouteNode> = { location: RouterLocation; status: RouteStatus; matches: RouteMatch<R>[]; data: Map<string, unknown>; errors: Map<string, Error> };

export type CacheReason = 'navigation' | 'prefetch' | 'invalidate' | 'polling';
export type CacheSnapshotEntry = {
  path: string;
  data: unknown;
  timestamp: number;
  staleTime: number | undefined;
  reason?: CacheReason;
  gcExpiresAt: number | undefined;
  gcDuration: number | undefined;
  isCached: boolean;
  isLoading: boolean;
};
export type CacheSnapshot = CacheSnapshotEntry[];
export type InvalidateResult = { path: string; data: unknown; error: Error | null };
export type InvalidateOptions = { withChildren?: boolean; force?: boolean; staleOnly?: boolean };
/** One entry of an `invalidate()` target list: a path, a typed route target,
 * a raw URL, or the global `{ all: true }`. The `never`-typed fields keep the
 * union's excess-property check strict — without them `{ all: true, to: '…' }`
 * would compile (each key exists in SOME member). */
export type InvalidateTargetEntry =
  | string
  | { to: RouteId; params?: Record<string, string>; toRaw?: never; all?: never }
  | { toRaw: string; to?: never; all?: never }
  | { all: true; to?: never; toRaw?: never };
/** Anything `invalidate` accepts: current route (undefined), a single entry,
 * or a mixed array. `{ all: true }` revalidates every cache entry (cache-only)
 * and is only meaningful as a whole-call target — never per-entry option. */
export type InvalidateTarget = InvalidateTargetEntry | InvalidateTargetEntry[];

/** The actions record a route declares (absent actions → never). */
type ActionsOf<Id> = Id extends keyof TypedRouterRouteMap
  ? TypedRouterRouteMap[Id & keyof TypedRouterRouteMap]['options'] extends { actions: (...args: never[]) => infer A }
    ? A
    : never
  : never;

/** Valid action names for a route: the keys of its declared actions record. */
export type ActionNames<Id> = ActionsOf<Id> extends never ? never : keyof ActionsOf<Id> & string;

/** The one handler for a validated (route, name) pair — indexing a conditional
 * type directly breaks TS's function-shape proof, so go through a handler
 * alias that narrows the record first. */
type ActionHandler<Id, Name> = ActionsOf<Id> extends Record<string, unknown>
  ? Name extends keyof ActionsOf<Id>
    ? ActionsOf<Id>[Name]
    : never
  : never;

/** The handler's payload: its first parameter; a no-parameter action takes no
 * input (`undefined`). */
export type ActionPayload<Id, Name extends ActionNames<Id>> =
  ActionHandler<Id, Name> extends (...args: infer P) => unknown
    ? P['length'] extends 0
      ? undefined
      : P[0]
    : never;

/** What a successful action run resolves to. */
export type ActionData<Id, Name extends ActionNames<Id>> =
  ActionHandler<Id, Name> extends (...args: never[]) => infer R ? Awaited<R> : never;

export type DefaultPrefetch = 'hover' | 'render' | 'viewport' | 'none' | 'auto';
export type NavigateOptions = { search?: string | Record<string, string | number | boolean | null | undefined>; state?: unknown; replace?: boolean };

type ParamForSegment<Segment extends string> = Segment extends '$' ? { _splat: string } : Segment extends `$${infer Name}` ? { [K in Name]: string } : Record<never, never>;
type ParamsFromSegments<Segments extends string> = Segments extends `${infer Head}/${infer Tail}` ? ParamForSegment<Head> & ParamsFromSegments<Tail> : ParamForSegment<Segments>;
export type ParamsFor<Id extends string> = ParamsFromSegments<Id extends `/${infer Rest}` ? Rest : Id>;
type NonRoot<Id> = Id extends '__root__' ? never : Id;
export type StrictParams<Id extends RouteId> = keyof ParamsFor<Id> extends never ? { params?: never } : { params: ParamsFor<Id> };
/** Explicit "does this route declare a schema" check. Deliberately NOT
 * `SearchOfOptions<…> extends SearchParams`: a schema whose Output is
 * structurally a string record must still be treated as a schema. */
export type HasSearchSchema<Options> = Options extends { validateSearch: ErasedSearchSchema } ? true : false;
/** What a caller may pass as `search` when navigating to `Id`. Without a
 * schema: permissive (anything `formatSearch` eats). With a schema: the
 * schema's Partial read type — wrong member types are compile errors —
 * intersected with `Record<string, unknown>` so free-form keys (`utm=…`)
 * and non-scalar typed values (which `serialize` knows how to encode) are
 * admitted; the write path carries unknown keys through untouched. The cost
 * of the index signature: a typo in a typed key is no longer an excess-
 * property error. A `string` is always accepted as the raw escape hatch. */
export type DestinationSearchInput<Id extends RouteId> =
  HasSearchSchema<Id extends keyof TypedRouterRouteMap ? TypedRouterRouteMap[Id & keyof TypedRouterRouteMap]['options'] : never> extends true
    ? string | (Partial<SearchOfOptions<Id extends keyof TypedRouterRouteMap ? TypedRouterRouteMap[Id & keyof TypedRouterRouteMap]['options'] : never>> & Record<string, unknown>)
    : string | Record<string, string | number | boolean | null | undefined>;
/** A mapped union (not a distributive conditional): every allowed `to` stays
 * a visible member, so a wrong-target error names all routes and the real
 * reason (missing param, excess param) instead of collapsing to one member. */
export type TypedDestination<Id extends RouteId = NonRoot<RouteId>> = {
  [K in Id]: { to: K } & StrictParams<K> & Omit<NavigateOptions, 'search'> & { search?: DestinationSearchInput<K> };
}[Id];

export type NavigateTarget =
  | TypedDestination
  | string
  | -1
  | ({ toRaw: string; to?: never; pathname?: never } & NavigateOptions)
  // A raw, already-resolved location — what `location.prevLocation` (and any
  // committed snapshot location) is. `search` is a formatted query string
  // (leading `?` optional); `state`/`replace` compose like other targets.
  | ({ pathname: string; search?: string; to?: never; toRaw?: never } & NavigateOptions);
export type RouterRuntime = {
  navigate(target: NavigateTarget): Promise<void>;
  invalidate(target?: InvalidateTarget, options?: InvalidateOptions): Promise<InvalidateResult[]>;
  prefetch(
    target:
      | string
      | { to: RouteId; params?: Record<string, string>; state?: unknown }
      | { toRaw: string; state?: unknown }
      | { pathname: string; search?: string; state?: unknown },
    signal?: AbortSignal,
  ): Promise<void>;
};
