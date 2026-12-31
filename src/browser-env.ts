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
  hash: () => window.location.hash,
  push: (url, state) => {
    rememberCurrentEntry();
    window.history.pushState(state ?? null, '', url);
    knownUrls.splice(++knownIndex, knownUrls.length, currentUrl());
  },
  replace: (url, state) => {
    rememberCurrentEntry();
    const { pathname, search, hash } = window.location;
    // The router only owns pathname + search. Keep a native anchor on a same-URL commit.
    window.history.replaceState(state ?? null, '', url === pathname + search ? url + hash : url);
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
  startViewTransition: (write) => {
    let called = false;
    const run = () => {
      if (called) return;
      called = true;
      write();
    };
    // A transition can be skipped before the update callback runs. Commit
    // directly on rejection and ignore a native callback that arrives later.
    try {
      const transition = document.startViewTransition(run);
      transition.ready?.catch(run);
      transition.finished?.catch(() => {});
    } catch {
      run();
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
