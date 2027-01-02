import type {
  RouterLocation,
  InvalidateOptions,
  InvalidateResult,
  InvalidateTarget,
  RouterRuntime,
  RouteMatch,
  RouteNode,
  WritableSearch,
} from "./types";
import {
  activeControllerRef,
  blockerEvaluatorRef,
  blockerStateStore,
  blockedMetaRef,
  blockedTargetStore,
  cache,
  cacheSnapshotStore,
  confirmedPopBypassRef,
  contextStore,
  dataStore,
  flights,
  loaderErrors,
  beforeLoadErrors,
  committedLocationRef,
  lastCommittedSnapshotRef,
  committedHistoryIndexRef,
  navigationSeqRef,
  routeErrors,
  routeKey,
  routesRef,
  snapshot,
  snapshotRef,
  suppressPopstateRef,
  updateSnapshot,
  initialLocation,
  scrollMap,
} from "./state";
import {
  emit as emitSnapshot,
  isCacheFresh,
  pauseGc,
  runLoader,
  syncEntryGc,
  clearCacheAndFlights,
  syncCacheSnapshot,
  SUPERSEDED,
} from "./cache";
import {
  encodePathname,
  encodeSearch,
  flatten,
  formatSearch,
  matchRoutes,
  rawSearchParams,
  splitLocation,
  resolveTarget,
  toError,
  isSameLocation,
  matchesPathSegments,
  parseCacheKey,
  splitPath,
  splitUrl,
} from "./match";
import {
  applyBlockerDecision,
  loadLocation,
  stopPolling,
  guardsAllowPrefetch,
  RedirectSignal,
  withPrevLocation,
} from "./navigate";
import { captureScroll } from "./scroll";
import { routerConfig, type BeforeLoadHook } from "./config";
import { getRouterEnv, type RouterEnv } from "./env";

// Route lookup by id used to be a DFS over the whole tree, called up to
// three times per resolveRouteId and again per serializeRouteSearch — i.e.
// on every Link render with a search object and every useRouteData call.
// Index ids once per registered tree (WeakMap keyed by the tree object, so a
// newly registered tree reindexes and stale trees are collected). First
// occurrence wins, matching the old DFS result for duplicate ids.
const routeIndexCache = new WeakMap<RouteNode, Map<string, RouteNode>>();
const routeIndexOf = (root: RouteNode | undefined): Map<string, RouteNode> | undefined => {
  if (!root) return undefined;
  let index = routeIndexCache.get(root);
  if (!index) {
    index = new Map();
    for (const { route } of flatten(root).routes)
      if (!index.has(route.id)) index.set(route.id, route);
    routeIndexCache.set(root, index);
  }
  return index;
};
/** The route node behind an id after trailing-slash canonicalization
 * (exact spelling first, then the slashed/bare variants). */
const resolveRouteNode = (id: string): RouteNode | undefined => {
  const index = routeIndexOf(routesRef.current);
  if (!index) return undefined;
  const slashed = id.endsWith("/") ? id : `${id}/`;
  const bare = id !== "/" && id.endsWith("/") ? id.replace(/\/+$/, "") || "/" : undefined;
  return index.get(id) ?? (slashed !== id ? index.get(slashed) : undefined) ?? (bare ? index.get(bare) : undefined);
};
// `parse({})` is memoized per schema object: Link renders on every keystroke
// and the defaults don't change while the schema object is alive. WeakMap —
// no leak when a schema definition is replaced.
const schemaDefaults = new WeakMap<object, Record<string, unknown>>();
/** Resolves a route id to the id actually registered in the tree, trying the
 * exact spelling first and then the trailing-slash variant. Index routes are
 * generated with a trailing-slash id (`/tasks/`), while callers naturally
 * write `getRoute('/tasks')` — same canonicalization rule `invalidate()`
 * already applies to path targets. */
export const resolveRouteId = (id: string): string | undefined =>
  resolveRouteNode(id)?.id;

const defaultsFor = (schema: { parse(raw: never): unknown }): Record<string, unknown> => {
  let defaults = schemaDefaults.get(schema);
  if (!defaults) {
    defaults = schema.parse({} as never) as Record<string, unknown>;
    schemaDefaults.set(schema, defaults);
  }
  return defaults;
};
/** Canonical URL search for a typed search partial, produced by the TARGET
 * route's own schema: defaults from `parse({})`, the partial merged over
 * them, `serialize` back. `Link` and `navigate({ to, search })` share this
 * with `setSearch`, so every writer produces the same URL for the same typed
 * value — including schemas whose `serialize` is not the identity (defaults
 * omitted, renamed keys). Returns null when the route has no schema and the
 * caller should fall back to `formatSearch`. */
export const serializeRouteSearch = (
  id: string,
  search: unknown,
): string | null => {
  const schema = resolveRouteNode(id)?.options.validateSearch;
  if (!schema) return null;
  const defaults = defaultsFor(schema as { parse(raw: never): unknown });
  const partial =
    typeof search === "object" && search !== null
      ? (search as Record<string, unknown>)
      : {};
  const merged = { ...defaults, ...partial } as Record<string, unknown>;
  const serialized = schema.serialize(merged as never) as WritableSearch;
  // Free-form keys the caller passed but the schema doesn't own (`utm=…`)
  // ride along untouched: the schema owns the keys it parses, nothing else.
  for (const [key, value] of Object.entries(partial)) {
    if (!(key in defaults) && !(key in serialized)) {
      (serialized as Record<string, unknown>)[key] = value;
    }
  }
  return formatSearch(serialized);
};

