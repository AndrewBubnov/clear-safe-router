/**
 * React adapter types. The framework-free kernel types live in `./core/types`;
 * this file re-exports them and adds the view layer: route component/layout/
 * fallback fields, `Link` element props and the `Router` props.
 */
import type { AnchorHTMLAttributes, ComponentType, CSSProperties, MouseEventHandler, ReactElement, ReactNode, Ref } from 'react';
import {
  type DefaultPrefetch,
  type NavigateOptions,
  type ParamsFor,
  type Retry,
  type RouteId,
  type RouteLogicOptions,
  type RouteMatch as CoreRouteMatch,
  type SearchParams,
  type RouteStatus,
  type RouterSnapshot as CoreRouterSnapshot,
  type ScrollRestorationBehavior,
  type DestinationSearchInput,
  type SearchOfOptions,
  type StrictParams,
  type InvalidateOptions,
  type InvalidateResult,
  type InvalidateTarget,
  type ActionNames,
  type ActionPayload,
  type ActionData,
  type TypedRouterRouteMap,
} from './core/types';
import { LAZY_MARKER } from './core/constants';
import type { RouterEnv } from './core/env';

export type { RouterEnv };

export type {
  BlockerState,
  CacheReason,
  CacheSnapshot,
  CacheSnapshotEntry,
  DefaultPrefetch,
  InvalidateOptions,
  InvalidateResult,
  InvalidateTarget,
  InvalidateTargetEntry,
  LoaderArgs,
  LazyModule,
  NavigateOptions,
  NavigateTarget,
  ParamsFor,
  RedirectTarget,
  Retry,
  RouteHookArgs,
  RouteId,
  RouteLogicOptions,
  RouteStatus,
  RouterLocation,
  RouterRuntime,
  ScrollRestorationBehavior,
  ScrollRestorationOption,
  SearchParams,
  SearchSchema,
  SearchOfOptions,
  SetStateFn,
  Synchronizer,
  TypedDestination,
  TypedRouterRouteMap,
} from './core/types';

export type LazyComponent = { readonly [LAZY_MARKER]: true; importFn: () => Promise<{ default: ComponentType }> };

/** The bare (no trailing slash) spelling of every trailing-slash index
 * route id in the registry — accepted alongside the canonical id by
 * `getRoute`, mirroring the runtime canonicalization. The root index `/`
 * has no bare form. */
export type BareIndexRouteId = {
  [K in RouteId]: K extends `${infer Base}/` ? (Base extends '' ? never : Base) : never;
}[RouteId];
/** The canonical id behind an accepted `getRoute` input: exact ids map to
 * themselves, bare index spellings map to their trailing-slash id. */
export type CanonicalRouteId<I> = I extends RouteId
  ? I
  : I extends string
    ? (`${I}/` extends RouteId ? `${I}/` : never)
    : never;
/** Arguments for a route's dynamic `title`: the matched params, the raw
 * (collapsed) search record like loader args, and the router context. */
export type RouteTitleArgs<P extends Record<string, string> = Record<string, string>> = {
  params: P;
  search: SearchParams;
  urlSearchParams: URLSearchParams;
  context: Record<string, unknown>;
};
/** Props every error fallback receives: the failure, plus a ready retry —
 * `invalidate` revalidates the current route (no-arg form), the same call a
 * retry button would otherwise have to assemble via `useInvalidate()`. */
export type ErrorFallbackProps = {
  error: Error;
  invalidate: () => Promise<InvalidateResult[]>;
};
/** The full route options a route file may declare: kernel logic + view fields. */
export type FileRouteOptions<P extends Record<string, string> = Record<string, string>> = RouteLogicOptions<P> & {
  component?: ComponentType | LazyComponent;
  layout?: ComponentType<{ children: ReactNode }>;
  pendingFallback?: ReactNode;
  errorFallback?: ComponentType<ErrorFallbackProps> | LazyComponent;
  /** Document title for this route, applied on successful navigation commits.
   * The deepest matched route declaring one wins; a function receives the
   * match params, raw search and router context. */
  title?: string | ((args: RouteTitleArgs<P>) => string);
};
/** The route's guaranteed-shape search read type: the schema's `parse` return
 * when the route declares `validateSearch`, the raw string record otherwise. */
