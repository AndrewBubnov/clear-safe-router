import type { RouterLocation, RouterSnapshot, RouteMatch } from "./types";
import {
  activeControllerRef,
  blockerEvaluatorRef,
  blockerStateStore,
  blockedMetaRef,
  blockedTargetStore,
  cache,
  committedLocationRef,
  lastCommittedSnapshotRef,
  committedHistoryIndexRef,
  confirmedPopBypassRef,
  contextStore,
  dataStore,
  loaderErrors,
  beforeLoadErrors,
  navigationSeqRef,
  routeKey,
  routesRef,
  snapshot as snapshotGetter,
  setSnapshot,
} from "./state";
import { emit, isCacheFresh, runLoader, scheduleGc, SUPERSEDED, syncCacheSnapshot } from "./cache";
import { captureScroll } from "./scroll";
import {
  encodePathname,
  encodeSearch,
  formatSearch,
  isSameLocation,
  rawSearchParams,
  matchRoutes,
  sleep,
  splitLocation,
  toError,
} from "./match";
import {
  routerConfig,
  type AfterLoadHook,
  type BeforeLoadHook,
} from "./config";
import { getRouterEnv } from "./env";

let pollTimer: ReturnType<typeof setInterval> | undefined;
const unmatchedRouteWarnings = new Set<string>();
const REDIRECT_LIMIT = 10;
/** A view-transition host is supposed to invoke its update callback on the
 * next rendering opportunity. If a broken env never calls it, commit directly
 * after this grace period instead of stranding navigation. */
const VIEW_TRANSITION_FALLBACK_MS = 1_000;
export { REDIRECT_LIMIT };

/** Thrown by the guard's `redirect()` to abort the rest of the hook body —
 * code after `await redirect(...)` must not run. Caught by the guard chain. */
export class RedirectSignal extends Error {
  constructor(public target: RouterLocation) {
    super(`Redirect to ${target.pathname}${target.search}`);
  }
}
/** Raised when a guard redirect chain exceeds REDIRECT_LIMIT — a redirect loop.
 * Deliberately NOT a RedirectSignal: the guard chain must not swallow it into a
 * route error; it surfaces as an explicit, greppable failure. */
export class RedirectLoopError extends Error {
  constructor(pathname: string) {
    super(`Redirect chain exceeded ${REDIRECT_LIMIT} hops — possible redirect loop at "${pathname}"`);
    this.name = 'RedirectLoopError';
  }
}
const commitNow = (
  next: RouterSnapshot,
  replace = false,
  fromPop = false,
  guard?: { seq: number; signal: AbortSignal },
): Promise<void> | undefined => {
  const isLive = () =>
    !guard ||
    (guard.seq === navigationSeqRef.current && !guard.signal.aborted);
  const write = () => {
    if (!isLive()) return;
    const url = `${next.location.pathname}${next.location.search}`;
    const env = getRouterEnv();
    if (fromPop) {
      if (url !== env.currentUrl()) env.replace(url, next.location.state);
    } else if (replace) env.replace(url, next.location.state);
    else if (url !== env.currentUrl()) env.push(url, next.location.state);
    else env.replace(url, next.location.state);
    committedLocationRef.current = next.location;
    lastCommittedSnapshotRef.current = next;
    committedHistoryIndexRef.current = env.historyIndex?.();
    dataStore.setState(new Map(next.data));
    setSnapshot(next);
    emit();
  };
  if (!isLive()) return;
  const env = getRouterEnv();
  if (!fromPop && routerConfig.isAnimated && env.startViewTransition) {
    return new Promise<void>((resolve, reject) => {
      let settled = false;
      const settle = () => {
        if (settled) return;
        settled = true;
        clearTimeout(fallbackTimer);
        guard?.signal.removeEventListener("abort", settle);
        resolve();
      };
      const transitionWrite = () => {
        if (settled) return;
        try {
          write();
        } catch (error) {
          settle();
          reject(error);
          return;
        }
        settle();
      };
      const fallbackTimer = setTimeout(
        transitionWrite,
        VIEW_TRANSITION_FALLBACK_MS,
      );
      if (guard?.signal.aborted) {
        settle();
        return;
      }
      guard?.signal.addEventListener("abort", settle, { once: true });
      try {
        env.startViewTransition!(transitionWrite);
      } catch {
        transitionWrite();
      }
    });
  }
  write();
};
export const commit = (
  next: RouterSnapshot,
  replace = false,
  fromPop = false,
  guard?: { seq: number; signal: AbortSignal },
): Promise<void> => commitNow(next, replace, fromPop, guard) ?? Promise.resolve();
/** `prevLocation` is threaded explicitly on guard redirects (the attempted URL);
 * otherwise it is the last committed location, or absent before the first one.
 * It is a flat projection (pathname + search only) — a pointer, not a history chain. */
