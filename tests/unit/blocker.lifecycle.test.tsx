import { act, cleanup, render, renderHook, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { Outlet, Router, routerRuntime, useBlocker } from '../../src/index';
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
  window.history.replaceState(null, '', '/');
});

describe('useBlocker lifecycle', () => {
  it('reverts a blocked browser Forward and preserves the forward entry', async () => {
    const tree = root([
      node('/edit', '/edit', { component: () => <p>edit</p> }),
      node('/review', '/review', { component: () => <p>review</p> }),
    ]);
    renderAt('/edit', tree);
    await screen.findByText('edit');
    await act(async () => { await routerRuntime.navigate('/review'); });
    window.history.back();
    await screen.findByText('edit');

    const guard = renderHook(() => useBlocker(() => true));
    window.history.forward();
    await waitFor(() => expect(blockedTargetStore.getState()?.pathname).toBe('/review'));
    await waitFor(() => expect(window.location.pathname).toBe('/edit'));
    expect(screen.getByText('edit')).toBeTruthy();

    guard.unmount();
    window.history.forward();
    await screen.findByText('review');
  });

  it('releases the global charged state when the hook unmounts', async () => {
    const tree = root([
      node('/', '/', { component: () => <p>home</p> }),
      node('/away', '/away', { component: () => <p>away</p> }),
    ]);
    renderAt('/', tree);
    await screen.findByText('home');
    const { unmount } = renderHook(() => useBlocker(() => true));
    expect(blockerStateStore.getState()).toBe('charged');
    unmount();
    expect(blockerStateStore.getState()).toBe('unblocked');
    // Navigation must not be stuck after the unmount.
    await act(async () => { await routerRuntime.navigate('/away'); });
    expect(window.location.pathname).toBe('/away');
  });

  it('releases blocked state and pending target when the hook unmounts mid-block', async () => {
    const tree = root([
      node('/', '/', { component: () => <p>home</p> }),
      node('/away', '/away', { component: () => <p>away</p> }),
    ]);
    renderAt('/', tree);
    await screen.findByText('home');
    const { unmount } = renderHook(() => useBlocker(() => true));
    await waitFor(() => expect(blockerStateStore.getState()).toBe('charged'));
    // A navigation attempt turns charged into blocked with a pending target.
    await act(async () => { await routerRuntime.navigate('/away'); });
    expect(blockerStateStore.getState()).toBe('blocked');
    expect(blockedTargetStore.getState()).not.toBeNull();
    unmount();
    expect(blockerStateStore.getState()).toBe('unblocked');
    expect(blockedTargetStore.getState()).toBeNull();
    // Navigation is not stuck after the unmount.
    await act(async () => { await routerRuntime.navigate('/away'); });
    expect(window.location.pathname).toBe('/away');
  });

  it('re-evaluates the decision when closure state changes between commits', async () => {
    let dirty = false;
    const tree = root([node('/', '/', { component: () => <p>home</p> })]);
    renderAt('/', tree);
    await screen.findByText('home');
    const { rerender } = renderHook(() => useBlocker(() => dirty));
    await waitFor(() => expect(blockerStateStore.getState()).toBe('unblocked'));
    dirty = true;
    rerender();
    await waitFor(() => expect(blockerStateStore.getState()).toBe('charged'));
  });

  it('updateSearchParams respects the blocker like any navigation', async () => {
    const tree = root([node('/', '/', { component: () => <p>home</p> })]);
    renderAt('/', tree);
    await screen.findByText('home');
    renderHook(() => useBlocker(() => true));
    await waitFor(() => expect(blockerStateStore.getState()).toBe('charged'));
    const { updateSearchParams } = await import('../../src/core/actions');
    await act(async () => { updateSearchParams('page', '2'); });
    expect(blockerStateStore.getState()).toBe('blocked');
    // The pending target carries the new search: proceeding navigates there.
    expect(blockedTargetStore.getState()).toMatchObject({ pathname: '/', search: '?page=2' });
    expect(window.location.search).toBe('');
  });

  it('a re-rendered clean hook does not steal ownership from a dirty owner', async () => {
    const tree = root([
      node('/', '/', { component: () => <p>home</p> }),
      node('/away', '/away', { component: () => <p>away</p> }),
    ]);
    renderAt('/', tree);
    await screen.findByText('home');
    // Clean hook mounts first, dirty hook second (and therefore owns).
    const clean = renderHook(() => useBlocker(() => false));
    const dirty = renderHook(() => useBlocker(() => true));
    await waitFor(() => expect(blockerStateStore.getState()).toBe('charged'));

    // Re-rendering the clean hook must not steal ownership: the dirty owner
    // still governs the global state.
    clean.rerender();
    expect(blockerStateStore.getState()).toBe('charged');

    // When the dirty owner unmounts, the claim is released — navigation must
    // not stay stuck in `charged` with only the clean hook alive.
    dirty.unmount();
    expect(blockerStateStore.getState()).toBe('unblocked');
    await act(async () => { await routerRuntime.navigate('/away'); });
    expect(window.location.pathname).toBe('/away');
  });

  it('transfers ownership to the remaining dirty hook when the owner unmounts', async () => {
    const tree = root([node('/', '/', { component: () => <p>home</p> })]);
    renderAt('/', tree);
    await screen.findByText('home');
    renderHook(() => useBlocker(() => true));
    const second = renderHook(() => useBlocker(() => true));
    await waitFor(() => expect(blockerStateStore.getState()).toBe('charged'));

    // The second (owning) hook unmounts: the still-mounted dirty first hook
    // takes over and re-charges instead of leaving navigation unblocked.
    second.unmount();
    await waitFor(() => expect(blockerStateStore.getState()).toBe('charged'));
  });
});
