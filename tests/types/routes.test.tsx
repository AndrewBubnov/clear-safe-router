import { getRoute, Link, useInvalidate, useNavigate, type ElementProps, type LinkState } from '../../src';
import { Route as CatchAllRoute } from '../../playground/routes/$';
import { Route as SearchRoute, type TableFilters } from '../../playground/routes/playground/search';
import { Route as ProductRoute } from '../../playground/routes/playground/cache/product/$productId';

const validStatic = <Link to="/playground/settings">Settings</Link>;
const validDynamic = <Link to="/playground/cache/product/$productId" params={{ productId: '42' }} />;
const validCatchAll = <Link to="/$" params={{ _splat: 'docs/getting-started' }} />;
const validRaw = <Link toRaw="/runtime-generated-path/5" />;
const validRawWithOptions = <Link toRaw="/runtime-generated-path/5" replace search={{ tab: 'info' }} />;
const validNavigate = () => useNavigate()({ to: '/playground/cache/product/$productId', params: { productId: '7' } });
const validRawNavigate = () => useNavigate()('/runtime/path?x=1');
const validRawObjectNavigate = () => useNavigate()({ toRaw: '/runtime/path', replace: true });
const validLocationNavigate = () => useNavigate()({ pathname: '/runtime/path', search: '?x=1' });
// The imperative non-hook read — callable anywhere, no hook contract.
const apiRead = ProductRoute.read();
const apiReadParams: string = apiRead!.params.productId;
const paramsAreTyped: string = ProductRoute.useParams().productId;
const catchAllParamsAreTyped: string = CatchAllRoute.useParams()._splat;
const loaderDataIsTyped: { description: string } = ProductRoute.useLoaderData();
// @ts-expect-error inferred loader data is typed — a wrong field access is a compile error
const loaderDataWrongField: number = ProductRoute.useLoaderData().description;
const validRoot = <Link to="/playground/" />;

// @ts-expect-error unknown route ID
const unknownRoute = <Link to="/does-not-exist" />;
// @ts-expect-error required path parameter
const missingParam = <Link to="/playground/cache/product/$productId" />;
// @ts-expect-error incorrect parameter name
const wrongParam = <Link to="/playground/cache/product/$productId" params={{ id: '7' }} />;
// @ts-expect-error catch-all requires its splat parameter
const missingCatchAllParam = <Link to="/$" />;
// @ts-expect-error static route does not accept params
const extraStaticParam = <Link to="/playground/settings" params={{ tab: 'info' }} />;
// @ts-expect-error unknown route rejected by navigate
const unknownNavigation = () => useNavigate()({ to: '/missing' });
// @ts-expect-error navigate needs dynamic params
const missingNavigateParam = () => useNavigate()({ to: '/playground/cache/product/$productId' });

const itemRouteApi = getRoute('/playground/nest/$nestId/item/$itemId');
const apiParamsAreTyped: { nestId: string; itemId: string } = itemRouteApi.useParams();
const apiParamsTypedInline: string = itemRouteApi.useParams().nestId;
const productRouteApi = getRoute('/playground/cache/product/$productId');
const apiProductParam: string = productRouteApi.useParams().productId;
// Loader data is inferred from the route's loader through the generated map.
const apiLoaderData: { description: string; loads: number } = productRouteApi.useLoaderData();
// @ts-expect-error api loader data is typed — a wrong field is a compile error
const apiLoaderDataWrongField: number = productRouteApi.useLoaderData().description;
const apiErrors: { loaderError: Error | null; beforeLoadError: Error | null } = productRouteApi.useErrors();
const apiStaticRoute = getRoute('/playground/settings');
// The bare spelling of a trailing-slash index id is accepted and resolves
// to the canonical id in the returned API's types.
const bareIndexApi = getRoute('/probe/tasks');
const bareIndexIdIsCanonical: '/probe/tasks/' = bareIndexApi.id;
const bareIndexData: { count: number } = bareIndexApi.useLoaderData();
// @ts-expect-error trailing slash is only canonicalized for index ids
const slashedNonIndexApi = getRoute('/playground/settings/');
// @ts-expect-error getRoute rejects unknown route IDs
const unknownApiRoute = getRoute('/does-not-exist');
// @ts-expect-error getRoute params are typed — a wrong property is a compile error
const apiWrongParam: string = itemRouteApi.useParams().bogus;
// @ts-expect-error params shape must match the route ID
const apiParamsWrongShape: { nestId: string; bogus: string } = itemRouteApi.useParams();