export const navigate = async (
  target: Parameters<RouterRuntime["navigate"]>[0],
) => {
  if (target === -1) {
    getRouterEnv().back();
    return;
  }
  const next =
    typeof target === "string"
      ? splitLocation(target)
      : "pathname" in target && typeof target.pathname === "string"
        ? // A raw, already-resolved location (`location.prevLocation`, a
          // committed snapshot location): no interpolation, just normalize.
          (() => {
            const rawSearch = target.search ?? "";
            const normalized = rawSearch && !rawSearch.startsWith("?") ? `?${rawSearch}` : rawSearch;
            const split = splitLocation(`${target.pathname}${normalized}`);
            return { pathname: split.pathname, search: split.search, state: target.state };
          })()
        : resolveTarget(
          "to" in target &&
          typeof target.to === "string" &&
          typeof target.search === "object" &&
          target.search !== null
            ? (() => {
                const search = serializeRouteSearch(target.to, target.search);
                return search === null ? target : { ...target, search };
              })()
            : target,
        );
  await loadLocation(next, {
    replace: typeof target !== "string" && target.replace === true,
  });
};
/** Invalidations issued in the same turn — including chained `await`s, which
 * resolve as microtasks — share one loader run per cache key: the first call
 * deletes the entry and refetches, later calls ride that run instead of
 * deleting the just-written entry and forcing another request. The registry
 * entry is released one macrotask after the run settles, so a later turn
 * (focus/online revalidation, a real user action) still refetches. */
const invalidationRuns = new Map<string, Promise<unknown>>();
const actionRuns = new Map<string, Promise<unknown>>();
let routerLifetime = new AbortController();
const retainInvalidationRun = (key: string, run: Promise<unknown>) => {
  invalidationRuns.set(key, run);
  // Both handlers provided, so the ignored derived promise never reports an
  // unhandled rejection for runs that fail.
  run.then(
    // Settled success: release one macrotask later, so same-turn chained
    // invalidates still share this run.
    () => {
      setTimeout(() => {
        if (invalidationRuns.get(key) === run) invalidationRuns.delete(key);
      }, 0);
    },
    // Settled failure: release immediately. Retaining a failed run would
    // make a chained retry right after it (same turn) ride the failure
    // instead of starting a fresh load.
    () => {
      if (invalidationRuns.get(key) === run) invalidationRuns.delete(key);
    },
  );
};
type RevalidationCheck =
  | { ok: true }
  | { ok: false; error: Error; match: RouteMatch; source: "beforeLoad" | "loader" }
  | { ok: false; error: Error; match: RouteMatch; redirect: RouterLocation };

/** Revalidation must not become a way around the guards or search schema of
 * the chain it is about to reload. Run the same beforeLoad chain (global hook
 * then parents to leaf) and validate every matched search schema before any
 * loader starts. */
const needsRevalidationCheck = (matches: RouteMatch[]) =>
  !!routerConfig.defaultBeforeLoad ||
  matches.some(
    (match) =>
      !!match.route.options.beforeLoad ||
      !!match.route.options.validateSearch,
  );

const checkRevalidationChain = async (
  matches: RouteMatch[],
  location: RouterLocation,
  signal: AbortSignal,
): Promise<RevalidationCheck> => {
  const leaf = matches.at(-1);
  if (!leaf) return { ok: true };
  const hooks: { hook: BeforeLoadHook; match: RouteMatch }[] = [];
  if (routerConfig.defaultBeforeLoad)
    hooks.push({ hook: routerConfig.defaultBeforeLoad, match: leaf });
  for (const match of matches)
    if (match.route.options.beforeLoad)
      hooks.push({ hook: match.route.options.beforeLoad as BeforeLoadHook, match });
  for (const { hook, match } of hooks) {
    if (signal.aborted) return { ok: true };
    const guard = new AbortController();
    const abortGuard = () => guard.abort();
    signal.addEventListener("abort", abortGuard, { once: true });
    try {
      await hook({
        params: match.params,
        search: Object.fromEntries(new URLSearchParams(location.search)),
        urlSearchParams: new URLSearchParams(location.search),
        context: contextStore.getState(),
        location,
        signal: guard.signal,
        setContext: (update) => {
          if (signal.aborted) return;
          contextStore.setState(
            typeof update === "function"
              ? (
                  update as (
                    previous: Record<string, unknown>,
                  ) => Record<string, unknown>
                )(contextStore.getState())
              : update,
          );
        },
        redirect: (to) => {
          const target =
            typeof to === "string"
              ? splitLocation(to)
              : {
                  pathname: to.pathname,
                  search: formatSearch(to.search),
                  state: to.state,
                };
          throw new RedirectSignal(target);
        },
      });
    } catch (error) {
      if (error instanceof RedirectSignal)
        return { ok: false, error, match, redirect: error.target };
      return { ok: false, error: toError(error), match, source: "beforeLoad" };
    } finally {
      signal.removeEventListener("abort", abortGuard);
    }
  }
  for (const match of matches) {
    if (signal.aborted) return { ok: true };
    const searchSchema = match.route.options.validateSearch;
    if (!searchSchema) continue;
    try {
      searchSchema.parse(rawSearchParams(location.search));
    } catch (error) {
      return { ok: false, error: toError(error), match, source: "loader" };
    }
  }
  return { ok: true };
};

/** The shared revalidation pass: every location's whole matched chain
 * (parent layouts first, leaf last), coalesced per cache key, results and
 * snapshot updates included. Used by target-based `invalidate` and by the
 * global `invalidate({ all: true })`. */
