// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  blockerStateStore,
  blockedTargetStore,
  configureRouter,
  invalidate,
  navigate,
  processBlockedTarget,
  routerConfig,
  snapshot,
} from '../../src/core';
import { isSameLocation, matchesPath } from '../../src/core/match';
import { runLoader, SUPERSEDED } from '../../src/core/cache';
import { captureScroll } from '../../src/core/scroll';
import { blockerEvaluatorRef, cache, flights, scrollMap } from '../../src/core/state';
import { loadLocation } from '../../src/core/navigate';
import { createMemoryEnv, setupTestRouter } from '../../src/testing';
import type { RouteMatch, RouteNode } from '../../src/core/types';

const node = (
  id: string,
  path: string,
  options: Record<string, unknown> = {},
  children: RouteNode[] = [],
): RouteNode => ({ id, path, options, children }) as RouteNode;

const matchFor = (options: Record<string, unknown>): RouteMatch => ({
  route: node('/test', '/test', options),
  params: {},
});

const defaultConfig = { ...routerConfig };
let handle: ReturnType<typeof setupTestRouter> | undefined;

afterEach(() => {
  handle?.dispose();
  handle = undefined;
  Object.assign(routerConfig, defaultConfig);
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('CRR 3.2.1–4.0.0 core sync', () => {
  it('supports shouldRetry predicate and normalizes non-Error throws in runLoader', async () => {
    const env = createMemoryEnv('/');
    handle = setupTestRouter({ routes: node('__root__', '/'), env });

    const seen: Array<{ message: string; isError: boolean; attempt: number }> = [];
    const loader = vi.fn(async () => {
      throw 'bad-status';
    });
    const match = matchFor({
      loader,
      retry: {
        count: 3,
        delay: 0,
        shouldRetry: (error: Error, attempt: number) => {
          seen.push({ message: error.message, isError: error instanceof Error, attempt });
          return attempt < 2;
        },
      },
    });

    await expect(runLoader(match, { pathname: '/test', search: '' }, new AbortController().signal)).rejects.toSatisfy(
      (err: unknown) => err instanceof Error && err.message === 'bad-status',
    );
    expect(loader).toHaveBeenCalledTimes(2);
    expect(seen).toEqual([
      { message: 'bad-status', isError: true, attempt: 1 },
      { message: 'bad-status', isError: true, attempt: 2 },
    ]);
  });

  it('treats a throwing shouldRetry predicate as do-not-retry', async () => {
    const env = createMemoryEnv('/');
    handle = setupTestRouter({ routes: node('__root__', '/'), env });

    const loader = vi.fn().mockRejectedValue(false);
    const match = matchFor({
      loader,
      retry: {
        count: 3,
        delay: 0,
        shouldRetry: () => {
          throw new Error('predicate boom');
        },
      },
    });

    await expect(runLoader(match, { pathname: '/test', search: '' }, new AbortController().signal)).rejects.toSatisfy(
      (err: unknown) => err instanceof Error && err.message === 'false',
    );
    expect(loader).toHaveBeenCalledTimes(1);
  });

  it('inherits shouldRetry from defaultRetry when the route retry omits it (field merge)', async () => {
    const env = createMemoryEnv('/');
    handle = setupTestRouter({ routes: node('__root__', '/'), env });
    configureRouter({
      defaultRetry: {
        count: 3,
        delay: 0,
        shouldRetry: (error) => error.message !== 'fatal',
      },
    });

    const loader = vi.fn().mockRejectedValue(new Error('fatal'));
    const match = matchFor({
      loader,
      // Route-level count replaces the global one; the omitted predicate must
      // still inherit, so the 'fatal' failure stops at one attempt.
      retry: { count: 5 },
    });
    await expect(runLoader(match, { pathname: '/test', search: '' }, new AbortController().signal)).rejects.toThrow('fatal');
    expect(loader).toHaveBeenCalledTimes(1);

    // The route-level predicate wins over the inherited one when present.
    const retrying = vi.fn(async () => 'recovered');
    const retriedMatch = matchFor({
      loader: retrying,
      retry: { count: 2, delay: 0, shouldRetry: () => true },
    });
    // 'fatal' is the only rejection shape here; use a loader that fails once
    // then succeeds to prove the route predicate (not the global one) ran.
    const flaky = vi.fn().mockRejectedValueOnce(new Error('fatal')).mockResolvedValue('recovered');
    const flakyMatch = matchFor({
      loader: flaky,
      retry: { count: 2, delay: 0, shouldRetry: () => true },
    });
    await expect(
      runLoader(flakyMatch, { pathname: '/test', search: '' }, new AbortController().signal, true),
    ).resolves.toBe('recovered');
    expect(flaky).toHaveBeenCalledTimes(2);
    expect(retriedMatch.route.options.loader).toBe(retrying);
  });

  it('re-arms GC when an interrupted invalidate refresh never rewrites the entry', async () => {
    vi.useFakeTimers();
    let releaseRefresh!: (value: string) => void;
    const refresh = new Promise<string>((resolve) => { releaseRefresh = resolve; });
    const loader = vi.fn()
      .mockResolvedValueOnce('v1')
      .mockReturnValue(refresh);
    const routes = node('__root__', '/', {}, [
      node('/item', '/item', { loader, gcTime: 5000 }),
      node('/other', '/other'),
    ]);
    const env = createMemoryEnv('/');
    handle = setupTestRouter({ routes, env });

    await navigate('/item');
    // Leaving the route arms its GC timer.
    await navigate('/other');
    const key = '/item|/item';
    const armed = cache.get(key);
    expect(armed?.timer).toBeDefined();

    // Invalidate parks the timer and starts a refresh. Aborting the flight
    // mid-refresh (a navigation takeover does exactly this) interrupts it
    // before any rewrite lands — the parked entry must not be left
    // timer-less and immortal.
    const match: RouteMatch = {
      route: node('/item', '/item', { loader, gcTime: 5000 }),
      params: {},
    };
    const controller = new AbortController();
    const pending = runLoader(
      match,
      { pathname: '/item', search: '' },
      controller.signal,
      true,
      'invalidate',
    );
    expect(cache.get(key)?.timer).toBeDefined();
    cache.get(key)!.timer = undefined;
    expect(flights.get(key)).toBeDefined();
    controller.abort();
    releaseRefresh('discarded');
    await expect(pending).resolves.toBe(SUPERSEDED);

    // The interrupted refresh must not leave the survivor immortal: GC is
    // armed again and the entry expires on schedule.
    const survivor = cache.get(key);
    expect(survivor?.value).toBe('v1');
    expect(survivor?.timer).toBeDefined();
    await vi.advanceTimersByTimeAsync(4999);
    expect(cache.has(key)).toBe(true);
    await vi.advanceTimersByTimeAsync(1);
    expect(cache.has(key)).toBe(false);
  });

  it('bounds scrollMap to maxCacheSize and refreshes entry recency', () => {
    const routes = node('__root__', '/', { scrollRestoration: true }, [
      node('/a', '/a'),
      node('/b', '/b'),
      node('/c', '/c'),
    ]);
    const env = createMemoryEnv('/a');
    handle = setupTestRouter({ routes, env, maxCacheSize: 2 });

    env.scrollTo({ top: 10 });
    captureScroll({ pathname: '/a', search: '' });
    env.scrollTo({ top: 20 });
    captureScroll({ pathname: '/b', search: '' });
    // Touch /a so /b becomes oldest.
    env.scrollTo({ top: 30 });
    captureScroll({ pathname: '/a', search: '' });
    env.scrollTo({ top: 40 });
    captureScroll({ pathname: '/c', search: '' });

    expect(scrollMap.size).toBe(2);
    expect(scrollMap.has('/b')).toBe(false);
    expect(scrollMap.has('/a')).toBe(true);
    expect(scrollMap.has('/c')).toBe(true);
  });

  it('invalidates cached catch-all entries via wildcard patterns without force-fetching the literal wildcard', async () => {
    const filesLoader = vi.fn(async ({ params }: { params: Record<string, string> }) => `file:${params._splat}`);
    const otherLoader = vi.fn(async () => 'other');
    const routes = node('__root__', '/', {}, [
      node('/other', '/other', { loader: otherLoader, staleTime: Infinity }),
      node('/files/*', '/files/*', { loader: filesLoader, staleTime: Infinity }),
    ]);
    handle = setupTestRouter({ routes });

    await navigate('/files/a/b');
    await navigate('/files/c');
    await navigate('/other');
    filesLoader.mockClear();
    otherLoader.mockClear();

    const results = await invalidate('/files/*', { force: true });
    expect(results.map((r) => r.path).sort()).toEqual(['/files/a/b', '/files/c']);
    expect(filesLoader).toHaveBeenCalledTimes(2);
    expect(otherLoader).not.toHaveBeenCalled();
  });

  it('keeps the active location state during invalidate()', async () => {
    const seenStates: unknown[] = [];
    const routes = node('__root__', '/', {}, [
      node('/detail', '/detail', {
        loader: async ({ location }: { location: { state?: unknown } }) => {
          seenStates.push(location.state);
          return `v${seenStates.length}`;
        },
        staleTime: Infinity,
      }),
    ]);
    handle = setupTestRouter({ routes });

    await navigate({ pathname: '/detail', state: { from: 'inbox' } });
    await invalidate('/detail');

    expect(seenStates).toEqual([{ from: 'inbox' }, { from: 'inbox' }]);
  });

  it('demotes the cache entry in place on failed invalidate() so staleOnly recovers it', async () => {
    let failNext = false;
    let calls = 0;
    const loader = vi.fn(async () => {
      calls++;
      if (failNext) throw new Error('offline');
      return `v${calls}`;
    });
    const routes = node('__root__', '/', {}, [
      node('/items', '/items', { loader, staleTime: 60_000 }),
    ]);
    handle = setupTestRouter({ routes });

    await navigate('/items');
    expect(snapshot().data.get('/items|/items')).toBe('v1');

    failNext = true;
    await invalidate('/items');
    // Per CRR 25a847f a failed background refresh keeps the displayed page
    // `active` (error recorded); the stale demotion below is what lets
    // `staleOnly` recover it.
    expect(snapshot().status).toBe('active');
    expect(snapshot().errors.get('/items')?.message).toBe('offline');
    expect(snapshot().data.get('/items|/items')).toBe('v1');
    expect(cache.get('/items|/items')?.staleTime).toBe(0);

    failNext = false;
    const recovered = await invalidate(undefined, { staleOnly: true });
    expect(recovered).toHaveLength(1);
    expect(recovered[0]?.data).toBe('v3');
    expect(snapshot().status).toBe('active');
    expect(snapshot().data.get('/items|/items')).toBe('v3');
  });

  it('re-arms GC timer for an inactive entry when invalidate() fails', async () => {
    vi.useFakeTimers();
    let failNext = false;
    const loader = vi.fn(async () => {
      if (failNext) throw new Error('boom');
      return 'ok';
    });
    const routes = node('__root__', '/', {}, [
      node('/a', '/a', { loader, staleTime: Infinity, gcTime: 5000 }),
      node('/b', '/b', {}),
    ]);
    handle = setupTestRouter({ routes });

    await navigate('/a');
    await navigate('/b');
    expect(cache.has('/a|/a')).toBe(true);

    failNext = true;
    await invalidate('/a');
    expect(cache.has('/a|/a')).toBe(true);
    expect(cache.get('/a|/a')?.timer).toBeDefined();

    await vi.advanceTimersByTimeAsync(5000);
    expect(cache.has('/a|/a')).toBe(false);
  });

  it('drops denied route cache entries on guard denial while keeping parent cache', async () => {
    let allowed = true;
    const parentLoader = vi.fn(async () => 'parent');
    const secretLoader = vi.fn(async () => 'secret');
    const routes = node('__root__', '/', {}, [
      node('/app', '/app', { loader: parentLoader, staleTime: Infinity }, [
        node('/app/secret', '/app/secret', {
          beforeLoad: () => {
            if (!allowed) throw new Error('denied');
          },
          loader: secretLoader,
          staleTime: Infinity,
        }),
      ]),
    ]);
    handle = setupTestRouter({ routes });

    await navigate('/app/secret');
    expect(cache.has('/app|/app')).toBe(true);
    expect(cache.has('/app/secret|/app/secret')).toBe(true);

    allowed = false;
    const result = await invalidate('/app/secret');
    expect(result[0]?.error?.message).toBe('denied');
    expect(cache.has('/app/secret|/app/secret')).toBe(false);
    expect(cache.has('/app|/app')).toBe(true);
    expect(snapshot().status).toBe('error');
  });

  it('refuses to let a late invalidation overwrite a newer navigation guard denial', async () => {
    let allowed = true;
    let releaseInvalidate!: () => void;
    let calls = 0;
    const loader = vi.fn(async () => {
      calls++;
      if (calls === 2) {
        await new Promise<void>((resolve) => { releaseInvalidate = resolve; });
        return 'stale-refetch';
      }
      return 'initial';
    });
    const routes = node('__root__', '/', {}, [
      node('/protected', '/protected', {
        beforeLoad: () => {
          if (!allowed) throw new Error('forbidden');
        },
        loader,
        staleTime: Infinity,
      }),
    ]);
    handle = setupTestRouter({ routes });

    await navigate('/protected');
    expect(snapshot().status).toBe('active');

    const pendingInvalidate = invalidate('/protected');
    await vi.waitFor(() => expect(calls).toBe(2));

    allowed = false;
    await navigate('/protected');
    expect(snapshot().status).toBe('error');
    expect(snapshot().errors.get('/protected')?.message).toBe('forbidden');

    releaseInvalidate();
    await pendingInvalidate;

    expect(snapshot().status).toBe('error');
    expect(snapshot().errors.get('/protected')?.message).toBe('forbidden');
  });

  it('preserves replace mode when confirming a blocked navigation', async () => {
    const env = createMemoryEnv('/form');
    const routes = node('__root__', '/', {}, [
      node('/form', '/form'),
      node('/done', '/done'),
    ]);
    handle = setupTestRouter({ routes, env });

    await navigate('/form');
    blockerStateStore.setState('charged');
    await loadLocation({ pathname: '/done', search: '' }, { replace: true });
    expect(blockerStateStore.getState()).toBe('blocked');
    expect(blockedTargetStore.getState()?.pathname).toBe('/done');

    await processBlockedTarget();
    expect(env.currentUrl()).toBe('/done');
    expect(env.entries().map((e) => e.pathname)).toEqual(['/done']);
  });

  it('replays the Back traversal delta on confirmation instead of pushing a duplicate entry', async () => {
    const env = createMemoryEnv('/a');
    const routes = node('__root__', '/', {}, [
      node('/a', '/a'),
      node('/form', '/form'),
    ]);
    handle = setupTestRouter({ routes, env });

    await navigate('/a');
    await navigate('/form');
    expect(env.entries().map((e) => e.pathname)).toEqual(['/a', '/form']);
    expect(env.index()).toBe(1);

    blockerStateStore.setState('charged');
    env.back();
    expect(blockerStateStore.getState()).toBe('blocked');
    expect(env.index()).toBe(1);
    expect(env.currentUrl()).toBe('/form');

    await processBlockedTarget();
    expect(env.entries().map((e) => e.pathname)).toEqual(['/a', '/form']);
    expect(env.index()).toBe(0);
    expect(env.currentUrl()).toBe('/a');
    expect(snapshot().location.pathname).toBe('/a');
  });

  it('does not run the guarded loader when the guard redirect target is blocked', async () => {
    // CRR 90c754b: a redirect normally supersedes its originator via the
    // nested navigation's sequence bump — but a BLOCKED nested navigation
    // returns before bumping, so the originator must still stop.
    const vaultLoader = vi.fn(async () => 'private data');
    const routes = node('__root__', '/', {}, [
      node('/home', '/home'),
      node('/vault', '/vault', {
        loader: vaultLoader,
        beforeLoad: ({ redirect }: { redirect: (to: string) => never }) => redirect('/login'),
      }),
      node('/login', '/login'),
    ]);
    const env = createMemoryEnv('/');
    handle = setupTestRouter({ routes, env });

    await navigate('/home');
    blockerEvaluatorRef.current = (next) => next.pathname === '/login';
    try {
      const result = await loadLocation({ pathname: '/vault', search: '' });
      expect(result.blocked).toBe(true);
    } finally {
      blockerEvaluatorRef.current = undefined;
    }

    expect(vaultLoader).not.toHaveBeenCalled();
    expect(snapshot().location.pathname).toBe('/home');
    expect(snapshot().status).toBe('active');
  });

  it('restores the committed page when a blocked redirect supersedes a pending loader', async () => {
    // CRR fa7cbab: the /vault guard redirects to a blocked /login while a
    // /slow navigation is pending. The pending screen must roll back to the
    // committed /home page instead of staying pending forever.
    let release!: (value: string) => void;
    const slow = new Promise<string>((resolve) => { release = resolve; });
    const routes = node('__root__', '/', {}, [
      node('/home', '/home'),
      node('/slow', '/slow', { loader: () => slow }),
      node('/vault', '/vault', {
        beforeLoad: ({ redirect }: { redirect: (to: string) => never }) => redirect('/login'),
      }),
      node('/login', '/login'),
    ]);
    const env = createMemoryEnv('/');
    handle = setupTestRouter({ routes, env });

    await navigate('/home');
    const pending = navigate('/slow');
    await vi.waitFor(() => expect(snapshot().status).toBe('pending'));

    blockerEvaluatorRef.current = (next) => next.pathname === '/login';
    try {
      await loadLocation({ pathname: '/vault', search: '' });
    } finally {
      blockerEvaluatorRef.current = undefined;
      release('slow-data');
      await pending;
    }

    expect(snapshot()).toMatchObject({ status: 'active', location: { pathname: '/home' } });
  });

  it('keeps interrupted navigation targets out of scroll history', async () => {
    // CRR 515a599 already holds in CSR by construction: captureScroll runs
    // at navigation start for the committed location only (src/core/navigate.ts),
    // never for the pending target. Pin it: /a scrolled, slow /b interrupted
    // by /c — scroll must stay recorded for /a and never appear for /b.
    let release!: (value: string) => void;
    const slow = new Promise<string>((resolve) => { release = resolve; });
    const routes = node('__root__', '/', {}, [
      node('/a', '/a', { loader: async () => 'a', gcTime: 5000, scrollRestoration: true }),
      node('/b', '/b', { loader: () => slow, scrollRestoration: true }),
      node('/c', '/c'),
    ]);
    const env = createMemoryEnv('/');
    handle = setupTestRouter({ routes, env });

    await navigate('/a');
    env.scrollTo({ top: 320, left: 0 });
    const pending = navigate('/b');
    await navigate('/c');
    release('b-data');
    await pending;

    expect(scrollMap.has('/a')).toBe(true);
    expect(scrollMap.has('/b')).toBe(false);
  });

  it('keeps a successfully displayed null when a background revalidation fails', async () => {
    // CRR 25a847f: a loader resolving null is a legal success — the screen
    // is displayed, so a failed background refresh must keep `active`
    // instead of swapping to the error view.
    const loadError = new Error('refetch failed');
    const loader = vi.fn()
      .mockResolvedValueOnce(null)
      .mockRejectedValue(loadError);
    const routes = node('__root__', '/', {}, [
      node('/users', '/users', { loader }),
    ]);
    const env = createMemoryEnv('/');
    handle = setupTestRouter({ routes, env });

    await navigate('/users');
    expect(snapshot().status).toBe('active');

    await invalidate('/users');
    expect(snapshot().status).toBe('active');
    expect(snapshot().errors.get('/users')).toBe(loadError);
    // The displayed (null) value survives; the snapshot data map holds the
    // route's key with the error recorded alongside.
    expect(snapshot().data.has('/users|/users')).toBe(true);
  });

  it('returns data/error fields for loaderless invalidate targets', async () => {
    // CRR 44f5ade: every result carries the declared shape, even when
    // nothing ran.
    const routes = node('__root__', '/', {}, [
      node('/about', '/about'),
    ]);
    const env = createMemoryEnv('/');
    handle = setupTestRouter({ routes, env });

    await navigate('/about');
    const results = await invalidate('/about');
    expect(results).toEqual([{ path: '/about', data: null, error: null }]);
  });

  it('evicts all excess entries on the next write after maxCacheSize is lowered', async () => {
    // CRR 88313bf already holds in CSR by construction (evict() loops while
    // size > max). Pin it through the public navigate path.
    const routes = node('__root__', '/', {}, [
      node('/a', '/a', { loader: async () => 'a' }),
      node('/b', '/b', { loader: async () => 'b' }),
      node('/c', '/c', { loader: async () => 'c' }),
      node('/d', '/d', { loader: async () => 'd' }),
    ]);
    const env = createMemoryEnv('/');
    handle = setupTestRouter({ routes, env, maxCacheSize: 3 });

    await navigate('/a');
    await navigate('/b');
    await navigate('/c');
    expect(cache.size).toBe(3);

    configureRouter({ maxCacheSize: 1 });
    await navigate('/d');
    expect(cache.size).toBeLessThanOrEqual(1);
    expect(cache.has('/d|/d')).toBe(true);
  });

  it('restores the committed screen when history rejects navigation', async () => {
    const base = createMemoryEnv('/');
    const error = new Error('history rejected');
    let rejectPush = false;
    const env = {
      ...base,
      push: (url: string, state: unknown) => {
        if (rejectPush) throw error;
        base.push(url, state);
      },
    };
    const afterLoad = vi.fn();
    const routes = node('__root__', '/', {}, [
      node('/', '/'),
      node('/target', '/target', { loader: async () => 'target', afterLoad }),
    ]);
    handle = setupTestRouter({ routes, env });

    await navigate('/');
    const origin = snapshot();
    rejectPush = true;
    await expect(navigate('/target')).rejects.toBe(error);
    expect(snapshot()).toBe(origin);
    expect(snapshot().location.pathname).toBe('/');
    expect(snapshot().status).toBe('active');
    expect(afterLoad).not.toHaveBeenCalled();
  });

  it('resumes polling on the previous screen after a failed history write or blocked guard redirect', async () => {
    vi.useFakeTimers();
    const base = createMemoryEnv('/');
    const error = new Error('history rejected');
    let rejectPush = false;
    const env = {
      ...base,
      push: (url: string, state: unknown) => {
        if (rejectPush) throw error;
        base.push(url, state);
      },
    };
    let redirectToLogin = false;
    const loader = vi.fn().mockResolvedValueOnce('initial').mockResolvedValue('fresh');
    const routes = node('__root__', '/', {}, [
      node('/live', '/live', { loader, pollingInterval: 1000 }),
      node('/target', '/target', {
        beforeLoad: ({ redirect }: { redirect: (to: string) => never }) => {
          if (redirectToLogin) return redirect('/login');
        },
        loader: async () => 'target',
      }),
      node('/login', '/login'),
      node('/other', '/other'),
    ]);
    handle = setupTestRouter({ routes, env });

    await navigate('/live');
    expect(loader).toHaveBeenCalledOnce();

    rejectPush = true;
    await expect(navigate('/target')).rejects.toBe(error);
    rejectPush = false;
    expect(snapshot().status).toBe('active');
    await vi.advanceTimersByTimeAsync(1000);
    expect(loader).toHaveBeenCalledTimes(2);
    expect(snapshot().data.get('/live|/live')).toBe('fresh');

    await navigate('/other');
    await navigate('/live');
    loader.mockClear();
    redirectToLogin = true;
    blockerEvaluatorRef.current = (next) => next.pathname === '/login';
    try {
      await navigate('/target');
    } finally {
      blockerEvaluatorRef.current = undefined;
      blockerStateStore.setState('unblocked');
    }
    expect(snapshot().location.pathname).toBe('/live');
    expect(loader).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1000);
    expect(loader).toHaveBeenCalledOnce();
    expect(snapshot().data.get('/live|/live')).toBe('fresh');
  });

  it('normalizes Unicode without decoding reserved or malformed escapes', () => {
    expect(matchesPath('/café/%2F', '/caf%C3%A9/%2F', true)).toBe(true);
    expect(matchesPath('/café/%2F', '/caf%C3%A9//', true)).toBe(false);
    expect(isSameLocation({ pathname: '/café', search: '' }, { pathname: '/caf%C3%A9', search: '' })).toBe(true);
    expect(isSameLocation({ pathname: '/a%252Fb', search: '' }, { pathname: '/a%2Fb', search: '' })).toBe(false);
  });

  it('does not duplicate history or reload for a repeated non-ASCII search', async () => {
    // Regression (CRR 4.0.4): pathname was normalized to the browser spelling
    // but search was compared raw — '?q=привет' never equaled the browser's
    // percent-encoded form, so every repeat navigate pushed a new entry and
    // re-ran the loader.
    const loader = vi.fn(async () => 'results');
    const env = createMemoryEnv('/');
    const routes = node('__root__', '/', {}, [
      node('/s', '/s', { loader, staleTime: 60000 }),
    ]);
    handle = setupTestRouter({ routes, env });

    await navigate({ pathname: '/s', search: '?q=\u043f\u0440\u0438\u0432\u0435\u0442' });
    const length = env.entries().length;
    await navigate({ pathname: '/s', search: '?q=\u043f\u0440\u0438\u0432\u0435\u0442' });
    await navigate({ pathname: '/s', search: '?q=%D0%BF%D1%80%D0%B8%D0%B2%D0%B5%D1%82' });

    expect(loader).toHaveBeenCalledOnce();
    expect(env.entries().length).toBe(length);
  });

  it('matches static Unicode routes on reload and reuses the browser entry', async () => {
    const path = '/счета';
    const env = createMemoryEnv(encodeURI(path));
    const routes = node('__root__', '/', {}, [node(path, path)]);
    handle = setupTestRouter({ routes, env });

    await navigate(env.currentLocation());
    expect(snapshot().matches.at(-1)?.route.path).toBe(path);
    const length = env.entries().length;
    await navigate({ pathname: path, search: '', state: { page: 2 } });
    expect(env.entries().length).toBe(length);
    expect(env.currentLocation().state).toEqual({ page: 2 });
  });

  it('shares loader data and history between raw and escaped parameter values', async () => {
    const loader = vi.fn(async () => 'user');
    const env = createMemoryEnv('/');
    const routes = node('__root__', '/', {}, [
      node('/u/:name', '/u/:name', { loader, staleTime: 60000 }),
    ]);
    handle = setupTestRouter({ routes, env });

    const path = '/u/José Silva';
    await navigate(path);
    const length = env.entries().length;
    await navigate({ pathname: path, search: '' });
    await navigate({ pathname: encodeURI(path), search: '' });
    expect(loader).toHaveBeenCalledOnce();
    expect(env.entries().length).toBe(length);
  });

  it('supports configurable defaultRetry with shouldRetry', async () => {
    configureRouter({
      defaultRetry: {
        count: 2,
        delay: 0,
        shouldRetry: (err) => err.message !== 'fatal',
      },
    });
    const env = createMemoryEnv('/');
    handle = setupTestRouter({ routes: node('__root__', '/'), env });

    const loader = vi.fn().mockRejectedValue(new Error('fatal'));
    await expect(runLoader(matchFor({ loader }), { pathname: '/test', search: '' }, new AbortController().signal)).rejects.toThrow('fatal');
    expect(loader).toHaveBeenCalledTimes(1);
  });
});
