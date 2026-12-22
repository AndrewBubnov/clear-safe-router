/**
 * Browser implementation of the platform seam. Lives in the adapter layer:
 * importing it requires DOM lib types, while `core/env.ts` stays DOM-free.
 * The React barrel (`src/runtime/index.ts`) wires it when a window exists.
 */
import type { RouterEnv } from './core/env';

const currentUrl = () => `${window.location.pathname}${window.location.search}`;
// Keep the URL of entries created by this adapter for browsers without the
// Navigation API. Leave app-owned history.state intact.
let knownUrls: string[] = [];
let knownIndex = 0;
const findKnownIndex = () => {
  const url = currentUrl();
  if (knownUrls[knownIndex] === url) return knownIndex;
  const first = knownUrls.indexOf(url);
  if (first < 0 || first !== knownUrls.lastIndexOf(url)) return undefined;
  return first;
};
const rememberCurrentEntry = () => {
  const index = findKnownIndex();
  if (index === undefined) {
    knownUrls = [currentUrl()];
    knownIndex = 0;
  } else {
    knownIndex = index;
  }
};

export const browserEnv: RouterEnv = {
  currentLocation: () => ({
    pathname: window.location.pathname,
    search: window.location.search,
    state: window.history.state,
  }),
  currentUrl,
  push: (url, state) => {
    rememberCurrentEntry();
    window.history.pushState(state ?? null, '', url);
    knownUrls.splice(++knownIndex, knownUrls.length, currentUrl());
  },
  replace: (url, state) => {
    rememberCurrentEntry();
    window.history.replaceState(state ?? null, '', url);
    knownUrls[knownIndex] = currentUrl();
  },
  back: () => window.history.back(),
  forward: () => window.history.forward(),
  historyIndex: () => {
    const navigation = (window as Window & { navigation?: { currentEntry?: { index: number } } }).navigation;
    const nativeIndex = navigation?.currentEntry?.index;
    return nativeIndex === undefined || nativeIndex < 0 ? findKnownIndex() : nativeIndex;
  },
  go: (delta) => window.history.go(delta),
  onPopState: (listener) => {
    window.addEventListener('popstate', listener);
    return () => window.removeEventListener('popstate', listener);
  },
  startViewTransition: (write, durationMs) => {
    if (durationMs !== undefined)
      document.documentElement.style.setProperty(
        '--pg-transition-duration',
        `${durationMs}ms`,
      );
    const resetDurationVar = () => {
      if (durationMs !== undefined)
        document.documentElement.style.removeProperty('--pg-transition-duration');
    };
    let called = false;
    const run = () => {
      called = true;
      write();
    };
    // A skipped transition never invokes the update callback, but its
    // ready/finished promises reject — the same platform failure as a
    // throwing startViewTransition, so it gets the same fallback: run the
    // write directly instead of stranding it. (`ready` covers the skip
    // signal; `finished` is the duration-var reset, as before.)
    const fallback = () => {
      if (!called) run();
    };
    try {
      const transition = document.startViewTransition(run);
      // The CSS variable is a one-transition override: reset it when the
      // transition settles so later transitions use their own duration.
      transition.finished?.then(resetDurationVar, resetDurationVar);
      transition.ready?.catch(fallback);
    } catch {
      resetDurationVar();
      fallback();
    }
  },
  scrollTo: (options) => {
    // `behavior: 'instant'` is a recent ScrollBehavior value: older engines
    // reject the whole call silently — fall back to a plain jump.
    if ((options as { behavior?: string }).behavior === 'instant') {
      const { behavior: _behavior, ...rest } = options as { behavior?: string; top?: number; left?: number };
      void _behavior;
      window.scrollTo(rest);
      return;
    }
    window.scrollTo(options);
  },
  scrollPos: () => ({
    top: document.scrollingElement?.scrollTop ?? window.scrollY,
    left: document.scrollingElement?.scrollLeft ?? window.scrollX,
  }),
  elementById: (id) => document.getElementById(id),
  scrollElementTo: (element, options) => {
    // The element contract is structural; in a browser it is always a real
    // Element, which has `scrollTo`. Same 'instant' fallback as window scrollTo.
    if ((options as { behavior?: string }).behavior === 'instant') {
      const { behavior: _behavior, ...rest } = options as { behavior?: string; top?: number; left?: number };
      void _behavior;
      (element as HTMLElement).scrollTo(rest);
      return;
    }
    (element as HTMLElement).scrollTo(options as ScrollToOptions);
  },
  elementScrollPos: (element) => ({
    top: (element as HTMLElement).scrollTop,
    left: (element as HTMLElement).scrollLeft,
  }),
  isSmallTouchDevice: () =>
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(pointer: coarse)').matches &&
    window.matchMedia('(max-width: 768px)').matches,
  isVisible: () => document.visibilityState === 'visible',
  onVisibilityChange: (listener) => {
    const handler = () => listener();
    document.addEventListener('visibilitychange', handler);
    return () => document.removeEventListener('visibilitychange', handler);
  },
  onOnline: (listener) => {
    window.addEventListener('online', listener);
    return () => window.removeEventListener('online', listener);
  },
};
