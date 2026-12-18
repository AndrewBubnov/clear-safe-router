import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { FileRouteOptions, RouteNode } from '../../src/types';
import { Outlet, Router } from '../../src/index';
import { readRouteData, useRouteData } from '../../src/runtime/hooks';
import { resetRouterState, setRouterConfig } from '../../src/runtime';

const node = (id: string, path: string, options: FileRouteOptions<any> = {}, children: RouteNode[] = []): RouteNode => ({
  id, path, options, children,
  useParams: () => ({}), useSearch: () => ({}), useLoaderData: () => undefined, useRouteStatus: () => 'idle',
}) as unknown as RouteNode;
const root = (children: RouteNode[]) => node('__root__', '/', { component: () => <Outlet /> }, children);

afterEach(() => { cleanup(); resetRouterState(); window.history.replaceState(null, '', '/'); });

describe('route data lookups use the resolved route id', () => {
  it('finds errors for a trailing-slash route read through its bare id', async () => {
    const tree = root([
      node('/tasks/', '/tasks/', {
        loader: async () => { throw new Error('boom'); },
        component: () => <p>Tasks</p>,
      }),
    ]);
    setRouterConfig(tree);
    window.history.replaceState(null, '', '/tasks/');
    const Probe = () => {
      const { error, loaderError } = useRouteData('/tasks');
      return <output data-testid="probe">{error?.message}:{loaderError?.message}</output>;
    };
    render(<><Probe /><Router routes={tree} /></>);
    await screen.findByText('boom:boom');
    const read = readRouteData('/tasks');
    expect(read?.error?.message).toBe('boom');
    expect(read?.loaderError?.message).toBe('boom');
  });
});