export const withPrevLocation = (
  location: RouterLocation,
  explicitPrev?: { pathname: string; search: string },
) => {
  const from = explicitPrev ?? committedLocationRef.current;
  const prevLocation = from ? { pathname: from.pathname, search: from.search } : undefined;
  const nextLocation: RouterLocation = prevLocation ? { ...location, prevLocation } : { ...location };
  return { from, nextLocation };
};
/** The single blocker decision for an attempt: evaluates the mounted predicate
 * with the fully-shaped nextLocation (prevLocation attached), or falls back to
 * the armed state when no owner is mounted. A refused attempt becomes sticky
 * until process()/reset() and keeps the first target. */
export const applyBlockerDecision = (
  nextLocation: RouterLocation,
  options: { replace?: boolean; traversalDelta?: number },
): boolean => {
  const currentBlockerState = blockerStateStore.getState();
  if (currentBlockerState === "blocked") return true;
  const evaluator = blockerEvaluatorRef.current;
  const shouldBlock = evaluator
    ? evaluator(nextLocation)
    : currentBlockerState === "charged";
  if (!shouldBlock) return false;
  blockerStateStore.setState("blocked");
  blockedTargetStore.setState(nextLocation);
  blockedMetaRef.current = {
    replace: options.replace,
    delta: options.traversalDelta,
  };
  emit();
  return true;
};
export const loadLocation = async (
  location: RouterLocation,
  options: {
    replace?: boolean;
    fromPop?: boolean;
    prevLocation?: { pathname: string; search: string };
    redirectDepth?: number;
    bypassBlocker?: boolean;
    /** The caller (popstate) already ran the single blocker decision for this
     * attempt; redirects do not inherit this flag and are evaluated normally. */
    blockerChecked?: boolean;
    /** Original traversal delta (already negated) for a popstate attempt, so a
     * blocked traversal can be replayed by `processBlockedTarget()`. */
    traversalDelta?: number;
    /** Queued `setSearchParams` chain ownership (see `updateSearchParams`):
     * when present, this navigation's seq is written back so the chain follows
     * a same-path guard redirect instead of being released as superseded. */
    searchQueue?: { seq: number };
  } = {},
): Promise<{ blocked: boolean }> => {
  // Normalize to the browser spelling once, so guards, loaders, cache keys
  // and committed history all see the same encoded pathname and search.
  location = { ...location, pathname: encodePathname(location.pathname), search: encodeSearch(location.search) };
  // Scroll is captured for the page the user actually SAW: during a redirect
  // chain the snapshot already holds the pending (never rendered) URL, so the
  // committed location is the truthful key. Without this, every hop of a
  // redirect chain would litter the map with never-rendered entries.
  if (!options.fromPop) captureScroll(committedLocationRef.current ?? snapshotGetter().location);
  const { from, nextLocation } = withPrevLocation(location, options.prevLocation);
  // Single blocker decision for every attempt, including popstate traversals:
  // the predicate sees the fully-shaped nextLocation (with prevLocation), and
  // the history handler only compensates a refused traversal.
  if (!options.bypassBlocker && !options.blockerChecked) {
    if (applyBlockerDecision(nextLocation, options)) return { blocked: true };
  }
  // Keep the committed screen so a rejected history write can roll back to it.
  // CSR tracks the last committed snapshot explicitly: an interrupted
  // (pending/optimistic) screen is never a rollback origin.
  const currentSnapshot = snapshotGetter();
  const originSnapshot =
    committedLocationRef.current &&
    currentSnapshot.status !== "active" &&
    currentSnapshot.status !== "error"
      ? lastCommittedSnapshotRef.current ?? currentSnapshot
      : currentSnapshot;
  const originData =
    originSnapshot === currentSnapshot
      ? new Map(dataStore.getState())
      : new Map(originSnapshot.data);
  let commitFailed = false;
  let commitFailure: unknown;
  const seq = ++navigationSeqRef.current;
  if (options.searchQueue) options.searchQueue.seq = seq;
  activeControllerRef.current?.abort();
  const controller = new AbortController();
  activeControllerRef.current = controller;
  const matches = matchRoutes(location.pathname, location, routesRef.current);
  if (
    routerConfig.warnOnUnmatchedRoutes &&
    matches.length === 0 &&
    !unmatchedRouteWarnings.has(location.pathname)
  ) {
    unmatchedRouteWarnings.add(location.pathname);
    console.warn(
      `[clear-safe-router] No route matched "${location.pathname}". ` +
        "Add a catch-all route ({ path: '*' }) or check the route path.",
    );
  }
  const data = new Map<string, unknown>();
  const errors = new Map<string, Error>();
  let needsLoading = false;
  let optimistic = false;
  const previousStatus = snapshotGetter().status;
  for (const match of matches) {
    const key = routeKey(match.route, location);
    const entry = cache.get(key);
    if (entry && (isCacheFresh(entry) || match.route.options.optimistic))
      data.set(key, entry.value);
    if (entry && match.route.options.optimistic) optimistic = true;
    // keepPreviousData: carry the committed value for this same route under
    // the previous location into the pending snapshot, so the element keeps
    // its data on screen while the new variant loads (same element by
    // construction: the value exists under this route's key). The cache is
    // not touched — only the loader commit writes it. Skipped after an error
    // commit: an error view must not sit on stale-looking data.
    if (match.route.options.keepPreviousData && !data.has(key) && previousStatus !== 'error') {
      const fromKey = from ? routeKey(match.route, from) : undefined;
      // BUG-CSR-R8: a pending navigation replaces dataStore with its SEEDED
      // map (values re-keyed to the new location), so the committed value is
      // no longer findable under the committed key. A superseding navigation
      // within the same pending window still needs it — fall back to the
      // loader commit's cache entry for the committed key.
      const previousValue =
        (fromKey ? dataStore.getState().get(fromKey) : undefined) ??
        (fromKey ? cache.get(fromKey)?.value : undefined);
      if (previousValue !== undefined) data.set(key, previousValue);
    }
    if (match.route.options.loader && !isCacheFresh(entry)) needsLoading = true;
  }
  try {
    // Phase 1 — beforeLoad guards, run for the whole matched chain (parent → leaf)
    // BEFORE any loader. The global hook runs first (with the leaf's params, as before);
    // a redirect or a thrown error at any level prevents the loader phase entirely.
    let guardFailed = false;
    if (matches.length > 0) {
      const leaf = matches.at(-1)!;
      const hooks: { hook: BeforeLoadHook; match: RouteMatch }[] = [];
      if (routerConfig.defaultBeforeLoad) hooks.push({ hook: routerConfig.defaultBeforeLoad, match: leaf });
      for (const match of matches)
        if (match.route.options.beforeLoad) hooks.push({ hook: match.route.options.beforeLoad as BeforeLoadHook, match });
      for (const { hook, match } of hooks) {
        if (seq !== navigationSeqRef.current || controller.signal.aborted) return { blocked: false };
        let redirected: RouterLocation | undefined;
        try {
          await hook({
            params: match.params,
            search: Object.fromEntries(new URLSearchParams(location.search)),
            urlSearchParams: new URLSearchParams(location.search),
            context: contextStore.getState(),
            // Same object as the eventual committed snapshot's location, so
            // guards and afterLoad hooks see identical shape (incl.
            // `prevLocation` — a guard can know where the user came from).
            location: nextLocation,
            // The navigation owns the signal (superseded by the next navigation),
            // so in-flight guard work can cancel itself. The seq check below is
            // the only supersede decision — a dead guard's redirect is discarded.
            signal: controller.signal,
            setContext: (update) => {
              // A superseded navigation's guard must not write the live
              // global context: once a newer navigation owns the screen, a
              // late setContext from the dead guard would overwrite it.
              if (seq !== navigationSeqRef.current || controller.signal.aborted)
                return;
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
              if ((options.redirectDepth ?? 0) >= REDIRECT_LIMIT)
                // Not a RedirectSignal: the guard chain rethrows it so the loop
                // is an explicit failure, not a silent route error.
                throw new RedirectLoopError(location.pathname);
              // Throws to interrupt the hook body; the chain below catches it.
              throw new RedirectSignal(target);
            },
          });
        } catch (error) {
          if (error instanceof RedirectSignal) {
            redirected = error.target;
          } else if (error instanceof RedirectLoopError) {
            // Rethrow: the outer catch reports the loop explicitly instead of
            // folding it into a guard failure.
            throw error;
          } else {
            const guardError = toError(error);
            // Global error maps are published state: a superseded navigation
            // must not write into them (its local `errors` entry is discarded
            // by the seq check before commit either way).
            if (seq === navigationSeqRef.current && !controller.signal.aborted)
              beforeLoadErrors.set(match.route.id, guardError);
            errors.set(match.route.id, guardError);
            guardFailed = true;
            break;
          }
        }
        if (redirected) {
          if (seq !== navigationSeqRef.current || controller.signal.aborted)
            return { blocked: false };
          // The user tried to reach `location` — after a redirect that attempted
          // URL stays `prevLocation` (e.g. for a "back to the page you wanted" link).
          const result = await loadLocation(redirected, {
            replace: true,
            prevLocation: { pathname: location.pathname, search: location.search },
            redirectDepth: (options.redirectDepth ?? 0) + 1,
            bypassBlocker: options.bypassBlocker,
            // A guard can normalize the query; never carry queued filters to
            // another page — only a same-path redirect keeps the queue.
            searchQueue:
              encodePathname(redirected.pathname) === nextLocation.pathname
                ? options.searchQueue
                : undefined,
          });
          if (result.blocked) {
            // The redirect target was blocked, so the previous screen stays.
            // If this redirect superseded an interrupted (pending/optimistic)
            // screen, no successor will commit it back: restore the origin
            // snapshot (CRR fa7cbab) instead of stranding the pending screen.
            const screen = snapshotGetter();
            if (screen.status === "pending" || screen.status === "optimistic") {
              setSnapshot(originSnapshot);
              dataStore.setState(new Map(originData));
              emit();
            }
            schedulePolling(originSnapshot.matches, originSnapshot.location);
            return { blocked: true };
          }
          return { blocked: false };
        }
      }
    }
    // Phase 2 — loaders, only when every guard on the chain passed. The target
    // snapshot is not published before this point: a loaderless or optimistic
    // route would otherwise mount its component while async guards are still
    // running and could still reject or redirect.
    if (!guardFailed) {
      if (seq !== navigationSeqRef.current || controller.signal.aborted) return { blocked: false };
      // Publish the intermediate snapshot only after guards pass. Skip an
      // active target snapshot when a real view transition will run: updating
      // the UI before its update callback would bypass the transition.
      const willAnimate =
        routerConfig.isAnimated && !!getRouterEnv().startViewTransition;
      if (optimistic || needsLoading || !willAnimate) {
        setSnapshot({
          ...snapshotGetter(),
          location: nextLocation,
          status: optimistic ? "optimistic" : needsLoading ? "pending" : "active",
          matches,
          data,
          errors,
        });
        dataStore.setState(new Map(data));
        emit();
      }
      for (const match of matches) {
        if (seq !== navigationSeqRef.current || controller.signal.aborted) return { blocked: false };
        // The schema contract is enforced on the commit path even for a fresh
        // cache hit: garbage in the URL is a route error (D5), not a silent
        // stale render. The value is not threaded into the loader — loaders keep
        // the raw string record (see .research/validate-search-design.md D1).
        const searchSchema = match.route.options.validateSearch;
        if (searchSchema) {
          try {
            searchSchema.parse(rawSearchParams(location.search));
          } catch (error) {
            const schemaError = toError(error);
            if (seq === navigationSeqRef.current && !controller.signal.aborted)
              loaderErrors.set(match.route.id, schemaError);
            errors.set(match.route.id, schemaError);
            break;
          }
        }
        try {
          const minDuration =
            match.route.options.minLoaderDuration ??
            routerConfig.defaultMinLoaderDuration;
          let value: unknown;
          if (
            match.route.options.loader &&
            minDuration &&
            !isCacheFresh(cache.get(routeKey(match.route, location)))
          ) {
            [value] = await Promise.all([
              runLoader(match, location, controller.signal),
              sleep(minDuration, controller.signal),
            ]);
          } else {
            value = await runLoader(match, location, controller.signal);
          }
          if (seq !== navigationSeqRef.current || controller.signal.aborted)
            return { blocked: false };
          if (match.route.options.loader)
            data.set(routeKey(match.route, location), value);
          loaderErrors.delete(match.route.id);
          beforeLoadErrors.delete(match.route.id);
        } catch (error) {
          const loaderError = toError(error);
          if (seq === navigationSeqRef.current && !controller.signal.aborted)
            loaderErrors.set(match.route.id, loaderError);
          errors.set(match.route.id, loaderError);
          break;
        }
      }
    } // end of the loader phase (skipped entirely when a beforeLoad guard failed)
    if (seq !== navigationSeqRef.current || controller.signal.aborted) return { blocked: false };
    // An invalidate that landed while this navigation was pending refreshed
    // the cache without touching the pending snapshot. Adopt any fresher
    // cache values for the keys this navigation carries, so the commit does
    // not resurrect the values loaded before that invalidate over them.
    for (const match of matches) {
      const key = routeKey(match.route, location);
      if (!data.has(key)) continue;
      const entry = cache.get(key);
      if (entry && entry.value !== data.get(key)) data.set(key, entry.value);
    }
    const status = errors.size ? ("error" as const) : ("active" as const);
    const committedSnapshot = { location: nextLocation, status, matches, data, errors };
    if (options.fromPop) {
      setSnapshot(committedSnapshot);
      dataStore.setState(new Map(data));
      committedLocationRef.current = nextLocation;
      lastCommittedSnapshotRef.current = committedSnapshot;
      getRouterEnv().replace(
        `${location.pathname}${location.search}`,
        location.state,
      );
      committedHistoryIndexRef.current = getRouterEnv().historyIndex?.();
      emit();
    } else {
      try {
        const pendingCommit = commitNow(committedSnapshot, options.replace, false, {
          seq,
          signal: controller.signal,
        });
        if (pendingCommit) await pendingCommit;
        if (seq !== navigationSeqRef.current || controller.signal.aborted) return { blocked: false };
      } catch (error) {
        commitFailed = true;
        commitFailure = error;
        if (seq === navigationSeqRef.current) {
          setSnapshot(originSnapshot);
          dataStore.setState(new Map(originData));
          emit();
          // The failed navigation bumped the sequence and stopped the previous
          // screen's poll timer; resume it for the restored screen.
          schedulePolling(originSnapshot.matches, originSnapshot.location);
        }
        throw error;
      }
    }
    // afterLoad is a successful-navigation hook: a navigation that committed
    // loader/guard/schema errors must not run it (or the global default) —
    // analytics-style post-commit work would otherwise fire for a page that
    // never successfully loaded.
    const afterLoadLeaf = !errors.size ? matches.at(-1) : undefined;
    if (afterLoadLeaf) {
      const hooks: AfterLoadHook[] = [];
      if (afterLoadLeaf.route.options.afterLoad)
        hooks.push(afterLoadLeaf.route.options.afterLoad as AfterLoadHook);
      if (routerConfig.defaultAfterLoad)
        hooks.push(routerConfig.defaultAfterLoad);
      for (const hook of hooks) {
        try {
          await hook({
            params: afterLoadLeaf.params,
            search: Object.fromEntries(new URLSearchParams(location.search)),
            urlSearchParams: new URLSearchParams(location.search),
            context: contextStore.getState(),
            // Same object as the committed snapshot's location, so afterLoad
            // sees `prevLocation` like every other hook argument.
            location: nextLocation,
          });
        } catch (error) {
          console.error(`[clear-safe-router] afterLoad failed for ${afterLoadLeaf.route.id}:`, error);
        }
      }
    }
    // A superseded navigation must not schedule for its stale location: by
    // the time a slow afterLoad finishes, a newer navigation may have armed
    // its own polling/GC, and scheduling here would clear that timer and
    // treat the live route's cache entries as inactive for GC.
    if (seq !== navigationSeqRef.current || controller.signal.aborted) return { blocked: false };
    schedulePolling(matches, location);
    scheduleGc(matches, location);
  } catch (error) {
    if (commitFailed && error === commitFailure) throw error;
    if (seq !== navigationSeqRef.current || controller.signal.aborted) return { blocked: false };
    if (error instanceof RedirectLoopError)
      console.error(`[clear-safe-router] ${error.message}`);
    const fallback = matches.at(-1);
    if (fallback) errors.set(fallback.route.id, toError(error));
    const errorSnapshot = { location: nextLocation, status: "error" as const, matches, data, errors };
    if (options.fromPop) {
      setSnapshot(errorSnapshot);
      dataStore.setState(new Map(data));
      // The browser has already moved to the popped URL even though its load
      // failed; the next navigation's prevLocation must point here, not to the
      // page before the popstate.
      committedLocationRef.current = nextLocation;
      lastCommittedSnapshotRef.current = errorSnapshot;
      // Re-evaluate polling even on a failed load: the old timer for the
      // previous location must not keep polling in the background.
      schedulePolling(matches, location);
      getRouterEnv().replace(
        `${location.pathname}${location.search}`,
        location.state,
      );
      committedHistoryIndexRef.current = getRouterEnv().historyIndex?.();
      emit();
      scheduleGc(matches, location);
    } else {
      try {
        const pendingCommit = commitNow(errorSnapshot, options.replace, false, {
          seq,
          signal: controller.signal,
        });
        if (pendingCommit) await pendingCommit;
        if (seq !== navigationSeqRef.current || controller.signal.aborted) return { blocked: false };
      } catch (error) {
        commitFailed = true;
        commitFailure = error;
        if (seq === navigationSeqRef.current) {
          setSnapshot(originSnapshot);
          dataStore.setState(new Map(originData));
          emit();
          schedulePolling(originSnapshot.matches, originSnapshot.location);
        }
        throw error;
      }
      schedulePolling(matches, location);
      // Arm GC for the outgoing entries on this error path too: the error
      // snapshot committed above, so the previous route is no longer active
      // and its cache entries should start collecting like on the main path.
      scheduleGc(matches, location);
    }
  }
  return { blocked: false };
};
/** Runs the beforeLoad guard chain (parent → leaf) for prefetch purposes only.
 * Returns whether real navigation would reach this route, plus a LOCAL context:
 * guards may call setContext (e.g. preparing a token for the loader), and that
 * value flows into the prefetch loaders — without ever touching the global
 * context store, so a parallel real navigation is unaffected.
 * Guards receive the prefetch attempt's own signal: a viewport/render prefetch
 * aborted by the caller or a router reset cancels in-flight guard work too.
 * Keep the hook-argument shape in sync with the guard phase of `loadLocation`. */