const revalidateLocations = async (
  locations: Map<string, RouterLocation>,
  options?: InvalidateOptions,
  // Target-based callers pass `!isPattern`: uncached paths revalidate only
  // when the target is a concrete path with force (patterns/`all` are
  // cache-only). The loop below is agnostic to which shape produced the
  // locations.
  allowUncachedRun = false,
): Promise<InvalidateResult[]> => {
  const { signal } = routerLifetime;
  const startSeq = navigationSeqRef.current;
  const results: InvalidateResult[] = [];
  const seen = new Set<string>();
  for (const location of locations.values()) {
    const activeLocation = snapshot().location;
    // Reuse the saved active location so refresh guards and loaders keep
    // `location.state` (and `prevLocation`) instead of dropping them.
    const effectiveLocation = isSameLocation(location, activeLocation)
      ? activeLocation
      : location;
    const matches = matchRoutes(
      effectiveLocation.pathname,
      effectiveLocation,
      routesRef.current,
    );
    const leaf = matches.at(-1);
    if (!leaf) continue;
    // Revalidate the whole matched chain (parent layouts first, leaf last): a
    // parent layout loader has its own cache key, and data it provides is part
    // of the page being invalidated. Loaderless non-leaf matches have nothing
    // to revalidate; the leaf keeps original no-op semantics (it yields a
    // result entry even without a loader). `seen` dedups parent keys shared by
    // several withChildren locations. `withChildren` widens the cached-path
    // match to a prefix, so every descendant URL is revalidated at its own
    // location with its own params.
    // Recovering from an error commit: keep the snapshot in `error` until
    // the whole chain has revalidated. Flipping to `active` when the first
    // (parent) match lands would mount descendant routes whose loaders have
    // not run yet in this pass — with no data (the comparison run D-CSR-2).
    const recoveringFromError = snapshot().status === "error";
    const lastLoaderIndex = matches.reduce(
      (last, candidate, index) => (candidate.route.options.loader ? index : last),
      -1,
    );
    let checked = false;
    for (let matchIndex = 0; matchIndex < matches.length; matchIndex++) {
      if (signal.aborted) return results;
      const match = matches[matchIndex]!;
      if (match !== leaf && !match.route.options.loader) continue;
      const key = routeKey(match.route, location);
      if (seen.has(key)) continue;
      seen.add(key);
      const entry = cache.get(key);
      if (options?.staleOnly && isCacheFresh(entry)) continue;
      const shouldRun = entry
        ? true
        : allowUncachedRun && options?.force !== false && !options?.staleOnly;
      if (!shouldRun) continue;
      if (!checked && needsRevalidationCheck(matches)) {
        checked = true;
        const check = await checkRevalidationChain(matches, effectiveLocation, signal);
        if (signal.aborted) return results;
        if (!check.ok) {
          results.push({
            path: `${location.pathname}${location.search}`,
            data: null,
            error: check.error,
          });
          if (!("redirect" in check)) {
            const denyIndex = matches.indexOf(check.match);
            const deniedMatches =
              denyIndex >= 0 ? matches.slice(denyIndex) : [check.match];
            for (const matched of deniedMatches) {
              const matchedKey = routeKey(matched.route, effectiveLocation);
              const cachedEntry = cache.get(matchedKey);
              if (cachedEntry?.timer) clearTimeout(cachedEntry.timer);
              cache.delete(matchedKey);
            }
          }
          const canPublish =
            startSeq === navigationSeqRef.current &&
            snapshot().status !== "pending" &&
            isSameLocation(location, snapshot().location);
          if ("redirect" in check) {
            if (canPublish)
              await loadLocation(check.redirect, {
                replace: true,
                prevLocation: {
                  pathname: location.pathname,
                  search: location.search,
                },
              });
          } else if (canPublish) {
            if (check.source === "beforeLoad")
              beforeLoadErrors.set(check.match.route.id, check.error);
            else loaderErrors.set(check.match.route.id, check.error);
            updateSnapshot((previous) => {
              const errors = new Map(previous.errors);
              errors.set(check.match.route.id, check.error);
              return { ...previous, errors, status: "error" as const };
            });
            emitSnapshot();
          }
          break;
        }
      }
      // A run started by an earlier invalidate in this turn still owns the key:
      // riding it returns the same fresh value instead of refetching again.
      const pendingRun = invalidationRuns.get(key);
      try {
        let value: unknown;
        if (pendingRun) {
          value = await pendingRun;
        } else {
          // Keep the entry in cache while the refresh is in flight (pausing its
          // GC timer and demoting freshness immediately): concurrent navigations
          // will not serve the invalidated value as fresh, GC ownership stays
          // intact, and a failed active refresh remains in place for `staleOnly`
          // focus/reconnect retries.
          pauseGc(entry);
          if (entry) {
            entry.staleTime = 0;
            entry.prefetchedUntil = undefined;
          }
          const flight = flights.get(key);
          if (
            flight &&
            !flight.signal.aborted &&
            flight.reason === "navigation"
          ) {
            value = await flight.promise;
            // The joined navigation load may have replaced the entry. Keep its
            // data, but never serve it as fresh if the navigation is cancelled.
            const joined = cache.get(key);
            if (joined) {
              joined.staleTime = 0;
              joined.prefetchedUntil = undefined;
              syncCacheSnapshot();
            }
          } else {
            // Prefetch and background flights keep the original semantics: the
            // stale result is awaited, then a fresh forced refetch runs. A
            // pending navigation is already loading this target for the user,
            // so invalidation joins that single flight instead.
            if (flight && !flight.signal.aborted)
              await flight.promise.catch(() => {});
            if (signal.aborted) {
              if (entry && cache.get(key) === entry) syncEntryGc(key, entry);
              return results;
            }
            const started = runLoader(
              match,
              effectiveLocation,
              new AbortController().signal,
              true,
              "invalidate",
            );
            retainInvalidationRun(key, started);
            value = await started;
          }
        }
        if (signal.aborted) {
          if (entry && cache.get(key) === entry) syncEntryGc(key, entry);
          return results;
        }
        // A superseded run means a newer load owns this key (a navigation
        // aborting this invalidate's in-flight flight): publishing its
        // resolution would clobber the newer owner's fresher result. This is
        // the BUG-CSR-1 class: the superseded resolution previously landed as
        // `undefined` in the live data map while the navigation was still
        // pending, mounting the section layout without its data and crashing
        // the app.
        if (value === SUPERSEDED) {
          if (entry && cache.get(key) === entry) syncEntryGc(key, entry);
          continue;
        }
        results.push({
          path: `${location.pathname}${location.search}`,
          // Loaderless routes resolve `undefined`; normalize to null so the
          // returned shape always matches InvalidateResult (CRR 44f5ade).
          data: match.route.options.loader ? value : null,
          error: null,
        });
        // The navigation owns the screen while it is pending: the snapshot's
        // location already points at the new URL, so `isSameLocation` alone
        // does not protect this write, and flipping a pending navigation to
        // `active` renders the previous match chain as if it were committed.
        if (startSeq !== navigationSeqRef.current) continue;
        if (snapshot().status === "pending") continue;
        if (!isSameLocation(location, snapshot().location)) continue;
        updateSnapshot((previous) => {
          const data = new Map(dataStore.getState());
          const errors = new Map(previous.errors);
          errors.delete(match.route.id);
          if (match.route.options.loader) data.set(key, value);
          else data.delete(key);
          dataStore.setState(data);
          return {
            ...previous,
            data,
            errors,
            status:
              recoveringFromError && matchIndex < lastLoaderIndex
                ? ("error" as const)
                : errors.size
                  ? ("error" as const)
                  : ("active" as const),
          };
        });
        loaderErrors.delete(match.route.id);
        beforeLoadErrors.delete(match.route.id);
        emitSnapshot();
      } catch (error) {
        if (entry && cache.get(key) === entry) {
          entry.staleTime = 0;
          entry.prefetchedUntil = undefined;
          syncEntryGc(key, entry);
        }
        if (signal.aborted) return results;
        const normalized = toError(error);
        results.push({
          path: `${location.pathname}${location.search}`,
          data: null,
          error: normalized,
        });
        if (startSeq !== navigationSeqRef.current) continue;
        if (snapshot().status === "pending") continue;
        if (!isSameLocation(location, snapshot().location)) continue;
        // Whether data is displayed is a property of the screen state, not
        // of the value (CRR 25a847f): a loader resolving null is a successful
        // display, so a failed background refresh keeps the page `active`
        // (error recorded) instead of swapping it to the error view. Only a
        // failure with nothing displayed (error screen) commits `error`.
        const hasDisplayedData = snapshot().status === "active";
        updateSnapshot((previous) => {
          const errors = new Map(previous.errors);
          errors.set(match.route.id, normalized);
          return {
            ...previous,
            errors,
            status: hasDisplayedData ? previous.status : ("error" as const),
          };
        });
        emitSnapshot();
      }
    }
  }
  return results;
};

