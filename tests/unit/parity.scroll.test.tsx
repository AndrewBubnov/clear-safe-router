import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { Link, Outlet, Router } from '../../src/index';
import { navigate, resetRouterState, setRouterConfig } from '../../src/core/actions';
import { restoreScrollNow } from '../../src/runtime';
import type { FileRouteOptions, RouteNode } from '../../src/types';

const node = (id: string, path: string, options: FileRouteOptions<any> = {}, children: RouteNode[] = []): RouteNode => ({
  id,
  path,
  options,
  children,
}) as unknown as RouteNode;
const root = (children: RouteNode[]) => node('__root__', '/', { component: () => <Outlet /> }, children);

const renderAt = (path: string, tree: RouteNode) => {
  window.history.replaceState(null, '', path);
  setRouterConfig(tree);
  return render(<Router routes={tree} />);
};

const setWindowScroll = (top: number, left = 0) => {
  Object.defineProperty(document, 'scrollingElement', { value: { scrollTop: top, scrollLeft: left }, configurable: true });
};

afterEach(() => {
  cleanup();
  resetRouterState();
  vi.restoreAllMocks();
  window.history.replaceState(null, '', '/');
});

describe('useRestoreScroll parity: window scroll (original useRestoreScroll.test.tsx)', () => {
  it('saves window scroll on leave and restores it on manual call', async () => {
    const scrollTo = vi.fn();
    Object.defineProperty(window, 'scrollTo', { value: scrollTo, configurable: true });
    setWindowScroll(150);
    const tree = root([
      node('/', '/', { scrollRestoration: true, component: () => <Link toRaw="/other">To other</Link> }),
      node('/other', '/other', { component: () => <p>Other page</p> }),
    ]);

    renderAt('/', tree);
    await screen.findByText('To other');
    await act(async () => { screen.getByText('To other').click(); });
    await screen.findByText('Other page');

    await act(async () => { await navigate('/'); });
    await screen.findByText('To other');
    scrollTo.mockClear();

    await act(async () => { restoreScrollNow(); });

    expect(scrollTo).toHaveBeenCalledWith(expect.objectContaining({ top: 150 }));
  });

  it('preserves scrolling while a query change keeps previous data visible', async () => {
    let release!: () => void;
    const pending = new Promise<void>((resolve) => { release = resolve; });
    const scrollTo = vi.fn();
    Object.defineProperty(window, 'scrollTo', { value: scrollTo, configurable: true });
    const tree = root([
      node('/list', '/list', {
        scrollRestoration: true,
        keepPreviousData: true,
        component: () => <Link toRaw="/list?sort=name">Sort</Link>,
        loader: ({ location }: { location: { search: string } }) =>
          location.search ? pending : 'rows',
      }),
    ]);
    renderAt('/list', tree);
    const sort = await screen.findByText('Sort');
    const frame = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
      cb(0);
      return 1;
    });
    try {
      setWindowScroll(400);
      await act(async () => { sort.click(); });
      expect(screen.getByText('Sort')).not.toBeNull();
      setWindowScroll(1500);
      scrollTo.mockClear();
      await act(async () => { release(); });
      expect(window.location.search).toBe('?sort=name');
      expect(scrollTo).not.toHaveBeenCalled();
    } finally {
      frame.mockRestore();
    }
  });

  it('restores scroll on optimistic return only once, before the refresh completes', async () => {
    let release!: (value: string) => void;
    const refresh = new Promise<string>((resolve) => { release = resolve; });
    const loader = vi.fn().mockResolvedValueOnce('cached').mockReturnValue(refresh);
    const scrollTo = vi.fn();
    Object.defineProperty(window, 'scrollTo', { value: scrollTo, configurable: true });
    const tree = root([
      node('/list', '/list', {
        scrollRestoration: true,
        optimistic: true,
        staleTime: 0,
        component: () => <Link toRaw="/away">Leave</Link>,
        loader,
      }),
      node('/away', '/away', { component: () => <Link toRaw="/list">Return</Link> }),
    ]);
    renderAt('/list', tree);
    const leave = await screen.findByText('Leave');
    setWindowScroll(400);
    await act(async () => { leave.click(); });
    const back = await screen.findByText('Return');
    const frame = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
      cb(0);
      return 1;
    });
    try {
      setWindowScroll(0);
      scrollTo.mockClear();
      await act(async () => { back.click(); });
      expect(screen.getByText('Leave')).not.toBeNull();
      expect(scrollTo).toHaveBeenCalledWith(expect.objectContaining({ top: 400 }));

      setWindowScroll(1500);
      scrollTo.mockClear();
      await act(async () => { release('fresh'); });
      expect(loader).toHaveBeenCalledTimes(2);
      expect(scrollTo).not.toHaveBeenCalled();
    } finally {
      frame.mockRestore();
    }
  });

  it('reads the scroll map fresh on every restore call', async () => {
    const scrollTo = vi.fn();
    Object.defineProperty(window, 'scrollTo', { value: scrollTo, configurable: true });
    setWindowScroll(300);
    const tree = root([
      node('/', '/', { scrollRestoration: true, component: () => <p>Home</p> }),
      node('/other', '/other', { component: () => <p>Other page</p> }),
    ]);

    renderAt('/', tree);
    await screen.findByText('Home');
    await act(async () => { await navigate('/other'); });
    await screen.findByText('Other page');
    await act(async () => { await navigate('/'); });
    await screen.findByText('Home');

    scrollTo.mockClear();
    await act(async () => { restoreScrollNow(); });
    expect(scrollTo).toHaveBeenCalledWith(expect.objectContaining({ top: 300 }));

    scrollTo.mockClear();
    setWindowScroll(420);
    await act(async () => { await navigate('/other'); });
    await screen.findByText('Other page');
    await act(async () => { await navigate('/'); });
    await screen.findByText('Home');
    scrollTo.mockClear();

    await act(async () => { restoreScrollNow(); });
    expect(scrollTo).toHaveBeenCalledWith(expect.objectContaining({ top: 420 }));
  });
});
