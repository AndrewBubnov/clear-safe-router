// @vitest-environment node
// The shipped testing subpath (clear-safe-router/testing) under a memory env
// in plain Node: it must work with no DOM at all, like the core itself.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { navigate, prefetch, resetRouterState, subscribeToPopState } from '../../src/core/actions';
import { configureRouter, routerConfig } from '../../src/core/config';
import { getRouterEnv, nullEnv, setRouterEnv } from '../../src/core/env';
import { blockerStateStore, blockedTargetStore, committedHistoryIndexRef, snapshot } from '../../src/core/state';
import {
  createMemoryEnv,
  setupTestRouter,
  waitForSnapshot,
  waitForStatus,
  type TestRouterHandle,
} from '../../src/testing';
import type { RouteNode } from '../../src/core/types';

const node = (id: string, path: string, options: RouteNode['options'] = {}, children: RouteNode[] = []): RouteNode =>
  ({ id: id as RouteNode['id'], path, options, children });

let handle: TestRouterHandle | undefined;
afterEach(() => {
  handle?.dispose();
  handle = undefined;
  setRouterEnv(nullEnv);
  resetRouterState();
  configureRouter({ defaultPrefetch: 'auto' });
});

describe('createMemoryEnv', () => {
  it('models a history stack: push truncates forward entries, back/forward emit popstate', () => {
    const env = createMemoryEnv('/a?x=1');
    const pops: string[] = [];
    env.onPopState(() => pops.push(env.currentUrl()));

    expect(env.currentLocation()).toEqual({ pathname: '/a', search: '?x=1', state: null });
    env.push('/b', { modal: true });
    env.push('/c', null);
    expect(env.index()).toBe(2);

    env.back();
    expect(env.currentUrl()).toBe('/b');
    expect(env.currentLocation().state).toEqual({ modal: true });
    expect(pops).toEqual(['/b']);

    // Pushing after back() truncates the forward entry (/c is gone).
    env.push('/d', null);
    expect(env.entries().map((e) => e.pathname)).toEqual(['/a', '/b', '/d']);
    env.forward();
    expect(env.currentUrl()).toBe('/d');
    expect(pops).toEqual(['/b']);

    env.replace('/e', undefined);
    expect(env.currentLocation()).toEqual({ pathname: '/e', search: '', state: null });
    expect(env.log()).toContain('push:/b');
    expect(env.log()).toContain('replace:/e');
  });

  it('stores window scroll and element stubs, and fires visibility/online controls', () => {
    const env = createMemoryEnv('/');
    env.scrollTo({ top: 120, left: 5 });
    expect(env.scrollPos()).toEqual({ top: 120, left: 5 });
    env.scrollTo({ top: 40 });
    expect(env.scrollPos()).toEqual({ top: 40, left: 5 });

    const el = env.registerElement('feed', { scrollHeight: 900, clientHeight: 100, scrollTop: 10 });
    expect(env.elementById('feed')).toBe(el);
    expect(env.elementById('missing')).toBeNull();
    env.scrollElementTo(el, { top: 55 });
    expect(env.elementScrollPos(el)).toEqual({ top: 55, left: 0 });

    const seen: string[] = [];
    env.onVisibilityChange(() => seen.push(`visible:${env.isVisible()}`));
    env.onOnline(() => seen.push('online'));
    env.setVisible(false);
    env.setVisible(false);
    env.setVisible(true);
    env.emitOnline();
    expect(seen).toEqual(['visible:false', 'visible:true', 'online']);
    expect(createMemoryEnv('/', { smallTouchDevice: true }).isSmallTouchDevice()).toBe(true);
  });
});

