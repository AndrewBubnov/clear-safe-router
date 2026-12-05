import { useSyncExternalStore } from 'react';
import type { RouterSnapshot } from '../types';
import { blockerStateStore, blockedTargetStore, cacheSnapshotStore, contextStore, dataStore, loaderErrors, beforeLoadErrors, routeKey, snapshot, subscribe } from '../core/state';
import { resolveRouteId } from '../core/actions';
import { rawSearchParams } from '../core/match';

// One memo slot per schema object (stable while the route definition is
// alive; WeakMap lets replaced schemas go). Entries are bounded by the
// number of distinct schema objects — no leak, no cap needed.
const searchCache = new WeakMap<object, { search: string; value: unknown }>();

const getSnapshot = () => snapshot();
// The runtime object IS the adapter's snapshot (routes carry view fields and
// hook methods); the core types it with its narrower RouteNode, so the adapter
// narrows once here and every component reads typed matches without casts.
export const useRouterSnapshot = (): RouterSnapshot => useSyncExternalStore(subscribe, getSnapshot, getSnapshot) as RouterSnapshot;

/** Imperative counterpart of `useRouteData` — a NON-hook read for code that
 * runs outside React render (event handlers, analytics callbacks, tests).
 * The `use*` methods on `RouteApi` are real store-subscription hooks and
 * crash outside a render; `read()` never subscribes, it takes the current
 * snapshot. Returns `undefined` when the route is not in the active chain.
 * Search semantics match the hook: schema-parsed when the route declares
 * `validateSearch`, the raw string record otherwise. */
export const readRouteData = (id: string) => {
  const state = snapshot();
  // Same canonicalization as the hook: bare `/tasks` resolves `/tasks/`.
  const resolvedId = resolveRouteId(id) ?? id;
  const match = state.matches.find(item => item.route.id === resolvedId);
  if (!match) return undefined;
  const key = routeKey(match.route, state.location);
  const raw = rawSearchParams(state.location.search);
  const schema = match.route.options.validateSearch as
    | { parse(raw: Record<string, string | string[]>): unknown }
    | undefined;
  let search: unknown;
  if (!schema) {
    search = raw;
  } else {
    // One-shot read: no memoization needed, parse runs per call.
    try {
      search = schema.parse(raw);
    } catch {
      search = raw;
    }
  }
  return {
    params: match.params,
    search,
    data: dataStore.getState().get(key),
    status: state.status,
    error: state.errors.get(id),
    loaderError: loaderErrors.get(id) ?? null,
    beforeLoadError: beforeLoadErrors.get(id) ?? null,
  };
};

export const useRouteData = (id: string) => {
  const state = useRouterSnapshot();
  // Accept the bare spelling of a trailing-slash index id (`/tasks` for
  // `/tasks/`) — the tree lookup canonicalizes before the match search.
  const resolvedId = resolveRouteId(id) ?? id;
  const match = state.matches.find(item => item.route.id === resolvedId);
  const key = match ? routeKey(match.route, state.location) : '';
  // Selector subscription: re-renders only when THIS route's data value changes,
  // so polling ticks on other routes/keys stay invisible here.
  const data = useSyncExternalStore(dataStore.subscribe, () => (key ? dataStore.getState().get(key) : undefined), () => (key ? dataStore.getState().get(key) : undefined));
  // Search read type: the route schema's parse output (defaults applied) when
  // the route declares one, the raw string record otherwise. The commit path
  // already turned a throwing schema into a route error, so this fallback is
  // only for loaderless schema routes caught mid-error state.
  // Parsed once per (schema, search string) and memoized: every useSearch()
  // call in the tree reads the same object instead of re-running parse per
  // hook call — and the stable identity keeps effect deps honest.
  const search = (() => {
    const raw = rawSearchParams(state.location.search);
    const schema = match?.route.options.validateSearch as
      | { parse(raw: Record<string, string | string[]>): unknown }
      | undefined;
    if (!schema) return raw;
    const cached = searchCache.get(schema);
    if (cached && cached.search === state.location.search) return cached.value;
    let value: unknown;
    try {
      value = schema.parse(raw);
    } catch {
      value = raw;
    }
    searchCache.set(schema, { search: state.location.search, value });
    return value;
  })();
  return {
    params: match?.params ?? {},
    search,
    data,
    status: state.status,
    error: state.errors.get(id),
    loaderError: match ? loaderErrors.get(id) ?? null : null,
    beforeLoadError: match ? beforeLoadErrors.get(id) ?? null : null,
  };
};
/**
 * Link subscriptions are selector-based: the snapshot is reduced to its
 * `isActive`/`isPending` flags so navigation re-renders only the links whose
 * state actually flips (parity with the original clear-router Link).
 */
export const useLinkState = (pathname: string, search: string, exact: boolean) => {
  // Trailing slashes are not route identity for the active check: a link to
  // `/playground` must be active at `/playground/` too (index URLs carry the
  // slash — the reviewer's nav never lit up on a deep-linked home page).
  const canonical = (value: string) =>
    value.length > 1 && value.endsWith('/') ? value.slice(0, -1) : value;
  const select = () => {
    const state = snapshot();
    const current = `${state.location.pathname}${state.location.search}`;
    const target = `${pathname}${search}`;
    const active = search === ''
      ? exact
        ? canonical(state.location.pathname) === canonical(pathname)
        : pathname === '/'
          ? state.location.pathname === '/'
          : state.location.pathname === pathname || state.location.pathname.startsWith(`${pathname}/`)
      : current === target;
    const pending = current === target && state.status === 'pending';
    return `${active ? 1 : 0}${pending ? 1 : 0}`;
  };
  const flags = useSyncExternalStore(subscribe, select, select);
  return { isActive: flags[0] === '1', isPending: flags[1] === '1' };
};
export const useRouterContext = () => {
  const context = useSyncExternalStore(contextStore.subscribe, contextStore.getState, contextStore.getState);
  return { context, setContext: contextStore.setState };
};
export const mergeContext = (value: Record<string, unknown>) => contextStore.setState(previous => ({ ...previous, ...value }));
export const useCacheSnapshotValue = () => useSyncExternalStore(cacheSnapshotStore.subscribe, cacheSnapshotStore.getState, cacheSnapshotStore.getState);
export const useBlockerStateValue = () => useSyncExternalStore(blockerStateStore.subscribe, blockerStateStore.getState, blockerStateStore.getState);
export const useBlockedTargetValue = () => useSyncExternalStore(blockedTargetStore.subscribe, blockedTargetStore.getState, blockedTargetStore.getState);
