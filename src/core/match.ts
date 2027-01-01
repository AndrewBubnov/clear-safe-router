import type { RouteMatch, RouteNode, RouterLocation, WritableSearch } from './types';

const decodeSegment = (value: string) => {
  try {
    return decodeURIComponent(value);
  } catch {
    // Malformed %-encoding in the URL — treat the segment as unmatched.
    return null;
  }
};

export const normalizeSearch = (search: string) => search && !search.startsWith('?') ? `?${search}` : search;
/** Canonical search for cache keys only (the URL itself is left as authored):
 * stable sort by name so differently ordered keys share one cache entry while
 * repeated values retain their loader-visible order. Empty search collapses
 * to ''. Memoized by the raw string: this
 * runs on every routeKey() call (many per navigation, plus twice per polling
 * tick via isSameLocation) and the sort/comparisons dominate small navigations.
 * The cache is cleared wholesale when full, so distinct search strings from a
 * long session cannot grow it without bound. */
const canonicalSearchCache = new Map<string, string>();
const CANONICAL_SEARCH_CACHE_LIMIT = 1024;
export const canonicalSearch = (search: string) => {
  if (!search || search === '?') return '';
  const cached = canonicalSearchCache.get(search);
  if (cached !== undefined) return cached;
  const query = new URLSearchParams(search);
  query.sort();
  const canonical = `?${query.toString()}`;
  if (canonicalSearchCache.size >= CANONICAL_SEARCH_CACHE_LIMIT) canonicalSearchCache.clear();
  canonicalSearchCache.set(search, canonical);
  return canonical;
};
// Match the browser spelling without re-encoding existing escapes such as %2F.
export const encodePathname = (path: string) =>
  path.replace(/[ \u0080-\uD7FF\uE000-\u{10FFFF}]+/gu, encodeURIComponent);
// Same normalization for the query part: browsers percent-encode non-ASCII in
// `location.search`, so a raw '?q=привет' would never equal the committed
// (encoded) spelling — repeat navigations would push duplicate entries and
// miss the cache. Existing escapes are left untouched, like the pathname.
export const encodeSearch = (search: string) =>
  search.replace(/[ \u0080-\uD7FF\uE000-\u{10FFFF}]+/gu, encodeURIComponent);
// Path segments always use the browser-encoded spelling, so Unicode route
// patterns, raw navigate targets and encoded history paths share one identity.
export const splitPath = (value: string) => encodePathname(value).split('/').filter(Boolean);
export const splitLocation = (value: string) => {
  // A `#hash` is not route identity: `navigate('/x#y')` must match `/x`, not
  // fail with a literal '#y' segment in the pathname.
  const hashIndex = value.indexOf('#');
  if (hashIndex !== -1) value = value.slice(0, hashIndex);
  const index = value.indexOf('?');
  return index === -1 ? { pathname: value, search: '' } : { pathname: value.slice(0, index), search: value.slice(index) };
};
const matchCompiledSegments = (expected: string[], actual: string[], mode: 'exact' | 'prefix' | 'wildcard'): Record<string, string> | null => {
  if (mode === 'exact' ? actual.length !== expected.length : actual.length < expected.length) return null;
  const params: Record<string, string> = {};
  for (let i = 0; i < expected.length; i++) {
    const part = expected[i]!;
    const value = actual[i]!;
    if (part.startsWith(':')) {
      const decoded = decodeSegment(value);
      if (decoded === null) return null;
      params[part.slice(1)] = decoded;
    } else if (part !== value) return null;
  }
  if (mode === 'wildcard') {
    const decodedSplat = actual.slice(expected.length).map(decodeSegment);
    if (decodedSplat.some(part => part === null)) return null;
    params._splat = decodedSplat.join('/');
  }
  return params;
};
const patternSegments = (pattern: string) => splitPath(pattern.endsWith('*') ? pattern.slice(0, -1) : pattern);
export const matchSegments = (pattern: string, pathname: string, mode: 'exact' | 'prefix' | 'wildcard'): Record<string, string> | null =>
  matchCompiledSegments(patternSegments(pattern), splitPath(pathname), mode);
