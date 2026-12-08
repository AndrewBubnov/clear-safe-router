// Pins the documented retry recipe (README "Error Handling" /
// routes-and-loaders.md): an app-level `errorFallback` whose button calls
// `useInvalidate()` re-runs the route loaders, clears the route's error maps
// and flips the route back to content once data commits. The built-in
// `<p role="alert">` is deliberately text-only — this is how an app adds
// the retry affordance.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { FileRouteOptions, RouteNode } from '../../src/types';
import { Outlet, Router, useInvalidate } from '../../src/index';
import { resetRouterState, setRouterConfig } from '../../src/runtime';

const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));

const node = (id: string, path: string, options: FileRouteOptions<any> = {}, children: RouteNode[] = []): RouteNode => ({
  id, path, options, children,
  useParams: () => ({}), useSearch: () => ({}), useLoaderData: () => undefined, useRouteStatus: () => 'idle',
}) as unknown as RouteNode;
const root = (children: RouteNode[]) => node('__root__', '/', { component: () => <Outlet /> }, children);

afterEach(() => { cleanup(); resetRouterState(); window.history.replaceState(null, '', '/'); });

describe('documented retry recipe: errorFallback + useInvalidate', () => {
  it('the retry button re-runs the loader and restores the content', async () => {
    let fail = true;
    let runs = 0;
    const tree = root([
      node('/flaky', '/flaky', {
        loader: async () => { runs++; if (fail) throw new Error('network down'); await delay(10); return 'fresh data'; },
        component: () => <p>Flaky content</p>,
      }),
    ]);
    setRouterConfig(tree);
    window.history.replaceState(null, '', '/flaky');
    // The recipe from the docs: a router-level fallback with a retry button.
    const RetryErrorView = ({ error }: { error: Error }) => {
      const invalidate = useInvalidate();
      return (
        <div role="alert">
          <p>{error.message}</p>
          <button onClick={() => invalidate()}>Retry</button>
        </div>
      );
    };
    render(<Router routes={tree} errorFallback={RetryErrorView} />);

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('network down');
    expect(screen.queryByText('Flaky content')).toBeNull();
    expect(runs).toBe(1);

    // The failure clears: clicking retry re-runs the loader and, once it
    // succeeds, the error maps are cleared and the content renders again.
    fail = false;
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Retry' })); });
    await screen.findByText('Flaky content');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(runs).toBe(2);
  });
});
