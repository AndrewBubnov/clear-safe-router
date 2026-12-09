// Repro for BUG-CSR-R8 (compare-routers journal, Phase 4 matrix): rapid
// filter switching with gaps shorter than the loader latency. The first
// pending navigation replaces dataStore with its SEEDED map (data keyed by
// the NEW location), so a superseding navigation can no longer find the last
// committed value under the committed key — keepPreviousData loses its seed
// and the whole list falls to pendingFallback (flash: filters + table gone).
// @vitest-environment node
import { afterEach, describe, expect, it } from 'vitest';
import type { FileRouteOptions, RouteNode } from '../../src/types';
import type { RouterEnv } from '../../src/core';
import { resetRouterState, setRouterConfig } from '../../src/runtime';
import { navigate } from '../../src/core/actions';
import { dataStore, snapshotRef } from '../../src/core/state';
import { nullEnv, setRouterEnv } from '../../src/core/env';

const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));

const node = (id: string, path: string, options: FileRouteOptions<any> = {}, children: RouteNode[] = []): RouteNode => ({
  id, path, options, children,
}) as unknown as RouteNode;

const tree = () => node('__root__', '/', {}, [
  node('invoices', '/invoices', {
    keepPreviousData: true,
    loader: async ({ location }: any) => {
      await delay(60);
      return { rows: [`rows-for-${location.search || 'none'}`] };
    },
    staleTime: 0,
  }),
]);

const memoryEnv = (): RouterEnv => {
  let current = { pathname: '/', search: '', state: null as unknown };
  return {
    currentLocation: () => ({ ...current }),
    currentUrl: () => `${current.pathname}${current.search}`,
    push: (url: string, state: unknown) => { const [p, s = ''] = url.split('?'); current = { pathname: p!, search: s ? `?${s}` : '', state }; },
    replace: (url: string, state: unknown) => { const [p, s = ''] = url.split('?'); current = { pathname: p!, search: s ? `?${s}` : '', state }; },
    back: () => {}, forward: () => {}, onPopState: () => () => {},
    scrollTo: () => {}, scrollPos: () => ({ top: 0, left: 0 }),
    elementById: () => null, scrollElementTo: () => {}, elementScrollPos: () => ({ top: 0, left: 0 }),
    isSmallTouchDevice: () => false, isVisible: () => false,
    onVisibilityChange: () => () => {}, onOnline: () => () => {},
  };
};

const keyFor = (search: string) => {
  for (const key of dataStore.getState().keys()) if (key.startsWith('invoices|/invoices') && key.endsWith(search)) return key;
  return `invoices|/invoices${search}`;
};

afterEach(() => { resetRouterState(); setRouterEnv(nullEnv); });

describe('BUG-CSR-R8: rapid switching keeps previous data on screen', () => {
  it('a superseding navigation still seeds keepPreviousData from the last committed location', async () => {
    setRouterEnv(memoryEnv());
    resetRouterState();
    setRouterConfig(tree());

    await navigate('/invoices?status=overdue');
    expect(snapshotRef.current.status).toBe('active');
    const committed = dataStore.getState().get(keyFor('?status=overdue'));
    expect(committed).toEqual({ rows: ['rows-for-?status=overdue'] });

    // First switch: pending, seeded with the committed value (S2 semantics).
    const second = navigate('/invoices?status=paid');
    await delay(5);
    expect(snapshotRef.current.status).toBe('pending');
    expect(dataStore.getState().get(keyFor('?status=paid'))).toEqual({ rows: ['rows-for-?status=overdue'] });

    // Second switch while the first is still pending (gap < latency): the
    // superseding navigation must STILL see the previous committed data.
    void second;
    const third = navigate('/invoices?status=draft');
    await delay(5);
    expect(snapshotRef.current.status).toBe('pending');
    expect(snapshotRef.current.location.search).toBe('?status=draft');
    // THE BUG: after the first pending navigation clobbered dataStore with
    // its seeded map, this seed comes back undefined → pendingFallback flash.
    expect(dataStore.getState().get(keyFor('?status=draft'))).toEqual({ rows: ['rows-for-?status=overdue'] });

    await third;
    expect(snapshotRef.current.status).toBe('active');
    expect(dataStore.getState().get(keyFor('?status=draft'))).toEqual({ rows: ['rows-for-?status=draft'] });
  });
});