/** Revalidates EVERY cache entry at its own location — the `invalidate({ all: true })`
 * implementation. Cache-only, like pattern targets: uncached paths are never fetched. */
const invalidateAll = async (options?: InvalidateOptions): Promise<InvalidateResult[]> => {
  const locations = new Map<string, RouterLocation>();
  for (const key of cache.keys()) {
    const { url } = parseCacheKey(key);
    const cached = splitUrl(url);
    const entryUrl = `${cached.pathname}${cached.search}`;
    if (!locations.has(entryUrl)) locations.set(entryUrl, { pathname: cached.pathname, search: cached.search });
  }
  return revalidateLocations(locations, options, false);
};

/** Error-message rendering of a target: `JSON.stringify` throws on cyclic
 * shapes and BigInt values — the target is caller-supplied, so degrade to
 * `String()` instead of letting the error path itself throw. */
const describeTarget = (target: unknown): string => {
  try {
    return JSON.stringify(target) ?? String(target);
  } catch {
    return String(target);
  }
};

export const invalidate = async (
  target?: InvalidateTarget,
  options?: InvalidateOptions,
): Promise<InvalidateResult[]> => {
  // Target OBJECT validation — a malformed object must fail loudly instead of
  // silently revalidating the root path (`resolveTarget({})` interpolates
  // '/'). `{ all: true }` is the one no-destination shape: a real target
  // object must carry `to`/`toRaw`.
  if (target !== null && typeof target === "object" && !Array.isArray(target)) {
    const record = target as Record<string, unknown>;
    const hasAll = "all" in record;
    const hasDestination = "to" in record || "toRaw" in record;
    if (hasAll && record.all !== true)
      throw new Error(
        `[clear-safe-router] invalidate(${describeTarget(target)}): { all } must be exactly true`,
      );
    if (hasAll && hasDestination)
      throw new Error(
        `[clear-safe-router] invalidate(${describeTarget(target)}): { all: true } cannot be combined with { to }/{ toRaw }`,
      );
    if (hasAll) return invalidateAll(options);
    if (!hasDestination)
      throw new Error(
        `[clear-safe-router] invalidate(${describeTarget(target)}): a target object must carry "to" (typed), "toRaw" (raw URL) or { all: true }`,
      );
  }
  if (Array.isArray(target)) {
    const { signal } = routerLifetime;
    const results: InvalidateResult[] = [];
    for (const entry of target) {
      if (signal.aborted) break;
      results.push(...(await invalidate(entry, options)));
    }
    return results;
  }
  let targetPath: string;
  let targetSearch: string | undefined;
  // Canonical pathname (no trailing slash, no duplicate segments) so the target
  // key always matches the key the navigation wrote — a raw "/users/1/" would
  // otherwise produce a second, redundant loader run alongside the canonical one.
  const canonicalize = (value: string) => {
    const parts = value.split("/").filter(Boolean);
    return parts.length ? `/${parts.join("/")}` : "/";
  };
  if (target === undefined) {
    targetPath = canonicalize(snapshot().location.pathname);
    targetSearch = snapshot().location.search;
  } else if (typeof target === "string") {
    const split = splitLocation(target);
    targetPath = canonicalize(split.pathname);
    targetSearch = target.includes("?") ? split.search : undefined;
  } else {
    // The `{ all: true }` variant was intercepted above; only `{ to }`/`{ toRaw }` remains.
    targetPath = canonicalize(resolveTarget(target as Parameters<typeof resolveTarget>[0]).pathname);
    targetSearch = undefined;
  }
  const isBracketSegment = (part: string) => /^\[[^\]]+]$/.test(part);
  const isPattern = targetPath
    .split("/")
    .filter(Boolean)
    .some(
      (part) =>
        part === "*" || part.startsWith(":") || part.startsWith("$") || isBracketSegment(part),
    );
  const locations = new Map<string, RouterLocation>();
  const addLocation = (pathname: string, search: string) => {
    const url = `${pathname}${search}`;
    if (!locations.has(url)) locations.set(url, { pathname, search });
  };
  // Split the target once for the whole cache scan: matchesPath would
  // re-split the same pattern string for every cache key.
  const targetSegments = splitPath(targetPath);
  const exactTarget = !options?.withChildren;
  for (const key of cache.keys()) {
    const { url } = parseCacheKey(key);
    const cached = splitUrl(url);
    const matches = isPattern
      ? matchesPathSegments(targetSegments, splitPath(cached.pathname), exactTarget)
      : targetSearch !== undefined
        ? // A target with search revalidates every cached search variant of that pathname.
          cached.pathname === targetPath
        : matchesPathSegments(targetSegments, splitPath(cached.pathname), exactTarget);
    if (matches) addLocation(cached.pathname, cached.search);
  }
  if (!isPattern && options?.force !== false && !options?.staleOnly)
    addLocation(targetPath, targetSearch ?? "");
  // Dev-only miss reports. Two ways an explicit target can silently do
  // nothing: the URL matches no route at all (a typo — the dangerous one), or
  // a cache-only target (pattern, force:false, staleOnly) found no cache
  // entries. Both are reported when the host enables route warnings.
  if (target !== undefined && routerConfig.warnOnUnmatchedRoutes) {
    const cacheOnly = isPattern || options?.force === false || !!options?.staleOnly;
    const miss = cacheOnly
      ? locations.size === 0
      : !matchRoutes(targetPath, { pathname: targetPath, search: targetSearch ?? "" }, routesRef.current).at(-1);
    if (miss)
      console.warn(
        `[clear-safe-router] invalidate(${JSON.stringify(target)}) matched nothing${cacheOnly ? " — pattern targets, force: false and staleOnly are cache-only and only re-run loaders for entries already in the cache" : " — the target path matches no route"}.`,
      );
  }
  return revalidateLocations(locations, options, !isPattern);
};

