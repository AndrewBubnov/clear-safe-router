// Link's `search` for a schema route must go through the TARGET route's own
// serialize (defaults applied, defaults omitted) — the same canonical URL
// `Route.setSearch` produces — not a formatSearch of the raw partial.
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { Link, Router } from '../../src/index';
// The unit tree's route IDs are not in the (playground-registry-typed) RouteId
// union — the public typing contract is covered by tests/types.
const RawLink = Link as unknown as (props: any) => ReturnType<typeof Link>;
import { resetRouterState, setRouterConfig } from '../../src/runtime';
import type { FileRouteOptions, RouteNode, SearchSchema } from '../../src/types';

const node = (id: string, path: string, options: FileRouteOptions<any> = {}, children: RouteNode[] = []): RouteNode => ({
  id,
  path,
  options,
  children,
}) as unknown as RouteNode;

type Filters = { q: string; page: number };
const schema: SearchSchema<Filters> = {
  parse: (raw) => ({ q: typeof raw.q === 'string' ? raw.q : '', page: Math.max(1, Number(raw.page) || 1) }),
  serialize: (value) => ({ ...(value.q ? { q: value.q } : {}), ...(value.page !== 1 ? { page: value.page } : {}) }),
};

afterEach(() => {
  cleanup();
  resetRouterState();
  window.history.replaceState(null, '', '/');
});

describe('Link search through the route schema', () => {
  it('serializes defaults away and keeps the URL canonical', () => {
    const Links = () => (
      <>
        <RawLink to="/tasks" search={{ page: 1 }} data-testid="default-page">
          Page 1
        </RawLink>
        <RawLink to="/tasks" search={{ page: 2, q: 'row' }} data-testid="second-page">
          Page 2
        </RawLink>
        <RawLink to="/tasks" search={{ page: 2, utm: 'mail' }} data-testid="free-form">
          UTM
        </RawLink>
      </>
    );
    const tree = node('__root__', '/', { layout: ({ children }) => <><Links />{children}</> }, [
      node('/tasks', '/tasks', { validateSearch: schema }),
    ]);
    window.history.replaceState(null, '', '/tasks');
    setRouterConfig(tree);
    render(<Router routes={tree} />);
    // `page: 1` is the schema's default: serialize omits it, so the canonical
    // URL is clean — formatSearch of the raw partial would give '?page=1'.
    expect(screen.getByTestId('default-page').getAttribute('href')).toBe('/tasks');
    expect(screen.getByTestId('second-page').getAttribute('href')).toBe('/tasks?q=row&page=2');
    // Free-form keys the schema doesn't own ride through untouched.
    expect(screen.getByTestId('free-form').getAttribute('href')).toBe('/tasks?page=2&utm=mail');
  });
});
