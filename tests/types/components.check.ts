import type { ReactElement } from 'react';
import { Link, Outlet, Router } from '../../src/index';

// A component whose d.ts leaks an inferred ReactNode return compiles against
// @types/react 19 (which widened JSX to accept ReactNode) but breaks
// consumers on @types/react 18 with TS2786 — 'cannot be used as a JSX
// component'. Every public component must return ReactElement (optionally
// | null) so the published d.ts is JSX-safe on any @types/react the consumer
// pins, regardless of which @types/react built the library.
type RouterIsJsxSafe = ReturnType<typeof Router> extends ReactElement | null ? true : false;
export const routerIsJsxSafe: RouterIsJsxSafe = true;

type LinkIsJsxSafe = ReturnType<typeof Link> extends ReactElement ? true : false;
export const linkIsJsxSafe: LinkIsJsxSafe = true;

type OutletIsJsxSafe = ReturnType<typeof Outlet> extends ReactElement | null ? true : false;
export const outletIsJsxSafe: OutletIsJsxSafe = true;
