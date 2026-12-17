import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FileRouteOptions, RouteNode } from '../../src/types';
import { Outlet, Router, createFileRoute, getRoute } from '../../src/index';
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

afterEach(() => { cleanup(); resetRouterState(); });

describe('typed Route.useAction / Route.useRouteActionState (runtime parity with the global hooks)', () => {
  it('Route.useAction runs the action and revalidates the route', async () => {
    let calls = 0;
    const Caller = () => {
      const save = (getRoute as any)('/items').useAction('save');
      return <button onClick={() => { void save({ x: 7 }); }}>save</button>;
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
    await act(async () => { screen.getByText('save').click(); });
    await screen.findByText('data:2');
  });

  it('Route.useRouteActionState captures data, error and isPending; never throws', async () => {
    let click = 0;
    const Caller = () => {
      const state = (getRoute as any)('/items').useActionState('save');
      return (
        <button onClick={() => { click += 1; void state.run({ x: click }); }}>
          pending:{String(state.isPending)}|data:{state.data ? JSON.stringify(state.data) : 'none'}|err:{state.error ? state.error.message : 'no'}
        </button>
      );
    };
    const tree = root([
      node('/items', '/items', {
        actions: () => ({
          save: async (data: Record<string, unknown>) => {
            if (data.x === 1) return { saved: 1 };
            throw new Error('boom');
          },
        }),
        component: () => <Caller />,
      }),
    ]);
    renderAt('/items', tree);
    await act(async () => { screen.getByRole('button').click(); });
    await vi.waitFor(() => expect(screen.getByRole('button').textContent).toContain('data:{"saved":1}'));
    // A failing run lands in error, not in the caller's face.
    await act(async () => { screen.getByRole('button').click(); });
    expect(screen.getByRole('button').textContent).toContain('err:boom');
    expect(screen.getByRole('button').textContent).toContain('pending:false');
  });

  it('Route.useAction runs the bound parent action, not the active leaf action', async () => {
    const parentSave = vi.fn(async () => 'parent-result');
    const childSave = vi.fn(async () => 'child-result');
    let result: unknown;
    const Caller = () => {
      const save = (getRoute as any)('/items').useAction('save');
      return <button onClick={() => { void save({}).then((value: unknown) => { result = value; }); }}>run-parent</button>;
    };
    const tree = root([
      node('/items', '/items', {
        actions: () => ({ save: parentSave }),
        component: () => <Outlet />,
      }, [
        node('/items/child', '/items/child', {
          actions: () => ({ save: childSave }),
          component: () => <Caller />,
        }),
      ]),
    ]);
    renderAt('/items/child', tree);
    await act(async () => { screen.getByText('run-parent').click(); });
    await vi.waitFor(() => expect(result).toBe('parent-result'));
    expect(parentSave).toHaveBeenCalledTimes(1);
    expect(childSave).not.toHaveBeenCalled();
  });

  it('createFileRoute.useActionState runs the bound parent action, not the active leaf action', async () => {
    const parentSave = vi.fn(async () => 'parent-state');
    const childSave = vi.fn(async () => 'child-state');
    const parentApi = (createFileRoute as any)('/items')({
      actions: () => ({ save: parentSave }),
    });
    const Caller = () => {
      const state = parentApi.useActionState('save');
      return (
        <button onClick={() => { void state.run({}); }}>
          state:{state.data ? String(state.data) : 'none'}
        </button>
      );
    };
    const tree = root([
      node('/items', '/items', {
        actions: () => ({ save: parentSave }),
        component: () => <Outlet />,
      }, [
        node('/items/child', '/items/child', {
          actions: () => ({ save: childSave }),
          component: () => <Caller />,
        }),
      ]),
    ]);
    renderAt('/items/child', tree);
    await act(async () => { screen.getByRole('button').click(); });
    await vi.waitFor(() => expect(screen.getByRole('button').textContent).toContain('state:parent-state'));
    expect(parentSave).toHaveBeenCalledTimes(1);
    expect(childSave).not.toHaveBeenCalled();
  });

  it('actions declared on a section are NOT visible to the child (leaf lookup)', async () => {
    // The type layer deliberately mirrors the runtime leaf rule (design doc
    // §4): actions resolve against the LEAF route, so a section-declared
    // action is invisible to the child — this raw call must reject.
    const rawApi = getRoute as unknown as (id: string) => { useAction: (name: string) => (input: Record<string, unknown>) => Promise<unknown> };
    let rejection = '';
    const Caller = () => {
      const save = rawApi('/items/child').useAction('save');
      return <button onClick={() => { void save({}).catch((error: Error) => { rejection = error.message; }); }}>call</button>;
    };
    const tree = root([
      node('/items', '/items', {
        actions: () => ({ save: async () => 'x' }),
        component: () => <Outlet />,
      }, [
        node('/items/child', '/items/child', { component: () => <Caller /> }),
      ]),
    ]);
    renderAt('/items/child', tree);
    await act(async () => { screen.getByText('call').click(); });
    expect(rejection).toContain('No actions are defined for the active route');
  });
});
