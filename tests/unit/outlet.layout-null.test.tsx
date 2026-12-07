import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FileRouteOptions, RouteNode } from '../../src/types';
import { Outlet, Router } from '../../src/index';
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

describe('dev warning for a layout-only parent that does not render Outlet (reviewer scenario)', () => {
  it('warns when a parent with children renders component: () => null', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const tree = node('__root__', '/', { component: () => <Outlet /> }, [
      node('projects', '/projects', { component: () => null }, [
        node('projects-index', '/projects/', { component: () => <p>Projects list</p> }),
      ]),
    ]);
    setRouterConfig(tree);
    window.history.replaceState(null, '', '/projects/');
    render(<Router routes={tree} />);
    // The warning runs one macrotask AFTER the commit effect, so poll instead
    // of a fixed sleep — under parallel test load a 5ms sleep raced it.
    await vi.waitFor(() => {
      const messages = warn.mock.calls.map((call) => String(call[0]));
      expect(messages.some((m) => m.includes('"projects" does not render <Outlet />'))).toBe(true);
    });
    warn.mockRestore();
  });

  it('does NOT warn when the parent has no component (implicit Outlet)', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const tree = node('__root__', '/', { component: () => <Outlet /> }, [
      node('projects', '/projects', {}, [
        node('projects-index', '/projects/', { component: () => <p>Projects list</p> }),
      ]),
    ]);
    setRouterConfig(tree);
    window.history.replaceState(null, '', '/projects/');
    render(<Router routes={tree} />);
    await screen.findByText('Projects list');
    // Negative check: the warn chain is effect -> macrotask; leave a margin
    // wider than a starved macrotask under parallel load.
    await new Promise((r) => setTimeout(r, 50));
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });
});