export type SearchFor<Options> = SearchOfOptions<Options>;
/** What a caller may PASS for a route's search: only the members it wants to
 * change — the router merges over the current parsed value and applies the
 * schema's defaults. */
export type SearchInputFor<Options> = Partial<SearchFor<Options>>;
export type SearchForId<Id extends RouteId = RouteId> = SearchOfOptions<
  Id extends keyof TypedRouterRouteMap ? TypedRouterRouteMap[Id & keyof TypedRouterRouteMap]['options'] : never
>;
export type SearchInputForId<Id extends RouteId = RouteId> = Partial<SearchForId<Id>>;
export type LoaderDataFor<Id> = Id extends keyof TypedRouterRouteMap
  ? TypedRouterRouteMap[Id & keyof TypedRouterRouteMap] extends { options: infer Options } ? Options extends { loader: (...args: never[]) => infer Data } ? Awaited<Data> : unknown : unknown
  : unknown;
export type FileRouteDefinition<Id extends RouteId = RouteId, Options extends FileRouteOptions<ParamsFor<Id>> = FileRouteOptions<ParamsFor<Id>>> = {
  id: Id;
  options: Options;
  useParams(): ParamsFor<Id>;
  /** The parsed, defaults-applied search when the route declares
   * `validateSearch`; the raw string record otherwise. */
  useSearch(): SearchFor<Options>;
  /** Merges the partial over the CURRENT parsed value, serializes via the
   * schema (defaults omitted) and navigates (a full navigation, like
   * `setSearchParams`). */
  setSearch(input: Partial<SearchFor<Options>> | ((prev: SearchFor<Options>) => Partial<SearchFor<Options>>)): void;
  /** Revalidates this route's cached data — the same `invalidate` the global
   * hook returns, bound to nothing (target is yours to choose). */
  invalidate(target?: InvalidateTarget, options?: InvalidateOptions): Promise<InvalidateResult[]>;
  /** The same invalidation function in the hook shape, mirroring the global
   * `useInvalidate` — call sites that prefer `Route.use*()` style get the
   * identical `invalidate`. */
  useInvalidate(): (target?: InvalidateTarget, options?: InvalidateOptions) => Promise<InvalidateResult[]>;
  /** Runs this route's action by name — the name and the payload are typed
   * from the route's own `actions` declaration. Throws on failure; for a
   * stateful variant use `useActionState`. */
  useAction<Name extends ActionNames<Id>>(name: Name): (input: ActionPayload<Id, Name>) => Promise<ActionData<Id, Name>>;
  /** The stateful typed action: `run` never throws (the outcome lands in
   * `data`/`error`), `isPending` mirrors the in-flight attempt. Same contract
   * as the global `useRouteActionState`, typed by this route's declaration. */
  useActionState<Name extends ActionNames<Id>>(name: Name): {
    run(input: ActionPayload<Id, Name>): Promise<{ data: ActionData<Id, Name>; error: Error | null }>;
    isPending: boolean;
    data: ActionData<Id, Name> | undefined;
    error: Error | null;
  };
  useLoaderData<T = Options extends { loader: (...args: never[]) => infer Data } ? Awaited<Data> : unknown>(): T;
  useRouteStatus(): RouteStatus;
  useErrors(): { loaderError: Error | null; beforeLoadError: Error | null };
  /** The imperative, NON-hook read of this route's current state — safe in
   * event handlers and any code outside React render (the `use*` methods
   * above are real hooks and crash there). `undefined` when the route is
   * not in the active chain. */
  read(): {
    params: ParamsFor<Id>;
    search: SearchFor<Options>;
    data: Options extends { loader: (...args: never[]) => infer Data } ? Awaited<Data> : unknown;
    status: RouteStatus;
    error: Error | undefined;
    loaderError: Error | null;
    beforeLoadError: Error | null;
  } | undefined;
};
export type RouteApi<Id extends RouteId = RouteId> = {
  id: Id;
  useParams(): ParamsFor<Id>;
  useSearch(): SearchForId<Id>;
  setSearch(input: SearchInputForId<Id> | ((prev: SearchForId<Id>) => SearchInputForId<Id>)): void;
  invalidate(target?: InvalidateTarget, options?: InvalidateOptions): Promise<InvalidateResult[]>;
  /** The same invalidation function in the hook shape, mirroring the global
   * `useInvalidate` — call sites that prefer `Route.use*()` style get the
   * identical `invalidate`. */
  useInvalidate(): (target?: InvalidateTarget, options?: InvalidateOptions) => Promise<InvalidateResult[]>;
  /** Runs the route's action by name — typed from the registry. Throws on
   * failure; for a stateful variant use `useActionState`. */
  useAction<Name extends ActionNames<Id>>(name: Name): (input: ActionPayload<Id, Name>) => Promise<ActionData<Id, Name>>;
  /** The stateful typed action: `run` never throws, `isPending` mirrors the
   * in-flight attempt — typed by this route's `actions` declaration. */
  useActionState<Name extends ActionNames<Id>>(name: Name): {
    run(input: ActionPayload<Id, Name>): Promise<{ data: ActionData<Id, Name>; error: Error | null }>;
    isPending: boolean;
    data: ActionData<Id, Name> | undefined;
    error: Error | null;
  };
  useLoaderData<T = LoaderDataFor<Id>>(): T;
  useRouteStatus(): RouteStatus;
  useErrors(): { loaderError: Error | null; beforeLoadError: Error | null };
  /** The imperative, NON-hook read of this route's current state — safe in
   * event handlers, callbacks and any code outside React render (the `use*`
   * methods above are real hooks and crash there). `undefined` when the
   * route is not in the active chain. */
  read(): {
    params: ParamsFor<Id>;
    search: SearchForId<Id>;
    data: LoaderDataFor<Id>;
    status: RouteStatus;
    error: Error | undefined;
    loaderError: Error | null;
    beforeLoadError: Error | null;
  } | undefined;
};
// The tree constraint is permissive on purpose: a concrete definition's
// `useSearch` is as typed as its schema, so the structural node type only
// promises "something readable/writable", not the exact shape.
export type RouteNode = Omit<FileRouteDefinition, 'options' | 'useSearch' | 'setSearch' | 'read'> & {
  // Contravariant param erasure: every route's `FileRouteOptions<ParamsFor<Id>>`
  // is assignable here without leaking `any` (callers reading `RouteNode` cannot
  // invoke param-typed hooks with unvalidated params).
  options: FileRouteOptions<never>;
  path: string;
  children: RouteNode[];
  useSearch(): unknown;
  // Contravariant erasure: `prev` is `never` so every route's typed functional
  // updater stays assignable here (the public signatures on FileRouteDefinition
  // and RouteApi carry the precise schema types).
  setSearch(input: Record<string, unknown> | ((prev: never) => Record<string, unknown>)): void;
  /** Permissive read: concrete nodes return schema-typed search/data, the
   * structural node type only promises the shape (same policy as the
   * permissive `useSearch` above). */
  read(): {
    params: Record<string, string>;
    search: unknown;
    data: unknown;
    status: RouteStatus;
    error: Error | undefined;
    loaderError: Error | null;
    beforeLoadError: Error | null;
  } | undefined;
};
/** Adapter-instantiated snapshots: matches carry the full route object with
 * view fields and hook methods, so components read them without casts. */
