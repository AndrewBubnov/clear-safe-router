import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FileRouteOptions, RouteNode } from '../../src/types';
import { Outlet, Router } from '../../src/index';
import { routerConfig } from '../../src/core/config';
import { resetRouterState, setRouterConfig } from '../../src/runtime';

const node = (id: string, path: string, options: FileRouteOptions<any> = {}, children: RouteNode[] = []): RouteNode => ({
  id, path, options, children,
  useParams: () => ({}), useSearch: () => ({}), useLoaderData: () => undefined, useRouteStatus: () => 'idle',
}) as unknown as RouteNode;

afterEach(() => { cleanup(); resetRouterState(); window.history.replaceState(null, '', '/'); });

describe('Router maxCacheSize updates', () => {
  it('applies a changed limit without restarting navigation', async () => {
    const loader = vi.fn(async () => 'payload');
    const tree = node('__root__', '/', { component: () => <Outlet /> }, [
      node('/data', '/data', { loader, staleTime: 0, component: () => <p>Data</p> }),
    ]);
    window.history.replaceState(null, '', '/data');
    setRouterConfig(tree);
    const { rerender } = render(<Router routes={tree} maxCacheSize={100} />);
    await screen.findByText('Data');
    expect(loader).toHaveBeenCalledTimes(1);
    rerender(<Router routes={tree} maxCacheSize={10} />);
    await act(async () => { await Promise.resolve(); });
    expect(routerConfig.maxCacheSize).toBe(10);
    expect(loader).toHaveBeenCalledTimes(1);
  });
});
