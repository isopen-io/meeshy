/**
 * UNE LISTE VIDE NE FAIT PAS RELIRE TOUTE LA COLLECTION (#26570).
 *
 * Prisma traduit `{ id: { in: [] } }` et `OR: []` en une condition toujours
 * fausse que MongoDB ne reconnaît pas : il ouvre chaque document pour ne rien
 * trouver, et une branche vide d'un `OR` fait perdre leur index aux autres.
 * La règle se pose une fois, au client, plutôt qu'à chacun des `in:` du code.
 *
 * L'ENSEMBLE rendu est le même ; sans tri total, l'ordre peut changer, puisque
 * MongoDB lit un index au lieu de la collection. Deux conséquences à connaître :
 * - un filtre rendu impossible n'est plus validé : une faute dans ses AUTRES
 *   champs ne se voit que lorsque la liste n'est pas vide ;
 * - une valeur Json passée à `updateMany` doit être un objet simple : une
 *   extension de requête recopie ses arguments et perd les `toJSON()`.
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

const isPlain = (value: unknown): value is Where => isObject(value) && Object.getPrototypeOf(value) === Object.prototype;

/**
 * Prisma IGNORE une branche sans condition (`{}`, `{ a: undefined }`, une marque
 * comme `Prisma.skip`, `mode` seul), et un `OR` imbriqué qui n'en a plus d'autre
 * laisse TOUT passer. La liste vide voisine est alors la seule à fermer le
 * filtre : elle ne se retire pas. Dans le doute, la réponse est non.
 */
function surelyFilters(value: unknown): boolean {
  if (value === null || value instanceof Date) return true;
  if (Array.isArray(value)) return value.length > 0 && value.every(surelyFilters);
  if (!isPlain(value)) return typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean';
  const conditions = Object.entries(value).filter(([key]) => key !== 'mode');
  return conditions.length > 0 && conditions.every(([, condition]) => surelyFilters(condition));
}

const eachPruned = (branches: readonly unknown[]): readonly unknown[] => branches.map((branch) => (isObject(branch) ? pruned(branch) : branch));
const sameOr = (before: readonly unknown[], after: readonly unknown[]) =>
  after.length === before.length && after.every((branch, index) => branch === before[index]) ? before : after;

function allOf(branches: unknown): unknown {
  if (!Array.isArray(branches)) return isObject(branches) ? pruned(branches) : branches;
  const kept = eachPruned(branches);
  return kept.includes(NOTHING) ? NOTHING : sameOr(branches, kept);
}

/** Un `OR: []` ne trouve rien au premier niveau d'un filtre, et laisse tout passer plus bas. */
function anyOf(branches: unknown, isFirstLevel: boolean): unknown {
  if (!Array.isArray(branches)) return branches;
  if (branches.length === 0) return isFirstLevel ? NOTHING : branches;
  const kept = eachPruned(branches).filter((branch) => branch !== NOTHING);
  if (kept.length === 0) return NOTHING;
  return kept.every(surelyFilters) ? sameOr(branches, kept) : branches;
}

/** `NOT` et les filtres de relation restent tels quels : une liste vide y ÉLARGIT le résultat. */
function pruned(where: Where, isFirstLevel = false): Where | typeof NOTHING {
  const kept = Object.entries(where).map(([key, value]): readonly [string, unknown] => {
    if (key === 'AND') return [key, allOf(value)];
    if (key === 'OR') return [key, anyOf(value, isFirstLevel)];
    return [key, isEmptyList(value) ? NOTHING : value];
  });
  if (kept.some(([, value]) => value === NOTHING)) return NOTHING;
  return kept.every(([key, value]) => value === where[key]) ? where : Object.fromEntries(kept);
}

export function withoutEmptyLists<Query extends Args | undefined>(model: string, args: Query): Query {
  if (!isObject(args?.where)) return args;
  const where = pruned(args.where, true);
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
