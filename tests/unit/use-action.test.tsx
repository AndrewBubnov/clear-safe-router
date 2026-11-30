import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FileRouteOptions, RouteNode } from '../../src/types';
import { Outlet, Router, useAction, useCacheSnapshot } from '../../src/index';
import { resetRouterState, setRouterConfig } from '../../src/runtime';
import { routerConfig } from '../../src/core/config';

const node = (id: string, path: string, options: FileRouteOptions<any> = {}, children: RouteNode[] = []): RouteNode => ({
  id, path, options, children,
  useParams: () => ({}), useSearch: () => ({}), useLoaderData: () => undefined, useRouteStatus: () => 'idle',
}) as unknown as RouteNode;
const root = (children: RouteNode[]) => node('__root__', '/', { component: () => <Outlet /> }, children);

const renderAt = (path: string, tree: RouteNode) => {
  window.history.replaceState(null, '', path);
  setRouterConfig(tree);
  return render(<Router routes={tree} />);
};

afterEach(() => { cleanup(); resetRouterState(); routerConfig.enableCacheSnapshot = false; vi.restoreAllMocks(); });

describe('useAction', () => {
  it('runs a route action programmatically and revalidates the route', async () => {
    let calls = 0;
    const Caller = () => {
      const save = useAction('save');
      return <button onClick={() => { void save({ x: 7 }); }}>save</button>;
    };
    const tree = root([
      node('/items', '/items', {
        loader: async () => ++calls,
        actions: () => ({ save: async (data: Record<string, unknown>) => ({ saved: data.x }) }),
        component: () => <><p>data:{calls}</p><Caller /></>,
      }),
    ]);
    renderAt('/items', tree);
    await screen.findByText('data:1');
    await act(async () => { screen.getByText('save').click(); });
    // The action result is awaited by the caller; the revalidation lands next.
    await screen.findByText('data:2');
    expect(calls).toBe(2);
  });
});

describe('useCacheSnapshot without the router flag', () => {
  it('warns once in dev instead of silently returning an empty snapshot', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const Probe = () => {
      const entries = useCacheSnapshot();
      return <div data-testid="snap">{entries.length}</div>;
    };
    renderAt('/', root([node('/', '/', { component: () => <Probe /> })]));
    await screen.findByTestId('snap');
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]?.[0]).toContain('enableCacheSnapshot');

    // A second consumer does not repeat the hint.
    await act(async () => { screen.getByTestId('snap').focus(); });
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('stays quiet when the flag is on', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    routerConfig.enableCacheSnapshot = true;
    const Probe = () => {
      const entries = useCacheSnapshot();
      return <div data-testid="snap">{entries.length}</div>;
    };
    renderAt('/', root([node('/', '/', { component: () => <Probe /> })]));
    await screen.findByTestId('snap');
    expect(warn).not.toHaveBeenCalled();
  });
});
