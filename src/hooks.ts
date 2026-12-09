import { useCallback, useLayoutEffect, useMemo, useRef, useState, type SubmitEvent } from "react";
import {
  routerRuntime,
  processBlockedTarget,
  resetBlockedTarget,
  restoreScrollNow,
  setBlockerStatus,
  submitRouteAction,
  updateSearchParams,
  useBlockedTargetValue,
  useBlockerStateValue,
  useCacheSnapshotValue,
  useRouterContext,
  useRouterSnapshot,
} from "./runtime";
import { blockerStateStore, blockedTargetStore } from "./core/state";
import { routerConfig } from "./core/config";
import type { CacheSnapshot, RouteStatus as RouterStatus } from "./types";

export const useNavigate = () => routerRuntime.navigate;
export const useLocation = () => useRouterSnapshot().location;
export function useRouteStatus(
  predicate: (status: RouterStatus) => boolean,
): boolean;
export function useRouteStatus(): RouterStatus;
export function useRouteStatus(predicate?: (status: RouterStatus) => boolean) {
  const status = useRouterSnapshot().status;
  return predicate ? predicate(status) : status;
}
export const useCacheSnapshot = () => {
  // A silent empty array is the worst kind of failure: the snapshot store is
  // only populated when the router prop is on. Warn once in dev instead.
  if (
    process.env.NODE_ENV !== "production" &&
    !routerConfig.enableCacheSnapshot &&
    !cacheSnapshotHintShown
  ) {
    cacheSnapshotHintShown = true;
    console.warn(
      "[clear-safe-router] useCacheSnapshot() reads nothing until <Router enableCacheSnapshot> is set — the snapshot store is only populated when the flag is on.",
    );
  }
  return useCacheSnapshotValue() as CacheSnapshot;
};
let cacheSnapshotHintShown = false;

/** Programmatic route action — the same automatic invalidation as
 * `useSubmitAction`, without the form/isSubmitting state. Throws on failure;
 * for a stateful variant that captures the outcome, use
 * `useRouteActionState`. */
export const useAction = (name: string) =>
  useCallback(
    (input: Record<string, unknown>) => submitRouteAction(name, input),
    [name],
  );

/** Stateful programmatic action: the same lookup and automatic invalidation
 * as `useAction`, but the outcome lands in state instead of throwing —
 * `run(input)` resolves to `{ data, error }`, while `isPending`, `data` and
 * `error` mirror the latest attempt. Named `useRouteActionState` (not
 * `useActionState`) to stay clear of the React 19 hook of that name —
 * importing the two alongside each other was an easy wrong-import trap for
 * agent-driven codebases. Same contract as clear-react-router's
 * `useActionState`. */
export const useRouteActionState = (name: string) => {
  const [isPending, setIsPending] = useState(false);
  const [data, setData] = useState<unknown>(undefined);
  const [error, setError] = useState<Error | null>(null);
  const run = useCallback(
    async (input: Record<string, unknown>) => {
      setIsPending(true);
      setError(null);
      try {
        const result = await submitRouteAction(name, input);
        setData(result);
        return { data: result, error: null as Error | null };
      } catch (submitError) {
        const normalized =
          submitError instanceof Error
            ? submitError
            : new Error(String(submitError));
        setError(normalized);
        return { data: null, error: normalized };
      } finally {
        setIsPending(false);
      }
    },
    [name],
  );
  return { run, isPending, data, error } as const;
};
/** Raw access to the current location's query string — the tool for routes
 * without a `validateSearch` schema, for free-form/multi-value writes on them,
 * and for components that don't know the route. On a route WITH a schema
 * prefer `Route.useSearch()` / `Route.setSearch()` — typed, defaults applied.
 * Not deprecated: schema declaration is per-route and opt-in. */
export const useSearchParams = () => {
  const state = useRouterSnapshot();
  // Stable identities across re-renders with the same search: memoized
  // consumers can safely list these in their dependency arrays.
  const searchParams = useMemo(
    () => new URLSearchParams(state.location.search),
    [state.location.search],
  );
  const setSearchParams = useCallback(
    (
      keyOrUpdate: string | ((previous: URLSearchParams) => URLSearchParams),
      value?: string | string[] | null,
    ) => updateSearchParams(keyOrUpdate, value),
    [],
  );
  return useMemo(
    () => ({
      searchParams,
      getSearchParams: (key: string): string | string[] | null => {
        const all = searchParams.getAll(key);
        if (all.length === 0) return null;
        return all.length === 1 ? all[0]! : all;
      },
      setSearchParams,
    }),
    [searchParams, setSearchParams],
  );
};
export const useRestoreScroll = () => restoreScrollNow;
let blockerOwnerSeq = 0;
let blockerOwner = -1;