// Route.useInvalidate: the hook-shaped invalidation, same targets as the
// imperative `Route.invalidate`.
const apiInvalidate = itemRouteApi.useInvalidate();
void apiInvalidate('/playground/nest');
void itemRouteApi.invalidate('/playground/nest');

// validateSearch: useSearch is the schema's parse output with defaults applied.
const searchTyped: TableFilters = SearchRoute.useSearch();
const brandIsTyped: ('nike' | 'reebok' | 'adidas')[] = SearchRoute.useSearch().brand;
// @ts-expect-error typed search — `page` is a number, not a string
const searchWrongField: string = SearchRoute.useSearch().page;
// setSearch takes a typed partial and merges over the current parsed value;
// multi-value keys are plain arrays — they serialize to repeated keys.
SearchRoute.setSearch({ page: 2 });
SearchRoute.setSearch({ q: 'row', brand: ['nike', 'reebok'] });
// Functional form: the updater receives the current parsed value.
SearchRoute.setSearch((prev) => {
  const full: TableFilters = prev;
  void full;
  return { page: prev.page + 1 };
});
// @ts-expect-error functional setSearch return members are typed
SearchRoute.setSearch((prev) => { void prev; return { page: 'two' }; });
// @ts-expect-error setSearch rejects unknown members
SearchRoute.setSearch({ bogus: 1 });
// @ts-expect-error setSearch rejects wrong member types
SearchRoute.setSearch({ brand: 'nike' });
// Link search is typed by the target route's schema.
const typedSearchLink = <Link to="/playground/search" search={{ q: 'row' }} />;
const rawSearchLink = <Link to="/playground/search" search="?q=row" />;
// @ts-expect-error Link search members are typed by the schema
const wrongSearchLink = <Link to="/playground/search" search={{ page: 'two' }} />;
// navigate() derives the same typed search from the route registry.
const typedSearchNavigate = () => useNavigate()({ to: '/playground/search', search: { q: 'row', brand: ['nike'] } });
// Free-form keys ride through the typed write path (utm etc.).
const freeFormSearchLink = <Link to="/playground/search" search={{ q: 'row', utm: 'mail' }} />;

// A schema whose Output is structurally a string record must still be treated
// as a schema (explicit `validateSearch` check, not a structural alias of
// SearchParams): wrong value types stay compile errors.
declare module 'clear-safe-router/core' {
  interface TypedRouterRouteMap {
    '/probe/tasks/': {
      options: {
        loader: () => { count: number };
      };
    };
    '/probe/identity-schema': {
      options: {
        validateSearch: {
          parse: (raw: Record<string, string | string[]>) => { q: string };
          serialize: (value: { q: string }) => Record<string, string>;
        };
      };
    };
    '/probe/range-schema': {
      options: {
        validateSearch: {
          parse: (raw: Record<string, string | string[]>) => { range: { from: number; to: number } };
          serialize: (value: { range: { from: number; to: number } }) => Record<string, string>;
        };
      };
    };
  }
}
const identitySchemaLink = <Link to="/probe/identity-schema" search={{ q: 'row' }} />;
// Non-scalar typed values (which serialize encodes) pass through Link too —
// the free-form record side is Record<string, unknown>, not scalar-only.
const rangeSchemaLink = <Link to="/probe/range-schema" search={{ range: { from: 1, to: 2 } }} />;
// @ts-expect-error a string-schema route still rejects numbers
const identitySchemaWrong = <Link to="/probe/identity-schema" search={{ q: 1 }} />;

