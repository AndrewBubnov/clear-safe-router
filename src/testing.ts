/**
 * Test utilities for the headless core — the shipped version of the
 * memory-env + reset/restore boilerplate every test suite otherwise copies
 * by hand. Core-only on purpose: nothing here imports React or touches the
 * DOM, and this entry is never imported by the main bundle, so it adds no
 * weight to `clear-safe-router` or `clear-safe-router/core` consumers.
 * Mounting a real <Router> (and any React rendering assertions) stays with
 * the consumer's own test setup (e.g. Testing Library) on top of the env
 * and isolation this module provides.
 */
import { resetRouterState, setRouterConfig, subscribeToPopState } from './core/actions';
import { configureRouter, routerConfig } from './core/config';
import {
  getRouterEnv,
  setRouterEnv,
  type EnvScrollElement,
  type RouterEnv,
} from './core/env';
import { encodePathname, encodeSearch, isSameLocation, splitLocation } from './core/match';
import { contextStore, snapshot, subscribe } from './core/state';
import type { RouteNode, RouterSnapshot } from './core/types';

export { snapshot, subscribe };

export type MemoryHistoryEntry = {
  pathname: string;
  search: string;
  state: unknown;
};

/** A `RouterEnv` with a real in-memory history stack plus test controls. */
export type MemoryRouterEnv = RouterEnv & {
  /** Snapshot of the history entries (oldest first). */
  entries(): readonly MemoryHistoryEntry[];
  /** Current history index. */
  index(): number;
  /** Operation log: `push:<url>` / `replace:<url>` / `back` / `forward`
   * for traversals that actually moved. */
  log(): readonly string[];
  /** Simulate an *external* URL change (the browser moved first, popstate
   * second): rewrites the current entry in place without logging. */
  setCurrent(url: string, state?: unknown): void;
  /** Fire popstate listeners manually (pairs with `setCurrent`). */
  emitPopState(): void;
  /** Set visibility and notify visibility listeners on change. */
  setVisible(visible: boolean): void;
  /** Fire online listeners (revalidation-on-reconnect surface). */
  emitOnline(): void;
  /** Register a scrollable element stub for `elementById` lookups. */
  registerElement(id: string, init?: Partial<EnvScrollElement>): EnvScrollElement;
};

export type CreateMemoryEnvOptions = {
  smallTouchDevice?: boolean;
  visible?: boolean;
};

/**
 * A complete in-memory `RouterEnv`: an entry stack with an index (push
 * truncates forward entries, back/forward move and emit popstate
 * synchronously per the env contract), a window-scroll position store,
 * element stubs for container scroll restoration, and visibility/online
 * controls. `startViewTransition` is intentionally absent — commits are
 * synchronous, like an engine without view transitions.
 */
