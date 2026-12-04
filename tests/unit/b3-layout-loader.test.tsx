import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { FileRouteOptions, RouteNode } from '../../src/types';
import { Outlet, Router } from '../../src/index';
import { getRoute } from '../../src/route';
import { resetRouterState, setRouterConfig } from '../../src/runtime';

const node = (id: string, path: string, options: FileRouteOptions<any> = {}, children: RouteNode[] = []): RouteNode => ({
  id, path, options, children,
  useParams: () => ({}), useSearch: () => ({}), useLoaderData: () => undefined, useRouteStatus: () => 'idle',
}) as unknown as RouteNode;

afterEach(() => { cleanup(); resetRouterState(); window.history.replaceState(null, '', '/'); });

describe('B3: a section layout must not render before its loader data commits', () => {
  it('holds the layout back while the section loader is pending, then renders it with data', async () => {
    // The reviewer's crash shape: a layout that reads the section's loader
    // data unguarded. While the loader runs, the layout itself must not be
    // mounted (the pending fallback stands in for the whole route level);
    // once the data commits, the layout renders with the data in hand.
    const SectionLayout = () => {
      const api = getRoute as unknown as (id: string) => { useLoaderData(): unknown };
      const data = api('projects').useLoaderData() as { name: string } | undefined;
      return <div><h1>{(data as any).name}</h1><Outlet /></div>;
    };
    const tree = node('__root__', '/', { component: () => <Outlet /> }, [
      node('projects', '/projects', {
        loader: async () => { await new Promise((r) => setTimeout(r, 30)); return { name: 'Project One' }; },
        layout: SectionLayout,
      }, [
        node('projects-index', '/projects/', { component: () => <p>Item page</p> }),
      ]),
    ]);
    window.history.replaceState(null, '', '/projects/');
    setRouterConfig(tree);
    render(<Router routes={tree} />);
    // The data arrives — and with it the layout, already holding its value.
    await screen.findByText('Project One');
    expect(screen.getByText('Item page')).toBeTruthy();
  });
});