export const flatten = (root: RouteNode) => {
  const result: { route: RouteNode; depth: number; parent?: RouteNode }[] = [];
  const parents = new Map<RouteNode, RouteNode>();
  const visit = (route: RouteNode, depth: number, parent?: RouteNode) => {
    result.push({ route, depth, parent });
    if (parent) parents.set(route, parent);
    route.children.forEach(child => visit(child, depth + 1, route));
  };
  visit(root, 0);
  return { routes: result, parents };
};
const specificity = (path: string) => splitPath(path).map(segment => segment.startsWith(':') ? 0 : 1);
const compareSpecificity = (a: number[], b: number[]) => {
  const length = Math.max(a.length, b.length);
  for (let i = 0; i < length; i++) {
    const left = a[i] ?? -1;
    const right = b[i] ?? -1;
    if (left !== right) return right - left;
  }
  return 0;
};
// `location` is legacy since the match's `key` field was removed (cache keys
// come from `routeKey`): the argument is ignored. Kept in the signature for
// source compatibility in 0.x; passing it has no effect. @deprecated
type CompiledRoute = {
  route: RouteNode;
  depth: number;
  wild: boolean;
  segments: string[];
  specificity: number[];
};
type CompiledTree = {
  // Presorted by the match priority below: the comparator depends only on
  // static route fields (path, depth, id), so the first matching candidate
  // in this order is the same leaf the old per-navigation sort picked.
  candidates: CompiledRoute[];
  parents: Map<RouteNode, RouteNode>;
  byRoute: Map<RouteNode, CompiledRoute>;
};
// Compiled per tree identity: registering a new tree object (setRouterConfig)
// recompiles once; navigations then walk the presorted candidates against a
// single split of the pathname instead of flattening and sorting the whole
// tree — with splitPath allocations per route — on every navigation.
const compiledTrees = new WeakMap<RouteNode, CompiledTree>();
const compileTree = (root: RouteNode): CompiledTree => {
  const { routes: all, parents } = flatten(root);
  const candidates = all.map(({ route, depth }) => {
    const wild = route.path.endsWith('*');
    return {
      route,
      depth,
      wild,
      segments: patternSegments(route.path),
      specificity: specificity(route.path),
    };
  }).sort((a, b) => Number(a.wild) - Number(b.wild)
    || compareSpecificity(a.specificity, b.specificity)
    || b.depth - a.depth
    || Number(b.route.id.endsWith('/')) - Number(a.route.id.endsWith('/'))
    || b.route.path.length - a.route.path.length
    || a.route.id.localeCompare(b.route.id, 'en'));
  return { candidates, parents, byRoute: new Map(candidates.map(candidate => [candidate.route, candidate])) };
};
export const matchRoutes = (pathname: string, _location: RouterLocation, routes: RouteNode | undefined): RouteMatch[] => {
  if (!routes) return [];
  let tree = compiledTrees.get(routes);
  if (!tree) {
    tree = compileTree(routes);
    compiledTrees.set(routes, tree);
  }
  const actual = splitPath(pathname);
  let leaf: CompiledRoute | undefined;
  let leafParams: Record<string, string> = {};
  for (const candidate of tree.candidates) {
    const params = matchCompiledSegments(candidate.segments, actual, candidate.wild ? 'wildcard' : 'exact');
    if (params) {
      leaf = candidate;
      leafParams = params;
      break;
    }
  }
  if (!leaf) return [];
  const path: RouteNode[] = [];
  let current: RouteNode | undefined = leaf.route;
  while (current) {
    path.unshift(current);
    current = tree.parents.get(current);
  }
  return path.map(route => {
    const params = route === leaf.route
      ? leafParams
      : matchCompiledSegments(tree.byRoute.get(route)!.segments, actual, 'prefix') ?? {};
    return { route, params };
  });
};
export const formatSearch = (search?: string | Record<string, string | number | boolean | null | undefined | (string | number)[]>) => {
  if (typeof search === 'string') return normalizeSearch(search);
  if (!search) return '';
  const query = new URLSearchParams();
  Object.entries(search).forEach(([key, value]) => {
    // Array values become repeated keys (`?brand=a&brand=b`), so a schema can
    // round-trip multi-value query state.
    if (Array.isArray(value)) value.forEach((item) => { if (item !== undefined && item !== null) query.append(key, String(item)); });
    else if (value !== undefined && value !== null) query.set(key, String(value));
  });
  const text = query.toString();
  return text ? `?${text}` : '';
};
/** The schema-side view of the raw query: every key with ALL of its values —
 * repeated keys arrive as arrays. Hook/loader args keep the collapsed string
 * record; only schema parsing needs the full picture. */
