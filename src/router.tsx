import { useEffect, useLayoutEffect, type ReactNode } from "react";
import { RouteMatchRoot, RouteOutlet, reportHiddenChildren } from "./route";
import {
  configureRouter,
  mergeContext,
  routerRuntime,
  setRouterConfig,
  setupRevalidation,
  syncCacheSnapshot,
  cancelInFlight,
  useRouterSnapshot,
} from "./runtime";
import type { RouterProps } from "./types";
import { getRouterEnv, setRouterEnv } from "./core/env";
import { subscribeToPopState } from "./core/actions";
import { routerConfig } from "./core/config";
import { useDocumentTitle } from "./use-document-title";

/** The notFound view has no matched route, so no ScrollRestore runs inside
 * RouteOutlet — an unseen location should still start at the top. */
const NotFoundView = ({ children }: { children: ReactNode }) => {
  useLayoutEffect(() => {
    getRouterEnv().scrollTo({ left: 0, top: 0, behavior: routerConfig.defaultScrollRestorationBehavior });
  }, []);
  return <>{children}</>;
};

export const Router = ({
  routes,
  notFound = <p>Not found</p>,
  pendingFallback,
  errorFallback,
  maxCacheSize,
  isAnimated,
  animationDuration,
  defaultRetry,
  defaultStaleTime,
  defaultExternalCache,
  defaultPrefetch,
  defaultHoverPrefetchDelay,
  defaultMinLoaderDuration,
  errorBoundary: ErrorBoundary,
  defaultBeforeLoad,
  defaultAfterLoad,
  defaultScrollRestorationBehavior,
  revalidateOnFocus,
  revalidateOnReconnect,
  context,
  env,
  defaultTitle,
  enableCacheSnapshot,
}: RouterProps) => {
  const state = useRouterSnapshot();
  // Install an injected platform env before passive effects subscribe to
  // popstate or run the initial navigation, and restore the previous env on
  // unmount so a disposed embedded/test Router cannot swallow later navigations.
  useLayoutEffect(() => {
    if (!env) return;
    const previousEnv = getRouterEnv();
    setRouterEnv(env);
    return () => {
      if (getRouterEnv() === env) setRouterEnv(previousEnv);
    };
  }, [env]);
  // Router configuration is applied in effects (never during render). The config
  // effect is declared before the navigation effect so routes are registered first.
  useEffect(() => {
    setRouterConfig(routes, maxCacheSize);
  }, [routes, maxCacheSize]);
  // Config props intentionally carry no destructured defaults and undefined
  // values are filtered out below: an absent prop leaves host configuration
  // (applied via configureRouter before mount) and the core defaults intact.
  // Only explicitly passed props override the host. (configureRouter itself
  // keeps Object.assign semantics: an explicit `undefined` there still resets
  // a key, which callers/tests rely on to clear hooks.)
  useEffect(() => {
    configureRouter(
      Object.fromEntries(
        Object.entries({
          isAnimated,
          animationDuration,
          defaultRetry,
          defaultStaleTime,
          defaultExternalCache,
          defaultPrefetch,
          defaultHoverPrefetchDelay,
          defaultMinLoaderDuration,
          defaultBeforeLoad,
          defaultAfterLoad,
          defaultScrollRestorationBehavior,
          revalidateOnFocus,
          revalidateOnReconnect,
          enableCacheSnapshot,
        }).filter(([, value]) => value !== undefined),
      ) as Partial<typeof routerConfig>,
    );
    // Only re-apply when a prop actually changes; running after every render
    // would overwrite host config (e.g. a `configureRouter` call made between
    // renders) with the same values for no reason.
  }, [
    isAnimated,
    animationDuration,
    defaultRetry,
    defaultStaleTime,
    defaultExternalCache,
    defaultPrefetch,
    defaultHoverPrefetchDelay,
    defaultMinLoaderDuration,
    defaultBeforeLoad,
    defaultAfterLoad,
    defaultScrollRestorationBehavior,
    revalidateOnFocus,
    revalidateOnReconnect,
    enableCacheSnapshot,
  ]);
  useEffect(() => {
    syncCacheSnapshot();
  }, [enableCacheSnapshot]);
  useEffect(() => {
    if (context) mergeContext(context);
    const activeEnv = env ?? getRouterEnv();
    const offPopState = subscribeToPopState(activeEnv);
    const stopRevalidation = setupRevalidation();
    void routerRuntime.navigate(activeEnv.currentLocation());
    return () => {
      offPopState();
      stopRevalidation();
      // Abort a still-pending navigation too: stopPolling alone would let
      // its loaders commit (snapshot + history push) after unmount.
      cancelInFlight();
    };
  }, [routes, env]);
  // Re-merge when the context prop object changes after mount.
  useEffect(() => {
    if (context) mergeContext(context);
  }, [context]);
  // Runs after every committed snapshot: child effects have registered their
  // Outlet by then, so a matched route missing from the registry was hidden by
  // its parent. The check itself re-verifies the snapshot after settling.
  useEffect(() => {
    reportHiddenChildren(state);
  }, [state]);
  useDocumentTitle(state, defaultTitle);
  if (state.matches.length === 0) {
    if (state.status === "idle" || state.status === "pending")
      return <>{pendingFallback ?? null}</>;
    if (state.status === "error" && errorFallback) {
      const error = state.errors.values().next().value;
      if (error) {
        const ErrorView = errorFallback;
        return <ErrorView error={error} invalidate={() => routerRuntime.invalidate()} />;
      }
    }
    return <NotFoundView>{notFound}</NotFoundView>;
  }
  const leaf = state.matches[state.matches.length - 1];
  if (
    state.matches.length === 1 &&
    leaf?.route.id === "__root__" &&
    state.status === "active"
  )
    return <NotFoundView>{notFound}</NotFoundView>;
  const tree = (
    <RouteMatchRoot defaults={{ pendingFallback, errorFallback }}>
      <RouteOutlet index={0} />
    </RouteMatchRoot>
  );
  return ErrorBoundary ? <ErrorBoundary>{tree}</ErrorBoundary> : tree;
};
