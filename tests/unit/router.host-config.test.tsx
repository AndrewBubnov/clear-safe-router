import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { Outlet, Router } from '../../src/index';
import { resetRouterState, setRouterConfig } from '../../src/core/actions';
import { configureRouter, routerConfig } from '../../src/core/config';
import type { FileRouteOptions, RouteNode } from '../../src/types';

const node = (id: string, path: string, options: FileRouteOptions<any> = {}, children: RouteNode[] = []): RouteNode => ({
  id, path, options, children,
}) as unknown as RouteNode;
const tree = (): RouteNode =>
  node('__root__', '/', { component: () => <Outlet /> }, [
    node('/', '/', { component: () => <p>home</p> }),
  ]);

const initialConfig = { ...routerConfig };

afterEach(() => {
  cleanup();
  resetRouterState();
  Object.assign(routerConfig, initialConfig);
  window.history.replaceState(null, '', '/');
});

describe('Router host configuration', () => {
  it('does not overwrite host configureRouter values with absent props or defaults', async () => {
    configureRouter({
      defaultPrefetch: 'none',
      defaultStaleTime: 5000,
      defaultHoverPrefetchDelay: 999,
      animationDuration: 1234,
      revalidateOnFocus: true,
    });
    window.history.replaceState(null, '', '/');
    const routes = tree();
    setRouterConfig(routes);
    render(<Router routes={routes} />);
    await screen.findByText('home');

    expect(routerConfig.defaultPrefetch).toBe('none');
    expect(routerConfig.defaultStaleTime).toBe(5000);
    expect(routerConfig.defaultHoverPrefetchDelay).toBe(999);
    expect(routerConfig.animationDuration).toBe(1234);
    expect(routerConfig.revalidateOnFocus).toBe(true);
  });

  it('applies explicit Router props over host configuration', async () => {
    configureRouter({ defaultPrefetch: 'none', defaultStaleTime: 5000 });
    window.history.replaceState(null, '', '/');
    const routes = tree();
    setRouterConfig(routes);
    render(<Router routes={routes} defaultPrefetch="viewport" defaultStaleTime={42} />);
    await screen.findByText('home');

    expect(routerConfig.defaultPrefetch).toBe('viewport');
    expect(routerConfig.defaultStaleTime).toBe(42);
  });
});
