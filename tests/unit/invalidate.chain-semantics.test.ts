// Probe for the comparison agent's report item 1: "invalidate should
// revalidate the whole matched chain (as the skill promises)". Verifies the
// documented chain semantics directly, without React:
//   (a) invalidate('<section path>') re-runs the loaders of the whole chain
//       matched AT the target location (parent layouts first, leaf last);
//   (b) descendants of the target are NOT part of that chain — widening to
//       them is the explicit { withChildren: true } option;
//   (c) invalidate() with no target re-runs the whole CURRENT location chain.
// @vitest-environment node
import { afterEach, describe, expect, it } from 'vitest';
import type { FileRouteOptions, RouteNode } from '../../src/types';
import type { RouterEnv } from '../../src/core';
import { invalidate } from '../../src/core';
import { getRoute } from '../../src/route';
import { resetRouterState, setRouterConfig } from '../../src/runtime';
import { navigate } from '../../src/core/actions';
import { dataStore, snapshotRef } from '../../src/core/state';
import { nullEnv, setRouterEnv } from '../../src/core/env';

const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));

const node = (id: string, path: string, options: FileRouteOptions<any> = {}, children: RouteNode[] = []): RouteNode => ({
  id, path, options, children,
}) as unknown as RouteNode;

const runs = { section: 0, list: 0, detail: 0 };
const tree = () => node('__root__', '/', {}, [
  node('clients', '/clients', {
    loader: async () => { runs.section++; await delay(5); return { clients: 5 }; },
    staleTime: 5000,
  }, [
    node('clients/', '/clients/', {
      loader: async () => { runs.list++; await delay(5); return ['c1', 'c2']; },
      staleTime: 5000,
    }),
    node('clients/$clientId', '/clients/:clientId', {
      loader: async ({ params }: any) => { runs.detail++; await delay(5); return { id: params.clientId }; },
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
    back: () => {}, forward: () => {}, onPopState: () => () => {},
    scrollTo: () => {}, scrollPos: () => ({ top: 0, left: 0 }),
    elementById: () => null, scrollElementTo: () => {}, elementScrollPos: () => ({ top: 0, left: 0 }),
    isSmallTouchDevice: () => false, isVisible: () => false,
    onVisibilityChange: () => () => {}, onOnline: () => () => {},
  };
};

const keyFor = (id: string) => {
  for (const key of dataStore.getState().keys()) if (key.startsWith(`${id}|`)) return key;
  return `${id}|`;
};

afterEach(() => {
  resetRouterState();
  setRouterEnv(nullEnv);
  runs.section = 0; runs.list = 0; runs.detail = 0;
});

describe('invalidate chain semantics (agent report item 1)', () => {
  it('(a) a concrete section target re-runs the whole chain matched at that path', async () => {
    setRouterEnv(memoryEnv());
    resetRouterState();
    setRouterConfig(tree());
    await navigate('/clients');
    await navigate('/clients/c1');
    expect(runs.section).toBe(1);
    expect(runs.list).toBe(1);
    expect(runs.detail).toBe(1);

    await invalidate('/clients');
    // The chain matched AT '/clients' is [root, section, index] — the section
    // layout loader AND the index leaf re-run; the detail child belongs to a
    // different location and is not part of this target's chain.
    expect(runs.section).toBe(2);
    expect(runs.list).toBe(2);
    expect(runs.detail).toBe(1);
    // The section's live data stays a real value (never clobbered).
    expect(dataStore.getState().get(keyFor('clients'))).toEqual({ clients: 5 });
  });

  it('(b) { withChildren: true } widens the target to descendants', async () => {
    setRouterEnv(memoryEnv());
    resetRouterState();
    setRouterConfig(tree());
    await navigate('/clients');
    await navigate('/clients/c1');

    await invalidate('/clients', { withChildren: true });
    expect(runs.section).toBe(2);
    expect(runs.list).toBe(2);
    expect(runs.detail).toBe(2);
  });

  it('(c) invalidate() with no target re-runs the whole current chain', async () => {
    setRouterEnv(memoryEnv());
    resetRouterState();
    setRouterConfig(tree());
    await navigate('/clients');
    await navigate('/clients/c1');

    await invalidate();
    expect(runs.section).toBe(2);
    expect(runs.detail).toBe(2);
    expect(dataStore.getState().get(keyFor('clients/$clientId'))).toEqual({ id: 'c1' });
    expect(snapshotRef.current.status).toBe('active');
  });

  it('(e) a failing beforeLoad guard is not cleared without re-running it', async () => {
    setRouterEnv(memoryEnv());
    resetRouterState();
    let guardCalls = 0;
    let loaderCalls = 0;
    let allowed = false;
    const guardTree = node('__root__', '/', {}, [
      node('/admin', '/admin', {
        beforeLoad: () => {
          guardCalls++;
          if (!allowed) throw new Error('denied');
        },
        loader: async () => {
          loaderCalls++;
          return 'secret';
        },
      }),
    ]);
    setRouterConfig(guardTree);
    await navigate('/admin');
    expect(snapshotRef.current.status).toBe('error');
    expect(guardCalls).toBe(1);
    expect(loaderCalls).toBe(0);

    const denied = await invalidate('/admin');
    expect(guardCalls).toBe(2);
    expect(loaderCalls).toBe(0);
    expect(snapshotRef.current.status).toBe('error');
    expect(snapshotRef.current.errors.get('/admin')).toBeInstanceOf(Error);
    expect(denied[0]?.error).toBeInstanceOf(Error);

    allowed = true;
    const recovered = await invalidate('/admin');
    expect(guardCalls).toBe(3);
    expect(loaderCalls).toBe(1);
    expect(recovered[0]?.data).toBe('secret');
    expect(snapshotRef.current.status).toBe('active');
    expect(snapshotRef.current.errors.size).toBe(0);
  });

  it('(d) Route.useInvalidate() delegates to the same invalidation', async () => {
    setRouterEnv(memoryEnv());
    resetRouterState();
    setRouterConfig(tree());
    await navigate('/clients');

    const api = getRoute('clients' as never);
    const invalidateRoute = api.useInvalidate();
    expect(invalidateRoute).toBeTypeOf('function');
    await invalidateRoute('/clients');
    expect(runs.section).toBe(2);
    expect(runs.list).toBe(2);
  });
});
