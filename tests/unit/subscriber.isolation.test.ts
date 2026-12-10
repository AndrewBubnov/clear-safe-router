import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FileRouteOptions, RouteNode } from '../../src/types';
import { contextStore, snapshot, subscribe } from '../../src/core/state';
import { configureRouter } from '../../src/core/config';
import { navigate, resetRouterState, setRouterConfig } from '../../src/core/actions';

const node = (id: string, path: string, options: FileRouteOptions<any> = {}, children: RouteNode[] = []): RouteNode => ({
  id, path, options, children,
}) as unknown as RouteNode;
const root = (children: RouteNode[]) => node('__root__', '/', { component: () => null }, children);

const offs: Array<() => void> = [];
const track = (off: () => void) => {
  offs.push(off);
  return off;
};

beforeEach(() => {
  window.history.replaceState(null, '', '/');
  configureRouter({
    isAnimated: false,
    animationDuration: undefined,
    maxCacheSize: 100,
    defaultStaleTime: undefined,
    defaultRetry: undefined,
    defaultBeforeLoad: undefined,
    defaultAfterLoad: undefined,
  });
});

afterEach(() => {
  while (offs.length) offs.pop()!();
  resetRouterState();
  vi.restoreAllMocks();
});

describe('subscriber isolation', () => {
  it('a throwing snapshot subscriber does not break navigation or other subscribers', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const loader = vi.fn(async () => 'route data');
    setRouterConfig(root([node('/test', '/test', { loader })]));

    track(subscribe(() => { throw new Error('listener boom'); }));
    let goodCalls = 0;
    track(subscribe(() => { goodCalls++; }));

    await navigate('/test');

    expect(snapshot().status).toBe('active');
    expect(snapshot().data.get('/test|/test')).toBe('route data');
    expect(loader).toHaveBeenCalledTimes(1);
    expect(goodCalls).toBeGreaterThan(0);

    // The flight finished and cleaned up: a later navigation runs the loader
    // again instead of riding a poisoned, already-resolved flight.
    await navigate('/test');
    expect(loader).toHaveBeenCalledTimes(2);
  });

  it('a throwing store subscriber does not break setState or other subscribers', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    track(contextStore.subscribe(() => { throw new Error('store listener boom'); }));
    let goodCalls = 0;
    track(contextStore.subscribe(() => { goodCalls++; }));

    expect(() => contextStore.setState({ user: 'ada' })).not.toThrow();
    expect(contextStore.getState()).toEqual({ user: 'ada' });
    expect(goodCalls).toBe(1);
  });
});