type PrefetchTarget =
  | string
  | { to: string; params?: Record<string, string>; state?: unknown }
  | { toRaw: string; state?: unknown }
  | { pathname: string; search?: string; state?: unknown };
const runPrefetch = async (
  target: PrefetchTarget,
  attempt: AbortSignal,
) => {
  if (attempt.aborted) return;
  const location =
    typeof target === "string"
      ? splitLocation(target)
      : "pathname" in target && typeof target.pathname === "string"
        ? {
            pathname: target.pathname,
            search: target.search
              ? target.search.startsWith("?")
                ? target.search
                : `?${target.search}`
              : "",
            state: target.state,
          }
        : resolveTarget(target);
  if (isSameLocation(location, snapshot().location)) return;
  location.pathname = encodePathname(location.pathname);
  location.search = encodeSearch(location.search);
  const matches = matchRoutes(location.pathname, location, routesRef.current);
  // Guards run before prefetch loaders: a protected route is never prefetched,
  // so its data cannot end up cached without authorization. The guard chain's
  // LOCAL context (guard setContext → loader) feeds the loaders, and the guard
  // work itself shares the attempt's signal.
  const guard = await guardsAllowPrefetch(matches, location, attempt);
  if (!guard.allowed) return;
  for (const match of matches) {
    if (attempt.aborted) return;
    await runLoader(
      match,
      location,
      attempt,
      false,
      "prefetch",
      guard.context,
    );
  }
  // The core does not know about components: the adapter registers a warm-up
  // via `routerConfig.onPrefetch` (lazy chunk preloading lives in the view layer).
  if (!attempt.aborted) routerConfig.onPrefetch?.(matches);
};
const createPrefetchQueue = () => ({
  tasks: [] as { run: () => Promise<void>; resolve: () => void }[],
  active: 0,
  lifetime: new AbortController(),
});
let prefetchQueue = createPrefetchQueue();
const maxConcurrentPrefetches = () => (getRouterEnv().isSmallTouchDevice() ? 2 : 4);
const drainPrefetchQueue = (queue: typeof prefetchQueue) => {
  if (queue.lifetime.signal.aborted) return;
  const max = maxConcurrentPrefetches();
  while (queue.active < max && queue.tasks.length) {
    queue.active++;
    void queue.tasks.shift()!.run();
  }
};
const resetPrefetchQueue = () => {
  const previous = prefetchQueue;
  prefetchQueue = createPrefetchQueue();
  for (const task of previous.tasks.splice(0)) task.resolve();
  previous.lifetime.abort();
};
export const prefetch = (
  target: PrefetchTarget,
  signal?: AbortSignal,
) =>
  new Promise<void>((resolve) => {
    const queue = prefetchQueue;
    const run = async () => {
      const attempt = new AbortController();
      const cancel = () => attempt.abort();
      const onReset = () => {
        signal?.removeEventListener("abort", cancel);
        cancel();
        resolve();
      };
      signal?.addEventListener("abort", cancel, { once: true });
      queue.lifetime.signal.addEventListener("abort", onReset, { once: true });
      try {
        // An attempt aborted while queued silently skips on dequeue; the
        // promise still resolves and the queue drains as usual.
        if (!signal?.aborted) await runPrefetch(target, attempt.signal);
      } catch {
        /* prefetch is best effort */
      } finally {
        signal?.removeEventListener("abort", cancel);
        queue.lifetime.signal.removeEventListener("abort", onReset);
        queue.active--;
        resolve();
        drainPrefetchQueue(queue);
      }
    };
    queue.tasks.push({ run, resolve });
    drainPrefetchQueue(queue);
  });