export type RouteMatch = CoreRouteMatch<RouteNode>;
export type RouterSnapshot = CoreRouterSnapshot<RouteNode>;

export type RouterProps = {
  routes: RouteNode;
  notFound?: ReactNode;
  pendingFallback?: ReactNode;
  errorFallback?: ComponentType<ErrorFallbackProps>;
  maxCacheSize?: number;
  isAnimated?: boolean;
  animationDuration?: number;
  defaultRetry?: Retry;
  defaultStaleTime?: number;
  /** `externalCache` fallback for routes that don't declare it: the router cache
   * never claims freshness — the loader re-runs on every navigation and the
   * external data cache decides whether the network is hit. */
  defaultExternalCache?: boolean;
  defaultPrefetch?: DefaultPrefetch;
  defaultHoverPrefetchDelay?: number;
  defaultMinLoaderDuration?: number;
  errorBoundary?: ComponentType<{ children: ReactNode }>;
  defaultBeforeLoad?: FileRouteOptions['beforeLoad'];
  defaultAfterLoad?: FileRouteOptions['afterLoad'];
  defaultScrollRestorationBehavior?: ScrollRestorationBehavior;
  revalidateOnFocus?: boolean;
  revalidateOnReconnect?: boolean;
  context?: Record<string, unknown>;
  /** Optional platform seam override (e.g. `createMemoryEnv()` for tests or
   * embedded hosts where the URL bar must not move). Installed before the
   * initial navigation and restored on unmount. */
  env?: RouterEnv;
  /** Title applied when no matched route declares one. Routes with a `title`
   * option override it on their commits; absent both, the title is left as is. */
  defaultTitle?: string;
  enableCacheSnapshot?: boolean;
};

