/**
 * `aggregateRaw` sur des lignes en mémoire, pour les seules étapes que la passerelle emploie sur une liste : filtrer,
 * projeter, trier, borner, et passer des messages à ce qu'ils portent (`carriedBy`). En langage Mongo un champ ABSENT vaut `null`, et `$not` le garde ; un `_id` revient en `$oid`.
 * Une étape ou un opérateur que rien ne simule LÈVE.
 */
import { evaluate, projectedBy } from './raw-expressions';

type Row = Readonly<Record<string, unknown>>;
type Filter = Readonly<Record<string, unknown>>;

const read = (row: Row, field: string): unknown => (field === '_id' && !('_id' in row) ? row.id : row[field]);

const plain = (value: unknown): unknown => {
  if (value instanceof Date) return value.getTime();
  if (typeof value !== 'object' || value === null) return value ?? null;
  if ('$oid' in value) return value.$oid;
  if ('$date' in value) return new Date(value.$date as string).getTime();
  return value;
};

/** Une liste se prépare une fois, pas à chaque ligne : un long balayage en nomme 250 à la fois parmi dix mille. */
const LISTS = new WeakMap<object, ReadonlySet<unknown>>();
const listOf = (operand: unknown): ReadonlySet<unknown> => {
  const known = LISTS.get(operand as object);
  if (known) return known;
  const list = new Set((operand as readonly unknown[]).map(plain));
  LISTS.set(operand as object, list);
  return list;
};

const OPERATORS: Readonly<Record<string, (value: unknown, operand: unknown) => boolean>> = {
  $in: (value, operand) => listOf(operand).has(plain(value)),
  $eq: (value, operand) => plain(value) === plain(operand),
  $ne: (value, operand) => plain(value) !== plain(operand),
  $nin: (value, operand) => !listOf(operand).has(plain(value)),
  $bitsAnySet: (value, operand) => typeof value === 'number' && (value & (operand as number)) !== 0,
  $options: () => true,
  $exists: (value, operand) => (value !== undefined) === operand,
  $gte: (value, operand) => value != null && (plain(value) as number | string) >= (plain(operand) as number | string),
  $lt: (value, operand) => value != null && (plain(value) as number | string) < (plain(operand) as number | string),
  $gt: (value, operand) => value != null && (plain(value) as number | string) > (plain(operand) as number | string),
  $lte: (value, operand) => value != null && (plain(value) as number | string) <= (plain(operand) as number | string),
  $not: (value, operand) => !matchesCondition(value, operand),
};

function matchesCondition(value: unknown, condition: unknown): boolean {
  if (typeof condition !== 'object' || condition === null || '$oid' in condition || '$date' in condition) return plain(value) === plain(condition);
  return Object.entries(condition).every(([name, operand]) => {
    if (name === '$regex') return typeof value === 'string' && new RegExp(operand as string, (condition as { readonly $options?: string }).$options ?? '').test(value);
    const operator = OPERATORS[name];
    if (!operator) throw new Error(`opérateur non simulé : ${name}`);
    return operator(value, operand);
  });
}

export const matchesRawFilter = (row: Row, filter: Filter): boolean =>
  Object.entries(filter).every(([field, condition]) => {
    if (field === '$or') return (condition as readonly Filter[]).some((branch) => matchesRawFilter(row, branch));
    if (field === '$and') return (condition as readonly Filter[]).every((branch) => matchesRawFilter(row, branch));
    if (field === '$nor') return !(condition as readonly Filter[]).some((branch) => matchesRawFilter(row, branch));
    if (field === '$expr') return Boolean(evaluate(condition, row));
    return matchesCondition(read(row, field), condition);
  });

const sorted = (rows: readonly Row[], order: Readonly<Record<string, 1 | -1>>): readonly Row[] =>
  [...rows].sort((a, b) =>
    Object.entries(order).reduce((verdict, [field, way]) => {
      const [left, right] = [plain(read(a, field)) as number, plain(read(b, field)) as number];
      return verdict || (left < right ? -way : left > right ? way : 0);
    }, 0));

type Pipeline = ReadonlyArray<Readonly<Record<string, unknown>>>;
type Collections = Readonly<Record<string, () => readonly Row[]>>;
type Lookup = { readonly from: string; readonly localField: string; readonly foreignField: string; readonly as: string; readonly pipeline: Pipeline };