let lastPopHash = '';
const readEnvHash = (env: RouterEnv) => env.hash?.() ?? '';

export const handlePopState = () => {
  const env = getRouterEnv();
  const hash = readEnvHash(env);
  const previousHash = lastPopHash;
  lastPopHash = hash;
  const index = env.historyIndex?.();
  const expected = suppressPopstateRef.current;
  if (expected) {
    suppressPopstateRef.current = undefined;
    if (env.currentUrl() === expected.url &&
        (expected.index === undefined || index === undefined || expected.index === index)) return;
  }

  // Leaving the current page via history buttons must save its scroll too —
  // loadLocation skips capture on the popstate path by design.
  const committed = committedLocationRef.current ?? snapshot().location;
  captureScroll(committed);
  const { pathname, search, state } = env.currentLocation();
  const location = { pathname, search, state };
  const bypass = confirmedPopBypassRef.current;
  const confirmed =
    bypass !== undefined &&
    env.currentUrl() === bypass.url &&
    (bypass.expectedIndex === undefined ||
      index === undefined ||
      bypass.expectedIndex === index);
  if (confirmed) confirmedPopBypassRef.current = undefined;
  // Native anchors also emit popstate. Track the new position for blocker
  // compensation, but leave scrolling and routing to the browser on a
  // fragment-only move between two state-less entries of the same URL.
  const committedLocation = committedLocationRef.current;
  if (
    previousHash !== hash &&
    !confirmed &&
    committedLocation &&
    `${committedLocation.pathname}${committedLocation.search}` === `${pathname}${search}` &&
    committedLocation.state == null &&
    state == null
  ) {
    committedHistoryIndexRef.current = index;
    return;
  }
  const from = committedHistoryIndexRef.current;
  const delta = from === undefined || index === undefined ? undefined : from - index;
  const traversalDelta = delta === undefined ? undefined : -delta;
  // Single blocker decision for the traversal: the predicate sees the
  // fully-shaped nextLocation (with prevLocation); on a refusal this handler
  // only compensates the history move. Runs synchronously so a blocked Back /
  // Forward restores history before the caller returns.
  if (!confirmed) {
    const { nextLocation } = withPrevLocation(location);
    if (applyBlockerDecision(nextLocation, { traversalDelta })) {
      const url = `${committed.pathname}${committed.search}`;
      if (delta === 0) {
        if (env.currentUrl() !== url) env.replace(url, committed.state);
      } else {
        suppressPopstateRef.current = { url, index: from };
        if (delta !== undefined && env.go) env.go(delta);
        else if (delta !== undefined && delta < 0) env.back();
        else env.forward();
      }
      emitSnapshot();
      return;
    }
  }
  const work = loadLocation(location, {
    fromPop: true,
    bypassBlocker: confirmed,
    blockerChecked: !confirmed,
    traversalDelta,
  });
  if (confirmed) bypass?.onPop(work);
  return work;
};

// A test handle and a mounted adapter can share one env. Each history event
// must reach the singleton exactly once, including a blocker's revert event.
const popStateSubscriptions = new WeakMap<RouterEnv, { users: number; unsubscribe: () => void }>();
export const subscribeToPopState = (env: RouterEnv) => {
  let subscription = popStateSubscriptions.get(env);
  if (!subscription) {
    lastPopHash = readEnvHash(env);
    subscription = {
      users: 0,
      unsubscribe: env.onPopState(() => {
        if (getRouterEnv() === env) void handlePopState();
      }),
    };
    popStateSubscriptions.set(env, subscription);
  }
  const active = subscription;
  active.users++;
  return () => {
    if (--active.users !== 0) return;
    popStateSubscriptions.delete(env);
    active.unsubscribe();
  };
};

export const processBlockedTarget = async () => {
  const target = blockedTargetStore.getState();
  const meta = blockedMetaRef.current;
  blockedTargetStore.setState(null);
  blockedMetaRef.current = null;
  if (!target) return;
  blockerStateStore.setState("unblocked");
  const delta = meta?.delta;
  if (delta !== undefined && delta !== 0) {
    const env = getRouterEnv();
    const traverse = env.go
      ? () => env.go!(delta)
      : delta === -1
        ? () => env.back()
        : delta === 1
          ? () => env.forward()
          : undefined;
    if (traverse) {
      let resolveDone!: () => void;
      const done = new Promise<void>((resolve) => { resolveDone = resolve; });
      const timer = setTimeout(() => {
        if (confirmedPopBypassRef.current === hook)
          confirmedPopBypassRef.current = undefined;
        resolveDone();
      }, 1_000);
      const finish = () => {
        clearTimeout(timer);
        resolveDone();
      };
      const fromIndex = env.historyIndex?.();
      const hook = {
        url: `${target.pathname}${target.search}`,
        expectedIndex:
          fromIndex === undefined ? undefined : fromIndex + delta,
        onPop: (work: Promise<unknown>) => {
          void work.then(finish, finish);
        },
        cancel: finish,
      };
      confirmedPopBypassRef.current = hook;
      traverse();
      await done;
      return;
    }
  }
  await loadLocation(target, { replace: meta?.replace, bypassBlocker: true });
};
export const setRouterConfig = (root: RouteNode, size?: number) => {
  routesRef.current = withInheritedExternalCache(root);
  if (size) routerConfig.maxCacheSize = size;
};

/** `externalCache` is declared on a section route and applies to everything
 * below it (a child can opt out with an explicit `false`). Resolved once at
 * registration: nodes without their own value get a shallow-copied options
 * object carrying the ancestor's value, so cache reads never walk the tree. */
