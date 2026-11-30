type SearchSchema<S> = {
  parse: (raw: Record<string, string>) => S;
  serialize: (value: S) => Record<string, string>;
};
type Def<P extends Record<string, string>, S = Record<string, string>> = {
  validateSearch?: SearchSchema<S>;
  loader?: (args: { params: P; search: S }) => unknown;
  useSearch(): S;
};
declare const create: <const P extends Record<string, string>, const S = Record<string, string>>(
  id: string,
) => <const Options extends Def<P, S>>(options: Options) => Options;

type TaskFilters = { q: string; page: number; status: 'all' | 'done' };

const route = create({})({
  validateSearch: {
    parse: (raw) => ({ q: raw.q ?? '', page: Number(raw.page ?? 1), status: (raw.status as TaskFilters['status']) ?? 'all' }),
    serialize: (v) => (v.page === 1 ? { q: v.q } : { q: v.q, page: String(v.page) }),
  },
  loader: ({ search }) => {
    const page: number = search.page;          // must be number (typed by parse)
    const bad: string = search.page;           // must ERROR
    return { page };
  },
});
const s = route.useSearch();                    // must be TaskFilters
const page: number = s.page;
const bad2: string = s.page;                    // must ERROR
