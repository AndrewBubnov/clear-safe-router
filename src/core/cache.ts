import {
  activeControllerRef,
  cache,
  cacheSnapshotStore,
  contextStore,
  flights,
  listeners,
  routeKey,
  snapshot,
  type CacheEntry,
  type Flight,
} from "./state";
import { routerConfig } from "./config";
import { sleep, toError } from "./match";
import type {
  CacheReason,
  CacheSnapshotEntry,
  RouteMatch,
  RouterLocation,
} from "./types";

/** Built-in freshness grace for prefetch results on ordinary routes: a prefetched
 * entry stays fresh over the route's own staleTime for this window. Routes
 * flagged `externalCache` bypass it entirely (staleTime 0). */
const PRELOAD_STALE_TIME = 30_000;

const isFresh = (entry?: CacheEntry) =>
  !!entry &&
  (Date.now() - entry.updatedAt < entry.staleTime ||
    (entry.reason === "prefetch" && (entry.prefetchedUntil ?? 0) > Date.now()));
const touch = (key: string, entry: CacheEntry) => {
  cache.delete(key);
  entry.lastUsed = Date.now();
  cache.set(key, entry);
};
const cancelGc = (entry: CacheEntry) => {
  if (entry.timer) clearTimeout(entry.timer);
  entry.timer = undefined;
  entry.gcExpiresAt = undefined;
};
const armGc = (key: string, entry: CacheEntry) => {
  if (!entry.gcTime || entry.timer) return;
  entry.gcExpiresAt = Date.now() + entry.gcTime;
  entry.timer = setTimeout(() => {
    if (cache.get(key) !== entry) return;
    cache.delete(key);
    syncCacheSnapshot();
  }, entry.gcTime);
};
const evict = () => {
  if (cache.size <= routerConfig.maxCacheSize) return;
  // Active entries are computed from the matched chain: a parent's key no longer
  // ends with the current URL once keys are route-scoped, so a set is required.
  const current = snapshot();
  const activeKeys = new Set(
    current.matches.map((match) => routeKey(match.route, current.location)),
  );
  while (cache.size > routerConfig.maxCacheSize) {
    let oldest: string | undefined;
    for (const key of cache.keys()) {
      if (!activeKeys.has(key)) {
        oldest = key;
        break;
      }
    }
    oldest ??= cache.keys().next().value;
    if (!oldest) break;
    const entry = cache.get(oldest);
    if (entry?.timer) clearTimeout(entry.timer);
    cache.delete(oldest);
  }
};
const buildCacheSnapshot = (): CacheSnapshotEntry[] => {
  const entries: CacheSnapshotEntry[] = [...cache.entries()].map(
    ([key, entry]) => {
      const url = key.slice(key.indexOf("|") + 1);
      const flight = flights.get(key);
      return {
        path: url,
        data: entry.value,
        timestamp: entry.updatedAt,
        staleTime: Number.isFinite(entry.staleTime)
          ? entry.staleTime
          : undefined,
        reason: entry.reason,
        gcExpiresAt: entry.gcExpiresAt ?? undefined,
        gcDuration: entry.gcTime,
        isCached: true,
        isLoading: !!flight && !flight.signal.aborted,
      };
    },
  );
  for (const [key, flight] of flights) {
    if (cache.has(key) || flight.signal.aborted) continue;
    entries.push({
      path: key.slice(key.indexOf("|") + 1),
      data: undefined,
      timestamp: Date.now(),
      staleTime: undefined,
      gcExpiresAt: undefined,
      gcDuration: undefined,
      isCached: false,
      isLoading: true,
    });
  }
  return entries;
};
export const syncCacheSnapshot = () =>
  cacheSnapshotStore.setState(
    routerConfig.enableCacheSnapshot ? buildCacheSnapshot() : [],
  );
export const emit = () => {
  if (routerConfig.enableCacheSnapshot)
    cacheSnapshotStore.setState(buildCacheSnapshot());
  // Isolate subscribers: one throwing listener must not stop the remaining
  // notifications or propagate into whatever operation emitted (navigation,
  // loader start/finish, polling) and poison its bookkeeping.
  listeners.forEach((listener) => {
    try {
      listener();
    } catch (error) {
      console.error("[clear-safe-router] snapshot subscriber failed:", error);
    }
  });
};
/** A flight superseded by a newer load (a navigation aborting a background
 * refetch, or a cache reset) resolves to this sentinel instead of a value:
 * the newer owner publishes the data, so late awaiters must not mistake the
 * resolution for the loader's own result and write it anywhere. The only
 * value-reading consumer is revalidateLocations, which skips everything on
 * the sentinel; the navigation path checks `controller.signal.aborted`
 * right after its await and discards the value anyway. */
