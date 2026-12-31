/**
 * Runtime barrel for the React adapter. The framework-free kernel lives in
 * `../core`; everything here is the React glue (hooks) plus re-exports of the
 * core's public surface for the top-level `index.tsx`.
 */
import type { BlockerState, RouterRuntime } from "../core/types";
import {
  handlePopState,
  processBlockedTarget,
  setRouterConfig,
  resetRouterState,
  setupRevalidation,
  submitRouteAction,
  updateSearchParams,
  updateRouteSearch,
  navigate,
  invalidate,
  prefetch,
  resolveRouteId,
} from "../core/actions";
import { restoreScrollNow } from "../core/scroll";
import { cancelInFlight, stopPolling } from "../core/navigate";
import { blockedMetaRef, blockedTargetStore, blockerStateStore } from "../core/state";
import { emit as emitSnapshot, syncCacheSnapshot } from "../core/cache";
import { resolveTarget } from "../core/match";
import { configureRouter, routerConfig } from "../core/config";
import {
  readRouteData,
  useRouteData,
  useRouterSnapshot,
  useRouterContext,
  mergeContext,
  useCacheSnapshotValue,
  useBlockerStateValue,
  useBlockedTargetValue,
  useLinkState,
} from "./hooks";
import { browserEnv } from "../browser-env";
import { setRouterEnv, getRouterEnv, nullEnv } from "../core/env";
import { LAZY_MARKER } from "../core/constants";
import type { LazyModule } from "../core/types";
import type { RouteMatch } from "../core/types";

// The adapter wires the browser platform exactly once and only when no host
// env is already installed: importing utilities must not clobber an env that
// a headless host (or a test) configured before importing this barrel.
// A DOM is required — `browserEnv` reads both `window` and `document`.
if (
  getRouterEnv() === nullEnv &&
  typeof window !== "undefined" &&
  typeof document !== "undefined"
)
  setRouterEnv(browserEnv);

// Pure config wiring, not environment detection: the adapter prefetch hook
// must be present before any Link/prefetch call, including tests that drive
// `routerRuntime.prefetch` without rendering `<Router>`.
/** The lazy definition behind a route component: the definition itself, or
 * the inner definition of a memo(...) wrap — the same shapes resolveComponent
 * unwraps at render time. Plain React.lazy/memo components have no importFn
 * to warm and return undefined. */
const lazyDefinitionOf = (component: unknown): LazyModule | undefined => {
  if (!component || typeof component !== 'object') return undefined;
  if (LAZY_MARKER in component) return component as LazyModule;
  const inner = (component as { type?: unknown }).type;
  if (inner && typeof inner === 'object' && LAZY_MARKER in inner) return inner as LazyModule;
  return undefined;
};
// Warm every matched route's chunk, not just the leaf: a lazy layout's chunk
// is needed to render the static leaf below it. Warming is best-effort - a
// failed chunk load surfaces again (and retries) on the real navigation, so
// the rejection is swallowed here instead of escaping as unhandled.
const warmLazyChunks = ((matches: RouteMatch[]) => {
  for (const match of matches) {
    const component = (match.route.options as { component?: unknown }).component;
    const definition = lazyDefinitionOf(component);
    if (definition) void definition.importFn().catch(() => {});
  }
}) as ((matches: RouteMatch[]) => void) & { __warmsLazyChunks?: true };
warmLazyChunks.__warmsLazyChunks = true;
// Chain instead of assign: a host that configured its own `onPrefetch` before
// importing the adapter keeps it. The marker makes a module re-evaluation
// (HMR) idempotent instead of stacking the hook.
const existingOnPrefetch = routerConfig.onPrefetch as typeof warmLazyChunks | undefined;
if (existingOnPrefetch?.__warmsLazyChunks) {
  // already wired
} else if (existingOnPrefetch) {
  const hostHook = existingOnPrefetch;
  routerConfig.onPrefetch = (matches) => {
    hostHook(matches);
    warmLazyChunks(matches);
  };
} else {
  routerConfig.onPrefetch = warmLazyChunks;
}
// The dev signal is an adapter concern: the core stays Vite-free. Library
// convention — bare `process.env.NODE_ENV`, NOT `import.meta.env.DEV`: the
// latter is statically replaced by THIS package's lib build (baked `false` for
// every consumer), while NODE_ENV is replaced by the consumer's own bundler
// with the consumer's mode. Any guard wrapper (typeof/try/catch) defeats the
// minifier's fold of the dev-warning sites; unbundled native-ESM/CDN without
// a process global throws at load instead.
const isDevBuild = process.env.NODE_ENV !== "production";
routerConfig.warnOnUnmatchedRoutes = isDevBuild;
routerConfig.warnOnHiddenChildren = isDevBuild;

export const routerRuntime: RouterRuntime = { navigate, invalidate, prefetch };
export const setBlockerStatus = (state: BlockerState) =>
  blockerStateStore.setState(state);
export const getBlockedTarget = () => blockedTargetStore.getState();
export const resetBlockedTarget = () => {
  blockedTargetStore.setState(null);
  blockedMetaRef.current = null;
  emitSnapshot();
};
export {
  configureRouter,
  routerConfig,
  handlePopState,
  processBlockedTarget,
  setRouterConfig,
  resetRouterState,
  setupRevalidation,
  submitRouteAction,
  updateSearchParams,
  updateRouteSearch,
  restoreScrollNow,
  stopPolling,
  cancelInFlight,
  resolveTarget,
  syncCacheSnapshot,
  navigate,
  invalidate,
  prefetch,
  resolveRouteId,
};
export {
  readRouteData,
  useRouteData,
  useRouterSnapshot,
  useRouterContext,
  useLinkState,
  mergeContext,
  useCacheSnapshotValue,
  useBlockerStateValue,
  useBlockedTargetValue,
};
