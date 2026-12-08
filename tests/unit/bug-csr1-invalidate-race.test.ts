// Repro attempt for BUG-CSR-1 (compare-routers journal): navigate away, fire a
// fire-and-forget invalidate('/clients'), navigate back while its refetch is
// in flight — the journal reports the section mounting with data: undefined.
// @vitest-environment node
import { afterEach, describe, expect, it } from 'vitest';
import type { FileRouteOptions, RouteNode } from '../../src/types';
import type { RouterEnv } from '../../src/core';
import { resetRouterState, setRouterConfig } from '../../src/runtime';
import { invalidate } from '../../src/core';
import { navigate } from '../../src/core/actions';
import { dataStore, snapshotRef } from '../../src/core/state';
import { nullEnv, setRouterEnv } from '../../src/core/env';

const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));

const node = (id: string, path: string, options: FileRouteOptions<any> = {}, children: RouteNode[] = []): RouteNode => ({
  id, path, options, children,
}) as unknown as RouteNode;

const tree = () => node('__root__', '/', {}, [
  node('clients', '/clients', {
    loader: async () => { await delay(30); return { clients: 5, invoices: 12 }; },
    staleTime: 5000,
  }, [
    node('clients/', '/clients/', {
      loader: async () => { await delay(30); return ['c1', 'c2']; },
      staleTime: 5000,
    }),
    node('clients/$clientId', '/clients/$clientId', {
      loader: async ({ params }: any) => { await delay(30); return { id: params.clientId, name: 'X' }; },
      staleTime: 5000,
    }),
  ]),
]);

const memoryEnv = (): RouterEnv => {
  let current = { pathname: '/', search: '', state: null as unknown };
  return {
    currentLocation: () => ({ ...current }),
    currentUrl: () => `${current.pathname}${current.search}`,
    push: (url: string, state: unknown) => { const [p, s = ''] = url.split('?'); current = { pathname: p!, search: s ? `?${s}` : '', state }; },
    replace: (url: string, state: unknown) => { const [p, s = ''] = url.split('?'); current = { pathname: p!, search: s ? `?${s}` : '', state }; },
    back: () => {},
    forward: () => {},
    onPopState: () => () => {},
    scrollTo: () => {},
    scrollPos: () => ({ top: 0, left: 0 }),
    elementById: () => null,
    scrollElementTo: () => {},
    elementScrollPos: () => ({ top: 0, left: 0 }),
    isSmallTouchDevice: () => false,
    isVisible: () => false,
    onVisibilityChange: () => () => {},
    onOnline: () => () => {},
  };
};

const keyFor = (id: string, path: string) => {
  for (const key of dataStore.getState().keys()) if (key.startsWith(`${id}|`)) return key;
  return `${id}|${path}`;
};

afterEach(() => { resetRouterState(); setRouterEnv(nullEnv); });

describe('BUG-CSR-1 repro: invalidate from a child while navigating back to the section', () => {
  it('a superseded invalidate cannot publish undefined or flip a pending navigation mid-flight', async () => {
    setRouterEnv(memoryEnv());
    resetRouterState();
    setRouterConfig(tree());
    await navigate('/clients');
    expect(snapshotRef.current.status).toBe('active');
    await navigate('/clients/c1');
    expect(snapshotRef.current.location.pathname).toBe('/clients/c1');

    // the app action does `void Route.invalidate('/clients')` — fire-and-forget.
    // Before the fix, the navigation's supersede aborted the invalidate's
    // section flight, whose resolution was published as `undefined` in the
    // live data map WITH status flipped to active — while the navigation was
    // still pending — so the section layout mounted without data and crashed
    // (BUG-CSR-1: blank app after returning to a section).
    void invalidate('/clients');
    // user clicks back to the section while the invalidate refetch is in flight
    const navigation = navigate('/clients');
    await delay(10); // mid-pending: the superseded run has already resolved

    // Mid-pending invariants: the navigation owns the screen — data is empty
    // by design while it loads (the pending snapshot clears the live data
    // map), and the status MUST still be pending: before the fix the
    // superseded invalidate flipped it to `active`, which opened the pending
    // gate and mounted the previous match chain (section layout) without data.
    expect(dataStore.getState().get(keyFor('clients', 'clients'))).toBeUndefined();
    expect(snapshotRef.current.status).toBe('pending');
    await navigation;
    await delay(150); // let every in-flight run settle

    const data = dataStore.getState().get(keyFor('clients', 'clients'));
    // The committed navigation MUST own the data: whatever the invalidate's
    // superseded run resolved must not overwrite it with undefined.
    expect(data).toBeDefined();
    expect(snapshotRef.current.status).toBe('active');
    expect(snapshotRef.current.errors.size).toBe(0);
    expect(snapshotRef.current.location.pathname).toBe('/clients');
  });

  it('same race, but the user clicks back AFTER the invalidate refetch completed', async () => {
    setRouterEnv(memoryEnv());
    resetRouterState();
    setRouterConfig(tree());
    await navigate('/clients');
    await navigate('/clients/c1');
    void invalidate('/clients');
    await delay(120); // refetch (30ms) fully done before navigating back
    await navigate('/clients');
    await delay(60);
    const data = dataStore.getState().get(keyFor('clients', 'clients'));
    expect(data).toBeDefined();
  });
});
