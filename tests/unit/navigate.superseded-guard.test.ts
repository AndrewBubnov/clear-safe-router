import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FileRouteOptions, RouteNode } from '../../src/types';
import { beforeLoadErrors, contextStore, loaderErrors, snapshot } from '../../src/core/state';
import { configureRouter } from '../../src/core/config';
import { navigate, resetRouterState, setRouterConfig } from '../../src/core/actions';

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

describe('superseded guard writes', () => {
  it('a guard finishing after supersede cannot write context or global guard errors', async () => {
    let releaseGuard!: () => void;
    let guardEntered = false;
    const gate = new Promise<void>(resolve => { releaseGuard = resolve; });
    contextStore.setState({ seed: 1 });

    setRouterConfig(root([
      node('/slow', '/slow', {
        beforeLoad: async ({ setContext }) => {
          guardEntered = true;
          await gate;
          // This guard ignores its AbortSignal and completes badly, late:
          // none of its writes may land in the live navigation's globals.
          setContext({ seed: 1, poisoned: true });
          throw new Error('late guard failure');
        },
        component: () => null,
      }),
      node('/fast', '/fast', { loader: async () => 'fast data', component: () => null }),
    ]));

    const slowNavigation = navigate('/slow');
    await vi.waitFor(() => expect(guardEntered).toBe(true));

    await navigate('/fast');
    expect(snapshot().location.pathname).toBe('/fast');
    expect(snapshot().status).toBe('active');

    releaseGuard();
    await slowNavigation;

    expect(contextStore.getState()).toEqual({ seed: 1 });
    expect(beforeLoadErrors.has('/slow')).toBe(false);
    expect(loaderErrors.has('/slow')).toBe(false);
    expect(snapshot().location.pathname).toBe('/fast');
    expect(snapshot().status).toBe('active');
  });
});
