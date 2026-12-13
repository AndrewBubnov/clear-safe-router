import type { BareIndexRouteId, CanonicalRouteId, FileRouteDefinition, FileRouteOptions, ParamsFor, RouteApi, RouteId, SearchFor, SearchForId } from '../types';
import { invalidate, readRouteData, resolveRouteId, updateRouteSearch, useRouteData } from '../runtime';
import { useAction, useInvalidate, useRouteActionState } from '../hooks';

type LoaderData<Options> = Options extends { loader: (...args: never[]) => infer Data } ? Awaited<Data> : unknown;
type FileDefinition<Id extends RouteId, Options extends FileRouteOptions<ParamsFor<Id>>> = FileRouteDefinition<Id, Options>;

export const createFileRoute = <const Id extends RouteId>(id: Id) => <const Options extends FileRouteOptions<ParamsFor<Id>>>(options: Options): FileDefinition<Id, Options> => ({
  id,
  options,
  useParams: () => useRouteData(id).params as ParamsFor<Id>,
  // Parsed + defaults applied by the route schema when one is declared (the
  // parse runs on the commit path and at read time); the cast carries the type.
  useSearch: () => useRouteData(id).search as SearchFor<Options>,
  setSearch: (input) => updateRouteSearch(id, input as Record<string, unknown>),
  invalidate: (target, options) => invalidate(target, options),
  useInvalidate: () => useInvalidate(),
  // The typed signatures live in FileRouteDefinition; the bodies delegate to
  // the global hooks (same runtime behavior — the registry types are added on
  // top by the declared signatures, the raw hooks stay name-agnostic).
  useAction: (name) => useAction(name) as ReturnType<FileDefinition<Id, Options>['useAction']>,
  useActionState: (name) => useRouteActionState(name) as ReturnType<FileDefinition<Id, Options>['useActionState']>,
  useLoaderData: <T = LoaderData<Options>>() => useRouteData(id).data as T,
  useRouteStatus: () => useRouteData(id).status,
  useErrors: () => {
    const { loaderError, beforeLoadError } = useRouteData(id);
    return { loaderError, beforeLoadError };
  },
  // The imperative non-hook read — the safe counterpart of the use* hooks
  // for code outside React render. The cast carries the registry types.
  read: () => readRouteData(id) as ReturnType<FileRouteDefinition<Id, Options>['read']>,
});

// Accepts the canonical id and, for trailing-slash index routes, the bare
// spelling (runtime canonicalization already resolved both); the returned
// API is typed by — and its `id` carries — the canonical id. The generic
// surface lives only in this declaration cast; the body reuses the proven
// exact-id implementation below it.
const getRouteImpl = <const Id extends RouteId>(id: Id): RouteApi<Id> => ({
  id,
  useParams: () => useRouteData(id).params as ParamsFor<Id>,
  useSearch: () => useRouteData(id).search as SearchForId<Id>,
  setSearch: (input) => updateRouteSearch(id, input as Record<string, unknown>),
  invalidate: (target, options) => invalidate(target, options),
  useInvalidate: () => useInvalidate(),
  useAction: (name) => useAction(name) as ReturnType<RouteApi<Id>['useAction']>,
  useActionState: (name) => useRouteActionState(name) as ReturnType<RouteApi<Id>['useActionState']>,
  useLoaderData: <T = unknown>() => useRouteData(id).data as T,
  useRouteStatus: () => useRouteData(id).status,
  useErrors: () => {
    const { loaderError, beforeLoadError } = useRouteData(id);
    return { loaderError, beforeLoadError };
  },
  // The imperative non-hook read — the safe counterpart of the use* hooks
  // for code outside React render. The cast carries the registry types.
  read: () => readRouteData(id) as ReturnType<RouteApi<Id>['read']>,
});
export const getRoute = ((id: string) =>
  getRouteImpl((resolveRouteId(id) ?? id) as RouteId)) as unknown as <const Input extends RouteId | BareIndexRouteId>(
  id: Input,
) => RouteApi<CanonicalRouteId<Input>>;
