import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FileRouteOptions, RouteNode } from '../../src/types';
import { Outlet, Router, useRouteActionState, useSubmitAction } from '../../src/index';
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

  it('mirrors only the latest attempt when runs race', async () => {
    let releaseFirst!: () => void;
    const gate = new Promise<void>(resolve => { releaseFirst = resolve; });
    const Caller = () => {
      const { run, isPending, data } = useRouteActionState('race');
      return (
        <>
          <button data-testid="first" onClick={() => { void run({ x: 1 }); }}>first</button>
          <button data-testid="second" onClick={() => { void run({ x: 2 }); }}>second</button>
          <p>pending:{String(isPending)}|data:{data ? String(data) : 'none'}</p>
        </>
      );
    };
    const tree = root([
      node('/items', '/items', {
        actions: () => ({
          race: async (data: Record<string, unknown>) => {
            if (data.x === 1) { await gate; return 'first-result'; }
            return 'second-result';
          },
        }),
        component: () => <Caller />,
      }),
    ]);
    renderAt('/items', tree);
    await act(async () => { screen.getByTestId('first').click(); });
    await act(async () => { screen.getByTestId('second').click(); });
    await waitFor(() => expect(screen.getByText(/pending:/).textContent).toContain('data:second-result'));
    // First attempt is still in flight, so isPending stays true until all settle.
    expect(screen.getByText(/pending:/).textContent).toContain('pending:true');

    // The slow first attempt finishes last: it must not overwrite the state
    // of the latest attempt (its own caller still receives its result).
    await act(async () => { releaseFirst(); });
    await waitFor(() => expect(screen.getByText(/pending:/).textContent).toContain('pending:false'));
    expect(screen.getByText(/pending:/).textContent).toContain('data:second-result');
  });
});

describe('route action submission dedupe', () => {
  it('shares one in-flight action and invalidation for identical input', async () => {
    let actionCalls = 0;
    let loaderCalls = 0;
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const Caller = () => {
      const { run, data, isPending } = useRouteActionState('save');
      return (
        <button
          onClick={() => {
            void run({ id: 'x', nested: { b: 2, a: 1 } });
            void run({ id: 'x', nested: { a: 1, b: 2 } });
          }}
        >
          pending:{String(isPending)}|data:{data ? String(data) : 'none'}
        </button>
      );
    };
    const tree = root([
      node('/items', '/items', {
        loader: async () => ++loaderCalls,
        actions: () => ({
          save: async () => {
            actionCalls++;
            await gate;
            return 'saved';
          },
        }),
        component: () => <><p>loads:{loaderCalls}</p><Caller /></>,
      }),
    ]);
    renderAt('/items', tree);
    await screen.findByText('loads:1');

    await act(async () => { screen.getByRole('button').click(); });
    expect(actionCalls).toBe(1);
    await act(async () => { release(); });
    await waitFor(() => expect(screen.getByRole('button').textContent).toContain('data:saved'));
    await waitFor(() => expect(screen.getByText(/loads:/).textContent).toContain('loads:2'));
    expect(actionCalls).toBe(1);
    expect(loaderCalls).toBe(2);
  });

  it('allows the same input again after the previous submission settles', async () => {
    let actionCalls = 0;
    const Caller = () => {
      const { run, data } = useRouteActionState('save');
      return (
        <button onClick={() => { void run({ id: 'x' }); }}>
          data:{data ? String(data) : 'none'}
        </button>
      );
    };
    const tree = root([
      node('/items', '/items', {
        actions: () => ({
          save: async () => ++actionCalls,
        }),
        component: () => <Caller />,
      }),
    ]);
    renderAt('/items', tree);

    await act(async () => { screen.getByRole('button').click(); });
    await waitFor(() => expect(screen.getByRole('button').textContent).toContain('data:1'));
    await act(async () => { screen.getByRole('button').click(); });
    await waitFor(() => expect(screen.getByRole('button').textContent).toContain('data:2'));
    expect(actionCalls).toBe(2);
  });
});