describe('setupTestRouter', () => {
  it('restores the original entry after blocking Forward and multi-entry traversal', async () => {
    const env = createMemoryEnv('/a');
    const routes = node('__root__', '/', {}, [node('/a', '/a'), node('/b', '/b'), node('/c', '/c')]);
    handle = setupTestRouter({ routes, env });
    await navigate('/b');
    await navigate('/c');
    env.go?.(-2);
    await vi.waitFor(() => expect(committedHistoryIndexRef.current).toBe(0));

    blockerStateStore.setState('charged');
    env.forward();
    expect(env.currentUrl()).toBe('/a');
    expect(snapshot().location.pathname).toBe('/a');
    expect(blockedTargetStore.getState()?.pathname).toBe('/b');

    blockerStateStore.setState('charged');
    env.go?.(2);
    expect(env.currentUrl()).toBe('/a');
    expect(blockedTargetStore.getState()?.pathname).toBe('/c');
    expect(env.entries().map(({ pathname }) => pathname)).toEqual(['/a', '/b', '/c']);
  });

  it('discards queued prefetches and frees the new router to start its own work', async () => {
    const signals: AbortSignal[] = [];
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const discardedLoader = vi.fn();
    const lateGuard = vi.fn();
    const previousRoutes = node('__root__', '/', {
      beforeLoad: ({ signal }) => {
        signals.push(signal);
        return gate;
      },
    }, [
      node('/held', '/held', { beforeLoad: lateGuard }),
      node('/discarded', '/discarded'),
    ]);
    handle = setupTestRouter({ routes: previousRoutes });
    const active = Array.from({ length: 4 }, () => prefetch('/held'));
    const queued = prefetch('/discarded');
    expect(signals).toHaveLength(4);
    try {
      handle.dispose();
      expect(signals.every((signal) => signal.aborted)).toBe(true);
      await Promise.all([...active, queued]);

      const freshLoader = vi.fn();
      const routes = node('__root__', '/', {}, [
        node('/fresh', '/fresh', { loader: freshLoader }),
        node('/discarded', '/discarded', { loader: discardedLoader }),
      ]);
      handle = setupTestRouter({ routes });
      await prefetch('/fresh');
      expect(freshLoader).toHaveBeenCalledOnce();
    } finally {
      release();
    }

    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(lateGuard).not.toHaveBeenCalled();
    expect(discardedLoader).not.toHaveBeenCalled();
  });

  it('updates the snapshot on history traversal with one shared popstate subscription', async () => {
    const env = createMemoryEnv('/a');
    const offPopState = vi.fn();
    const onPopState = env.onPopState;
    const subscribe = vi.spyOn(env, 'onPopState').mockImplementation((listener) => {
      const unsubscribe = onPopState(listener);
      return () => {
        unsubscribe();
        offPopState();
      };
    });
    const routes = node('__root__', '/', {}, [node('/a', '/a'), node('/b', '/b')]);
    handle = setupTestRouter({ routes, env });
    const unmount = subscribeToPopState(env);
    expect(subscribe).toHaveBeenCalledTimes(1);

    await navigate('/b');
    await navigate(-1);
    const back = await handle.waitForSnapshot((current) =>
      current.status === 'active' && current.location.pathname === '/a',
    );
    expect(back.location.pathname).toBe(env.currentLocation().pathname);

    unmount();
    expect(offPopState).not.toHaveBeenCalled();
    env.forward();
    await handle.waitForSnapshot((current) =>
      current.status === 'active' && current.location.pathname === '/b',
    );
    handle.dispose();
    expect(offPopState).toHaveBeenCalledTimes(1);
  });

  it('installs env, applies context after reset, and dispose restores env + config', async () => {
    const previousEnv = createMemoryEnv('/host?view=list');
    previousEnv.setCurrent('/host?view=list', { restored: true });
    setRouterEnv(previousEnv);
    configureRouter({ defaultPrefetch: 'render' });

    handle = setupTestRouter({
      routes: node('__root__', '/', {}, [
        node('/who', '/who', {
          loader: async ({ context }) => ({ authed: context.authed ?? null }),
        }),
      ]),
      initialUrl: '/who',
      context: { authed: true },
    });
    expect(getRouterEnv()).toBe(handle.env);

    // Simulate config drift while the test runs; dispose must undo it.
    configureRouter({ defaultPrefetch: 'hover' });
    await navigate('/who');
    expect(snapshot().status).toBe('active');
    expect([...snapshot().data.values()]).toContainEqual({ authed: true });

    handle.dispose();
    expect(getRouterEnv()).toBe(previousEnv);
    expect(routerConfig.defaultPrefetch).toBe('render');
    expect(snapshot().status).toBe('idle');
    expect(snapshot().location).toEqual(previousEnv.currentLocation());

    // Disposing twice is a no-op.
    handle.dispose();
    expect(getRouterEnv()).toBe(previousEnv);
  });

  it('waitForStatus/waitForLocation resolve on publish and reject on timeout', async () => {
    let release!: (value: string) => void;
    const gate = new Promise<string>((resolve) => {
      release = resolve;
    });
    handle = setupTestRouter({
      routes: node('__root__', '/', {}, [
        node('/slow', '/slow', { loader: () => gate }),
        node('/fast', '/fast'),
      ]),
      initialUrl: '/',
    });

    const navigation = navigate('/slow');
    const pending = await handle.waitForStatus('pending');
    expect(pending.location.pathname).toBe('/slow');
    expect(snapshot().status).toBe('pending');

    release('done');
    // The pending snapshot already carries the target location, so
    // waitForLocation alone would have resolved before the loader finished;
    // waitForStatus('active') is the settled signal.
    const landed = await handle.waitForStatus('active');
    expect(landed.location.pathname).toBe('/slow');
    await navigation;

    // Already-satisfied waits resolve immediately.
    await handle.waitForLocation({ pathname: '/slow', search: '' });
    await expect(handle.waitForLocation('/never', { timeout: 30 })).rejects.toThrow(/timed out/);
  });

  it('normalizes raw non-ASCII URLs in the memory env and location waiters', async () => {
    // Regression (CRR 4.0.4): createMemoryEnv seeded its first entry raw
    // while the router navigates to the percent-encoded spelling — the
    // first render pushed a duplicate entry. waitForLocation likewise
    // never matched a raw target against the encoded committed location.
    const path = '/\u0441\u0447\u0435\u0442\u0430';
    const search = '?q=\u043f\u0440\u0438\u0432\u0435\u0442';
    const env = createMemoryEnv(`${path}${search}`);
    const routes = node('__root__', '/', {}, [node(path, path)]);
    handle = setupTestRouter({ routes, env });

    expect(env.entries()[0]?.pathname).toBe(encodeURI(path));
    expect(env.entries()[0]?.search).toBe(encodeURI(search));

    await navigate(env.currentLocation());
    expect(env.entries().length).toBe(1);
    await handle.waitForLocation(`${path}${search}`, { timeout: 200 });
    await handle.waitForLocation({ pathname: path, search });
  });

  it('waitForSnapshot surfaces a throwing predicate in the timeout error', async () => {
    handle = setupTestRouter({
      routes: node('__root__', '/', {}, [node('/', '/')]),
      initialUrl: '/',
    });
    await expect(
      waitForSnapshot(
        () => {
          throw new Error('predicate boom');
        },
        { timeout: 30 },
      ),
    ).rejects.toThrow(/predicate boom/);
    await expect(waitForStatus('pending', { timeout: 30 })).rejects.toThrow(/timed out/);
  });

  it('rejects handle waits on disposal and removes their timers and subscriptions', async () => {
    const routes = node('__root__', '/', {}, [node('/next', '/next')]);
    handle = setupTestRouter({ routes });
    const predicate = vi.fn(() => false);
    vi.useFakeTimers();
    try {
      const oldHandle = handle;
      const pending = [
        oldHandle.waitForSnapshot(predicate),
        oldHandle.waitForLocation('/next'),
        oldHandle.waitForStatus('active'),
      ];
      const settled = Promise.allSettled(pending);
      expect(vi.getTimerCount()).toBe(3);

      oldHandle.dispose();
      expect(vi.getTimerCount()).toBe(0);
      for (const result of await settled) {
        expect(result).toEqual({ status: 'rejected', reason: new Error('Test router has been disposed') });
      }

      handle = setupTestRouter({ routes });
      await navigate('/next');
      expect(predicate).toHaveBeenCalledTimes(1);
      await expect(oldHandle.waitForStatus('active')).rejects.toThrow('Test router has been disposed');
    } finally {
      vi.useRealTimers();
    }
  });
});