export const guardsAllowPrefetch = async (
  matches: RouteMatch[],
  location: RouterLocation,
  signal: AbortSignal,
): Promise<{ allowed: boolean; context: Record<string, unknown> }> => {
  if (matches.length === 0) return { allowed: true, context: { ...contextStore.getState() } };
  const leaf = matches.at(-1)!;
  const hooks: { hook: BeforeLoadHook; params: Record<string, string> }[] = [];
  if (routerConfig.defaultBeforeLoad) hooks.push({ hook: routerConfig.defaultBeforeLoad, params: leaf.params });
  for (const match of matches)
    if (match.route.options.beforeLoad) hooks.push({ hook: match.route.options.beforeLoad as BeforeLoadHook, params: match.params });
  // The whole chain (guard → loader) shares this local context; the global store
  // is never written.
  let localContext: Record<string, unknown> = { ...contextStore.getState() };
  for (const { hook, params } of hooks) {
    if (signal.aborted) return { allowed: false, context: localContext };
    try {
      await hook({
        params,
        search: Object.fromEntries(new URLSearchParams(location.search)),
        urlSearchParams: new URLSearchParams(location.search),
        context: localContext,
        location,
        signal,
        setContext: (update) => {
          localContext =
            typeof update === "function"
              ? (update as (previous: Record<string, unknown>) => Record<string, unknown>)(localContext)
              : update;
        },
        redirect: (to) => {
          const target =
            typeof to === "string"
              ? splitLocation(to)
              : { pathname: to.pathname, search: formatSearch(to.search), state: to.state };
          throw new RedirectSignal(target);
        },
      });
    } catch {
      // A thrown RedirectSignal (or any guard error) means real navigation
      // would not have reached this route — do not prefetch it.
      return { allowed: false, context: localContext };
    }
  }
  return { allowed: true, context: localContext };
};
export const schedulePolling = (
  matches: RouteMatch[],
  location: RouterLocation,
) => {
  if (pollTimer) clearInterval(pollTimer);
  const target = [...matches]
    .reverse()
    .find((match) => match.route.options.pollingInterval);
  if (!target) return;
  const seq = navigationSeqRef.current;
  const isActive = () => {
    const current = snapshotGetter();
    return seq === navigationSeqRef.current && current.status === 'active' &&
      isSameLocation(current.location, location);
  };
  pollTimer = setInterval(() => {
    if (!isActive()) return;
    void runLoader(
      target,
      location,
      new AbortController().signal,
      true,
      "polling",
    )
      .then((value) => {
        if (!isActive()) return;
        // A superseded flight resolves to the SUPERSEDED sentinel (a newer
        // navigation owns this key and already published fresh data): never
        // write the sentinel into the route data the way a real value would
        // land. revalidateLocations guards the same way.
        if (value === SUPERSEDED) return;
        // Only the data slice changes: data subscribers re-render from their own
        // store; the snapshot listeners may be woken by the loader's own emit,
        // but the snapshot object identity is unchanged so route/status/location
        // subscribers do not re-render. Catch the snapshot's data slice up in
        // place (same Map identity) so it never diverges from `dataStore`.
        dataStore.setState((previous) => {
          const next = new Map(previous);
          next.set(routeKey(target.route, location), value);
          return next;
        });
        snapshotGetter().data.set(routeKey(target.route, location), value);
        syncCacheSnapshot();
      })
      .catch((error) => console.error("[clear-safe-router] polling failed:", error));
  }, target.route.options.pollingInterval);
};
export const stopPolling = () => {
  if (pollTimer) clearInterval(pollTimer);
  pollTimer = undefined;
};
/** Supersede any in-flight navigation and stop polling, without clearing
 * router state. The seq bump makes every pending loadLocation bail at its
 * guards instead of committing (snapshot, history push, polling/GC arming)
 * after the fact. Wired into the React adapter's <Router> unmount cleanup:
 * without it, a navigation pending at unmount would still land afterwards. */
export const cancelInFlight = () => {
  confirmedPopBypassRef.current?.cancel();
  confirmedPopBypassRef.current = undefined;
  navigationSeqRef.current++;
  activeControllerRef.current?.abort();
  stopPolling();
};