const pathOf = (path: string): string => path.replace(/^\$/, '');

const lookedUp = (row: Row, { from, localField, foreignField, as, pipeline }: Lookup, collections: Collections): Row => {
  const collection = collections[from];
  if (!collection) throw new Error(`collection non simulée : ${from}`);
  const joined = collection().filter((other) => (row[localField] as readonly unknown[]).includes(other[foreignField]));
  return { ...row, [as]: run(joined, pipeline, collections) };
};

const STAGES: Readonly<Record<string, (rows: readonly Row[], operand: never, collections: Collections) => readonly Row[]>> = {
  $match: (rows, filter: Filter) => rows.filter((row) => matchesRawFilter(row, filter)),
  $sort: sorted,
  $limit: (rows, limit: number) => rows.slice(0, limit),
  $project: (rows, shape: Row) => rows.map((row) => projectedBy(shape, row)),
  $group: (rows, { _id, ids }: { readonly _id: string | { readonly $dateTrunc: { readonly unit: string } }; readonly ids?: { readonly $push: string } }) => {
    if (typeof _id === 'string') return [...new Set(rows.map((row) => row[pathOf(_id)]))].map((value) => ({ _id: value }));
    if (!ids || _id.$dateTrunc.unit !== 'month' || ids.$push !== '$_id') throw new Error('regroupement non simulé');
    const months = [...new Set(rows.map((row) => (row.createdAt as Date).toISOString().slice(0, 7)))];
    return months.map((month) => ({ ids: rows.filter((row) => (row.createdAt as Date).toISOString().startsWith(month)).map((row) => row.id) }));
  },
  $lookup: (rows, lookup: Lookup, collections) => rows.map((row) => lookedUp(row, lookup, collections)),
  $unwind: (rows, path: string) => rows.flatMap((row) => (row[pathOf(path)] as readonly unknown[]).map((entry) => ({ ...row, [pathOf(path)]: entry }))),
  $replaceRoot: (rows, { newRoot }: { readonly newRoot: string }) => rows.map((row) => row[pathOf(newRoot)] as Row),
};

function run(rows: readonly Row[], pipeline: Pipeline, collections: Collections): readonly Row[] {
  return pipeline
    .flatMap((stage) => Object.entries(stage))
    .reduce((kept, [name, operand]) => {
      const stage = STAGES[name];
      if (!stage) throw new Error(`étape non simulée : ${name}`);
      return stage(kept, operand as never, collections);
    }, rows);
}

const IDENTIFIERS: ReadonlySet<string> = new Set(['_id', 'conversationId', 'messageId']);

/** Une ligne telle que `aggregateRaw` la rend : ses identifiants en `$oid`, ses dates en `$date`. */
const extended = (row: Row): Row => Object.fromEntries(Object.entries('_id' in row || row.id === undefined ? row : { _id: row.id, ...row }).flatMap(([key, value]) => {
  if (key === 'id' || value === undefined) return [];
  if (value instanceof Date) return [[key, { $date: value.toISOString() }]];
  return [[key, IDENTIFIERS.has(key) && typeof value === 'string' ? { $oid: value } : value]];
}));

const piecesOf = (messages: readonly Row[]): readonly Row[] =>
  messages.flatMap((message) => ((message.attachments ?? []) as readonly Row[]).map((piece, n) => ({ id: `${message.id}-${n}`, ...piece, messageId: message.id })));

type RawArgs = { readonly pipeline: Pipeline };

/**
 * Les lectures natives d'une recherche sur des messages en mémoire (#26911) :
 * le pipeline écrit par la production est ÉVALUÉ, portée et motif compris.
 */
export const nativeSearchReads = (messages: () => readonly Row[]) => {
  const pieces = () => piecesOf(messages());
  return {
    messages: async ({ pipeline }: RawArgs) => run(messages(), pipeline, { MessageAttachment: pieces }).map(extended),
    pieces: async ({ pipeline }: RawArgs) => run(pieces(), pipeline, {}).map(extended),
  };
};

export const aggregateRawIn = (rows: () => readonly Row[], collections: Collections = {}) => async ({ pipeline }: { readonly pipeline: Pipeline }) =>
  run(rows(), pipeline, collections).map((row) => ({
    _id: { $oid: read(row, '_id') },
    ...(row.createdAt instanceof Date ? { createdAt: { $date: row.createdAt.toISOString() } } : {}),
  }));
