import { afterEach, describe, expect, it, vi } from 'vitest';
import { browserEnv } from '../../src/browser-env';

const DURATION_VAR = '--pg-transition-duration';

const stubStartViewTransition = (impl: (callback: () => void) => { finished: Promise<unknown> }) => {
  Object.defineProperty(document, 'startViewTransition', { value: impl, configurable: true });
};

const stubMatchMedia = (results: Record<string, boolean>) => {
  Object.defineProperty(window, 'matchMedia', {
    value: (query: string) => ({ matches: results[query] ?? false }),
    configurable: true,
  });
};

afterEach(() => {
  vi.restoreAllMocks();
  Reflect.deleteProperty(document, 'startViewTransition');
  Reflect.deleteProperty(document, 'scrollingElement');
  Reflect.deleteProperty(document, 'visibilityState');
  Reflect.deleteProperty(window, 'matchMedia');
  document.documentElement.style.removeProperty(DURATION_VAR);
  window.history.replaceState(null, '', '/');
});

describe('browserEnv location and history', () => {
  it('reads and writes the current location', () => {
    window.history.replaceState({ tag: 1 }, '', '/a?x=1');
    expect(browserEnv.currentLocation()).toEqual({ pathname: '/a', search: '?x=1', state: { tag: 1 } });
    expect(browserEnv.currentUrl()).toBe('/a?x=1');

    browserEnv.push('/b', { tag: 2 });
    expect(window.location.pathname).toBe('/b');
    expect(window.history.state).toEqual({ tag: 2 });

    browserEnv.replace('/c?y=2', null);
    expect(browserEnv.currentUrl()).toBe('/c?y=2');
    expect(window.history.state).toBeNull();
  });

  it('notifies popstate subscribers until unsubscribed', () => {
    const listener = vi.fn();
    const off = browserEnv.onPopState(listener);
    window.dispatchEvent(new Event('popstate'));
    expect(listener).toHaveBeenCalledTimes(1);
    off();
    window.dispatchEvent(new Event('popstate'));
    expect(listener).toHaveBeenCalledTimes(1);
  });
});

describe('browserEnv startViewTransition', () => {
  it('runs the write callback through document.startViewTransition', async () => {
    const write = vi.fn();
    stubStartViewTransition((callback) => {
      callback();
      return { finished: Promise.resolve() };
    });
    browserEnv.startViewTransition!(write);
    expect(write).toHaveBeenCalledTimes(1);
    await Promise.resolve();
  });

  it('sets the duration CSS variable and resets it when the transition finishes', async () => {
    let resolveFinished!: () => void;
    const finished = new Promise<void>(resolve => { resolveFinished = resolve; });
    stubStartViewTransition((callback) => {
      callback();
      return { finished };
    });
    browserEnv.startViewTransition!(() => {}, 250);
    expect(document.documentElement.style.getPropertyValue(DURATION_VAR)).toBe('250ms');

    resolveFinished();
    await finished;
    await Promise.resolve();
    expect(document.documentElement.style.getPropertyValue(DURATION_VAR)).toBe('');
  });

  it('falls back to a direct write when the transition is skipped', async () => {
    // A skipped transition never invokes the update callback; ready/finished
    // reject instead. Same platform failure as a throwing
    // startViewTransition, so the write must still run (exactly once)
    // rather than being stranded.
    stubStartViewTransition(() => ({
      ready: Promise.reject(new Error('transition skipped')),
      finished: Promise.reject(new Error('transition skipped')),
    }) as unknown as { finished: Promise<unknown> });
    const write = vi.fn();
    browserEnv.startViewTransition!(write);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(write).toHaveBeenCalledTimes(1);
  });

  it('falls back to a direct write when startViewTransition is unavailable or throws', () => {
    const write = vi.fn();
    // jsdom has no startViewTransition: the call itself throws and the
    // fallback must still run the write (and clear the duration variable).
    browserEnv.startViewTransition!(write, 250);
    expect(write).toHaveBeenCalledTimes(1);
    expect(document.documentElement.style.getPropertyValue(DURATION_VAR)).toBe('');

    const writeAfterThrow = vi.fn();
    stubStartViewTransition(() => { throw new Error('unsupported'); });
    browserEnv.startViewTransition!(writeAfterThrow, 250);
    expect(writeAfterThrow).toHaveBeenCalledTimes(1);
    expect(document.documentElement.style.getPropertyValue(DURATION_VAR)).toBe('');
  });
});

