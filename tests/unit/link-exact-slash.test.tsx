import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { FileRouteOptions, RouteNode } from '../../src/types';
import { Link, Outlet, Router } from '../../src/index';
import type { ReactNode } from 'react';
import { resetRouterState, setRouterConfig } from '../../src/runtime';

const node = (id: string, path: string, options: FileRouteOptions<any> = {}, children: RouteNode[] = []): RouteNode => ({
  id, path, options, children,
  useParams: () => ({}), useSearch: () => ({}), useLoaderData: () => undefined, useRouteStatus: () => 'idle',
}) as unknown as RouteNode;

afterEach(() => { cleanup(); resetRouterState(); window.history.replaceState(null, '', '/'); });

describe('exact Link active state across trailing slashes (playground startup finding)', () => {
  const exactHomeLink = (children: ReactNode) => <Link to="/playground" exact>{children}</Link>;
  const tree = node('__root__', '/', { component: () => <><nav>{exactHomeLink('Home')}</nav><Outlet /></> }, [
    node('playground', '/playground', { component: () => <Outlet /> }, [
      node('playground-index', '/playground/', { component: () => <p>Home page</p> }),
      node('playground-other', '/playground/other', { component: () => <p>Other page</p> }),
    ]),
  ]);

  it('an exact link to /playground is active at /playground/', () => {
    window.history.replaceState(null, '', '/playground/');
    setRouterConfig(tree);
    render(<Router routes={tree} />);
    const link = screen.getByText('Home').closest('a')!;
    expect(link.getAttribute('aria-current')).toBe('page');
  });

  it('an exact link to /playground/ is active at /playground', () => {
    window.history.replaceState(null, '', '/playground');
    setRouterConfig(tree);
    render(<Router routes={tree} />);
    const link = screen.getByText('Home').closest('a')!;
    expect(link.getAttribute('aria-current')).toBe('page');
  });

  it('an exact link to /playground is still inactive elsewhere', () => {
    window.history.replaceState(null, '', '/playground/other');
    setRouterConfig(tree);
    render(<Router routes={tree} />);
    const link = screen.getByText('Home').closest('a')!;
    expect(link.getAttribute('aria-current')).toBeNull();
  });
});