export const SUPERSEDED = Symbol('clear-safe-router.superseded');
export const runLoader = (
  match: RouteMatch,
  location: RouterLocation,
  signal: AbortSignal,
  force = false,
  reason: CacheReason = "navigation",
  contextOverride?: Record<string, unknown>,
): Promise<unknown> => {
  const loader = match.route.options.loader;
  if (!loader) return Promise.resolve(undefined);
  // An already-aborted caller neither rides nor creates a flight: the abort
  // listener below would never fire (the event already happened), so the
  // flight would run un-aborted on its own controller and write the cache.
  if (signal.aborted) return Promise.resolve(undefined);
  const externalCache =
    match.route.options.externalCache ?? routerConfig.defaultExternalCache;
  const key = routeKey(match.route, location);
  const existing = flights.get(key);
  if (existing && !existing.signal.aborted) {
    if (
      signal === activeControllerRef.current?.signal &&
      existing.signal !== signal
    ) {
      if (existing.reason === "prefetch") {
        existing.adopt(signal, "navigation");
        return existing.promise;
      }
      existing.controller.abort();
      flights.delete(key);
    } else return existing.promise;
  }
  if (existing?.signal.aborted) {
    existing.controller.abort();
    flights.delete(key);
  }
  const cached = cache.get(key);
  if (!force && isFresh(cached)) {
    if (reason === "navigation") cancelGc(cached!);
    if (reason === "navigation" && cached?.reason === "prefetch") {
      cached.reason = "navigation";
      cached.staleTime = externalCache
        ? 0
        : match.route.options.staleTime ?? routerConfig.defaultStaleTime ?? 0;
      cached.prefetchedUntil = undefined;
    }
    touch(key, cached!);
    return Promise.resolve(cached!.value);
  }
  const token = {};
  const controller = new AbortController();
  const onAbort = () => flight.controller.abort();
  const flight: Flight = {
    controller,
    signal,
    token,
    promise: Promise.resolve(),
    reason,
    adopt: (nextSignal, nextReason) => {
      flight.signal.removeEventListener("abort", onAbort);
      flight.signal = nextSignal;
      flight.reason = nextReason;
      if (nextSignal.aborted) flight.controller.abort();
      else nextSignal.addEventListener("abort", onAbort, { once: true });
    },
  };
  let attempts = 0;
  // Was the cached entry GC-armed when this flight started? Invalidate parks
  // the timer for the flight's duration; if the flight is interrupted before
  // rewriting the entry, the finally re-arms it so the entry still expires on
  // schedule instead of leaking to LRU (CRR 4ae3a39).
  //
  // The parked entry itself is captured, not just its armed-ness: the flight
  // starts after invalidate parked the timer, so `cache.get(key)?.timer` is
  // already undefined at this point. A GC-able survivor is the same entry
  // object still cached with `gcTime` set and no timer; a rewritten or
  // replaced entry never qualifies (its own arming already ran or will).
  const parkedEntry = cache.get(key);
  const entryWasArmed = !!parkedEntry?.gcTime;
  let entryRewritten = false;
  const work = async (requestSignal: AbortSignal): Promise<unknown> => {
    attempts++;
    try {
      const value = await loader({
        // RouteNode erases `params` to `never` for variance; at runtime `match.params`
        // comes from matching this route's own pattern.
        params: match.params as never,
        search: Object.fromEntries(new URLSearchParams(location.search)),
        urlSearchParams: new URLSearchParams(location.search),
        context: contextOverride ?? contextStore.getState(),
        signal: requestSignal,
        attempt: attempts,
        location,
      });
      if (requestSignal.aborted || flights.get(key)?.token !== token)
        return SUPERSEDED;
      entryRewritten = true;
      const previous = cache.get(key);
      if (previous?.timer) clearTimeout(previous.timer);
      const staleTime =
        match.route.options.staleTime ?? routerConfig.defaultStaleTime ?? 0;
      // Flagged routes never claim freshness — the entry stays stale (0) even
      // for prefetch; ordinary routes keep the built-in prefetch grace.
      const entry: CacheEntry = {
        value,
        updatedAt: Date.now(),
        staleTime: externalCache
          ? 0
          : flight.reason === "prefetch"
            ? Math.max(staleTime, PRELOAD_STALE_TIME)
            : staleTime,
        reason: flight.reason,
        prefetchedUntil:
          !externalCache && flight.reason === "prefetch"
            ? Date.now() + Math.max(0, PRELOAD_STALE_TIME - staleTime)
            : undefined,
        gcTime: match.route.options.gcTime,
        lastUsed: Date.now(),
      };
      cache.set(key, entry);
      if (entry.gcTime) {
        const { matches, location: activeLocation } = snapshot();
        if (!matches.some((active) => routeKey(active.route, activeLocation) === key))
          armGc(key, entry);
      }
      evict();
      return value;
    } catch (error) {
      if (requestSignal.aborted || flights.get(key)?.token !== token)
        return SUPERSEDED;
      const normalized = toError(error);
      // Field-merge (CRR getRetry): a route-level retry replaces count/delay,
      // while shouldRetry falls back to the global predicate when omitted.
      const routeRetry = match.route.options.retry;
      const globalRetry = routerConfig.defaultRetry;
      const count =
        routeRetry !== undefined
          ? typeof routeRetry === "number"
            ? routeRetry
            : routeRetry.count ?? 0
          : typeof globalRetry === "number"
            ? globalRetry
            : globalRetry?.count ?? 0;
      const delay =
        routeRetry !== undefined
          ? typeof routeRetry === "number"
            ? 0
            : routeRetry.delay ?? 0
          : typeof globalRetry === "number"
            ? 0
            : globalRetry?.delay ?? 0;
      const shouldRetry =
        (typeof routeRetry === "object" ? routeRetry?.shouldRetry : undefined) ??
        (typeof globalRetry === "object" ? globalRetry?.shouldRetry : undefined);
      let retryAllowed = attempts <= count;
      if (retryAllowed && shouldRetry) {
        try {
          retryAllowed = !!shouldRetry(normalized, attempts);
        } catch {
          retryAllowed = false;
        }
      }
      if (retryAllowed) {
        if (delay) await sleep(delay, requestSignal);
        // An abort during the retry pause is a supersede, not a failure: the
        // navigation is already someone else's — resolve quietly instead of
        // throwing the original error into the error maps.
        if (requestSignal.aborted) return SUPERSEDED;
        return work(requestSignal);
      }
      throw normalized;
    }
  };
  const onFlightAbort = () => {
    if (flights.get(key)?.token === token) flights.delete(key);
  };
  flight.signal.addEventListener("abort", onAbort, { once: true });
  controller.signal.addEventListener("abort", onFlightAbort, {
    once: true,
  });
  flights.set(key, flight);
  // Assign the real promise BEFORE emitting: emit notifies subscribers while
  // the flight is registered, and anything reading flights.get(key).promise
  // (invalidate awaiting it, deduped loads) must never see the placeholder.
  flight.promise = work(controller.signal).finally(() => {
    flight.signal.removeEventListener("abort", onAbort);
    controller.signal.removeEventListener("abort", onFlightAbort);
    // Only a flight that is still the owner cleans up and notifies: a flight
    // superseded by a navigation was already replaced (the new flight emits),
    // and an aborted one changed nothing — waking subscribers here would be a
    // spurious no-op emit.
    if (flights.get(key)?.token === token) {
      flights.delete(key);
      emit();
    }
    // Interrupted before rewriting: the parked GC-able entry must not be left
    // immortal — re-arm from now so it still expires on schedule. Runs even
    // when this flight was already evicted from `flights` by the abort path
    // (onFlightAbort deletes the record before the promise settles).
    if (entryWasArmed && !entryRewritten && cache.get(key) === parkedEntry)
      syncEntryGc(key, parkedEntry!);
  });
  emit();
  return flight.promise;
};
export const isCacheFresh = isFresh;
export const clearCacheAndFlights = () => {
  for (const flight of flights.values()) flight.controller.abort();
  for (const entry of cache.values())
    if (entry.timer) clearTimeout(entry.timer);
  cache.clear();
  flights.clear();
};
export const pauseGc = (entry?: CacheEntry) => {
  if (!entry) return;
  cancelGc(entry);
};
export const syncEntryGc = (key: string, entry: CacheEntry) => {
  if (!entry.gcTime) return;
  const { matches, location: activeLocation } = snapshot();
  if (matches.some((active) => routeKey(active.route, activeLocation) === key))
    cancelGc(entry);
  else armGc(key, entry);
};
export const scheduleGc = (matches: RouteMatch[], location: RouterLocation) => {
  const activeKeys = new Set(
    matches.map((match) => routeKey(match.route, location)),
  );
  for (const [key, entry] of cache) {
    if (activeKeys.has(key)) cancelGc(entry);
    else armGc(key, entry);
  }
  syncCacheSnapshot();
};
