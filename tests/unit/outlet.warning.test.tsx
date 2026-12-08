import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FileRouteOptions, RouteNode } from '../../src/types';
import { Outlet, Router } from '../../src/index';
import { resetRouterState, setRouterConfig } from '../../src/runtime';
import { routerConfig } from '../../src/core/config';
import { LAZY_MARKER } from '../../src/core/constants';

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

const renderAt = (path: string, tree: RouteNode) => {
  window.history.replaceState(null, '', path);
  setRouterConfig(tree);
  return render(<Router routes={tree} />);
};

/** One macrotask: the hidden-children check verifies after the snapshot settles. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

afterEach(() => { cleanup(); resetRouterState(); routerConfig.warnOnHiddenChildren = false; vi.restoreAllMocks(); });

describe('hidden children dev warning', () => {
  it('warns when a parent component renders without <Outlet />', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    routerConfig.warnOnHiddenChildren = true;
    const tree = root([
      node('section', '/section', {
        component: () => <p>Section (no outlet here)</p>,
      }, [
        node('items', '/section/items', { component: () => <p>Items</p> }),
      ]),
    ]);
    renderAt('/section/items', tree);
    await screen.findByText('Section (no outlet here)');
    await settle();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]?.[0]).toContain('"section"');
    expect(warn.mock.calls[0]?.[0]).toContain('"items"');
    expect(warn.mock.calls[0]?.[0]).toContain('/section/items');
    expect(screen.getByText('Section (no outlet here)')).toBeTruthy();
    expect(screen.queryByText('Items')).toBeNull();
  });

  it('stays quiet when the chain renders <Outlet /> all the way down', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    routerConfig.warnOnHiddenChildren = true;
    const tree = root([
      node('section', '/section', {
        component: () => <div><p>Section</p><Outlet /></div>,
      }, [
        node('items', '/section/items', { component: () => <p>Items</p> }),
      ]),
    ]);
    renderAt('/section/items', tree);
    await screen.findByText('Items');
    await settle();
    expect(warn).not.toHaveBeenCalled();
  });

  it('warns once for the shallowest missing level when two levels hide their children', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    routerConfig.warnOnHiddenChildren = true;
    // Root hides the section, so the section never mounts and never had the
    // chance to render an Outlet — blaming "section" too would just point at
    // the wrong route. Only the shallowest missing level gets the verdict.
    // Unique ids: the mounted/warned registries persist across router resets,
    // so reusing ids from the test above would silence this case.
    const tree = node('__root__', '/', { component: () => <p>root shell, no outlet</p> }, [
      node('sh-section', '/sh', { component: () => <p>Section (no outlet here)</p> }, [
        node('sh-items', '/sh/items', { component: () => <p>Items</p> }),
      ]),
    ]);
    renderAt('/sh/items', tree);
    // The hidden root delays the whole chain: registrations and the verdict
    // need more than one macrotask here (unlike the single-level case).
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]?.[0]).toContain('"__root__"');
    expect(warn.mock.calls[0]?.[0]).toContain('"sh-section"');
  });

  it('does not warn when the flag is off (default)', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const tree = root([
      node('section', '/section', {
        component: () => <p>Section (no outlet here)</p>,
      }, [
        node('items', '/section/items', { component: () => <p>Items</p> }),
      ]),
    ]);
    renderAt('/section/items', tree);
    await settle();
    expect(warn).not.toHaveBeenCalled();
  });

  it('warns for a lazy parent without <Outlet /> once its chunk resolves', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    routerConfig.warnOnHiddenChildren = true;
    // Lazy definition WITHOUT <Outlet />: the fallback shows while the chunk
    // loads; once it resolves, the section mounts and hides its child.
    const lazySection = {
      [LAZY_MARKER]: true as const,
      importFn: async () => ({ default: () => <p>Lazy section (no outlet here)</p> }),
    };
    const tree = root([
      node('lz-section', '/lz', {
        component: lazySection,
      }, [
        node('lz-items', '/lz/items', { component: () => <p>Items</p> }),
      ]),
    ]);
    renderAt('/lz/items', tree);
    await screen.findByText('Lazy section (no outlet here)');
    // The verdict re-runs after the chunk resolves (deferred + grace period).
    await new Promise((resolve) => setTimeout(resolve, 120));
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]?.[0]).toContain('"lz-section"');
    expect(warn.mock.calls[0]?.[0]).toContain('"lz-items"');
  });

  it('stays quiet for a lazy parent whose chunk resolves WITH <Outlet />', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    routerConfig.warnOnHiddenChildren = true;
    const lazySection = {
      [LAZY_MARKER]: true as const,
      importFn: async () => ({ default: () => <div><p>Lazy section</p><Outlet /></div> }),
    };
    const tree = root([
      node('lz2-section', '/lz2', {
        component: lazySection,
      }, [
        node('lz2-items', '/lz2/items', { component: () => <p>Items</p> }),
      ]),
    ]);
    renderAt('/lz2/items', tree);
    await screen.findByText('Items');
    await new Promise((resolve) => setTimeout(resolve, 120));
    expect(warn).not.toHaveBeenCalled();
  });
});
