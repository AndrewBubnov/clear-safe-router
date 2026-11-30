import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FileRouteOptions, RouteNode } from '../../src/types';
import { Component, type ReactNode } from 'react';
import { lazy, Outlet, Router } from '../../src/index';

class Boundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  render() { return this.state.error ? <p>Error page (404-as-error)</p> : this.props.children; }
}
import { resetRouterState, setRouterConfig } from '../../src/runtime';
import { routerConfig } from '../../src/core/config';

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
const root = (children: RouteNode[]) => node('__root__', '/', { component: () => <Outlet /> }, children);

const renderAt = (path: string, tree: RouteNode) => {
  window.history.replaceState(null, '', path);
  setRouterConfig(tree);
  return render(<Router routes={tree} />);
};

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

afterEach(() => { cleanup(); resetRouterState(); routerConfig.warnOnHiddenChildren = false; vi.restoreAllMocks(); window.history.replaceState(null, '', '/'); });

describe('404 pages do not trip the hidden-children dev warning', () => {
  it('catch-all route 404', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    routerConfig.warnOnHiddenChildren = true;
    const tree = root([
      node('home', '/', { component: () => <p>Home</p> }),
      node('catch-all', '/*', { component: () => <p>Not found page</p> }),
    ]);
    renderAt('/nonexistent', tree);
    await screen.findByText('Not found page');
    await settle();
    expect(warn).not.toHaveBeenCalled();
  });

  it('notFound prop 404 (no catch-all)', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    routerConfig.warnOnHiddenChildren = true;
    const tree = root([node('home', '/', { component: () => <p>Home</p> })]);
    renderAt('/nonexistent', tree);
    await settle();
    // "No route matched" is correct here; the hidden-children warning is not.
    expect(warn.mock.calls.every((call) => !String(call[0]).includes('does not render'))).toBe(true);
  });

  it('catch-all lazy 404', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    routerConfig.warnOnHiddenChildren = true;
    const tree = root([
      node('home', '/', { component: () => <p>Home</p> }),
      node('catch-all', '/*', { component: lazy(() => Promise.resolve({ default: () => <p>Not found lazy</p> })) }),
    ]);
    renderAt('/nonexistent', tree);
    await screen.findByText('Not found lazy');
    await settle();
    expect(warn).not.toHaveBeenCalled();
  });

  it('root layout + catch-all 404', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    routerConfig.warnOnHiddenChildren = true;
    const tree = node('__root__', '/', { layout: () => <div><Outlet /></div> }, [
      node('home', '/', { component: () => <p>Home</p> }),
      node('catch-all', '/*', { component: () => <p>Not found page</p> }),
    ]);
    renderAt('/nonexistent', tree);
    await screen.findByText('Not found page');
    await settle();
    expect(warn).not.toHaveBeenCalled();
  });

  it('a render error caught by the router error boundary (the 404-as-error-page case)', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    routerConfig.warnOnHiddenChildren = true;
    const Boom = () => { throw new Error('boom'); };
    const tree = root([
      node('home', '/', { component: () => <p>Home</p> }),
      node('broken', '/broken', { component: Boom }),
    ]);
    window.history.replaceState(null, '', '/broken');
    setRouterConfig(tree);
    render(<Router routes={tree} errorBoundary={Boundary} />);
    await screen.findByText('Error page (404-as-error)');
    await settle();
    expect(warn.mock.calls.every((call) => !String(call[0]).includes('does not render'))).toBe(true);
  });

  it('catch-all with sibling sections', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    routerConfig.warnOnHiddenChildren = true;
    const tree = root([
      node('home', '/', { component: () => <p>Home</p> }),
      node('catch-all', '/*', { component: () => <p>Not found page</p> }),
      node('section', '/section', { component: () => <p>Section</p> }),
    ]);
    renderAt('/nonexistent', tree);
    await screen.findByText('Not found page');
    await settle();
    expect(warn).not.toHaveBeenCalled();
  });
});
