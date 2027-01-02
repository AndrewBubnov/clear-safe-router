// @vitest-environment node
// The bare core under a memory history, in plain Node: there is no `window`
// at all, so any seam bypass fails natively — no DOM globals exist to touch.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  invalidate,
  navigate,
  prefetch,
  resetRouterState,
  setRouterConfig,
  submitRouteAction,
  updateSearchParams,
} from '../../src/core/actions';
import { cache, contextStore, snapshot } from '../../src/core/state';
import { setRouterEnv, getRouterEnv, nullEnv } from '../../src/core/env';
import { restoreScrollNow } from '../../src/core/scroll';
import { createMemoryEnv } from '../../src/testing';
import type { RouteNode } from '../../src/core/types';

// The shipped memory env (clear-safe-router/testing) replaced the hand-rolled
// copy that used to live here; its stack/popstate semantics are covered by
// tests/unit/testing.test.ts.

const node = (id: string, path: string, options: RouteNode['options'] = {}, children: RouteNode[] = []): RouteNode => ({ id: id as RouteNode['id'], path, options, children });

describe('headless core (memory env, node runtime)', () => {
  const env = createMemoryEnv();
  beforeEach(() => {
    setRouterEnv(env);
    resetRouterState();
  });
  afterEach(() => {
    setRouterEnv(nullEnv);
    resetRouterState();
  });

  it('lets an old action return its result without updating the new router', async () => {
    let finish!: () => void;
    const pending = new Promise<void>((resolve) => { finish = resolve; });
    setRouterConfig(node('__root__', '/', {}, [
      node('/edit', '/edit', {
        actions: ({ setContext }) => ({
          save: async () => {
            await pending;
            setContext({ owner: 'old' });
            return 'saved';
          },
        }),
      }),
    ]));
    await navigate('/edit');
    const action = submitRouteAction('save', {});

    resetRouterState();
    const loader = vi.fn();
    setRouterConfig(node('__root__', '/', {}, [node('/edit', '/edit', { loader })]));
    contextStore.setState({ owner: 'new' });
    finish();

    await expect(action).resolves.toBe('saved');
    expect(contextStore.getState()).toEqual({ owner: 'new' });
    expect(loader).not.toHaveBeenCalled();
  });

  it('aborts an action refresh guard when the router resets', async () => {
    let begin!: (signal: AbortSignal) => void;
    let finish!: () => void;
    const entered = new Promise<AbortSignal>((resolve) => { begin = resolve; });
    const pending = new Promise<void>((resolve) => { finish = resolve; });
    let refreshing = false;
    const loader = vi.fn(() => 'original');
    setRouterConfig(node('__root__', '/', {}, [
      node('/edit', '/edit', {
        loader,
        beforeLoad: async ({ signal, setContext }) => {
          if (!refreshing) return;
          begin(signal);
          await pending;
          setContext({ owner: 'old' });
        },
        actions: () => ({ save: () => 'saved' }),
      }),
    ]));
    await navigate('/edit');
    refreshing = true;
    const action = submitRouteAction('save', {});
    const signal = await entered;
    try {
      resetRouterState();
      expect(signal.aborted).toBe(true);
      contextStore.setState({ owner: 'new' });
    } finally {
      finish();
    }

    await expect(action).resolves.toBe('saved');
    expect(contextStore.getState()).toEqual({ owner: 'new' });
    expect(loader).toHaveBeenCalledOnce();
  });

  it('the env is swappable and restorable', () => {
    setRouterEnv(env);
    expect(getRouterEnv()).toBe(env);
    setRouterEnv(nullEnv);
    expect(getRouterEnv()).toBe(nullEnv);
  });

  it('navigates through the memory stack with zero DOM access', async () => {
    setRouterConfig(node('__root__', '/', {}, [
      node('/', '/', { loader: () => 'home-data' }),
      node('/about', '/about'),
    ]));
    await navigate('/about');
    const state = snapshot();
    expect(state.status).toBe('active');
    expect(state.location.pathname).toBe('/about');
    expect(state.matches.map(m => m.route.id)).toEqual(['__root__', '/about']);
    expect(env.log()).toContain('push:/about');

    await navigate({ to: '/', replace: true });
    expect(env.log()).toContain('replace:/');
  });

  it('processes popstate through the env seam (no DOM)', async () => {
    const { handlePopState } = await import('../../src/core/actions');
    setRouterConfig(node('__root__', '/', {}, [node('/a', '/a'), node('/b', '/b')]));
    // A headless host wires the core's handler exactly like the React adapter does.
    const offPopState = env.onPopState(() => { void handlePopState(); });
    try {
      await navigate('/a');
      // The browser would have changed the URL before the popstate event fires.
      env.setCurrent('/b');
      env.emitPopState();
      await new Promise(resolve => setTimeout(resolve, 0));
      expect(snapshot().location.pathname).toBe('/b');
      expect(snapshot().status).toBe('active');
    } finally {
      offPopState();
    }
  });

  it('records a failed popstate location as the previous location', async () => {
    const { handlePopState } = await import('../../src/core/actions');
    let aCalls = 0;
    setRouterConfig(node('__root__', '/', {}, [
      node('/a', '/a', {
        loader: () => {
          aCalls += 1;
          if (aCalls > 1) throw new Error('a failed');
          return 'a';
        },
      }),
      node('/b', '/b'),
      node('/c', '/c'),
    ]));
    const offPopState = env.onPopState(() => { void handlePopState(); });
    try {
      await navigate('/a');
      await navigate('/b');
      env.back();
      await new Promise(resolve => setTimeout(resolve, 0));
      expect(snapshot().location.pathname).toBe('/a');
      expect(snapshot().status).toBe('error');
      await navigate('/c');
      expect(snapshot().location.prevLocation).toEqual({ pathname: '/a', search: '' });
    } finally {
      offPopState();
    }
  });

  it('runs loaders and caches their data headlessly', async () => {
    setRouterConfig(node('__root__', '/', {}, [node('/data', '/data', { loader: () => Promise.resolve({ n: 42 }) })]));
    await navigate('/data');
    expect(snapshot().status).toBe('active');
    // Data flows to the store without any framework rendering.
    const { dataStore } = await import('../../src/core/state');
    const values = [...dataStore.getState().values()];
    expect(values).toContainEqual({ n: 42 });
  });

  it('navigates and loads fresh data when repeated query values are reordered', async () => {
    const loader = vi.fn(({ urlSearchParams }: { urlSearchParams: URLSearchParams }) =>
      urlSearchParams.getAll('sort'),
    );
    setRouterConfig(node('__root__', '/', {}, [
      node('/list', '/list', { loader, staleTime: Infinity }),
    ]));
    await navigate('/list?sort=price&sort=rating');
    updateSearchParams('sort', ['rating', 'price']);

    // The search queue runs on a microtask chain (same-tick composition), so
    // the status alone is already true from the first navigation — wait for
    // the reordered search itself to land.
    await vi.waitFor(() => expect(env.currentLocation().search).toBe('?sort=rating&sort=price'));
    await vi.waitFor(() => expect(snapshot().status).toBe('active'));
    expect(env.currentLocation().search).toBe('?sort=rating&sort=price');
    expect([...snapshot().data.values()]).toContainEqual(['rating', 'price']);
    expect(loader).toHaveBeenCalledTimes(2);
  });

  it('only polls an active route and resumes after successful error recovery', async () => {
    let valid = false;
    const loader = vi.fn(() => 'fresh');
    setRouterConfig(node('__root__', '/', {}, [
      node('/list', '/list', {
        loader,
        pollingInterval: 10,
        validateSearch: {
          parse: () => {
            if (!valid) throw new Error('invalid search');
            return {};
          },
          serialize: () => ({}),
        },
      }),
    ]));
    vi.useFakeTimers();
    try {
      await navigate('/list');
      expect(snapshot().status).toBe('error');
      await vi.advanceTimersByTimeAsync(30);
      expect(loader).not.toHaveBeenCalled();
      expect(snapshot().data.size).toBe(0);

      valid = true;
      await invalidate('/list');
      expect(snapshot().status).toBe('active');
      await vi.advanceTimersByTimeAsync(10);
      expect(loader).toHaveBeenCalledTimes(2);
    } finally {
      resetRouterState();
      vi.useRealTimers();
    }
  });

  it('restores zero window offsets on both axes after previously saving a scrolled position', async () => {
    setRouterConfig(node('__root__', '/', {}, [
      node('/list', '/list', { scrollRestoration: true }),
      node('/other', '/other'),
    ]));
    await navigate('/list');
    env.scrollTo({ top: 300, left: 55 });
    await navigate('/other');
    await navigate('/list');
    restoreScrollNow();
    expect(env.scrollPos()).toEqual({ top: 300, left: 55 });

    env.scrollTo({ top: 0, left: 0 });
    await navigate('/other');
    env.scrollTo({ top: 80, left: 10 });
    await navigate('/list');
    restoreScrollNow();
    expect(env.scrollPos()).toEqual({ top: 0, left: 0 });
  });

  it('collects inactive entries after invalidation and prefetch without another navigation', async () => {
    setRouterConfig(node('__root__', '/', {}, [
      node('/list', '/list', { gcTime: 30, staleTime: Infinity, loader: () => 'list' }),
      node('/details', '/details', { gcTime: 30, loader: () => 'details' }),
      node('/other', '/other'),
    ]));
    vi.useFakeTimers();
    try {
      await navigate('/list');
      await navigate('/other');
      await invalidate('/list');
      await prefetch('/details');
      await vi.advanceTimersByTimeAsync(20);
      await prefetch('/details');
      expect(cache.size).toBe(2);
      await vi.advanceTimersByTimeAsync(10);
      expect(cache.size).toBe(0);
    } finally {
      resetRouterState();
      vi.useRealTimers();
    }
  });

  it('invalidate revalidates the whole matched chain (parent layout loaders too)', async () => {
    const parentLoader = vi.fn().mockResolvedValue('parent-data');
    const leafLoader = vi.fn().mockResolvedValue('leaf-data');
    setRouterConfig(node('__root__', '/', {}, [
      node('/users', '/users', { loader: parentLoader, staleTime: Infinity }, [
        node('/users/$id', '/users/:id', { loader: leafLoader, staleTime: Infinity }),
      ]),
    ]));
    await navigate('/users/1');
    expect(parentLoader).toHaveBeenCalledTimes(1);
    expect(leafLoader).toHaveBeenCalledTimes(1);
    const results = await invalidate('/users/1');
    expect(parentLoader).toHaveBeenCalledTimes(2);
    expect(leafLoader).toHaveBeenCalledTimes(2);
    expect(results.map(result => result.data)).toEqual(['parent-data', 'leaf-data']);
  });

  it('navigate(-1) works headlessly: back() moves and emits popstate', async () => {
    const { handlePopState } = await import('../../src/core/actions');
    setRouterConfig(node('__root__', '/', {}, [node('/a', '/a'), node('/b', '/b')]));
    // A headless host wires the core's popstate handler like the React adapter.
    const offPopState = env.onPopState(() => { void handlePopState(); });
    try {
      await navigate('/a');
      await navigate('/b');
      expect(snapshot().location.pathname).toBe('/b');
      await navigate(-1);
      await vi.waitFor(() => expect(snapshot().location.pathname).toBe('/a'));
    } finally {
      offPopState();
    }
  });

  it('resetRouterState gives the snapshot its own errors map (no aliasing)', async () => {
    setRouterConfig(node('__root__', '/', {}, [node('/boom', '/boom', { loader: () => { throw new Error('boom'); } })]));
    await navigate('/boom');
    expect(snapshot().status).toBe('error');
    resetRouterState();
    const { routeErrors } = await import('../../src/core/state');
    // A later write to the live map must not reach the reset snapshot.
    routeErrors.set('/boom', new Error('later'));
    expect(snapshot().errors.has('/boom')).toBe(false);
  });
});
