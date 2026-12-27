/**
 * Les écritures brutes d'une diffusion (`writeBroadcast`), rejouées par le `updateMany` du double : ses témoins lisent
 * la même condition et les mêmes valeurs, que la commande passe par Prisma ou par MongoDB. En langage Mongo, `null`
 * désigne aussi un champ absent.
 */
type Doc = Record<string, unknown>;
type BroadcastDouble = { adminBroadcast: { updateMany: (args: never) => Promise<{ count: number }> } };

const OPERATORS: Readonly<Record<string, string>> = { $in: 'in', $lt: 'lt' };

const plain = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(plain);
  if (typeof value !== 'object' || value === null) return value;
  if ('$oid' in value) return value.$oid;
  if ('$date' in value) return new Date(value.$date as string);
  return value;
};

const unset = (field: string): Doc => ({ OR: [{ [field]: null }, { [field]: { isSet: false } }] });

const conditionOn = (field: string, condition: unknown): Doc => {
  if (condition === null) return unset(field);
  const value = plain(condition);
  if (value instanceof Date) return { [field]: { gte: value, lte: value } };
  if (typeof value !== 'object' || value === null) return { [field]: value };
  if ('$ne' in value && value.$ne === null) return { [field]: { not: null } };
  const [[operator, operand]] = Object.entries(value);
  if (!(operator in OPERATORS)) throw new Error(`opérateur non simulé : ${operator}`);
  return { [field]: { [OPERATORS[operator]]: plain(operand) } };
};

const whereOf = (filter: Doc): Doc => {
  const parts = Object.entries(filter).map(([field, condition]) =>
    field === '$or' ? { OR: (condition as Doc[]).map(whereOf) } : conditionOn(field === '_id' ? 'id' : field, condition));
  const simple = parts.filter((part) => !('OR' in part));
  const either = parts.filter((part) => 'OR' in part);
  return { ...Object.assign({}, ...simple), ...(either.length === 0 ? {} : { AND: either }) };
};

const PROGRESS = ['emailRunId', 'emailAttemptId', 'emailCursorId', 'inAppRunId', 'inAppCursorId'];

/** `rows` : ce que `readProgress` lit ; sans elles, une diffusion que rien n'a commencée. Sans `notification`, personne n'a encore d'annonce. */
export function withRawBroadcastWrites<T extends BroadcastDouble>(prisma: T, rows: () => readonly Doc[] = () => []) {
  const aggregateRaw = async ({ pipeline }: { readonly pipeline: readonly Doc[] }) => {
    const wanted = plain((pipeline[0].$match as Doc)._id);
    return rows().filter((row) => row.id === wanted).map((row) => Object.fromEntries(PROGRESS.map((field) => [field, row[field] ?? null])));
  };
  Object.assign(prisma.adminBroadcast, { aggregateRaw });
  return Object.assign({ notification: { findMany: async () => [] } }, prisma, {
    $runCommandRaw: async (command: { readonly updates: ReadonlyArray<{ readonly q: Doc; readonly u: { readonly $set: Doc } }> }) => {
      const [{ q, u }] = command.updates;
      const data = Object.fromEntries(Object.entries(u.$set).map(([field, value]) => [field, plain(value)]));
      const { count } = await prisma.adminBroadcast.updateMany({ where: whereOf(q), data } as never);
      return { n: count, ok: 1 };
    },
  });
}