export const useBlocker = (
  blockerFn: (args: {
    location: ReturnType<typeof useLocation>;
    nextLocation: ReturnType<typeof useLocation> | null;
    context: Record<string, unknown>;
  }) => boolean,
) => {
  const state = useBlockerStateValue();
  const nextLocation = useBlockedTargetValue();
  const location = useLocation();
  const { context } = useRouterContext();
  // The blocker function runs in an effect (never during render) and the global
  // charged state is owned by the most recently mounted hook: when that hook
  // unmounts while charged, it releases the blocker so navigation is not stuck.
  const fnRef = useRef(blockerFn);
  fnRef.current = blockerFn;
  const armedRef = useRef<boolean | null>(null);
  const unmountedRef = useRef(false);
  // Declared before the decision effect so its layout cleanup runs first on unmount.
  // The setup reset matters for React StrictMode, whose simulated unmount/remount
  // would otherwise leave unmountedRef stuck at true in development.
  useLayoutEffect(() => {
    unmountedRef.current = false;
    return () => {
      unmountedRef.current = true;
    };
  }, []);
  // Runs after every commit so arbitrary closure state (form dirtiness, context…)
  // stays reactive, but never inside render. Ownership is fixed at MOUNT order,
  // not per-render: a deps-less effect would re-run on every commit of either
  // blocker and flip ownership to whichever hook rendered last (a re-render of
  // a non-owner would steal it, leaving the true owner unable to release).
  // The most recently mounted hook owns the global charged state; when it
  // unmounts while charged, it releases the blocker so navigation is not stuck.
  const ownerIdRef = useRef(-1);
  if (ownerIdRef.current === -1) ownerIdRef.current = ++blockerOwnerSeq;
  useLayoutEffect(() => {
    const ownerId = ownerIdRef.current;
    blockerOwner = ownerId;
    const shouldBlock = !!fnRef.current({ location, nextLocation, context });
    if (armedRef.current !== shouldBlock) {
      armedRef.current = shouldBlock;
      // A re-run triggered by the block itself (nextLocation set) must not
      // overwrite the 'blocked' status.
      if (blockerStateStore.getState() !== "blocked")
        setBlockerStatus(shouldBlock ? "charged" : "unblocked");
    }
    return () => {
      if (blockerOwner !== ownerId) return;
      blockerOwner = -1;
      if (!unmountedRef.current) return;
      armedRef.current = null;
      // Release both states: a hook that unmounts mid-block ('blocked') leaves
      // nobody able to proceed(), so the pending target is dropped too.
      const state = blockerStateStore.getState();
      if (state === "charged" || state === "blocked") {
        blockerStateStore.setState("unblocked");
        blockedTargetStore.setState(null);
      }
    };
  });
  const process = async () => {
    if (!nextLocation) return;
    setBlockerStatus("unblocked");
    await processBlockedTarget();
  };
  const reset = () => {
    setBlockerStatus("charged");
    resetBlockedTarget();
  };
  return {
    state,
    blocked: state === "blocked",
    proceed: process,
    process,
    reset,
  };
};
export const useInvalidate = () => routerRuntime.invalidate;
export const usePrefetch = () => routerRuntime.prefetch;
export const useSubmitAction = (
  name: string,
  options: {
    onSuccess?: (data: unknown) => void;
    onError?: (error: Error) => void;
    autoReset?: boolean;
  } = {},
) => {
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [data, setData] = useState<unknown>(undefined);
  const [error, setError] = useState<Error | null>(null);
  const submit = async (input: Record<string, unknown>) => {
    setIsSubmitting(true);
    setError(null);
    try {
      const result = await submitRouteAction(name, input);
      setData(result);
      options.onSuccess?.(result);
      return { data: result, error: null as Error | null };
    } catch (submitError) {
      const normalized =
        submitError instanceof Error
          ? submitError
          : new Error(String(submitError));
      setError(normalized);
      options.onError?.(normalized);
      return { data: null, error: normalized };
    } finally {
      setIsSubmitting(false);
    }
  };
  const onSubmit = async (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const result = await submit(
      Object.fromEntries(new FormData(form).entries()),
    );
    if (!result.error && options.autoReset !== false) form.reset();
  };
  return { submit, onSubmit, data, error, isSubmitting };
};
