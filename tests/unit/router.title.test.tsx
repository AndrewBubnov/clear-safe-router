import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Outlet, Router } from '../../src/index';
import { navigate, resetRouterState, setRouterConfig } from '../../src/core/actions';
import type { FileRouteOptions, RouteNode } from '../../src/types';

const node = (id: string, path: string, options: FileRouteOptions<any> = {}, children: RouteNode[] = []): RouteNode => ({
  id, path, options, children,
}) as unknown as RouteNode;
const root = (children: RouteNode[], options: FileRouteOptions<any> = {}) =>
  node('__root__', '/', { component: () => <Outlet />, ...options }, children);

const renderAt = (path: string, tree: RouteNode, props: { defaultTitle?: string } = {}) => {
  window.history.replaceState(null, '', path);
  document.title = 'Shell title';
  setRouterConfig(tree);
  return render(<Router routes={tree} {...props} />);
};

afterEach(() => {
  cleanup();
  resetRouterState();
  vi.restoreAllMocks();
  document.title = '';
  window.history.replaceState(null, '', '/');
});

describe('route document title', () => {
  it('applies the matched route title on commit', async () => {
    const tree = root([
      node('/', '/', { title: 'Home', component: () => <p>home</p> }),
      node('/about', '/about', { title: 'About us', component: () => <p>about</p> }),
    ]);
    renderAt('/', tree);
    await screen.findByText('home');
    expect(document.title).toBe('Home');

    await act(async () => { await navigate('/about'); });
    await screen.findByText('about');
    expect(document.title).toBe('About us');
  });

  it('leaf title wins over a parent title', async () => {
    const tree = root([
      node('/section', '/section', { title: 'Section', component: () => <Outlet /> }, [
        node('/section/item', '/section/item', { title: 'Item', component: () => <p>item</p> }),
      ]),
    ]);
    renderAt('/section/item', tree);
    await screen.findByText('item');
    expect(document.title).toBe('Item');
  });

  it('falls back to a parent title when the leaf declares none', async () => {
    const tree = root([
      node('/section', '/section', { title: 'Section', component: () => <Outlet /> }, [
        node('/section/item', '/section/item', { component: () => <p>item</p> }),
      ]),
    ]);
    renderAt('/section/item', tree);
    await screen.findByText('item');
    expect(document.title).toBe('Section');
  });

  it('evaluates a dynamic title from params, search and context', async () => {
    const tree = root([
      node('/invoices/$id', '/invoices/:id', {
        title: ({ params, search, context }) =>
          `Invoice ${params.id} (${search.tab ?? 'main'}) — ${String(context.appName ?? 'CRM')}`,
        component: () => <p>detail</p>,
      }),
    ]);
    renderAt('/invoices/42?tab=lines', tree, {});
    await screen.findByText('detail');
    expect(document.title).toBe('Invoice 42 (lines) — CRM');
  });

  it('uses defaultTitle when no matched route declares a title', async () => {
    const tree = root([node('/', '/', { component: () => <p>home</p> })]);
    renderAt('/', tree, { defaultTitle: 'My App' });
    await screen.findByText('home');
    expect(document.title).toBe('My App');
  });

  it('a route title overrides defaultTitle, and leaving the route restores it', async () => {
    const tree = root([
      node('/', '/', { component: () => <p>home</p> }),
      node('/titled', '/titled', { title: 'Titled page', component: () => <p>titled</p> }),
    ]);
    renderAt('/', tree, { defaultTitle: 'My App' });
    await screen.findByText('home');
    expect(document.title).toBe('My App');

    await act(async () => { await navigate('/titled'); });
    await screen.findByText('titled');
    expect(document.title).toBe('Titled page');

    await act(async () => { await navigate('/'); });
    await screen.findByText('home');
    expect(document.title).toBe('My App');
  });

  it('does not apply the title while the navigation is pending or when it fails', async () => {
    let release!: (v: string) => void;
    const gate = new Promise<string>(resolve => { release = resolve; });
    const tree = root([
      node('/', '/', { title: 'Home', component: () => <p>home</p> }),
      node('/slow', '/slow', { title: 'Slow', loader: () => gate, component: () => <p>slow</p> }),
      node('/broken', '/broken', {
        title: 'Broken',
        loader: async () => { throw new Error('boom'); },
        component: () => <p>broken</p>,
      }),
    ]);
    renderAt('/', tree);
    await screen.findByText('home');
    expect(document.title).toBe('Home');

    await act(async () => { void navigate('/slow'); });
    expect(document.title).toBe('Home');

    await act(async () => { release('done'); });
    await screen.findByText('slow');
    expect(document.title).toBe('Slow');

    await act(async () => { await navigate('/broken').catch(() => {}); });
    expect(document.title).toBe('Slow');
  });

  it('restores the shell title when the router unmounts', async () => {
    const tree = root([node('/', '/', { title: 'Home', component: () => <p>home</p> })]);
    const { unmount } = renderAt('/', tree);
    await screen.findByText('home');
    expect(document.title).toBe('Home');
    unmount();
    expect(document.title).toBe('Shell title');
  });
});
