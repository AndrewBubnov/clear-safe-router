// @vitest-environment node
// The validateSearch contract is a core behavior: parse runs on the commit
// path (so a throwing schema is a route error even on a fresh cache hit),
// the loader keeps receiving the raw string record, and `setSearch` merges
// over the current parsed value and serializes via the schema.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  invalidate,
  navigate,
  resetRouterState,
  setRouterConfig,
  updateRouteSearch,
} from '../../src/core/actions';
// `to` here is a unit-tree id, not a playground-registry RouteId; the public
// typing contract is covered by tests/types.
const navigateTarget = navigate as unknown as (target: { to: string; search?: unknown; replace?: boolean }) => Promise<void>;
import { snapshot } from '../../src/core/state';
import { setRouterEnv, nullEnv, type RouterEnv } from '../../src/core/env';
import type { RouteNode, RawSearchParams, SearchSchema } from '../../src/core/types';

/** In-memory history: writes land on a local stack, nothing else (same shape
 * as the one in headless.env.test.ts — each core test file is self-contained). */
const memoryEnv = (): RouterEnv & { stack: string[]; currentUrl(): string } => {
  const stack: string[] = [];
  let current: { pathname: string; search: string; state: unknown } = { pathname: '/', search: '', state: null };
  const apply = (kind: string, url: string) => {
    stack.push(`${kind}:${url}`);
    const [pathname, search = ''] = url.split('?');
    current = { pathname: pathname!, search: search ? `?${search}` : '', state: null };
  };
  return {
    stack,
    currentUrl: () => `${current.pathname}${current.search}`,
    currentLocation: () => ({ ...current }),
    push: (url) => apply('push', url),
    replace: (url) => apply('replace', url),
    back: () => stack.push('back'),
    forward: () => stack.push('forward'),
    onPopState: () => () => {},
    scrollTo: () => {},
    scrollPos: () => ({ top: 0, left: 0 }),
    elementById: () => null,
    scrollElementTo: () => {},
    elementScrollPos: () => ({ top: 0, left: 0 }),
    isSmallTouchDevice: () => false,
    isVisible: () => false,
    onVisibilityChange: () => () => {},
    onOnline: () => () => {},
  };
};

const node = (id: string, path: string, options: RouteNode['options'] = {}, children: RouteNode[] = []): RouteNode => ({ id: id as RouteNode['id'], path, options, children });

type Filters = { q: string; page: number; tags: string[] };

const filtersSchema: SearchSchema<Filters> = {
  parse: (raw) => ({
    q: typeof raw.q === 'string' ? raw.q : '',
    page: Math.max(1, Number(raw.page) || 1),
    tags: raw.tags === undefined ? [] : Array.isArray(raw.tags) ? raw.tags : [raw.tags],
  }),
  serialize: (value) => {
    const out: Record<string, string | number | string[]> = {};
    if (value.q) out.q = value.q;
    if (value.page !== 1) out.page = value.page;
    if (value.tags.length) out.tags = value.tags;
    return out;
  },
};

