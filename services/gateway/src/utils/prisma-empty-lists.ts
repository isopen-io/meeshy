/**
 * UNE LISTE VIDE NE FAIT PAS RELIRE TOUTE LA COLLECTION (#26570).
 *
 * Prisma traduit `{ id: { in: [] } }` et `OR: []` en une condition toujours
 * fausse que MongoDB ne reconnaît pas : il ouvre chaque document pour ne rien
 * trouver, et une branche vide d'un `OR` fait perdre leur index aux autres.
 * La règle se pose une fois, au client, plutôt qu'à chacun des `in:` du code.
 */
type Where = Readonly<Record<string, unknown>>;
type Args = { readonly where?: unknown };
type Operation = (call: { readonly model: string; readonly args: unknown; readonly query: (args: never) => unknown }) => unknown;

const NOTHING = Symbol('ce filtre ne peut rien trouver');

/** Une contradiction que MongoDB résout sur l'index de `_id`, sans ouvrir un document. */
const MATCHES_NOTHING: Where = { AND: [{ id: '0'.repeat(24) }, { id: 'f'.repeat(24) }] };

export const MODELS_WITHOUT_ID: ReadonlySet<string> = new Set(['UserEventSeq']);

const isObject = (value: unknown): value is Where => typeof value === 'object' && value !== null && !Array.isArray(value);
const isEmptyList = (filter: unknown): boolean => isObject(filter) && Array.isArray(filter.in) && filter.in.length === 0;

const eachPruned = (branches: readonly unknown[]): readonly unknown[] => branches.map((branch) => (isObject(branch) ? pruned(branch) : branch));
const sameOr = (before: readonly unknown[], after: readonly unknown[]) =>
  after.length === before.length && after.every((branch, index) => branch === before[index]) ? before : after;

function allOf(branches: unknown): unknown {
  if (!Array.isArray(branches)) return isObject(branches) ? pruned(branches) : branches;
  const kept = eachPruned(branches);
  return kept.includes(NOTHING) ? NOTHING : sameOr(branches, kept);
}

function anyOf(branches: unknown): unknown {
  if (!Array.isArray(branches)) return branches;
  const kept = eachPruned(branches).filter((branch) => branch !== NOTHING);
  return kept.length === 0 ? NOTHING : sameOr(branches, kept);
}

/** `NOT` et les filtres de relation restent tels quels : une liste vide y ÉLARGIT le résultat. */
function pruned(where: Where): Where | typeof NOTHING {
  const kept = Object.entries(where).map(([key, value]): readonly [string, unknown] => {
    if (key === 'AND') return [key, allOf(value)];
    if (key === 'OR') return [key, anyOf(value)];
    return [key, isEmptyList(value) ? NOTHING : value];
  });
  if (kept.some(([, value]) => value === NOTHING)) return NOTHING;
  return kept.every(([key, value]) => value === where[key]) ? where : Object.fromEntries(kept);
}

export function withoutEmptyLists<Query extends Args | undefined>(model: string, args: Query): Query {
  if (!isObject(args?.where)) return args;
  const where = pruned(args.where);
  if (where === args.where || (where === NOTHING && MODELS_WITHOUT_ID.has(model))) return args;
  return { ...args, where: where === NOTHING ? MATCHES_NOTHING : where };
}

const FILTERING_OPERATIONS = ['findMany', 'findFirst', 'findFirstOrThrow', 'count', 'aggregate', 'groupBy', 'updateMany', 'deleteMany'] as const;
const filtering: Operation = ({ model, args, query }) => query(withoutEmptyLists(model, args as Args | undefined) as never);

/** Le même client, dont les opérations qui filtrent passent par la règle ci-dessus. */
export function skipEmptyLists<Client extends { $extends(extension: never): unknown }>(client: Client): Client {
  const operations = Object.fromEntries(FILTERING_OPERATIONS.map((operation) => [operation, filtering]));
  return client.$extends({ name: 'empty-lists', query: { $allModels: operations } } as never) as Client;
}
