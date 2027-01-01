import { useEffect, useRef, useSyncExternalStore, type CSSProperties, type MouseEventHandler, type ReactElement, type ReactNode, type MouseEvent } from 'react';
import type { DefaultPrefetch, ElementProps, LinkProps, LinkState, NonRoot, RouteId } from './types';
import { resolveTarget, routerConfig, routerRuntime, useLinkState } from './runtime';
// In-package deep import: the canonicalizer is an internal helper, not part of
// the public barrels.
import { serializeRouteSearch } from './core/actions';
import { getRouterEnv } from './core/env';
import { subscribeToDefaultPrefetch } from './core/config';

const isMobile = () => getRouterEnv().isSmallTouchDevice();

/** Generic over the target id: a literal `to` narrows `params`/`search` to that
 * one route's shapes, so a bad target errors on the exact member. */
export const Link = <To extends RouteId = NonRoot<RouteId>, El extends HTMLElement = HTMLAnchorElement>(props: LinkProps<To, El>) => {
  const {
    to, toRaw, params, search, state, replace, onClick: onClickProp, onMouseEnter: onMouseEnterProp, onMouseLeave: onMouseLeaveProp, target, download,
    children, className: classNameInput, activeClassName = 'active', pendingClassName = 'pending', style: styleInput,
    prefetch: linkPrefetch = 'auto', hoverPrefetchDelay, beforeNavigate, exact = false, as, ...restProps
  } = props as LinkProps & {
    to?: string; toRaw?: string; params?: Record<string, string | number>;
    search?: string | Record<string, string | number | boolean | null | undefined>; state?: unknown; replace?: boolean;
    children?: ReactNode; className?: string | ((state: LinkState) => string);
    activeClassName?: string; pendingClassName?: string; style?: CSSProperties | ((state: LinkState) => CSSProperties);
    prefetch?: DefaultPrefetch; hoverPrefetchDelay?: number; beforeNavigate?: () => Promise<void>;
    as?: (props: ElementProps<HTMLAnchorElement>, state: LinkState) => ReactElement;
    onClick?: MouseEventHandler<HTMLAnchorElement>; onMouseEnter?: MouseEventHandler<HTMLAnchorElement>; onMouseLeave?: MouseEventHandler<HTMLAnchorElement>;
    target?: string; download?: string | boolean;
  };
  const className = classNameInput as string | ((state: LinkState) => string) | undefined;
  const style = styleInput as CSSProperties | ((state: LinkState) => CSSProperties) | undefined;
  const hoverTimeout = useRef(0);
  const paramWarnedRef = useRef(false);
  // A missing route parameter must not crash the whole tree in render: Link
  // degrades to a disabled anchor and warns instead of throwing.
  const resolved = (() => {
    try {
      // Schema routes: the search partial goes through the TARGET route's own
      // serialize (defaults applied, defaults omitted), so Link produces the
      // same canonical URL as `Route.setSearch` — not a formatSearch of the
      // partial. Without a schema the permissive shapes go to formatSearch.
      const serializedSearch =
        to !== undefined && search && typeof search === 'object'
          ? // ?? search: serializeRouteSearch returns null when the target has
            // no schema — and when it cannot be found YET (a Link rendered
            // before <Router> mounts / setRouterConfig runs gets a plain
            // formatSearch href until the router's render replaces it; niche,
            // but the canonical URL always wins from the next render on).
            serializeRouteSearch(to, search) ?? search
          : search;
      return resolveTarget({ to: to as string | undefined, toRaw, params, search: serializedSearch, state });
    } catch (error) {
      if (!paramWarnedRef.current) {
        paramWarnedRef.current = true;
        console.warn(`[clear-safe-router] Link: cannot resolve target${to ? ` "${to}"` : ''} — rendering a disabled link:`, error);
      }
      return null;
    }
  })();
  const targetPath = resolved ? `${resolved.pathname}${resolved.search}` : "";
  // External URLs belong to the browser: never intercept or prefetch them.
  const external = resolved ? /^(?:https?:)?\/\//i.test(resolved.pathname) : false;
  const prefetchTarget = state !== undefined ? { toRaw: targetPath, state } : targetPath;
  const prefetchTargetRef = useRef(prefetchTarget);
  prefetchTargetRef.current = prefetchTarget;
  const anchorRef = useRef<HTMLAnchorElement>(null);
  const { isActive, isPending } = useLinkState(resolved?.pathname ?? '', resolved?.search ?? '', exact);
  const resolveStrategy = (): 'hover' | 'render' | 'viewport' | 'none' => {
    if (linkPrefetch !== 'auto') return linkPrefetch as 'hover' | 'render' | 'viewport' | 'none';
    // 'auto' resolves against the live config so a changed defaultPrefetch
    // applies to the next hover without waiting for a Link re-render.
    if (routerConfig.defaultPrefetch !== 'auto') return routerConfig.defaultPrefetch as 'hover' | 'render' | 'viewport' | 'none';
    return isMobile() ? 'viewport' : 'hover';
  };
  const strategy = useSyncExternalStore(subscribeToDefaultPrefetch, resolveStrategy, resolveStrategy);
  // `resolved` is rebuilt every render; the effects below key on its stable
  // projections (`targetPath`/`external`) instead of the object identity.
  const hasTarget = resolved !== null;
  useEffect(() => {
    // An unresolvable target has no path to prefetch: targetPath is "" here,
    // and prefetching it would run the root index guards/loaders for a link
    // that renders disabled.
    if (!hasTarget || external) return;
    if (strategy === 'render') {
      // The effect owns the render-prefetch attempt: teardown (unmount or a
      // changed target) aborts the in-flight guard/loader work.
      const controller = new AbortController();
      void routerRuntime.prefetch(prefetchTargetRef.current, controller.signal);
      return () => controller.abort();
    }
    if (strategy !== 'viewport') return;
    const element = anchorRef.current;
    if (!element || typeof IntersectionObserver === 'undefined') return;
    let dwellTimer = 0;
    let controller: AbortController | null = null;
    const observer = new IntersectionObserver(entries => {
      const isVisible = entries[entries.length - 1]!.isIntersecting;
      window.clearTimeout(dwellTimer);
      if (!isVisible) { controller?.abort(); controller = null; return; }
      dwellTimer = window.setTimeout(() => {
        const attempt = new AbortController();
        controller = attempt;
        // The attempt's signal rides through guards and loaders: leaving the
        // viewport aborts the prefetch mid-flight. The observer stays connected
        // — a denied prefetch (guards said no) must be retryable on the next
        // dwell instead of silently never firing again.
        void routerRuntime.prefetch(prefetchTargetRef.current, attempt.signal);
      }, 250);
    });
    observer.observe(element);
    return () => { window.clearTimeout(dwellTimer); controller?.abort(); observer.disconnect(); };
  }, [strategy, targetPath, external, hasTarget]);
  // Depend on targetPath (stable string), not the resolved object identity:
  // resolved is rebuilt every render, and depending on it ran this cleanup
  // on every parent re-render - cancelling a pending hover timer that no
  // future mouseEnter would re-arm.
  useEffect(() => {
    if (!hasTarget || external || strategy !== 'hover') return;
    return () => { if (hoverTimeout.current) window.clearTimeout(hoverTimeout.current); };
  }, [strategy, targetPath, external, hasTarget]);
  const onClick: MouseEventHandler<HTMLAnchorElement> = async event => {
    onClickProp?.(event);
    if (!resolved) { event.preventDefault(); return; }
    if (external) return;
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    if (target && target !== '_self') return;
    if (download !== undefined) return;
    event.preventDefault();
    // A rejected beforeNavigate must not become an unhandled rejection: log it
    // and stay on the page.
    try {
      await beforeNavigate?.();
    } catch (error) {
      console.error('[clear-safe-router] Link beforeNavigate failed:', error);
      return;
    }
    void routerRuntime.navigate({ toRaw: targetPath, state, replace });
  };
  const onMouseEnter = (event: MouseEvent<HTMLAnchorElement>) => {
    onMouseEnterProp?.(event);
    if (!resolved || external || resolveStrategy() !== 'hover') return;
    const delay = hoverPrefetchDelay ?? routerConfig.defaultHoverPrefetchDelay;
    if (hoverTimeout.current) window.clearTimeout(hoverTimeout.current);
    hoverTimeout.current = window.setTimeout(() => { void routerRuntime.prefetch(prefetchTargetRef.current); }, delay);
  };
  const onMouseLeave = (event: MouseEvent<HTMLAnchorElement>) => {
    onMouseLeaveProp?.(event);
    if (!resolved || resolveStrategy() !== 'hover') return;
    if (hoverTimeout.current) { window.clearTimeout(hoverTimeout.current); hoverTimeout.current = 0; }
  };
  const normalizedClassName = typeof className === 'function' ? className({ isActive, isPending }) : className;
  const normalizedStyle = typeof style === 'function' ? style({ isActive, isPending }) : style;
  const resultClassName = [isActive && activeClassName, isPending && pendingClassName, normalizedClassName].filter(Boolean).join(' ');
  const renderProps = {
    ...restProps,
    'ref': anchorRef,
    // An unresolvable target renders as a disabled anchor: no href, no
    // navigation, no prefetch — the tree keeps rendering.
    'href': resolved ? targetPath : undefined,
    // target/download reach the anchor (or the custom `as` element): without
    // them target="_blank" opened in the same tab and download navigated.
    'target': target,
    'download': download,
    'aria-disabled': (resolved ? undefined : true) as true | undefined,
    'className': resultClassName || undefined,
    'style': normalizedStyle,
    'onClick': onClick,
    'onMouseEnter': onMouseEnter,
    'onMouseLeave': onMouseLeave,
    'children': children,
    'aria-current': (isActive ? 'page' : undefined) as 'page' | undefined,
    'aria-busy': (isPending || undefined) as boolean | undefined,
  };
  if (as) return as(renderProps as ElementProps<HTMLAnchorElement>, { isActive, isPending });
  return <a {...renderProps} />;
};