export type ElementProps<T extends HTMLElement = HTMLElement> = {
  'ref': Ref<T>;
  'href': string;
  'target'?: string;
  'download'?: string | boolean;
  'className'?: string;
  'style'?: CSSProperties;
  onClick: MouseEventHandler<T>;
  onMouseEnter: MouseEventHandler<T>;
  onMouseLeave: MouseEventHandler<T>;
  'children'?: ReactNode;
  'aria-current'?: 'page';
  'aria-busy'?: boolean;
} & Record<`data-${string}` | `aria-${string}`, unknown>;

export type LinkState = { isActive: boolean; isPending: boolean };
/** Everything a Link needs regardless of how the target is given — one flat
 * object so both destination branches below are FULL prop types. */
type LinkCore<El extends HTMLElement = HTMLAnchorElement> = Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href' | 'onClick' | 'style' | 'className'> & Omit<NavigateOptions, 'search'> & {
  prefetch?: DefaultPrefetch;
  hoverPrefetchDelay?: number;
  className?: string | ((state: LinkState) => string);
  activeClassName?: string;
  pendingClassName?: string;
  style?: CSSProperties | ((state: LinkState) => CSSProperties);
  beforeNavigate?(): Promise<void>;
  exact?: boolean;
  as?: (props: ElementProps<El>, state: LinkState) => ReactElement;
};
/** A mapped union of FULL prop types (not an intersection): each allowed `to`
 * is its own member, so a wrong target errors on the exact member — missing
 * param, excess param, wrong search key — instead of hiding behind the anchor
 * props intersection. */
type TypedLinkProps<To extends RouteId, El extends HTMLElement = HTMLAnchorElement> = {
  [K in To]: LinkCore<El> & { to: K } & StrictParams<K> & { search?: DestinationSearchInput<K> };
}[To];
export type NonRoot<Id> = Id extends '__root__' ? never : Id;
export type LinkProps<To extends RouteId = NonRoot<RouteId>, El extends HTMLElement = HTMLAnchorElement> =
  | TypedLinkProps<To, El>
  | (LinkCore<El> & {
      toRaw: string;
      to?: undefined;
      params?: Record<string, string | number>;
      search?: string | Record<string, string | number | boolean | null | undefined>;
    });
/** Kept as an alias for destination-only contexts (runtime helpers). */
export type LinkDestination<To extends RouteId = NonRoot<RouteId>, El extends HTMLElement = HTMLAnchorElement> = LinkProps<To, El>;
