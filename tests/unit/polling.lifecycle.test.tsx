import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Outlet, Router } from '../../src/index';
import { navigate, resetRouterState, setRouterConfig } from '../../src/core/actions';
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

const sleep = (ms: number) => act(async () => { await new Promise(r => setTimeout(r, ms)); });

afterEach(() => {
  cleanup();
  resetRouterState();
  vi.restoreAllMocks();
  window.history.replaceState(null, '', '/');
});

describe('polling lifecycle', () => {
  it('stops polling the old route after navigating to a route whose load errors', async () => {
    const pollingLoader = vi.fn(async () => 'tick');
    const failingLoader = vi.fn(async () => { throw new Error('boom'); });
    const tree = root([
      node('/live', '/live', { loader: pollingLoader, pollingInterval: 50, component: () => <p>tick</p> }),
      node('/broken', '/broken', { loader: failingLoader }),
    ]);
    renderAt('/live', tree);
    await screen.findByText('tick');
    await sleep(120);
    expect(pollingLoader.mock.calls.length).toBeGreaterThanOrEqual(2);

    // Navigate to a route whose load fails: the catch path must clear the old timer.
    await act(async () => { await navigate('/broken'); });
    const callsAfterNavigation = pollingLoader.mock.calls.length;
    await sleep(200);
    expect(pollingLoader.mock.calls.length).toBe(callsAfterNavigation);
  });

  it('does not spend polling requests after navigating away', async () => {
    const pollingLoader = vi.fn(async () => 'tick');
    const otherLoader = vi.fn(async () => 'other');
    const tree = root([
      node('/live', '/live', { loader: pollingLoader, pollingInterval: 50, component: () => <p>tick</p> }),
      node('/other', '/other', { loader: otherLoader, pollingInterval: 50, component: () => <p>other</p> }),
    ]);
    renderAt('/live', tree);
    await screen.findByText('tick');
    await act(async () => { await navigate('/other'); });
    await screen.findByText('other');
    const callsAfterNavigation = pollingLoader.mock.calls.length;
    await sleep(200);
    expect(pollingLoader.mock.calls.length).toBe(callsAfterNavigation);
    expect(otherLoader.mock.calls.length).toBeGreaterThanOrEqual(1);
  });

  it('stops polling when <Router> unmounts', async () => {
    const pollingLoader = vi.fn(async () => 'tick');
    const tree = root([node('/live', '/live', { loader: pollingLoader, pollingInterval: 50, component: () => <p>tick</p> })]);
    const { unmount } = renderAt('/live', tree);
    await screen.findByText('tick');
    await sleep(60);
    expect(pollingLoader.mock.calls.length).toBeGreaterThanOrEqual(1);
    unmount();
    const callsAtUnmount = pollingLoader.mock.calls.length;
    await sleep(200);
    expect(pollingLoader.mock.calls.length).toBe(callsAtUnmount);
  });

  it('aborts a pending navigation when <Router> unmounts', async () => {
    let resolveLoader!: (value: string) => void;
    const loader = vi.fn(() => new Promise<string>((resolve) => { resolveLoader = resolve; }));
    const tree = root([
      node('/slow', '/slow', { loader, component: () => <p>Slow page</p> }),
    ]);
    const { unmount } = renderAt('/slow', tree);
    await waitFor(() => expect(loader).toHaveBeenCalled());
    unmount();
    // The loader resolves after unmount (it ignores its AbortSignal): the
    // pending navigation must have been superseded by the unmount cleanup
    // and never commit.
    await act(async () => { resolveLoader('late data'); });
    await sleep(50);
    const { snapshot } = await import('../../src/core/state');
    expect(snapshot().status).toBe('pending');
    expect(screen.queryByText('Slow page')).toBeNull();
  });

  it('mirrors polled data into the navigation snapshot without waking snapshot listeners', async () => {
    let tick = 0;
    const pollingLoader = vi.fn(async () => `tick-${++tick}`);
    const tree = root([node('/live', '/live', { loader: pollingLoader, pollingInterval: 50, staleTime: 0, component: () => <p>tick</p> })]);
    renderAt('/live', tree);
    await screen.findByText('tick');
    const { snapshot, subscribe } = await import('../../src/core/state');
    const off = subscribe(() => {});
    try {
      await sleep(200);
      const key = '/live|/live';
      // The snapshot's data slice keeps up with the polled value in place —
      // the same Map identity, so snapshot subscribers do not re-render, but
      // `snapshot().data` never diverges from the data store.
      expect(snapshot().data.get(key)).toBe(`tick-${tick}`);
    } finally {
      off();
    }
  });

  it('does not publish a superseded polling result over fresh navigation data', async () => {
    let calls = 0;
    let resolvePoll!: (value: string) => void;
    // The polling loader ignores its AbortSignal on purpose: superseding must
    // still keep its late resolution out of the published route data.
    const loader = vi.fn(() => {
      calls++;
      if (calls === 1) return Promise.resolve('initial');
      if (calls === 2) return new Promise<string>(resolve => { resolvePoll = resolve; });
      return Promise.resolve('fresh');
    });
    const tree = root([
      node('/live', '/live', { loader, pollingInterval: 50, staleTime: 0, component: () => <p>live</p> }),
    ]);
    renderAt('/live?a=1&b=2', tree);
    await screen.findByText('live');
    // Wait for the first polling tick to be in flight.
    await waitFor(() => expect(loader).toHaveBeenCalledTimes(2));

    // Same canonical location with reordered search: the navigation supersedes
    // the polling flight and publishes its own fresh value.
    await act(async () => { await navigate('/live?b=2&a=1'); });
    const { snapshot, dataStore } = await import('../../src/core/state');
    const key = '/live|/live?a=1&b=2';
    expect(snapshot().data.get(key)).toBe('fresh');

    // The superseded polling flight resolves late; it must not overwrite the
    // fresh data (runLoader resolves it to the SUPERSEDED sentinel).
    await act(async () => { resolvePoll('stale-poll'); });
    await sleep(30);
    expect(snapshot().data.get(key)).toBe('fresh');
    expect(dataStore.getState().get(key)).toBe('fresh');
  });

  it('does not let a superseded afterLoad stop the new route polling', async () => {
    let releaseAfterLoad!: () => void;
    let afterLoadStarted = false;
    const afterLoadGate = new Promise<void>(resolve => { releaseAfterLoad = resolve; });
    const loaderB = vi.fn(async () => 'b-data');
    const tree = root([
      node('/a', '/a', {
        loader: async () => 'a-data',
        component: () => <p>A page</p>,
        afterLoad: async () => { afterLoadStarted = true; await afterLoadGate; },
      }),
      node('/b', '/b', { loader: loaderB, pollingInterval: 50, component: () => <p>B page</p> }),
    ]);
    renderAt('/a', tree);
    await screen.findByText('A page');
    await waitFor(() => expect(afterLoadStarted).toBe(true));

    // B commits and arms its own polling while A is still in afterLoad.
    await act(async () => { await navigate('/b'); });
    await screen.findByText('B page');
    const callsAfterB = loaderB.mock.calls.length;

    // A finishes late: its scheduling tail must not clear B's polling timer.
    await act(async () => { releaseAfterLoad(); });
    await sleep(180);
    expect(loaderB.mock.calls.length).toBeGreaterThan(callsAfterB);
  });
});
