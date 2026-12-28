/**
 * Un compte se retrouve par son nom ou son adresse, sans tenir compte de la casse.
 *
 * Prisma écrit cette égalité en `$regexMatch`, qu'aucun index ne sert : chaque
 * recherche lisait toute la collection `User`. L'identifiant se lit donc
 * d'abord par un index insensible à la casse, et la condition devient `id in`.
 */
export const CASELESS = { locale: 'en', strength: 2 } as const;
const MAX_VALUES = 500;
/** `in: []` fait lire toute la collection : un identifiant que personne ne porte rend le même vide par l'index. */
const NOBODY = ['000000000000000000000000'];

type Tree = Readonly<Record<string, unknown>>;
type Field = 'username' | 'email';
type Row = { readonly _id: { readonly $oid: string }; readonly username?: unknown; readonly email?: unknown };
export type RawRunner = { $runCommandRaw(command: Record<string, unknown>): Promise<unknown> };

const isTree = (value: unknown): value is Tree => typeof value === 'object' && value !== null && Object.getPrototypeOf(value) === Object.prototype;
const isText = (value: unknown): value is string => typeof value === 'string' && value !== '';

/** Les textes d'une égalité insensible à la casse, ou `null` pour toute autre condition. */
function caselessValues(filter: unknown): readonly string[] | null {
  if (!isTree(filter) || filter.mode !== 'insensitive') return null;
  const operators = Object.keys(filter).filter((key) => key !== 'mode');
  if (operators.length !== 1) return null;
  if (operators[0] === 'equals' && isText(filter.equals)) return [filter.equals];
  if (operators[0] !== 'in' || !Array.isArray(filter.in)) return null;
  return filter.in.length <= MAX_VALUES && filter.in.every(isText) ? filter.in : null;
}

async function idsOf(prisma: RawRunner, field: Field, values: readonly string[]): Promise<string[]> {
  if (values.length === 0) return [];
  const batchSize = Math.max(values.length * 4, 101);
  const reply = await prisma.$runCommandRaw({
    find: 'User', filter: { [field]: { $in: [...new Set(values)] } }, projection: { [field]: 1 },
    collation: CASELESS, batchSize, singleBatch: true,
  }) as { readonly cursor: { readonly firstBatch: readonly Row[] } };
  const wanted = new Set(values.map((value) => value.toLowerCase()));
  // Le classement ignore aussi les caractères invisibles : seule la casse a le droit de différer.
  return reply.cursor.firstBatch
    .filter((row) => typeof row[field] === 'string' && wanted.has((row[field] as string).toLowerCase()))
    .map((row) => row._id.$oid);
}

async function indexed(prisma: RawRunner, where: Tree): Promise<Tree> {
  const { username, email, ...rest } = where;
  const byField = ([['username', username], ['email', email]] as const).map(([field, filter]) => ({ field, values: caselessValues(filter) }));
  const found = await Promise.all(byField.map(({ field, values }) => (values ? idsOf(prisma, field, values) : null)));
  const branches = await Promise.all((['OR', 'AND'] as const).map(async (key) => {
    const value = rest[key];
    if (Array.isArray(value)) return [key, await Promise.all(value.map((entry) => (isTree(entry) ? indexed(prisma, entry) : entry)))] as const;
    return [key, isTree(value) ? await indexed(prisma, value) : value] as const;
  }));
  const conditions = found.filter((ids): ids is string[] => ids !== null).map((ids) => ({ id: { in: ids.length > 0 ? ids : NOBODY } }));
  const kept = {
    ...rest,
    ...Object.fromEntries(branches.filter(([key]) => key in rest)),
    ...(found[0] === null && username !== undefined ? { username } : {}),
    ...(found[1] === null && email !== undefined ? { email } : {}),
  };
  if (conditions.length === 0) return kept;
  const [only] = conditions;
  if (conditions.length === 1 && !('id' in kept)) return { ...kept, ...only };
  const and = (kept as { AND?: unknown }).AND;
  return { ...kept, AND: [...(Array.isArray(and) ? and : and === undefined ? [] : [and]), ...conditions] };
}

const mayBeCaseless = (where: unknown): boolean =>
  isTree(where) && (
    caselessValues(where.username) !== null || caselessValues(where.email) !== null ||
    [where.OR, where.AND].flat().some(mayBeCaseless));

export async function withIndexedAccount<T>(prisma: RawRunner, args: T): Promise<T> {
  if (!isTree(args) || !isTree(args.where) || !mayBeCaseless(args.where)) return args;
  return { ...args, where: await indexed(prisma, args.where) } as T;
}
