import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { FileRouteOptions, RouteNode } from '../../src/types';
import { Link, Outlet, Router } from '../../src/index';
import { resetRouterState, setRouterConfig } from '../../src/runtime';

const node = (id: string, path: string, options: FileRouteOptions<any> = {}, children: RouteNode[] = []): RouteNode => ({
  id, path, options, children,
  useParams: () => ({}), useSearch: () => ({}), useLoaderData: () => undefined, useRouteStatus: () => 'idle',
}) as unknown as RouteNode;

const nav = () => (
  <>
    <Link toRaw="/guide/" data-testid="slash">Guide slash</Link>
    <Link toRaw="/guide?b=2&a=1" data-testid="reordered">Reordered</Link>
    <Link toRaw="/guide?a=1&b=2" data-testid="canonical">Canonical</Link>
    <Link toRaw="/guide?q=a+b" data-testid="encoded">Encoded</Link>
  </>
);

const tree = (loader?: FileRouteOptions<any>['loader']) => node('__root__', '/', {
  component: () => <><nav>{nav()}</nav><Outlet /></>,
}, [
  node('/', '/', { component: () => <p>Home</p> }),
  node('/guide', '/guide', { loader, component: () => <p>Guide</p> }),
]);

afterEach(() => { cleanup(); resetRouterState(); window.history.replaceState(null, '', '/'); });

describe('Link state uses canonical location comparisons', () => {
  it('treats reordered query parameters as the same active link', () => {
    window.history.replaceState(null, '', '/guide?b=2&a=1');
    const routes = tree();
    setRouterConfig(routes);
    render(<Router routes={routes} />);
    expect(screen.getByTestId('reordered').getAttribute('aria-current')).toBe('page');
  });

  it('treats equivalent query encodings as the same active link', () => {
    window.history.replaceState(null, '', '/guide?q=a%20b');
    const routes = tree();
    setRouterConfig(routes);
    render(<Router routes={routes} />);
    expect(screen.getByTestId('encoded').getAttribute('aria-current')).toBe('page');
  });

  it('treats a trailing-slash target as active on the unslashed URL', () => {
    window.history.replaceState(null, '', '/guide');
    const routes = tree();
    setRouterConfig(routes);
    render(<Router routes={routes} />);
    expect(screen.getByTestId('slash').getAttribute('aria-current')).toBe('page');
  });

  it('uses canonical comparison for pending links', async () => {
    window.history.replaceState(null, '', '/');
    const routes = tree(() => new Promise<string>(() => {}));
    setRouterConfig(routes);
    render(<Router routes={routes} />);
    await act(async () => {
      fireEvent.click(screen.getByTestId('canonical'));
      await Promise.resolve();
    });
    expect(screen.getByTestId('reordered').className).toContain('pending');
  });
});
