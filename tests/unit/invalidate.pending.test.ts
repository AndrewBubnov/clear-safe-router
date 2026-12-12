import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FileRouteOptions, RouteNode } from '../../src/types';
import { snapshot } from '../../src/core/state';
import { configureRouter } from '../../src/core/config';
import { invalidate, navigate, resetRouterState, setRouterConfig } from '../../src/core/actions';

const node = (id: string, path: string, options: FileRouteOptions<any> = {}, children: RouteNode[] = []): RouteNode => ({
  id, path, options, children,
}) as unknown as RouteNode;
const root = (children: RouteNode[]) => node('__root__', '/', { component: () => null }, children);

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
  resetRouterState();
  vi.restoreAllMocks();
  window.history.replaceState(null, '', '/');
});

describe('invalidate during a pending navigation', () => {
  it('the pending commit does not resurrect stale parent data over the invalidated cache', async () => {
    let parentCalls = 0;
    let leafEntered = false;
    let releaseLeaf!: () => void;
    const leafGate = new Promise<void>(resolve => { releaseLeaf = resolve; });
    const parentLoader = vi.fn(async () => `parent-v${++parentCalls}`);
    const leafLoader = vi.fn(async () => {
      leafEntered = true;
      await leafGate;
      return 'leaf-data';
    });
    const tree = root([
      node('/section', '/section', { loader: parentLoader }, [
        node('/section/item', '/section/item', { loader: leafLoader }),
      ]),
    ]);
    setRouterConfig(tree);

    const navigation = navigate('/section/item');
    await vi.waitFor(() => expect(leafEntered).toBe(true));
    expect(snapshot().status).toBe('pending');

    // Invalidate the parent while the leaf loader is still in flight: the
    // cache gets fresh parent data, but the pending snapshot must not flip.
    await invalidate('/section');
    expect(snapshot().status).toBe('pending');

    releaseLeaf();
    await navigation;

    // The commit must adopt the invalidated (fresher) parent value instead
    // of resurrecting the one this navigation loaded before the invalidate.
    expect(snapshot().data.get('/section|/section')).toBe('parent-v2');
    expect(snapshot().data.get('/section/item|/section/item')).toBe('leaf-data');
    expect(snapshot().status).toBe('active');
  });

  it('a chained retry right after a failed revalidation starts a fresh run', async () => {
    let calls = 0;
    let failNext = false;
    const loader = vi.fn(async () => {
      calls++;
      if (failNext) {
        failNext = false;
        throw new Error('revalidation failed');
      }
      return `item-v${calls}`;
    });
    setRouterConfig(root([node('/item', '/item', { loader, component: () => null })]));
    await navigate('/item');
    expect(snapshot().data.get('/item|/item')).toBe('item-v1');

    failNext = true;
    await invalidate('/item');
    expect(loader).toHaveBeenCalledTimes(2);
    expect(snapshot().status).toBe('error');

    // Same turn, chained await: the retry must not ride the failed run.
    await invalidate('/item');
    expect(loader).toHaveBeenCalledTimes(3);
    expect(snapshot().status).toBe('active');
    expect(snapshot().data.get('/item|/item')).toBe('item-v3');
  });
});