export const createMemoryEnv = (
  initialUrl = '/',
  options: CreateMemoryEnvOptions = {},
): MemoryRouterEnv => {
  const parse = (url: string, state: unknown): MemoryHistoryEntry => {
    // Normalize to the browser spelling (like navigate does): the router
    // stores paths/search percent-encoded, so a raw initial entry would
    // never compare equal and the first render would push a duplicate.
    const { pathname, search } = splitLocation(url);
    return { pathname: encodePathname(pathname), search: encodeSearch(search), state: state ?? null };
  };
  const entries: MemoryHistoryEntry[] = [parse(initialUrl, null)];
  const logArr: string[] = [];
  const popListeners = new Set<() => void>();
  const visibilityListeners = new Set<() => void>();
  const onlineListeners = new Set<() => void>();
  const elements = new Map<string, EnvScrollElement>();
  let index = 0;
  let visible = options.visible ?? true;
  const windowScroll = { top: 0, left: 0 };

  const current = () => entries[index]!;
  const notify = (listeners: Set<() => void>) => {
    for (const listener of [...listeners]) listener();
  };
  const subscribeTo = (set: Set<() => void>, listener: () => void) => {
    set.add(listener);
    return () => {
      set.delete(listener);
    };
  };
  const go = (delta: number) => {
    if (!Number.isInteger(delta)) return;
    const next = Math.min(entries.length - 1, Math.max(0, index + delta));
    if (next === index) return;
    index = next;
    logArr.push(delta < 0 ? 'back' : 'forward');
    notify(popListeners);
  };

  return {
    entries: () => entries.map((entry) => ({ ...entry })),
    index: () => index,
    log: () => [...logArr],
    setCurrent: (url, state) => {
      entries[index] = parse(url, state);
    },
    emitPopState: () => notify(popListeners),
    setVisible: (next) => {
      if (next === visible) return;
      visible = next;
      notify(visibilityListeners);
    },
    emitOnline: () => notify(onlineListeners),
    registerElement: (id, init = {}) => {
      const element: EnvScrollElement = {
        scrollHeight: 1000,
        clientHeight: 100,
        scrollTop: 0,
        scrollLeft: 0,
        ...init,
      };
      elements.set(id, element);
      return element;
    },
    currentLocation: () => ({ ...current() }),
    currentUrl: () => `${current().pathname}${current().search}`,
    hash: () => '',
    push: (url, state) => {
      entries.splice(index + 1);
      entries.push(parse(url, state));
      index = entries.length - 1;
      logArr.push(`push:${url}`);
    },
    replace: (url, state) => {
      entries[index] = parse(url, state);
      logArr.push(`replace:${url}`);
    },
    back: () => go(-1),
    forward: () => go(1),
    historyIndex: () => index,
    go,
    onPopState: (listener) => subscribeTo(popListeners, listener),
    scrollTo: (scrollOptions) => {
      if (scrollOptions.top !== undefined) windowScroll.top = scrollOptions.top;
      if (scrollOptions.left !== undefined) windowScroll.left = scrollOptions.left;
    },
    scrollPos: () => ({ ...windowScroll }),
    elementById: (id) => elements.get(id) ?? null,
    scrollElementTo: (element, scrollOptions) => {
      if (scrollOptions.top !== undefined) element.scrollTop = scrollOptions.top;
      if (scrollOptions.left !== undefined) element.scrollLeft = scrollOptions.left;
    },
    elementScrollPos: (element) => ({ top: element.scrollTop, left: element.scrollLeft }),
    isSmallTouchDevice: () => options.smallTouchDevice ?? false,
    isVisible: () => visible,
    onVisibilityChange: (listener) => subscribeTo(visibilityListeners, listener),
    onOnline: (listener) => subscribeTo(onlineListeners, listener),
  };
};

export type WaitForSnapshotOptions = {
  /** Milliseconds to wait before rejecting. Under fake timers the caller
   * advances clocks itself; the timeout only fires when timers advance. */
  timeout?: number;
};

/**
 * Resolve with the first snapshot satisfying `predicate` (checked immediately
 * and on every publish). Rejects after the timeout with the last observed
 * status/location, plus the predicate's own error if it kept throwing.
 */
const waitForSnapshotWithSignal = (
  predicate: (snapshot: RouterSnapshot) => boolean,
  options: WaitForSnapshotOptions = {},
  signal?: AbortSignal,
): Promise<RouterSnapshot> => {
  const timeoutMs = options.timeout ?? 1000;
  return new Promise<RouterSnapshot>((resolve, reject) => {
    const rejectDisposed = () => reject(new Error('Test router has been disposed'));
    if (signal?.aborted) {
      rejectDisposed();
      return;
    }
    let settled = false;
    let predicateError: unknown;
    // `timer`/`unsubscribe` are initialized before the first check() below,
    // so finish() can reference them safely from any callback path.
    const finish = (action: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      unsubscribe();
      signal?.removeEventListener('abort', onAbort);
      action();
    };
    const onAbort = () => finish(rejectDisposed);
    const check = () => {
      if (settled) return;
      const current = snapshot();
      let ok = false;
      try {
        ok = predicate(current);
      } catch (error) {
        predicateError = error;
      }
      if (ok) finish(() => resolve(current));
    };
    const timer = setTimeout(() => {
      const current = snapshot();
      const detail =
        predicateError !== undefined
          ? ` (predicate threw: ${predicateError instanceof Error ? predicateError.message : String(predicateError)})`
          : '';
      finish(() =>
        reject(
          new Error(
            `waitForSnapshot timed out after ${timeoutMs}ms ` +
              `(status=${current.status}, location=${current.location.pathname}${current.location.search})${detail}`,
          ),
        ),
      );
    }, timeoutMs);
    const unsubscribe = subscribe(check);
    signal?.addEventListener('abort', onAbort, { once: true });
    check();
  });
};