describe('validateSearch (headless core)', () => {
  const env = memoryEnv();
  beforeEach(() => {
    setRouterEnv(env);
    resetRouterState();
  });
  afterEach(() => {
    setRouterEnv(nullEnv);
    resetRouterState();
  });

  it('a throwing schema is a route error before the loader runs, even on a fresh cache hit', async () => {
    let loaderRuns = 0;
    const schema = {
      parse: (raw: Record<string, string | string[]>) => { if (raw.bad) throw new Error('bad search'); return { q: raw.q ?? '' }; },
      serialize: (value: { q: string }) => ({ q: value.q }),
    };
    const routeNode = node('list', '/tasks', {
      validateSearch: schema,
      staleTime: Infinity,
      loader: () => { loaderRuns += 1; return 'data'; },
    });
    setRouterConfig(node('__root__', '/', {}, [routeNode]));
    // First navigation: valid URL, loader runs once, data is cached fresh.
    await navigate({ toRaw: '/tasks?q=ok' });
    expect(snapshot().errors.size).toBe(0);
    expect(loaderRuns).toBe(1);
    // Garbage in the URL — parse throws on the commit path, BEFORE the loader:
    // the loader count stays at 1 and the route errors out.
    await navigate({ toRaw: '/tasks?bad=1' });
    expect(snapshot().errors.get('list')?.message).toBe('bad search');
    expect(loaderRuns).toBe(1);
    // Even a fresh cache hit re-enforces the schema: the same URL, whose data
    // entry is fresh from the first navigation, but the schema now throws.
    await navigate({ toRaw: '/tasks?q=ok' });
    expect(snapshot().errors.size).toBe(0);
    routeNode.options.validateSearch = {
      parse: () => { throw new Error('bad search'); },
      serialize: schema.serialize,
    };
    await navigate({ toRaw: '/tasks?q=ok' });
    expect(snapshot().errors.get('list')?.message).toBe('bad search');
    expect(loaderRuns).toBe(1);
    // A valid URL clears the error state.
    routeNode.options.validateSearch = schema;
    await navigate({ toRaw: '/tasks?q=ok' });
    expect(snapshot().errors.size).toBe(0);
  });

  it('the loader keeps receiving the raw string record (repeated keys collapse there)', async () => {
    let seen: unknown;
    const tree = [node('list', '/tasks', {
      validateSearch: filtersSchema,
      loader: ({ search }: { search: Record<string, string> }) => { seen = search; return 'data'; },
    })];
    setRouterConfig(node('__root__', '/', {}, tree));
    await navigate({ toRaw: '/tasks?q=hello&page=3' });
    expect(seen).toEqual({ q: 'hello', page: '3' });
  });

  it('the loader also receives raw URLSearchParams for multi-value reads', async () => {
    let seenSearch: unknown;
    let seenParams: URLSearchParams | undefined;
    const tree = [node('list', '/tasks', {
      validateSearch: filtersSchema,
      loader: ({ search, urlSearchParams }: { search: Record<string, string>; urlSearchParams: URLSearchParams }) => {
        seenSearch = search;
        seenParams = urlSearchParams;
        return 'data';
      },
    })];
    setRouterConfig(node('__root__', '/', {}, tree));
    await navigate({ toRaw: '/tasks?status=overdue&status=paid&q=x' });
    // `search` keeps its long-standing collapsed shape…
    expect(seenSearch).toEqual({ status: 'paid', q: 'x' });
    // …while the raw accessor preserves every value in order.
    expect(seenParams).toBeInstanceOf(URLSearchParams);
    expect(seenParams!.getAll('status')).toEqual(['overdue', 'paid']);
  });

  it('the schema parse sees repeated keys as arrays and serialize writes them back', async () => {
    let seen: RawSearchParams | undefined;
    const tree = [node('list', '/tasks', {
      validateSearch: { ...filtersSchema, parse: (raw) => { seen = raw; return filtersSchema.parse(raw); } },
    })];
    setRouterConfig(node('__root__', '/', {}, tree));
    await navigate({ toRaw: '/tasks?tags=a&tags=b&q=x' });
    expect(seen).toEqual({ tags: ['a', 'b'], q: 'x' });
    updateRouteSearch('list', { tags: ['a', 'b', 'c'] });
    await vi_waitFor(() => env.currentUrl() === '/tasks?q=x&tags=a&tags=b&tags=c');
  });

  it('setSearch merges over the current parsed value and serializes via the schema (defaults omitted)', async () => {
    const tree = [node('list', '/tasks', { validateSearch: filtersSchema })];
    setRouterConfig(node('__root__', '/', {}, tree));
    await navigate({ toRaw: '/tasks?q=hello&page=3' });
    updateRouteSearch('list', { page: 5 });
    await vi_waitFor(() => env.currentUrl() === '/tasks?q=hello&page=5');
    updateRouteSearch('list', { page: 1 });
    await vi_waitFor(() => env.currentUrl() === '/tasks?q=hello');
    expect(env.stack.at(-1)).toBe('push:/tasks?q=hello');
    // Arrays merge too: pass only the changed member.
    updateRouteSearch('list', { tags: ['x', 'y'] });
    await vi_waitFor(() => env.currentUrl() === '/tasks?q=hello&tags=x&tags=y');
  });

  it('setSearch accepts a functional update over the current parsed value', async () => {
    const tree = [node('list', '/tasks', { validateSearch: filtersSchema })];
    setRouterConfig(node('__root__', '/', {}, tree));
    await navigate({ toRaw: '/tasks?q=hello' });
    updateRouteSearch('list', ((prev: Filters) => ({ page: prev.page + 1 })) as never);
    await vi_waitFor(() => env.currentUrl() === '/tasks?q=hello&page=2');
    updateRouteSearch('list', ((prev: Filters) => ({ page: prev.page + 1 })) as never);
    await vi_waitFor(() => env.currentUrl() === '/tasks?q=hello&page=3');
  });

  it('setSearch without a schema merges the raw record (schema-less routes keep working)', async () => {
    const tree = [node('plain', '/plain', {})];
    setRouterConfig(node('__root__', '/', {}, tree));
    await navigate({ toRaw: '/plain?a=1&b=2' });
    updateRouteSearch('plain', { b: '3' });
    await vi_waitFor(() => env.currentUrl() === '/plain?a=1&b=3');
  });

  it('setSearch clears a key with null or undefined (parse admits null, serializer may drop empties)', async () => {
    // A common nullable filter field: parse yields null when the key is
    // absent, serialize drops the empty value.
    const nullableSchema: SearchSchema<{ q: string | null }> = {
      parse: (raw) => ({ q: typeof raw.q === 'string' ? raw.q : null }),
      serialize: (value) => (value.q ? { q: value.q } : {}),
    };
    const tree = [node('list', '/tasks', { validateSearch: nullableSchema })];
    setRouterConfig(node('__root__', '/', {}, tree));
    await navigate({ toRaw: '/tasks?q=hi' });
    updateRouteSearch('list', { q: null });
    await vi_waitFor(() => env.currentUrl() === '/tasks');
    // The key comes back when a value is set again.
    updateRouteSearch('list', { q: 'back' });
    await vi_waitFor(() => env.currentUrl() === '/tasks?q=back');
    // undefined clears too.
    updateRouteSearch('list', { q: undefined });
    await vi_waitFor(() => env.currentUrl() === '/tasks');
  });

  it('setSearch clears a key on a schema-less route (formatSearch omits null)', async () => {
    const tree = [node('plain', '/plain', {})];
    setRouterConfig(node('__root__', '/', {}, tree));
    await navigate({ toRaw: '/plain?a=1&b=2' });
    updateRouteSearch('plain', { b: null });
    await vi_waitFor(() => env.currentUrl() === '/plain?a=1');
  });

  it('setSearch on a route outside the active chain throws', async () => {
    const tree = [node('list', '/tasks', { validateSearch: filtersSchema })];
    setRouterConfig(node('__root__', '/', {}, tree));
    await navigate({ toRaw: '/tasks' });
    expect(() => updateRouteSearch('other', {})).toThrowError(/setSearch\("other"\)/);
  });

  it('navigate({ to, search }) serializes through the schema (defaults omitted), like setSearch', async () => {
    const tree = [node('/tasks', '/tasks', { validateSearch: filtersSchema })];
    setRouterConfig(node('__root__', '/', {}, tree));
    // A default value must not appear in the URL — formatSearch of the raw
    // partial would produce '?page=1', serialize omits it.
    await navigateTarget({ to: '/tasks', search: { page: 1 } });
    expect(env.currentUrl()).toBe('/tasks');
    await navigateTarget({ to: '/tasks', search: { page: 2, q: 'x' } });
    expect(env.currentUrl()).toBe('/tasks?q=x&page=2');
  });

  it('setSearch recovers from an invalid URL instead of throwing (defaults as merge base)', async () => {
    const strictSchema = {
      parse: (raw: Record<string, string | string[]>) => {
        const page = Number(raw.page ?? 1);
        if (!Number.isFinite(page)) throw new Error('bad page');
        return { page };
      },
      serialize: (value: { page: number }) => (value.page === 1 ? {} : { page: value.page }),
    };
    const tree = [node('list', '/tasks', { validateSearch: strictSchema, loader: () => 'data' })];
    setRouterConfig(node('__root__', '/', {}, tree));
    await navigate({ toRaw: '/tasks?page=abc' });
    expect(snapshot().errors.get('list')).toBeInstanceOf(Error);
    updateRouteSearch('list', { page: 2 });
    await vi_waitFor(() => env.currentUrl() === '/tasks?page=2');
    expect(snapshot().errors.size).toBe(0);
  });

  it('setSearch keeps keys the schema does not read (utm, sibling-route params)', async () => {
    const tree = [node('list', '/tasks', { validateSearch: filtersSchema })];
    setRouterConfig(node('__root__', '/', {}, tree));
    await navigate({ toRaw: '/tasks?utm_source=mail&q=hello' });
    updateRouteSearch('list', { page: 2 });
    await vi_waitFor(() => env.currentUrl() === '/tasks?q=hello&page=2&utm_source=mail');
    updateRouteSearch('list', { page: 1 });
    await vi_waitFor(() => env.currentUrl() === '/tasks?q=hello&utm_source=mail');
  });

  it('setSearch with an identical result is a no-op (no duplicate history entry)', async () => {
    const tree = [node('list', '/tasks', { validateSearch: filtersSchema })];
    setRouterConfig(node('__root__', '/', {}, tree));
    await navigate({ toRaw: '/tasks?q=hello&page=3' });
    const stackLength = env.stack.length;
    updateRouteSearch('list', { page: 3 });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(env.stack.length).toBe(stackLength);
  });

  it('invalidate still works for schema routes (parse re-enforced, no double error)', async () => {
    const tree = [node('list', '/tasks', { validateSearch: filtersSchema, loader: () => 'data' })];
    setRouterConfig(node('__root__', '/', {}, tree));
    await navigate({ toRaw: '/tasks?q=x' });
    const results = await invalidate({ to: 'list' } as never);
    expect(results.every((entry) => entry.error === null)).toBe(true);
    expect(snapshot().errors.size).toBe(0);
  });

  it('invalidate does not clear a search-schema error without re-parsing', async () => {
    let loaderCalls = 0;
    const strictSchema = {
      parse: (raw: Record<string, string | string[]>) => {
        const page = Number(raw.page ?? 1);
        if (!Number.isFinite(page)) throw new Error('bad page');
        return { page };
      },
      serialize: (value: { page: number }) => ({ page: value.page }),
    };
    const tree = [node('list', '/tasks', {
      validateSearch: strictSchema,
      loader: () => {
        loaderCalls++;
        return 'data';
      },
    })];
    setRouterConfig(node('__root__', '/', {}, tree));
    await navigate({ toRaw: '/tasks?page=abc' });
    expect(snapshot().status).toBe('error');
    expect(snapshot().errors.get('list')).toBeInstanceOf(Error);
    expect(loaderCalls).toBe(0);

    const results = await invalidate();
    expect(loaderCalls).toBe(0);
    expect(snapshot().status).toBe('error');
    expect(snapshot().errors.get('list')).toBeInstanceOf(Error);
    expect(results[0]?.error).toBeInstanceOf(Error);
  });
});

async function vi_waitFor(predicate: () => boolean, timeout = 1000): Promise<void> {
  const start = Date.now();
  while (!predicate()) {
    if (Date.now() - start > timeout) throw new Error('waitFor timeout');
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}
