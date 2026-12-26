/**
 * `aggregateRaw` sur des lignes en mémoire, pour les seules étapes que la passerelle emploie sur une liste : filtrer,
 * projeter, trier, borner. En langage Mongo un champ ABSENT vaut `null`, et `$not` le garde ; un `_id` revient en `$oid`.
 * Une étape ou un opérateur que rien ne simule LÈVE.
 */
type Row = Readonly<Record<string, unknown>>;
type Filter = Readonly<Record<string, unknown>>;

const read = (row: Row, field: string): unknown => (field === '_id' ? row.id : row[field]);

const plain = (value: unknown): unknown => {
  if (value instanceof Date) return value.getTime();
  if (typeof value !== 'object' || value === null) return value ?? null;
  if ('$oid' in value) return value.$oid;
  if ('$date' in value) return new Date(value.$date as string).getTime();
  throw new Error(`valeur non simulée : ${JSON.stringify(value)}`);
};

const OPERATORS: Readonly<Record<string, (value: unknown, operand: unknown) => boolean>> = {
  $in: (value, operand) => (operand as unknown[]).map(plain).includes(plain(value)),
  $lt: (value, operand) => value != null && (plain(value) as number | string) < (plain(operand) as number | string),
  $regex: (value, operand) => typeof value === 'string' && new RegExp(operand as string).test(value),
  $not: (value, operand) => !matchesCondition(value, operand),
};

function matchesCondition(value: unknown, condition: unknown): boolean {
  if (typeof condition !== 'object' || condition === null || '$oid' in condition || '$date' in condition) return plain(value) === plain(condition);
  return Object.entries(condition).every(([name, operand]) => {
    const operator = OPERATORS[name];
    if (!operator) throw new Error(`opérateur non simulé : ${name}`);
    return operator(value, operand);
  });
}

export const matchesRawFilter = (row: Row, filter: Filter): boolean =>
  Object.entries(filter).every(([field, condition]) =>
    field === '$or' ? (condition as readonly Filter[]).some((branch) => matchesRawFilter(row, branch)) : matchesCondition(read(row, field), condition));

const sorted = (rows: readonly Row[], order: Readonly<Record<string, 1 | -1>>): readonly Row[] =>
  [...rows].sort((a, b) =>
    Object.entries(order).reduce((verdict, [field, way]) => {
      const [left, right] = [plain(read(a, field)) as number, plain(read(b, field)) as number];
      return verdict || (left < right ? -way : left > right ? way : 0);
    }, 0));

const STAGES: Readonly<Record<string, (rows: readonly Row[], operand: never) => readonly Row[]>> = {
  $match: (rows, filter: Filter) => rows.filter((row) => matchesRawFilter(row, filter)),
  $sort: sorted,
  $limit: (rows, limit: number) => rows.slice(0, limit),
  $project: (rows) => rows,
};

export const aggregateRawIn = (rows: () => readonly Row[]) => async ({ pipeline }: { readonly pipeline: ReadonlyArray<Readonly<Record<string, unknown>>> }) =>
  pipeline
    .flatMap((stage) => Object.entries(stage))
    .reduce((kept, [name, operand]) => {
      const stage = STAGES[name];
      if (!stage) throw new Error(`étape non simulée : ${name}`);
      return stage(kept, operand as never);
    }, rows())
    .map((row) => ({ _id: { $oid: row.id } }));
