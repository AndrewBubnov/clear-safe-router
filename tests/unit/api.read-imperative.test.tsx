import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { FileRouteOptions, RouteNode } from '../../src/types';
import { Outlet, Router, routerRuntime } from '../../src/index';
import { getRoute } from '../../src/route';
import { resetRouterState, setRouterConfig } from '../../src/runtime';

const node = (id: string, path: string, options: FileRouteOptions<any> = {}, children: RouteNode[] = []): RouteNode => ({
  id, path, options, children,
  useParams: () => ({}), useSearch: () => ({}), useLoaderData: () => undefined, useRouteStatus: () => 'idle',
}) as unknown as RouteNode;
const root = (children: RouteNode[]) => node('__root__', '/', { component: () => <Outlet /> }, children);

afterEach(() => { cleanup(); resetRouterState(); window.history.replaceState(null, '', '/'); });

describe('RouteApi.read() — the non-hook imperative read (reviewer issue 1)', () => {
  it('reads params/data/status OUTSIDE React render, typed and schema-aware', async () => {
    const api = getRoute as unknown as (id: string) => {
      read(): { params: Record<string, string>; data: unknown; status: string; search: Record<string, unknown> } | undefined;
    };
    const tree = root([
      node('/products/$productId', '/products/:productId', {
        validateSearch: { parse: (raw: any) => ({ tab: raw.tab ?? 'all' }), serialize: (v: any) => v },
        loader: async () => ({ name: 'Chair' }),
        staleTime: Infinity,
        component: () => <p>Product</p>,
      }),
    ]);
    setRouterConfig(tree);
    // Calling read() with NO router mounted: the route is not in any chain.
    expect(api('/products/$productId').read()).toBeUndefined();
    window.history.replaceState(null, '', '/products/42?tab=specs');
    render(<Router routes={tree} />);
    await screen.findByText('Product');
    // Outside any render/effect: a plain function call.
    const read = api('/products/$productId').read();
    expect(read).toBeTruthy();
    expect(read!.params).toEqual({ productId: '42' });
    expect(read!.data).toEqual({ name: 'Chair' });
    expect(read!.status).toBe('active');
    // Schema-parsed search with defaults — same semantics as useSearch().
    expect(read!.search).toEqual({ tab: 'specs' });
    // Bare spelling of a trailing-slash index id canonicalizes too.
    const tree2 = root([node('/tasks/', '/tasks/', { loader: async () => 'list', component: () => <p>Tasks</p> })]);
    window.history.replaceState(null, '', '/tasks/');
    setRouterConfig(tree2);
    await act(async () => { await routerRuntime.navigate('/tasks/'); });
    expect(api('/tasks')!.read()).toBeTruthy();
  });

  it('read() reflects an error state without subscribing', async () => {
    const api = getRoute as unknown as (id: string) => {
      read(): { status: string; loaderError: Error | null } | undefined;
    };
    const tree = root([
      node('/fail', '/fail', { loader: async () => { throw new Error('boom'); }, component: () => <p>Fail</p>, errorFallback: ({ error }: any) => <p>E: {error.message}</p> }),
    ]);
    setRouterConfig(tree);
    window.history.replaceState(null, '', '/fail');
    render(<Router routes={tree} />);
    await screen.findByText('E: boom');
    const read = api('/fail').read();
    expect(read!.status).toBe('error');
    expect(read!.loaderError?.message).toBe('boom');
  });

  it('returns the last repeated search value as a string on routes without a schema', async () => {
    const api = getRoute('/playground/live');
    const Live = () => <p>{api.useSearch().tag?.toUpperCase()}</p>;
    const tree = root([
      node('/playground/live', '/playground/live', { component: Live }),
    ]);
    setRouterConfig(tree);
    window.history.replaceState(null, '', '/playground/live?tag=a&tag=b');
    render(<Router routes={tree} />);

    await screen.findByText('B');
    expect(api.read()?.search.tag).toBe('b');
  });
});

describe('NavigateTarget { pathname, search } — raw location targets (reviewer issue 3)', () => {
  it('navigates to a committed-location shape, like location.prevLocation', async () => {
    const tree = root([
      node('/shop', '/shop', { component: () => <p>Shop</p> }),
      node('/checkout', '/checkout', { component: () => <p>Checkout</p> }),
    ]);
    setRouterConfig(tree);
    window.history.replaceState(null, '', '/shop');
    render(<Router routes={tree} />);
    await screen.findByText('Shop');
    await act(async () => { await routerRuntime.navigate({ pathname: '/checkout', search: '?express=1' }); });
    expect(window.location.pathname).toBe('/checkout');
    expect(window.location.search).toBe('?express=1');
    await screen.findByText('Checkout');
    // Search without the leading '?' normalizes the same way.
    await act(async () => { await routerRuntime.navigate({ pathname: '/shop', search: 'from=checkout', replace: true }); });
    expect(window.location.pathname).toBe('/shop');
    expect(window.location.search).toBe('?from=checkout');
  });
});
