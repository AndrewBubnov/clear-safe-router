import { lazy as reactLazy, type ComponentType } from 'react';
import { LAZY_MARKER } from '../core/constants';
import type { LazyComponent } from '../types';

const lazyCache = new WeakMap<LazyComponent, ComponentType>();
const lazyResolvedFlags = new WeakMap<LazyComponent, boolean>();
const lazyResolvedListeners = new Set<() => void>();

/** Registers a callback fired (after a macrotask, once the reveal commit has
 * had the chance to run) when a lazy chunk finishes loading. The
 * hidden-children dev check uses this to re-run its verdict for lazy parents:
 * at navigation time the chunk is still loading, so the parent gets a pass it
 * must not keep forever once its component is actually mounted. */
export const onLazyResolved = (listener: () => void): (() => void) => {
  lazyResolvedListeners.add(listener);
  return () => lazyResolvedListeners.delete(listener);
};

/** Whether the lazy definition's chunk has already finished loading. */
export const isLazyResolved = (definition: LazyComponent): boolean =>
  lazyResolvedFlags.get(definition) === true;

/** Resolves a plain component, a `lazy()` definition, or a wrapped component
 * (React.memo / forwardRef / React.lazy — objects carrying `$$typeof`) into a
 * renderable component. */
export const resolveComponent = <P extends object = Record<string, never>>(component: unknown): ComponentType<P> | null => {
  if (!component) return null;
  if (typeof component === 'function') return component as ComponentType<P>;
  if (typeof component === 'object' && LAZY_MARKER in component) {
    const definition = component as LazyComponent;
    let resolved: ComponentType | undefined = lazyCache.get(definition);
    if (!resolved) {
      resolved = reactLazy<ComponentType>(() =>
        definition
          .importFn()
          .then(module => {
            const Component = (module as { default?: unknown } | null | undefined)?.default;
            const isComponent =
              typeof Component === 'function' ||
              (typeof Component === 'object' &&
                Component !== null &&
                typeof (Component as { $$typeof?: unknown }).$$typeof === 'symbol');
            if (!isComponent)
              throw new Error(
                '[clear-safe-router] lazy route chunk resolved without a valid default export',
              );
            if (!lazyResolvedFlags.get(definition)) {
              lazyResolvedFlags.set(definition, true);
              // Deferred one macrotask so the resolved component's commit and
              // its Outlet registration effects run before any re-check.
              setTimeout(() => lazyResolvedListeners.forEach(fn => fn()), 0);
            }
            return { default: Component as ComponentType };
          })
          .catch(error => {
            // Evict the failed load: React.lazy caches the rejection inside the
            // component, so keeping this entry would replay the failure forever
            // (stale deploy hash, transient network error). Deleting it lets the
            // next mount/navigation resolve a fresh lazy component and retry.
            if (lazyCache.get(definition) === resolved) lazyCache.delete(definition);
            throw error;
          }),
      );
      lazyCache.set(definition, resolved);
    }
    return resolved as ComponentType<P>;
  }
  if (typeof component === 'object' && typeof (component as { $$typeof?: unknown }).$$typeof === 'symbol') {
    // memo(...) / forwardRef(...) / React.lazy(...) are valid element types as-is.
    // One special case: memo() wrapping one of OUR lazy() definitions — the inner
    // definition is not a React element type, so resolve it recursively.
    const memoType = (component as { type?: unknown }).type;
    if (memoType && typeof memoType === 'object' && LAZY_MARKER in memoType) return resolveComponent<P>(memoType);
    return component as ComponentType<P>;
  }
  return null;
};
