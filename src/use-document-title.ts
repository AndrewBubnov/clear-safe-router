import { useEffect, useRef } from "react";
import { contextStore } from "./core/state";
import type { RouterSnapshot } from "./types";

/** Applies the document title from the matched route chain. The deepest
 * route declaring `title` wins over parents; `defaultTitle` is the fallback
 * when none does, and with neither the title is left untouched. Only
 * successful commits (`active`) apply — pending and failed navigations keep
 * the previous page's title. The shell title captured at mount is restored
 * on unmount. */
export const useDocumentTitle = (state: RouterSnapshot, defaultTitle?: string) => {
  const initialTitleRef = useRef<string | null>(null);
  useEffect(() => {
    if (initialTitleRef.current === null && typeof document !== "undefined")
      initialTitleRef.current = document.title;
    return () => {
      if (initialTitleRef.current !== null && typeof document !== "undefined")
        document.title = initialTitleRef.current;
    };
  }, []);
  useEffect(() => {
    if (state.status !== "active" || typeof document === "undefined") return;
    const titled = [...state.matches].reverse().find(match => match.route.options.title !== undefined);
    const option = titled?.route.options.title;
    const value =
      option === undefined
        ? defaultTitle
        : typeof option === "function"
          ? option({
              // `RouteNode.options` erases `params` to `never` for variance; at
              // runtime `titled.params` comes from matching this route's pattern.
              params: titled!.params as never,
              search: Object.fromEntries(new URLSearchParams(state.location.search)),
              urlSearchParams: new URLSearchParams(state.location.search),
              context: contextStore.getState(),
            })
          : option;
    if (value !== undefined && document.title !== value) document.title = value;
  }, [state, defaultTitle]);
};
