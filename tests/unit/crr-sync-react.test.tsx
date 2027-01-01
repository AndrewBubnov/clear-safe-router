import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Link, Outlet, Router, routerRuntime, useBlocker, useNavigate, useSearchParams, useSubmitAction } from '../../src/index';
import { resetRouterState, setRouterConfig } from '../../src/core/actions';
import { blockerStateStore, blockedTargetStore } from '../../src/core/state';
import type { FileRouteOptions, RouteNode } from '../../src/types';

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

describe('CRR 3.2.1–4.0.4 React adapter sync', () => {
  it('useBlocker allows an escape destination when dirty and blocks only matching targets when clean', async () => {
    const tree = root([
      node('/form', '/form', { component: () => <p>form</p> }),
      node('/help', '/help', { component: () => <p>help</p> }),
      node('/checkout', '/checkout', { component: () => <p>checkout</p> }),
    ]);
    renderAt('/form', tree);
    await screen.findByText('form');

    // Only block /checkout (render-time nextLocation is null -> state stays unblocked).
    const checkoutGuard = renderHook(() =>
      useBlocker(({ nextLocation }) => nextLocation?.pathname === '/checkout'),
    );
    expect(blockerStateStore.getState()).toBe('unblocked');

    await act(async () => { await routerRuntime.navigate('/checkout'); });
    expect(blockerStateStore.getState()).toBe('blocked');
    expect(blockedTargetStore.getState()?.pathname).toBe('/checkout');
    expect(window.location.pathname).toBe('/form');

    await act(async () => { checkoutGuard.result.current.reset(); });
    await act(async () => { await routerRuntime.navigate('/help'); });
    expect(window.location.pathname).toBe('/help');
    checkoutGuard.unmount();

    // Dirty blocker that lets /form through.
    const dirtyGuard = renderHook(() =>
      useBlocker(({ nextLocation }) => nextLocation?.pathname !== '/form'),
    );
    await waitFor(() => expect(blockerStateStore.getState()).toBe('charged'));
    await act(async () => { await routerRuntime.navigate('/form'); });
    expect(window.location.pathname).toBe('/form');
    dirtyGuard.unmount();
  });

  it('Link preserves state across render and hover prefetch strategies', async () => {
    const prefetchSpy = vi.spyOn(routerRuntime, 'prefetch').mockResolvedValue();
    const tree = root([
      node('/', '/', {
        component: () => (
          <>
            <Link toRaw="/render-target" prefetch="render" state={{ via: 'render' }}>Render</Link>
            <Link toRaw="/hover-target" prefetch="hover" hoverPrefetchDelay={0} state={{ via: 'hover' }}>Hover</Link>
          </>
        ),
      }),
      node('/render-target', '/render-target', { component: () => <p>RT</p> }),
      node('/hover-target', '/hover-target', { component: () => <p>HT</p> }),
    ]);
    renderAt('/', tree);
    await waitFor(() => expect(prefetchSpy).toHaveBeenCalledWith(
      { toRaw: '/render-target', state: { via: 'render' } },
      expect.any(AbortSignal),
    ));

    fireEvent.mouseEnter(screen.getByText('Hover'));
    await waitFor(() => expect(prefetchSpy).toHaveBeenCalledWith(
      { toRaw: '/hover-target', state: { via: 'hover' } },
    ));
  });

  it('leaves external links to the browser', async () => {
    const navigateSpy = vi.spyOn(routerRuntime, 'navigate');
    const prefetchSpy = vi.spyOn(routerRuntime, 'prefetch').mockResolvedValue();
    const beforeNavigate = vi.fn();
    const tree = root([
      node('/', '/', {
        component: () => (
          <>
            <Link toRaw="https://example.com/x" beforeNavigate={beforeNavigate}>External</Link>
            <Link toRaw="//example.com/x" beforeNavigate={beforeNavigate}>Protocol</Link>
          </>
        ),
      }),
    ]);
    renderAt('/', tree);
    await screen.findByText('External');
    const suppress = (event: Event) => event.preventDefault();
    document.addEventListener('click', suppress);
    try {
      fireEvent.click(screen.getByText('External'));
      fireEvent.click(screen.getByText('Protocol'));
    } finally {
      document.removeEventListener('click', suppress);
    }
    expect(beforeNavigate).not.toHaveBeenCalled();
    // Only the router's initial boot navigation may run.
    expect(navigateSpy).toHaveBeenCalledTimes(1);
    expect(prefetchSpy).not.toHaveBeenCalled();
  });

  it('preserves the fragment on initial commit', async () => {
    window.history.replaceState(null, '', '/docs?q=1#install');
    const tree = root([node('/docs', '/docs', { component: () => <div>Docs</div> })]);
    setRouterConfig(tree);
    render(<Router routes={tree} />);
    await screen.findByText('Docs');
    expect(window.location.hash).toBe('#install');
  });

  it('leaves anchor changes to the browser but processes same-path state traversal', async () => {
    const beforeLoad = vi.fn();
    const tree = root([
      node('/guide', '/guide', { beforeLoad, component: () => <div>Guide</div> }),
    ]);
    window.history.replaceState(null, '', '/guide');
    setRouterConfig(tree);
    render(<Router routes={tree} />);
    await screen.findByText('Guide');
    beforeLoad.mockClear();
    const land = (state: unknown, url: string) =>
      act(async () => {
        window.history.pushState(state, '', url);
        window.dispatchEvent(new PopStateEvent('popstate', { state }));
      });

    await land(null, '/guide#example');
    expect(beforeLoad).not.toHaveBeenCalled();
    expect(window.location.hash).toBe('#example');
    await land({ page: 2 }, '/guide#another');
    expect(beforeLoad).toHaveBeenCalledOnce();
    expect(window.history.state).toEqual({ page: 2 });
    await land(null, '/guide#another');
    expect(beforeLoad).toHaveBeenCalledTimes(2);
  });

  it('useSubmitAction skips stale callbacks and does not reset the form on a stale success', async () => {
    let releaseFirst!: () => void;
    const gate = new Promise<void>((resolve) => { releaseFirst = resolve; });
    const onSuccess = vi.fn();

    const FormProbe = () => {
      const { onSubmit, isSubmitting } = useSubmitAction('save', { onSuccess });
      return (
        <form data-testid="form" onSubmit={(e) => { void onSubmit(e); }}>
          <input name="title" data-testid="input" defaultValue="" />
          <button type="submit">save:{String(isSubmitting)}</button>
        </form>
      );
    };

    const tree = root([
      node('/items', '/items', {
        actions: () => ({
          save: async (data: Record<string, unknown>) => {
            if (data.title === 'first') { await gate; return 'first-ok'; }
            return 'second-ok';
          },
        }),
        component: () => <FormProbe />,
      }),
    ]);
    renderAt('/items', tree);
    await screen.findByTestId('form');
    const input = screen.getByTestId('input') as HTMLInputElement;
    const form = screen.getByTestId('form');

    await act(async () => {
      input.value = 'first';
      fireEvent.submit(form);
    });
    await act(async () => {
      input.value = 'second';
      fireEvent.submit(form);
    });
    await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
    expect(onSuccess).toHaveBeenCalledWith('second-ok');
    expect(screen.getByRole('button').textContent).toBe('save:true');

    // User starts typing again before the slow first request finishes.
    input.value = 'typing-new';
    await act(async () => { releaseFirst(); });
    await waitFor(() => expect(screen.getByRole('button').textContent).toBe('save:false'));

    // Stale first completion must neither fire onSuccess nor wipe the input.
    expect(onSuccess).toHaveBeenCalledTimes(1);
    expect(input.value).toBe('typing-new');
  });

  it.each(['/other', '/list'])('unblocks search on %s after a superseded loader ignores abort', async (path) => {
    let release!: () => void;
    const slow = new Promise<void>((resolve) => { release = resolve; });
    const Toolbar = () => {
      const { setSearchParams } = useSearchParams();
      const navigate = useNavigate();
      return (
        <>
          <button
            onClick={() => {
              setSearchParams('slow', '1');
              setSearchParams('obsolete', '1');
            }}
          >
            Slow filter
          </button>
          <button onClick={() => { void navigate({ toRaw: `${path}?new=1` }); }}>Leave</button>
          <button onClick={() => setSearchParams('page', '2')}>Next page</button>
        </>
      );
    };
    const tree = root([
      node('/list', '/list', {
        component: () => <p>List</p>,
        loader: ({ location }: { location: { search: string } }) => (location.search === '?slow=1' ? slow : 'ready'),
      }),
      node('/other', '/other', { component: () => <p>Other</p> }),
    ]);
    // A shared toolbar stays mounted across navigations.
    render(<><Toolbar /><Router routes={tree} /></>);
    window.history.replaceState(null, '', '/list');
    await act(async () => { await routerRuntime.navigate('/list'); });
    await screen.findByText('List');

    try {
      await act(async () => { screen.getByText('Slow filter').click(); });
      // The slow search navigation is still pending; the old page is gone.
      await act(async () => { screen.getByText('Leave').click(); });
      await waitFor(() => expect(window.location.search).toBe('?new=1'));
      await act(async () => { screen.getByText('Next page').click(); });
      await waitFor(() => expect(window.location.search).toBe('?new=1&page=2'));
    } finally {
      await act(async () => { release(); });
    }
    expect(window.location.search).toBe('?new=1&page=2');
  });

  it.each(['sync', 'async'])('keeps queued search updates after same-path guard redirects (%s)', async (mode) => {
    const Filter = () => {
      const { setSearchParams } = useSearchParams();
      return (
        <button
          onClick={() => {
            setSearchParams(() => new URLSearchParams('a=1'));
            setSearchParams('b', '2');
          }}
        >
          Filter
        </button>
      );
    };
    const tree = root([
      node('/list', '/list', {
        component: () => <Filter />,
        beforeLoad: async ({ location, redirect }: any) => {
          const params = new URLSearchParams(location.search);
          if (params.has('v')) return;
          if (mode === 'async') await Promise.resolve();
          params.set('v', 'list');
          return redirect(`${location.pathname}?${params}`);
        },
      }),
    ]);
    renderAt('/list?v=list', tree);
    const filter = await screen.findByText('Filter');
    await act(async () => { filter.click(); });
    await waitFor(() => expect(window.location.search).toBe('?a=1&v=list&b=2'));
  });

  it('drops sibling search updates when a guard redirects the first one to another page', async () => {
    const Toolbar = () => {
      const { setSearchParams } = useSearchParams();
      return (
        <button
          onClick={() => {
            setSearchParams('restricted', '1');
            setSearchParams('page', '2');
          }}
        >
          Filter
        </button>
      );
    };
    const tree = root([
      node('/list', '/list', {
        component: () => <p>List</p>,
        beforeLoad: ({ location, redirect }: any) => {
          if (location.search) return redirect('/login');
        },
      }),
      node('/login', '/login', { component: () => <p>Login</p> }),
    ]);
    render(<><Toolbar /><Router routes={tree} /></>);
    window.history.replaceState(null, '', '/list');
    await act(async () => { await routerRuntime.navigate('/list'); });
    await screen.findByText('List');
    await act(async () => { screen.getByText('Filter').click(); });
    await waitFor(() => expect(window.location.pathname).toBe('/login'));
    expect(window.location.search).toBe('');
  });
});