export const withInheritedExternalCache = (
  node: RouteNode,
  inherited?: boolean,
): RouteNode => {
  const own = node.options.externalCache;
  const effective = own ?? inherited;
  const options =
    own === undefined && inherited !== undefined
      ? { ...node.options, externalCache: inherited }
      : node.options;
  const children = node.children?.map((child) => withInheritedExternalCache(child, effective));
  const unchanged =
    options === node.options &&
    (!children || children.every((child, i) => child === node.children![i]));
  if (unchanged) return node;
  return { ...node, options, children };
};
export const resetRouterState = () => {
  const previousLifetime = routerLifetime;
  routerLifetime = new AbortController();
  previousLifetime.abort();
  activeControllerRef.current?.abort();
  resetPrefetchQueue();
  clearCacheAndFlights();
  invalidationRuns.clear();
  actionRuns.clear();
  loaderErrors.clear();
  beforeLoadErrors.clear();
  routeErrors.clear();
  scrollMap.clear();
  contextStore.setState({});
  blockerStateStore.setState("unblocked");
  blockedTargetStore.setState(null);
  blockedMetaRef.current = null;
  blockerEvaluatorRef.current = undefined;
  confirmedPopBypassRef.current?.cancel();
  confirmedPopBypassRef.current = undefined;
  cacheSnapshotStore.setState([]);
  suppressPopstateRef.current = undefined;
  routesRef.current = undefined;
  navigationSeqRef.current++;
  committedLocationRef.current = undefined;
  lastCommittedSnapshotRef.current = undefined;
  committedHistoryIndexRef.current = getRouterEnv().historyIndex?.();
  lastPopHash = readEnvHash(getRouterEnv());
  snapshotRef.current = {
    location: initialLocation(),
    status: "idle",
    matches: [],
    data: new Map(),
    // Own copy: aliasing the live `routeErrors` map would let later `errors.set()`
    // mutate the reset snapshot without `updateSnapshot`/emit.
    errors: new Map(),
  };
  dataStore.setState(new Map());
  stopPolling();
};
export const setupRevalidation = () => {
  const env = getRouterEnv();
  const focusHandler = () => {
    if (env.isVisible() && routerConfig.revalidateOnFocus)
      void invalidate(undefined, { staleOnly: true });
  };
  const onlineHandler = () => {
    if (routerConfig.revalidateOnReconnect)
      void invalidate(undefined, { staleOnly: true });
  };
  const offVisibility = env.onVisibilityChange(focusHandler);
  const offOnline = env.onOnline(onlineHandler);
  return () => {
    offVisibility();
    offOnline();
  };
};
// Same-tick `setSearchParams` calls must not stack parallel navigations built
// from the same render-stale search: each launch would race its own flight and
// earlier intents would be lost. The chain is module-wide (sibling hook
// instances share the one router store); chaining through the committed search
// lets every call compose with the previous one.
let searchParamsChain = { seq: navigationSeqRef.current, tail: Promise.resolve() };
export const updateSearchParams = (
  keyOrUpdate: string | ((previous: URLSearchParams) => URLSearchParams),
  // Absolute form: the value (`null` deletes the key). Functional form: this
  // slot carries the options object instead.
  value?: string | string[] | null | { replace?: boolean },
  options?: { replace?: boolean },
) => {
  const replace =
    typeof keyOrUpdate === "function"
      ? (value as { replace?: boolean } | undefined)?.replace
      : options?.replace;
  const absoluteValue =
    typeof keyOrUpdate === "function"
      ? undefined
      : (value as string | string[] | null | undefined);
  // A separate navigation or reset supersedes the whole queue, even if its
  // loader ignores abort and never settles.
  if (searchParamsChain.seq !== navigationSeqRef.current)
    searchParamsChain = { seq: navigationSeqRef.current, tail: Promise.resolve() };
  const chain = searchParamsChain;
  const run = async () => {
    if (chain.seq !== navigationSeqRef.current) return;
    const previous = new URLSearchParams(snapshot().location.search);
    const nextSearch =
      typeof keyOrUpdate === "function"
        ? keyOrUpdate(previous)
        : (() => {
            const params = new URLSearchParams(previous);
            params.delete(keyOrUpdate);
            if (Array.isArray(absoluteValue))
              absoluteValue.forEach((item) => params.append(keyOrUpdate, item));
            else if (absoluteValue !== undefined && absoluteValue !== null)
              params.set(keyOrUpdate, absoluteValue);
            return params;
          })();
    const search = nextSearch.toString();
    const location = { ...snapshot().location, search: search ? `?${search}` : "" };
    // Identical parameters are a no-op: the navigation would only push a
    // duplicate history entry. Compared canonically (isSameLocation), not raw:
    // `%20` vs `+` encoding and parameter reordering are the same parameters,
    // and URLSearchParams serialization would otherwise invent a change.
    if (isSameLocation(location, snapshot().location)) return;
    // A full navigation to the same pathname with the new query: pushed (or,
    // with `replace`, rewritten) history entry, loader re-run for the fresh
    // pathname + search cache key. Blockers, guards, scroll, prevLocation and
    // polling/GC re-arming are loadLocation's contract. The chain object rides
    // along so a same-path guard redirect keeps the queue (see loadLocation).
    await loadLocation(location, { replace, searchQueue: chain });
  };
  // A throwing updater must not poison the chain: on a rejected chain every
  // later call would skip its runner and silently stop working. The API
  // returns void, so there is no caller to throw to — log and keep the chain
  // resolved for the next call.
  chain.tail = chain.tail.then(run).catch((error: unknown) => {
    console.error("[clear-safe-router] setSearchParams failed:", error);
  });
};
export const updateRouteSearch = (
  id: string,
  partial:
    | Record<string, unknown>
    | ((previous: Record<string, unknown>) => Record<string, unknown>),
) => {
  const resolved = resolveRouteId(id);
  const match = resolved
    ? snapshot().matches.find((entry) => entry.route.id === resolved)
    : undefined;
  if (!match)
    throw new Error(
      `[clear-safe-router] setSearch("${id}"): route is not in the active chain`,
    );
  const schema = match.route.options.validateSearch;
  // Merge over the CURRENT parsed value (not over the defaults): the caller
  // changes what it passes, the rest of the URL state survives. Without a
  // schema the raw record is the current value, so the semantics hold for
  // schema-less routes too. When the CURRENT URL is invalid (parse throws —
  // e.g. the user sits on the error page), merge over the schema's defaults
  // instead: `setSearch` is the recovery path and must not throw
  // synchronously. Only a schema whose defaults also fail propagates.
  const raw = rawSearchParams(snapshot().location.search);
  let current: Record<string, unknown>;
  try {
    current = schema ? (schema.parse(raw) as Record<string, unknown>) : raw;
  } catch (error) {
    if (!schema) throw error;
    // Recovery path: merge over the defaults (memoized) instead of throwing.
    current = defaultsFor(schema as { parse(raw: never): unknown });
  }
  // Functional form: the updater receives the current parsed value, so a
  // read-modify-write (`page + 1`) composes against the latest URL state
  // instead of a render-time closure.
  const input =
    typeof partial === "function" ? partial(current) : partial;
  const merged = {
    ...current,
    ...input,
  } as Record<string, string | number | boolean | null | undefined>;
  const search = schema ? schema.serialize(merged as never) : merged;
  // Keys the schema doesn't read (`utm=…`, params owned by sibling routes)
  // ride along untouched: `setSearch` changes what it is given, not the rest
  // of the URL. A key is schema-owned when parse produced it — even if
  // serialize omitted it as a default.
  if (schema) {
    const parsedKeys = new Set(Object.keys(current as object));
    for (const [key, value] of Object.entries(raw)) {
      if (!parsedKeys.has(key) && !(key in (search as object))) {
        (search as Record<string, unknown>)[key] = value;
      }
    }
  }
  const formatted = formatSearch(search);
  // Identical result is a no-op: the navigation would only push a duplicate
  // history entry (same guard as `updateSearchParams`, canonical comparison
  // included).
  if (isSameLocation({ ...snapshot().location, search: formatted }, snapshot().location)) return;
  void loadLocation({ ...snapshot().location, search: formatted });
};
/** Stable, type-tagged input serialization for in-flight action dedupe.
 * Returns undefined for values that cannot be compared safely (functions,
 * symbols, cycles, non-plain objects), so those submissions always run
 * independently instead of risking a false match. */
