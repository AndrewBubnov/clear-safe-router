// Regression test for BUG-CSR-1 (compare-routers journals/csr.md): a
// fire-and-forget invalidate of a SECTION fired from a child route, followed
// by navigating back to the section while the refetch is still in flight,
// must not mount the section layout without data (crash) and must not flip
// the pending navigation to active. The section component here is
// deliberately unguarded — before the fix it crashed exactly like the
// reported app (blank page, React unmounted the whole tree).
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { FileRouteOptions, RouteNode } from '../../src/types';
import { Link, Outlet, Router } from '../../src/index';
import { getRoute } from '../../src/route';
import { invalidate } from '../../src/core';
import { resetRouterState, setRouterConfig } from '../../src/runtime';

const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));
const errors: string[] = [];

const node = (id: string, path: string, options: FileRouteOptions<any> = {}, children: RouteNode[] = []): RouteNode => ({
  id, path, options, children,
  useParams: () => ({}), useSearch: () => ({}), useLoaderData: () => undefined, useRouteStatus: () => 'idle',
}) as unknown as RouteNode;

const summaryStore = { top: 'Alpha' };

const tree = () => node('__root__', '/', { component: () => <Outlet /> }, [
  node('clients', '/clients', {
    loader: async () => { await delay(120); return { clients: 40, top: summaryStore.top }; },
    staleTime: 5000,
    component: () => {
      const api = getRoute as unknown as (id: string) => { useLoaderData(): { clients: number; top: string } };
      const summary = api('clients').useLoaderData();
      return (
        <section>
          <p>Клиентов: {summary.clients} · Топ: {summary.top}</p>
          <Outlet />
        </section>
      );
    },
  }, [
    node('clients/', '/clients/', {
      loader: async () => { await delay(60); return ['c1']; },
      staleTime: 5000,
      component: () => { return <Link toRaw="/clients/c1">Alpha</Link>; },
    }),
    node('clients/$clientId', '/clients/:clientId', {
      loader: async () => { await delay(40); return { id: 'c1' }; },
      staleTime: 5000,
      component: () => {
        return (
          <div>
            <Link toRaw="/clients">← к списку</Link>
            <button
              data-testid="rename-submit"
              onClick={() => { void invalidate('/clients'); }}
            >
              Rename
            </button>
          </div>
        );
      },
    }),
  ]),
]);

afterEach(() => { cleanup(); resetRouterState(); window.history.replaceState(null, '', '/'); errors.length = 0; });

describe('BUG-CSR-1 app-level regression: invalidate + navigate back to the section', () => {
  it('renders the section fresh instead of crashing the whole app', async () => {
    const consoleError = console.error;
    console.error = (...args: unknown[]) => { errors.push(args.map(String).join(' ')); };
    try {
      const routes = tree();
      setRouterConfig(routes);
      window.history.replaceState(null, '', '/clients');
      render(<Router routes={routes} defaultStaleTime={5000} />);

      await screen.findByText(/Клиентов: 40/);
      fireEvent.click(screen.getByText('Alpha'));
      await screen.findByText('← к списку', undefined, { timeout: 4000 });

      // Fire-and-forget invalidate of the section (the reported app's action
      // code), then click the back link immediately — the invalidate refetch
      // is still in flight when the navigation to /clients starts.
      await act(async () => { fireEvent.click(screen.getByTestId('rename-submit')); });
      await act(async () => { fireEvent.click(screen.getByText('← к списку')); });

      // The section re-renders WITH its data into the still-mounted shell:
      // the superseded invalidate resolution must never surface as undefined
      // layout data, and the pending navigation must not be flipped to
      // active (its "renders the previous match chain" flash is the crash).
      await screen.findByText(/Клиентов: 40/, undefined, { timeout: 4000 });
      expect(errors.join('\n')).not.toMatch(/Cannot read properties of undefined/);
      expect(window.location.pathname).toBe('/clients');
    } finally {
      console.error = consoleError;
    }
  });
});
