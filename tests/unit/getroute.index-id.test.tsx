import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FileRouteOptions, RouteNode } from '../../src/types';
import { Outlet, Router } from '../../src/index';
import { getRoute } from '../../src/route';
import { resetRouterState, setRouterConfig } from '../../src/runtime';

const node = (id: string, path: string, options: FileRouteOptions<any> = {}, children: RouteNode[] = []): RouteNode => ({
  id,
  path,
  options,
  children,
  useParams: () => ({}),
  useSearch: () => ({}),
  useLoaderData: () => undefined,
  useRouteStatus: () => 'idle',
}) as unknown as RouteNode;

afterEach(() => { cleanup(); resetRouterState(); window.history.replaceState(null, '', '/'); });

describe('getRoute accepts the bare spelling of a trailing-slash index id (B5)', () => {
  it('getRoute("/tasks") resolves the "/tasks/" index route data and status', async () => {
    // The generated registry stores index ids WITH a trailing slash; a caller
    // naturally writes the bare path. Runtime lookup canonicalizes (matching
    // `invalidate`), while the public types keep the literal ids.
    const TasksApi = getRoute as unknown as (id: string) => { useLoaderData(): unknown; useRouteStatus(): string };
    const tree = node('__root__', '/', { component: () => <Outlet /> }, [
      node('/tasks/', '/tasks/', { loader: async () => 'index-data', staleTime: Infinity, component: TasksListView }),
    ]);
    function TasksListView() {
      const data = TasksApi('/tasks').useLoaderData();
      return <p>Tasks: {String(data)}</p>;
    }
    setRouterConfig(tree);
    window.history.replaceState(null, '', '/tasks/');
    render(<Router routes={tree} />);
    await screen.findByText('Tasks: index-data');
    expect(TasksApi('/tasks/').useLoaderData).toBeTruthy();
    // The returned API carries the canonical (trailing-slash) id.
    expect((TasksApi('/tasks') as unknown as { id: string }).id).toBe('/tasks/');
  });

  it('keeps an exact layout id distinct from the index bare spelling', async () => {
    const TasksApi = getRoute as unknown as (id: string) => { id: string; useLoaderData(): unknown };
    const tree = node('__root__', '/', { component: () => <Outlet /> }, [
      node('/tasks', '/tasks', { component: () => <Outlet /> }, [
        node('/tasks/', '/tasks/', { loader: async () => 'index-data', component: () => <p>Tasks index</p> }),
      ]),
    ]);
    setRouterConfig(tree);
    window.history.replaceState(null, '', '/tasks/');
    render(<Router routes={tree} />);
    await screen.findByText('Tasks index');
    expect(TasksApi('/tasks').id).toBe('/tasks');
    expect(TasksApi('/tasks/').id).toBe('/tasks/');
  });

  it('setSearch on a bare index id updates the URL (canonical id resolution)', async () => {
    const TasksApi = getRoute as unknown as (id: string) => { setSearch(input: Record<string, unknown>): void };
    const tree = node('__root__', '/', { component: () => <Outlet /> }, [
      node('/tasks/', '/tasks/', {
        validateSearch: { parse: (raw: any) => ({ q: raw.q ?? '' }), serialize: (v: any) => v },
        component: () => <p>Tasks list</p>,
      }),
    ]);
    setRouterConfig(tree);
    window.history.replaceState(null, '', '/tasks/');
    render(<Router routes={tree} />);
    await screen.findByText('Tasks list');
    TasksApi('/tasks').setSearch({ q: 'x' });
    await vi.waitFor(() => { expect(window.location.search).toContain('q=x'); });
  });
});