const createSnapshotWaiters = (signal?: AbortSignal) => {
  const waitForSnapshot = (
    predicate: (snapshot: RouterSnapshot) => boolean,
    options?: WaitForSnapshotOptions,
  ) => waitForSnapshotWithSignal(predicate, options, signal);

  const waitForLocation = (
    location: string | { pathname: string; search?: string },
    options?: WaitForSnapshotOptions,
  ) => {
    // The router stores locations percent-encoded; normalize the target the
    // same way (both argument forms) so a raw non-ASCII target waits for the
    // page it actually opened instead of timing out.
    const target =
      typeof location === 'string'
        ? (() => {
            const { pathname, search } = splitLocation(location);
            return { pathname: encodePathname(pathname), search: encodeSearch(search) };
          })()
        : { pathname: encodePathname(location.pathname), search: encodeSearch(location.search ?? '') };
    return waitForSnapshot((current) => isSameLocation(current.location, target), options);
  };

  const waitForStatus = (status: RouterSnapshot['status'], options?: WaitForSnapshotOptions) =>
    waitForSnapshot((current) => current.status === status, options);

  return { waitForSnapshot, waitForLocation, waitForStatus };
};

/** Snapshot subscriptions that resolve on a matching publish or reject on timeout. */
export const { waitForSnapshot, waitForLocation, waitForStatus } = createSnapshotWaiters();

export type SetupTestRouterOptions = {
  routes: RouteNode;
  /** Env to install; defaults to a fresh `createMemoryEnv(initialUrl)`. */
  env?: RouterEnv;
  /** Initial URL for the default memory env. Ignored when `env` is given. */
  initialUrl?: string;
  /** Router context applied after the reset (reset clears context). */
  context?: Record<string, unknown>;
  maxCacheSize?: number;
};

export type TestRouterHandle = {
  env: RouterEnv;
  /** Reset router state, restore the previously installed env and the
   * previously saved `routerConfig` (including removing keys added while
   * set up), and reject pending waits started through this handle.
   * Safe to call more than once. */
  dispose(): void;
  getSnapshot(): RouterSnapshot;
  waitForSnapshot: typeof waitForSnapshot;
  waitForLocation: typeof waitForLocation;
  waitForStatus: typeof waitForStatus;
};

/**
 * Set up an isolated core router for one test, in the only order that works
 * for a process-global singleton: save env + config → install env →
 * `resetRouterState()` (it reads the initial location from the env) → apply
 * context → register routes. Pair with `handle.dispose()` in `afterEach`.
 * Rendering a React tree remains the caller's own setup step (e.g. Testing
 * Library) — this helper deliberately stays DOM- and React-free.
 */
export const setupTestRouter = (options: SetupTestRouterOptions): TestRouterHandle => {
  const previousEnv = getRouterEnv();
  const previousConfig = { ...routerConfig };
  const env = options.env ?? createMemoryEnv(options.initialUrl ?? '/');
  setRouterEnv(env);
  resetRouterState();
  if (options.context) contextStore.setState({ ...options.context });
  setRouterConfig(options.routes, options.maxCacheSize);
  const offPopState = subscribeToPopState(env);
  const lifetime = new AbortController();
  const dispose = () => {
    if (lifetime.signal.aborted) return;
    lifetime.abort();
    offPopState();
    setRouterEnv(previousEnv);
    // Reset reads the current env to build the idle snapshot.
    resetRouterState();
    const currentConfig = routerConfig as unknown as Record<string, unknown>;
    for (const key of Object.keys(currentConfig))
      if (!(key in previousConfig)) delete currentConfig[key];
    configureRouter(previousConfig);
  };
  return {
    env,
    dispose,
    getSnapshot: snapshot,
    ...createSnapshotWaiters(lifetime.signal),
  };
};