const actionInputKey = (value: unknown): string | undefined => {
  const seen = new Set<object>();
  const encode = (current: unknown): string => {
    if (current === null) return "null";
    switch (typeof current) {
      case "string":
        return `s:${JSON.stringify(current)}`;
      case "number":
        return `n:${Object.is(current, -0) ? "-0" : String(current)}`;
      case "boolean":
        return `b:${String(current)}`;
      case "undefined":
        return "u";
      case "bigint":
        return `i:${String(current)}`;
      case "object": {
        const object = current as object;
        if (seen.has(object)) throw new Error("cyclic");
        seen.add(object);
        try {
          if (Array.isArray(object)) return `a:[${object.map(encode).join(",")}]`;
          if (object instanceof Date) return `d:${object.getTime()}`;
          const proto = Object.getPrototypeOf(object);
          if (proto !== Object.prototype && proto !== null)
            throw new Error("unsupported");
          const entries = Object.keys(object as Record<string, unknown>)
            .sort()
            .map(
              (key) =>
                `${JSON.stringify(key)}:${encode((object as Record<string, unknown>)[key])}`,
            );
          return `o:{${entries.join(",")}}`;
        } finally {
          seen.delete(object);
        }
      }
      default:
        throw new Error("unsupported");
    }
  };
  try {
    return encode(value);
  } catch {
    return undefined;
  }
};
export const submitRouteAction = async (
  name: string,
  input: Record<string, unknown>,
  routeId?: string,
) => {
  const { signal } = routerLifetime;
  const active = snapshot();
  const match =
    routeId === undefined
      ? active.matches.at(-1)
      : active.matches.find(
          (entry) => entry.route.id === (resolveRouteId(routeId) ?? routeId),
        );
  if (!match?.route.options.actions)
    throw new Error("No actions are defined for the active route");
  const args = {
    // RouteNode erases `params` to `never` for variance; at runtime `match.params`
    // comes from matching this route's own pattern.
    params: match.params as never,
    search: Object.fromEntries(new URLSearchParams(active.location.search)),
    urlSearchParams: new URLSearchParams(active.location.search),
    context: contextStore.getState(),
    location: active.location,
    setContext: (
      update:
        | Record<string, unknown>
        | ((previous: Record<string, unknown>) => Record<string, unknown>),
    ) => {
      if (signal.aborted) return;
      contextStore.setState(
        typeof update === "function" ? update(contextStore.getState()) : update,
      );
    },
  };
  const action = match.route.options.actions(args)[name];
  if (!action)
    throw new Error(
      `Action "${name}" is not defined for route ${match.route.id}`,
    );
  const start = snapshot().location;
  const inputKey = actionInputKey(input);
  const runKey =
    inputKey === undefined
      ? undefined
      : `${match.route.id}|${start.pathname}${start.search}|${name}|${inputKey}`;
  const pending = runKey ? actionRuns.get(runKey) : undefined;
  if (pending) return pending;
  // The declared payload type is contravariant (`never`, see RouteLogicOptions
  // actions) so runtime input is passed untyped here.
  const run = (async () => {
    const result = await (action as (data: Record<string, unknown>) => unknown)(
      input,
    );
    if (!signal.aborted)
      await invalidate(`${start.pathname}${start.search}`, { force: true });
    return result;
  })();
  if (runKey && !signal.aborted) {
    actionRuns.set(runKey, run);
    const release = () => {
      if (actionRuns.get(runKey) === run) actionRuns.delete(runKey);
    };
    run.then(release, release);
  }
  return run;
};
