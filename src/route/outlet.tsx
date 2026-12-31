import { Suspense, useContext, useLayoutEffect, useEffect, useMemo, useRef, useSyncExternalStore, type ReactNode } from 'react';
import { restoreScrollNow, routerRuntime, useRouterSnapshot } from '../runtime';
import { dataStore } from '../core/state';
import { routeKey } from '../core/state';
import { snapshot } from '../core/state';
import { LAZY_MARKER } from '../core/constants';
import { isLazyResolved, onLazyResolved, resolveComponent } from './lazy';
import type { ErrorFallbackProps, LazyComponent } from '../types';
import { routerConfig } from '../core/config';
import { DefaultsContext, MatchIndex } from './context';
import type { RouterSnapshot } from '../core/types';

/** Route ids whose RouteOutlet is currently mounted — the hidden-children dev
 * check compares the matched chain against this set. */
export const mountedOutlets = new Set<string>();
const warnedHiddenChildren = new Set<string>();

// When a lazy chunk resolves, its parent gets its first real chance to mount
// and register an Outlet — re-run the verdict (dev-only config) with a grace
// period so the reveal commit has happened. reportHiddenChildren re-verifies
// snapshot identity, so a navigation that moved on in between is discarded.
onLazyResolved(() => {
  setTimeout(() => reportHiddenChildren(snapshot()), 50);
});

/** Dev check for a matched parent whose component never rendered `<Outlet />`:
 * everything below it silently disappears. Runs one macrotask after the
 * snapshot settles (child effects have registered by then), warns once per
 * child route id, and re-runs whenever a lazy chunk resolves (a lazy parent
 * is skipped while its chunk is still loading — the resolution trigger covers
 * it once the component has actually mounted). Known-benign cases are
 * skipped: a parent in the error map legitimately replaces its subtree. */
export const reportHiddenChildren = (state: RouterSnapshot) => {
  if (!routerConfig.warnOnHiddenChildren) return;
  if (state.status !== 'active' || state.matches.length < 2) return;
  // The verdict needs the chain to have actually rendered: when a render error
  // sent the whole subtree to the router's error boundary, the Outlets
  // unmounted and their registrations are gone — a working error/404 page is
  // then indistinguishable from a parent hiding its children by outlet
  // registration alone. The root outlet is the sentinel: it mounts whenever
  // the route tree renders, so if IT is missing, there is nothing to report.
  // Known limitation: an app-level boundary NESTED inside a route component
  // takes down only its own subtree while the root outlet stays mounted — a
  // false warning there is theoretically still possible. Out of scope while
  // <Router errorBoundary> is the single boundary seam; the fix would need a
  // per-commit "did the chain render" signal instead of registration identity.
  if (!mountedOutlets.has(state.matches[0]!.route.id)) return;
  setTimeout(() => {
    // The verdict is about this commit: a newer snapshot means the chain moved
    // on and its own effect run will check instead.
    if (snapshot() !== state) return;
    // Only the shallowest missing level gets a verdict: a level below an
    // unmounted level was hidden by its ancestor and never had the chance to
    // render an Outlet, so warning about it too just doubles the noise and
    // points at the wrong route.
    let ancestorMounted = true;
    for (let index = 1; index < state.matches.length; index++) {
      const match = state.matches[index]!;
      const parent = state.matches[index - 1]!;
      if (mountedOutlets.has(match.route.id)) {
        ancestorMounted = true;
        continue;
      }
      if (!ancestorMounted) continue;
      ancestorMounted = false;
      if (state.errors.has(parent.route.id)) continue;
      const parentComponent: unknown = parent.route.options.component;
      // A lazy parent whose chunk is still loading gets a pass: its fallback
      // is on screen and it has not had the chance to render an Outlet yet.
      // Once the chunk resolves, the re-check registered below runs the
      // verdict again — so a lazy parent without <Outlet /> is not silent.
      if (
        parentComponent &&
        typeof parentComponent === 'object' &&
        LAZY_MARKER in (parentComponent as object) &&
        !isLazyResolved(parentComponent as LazyComponent)
      )
        continue;
      if (warnedHiddenChildren.has(match.route.id)) continue;
      warnedHiddenChildren.add(match.route.id);
      console.warn(
        `[clear-safe-router] Route "${parent.route.id}" does not render <Outlet /> at ${state.location.pathname}${state.location.search} — child route "${match.route.id}" is not rendered. Render <Outlet /> inside its component, or remove the component to let the router render children automatically.`,
      );
    }
  }, 0);
};

export const Outlet = () => {
  const index = useContext(MatchIndex);
  const state = useRouterSnapshot();
  // Outside the rendered route tree there is nothing to render below the leaf.
  const next = index === null ? state.matches.length : index + 1;
  return next < state.matches.length ? <RouteOutlet index={next} /> : null;
};
/** Restores saved scroll positions after this route's DOM is mounted — earlier it races React's commit.
 * The effect also re-runs when the route's own cache key changes (same route object, different
 * params, e.g. /item/1 → /item/2), otherwise the restore would fire only once per mount. */
