import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ReactElement, ReactNode } from 'react';
import type { FileRouteOptions, RouteNode } from '../../src/types';
import {
  getRoute,
  routerRuntime,
  Link,
  Outlet,
  Router,
  useInvalidate,
  useLocation,
  useNavigate,
  usePrefetch,
  useRouteStatus,
  useRouterContext,
  useSearchParams,
} from '../../src/index';
import { configureRouter, resetRouterState, setRouterConfig } from '../../src/runtime';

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

// Synthetic runtime tree routes don't exist in the generated RouteId union â€”
// bypass Link's compile-time checking to keep runtime parity.
const RawLink = Link as unknown as (props: {
  to: string;
  params?: Record<string, string | number>;
  search?: string | Record<string, string | number | boolean | null | undefined>;
  exact?: boolean;
  pendingClassName?: string;
  hoverPrefetchDelay?: number;
  as?: (props: any, state: { isActive: boolean; isPending: boolean }) => ReactElement;
  children?: ReactNode;
} & Record<`data-${string}`, string>) => ReturnType<typeof Link>;

const renderAt = (path: string, tree: RouteNode) => {
  window.history.replaceState(null, '', path);
  setRouterConfig(tree);
  return render(<Router routes={tree} />);
};

afterEach(() => {
  cleanup();
  resetRouterState();
  configureRouter({ defaultPrefetch: 'hover' });
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('Link parity additions (original Link.test.tsx)', () => {
  it('does not navigate when the click default is prevented', () => {
    const tree = root([
      node('/', '/', {
        component: () => (
          <div>
            <p>Home</p>
            <RawLink to="/about" data-testid="about">About</RawLink>
          </div>
        ),
      }),
      node('/about', '/about', { component: () => <p>About page</p> }),
    ]);
    renderAt('/', tree);
    const link = screen.getByTestId('about');
    link.addEventListener('click', event => { event.preventDefault(); event.stopPropagation(); }, { capture: true, once: true });
    link.click();
    expect(window.location.pathname).toBe('/');
    expect(screen.queryByText('About page')).toBeNull();
  });

  it('marks only the link whose search matches the pending location', async () => {
    let resolveLoader!: (value: string) => void;
    const tree = root([
      node('/', '/', { component: () => <p>Pending home</p> }),
      node('/search', '/search', {
        loader: () => new Promise<string>(resolve => { resolveLoader = resolve; }),
        component: () => <p>Search page</p>,
      }),
    ]);
    window.history.replaceState(null, '', '/');
    setRouterConfig(tree);
    render(
      <>
        <RawLink to="/search" data-testid="no-search">No search</RawLink>
        <RawLink to="/search" search={{ q: 'x' }} data-testid="with-search" pendingClassName="my-pending">With search</RawLink>
        <RawLink to="/search" search={{ q: 'x' }} data-testid="with-search-default">With search default</RawLink>
        <Router routes={tree} />
      </>
    );
    await screen.findByText('Pending home');
    const noSearch = screen.getByTestId('no-search');
    const withSearch = screen.getByTestId('with-search');
    const withSearchDefault = screen.getByTestId('with-search-default');
    await act(async () => { withSearch.click(); });
    await waitFor(() => expect(withSearch.className).toContain('my-pending'));
    expect(withSearchDefault.className).toContain('pending');
    expect(noSearch.className).not.toContain('pending');
    await act(async () => { resolveLoader('data'); });
    await screen.findByText('Search page');
  });

  it('builds href and navigates from a path template and params', async () => {
    const tree = root([
      node('/', '/', {
        component: () => (
          <div>
            <p>Path home</p>
            <RawLink to="/user/$id" params={{ id: '42' }} data-testid="to-user">To user</RawLink>
          </div>
        ),
      }),
      node('/user/$id', '/user/:id', { component: () => <ParamsDisplay /> }),
    ]);
    renderAt('/', tree);
    await screen.findByText('Path home');
    const link = screen.getByTestId('to-user');
    expect(link.getAttribute('href')).toBe('/user/42');
    await act(async () => { link.click(); });
    await waitFor(() => expect(screen.getByTestId('params').textContent).toBe('{"id":"42"}'));
  });

  it('uses the prefetch strategy current at hover time', async () => {
    const loader = vi.fn(async () => 'about data');
    const tree = root([
      node('/', '/', {
        component: () => (
          <div>
            <p>Hover home</p>
            <RawLink to="/about" hoverPrefetchDelay={10} data-testid="about-hover">About hover</RawLink>
          </div>
        ),
      }),
      node('/about', '/about', { loader, component: () => <p>About page</p> }),
    ]);
    renderAt('/', tree);
    await screen.findByText('Hover home');
    vi.useFakeTimers();
    configureRouter({ defaultPrefetch: 'none' });
    fireEvent.mouseEnter(screen.getByTestId('about-hover'));
    await act(async () => { vi.advanceTimersByTime(100); });
    expect(loader).not.toHaveBeenCalled();
    configureRouter({ defaultPrefetch: 'hover' });
    fireEvent.mouseEnter(screen.getByTestId('about-hover'));
    await act(async () => { vi.advanceTimersByTime(100); });
    expect(loader).toHaveBeenCalledTimes(1);
  });
});

// The parity trees use route IDs that are not in the playground route map,
// so the id side of getRoute is widened for these probes.
const hookRoute = (id: string) => getRoute(id as never) as unknown as ReturnType<typeof getRoute<'/playground/live'>>;

const ParamsDisplay = () => {
  const params = hookRoute('/user/$id').useParams();
  return <span data-testid="params">{JSON.stringify(params)}</span>;
};
const HookProbe = ({ hook }: { hook: () => unknown }) => (
  <span data-testid="hook-value">{JSON.stringify(hook(), (_key, value) => (typeof value === 'function' ? '[Function]' : value))}</span>
);
const hookTree = (hook: () => unknown) => root([
  node('/', '/', { loader: async () => 'home data', component: () => <HookProbe hook={hook} /> }),
  node('/about', '/about', { loader: async () => 'about data', component: () => <HookProbe hook={hook} /> }),
  node('/user/$id', '/user/:id', { component: () => <HookProbe hook={hook} /> }),
  node('/test', '/test', { loader: async () => 'cached data', component: () => <HookProbe hook={hook} /> }),
]);
const renderHookAt = async (hook: () => unknown, path = '/') => {
  renderAt(path, hookTree(hook));
  await waitFor(() => expect(screen.getByTestId('hook-value').textContent).not.toBe(''));
};

describe('hooks parity (original Link.test.tsx)', () => {
  it('useParams returns an empty object on the root path', async () => {
    await renderHookAt(() => hookRoute('/user/$id').useParams());
    expect(screen.getByTestId('hook-value').textContent).toBe('{}');
  });

  it('useParams returns route params', async () => {
    await renderHookAt(() => hookRoute('/user/$id').useParams(), '/user/42');
    expect(screen.getByTestId('hook-value').textContent).toBe('{"id":"42"}');
  });

  it('useLocation returns the current pathname and search', async () => {
    await renderHookAt(() => useLocation().pathname);
    expect(screen.getByTestId('hook-value').textContent).toBe('"/"');
    cleanup();
    await renderHookAt(() => useLocation().search, '/about?q=test');
    expect(screen.getByTestId('hook-value').textContent).toBe('"?q=test"');
  });

  it('useNavigate returns a function', async () => {
    await renderHookAt(() => typeof useNavigate());
    expect(screen.getByTestId('hook-value').textContent).toBe('"function"');
  });

  it('usePrefetch returns the stable runtime prefetch', async () => {
    await renderHookAt(() => usePrefetch() === routerRuntime.prefetch);
    expect(screen.getByTestId('hook-value').textContent).toBe('true');
  });

  it('usePrefetch warms a route outside any navigation (heavy-screen warmup)', async () => {
    const loader = vi.fn(async () => 'reports data');
    const HeavyWarm = () => {
      const prefetch = usePrefetch();
      return (
        <button
          data-testid="warm"
          onClick={() => { void prefetch('/reports'); }}
        />
      );
    };
    renderAt('/home', root([
      node('/reports', '/reports', { loader, component: () => <p>Reports</p> }),
      node('/home', '/home', { component: () => <HeavyWarm /> }),
    ]));
    await screen.getByTestId('warm');
    await act(async () => { screen.getByTestId('warm').click(); });
    // The loader ran WITHOUT navigating: prefetch warms the cache in place.
    await waitFor(() => expect(loader).toHaveBeenCalledTimes(1));
    expect(window.location.pathname).toBe('/home');
  });

  it('useLoaderState returns loader data after loading', async () => {
    await renderHookAt(() => hookRoute('/').useLoaderData<string>());
    expect(screen.getByTestId('hook-value').textContent).toBe('"home data"');
  });

  it('useSearchParams exposes parsed params and getSearchParams', async () => {
    await renderHookAt(() => Object.fromEntries(useSearchParams().searchParams.entries()), '/about?foo=bar&baz=qux');
    expect(screen.getByTestId('hook-value').textContent).toBe('{"foo":"bar","baz":"qux"}');
    cleanup();
    await renderHookAt(() => useSearchParams().getSearchParams('foo'), '/about?foo=bar');
    expect(screen.getByTestId('hook-value').textContent).toBe('"bar"');
    cleanup();
    await renderHookAt(() => useSearchParams().getSearchParams('missing'), '/about?foo=bar');
    // Deliberate API extension: absent keys yield null (and repeated keys an array)
    // instead of the original's '' placeholder.
    expect(screen.getByTestId('hook-value').textContent).toBe('null');
  });

  it('useSearchParams returns stable identities across re-renders with the same search', async () => {
    const identities: ReturnType<typeof useSearchParams>[] = [];
    const Probe = () => {
      identities.push(useSearchParams());
      return null;
    };
    const tree = hookTree(() => { Probe(); return null; });
    const { rerender } = renderAt('/about?foo=bar', tree);
    await waitFor(() => expect(identities.length).toBeGreaterThan(0));
    const initial = identities[identities.length - 1]!;
    // A plain re-render (no navigation): both identities hold, so memoized
    // consumers can safely list them in their dependency arrays.
    rerender(<Router routes={tree} />);
    await waitFor(() => expect(identities.length).toBeGreaterThan(1));
    const afterRerender = identities[identities.length - 1]!;
    expect(afterRerender.setSearchParams).toBe(initial.setSearchParams);
    expect(afterRerender.searchParams).toBe(initial.searchParams);
    // A search change is a full navigation: the parsed params refresh.
    await act(async () => {
      initial.setSearchParams('foo', 'baz');
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    const afterUpdate = identities[identities.length - 1]!;
    expect(afterUpdate.searchParams.get('foo')).toBe('baz');
  });

  it('setSearchParams is a full navigation: the loader reruns for the new search', async () => {
    const loader = vi.fn(async ({ search }: any) => `page:${search.page ?? '1'}`);
    const tree = root([node('/list', '/list', { loader, staleTime: Infinity, component: () => <p>List</p> })]);
    renderAt('/list', tree);
    await screen.findByText('List');
    expect(loader).toHaveBeenCalledTimes(1);
    const { updateSearchParams } = await import('../../src/core/actions');
    await act(async () => {
      updateSearchParams('page', '2');
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    const { cache } = await import('../../src/core/state');
    await waitFor(() => expect(window.location.search).toBe('?page=2'));
    const newKey = [...cache.keys()].find((key) => key.includes('page=2'));
    expect(newKey).toBeTruthy();
    // The new pathname + search combination is its own navigation: fresh
    // loader data committed for the new cache key.
    expect(loader).toHaveBeenCalledTimes(2);
    expect(loader.mock.calls[1]?.[0]).toMatchObject({ search: { page: '2' } });
    expect(cache.get(newKey!)!.value).toBe('page:2');
  });

  it('setSearchParams with identical parameters is a no-op', async () => {
    const loader = vi.fn(async ({ search }: any) => `page:${search.page ?? '1'}`);
    const tree = root([node('/list', '/list', { loader, component: () => <p>List</p> })]);
    renderAt('/list?page=2', tree);
    await screen.findByText('List');
    expect(loader).toHaveBeenCalledTimes(1);
    const { updateSearchParams } = await import('../../src/core/actions');
    const pushes: string[] = [];
    const env = (await import('../../src/core/env')).getRouterEnv();
    const originalPush = env.push.bind(env);
    (env as any).push = (url: string, state?: unknown) => { pushes.push(url); return originalPush(url, state); };
    await act(async () => { updateSearchParams('page', '2'); });
    expect(pushes).toEqual([]);
    expect(loader).toHaveBeenCalledTimes(1);
    expect(window.location.search).toBe('?page=2');
    (env as any).push = originalPush;
  });

  it('setSearchParams with canonically identical parameters is a no-op', async () => {
    const loader = vi.fn(async ({ search }: any) => `q:${search.q ?? ''}`);
    const tree = root([node('/list', '/list', { loader, component: () => <p>List</p> })]);
    renderAt('/list?q=a%20b&page=2', tree);
    await screen.findByText('List');
    expect(loader).toHaveBeenCalledTimes(1);
    const pushes: string[] = [];
    const env = (await import('../../src/core/env')).getRouterEnv();
    const originalPush = env.push.bind(env);
    (env as any).push = (url: string, state?: unknown) => { pushes.push(url); return originalPush(url, state); };
    try {
      const { updateSearchParams } = await import('../../src/core/actions');
      // `%20` (in the URL) vs `+` (URLSearchParams serialization): same value.
      await act(async () => { updateSearchParams('q', 'a b'); });
      // Reordered parameters: same parameters.
      await act(async () => {
        updateSearchParams((prev) => {
          const next = new URLSearchParams();
          [...prev.entries()].reverse().forEach(([key, value]) => next.append(key, value));
          return next;
        });
      });
      expect(pushes).toEqual([]);
      expect(loader).toHaveBeenCalledTimes(1);
    } finally {
      (env as any).push = originalPush;
    }
  });

  it('setSearchParams with { replace: true } rewrites the entry instead of pushing', async () => {
    const Page = () => {
      const { setSearchParams } = useSearchParams();
      return (
        <div>
          <button data-testid="replace-string" onClick={() => setSearchParams('page', '2', { replace: true })}>Replace</button>
          <button data-testid="replace-fn" onClick={() => setSearchParams((prev) => { prev.set('page', '3'); return prev; }, { replace: true })}>Replace fn</button>
        </div>
      );
    };
    renderAt('/list', root([node('/list', '/list', { loader: async () => 'data', component: () => <Page /> })]));
    await waitFor(() => expect(screen.getByTestId('replace-string')).toBeTruthy());
    const pushes: string[] = [];
    const replaces: string[] = [];
    const env = (await import('../../src/core/env')).getRouterEnv();
    const originalPush = env.push.bind(env);
    const originalReplace = env.replace.bind(env);
    (env as any).push = (url: string, state?: unknown) => { pushes.push(url); return originalPush(url, state); };
    (env as any).replace = (url: string, state?: unknown) => { replaces.push(url); return originalReplace(url, state); };
    try {
      await act(async () => { screen.getByTestId('replace-string').click(); });
      await waitFor(() => expect(window.location.search).toBe('?page=2'));
      await act(async () => { screen.getByTestId('replace-fn').click(); });
      await waitFor(() => expect(window.location.search).toBe('?page=3'));
      expect(pushes).toEqual([]);
      expect(replaces).toContain('/list?page=2');
      expect(replaces).toContain('/list?page=3');
    } finally {
      (env as any).push = originalPush;
      (env as any).replace = originalReplace;
    }
  });

  it('setSearchParams calls compose across hook instances in the same tick', async () => {
    const SetterA = () => {
      const { setSearchParams } = useSearchParams();
      return <button data-testid="set-a" onClick={() => setSearchParams((prev) => { prev.set('a', '1'); return prev; })}>A</button>;
    };
    const SetterB = () => {
      const { setSearchParams } = useSearchParams();
      return <button data-testid="set-b" onClick={() => setSearchParams((prev) => { prev.set('b', '2'); return prev; })}>B</button>;
    };
    const Both = () => (<><SetterA /><SetterB /></>);
    renderAt('/test', root([node('/test', '/test', { loader: async () => 'cached data', component: () => <Both /> })]));
    await waitFor(() => expect(screen.getByTestId('set-a')).toBeTruthy());
    // Both setters fire in the same tick (separate hook instances, as sibling
    // components would): neither intent may overwrite the other.
    await act(async () => {
      screen.getByTestId('set-a').click();
      screen.getByTestId('set-b').click();
    });
    await waitFor(() => expect(window.location.search).toContain('a=1'));
    expect(window.location.search).toContain('b=2');
  });

  it('setSearchParams updates the URL for strings and functions', async () => {
    const SetComponent = () => {
      const { setSearchParams } = useSearchParams();
      return (
        <div>
          <button data-testid="set-string" onClick={() => setSearchParams('color', 'red')}>Set</button>
          <button data-testid="set-fn" onClick={() => setSearchParams(prev => { prev.set('page', '3'); return prev; })}>Set fn</button>
        </div>
      );
    };
    renderAt('/test', root([node('/test', '/test', { loader: async () => 'cached data', component: () => <SetComponent /> })]));
    await waitFor(() => expect(screen.getByTestId('set-string')).toBeTruthy());
    await act(async () => { screen.getByTestId('set-string').click(); });
    await waitFor(() => expect(window.location.search).toBe('?color=red'));
    await act(async () => { screen.getByTestId('set-fn').click(); });
    await waitFor(() => expect(window.location.search).toContain('page=3'));
    expect(window.location.search).toContain('color=red');
  });

  it('setSearchParams reruns the route loader for the new search', async () => {
    const loader = vi.fn(async ({ search }: any) => `data:${search.brand ?? 'none'}`);
    const SearchPage = () => {
      const { getSearchParams, setSearchParams } = useSearchParams();
      const data = hookRoute('/test').useLoaderData<string>();
      return (
        <div>
          <span data-testid="loader-data">{String(data)}</span>
          <span data-testid="brand">{getSearchParams('brand')}</span>
          <button data-testid="set-brand" onClick={() => setSearchParams('brand', 'nike')}>Set brand</button>
        </div>
      );
    };
    renderAt('/test', root([node('/test', '/test', { loader, component: () => <SearchPage /> })]));
    await waitFor(() => expect(screen.getByTestId('loader-data').textContent).toBe('data:none'));
    expect(loader).toHaveBeenCalledTimes(1);
    await act(async () => { screen.getByTestId('set-brand').click(); });
    expect(window.location.search).toBe('?brand=nike');
    expect(screen.getByTestId('brand').textContent).toBe('nike');
    // The new search is a full navigation: pushed entry, loader re-run,
    // fresh data committed for the new path+search cache key.
    await waitFor(() => expect(screen.getByTestId('loader-data').textContent).toBe('data:nike'));
    expect(loader).toHaveBeenCalledTimes(2);
    expect(loader.mock.calls[1]?.[0]).toMatchObject({ search: { brand: 'nike' } });
  });

  it('invalidate after setSearchParams reruns the loader with the new search', async () => {
    const brands: string[] = [];
    const loader = vi.fn(async ({ search }: any) => {
      const brand = search.brand ?? '';
      brands.push(brand);
      return brand ? `brand:${brand}` : 'no brand';
    });
    const SearchPage = () => {
      const { setSearchParams } = useSearchParams();
      const invalidate = useInvalidate();
      const data = hookRoute('/test').useLoaderData<string>();
      return (
        <div>
          <span data-testid="loader-data">{String(data)}</span>
          <button
            data-testid="apply-brand"
            onClick={async () => {
              setSearchParams('brand', 'nike');
              await invalidate();
            }}
          >
            Apply brand
          </button>
        </div>
      );
    };
    renderAt('/test', root([node('/test', '/test', { loader, component: () => <SearchPage /> })]));
    await waitFor(() => expect(screen.getByTestId('loader-data').textContent).toBe('no brand'));
    await act(async () => { screen.getByTestId('apply-brand').click(); });
    expect(window.location.search).toBe('?brand=nike');
    await waitFor(() => expect(screen.getByTestId('loader-data').textContent).toBe('brand:nike'));
    expect(new Set(brands)).toEqual(new Set(['', 'nike']));
  });

  it('useRouterContext returns context and setContext updates it', async () => {
    await renderHookAt(() => {
      const { context, setContext } = useRouterContext();
      return { hasContext: typeof context === 'object', hasSetContext: typeof setContext === 'function' };
    });
    expect(screen.getByTestId('hook-value').textContent).toBe('{"hasContext":true,"hasSetContext":true}');

    cleanup();
    const ContextUpdater = () => {
      const { context, setContext } = useRouterContext();
      return (
        <div>
          <span data-testid="context-value">{String(context.custom)}</span>
          <button data-testid="update-context" onClick={() => setContext(previous => ({ ...previous, custom: 'updated' }))}>Update</button>
        </div>
      );
    };
    renderAt('/', root([node('/', '/', { component: () => <ContextUpdater /> })]));
    await waitFor(() => expect(screen.getByTestId('context-value').textContent).toBe('undefined'));
    await act(async () => { screen.getByTestId('update-context').click(); });
    expect(screen.getByTestId('context-value').textContent).toBe('updated');
  });

  it('useRouteStatus becomes false after loading completes', async () => {
    await renderHookAt(() => useRouteStatus(status => status === 'pending'));
    expect(screen.getByTestId('hook-value').textContent).toBe('false');
  });

  it('useRouteStatus is true while an optimistic revalidation runs', async () => {
    let resolveLoader!: (value: string) => void;
    const tree = root([
      node('/', '/', { component: () => <p>Loading home</p> }),
      node('/opt', '/opt', {
        loader: () => new Promise<string>(resolve => { resolveLoader = resolve; }),
        staleTime: 0,
        optimistic: true,
        component: () => <p>Opt page</p>,
      }),
    ]);
    const Probe = () => {
      const loading = useRouteStatus(status => status === 'pending' || status === 'optimistic');
      const navigate = useNavigate();
      return (
        <div>
          <button data-testid="go-opt" onClick={() => { void navigate('/opt'); }}>{loading ? 'yes' : 'no'}</button>
          <button data-testid="go-home" onClick={() => { void navigate('/'); }}>home</button>
        </div>
      );
    };
    window.history.replaceState(null, '', '/');
    setRouterConfig(tree);
    render(
      <>
        <Probe />
        <Router routes={tree} />
      </>
    );
    await screen.findByText('Loading home');
    expect(screen.getByTestId('go-opt').textContent).toBe('no');
    await act(async () => { screen.getByTestId('go-opt').click(); });
    await waitFor(() => expect(resolveLoader).toBeDefined());
    await act(async () => { resolveLoader('v1'); });
    await screen.findByText('Opt page');
    expect(screen.getByTestId('go-opt').textContent).toBe('no');
    await act(async () => { screen.getByTestId('go-home').click(); });
    await screen.findByText('Loading home');
    await act(async () => { screen.getByTestId('go-opt').click(); });
    await waitFor(() => expect(screen.getByTestId('go-opt').textContent).toBe('yes'));
    await act(async () => { resolveLoader('v2'); });
    await waitFor(() => expect(screen.getByTestId('go-opt').textContent).toBe('no'));
  });

  it('useInvalidate returns a function', async () => {
    await renderHookAt(() => typeof useInvalidate());
    expect(screen.getByTestId('hook-value').textContent).toBe('"function"');
  });

  it('re-renders only links whose active state flips', async () => {
    const renderCounts: Record<string, number> = {};
    const CountingAnchor = (props: any) => {
      renderCounts[props.href] = (renderCounts[props.href] ?? 0) + 1;
      return <a {...props} />;
    };
    const tree = root([
      node('/rc-a', '/rc-a', { component: () => <p>Page A</p> }),
      node('/rc-b', '/rc-b', { loader: async () => 'b data', component: () => <p>Page B</p> }),
      node('/rc-c', '/rc-c', { component: () => <p>Page C</p> }),
    ]);
    window.history.replaceState(null, '', '/rc-a');
    setRouterConfig(tree);
    render(
      <>
        <RawLink to="/rc-a" as={CountingAnchor}>A</RawLink>
        <RawLink to="/rc-b" as={CountingAnchor}>B</RawLink>
        <RawLink to="/rc-c" as={CountingAnchor}>C</RawLink>
        <Router routes={tree} />
      </>
    );
    await screen.findByText('Page A');
    for (const key of Object.keys(renderCounts)) renderCounts[key] = 0;
    await act(async () => { screen.getByText('B').click(); });
    await screen.findByText('Page B');
    expect(renderCounts['/rc-a']).toBeGreaterThan(0);
    expect(renderCounts['/rc-b']).toBeGreaterThan(0);
    expect(renderCounts['/rc-c']).toBe(0);
  });
});

