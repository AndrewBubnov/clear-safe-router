import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FileRouteOptions, RouteNode } from '../../src/types';
import { Outlet, Router, routerRuntime } from '../../src/index';
import { resetRouterState, setRouterConfig } from '../../src/runtime';
// In-package dev-warning check helper parity with other tests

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

describe('invalidate targets with a trailing slash (regression: reviewer lost a debug cycle here)', () => {
  it('invalidate("/tasks/") reaches the index route loader (section + index tree)', async () => {
    const indexLoader = vi.fn().mockResolvedValue('index-data');
    const sectionLoader = vi.fn().mockResolvedValue('section-data');
    const tree = node('__root__', '/', { component: () => <Outlet /> }, [
      node('tasks', '/tasks', { loader: sectionLoader, staleTime: Infinity, component: () => <Outlet /> }, [
        node('tasks-index', '/tasks/', { loader: indexLoader, staleTime: Infinity, component: () => <p>Tasks list</p> }),
      ]),
    ]);
    setRouterConfig(tree);
    window.history.replaceState(null, '', '/tasks/');
    render(<Router routes={tree} />);
    await screen.findByText('Tasks list');
    expect(indexLoader).toHaveBeenCalledTimes(1);
    expect(sectionLoader).toHaveBeenCalledTimes(1);

    await vi.waitFor(() => {});
    const before = indexLoader.mock.calls.length;
    await routerRuntime.invalidate('/tasks/');
    await vi.waitFor(() => { expect(indexLoader.mock.calls.length).toBeGreaterThan(before); });
    // withChildren defaults to true for a path target: the section re-runs too.
    expect(sectionLoader.mock.calls.length).toBe(2);
  });

  it('invalidate("/tasks") also reaches the index loader', async () => {
    const indexLoader = vi.fn().mockResolvedValue('index-data');
    const sectionLoader = vi.fn().mockResolvedValue('section-data');
    const tree = node('__root__', '/', { component: () => <Outlet /> }, [
      node('tasks', '/tasks', { loader: sectionLoader, staleTime: Infinity, component: () => <Outlet /> }, [
        node('tasks-index', '/tasks/', { loader: indexLoader, staleTime: Infinity, component: () => <p>Tasks list</p> }),
      ]),
    ]);
    setRouterConfig(tree);
    window.history.replaceState(null, '', '/tasks/');
    render(<Router routes={tree} />);
    await screen.findByText('Tasks list');
    await vi.waitFor(() => {});
    const before = indexLoader.mock.calls.length;
    await routerRuntime.invalidate('/tasks');
    await vi.waitFor(() => { expect(indexLoader.mock.calls.length).toBeGreaterThan(before); });
  });

  it('navigating to /tasks (no slash) then invalidate("/tasks/") — the reviewer path', async () => {
    const indexLoader = vi.fn().mockResolvedValue('index-data');
    const tree = node('__root__', '/', { component: () => <Outlet /> }, [
      node('tasks-index', '/tasks/', { loader: indexLoader, staleTime: Infinity, component: () => <p>Tasks list</p> }),
    ]);
    setRouterConfig(tree);
    window.history.replaceState(null, '', '/tasks');
    render(<Router routes={tree} />);
    await screen.findByText('Tasks list');
    await vi.waitFor(() => {});
    const before = indexLoader.mock.calls.length;
    await routerRuntime.invalidate('/tasks/');
    await vi.waitFor(() => { expect(indexLoader.mock.calls.length).toBeGreaterThan(before); });
  });
});
