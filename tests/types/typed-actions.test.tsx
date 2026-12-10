// Typed actions contract (design: .research/typed-actions-design.md). The
// registry stores `typeof Route` — the route module's own `Route` object — and
// `createFileRoute` uses `<const Options>`, so the inferred options literal
// (narrow action payloads included) survives into the registry without any
// generator AST work. The helper types are the public core exports.
import { createFileRoute, getRoute } from 'clear-safe-router';
import type { ActionData, ActionNames, ActionPayload } from 'clear-safe-router/core';

// ---- probe routes + the generator-shaped registry augmentation ----

const ActionsRoute = createFileRoute('/probe/actions')({
  loader: () => 42,
  actions: ({ context }) => ({
    rename: async (data: { text: string }) => ({ renamed: data.text, ctx: context }),
    touch: async () => 'ok',
    loose: async (data: Record<string, unknown>) => data,
  }),
  component: () => null,
});

const PlainRoute = createFileRoute('/probe/plain')({
  loader: () => 'plain',
  component: () => null,
});
// Value-unused on purpose: the routes above exist to feed `typeof` into the
// registry augmentation below, which is also the only place they are read.
void ActionsRoute;
void PlainRoute;

declare module 'clear-safe-router/core' {
  interface TypedRouterRouteMap {
    '/probe/actions': { options: typeof ActionsRoute['options'] };
    '/probe/plain': { options: typeof PlainRoute['options'] };
  }
}

// ---- the probe (manual style, same as routes.test.tsx) ----

// Action names come from the registry without AST work.
const names: 'rename' | 'touch' | 'loose' = undefined as unknown as ActionNames<'/probe/actions'>;
void names;
// @ts-expect-error a wrong name is not an action name
const wrongName: 'rename' = undefined as unknown as ActionNames<'/probe/actions'>;
void wrongName;

// Narrow payload types survive into the registry.
const renamePayload: { text: string } = undefined as unknown as ActionPayload<'/probe/actions', 'rename'>;
const loosePayload: Record<string, unknown> = undefined as unknown as ActionPayload<'/probe/actions', 'loose'>;
// @ts-expect-error wrong payload shape for `rename`
const wrongPayload: { text: number } = undefined as unknown as ActionPayload<'/probe/actions', 'rename'>;
void renamePayload;
void loosePayload;
void wrongPayload;

// A no-parameter action takes no input; its result type is extracted.
const touchPayload: undefined = undefined as unknown as ActionPayload<'/probe/actions', 'touch'>;
const touchData: string = undefined as unknown as ActionData<'/probe/actions', 'touch'>;
void touchPayload;
void touchData;

// The action result type is extracted (not unknown).
const renameData: { renamed: string; ctx: Record<string, unknown> } = undefined as unknown as ActionData<
  '/probe/actions',
  'rename'
>;
// @ts-expect-error the data type is specific, not unknown
const wrongData: { renamed: number } = undefined as unknown as ActionData<'/probe/actions', 'rename'>;
void renameData;
void wrongData;

// A route without actions rejects every name.
const plainNames: never = undefined as unknown as ActionNames<'/probe/plain'>;
// @ts-expect-error any name on an action-less route is a compile error
const plainPayload: unknown = undefined as unknown as ActionPayload<'/probe/plain', 'rename'>;
void plainNames;
void plainPayload;

// ---- typed hook signatures (FileRouteDefinition / RouteApi) ----

// Route.useAction: name typed, payload typed, result typed.
const route = createFileRoute('/probe/actions')({ component: () => null });
const typedRun: (input: { text: string }) => Promise<{ renamed: string; ctx: Record<string, unknown> }> =
  route.useAction('rename');
// @ts-expect-error unknown action name on the route object
route.useAction('deleto');
// @ts-expect-error wrong payload at the call site
typedRun({ text: 42 });
void typedRun;

// getRoute-side: same typing from the registry id.
const api = getRoute('/probe/actions');
const apiRun: (input: { text: string }) => Promise<{ renamed: string; ctx: Record<string, unknown> }> =
  api.useAction('rename');
// @ts-expect-error unknown action name via getRoute
api.useAction('deleto');
void apiRun;

// Stateful variant: run never throws, data/error typed.
const state = api.useActionState('rename');
const stateRun: (input: { text: string }) => Promise<{ data: { renamed: string; ctx: Record<string, unknown> }; error: Error | null }> =
  state.run;
const stateData: { renamed: string; ctx: Record<string, unknown> } | undefined = state.data;
const stateErr: Error | null = state.error;
// @ts-expect-error wrong payload via useRouteActionState.run
state.run({ text: 42 });
void stateRun;
void stateData;
void stateErr;

// A route without actions rejects any name through the typed hooks.
const plainApi = getRoute('/probe/plain');
// @ts-expect-error no actions declared on this route
plainApi.useAction('rename');
// @ts-expect-error no actions declared on this route
plainApi.useActionState('rename');
