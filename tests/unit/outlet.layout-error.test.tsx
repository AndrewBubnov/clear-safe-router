import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FileRouteOptions, RouteNode } from '../../src/types';
import { Outlet, Router } from '../../src/index';
import { resetRouterState, setRouterConfig, useRouteData } from '../../src/runtime';

const node = (id: string, path: string, options: FileRouteOptions<any> = {}, children: RouteNode[] = []): RouteNode => ({
  id, path, options, children,
}) as unknown as RouteNode;
const root = (children: RouteNode[]) => node('__root__', '/', { component: () => <Outlet /> }, children);

const renderAt = (path: string, tree: RouteNode) => {
  window.history.replaceState(null, '', path);
  setRouterConfig(tree);
  return render(<Router routes={tree} />);
};

afterEach(() => {
  cleanup();
  resetRouterState();
  vi.restoreAllMocks();
  window.history.replaceState(null, '', '/');
});

// A section layout reading its OWN loader data without a guard — the usual
// shape (the pending gate exists precisely because this crashes pre-commit).
const SectionLayout = ({ children }: { children: React.ReactNode }) => {
  const data = useRouteData('/clients').data as { count: number } | undefined;
  return (
    <section data-testid="section-layout">
      <p>clients: {data!.count}</p>
      {children}
    </section>
  );
};

describe('layout route loader failure', () => {
  it('renders the route errorFallback instead of mounting the layout with undefined data', async () => {
    const tree = root([
      node('/clients', '/clients', {
        loader: async () => { throw new Error('section boom'); },
        layout: SectionLayout,
        errorFallback: ({ error }) => <p data-testid="section-error">{error.message}</p>,
        component: () => <Outlet />,
      }, [
        node('/clients/$id', '/clients/:id', { component: () => <p>detail</p> }),
      ]),
    ]);
    renderAt('/clients/1', tree);

    await screen.findByTestId('section-error');
    expect(screen.getByTestId('section-error').textContent).toBe('section boom');
    expect(screen.queryByTestId('section-layout')).toBeNull();
    expect(screen.queryByText('detail')).toBeNull();
  });

  it('a parent layout still renders around a CHILD route error', async () => {
    const tree = root([
      node('/clients', '/clients', {
        loader: async () => ({ count: 48 }),
        layout: SectionLayout,
        component: () => <Outlet />,
      }, [
        node('/clients/$id', '/clients/:id', {
          loader: async () => { throw new Error('detail boom'); },
          errorFallback: ({ error }) => <p data-testid="leaf-error">{error.message}</p>,
          component: () => <p>detail</p>,
        }),
      ]),
    ]);
    renderAt('/clients/1', tree);

    await screen.findByTestId('leaf-error');
    expect(screen.getByTestId('section-layout')).toBeTruthy();
    expect(screen.getByText('clients: 48')).toBeTruthy();
  });

  it('errorFallback receives an invalidate prop to retry with', async () => {
    let shouldFail = true;
    const loader = vi.fn(async () => {
      if (shouldFail) throw new Error('detail boom');
      return 'detail-data';
    });
    const tree = root([
      node('/item', '/item', {
        loader,
        errorFallback: ({ error, invalidate }) => (
          <button data-testid="retry" onClick={() => { void invalidate(); }}>
            {error.message} — retry
          </button>
        ),
        component: () => <p>detail loaded</p>,
      }),
    ]);
    renderAt('/item', tree);
    await screen.findByTestId('retry');

    shouldFail = false;
    await act(async () => { fireEvent.click(screen.getByTestId('retry')); });
    await screen.findByText('detail loaded');
    expect(loader).toHaveBeenCalledTimes(2);
  });
});
