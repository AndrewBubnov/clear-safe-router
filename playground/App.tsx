import { lazy, Suspense, useEffect, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { AppShell, MantineProvider, type MantineTheme } from "@mantine/core";
import { QueryClientProvider } from "@tanstack/react-query";
import { Router, useCacheSnapshot, useRouteStatus } from "clear-safe-router";
import { PlaygroundNav } from "./pages/PlaygroundNav";
import { routeTree } from "./routeTree.gen";
import { PlaygroundSettingsProvider } from "./pages/settings";
import { queryClient } from "./pages/queryClient";
import { usePlaygroundSettings } from "./pages/usePlaygroundSettings";
import { theme } from "./pages/theme";

// Mantine-powered UI: loaded only when the visualizer is switched on.
const CacheVisualizer = lazy(() => import("./pages/CacheVisualizer"));

const CacheVizSlot = ({ maxSlots }: { maxSlots: number }) => {
  const entries = useCacheSnapshot();
  const reduceMotion = window.matchMedia(
    "(prefers-reduced-motion: reduce)",
  ).matches;
  const visible = entries.some((entry) => entry.isCached);
  return (
    <AnimatePresence initial={false}>
      {visible && (
        <motion.div
          className="pg-cache-viz"
          initial={{ height: 0, marginTop: 0 }}
          animate={{
            height: "auto",
            marginTop: 20,
            transition: reduceMotion
              ? { duration: 0 }
              : {
                  type: "spring",
                  stiffness: 280,
                  damping: 28,
                  mass: 0.8,
                },
          }}
          exit={{
            height: 0,
            marginTop: 0,
            transition: reduceMotion
              ? { duration: 0 }
              : { duration: 0.22, ease: "easeIn" },
          }}
        >
          <Suspense fallback={null}>
            <CacheVisualizer maxSlots={maxSlots} />
          </Suspense>
        </motion.div>
      )}
    </AnimatePresence>
  );
};

const Shell = () => {
  const [navOpened, setNavOpened] = useState(false);
  const {
    isAnimated,
    animationDuration,
    useMemoryHistory,
    memoryHistory,
    maxCacheSize,
    defaultPrefetch,
    minLoaderDuration,
    showCacheVisualizer,
  } = usePlaygroundSettings();

  useEffect(() => {
    if (animationDuration === undefined) return;
    // The view-transition pseudo-elements inherit from the document root.
    const rootStyle = document.documentElement.style;
    rootStyle.setProperty("--page-transition-duration", `${animationDuration}ms`);
    return () => {
      rootStyle.removeProperty("--page-transition-duration");
    };
  }, [animationDuration]);

  useEffect(() => {
    if (!navOpened) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setNavOpened(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [navOpened]);

  return (
    <AppShell
      className="pg-app"
      header={{ height: 60 }}
      navbar={{
        width: 260,
        breakpoint: "lg",
        collapsed: { mobile: !navOpened },
      }}
      padding={0}
      withBorder={false}
    >
      <PlaygroundNav
        navOpened={navOpened}
        onToggleNav={() => setNavOpened((open) => !open)}
        onNavigate={() => setNavOpened(false)}
      />
      <AppShell.Main className="pg-main">
        <main className="pg-content">
          {showCacheVisualizer && <CacheVizSlot maxSlots={maxCacheSize} />}
          {/* QueryClientProvider is needed by components reading the external cache (useQuery); loaders get the client via router context. */}
          <QueryClientProvider client={queryClient}>
            <div style={{ viewTransitionName: "page" }}>
              <Router
                routes={routeTree}
                env={useMemoryHistory ? memoryHistory : undefined}
                isAnimated={isAnimated}
                maxCacheSize={maxCacheSize}
                defaultPrefetch={defaultPrefetch}
                defaultMinLoaderDuration={minLoaderDuration}
                enableCacheSnapshot={showCacheVisualizer}
                context={{ isAuthorized: false, queryClient }}
              />
            </div>
          </QueryClientProvider>
        </main>
      </AppShell.Main>
    </AppShell>
  );
};

const Status = () => {
  const status = useRouteStatus();
  return <span className={`status-badge pg-status-${status}`}>{status}</span>;
};

const cssVariablesResolver = (t: MantineTheme) => ({
  variables: {},
  light: {},
  // Mantine's light variant paints text with shade 0 (near-white) in dark mode; use the mid shade instead.
  dark: { "--mantine-color-brand-light-color": t.colors.brand[3] },
});

const App = () => (
  <MantineProvider
    theme={theme}
    defaultColorScheme="auto"
    cssVariablesResolver={cssVariablesResolver}
  >
    <PlaygroundSettingsProvider>
      <Shell />
      <Status />
    </PlaygroundSettingsProvider>
  </MantineProvider>
);

export default App;