// A NARROW action payload must typecheck without poisoning route inference
// (external-review finding: a `Record<string, unknown>` payload made every
// narrowly-typed action a TS2322 that degraded useSearch/useLoaderData to
// unknown across the whole options object).
const narrowActionOptions = {
  loader: () => 42,
  actions: () => ({
    rename: async (data: { text: string }) => data.text,
    touch: async () => 'ok',
    loose: async (data: Record<string, unknown>) => data,
  }),
  component: () => null,
};
// Inference survives: the loader data is still a number, not unknown.
const narrowActionLoaderData: number = narrowActionOptions.loader();

// invalidate() target objects: { all: true }, { to }, strings and arrays of
// those — random objects and non-literal `all` values are compile errors.
const invalidate = useInvalidate();
const validAllTarget = () => invalidate({ all: true });
const validMixedArray = () => invalidate(['/playground/settings', { to: '/playground/cache/product/$productId', params: { productId: '1' } }]);
const validAllInArray = () => invalidate(['/playground/settings', { all: true }]);
// @ts-expect-error { all } must be the literal true — a truthy number is not allowed
const allMustBeLiteralTrue = () => invalidate({ all: 3 });
// @ts-expect-error same rule for false
const allMustBeTrueNotFalse = () => invalidate({ all: false });
// @ts-expect-error an object with no `to`/`toRaw`/`all` is not a target
const randomObjectIsNotATarget = () => invalidate({ foo: 'bar' });
// @ts-expect-error an empty object is not a target either
const emptyObjectIsNotATarget = () => invalidate({});
// @ts-expect-error all cannot be combined with a destination
const allWithToIsRejected = () => invalidate({ all: true, to: '/playground/settings' });
// @ts-expect-error a raw location cannot be combined with a raw destination
const locationWithToRawIsRejected = () => useNavigate()({ pathname: '/a', toRaw: '/b' });

// Custom `as` renderers infer the element type from ElementProps<El>, while
// unannotated inline renderers default to HTMLAnchorElement.
const CustomButton = ({ children, ...rest }: ElementProps<HTMLButtonElement>, { isActive }: LinkState) => (
  <button {...rest} data-active={isActive}>{children}</button>
);
const validAsButton = <Link to="/playground/settings" as={CustomButton}>Open</Link>;
const validAsAnchorInline = <Link to="/playground/settings" as={(props) => <a {...props} />}>Open</Link>;
const validAsAnchorTyped = <Link to="/playground/settings" as={(props: ElementProps<HTMLAnchorElement>) => <a {...props} />}>Open</Link>;
// @ts-expect-error button props do not accept an anchor-only ref mismatch
const invalidAsMismatch = <Link to="/playground/settings" as={(props: ElementProps<HTMLButtonElement>) => <a {...props} />}>Open</Link>;

void [validAsButton, validAsAnchorInline, validAsAnchorTyped, invalidAsMismatch, narrowActionOptions, narrowActionLoaderData, validAllTarget, validMixedArray, validAllInArray, allMustBeLiteralTrue, allMustBeTrueNotFalse, randomObjectIsNotATarget, emptyObjectIsNotATarget, allWithToIsRejected, validStatic, validDynamic, validCatchAll, validRaw, validRawWithOptions, validLocationNavigate, apiRead, apiReadParams, validNavigate, validRawNavigate, validRawObjectNavigate, paramsAreTyped, catchAllParamsAreTyped, loaderDataIsTyped, loaderDataWrongField, validRoot, unknownRoute, missingParam, wrongParam, missingCatchAllParam, extraStaticParam, unknownNavigation, missingNavigateParam, apiParamsAreTyped, apiParamsTypedInline, apiProductParam, apiLoaderData, apiLoaderDataWrongField, apiErrors, apiStaticRoute, unknownApiRoute, apiWrongParam, apiParamsWrongShape, searchTyped, brandIsTyped, searchWrongField, typedSearchLink, rawSearchLink, wrongSearchLink, typedSearchNavigate, freeFormSearchLink, identitySchemaLink, identitySchemaWrong, rangeSchemaLink, locationWithToRawIsRejected, bareIndexIdIsCanonical, bareIndexData, slashedNonIndexApi];
