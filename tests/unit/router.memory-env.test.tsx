import { act, cleanup, render, renderHook, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { Link, Outlet, Router, routerRuntime, useBlocker } from '../../src/index';
import { resetRouterState } from '../../src/core/actions';
import { getRouterEnv } from '../../src/core/env';
import { createMemoryEnv } from '../../src/testing';
import type { FileRouteOptions, RouteNode } from '../../src/types';

const node = (id: string, path: string, options: FileRouteOptions<any> = {}, children: RouteNode[] = []): RouteNode => ({
  id, path, options, children,
}) as unknown as RouteNode;
const root = (children: RouteNode[]) => node('__root__', '/', { component: () => <Outlet /> }, children);

const routeTree = () =>
  root([
    node('/a', '/a', {
      component: () => (
        <>
          <p>Page A</p>
          <Link toRaw="/form">Go form</Link>
        </>
      ),
    }),
    node('/form', '/form', {
      component: () => (
        <>
          <p>Page Form</p>
          <Link toRaw="/a">Go A</Link>
        </>
      ),
    }),
    node('/c', '/c', { component: () => <p>Page C</p> }),
  ]);

afterEach(() => {
  cleanup();
  resetRouterState();
  window.history.replaceState(null, '', '/');
});

describe('Router env prop with createMemoryEnv', () => {
  it('navigates, goes back/forward, and never touches window.location', async () => {
    window.history.replaceState(null, '', '/host-url');
    const hostEnv = getRouterEnv();
    const memoryEnv = createMemoryEnv('/a');
    const tree = routeTree();

    const { unmount } = render(<Router routes={tree} env={memoryEnv} />);
    await screen.findByText('Page A');
    expect(getRouterEnv()).toBe(memoryEnv);
    expect(window.location.pathname).toBe('/host-url');

    await act(async () => { await routerRuntime.navigate('/form'); });
    await screen.findByText('Page Form');
    expect(memoryEnv.entries().map((e) => e.pathname)).toEqual(['/a', '/form']);
    expect(memoryEnv.index()).toBe(1);
    expect(window.location.pathname).toBe('/host-url');

    await act(async () => { memoryEnv.back(); });
    await screen.findByText('Page A');
    expect(memoryEnv.index()).toBe(0);

    await act(async () => { memoryEnv.forward(); });
    await screen.findByText('Page Form');
    expect(memoryEnv.index()).toBe(1);
    expect(window.location.pathname).toBe('/host-url');

    unmount();
    expect(getRouterEnv()).toBe(hostEnv);
  });

  it('compensates blocked Forward over a repeated URL using the memory stack index', async () => {
    const memoryEnv = createMemoryEnv('/a');
    const tree = routeTree();
    render(<Router routes={tree} env={memoryEnv} />);
    await screen.findByText('Page A');

    await act(async () => { await routerRuntime.navigate('/form'); });
    await screen.findByText('Page Form');
    await act(async () => { await routerRuntime.navigate('/a'); });
    await screen.findByText('Page A');
    expect(memoryEnv.entries().map((e) => e.pathname)).toEqual(['/a', '/form', '/a']);

    // Move back to /form (index 1) between two identical /a entries.
    await act(async () => { memoryEnv.back(); });
    await screen.findByText('Page Form');
    expect(memoryEnv.index()).toBe(1);

    const guard = renderHook(() => useBlocker(() => true));
    await act(async () => { memoryEnv.forward(); });
    await waitFor(() => expect(guard.result.current.blocked).toBe(true));
    expect(memoryEnv.index()).toBe(1);
    expect(memoryEnv.currentUrl()).toBe('/form');

    // Confirming replays the Forward traversal instead of pushing a duplicate.
    await act(async () => { await guard.result.current.proceed(); });
    await screen.findByText('Page A');
    expect(memoryEnv.index()).toBe(2);
    expect(memoryEnv.entries().map((e) => e.pathname)).toEqual(['/a', '/form', '/a']);
    guard.unmount();
  });

  it('re-subscribes and navigates when the env prop changes', async () => {
    const env1 = createMemoryEnv('/a');
    const env2 = createMemoryEnv('/c');
    const tree = routeTree();

    const { rerender } = render(<Router routes={tree} env={env1} />);
    await screen.findByText('Page A');
    expect(getRouterEnv()).toBe(env1);

    rerender(<Router routes={tree} env={env2} />);
    await screen.findByText('Page C');
    expect(getRouterEnv()).toBe(env2);
  });

  it('clamps go(delta) to stack bounds and notifies only on real movement', () => {
    const env = createMemoryEnv('/a');
    const pops: string[] = [];
    env.onPopState(() => pops.push(env.currentUrl()));
    env.push('/b', null);

    env.go?.(-5);
    expect(env.index()).toBe(0);
    expect(env.currentUrl()).toBe('/a');
    expect(pops).toEqual(['/a']);

    env.go?.(-1);
    expect(env.index()).toBe(0);
    expect(pops).toEqual(['/a']);

    env.go?.(10);
    expect(env.index()).toBe(1);
    expect(env.currentUrl()).toBe('/b');
    expect(pops).toEqual(['/a', '/b']);
  });
});
