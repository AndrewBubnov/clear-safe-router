import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Outlet, Router } from '../../src/index';
import { resetRouterState, setRouterConfig } from '../../src/core/actions';
import { routerConfig } from '../../src/core/config';
import type { FileRouteOptions, RouteNode } from '../../src/types';

const node = (id: string, path: string, options: FileRouteOptions<any> = {}, children: RouteNode[] = []): RouteNode => ({
  id, path, options, children,
}) as unknown as RouteNode;
const root = (children: RouteNode[]) => node('__root__', '/', { component: () => <Outlet /> }, children);

const sleep = (ms: number) => act(async () => { await new Promise(r => setTimeout(r, ms)); });

const setVisibility = (state: string) =>
  Object.defineProperty(document, 'visibilityState', { value: state, configurable: true });

const renderWithLoader = (loader: ReturnType<typeof vi.fn>, props: { revalidateOnFocus?: boolean; revalidateOnReconnect?: boolean } = {}) => {
  const tree = root([
    node('/', '/', { loader, staleTime: 0, component: () => <p>home</p> }),
  ]);
  window.history.replaceState(null, '', '/');
  setRouterConfig(tree);
  return render(<Router routes={tree} {...props} />);
};

const initialConfig = { ...routerConfig };

afterEach(() => {
  cleanup();
  resetRouterState();
  // resetRouterState does not restore routerConfig, and an absent Router prop
  // no longer resets it either (host config persists by design) — restore the
  // flags explicitly so tests cannot leak into each other.
  Object.assign(routerConfig, initialConfig);
  Reflect.deleteProperty(document, 'visibilityState');
  window.history.replaceState(null, '', '/');
});

describe('revalidate on focus / reconnect', () => {
  it('revalidates stale data on visibilitychange when revalidateOnFocus is set', async () => {
    const loader = vi.fn(async () => 'data');
    renderWithLoader(loader, { revalidateOnFocus: true });
    await screen.findByText('home');
    await waitFor(() => expect(loader).toHaveBeenCalledTimes(1));

    setVisibility('visible');
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    await waitFor(() => expect(loader.mock.calls.length).toBeGreaterThanOrEqual(2));
  });

  it('does not revalidate on visibilitychange by default', async () => {
    const loader = vi.fn(async () => 'data');
    renderWithLoader(loader);
    await screen.findByText('home');
    await waitFor(() => expect(loader).toHaveBeenCalledTimes(1));

    setVisibility('visible');
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    await sleep(120);
    expect(loader).toHaveBeenCalledTimes(1);
  });

  it('does not revalidate while the document is hidden', async () => {
    const loader = vi.fn(async () => 'data');
    renderWithLoader(loader, { revalidateOnFocus: true });
    await screen.findByText('home');
    await waitFor(() => expect(loader).toHaveBeenCalledTimes(1));

    setVisibility('hidden');
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    await sleep(120);
    expect(loader).toHaveBeenCalledTimes(1);
  });

  it('revalidates stale data on online when revalidateOnReconnect is set', async () => {
    const loader = vi.fn(async () => 'data');
    renderWithLoader(loader, { revalidateOnReconnect: true });
    await screen.findByText('home');
    await waitFor(() => expect(loader).toHaveBeenCalledTimes(1));

    await act(async () => { window.dispatchEvent(new Event('online')); });
    await waitFor(() => expect(loader.mock.calls.length).toBeGreaterThanOrEqual(2));
  });

  it('does not revalidate on online by default', async () => {
    const loader = vi.fn(async () => 'data');
    renderWithLoader(loader);
    await screen.findByText('home');
    await waitFor(() => expect(loader).toHaveBeenCalledTimes(1));

    await act(async () => { window.dispatchEvent(new Event('online')); });
    await sleep(120);
    expect(loader).toHaveBeenCalledTimes(1);
  });
});
