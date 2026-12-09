import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FileRouteOptions, RouteNode } from '../../src/types';
import { Outlet, Router, useRouteActionState } from '../../src/index';
import { resetRouterState, setRouterConfig } from '../../src/runtime';

const node = (id: string, path: string, options: FileRouteOptions<any> = {}, children: RouteNode[] = []): RouteNode => ({
  id, path, options, children,
  useParams: () => ({}), useSearch: () => ({}), useLoaderData: () => undefined, useRouteStatus: () => 'idle',
}) as unknown as RouteNode;
const root = (children: RouteNode[]) => node('__root__', '/', { component: () => <Outlet /> }, children);

const renderAt = (path: string, tree: RouteNode) => {
  window.history.replaceState(null, '', path);
  setRouterConfig(tree);
  return render(<Router routes={tree} />);
};

afterEach(() => { cleanup(); resetRouterState(); vi.restoreAllMocks(); });

describe('useRouteActionState', () => {
  it('captures data on success and keeps revalidating the route', async () => {
    let calls = 0;
    const Caller = () => {
      const { run, isPending, data, error } = useRouteActionState('save');
      return (
        <button onClick={() => { void run({ x: 7 }); }}>
          save:{isPending ? 'pending' : 'idle'}|data:{data ? JSON.stringify(data) : 'none'}|error:{error ? 'yes' : 'no'}
        </button>
      );
    };
    const tree = root([
      node('/items', '/items', {
        loader: async () => ++calls,
        actions: () => ({ save: async (data: Record<string, unknown>) => ({ saved: data.x }) }),
        component: () => <><p>data:{calls}</p><Caller /></>,
      }),
    ]);
    renderAt('/items', tree);
    await screen.findByText('data:1');
    await act(async () => { screen.getByRole('button').click(); });
    // State captured instead of thrown to the caller.
    expect(screen.getByRole('button').textContent).toContain('data:{"saved":7}');
    expect(screen.getByRole('button').textContent).toContain('error:no');
    expect(screen.getByRole('button').textContent).toContain('idle');
    // Automatic invalidation still happens.
    await screen.findByText('data:2');
  });

  it('captures errors instead of throwing', async () => {
    const Caller = () => {
      const { run, data, error } = useRouteActionState('boom');
      return (
        <button onClick={() => { void run({}); }}>
          data:{data ? 'set' : 'none'}|error:{error ? error.message : 'no'}
        </button>
      );
    };
    const tree = root([
      node('/items', '/items', {
        actions: () => ({ boom: async () => { throw new Error('exploded'); } }),
        component: () => <Caller />,
      }),
    ]);
    renderAt('/items', tree);
    await act(async () => { screen.getByRole('button').click(); });
    expect(screen.getByRole('button').textContent).toContain('error:exploded');
    expect(screen.getByRole('button').textContent).toContain('data:none');
  });

  it('exposes isPending while the run is in flight', async () => {
    let release: (value: unknown) => void = () => {};
    const gate = new Promise((resolve) => { release = resolve; });
    const Caller = () => {
      const { run, isPending } = useRouteActionState('slow');
      return <button onClick={() => { void run({}); }}>pending:{String(isPending)}</button>;
    };
    const tree = root([
      node('/items', '/items', {
        actions: () => ({ slow: async () => { await gate; return 'done'; } }),
        component: () => <Caller />,
      }),
    ]);
    renderAt('/items', tree);
    await act(async () => { screen.getByRole('button').click(); });
    expect(screen.getByRole('button').textContent).toContain('pending:true');
    await act(async () => { release(undefined); });
    expect(screen.getByRole('button').textContent).toContain('pending:false');
  });

  it('does not rethrow when the action name is unknown', async () => {
    const Caller = () => {
      const { run, error } = useRouteActionState('missing');
      return <button onClick={() => { void run({}); }}>error:{error ? error.message.slice(0, 30) : 'no'}</button>;
    };
    const tree = root([
      node('/items', '/items', {
        actions: () => ({ save: async () => 'x' }),
        component: () => <Caller />,
      }),
    ]);
    renderAt('/items', tree);
    await act(async () => { screen.getByRole('button').click(); });
    expect(screen.getByRole('button').textContent).toContain('error:Action "missing" is not');
  });
});