describe('useSubmitAction callback and race handling', () => {
  it('a throwing onSuccess propagates without turning a successful action into an error', async () => {
    // CRR 3e5318e: the mutation already succeeded, so a throwing onSuccess
    // rejects the caller's promise instead of being logged and swallowed —
    // and it must never be reported as a failed action (error state).
    const callbackError = new Error('analytics down');
    const onError = vi.fn();
    let caught: unknown;
    let resolved = false;
    const Caller = () => {
      const { submit, data, error, isSubmitting } = useSubmitAction('save', {
        onSuccess: () => { throw callbackError; },
        onError,
      });
      return (
        <button
          onClick={() => {
            void submit({}).then(
              () => { resolved = true; },
              (e) => { caught = e; },
            );
          }}
        >
          data:{data ? String(data) : 'none'}|error:{error ? 'yes' : 'no'}|busy:{String(isSubmitting)}
        </button>
      );
    };
    const tree = root([
      node('/items', '/items', {
        actions: () => ({ save: async () => 'ok' }),
        component: () => <Caller />,
      }),
    ]);
    renderAt('/items', tree);
    await act(async () => { screen.getByRole('button').click(); });
    await waitFor(() => expect(screen.getByRole('button').textContent).toContain('data:ok'));
    await waitFor(() => expect(caught).toBe(callbackError));
    expect(resolved).toBe(false);
    expect(onError).not.toHaveBeenCalled();
    expect(screen.getByRole('button').textContent).toContain('error:no');
    expect(screen.getByRole('button').textContent).toContain('busy:false');
  });

  it('a throwing onError does not reject the submit promise', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    let resolved: { data: unknown; error: Error | null } | undefined;
    const Caller = () => {
      const { submit, error } = useSubmitAction('boom', {
        onError: () => { throw new Error('tracker down'); },
      });
      return <button onClick={() => { void submit({}).then(r => { resolved = r; }); }}>error:{error ? error.message : 'no'}</button>;
    };
    const tree = root([
      node('/items', '/items', {
        actions: () => ({ boom: async () => { throw new Error('exploded'); } }),
        component: () => <Caller />,
      }),
    ]);
    renderAt('/items', tree);
    await act(async () => { screen.getByRole('button').click(); });
    await waitFor(() => expect(resolved).not.toBeUndefined());
    expect(resolved!.error?.message).toBe('exploded');
    expect(screen.getByRole('button').textContent).toContain('error:exploded');
  });

  it('mirrors only the latest attempt when submits race', async () => {
    let releaseFirst!: () => void;
    const gate = new Promise<void>(resolve => { releaseFirst = resolve; });
    const Caller = () => {
      const { submit, data, isSubmitting } = useSubmitAction('race');
      return (
        <>
          <button data-testid="first" onClick={() => { void submit({ x: 1 }); }}>first</button>
          <button data-testid="second" onClick={() => { void submit({ x: 2 }); }}>second</button>
          <p>busy:{String(isSubmitting)}|data:{data ? String(data) : 'none'}</p>
        </>
      );
    };
    const tree = root([
      node('/items', '/items', {
        actions: () => ({
          race: async (data: Record<string, unknown>) => {
            if (data.x === 1) { await gate; return 'first-result'; }
            return 'second-result';
          },
        }),
        component: () => <Caller />,
      }),
    ]);
    renderAt('/items', tree);
    await act(async () => { screen.getByTestId('first').click(); });
    await act(async () => { screen.getByTestId('second').click(); });
    await waitFor(() => expect(screen.getByText(/busy:/).textContent).toContain('data:second-result'));
    expect(screen.getByText(/busy:/).textContent).toContain('busy:true');

    await act(async () => { releaseFirst(); });
    await waitFor(() => expect(screen.getByText(/busy:/).textContent).toContain('busy:false'));
    expect(screen.getByText(/busy:/).textContent).toContain('data:second-result');
  });
});