describe('browserEnv scrolling', () => {
  it('strips behavior for instant window scrolls and passes other options through', () => {
    const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    browserEnv.scrollTo({ top: 10, left: 5, behavior: 'instant' });
    expect(scrollTo).toHaveBeenCalledWith({ top: 10, left: 5 });

    browserEnv.scrollTo({ top: 20, behavior: 'smooth' });
    expect(scrollTo).toHaveBeenLastCalledWith({ top: 20, behavior: 'smooth' });
  });

  it('reads scroll positions from the scrolling element, falling back to window', () => {
    Object.defineProperty(document, 'scrollingElement', {
      value: { scrollTop: 11, scrollLeft: 7 },
      configurable: true,
    });
    expect(browserEnv.scrollPos()).toEqual({ top: 11, left: 7 });

    Object.defineProperty(document, 'scrollingElement', { value: null, configurable: true });
    expect(browserEnv.scrollPos()).toEqual({ top: window.scrollY, left: window.scrollX });
  });

  it('looks elements up by id and scrolls them with the instant fallback', () => {
    const element = document.createElement('div');
    element.id = 'scroller';
    element.scrollTop = 33;
    element.scrollLeft = 9;
    document.body.appendChild(element);
    try {
      expect(browserEnv.elementById('scroller')).toBe(element);
      expect(browserEnv.elementById('missing')).toBeNull();
      expect(browserEnv.elementScrollPos(element)).toEqual({ top: 33, left: 9 });

      const elementScrollTo = vi.fn();
      (element as unknown as { scrollTo: unknown }).scrollTo = elementScrollTo;
      browserEnv.scrollElementTo(element, { top: 1, behavior: 'instant' });
      expect(elementScrollTo).toHaveBeenCalledWith({ top: 1 });
      browserEnv.scrollElementTo(element, { top: 2, behavior: 'smooth' });
      expect(elementScrollTo).toHaveBeenLastCalledWith({ top: 2, behavior: 'smooth' });
    } finally {
      element.remove();
    }
  });
});

describe('browserEnv device and visibility signals', () => {
  it('detects small touch devices from pointer and width media queries', () => {
    stubMatchMedia({ '(pointer: coarse)': true, '(max-width: 768px)': true });
    expect(browserEnv.isSmallTouchDevice()).toBe(true);

    stubMatchMedia({ '(pointer: coarse)': true, '(max-width: 768px)': false });
    expect(browserEnv.isSmallTouchDevice()).toBe(false);

    stubMatchMedia({ '(pointer: coarse)': false, '(max-width: 768px)': true });
    expect(browserEnv.isSmallTouchDevice()).toBe(false);
  });

  it('reports not-small-touch when matchMedia is unavailable', () => {
    Reflect.deleteProperty(window, 'matchMedia');
    expect(browserEnv.isSmallTouchDevice()).toBe(false);
  });

  it('tracks visibility state and notifies subscribers until unsubscribed', () => {
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    expect(browserEnv.isVisible()).toBe(true);
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    expect(browserEnv.isVisible()).toBe(false);

    const listener = vi.fn();
    const off = browserEnv.onVisibilityChange(listener);
    document.dispatchEvent(new Event('visibilitychange'));
    expect(listener).toHaveBeenCalledTimes(1);
    off();
    document.dispatchEvent(new Event('visibilitychange'));
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('notifies online subscribers until unsubscribed', () => {
    const listener = vi.fn();
    const off = browserEnv.onOnline(listener);
    window.dispatchEvent(new Event('online'));
    expect(listener).toHaveBeenCalledTimes(1);
    off();
    window.dispatchEvent(new Event('online'));
    expect(listener).toHaveBeenCalledTimes(1);
  });
});