export const rawSearchParams = (search: string): Record<string, string | string[]> => {
  const query = new URLSearchParams(search);
  const raw: Record<string, string | string[]> = {};
  query.forEach((value, key) => {
    const existing = raw[key];
    if (existing === undefined) raw[key] = value;
    else if (Array.isArray(existing)) existing.push(value);
    else raw[key] = [existing, value];
  });
  return raw;
};
export const interpolate = (to: string, params?: Record<string, string | number>) => {
  if (!params) return to;
  // `$name` is a named segment; a bare `$` is the catch-all segment (`_splat`).
  // The splat keeps its slashes — only individual segments are encoded.
  return to.replace(/\$([A-Za-z][A-Za-z0-9_]*)?(?![A-Za-z0-9_])/g, (_full, key: string | undefined) => {
    const name = key ?? "_splat";
    const value = params[name];
    if (value === undefined) throw new Error(`Missing route parameter "${name}" for "${to}"`);
    const encoded = encodeURIComponent(String(value));
    return name === "_splat" ? encoded.replace(/%2F/g, "/") : encoded;
  });
};
export const resolveTarget = (target: { to?: string; toRaw?: string; params?: Record<string, string | number>; search?: string | WritableSearch | Record<string, unknown>; state?: unknown }) => {
  const split = splitLocation(target.toRaw ?? interpolate(target.to ?? '/', target.params));
  // Non-scalar values in a free-form record degrade like any formatSearch
  // input (String()-ified) — schema routes canonicalize before this call.
  return { pathname: encodePathname(split.pathname), search: target.search !== undefined ? formatSearch(target.search as string | WritableSearch) : split.search, state: target.state };
};
/**
 * Normalize an arbitrary thrown value at a user-code boundary (guard, loader,
 * action) into a real Error. JavaScript allows throwing anything —
 * `Promise.reject()`, `throw null/false/''` — and downstream code decides
 * "did it fail?" by truthiness, so a falsy throw would otherwise read as
 * success. Errors pass through by identity; everything else is wrapped by its
 * String() form. Never throws itself: a hostile toString falls back to a
 * generic message.
 */
export const toError = (error: unknown): Error => {
  if (error instanceof Error) return error;
  if (typeof error === 'string') return new Error(error);
  try {
    return new Error(String(error));
  } catch {
    return new Error('Unknown error');
  }
};
/** Pathname identity for location comparisons: routes match by segments
 * (`splitPath` ignores trailing/duplicate slashes), so `/clients` and
 * `/clients/` are the same location even though the authored strings differ
 * — `invalidate()` canonicalizes its target without the trailing slash and
 * would otherwise never recognize the index route's own location. */
export const canonicalPathname = (pathname: string) =>
  pathname.length > 1 ? pathname.replace(/\/+$/, '') || '/' : pathname;
export const isSameLocation = (a: RouterLocation, b: RouterLocation) =>
  canonicalPathname(encodePathname(a.pathname)) === canonicalPathname(encodePathname(b.pathname)) &&
  canonicalSearch(encodeSearch(a.search)) === canonicalSearch(encodeSearch(b.search));
export const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>(resolve => {
    if (signal?.aborted) { resolve(); return; }
    const onAbort = () => { clearTimeout(timer); resolve(); };
    const timer = setTimeout(() => { signal?.removeEventListener('abort', onAbort); resolve(); }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
export const isVerticalScroll = (element: { scrollHeight: number; clientHeight: number } | null) => !!element && element.scrollHeight > element.clientHeight;
export const parseCacheKey = (key: string) => { const separator = key.indexOf('|'); return { id: key.slice(0, separator), url: key.slice(separator + 1) }; };
export const splitUrl = (url: string) => { const index = url.indexOf('?'); return index === -1 ? { pathname: url, search: '' } : { pathname: url.slice(0, index), search: url.slice(index) }; };
export const isParamSegment = (part: string) => part.startsWith(':') || part.startsWith('$') || /^\[[^\]]+\]$/.test(part);
export const matchesPathSegments = (expected: string[], actual: string[], exact: boolean) => {
  if (expected.length > 0 && expected[expected.length - 1] === '*') {
    const prefix = expected.slice(0, -1);
    if (actual.length < prefix.length) return false;
    return prefix.every((part, index) => isParamSegment(part) || part === actual[index]);
  }
  if (exact ? actual.length !== expected.length : actual.length < expected.length) return false;
  return expected.every((part, index) => isParamSegment(part) || part === actual[index]);
};
export const matchesPath = (pattern: string, pathname: string, exact: boolean) =>
  matchesPathSegments(splitPath(pattern), splitPath(pathname), exact);
