import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { FileRouteOptions, RouteNode } from '../../src/types';
import { Outlet, Router } from '../../src/index';
import { resetRouterState, setRouterConfig } from '../../src/runtime';

const node = (id: string, path: string, options: FileRouteOptions<any> = {}, children: RouteNode[] = []): RouteNode => ({
  id, path, options, children,
  useParams: () => ({}), useSearch: () => ({}), useLoaderData: () => undefined, useRouteStatus: () => 'idle',
}) as unknown as RouteNode;
const root = (children: RouteNode[]) => node('__root__', '/', { component: () => <Outlet /> }, children);

afterEach(() => { cleanup(); resetRouterState(); window.history.replaceState(null, '', '/'); });

describe('loader error with NO errorFallback anywhere (CRR footgun parity)', () => {
  it('renders the built-in role=alert message, never a silent empty page', async () => {
    const tree = root([
      node('/broken', '/broken', { loader: async () => { throw new Error('boom'); }, component: () => <p>Broken</p> }),
    ]);
    setRouterConfig(tree);
    window.history.replaceState(null, '', '/broken');
    render(<Router routes={tree} />);
    // No route errorFallback, no <Router errorFallback> — the built-in
    // minimal fallback must show the message visibly (role=alert).
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe('boom');
  });

  it('the router-level errorFallback still wins over the built-in', async () => {
    const tree = root([
      node('/broken', '/broken', { loader: async () => { throw new Error('boom'); }, component: () => <p>Broken</p> }),
    ]);
    setRouterConfig(tree);
    window.history.replaceState(null, '', '/broken');
    render(<Router routes={tree} errorFallback={({ error }: any) => <p>Router saw: {error.message}</p>} />);
    await screen.findByText('Router saw: boom');
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
