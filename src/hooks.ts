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
import {
  blockerEvaluatorRef,
  blockerStateStore,
  blockedMetaRef,
  blockedTargetStore,
  committedLocationRef,
  contextStore,
  snapshot,
} from "./core/state";
import { routerConfig } from "./core/config";
import type { CacheSnapshot, RouteStatus as RouterStatus, RouterLocation } from "./types";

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
export const useAction = (name: string, routeId?: string) =>
  useCallback(
    (input: Record<string, unknown>) => submitRouteAction(name, input, routeId),
    [name, routeId],
  );

/** Stateful programmatic action: the same lookup and automatic invalidation
 * as `useAction`, but the outcome lands in state instead of throwing —
 * `run(input)` resolves to `{ data, error }`, while `isPending`, `data` and
 * `error` mirror the latest attempt. Named `useRouteActionState` (not
 * `useActionState`) to stay clear of the React 19 hook of that name —
 * importing the two alongside each other was an easy wrong-import trap for
 * agent-driven codebases. Same contract as clear-react-router's
 * `useActionState`. */
export const useRouteActionState = (name: string, routeId?: string) => {
  const [isPending, setIsPending] = useState(false);
  const [data, setData] = useState<unknown>(undefined);
  const [error, setError] = useState<Error | null>(null);
  // State mirrors the LATEST attempt (see the docstring above): a slow first
  // run finishing after a fast second one must not overwrite its result or
  // flip error. `isPending` stays true until every in-flight run settles.
  const attemptRef = useRef(0);
  const activeCountRef = useRef(0);
  const run = useCallback(
    async (input: Record<string, unknown>) => {
      const attempt = ++attemptRef.current;
      activeCountRef.current++;
      const isCurrent = () => attemptRef.current === attempt;
      setIsPending(true);
      setError(null);
      try {
        const result = await submitRouteAction(name, input, routeId);
        // Wrap in an updater: a function result is a legal `unknown` payload
        // and must reach the caller untouched, never be invoked by React as a
        // state updater.
        if (isCurrent()) setData(() => result);
        return { data: result, error: null as Error | null };
      } catch (submitError) {
        const normalized =
          submitError instanceof Error
            ? submitError
            : new Error(String(submitError));
        if (isCurrent()) setError(normalized);
        return { data: null, error: normalized };
      } finally {
        activeCountRef.current--;
        if (activeCountRef.current === 0) setIsPending(false);
      }
    },
    [name, routeId],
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
      // Functional form: this slot carries the options object instead.
      value?: string | string[] | null | { replace?: boolean },
      options?: { replace?: boolean },
    ) => updateSearchParams(keyOrUpdate, value, options),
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
/** Mounted useBlocker instances in mount order (a Set preserves insertion
 * order). The most recently mounted ALIVE hook owns the global charged
 * state; ownership is claimed at mount and transferred on unmount — never
 * on re-render, so a non-owner re-render cannot steal it. */
const mountedBlockers = new Set<number>();
const mountedBlockerEvaluators = new Map<number, (nextLocation: RouterLocation) => boolean>();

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
  // charged state is owned by the most recently mounted alive hook: when that
  // hook unmounts while charged, it releases the blocker (and hands ownership
  // to the next hook) so navigation is not stuck.
  const fnRef = useRef(blockerFn);
  fnRef.current = blockerFn;
  const ownerIdRef = useRef(-1);
  if (ownerIdRef.current === -1) ownerIdRef.current = ++blockerOwnerSeq;
  // Ownership is claimed at MOUNT and transferred at unmount, never on
  // re-render: a deps-less decision effect that claimed ownership on every
  // commit let whichever hook rendered last steal it, after which the true
  // owner's unmount cleanup no longer released the state (stuck `charged`)
  // or the thief's clean decision silently disarmed a dirty owner.
  useLayoutEffect(() => {
    const ownerId = ownerIdRef.current;
    const evaluator = (candidate: RouterLocation) =>
      !!fnRef.current({
        location: committedLocationRef.current ?? snapshot().location,
        nextLocation: candidate,
        context: contextStore.getState(),
      });
    mountedBlockers.add(ownerId);
    mountedBlockerEvaluators.set(ownerId, evaluator);
    blockerOwner = ownerId;
    blockerEvaluatorRef.current = evaluator;
    return () => {
      mountedBlockers.delete(ownerId);
      mountedBlockerEvaluators.delete(ownerId);
      if (blockerOwner !== ownerId) return;
      blockerOwner = [...mountedBlockers].at(-1) ?? -1;
      blockerEvaluatorRef.current =
        blockerOwner === -1 ? undefined : mountedBlockerEvaluators.get(blockerOwner);
      // Release both states: a hook that unmounts mid-block ('blocked') leaves
      // nobody able to proceed(), so the pending target is dropped too. The
      // state change re-renders the new owner, whose decision effect below
      // re-charges if it is dirty.
      const state = blockerStateStore.getState();
      if (state === "charged" || state === "blocked") {
        blockerStateStore.setState("unblocked");
        blockedTargetStore.setState(null);
        blockedMetaRef.current = null;
      }
    };
  }, []);
  // Runs after every commit so arbitrary closure state (form dirtiness, context…)
  // stays reactive, but never inside render. Only the owner decides; the
  // decision is converged onto the global state on every commit (not just on
  // change), which is what lets a hook that just inherited ownership
  // re-charge after the previous owner's unmount released the state.
  useLayoutEffect(() => {
    if (blockerOwner !== ownerIdRef.current) return;
    const shouldBlock = !!fnRef.current({ location, nextLocation, context });
    const state = blockerStateStore.getState();
    // A re-run triggered by the block itself (nextLocation set) must not
    // overwrite the 'blocked' status.
    if (state === "blocked") return;
    if (shouldBlock && state !== "charged") setBlockerStatus("charged");
    else if (!shouldBlock && state !== "unblocked") setBlockerStatus("unblocked");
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
  // Same latest-attempt mirroring as useRouteActionState: a slow earlier
  // submit finishing after a faster later one must not overwrite state, fire
  // stale callbacks, or reset the form. `isSubmitting` stays true until every
  // in-flight submit settles.
  const attemptRef = useRef(0);
  const activeCountRef = useRef(0);
  const submitInternal = async (input: Record<string, unknown>) => {
    const attempt = ++attemptRef.current;
    activeCountRef.current++;
    const isCurrent = () => attemptRef.current === attempt;
    setIsSubmitting(true);
    setError(null);
    let result: unknown;
    try {
      result = await submitRouteAction(name, input);
    } catch (submitError) {
      const normalized =
        submitError instanceof Error
          ? submitError
          : new Error(String(submitError));
      activeCountRef.current--;
      if (isCurrent()) setError(normalized);
      if (activeCountRef.current === 0) setIsSubmitting(false);
      // User callbacks are not the action: a throwing onError must not turn
      // the { data, error } resolution into a rejection.
      if (isCurrent()) {
        try {
          options.onError?.(normalized);
        } catch (callbackError) {
          console.error("[clear-safe-router] useSubmitAction onError failed:", callbackError);
        }
      }
      return { data: null, error: normalized, current: isCurrent() };
    }
    activeCountRef.current--;
    if (isCurrent()) {
      // Function result is legal action data — do not let React execute it.
      setData(() => result);
      // Outside the action try/catch: a throwing onSuccess (e.g. analytics)
      // must not be misreported as an action error or skip the autoReset that
      // onSubmit derives from this result.
      try {
        options.onSuccess?.(result);
      } catch (callbackError) {
        console.error("[clear-safe-router] useSubmitAction onSuccess failed:", callbackError);
      }
    }
    if (activeCountRef.current === 0) setIsSubmitting(false);
    return { data: result, error: null as Error | null, current: isCurrent() };
  };
  const submit = async (input: Record<string, unknown>) => {
    const { data: resultData, error: resultError } = await submitInternal(input);
    return { data: resultData, error: resultError };
  };
  const onSubmit = async (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const result = await submitInternal(
      Object.fromEntries(new FormData(form).entries()),
    );
    if (result.current && !result.error && options.autoReset !== false) form.reset();
  };
  return { submit, onSubmit, data, error, isSubmitting };
};