const ScrollRestore = ({
  route,
  restoreKey,
  location,
  status,
  keepsPreviousData,
}: {
  route: { options: { scrollRestoration?: boolean | string[] } };
  restoreKey: string;
  location: RouterSnapshot['location'];
  status: RouterSnapshot['status'];
  keepsPreviousData: boolean;
}) => {
  const interactiveLocation = useRef<RouterSnapshot['location'] | null>(null);
  // Layout effect: restoring after a passive effect paints the old position
  // first — a visible jump. Before commit there is no DOM to scroll yet.
  useLayoutEffect(() => {
    // The initial and final renders of a navigation share a location object.
    // Once the page is interactive, a successful refresh must preserve live scroll.
    if (status === 'active' && interactiveLocation.current === location) return;

    const kept = keepsPreviousData && location.prevLocation?.pathname === location.pathname;
    interactiveLocation.current = kept || status === 'optimistic' ? location : null;
    // An optimistic return needs its initial restore. A kept query never left the page.
    if (!kept && route.options.scrollRestoration)
      restoreScrollNow({ resetIfUnsaved: true });
  }, [route, restoreKey, location, status, keepsPreviousData]);
  return null;
};

export const RouteOutlet = ({ index }: { index: number }) => {
  const state = useRouterSnapshot();
  const match = state.matches[index];
  const route = match?.route;
  const dataKey = route ? routeKey(route, state.location) : '';
  const locationKey = `${state.location.pathname}${state.location.search}`;
  // All hooks run unconditionally, before the no-match early return below:
  // `matches` can shrink on the same RouteOutlet instance (direct or nested
  // usage), and bailing before these hooks would change the hook count
  // between renders.
  const dataForRoute = useSyncExternalStore(dataStore.subscribe, () => (dataKey ? dataStore.getState().get(dataKey) : undefined), () => (dataKey ? dataStore.getState().get(dataKey) : undefined));
  const defaults = useContext(DefaultsContext);
  const error = route ? state.errors.get(route.id) : undefined;
  const loading = state.status === 'pending' || state.status === 'optimistic';
  // Pending also covers descendants of a failed level during error recovery:
  // after the failed ancestor revalidates successfully its error clears
  // while descendants that never loaded are still in flight — their snapshot
  // status is kept `error` until the chain finishes (see revalidateLocations),
  // and mounting them with undefined data crashes exactly like mounting
  // during pending does. Ancestors of the failed level and the failed level
  // itself (its error view) are not gated.
  const pending =
    !!route &&
    !!route.options.loader &&
    dataForRoute === undefined &&
    !error &&
    (loading ||
      (state.status === 'error' &&
        index > 0 &&
        state.matches.slice(0, index).some(ancestor => ancestor.route.options.loader)));
  const pendingNode = route?.options.pendingFallback ?? defaults.pendingFallback ?? null;
  const matchesLength = state.matches.length;
  // Element identity is kept stable across data-only updates (e.g. polling ticks) so the
  // rendered subtree is not re-rendered as a side effect of this route's data subscription.
  const content: ReactNode = useMemo(() => {
    if (!match || !route) return null;
    if (error) {
      const ErrorView = resolveComponent<ErrorFallbackProps>(route.options.errorFallback) ?? resolveComponent<ErrorFallbackProps>(defaults.errorFallback);
      return ErrorView ? <Suspense fallback={pendingNode}><ErrorView error={error} invalidate={() => routerRuntime.invalidate()} /></Suspense> : <p role="alert">{error.message}</p>;
    }
    if (pending) return pendingNode;
    const Component = resolveComponent(route.options.component);
    return Component ? <Suspense fallback={pendingNode}><Component /></Suspense> : index < matchesLength - 1 ? <Outlet /> : null;
  }, [match, route, error, pending, pendingNode, defaults, index, matchesLength]);
  // The hidden-children dev check reads this registration after commit: an
  // Outlet that never mounts for a matched child route is the warning signal.
  useEffect(() => {
    if (!route) return;
    mountedOutlets.add(route.id);
    return () => {
      mountedOutlets.delete(route.id);
    };
  }, [route]);
  if (!match || !route) return null;
  let scrollOwner = false;
  for (let i = state.matches.length - 1; i >= 0; i--) {
    const matchedRoute = state.matches[i]?.route;
    if (matchedRoute?.options.scrollRestoration !== undefined) {
      scrollOwner = matchedRoute === route;
      break;
    }
  }
  const Layout = route.options.layout;
  const body = (
    <MatchIndex.Provider value={index}>
      {scrollOwner && (
        <ScrollRestore
          route={route}
          restoreKey={locationKey}
          location={state.location}
          status={state.status}
          keepsPreviousData={state.matches.some(match => match.route.options.keepPreviousData === true)}
        />
      )}
      {/* The layout renders inside the depth provider so hooks declared on it
          (e.g. `useParams` in a shared layout) resolve to THIS route's level.
          While the route's loader is pending — or failed — the layout is
          skipped along with the component: layouts routinely read the route's
          own loader data (unguarded), so mounting them before the data
          commits, or after it never arrives, crashes before the
          pending/error fallback (rendered as `content`) can show. A PARENT
          route's layout is unaffected: it wraps this level's error content. */}
      {pending ? pendingNode : error ? content : Layout ? <Layout>{content}</Layout> : content}
    </MatchIndex.Provider>
  );
  return body;
};
