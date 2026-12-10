import { cleanup, render, screen } from '@testing-library/react';
import { Component, Suspense, forwardRef, memo, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Outlet, Router } from '../../src/index';
import { resetRouterState, setRouterConfig } from '../../src/core/actions';
import { resolveComponent } from '../../src/route/lazy';
import { LAZY_MARKER } from '../../src/core/constants';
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

class ErrorCapture extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? <p>chunk failed</p> : this.props.children;
  }
}

describe('resolveComponent with wrapped components', () => {
  it('renders React.memo components', async () => {
    const tree = root([node('/a', '/a', { component: memo(() => <p>memo page</p>) })]);
    renderAt('/a', tree);
    await screen.findByText('memo page');
  });

  it('renders forwardRef components', async () => {
    const Forwarded = forwardRef<HTMLParagraphElement>((_props, ref) => <p ref={ref}>forwarded page</p>);
    const tree = root([node('/a', '/a', { component: Forwarded })]);
    renderAt('/a', tree);
    await screen.findByText('forwarded page');
  });

  it('renders a memo wrapping one of our lazy() definitions', async () => {
    const definition = { [LAZY_MARKER]: true, importFn: async () => ({ default: () => <p>lazy memo</p> }) };
    const resolved = resolveComponent(memo(definition as never));
    expect(resolved).not.toBeNull();
    const tree = root([node('/a', '/a', { component: resolved as never })]);
    renderAt('/a', tree);
    await screen.findByText('lazy memo');
  });

  it('still returns null for non-component values', () => {
    expect(resolveComponent(null)).toBeNull();
    expect(resolveComponent(undefined)).toBeNull();
    expect(resolveComponent({ foo: 'bar' })).toBeNull();
    expect(resolveComponent(42)).toBeNull();
  });

  it('does not cache a rejected chunk load forever', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    let attempts = 0;
    const definition = {
      [LAZY_MARKER]: true,
      importFn: async () => {
        attempts++;
        if (attempts === 1) throw new Error('network down');
        return { default: () => <p>lazy recovered</p> };
      },
    };
    const first = resolveComponent(definition as never)!;
    const firstRender = render(
      <ErrorCapture>
        <Suspense fallback={<p>loading</p>}>
          {(() => { const C = first; return <C />; })()}
        </Suspense>
      </ErrorCapture>,
    );
    await screen.findByText('chunk failed');
    expect(attempts).toBe(1);
    firstRender.unmount();

    // The rejection must be evicted: resolving again creates a fresh lazy
    // component whose factory retries the import.
    const second = resolveComponent(definition as never)!;
    expect(second).not.toBe(first);
    render(
      <ErrorCapture>
        <Suspense fallback={<p>loading</p>}>
          {(() => { const C = second; return <C />; })()}
        </Suspense>
      </ErrorCapture>,
    );
    await screen.findByText('lazy recovered');
    expect(attempts).toBe(2);
  });

  it('treats a chunk module without a default export as a failed load', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const definition = { [LAZY_MARKER]: true, importFn: async () => ({}) };
    const first = resolveComponent(definition as never)!;
    render(
      <ErrorCapture>
        <Suspense fallback={<p>loading</p>}>
          {(() => { const C = first; return <C />; })()}
        </Suspense>
      </ErrorCapture>,
    );
    await screen.findByText('chunk failed');
    // Evicted like any other failed load, not cached as a broken component.
    expect(resolveComponent(definition as never)).not.toBe(first);
  });
});
